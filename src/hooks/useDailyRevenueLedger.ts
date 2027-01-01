import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  getOrderDisplayCode,
  type LaundryOrder88,
  type OrderRefund88,
  type PaymentEvent88,
  type PaymentMethod88,
} from '@/types/laundryPro88';
import {
  computeDailyCashLedgerSummary,
  type ComputedDailyCashLedger,
} from '@/utils/orderCancellationRefund';

export type DailyRevenueSummary88 = ComputedDailyCashLedger;

export async function recordPaymentEvent(params: {
  order: Pick<LaundryOrder88, 'id' | 'order_code' | 'store_id' | 'customer_name'>;
  amount: number;
  method: PaymentMethod88;
  ledgerBucket?: 'cash' | 'qris' | 'edc' | 'transfer';
  kind: 'full' | 'dp' | 'settlement';
  cashierName: string;
}): Promise<void> {
  if (!params.amount || params.amount <= 0) return;
  const resolvedBucket =
    params.ledgerBucket ||
    (params.method === 'cash'
      ? 'cash'
      : params.method === 'edc'
        ? 'edc'
        : params.method === 'qris'
          ? 'qris'
          : 'transfer');
  try {
    await (supabase as any).from('payment_events').insert({
      order_id: params.order.id,
      order_code: getOrderDisplayCode(params.order),
      store_id: params.order.store_id,
      customer_name: params.order.customer_name,
      amount: Math.round(params.amount),
      method: params.method,
      ledger_bucket: resolvedBucket,
      kind: params.kind,
      paid_at: new Date().toISOString(),
      cashier_name: params.cashierName,
    });
  } catch (err) {
    // Non-fatal in environments without payment_events table
    console.warn('Payment ledger insert skipped:', err);
  }
}

export function useDailyRevenueLedger(
  storeIds: string[],
  targetDateStr?: string,
  enabledOverride = true
) {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['payment-events', targetDateStr || 'today', storeIds],
    enabled: enabledOverride && storeIds.length > 0,
    queryFn: async (): Promise<DailyRevenueSummary88> => {
      // If a specific YYYY-MM-DD date is passed (e.g. retroactive shift closing), anchor at local noon
      const targetDay = targetDateStr
        ? new Date(`${targetDateStr}T12:00:00`)
        : new Date();

      const [{ data: rawEvents }, { data: rawRefunds }, { data: rawOrders }] = await Promise.all([
        (supabase as any)
          .from('payment_events')
          .select('*')
          .in('store_id', storeIds)
          .order('paid_at', { ascending: false }),
        (supabase as any)
          .from('order_refunds')
          .select('*')
          .in('store_id', storeIds)
          .order('refunded_at', { ascending: false }),
        supabase
          .from('orders')
          .select(
            'id, store_id, total_amount, payment_status, payment_amount, execution_status, order_date, created_at'
          )
          .in('store_id', storeIds),
      ]);

      return computeDailyCashLedgerSummary({
        allEvents: (rawEvents || []) as PaymentEvent88[],
        allRefunds: (rawRefunds || []) as OrderRefund88[],
        allOrders: (rawOrders || []) as unknown as LaundryOrder88[],
        today: targetDay,
      });
    },
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['payment-events'] });
    queryClient.invalidateQueries({ queryKey: ['orders'] });
    queryClient.invalidateQueries({ queryKey: ['financial-report'] });
  };

  return { ...query, invalidate };
}
