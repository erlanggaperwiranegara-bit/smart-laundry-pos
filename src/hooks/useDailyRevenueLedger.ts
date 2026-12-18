import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  getOrderDisplayCode,
  getRemainingBalance,
  isSameLocalDay,
  type LaundryOrder88,
  type PaymentEvent88,
  type PaymentMethod88,
} from '@/types/laundryPro88';

export interface DailyRevenueSummary88 {
  cash: number;
  edc: number;
  qris: number;
  transfer: number;
  total: number;
  paymentCount: number;
  todayOrderTurnover: number;
  todayOrderCount: number;
  previousOrdersSettledToday: number;
  unpaidReceivablesToday: number;
  unpaidCountToday: number;
  events: PaymentEvent88[];
}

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
    // Non-fatal in real Supabase environments that don't have the demo ledger table yet
    console.warn('Payment ledger insert skipped:', err);
  }
}

export function useDailyRevenueLedger(storeIds: string[]) {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['payment-events', 'today', storeIds],
    enabled: storeIds.length > 0,
    queryFn: async (): Promise<DailyRevenueSummary88> => {
      const today = new Date();

      const [{ data: rawEvents }, { data: rawOrders }] = await Promise.all([
        (supabase as any)
          .from('payment_events')
          .select('*')
          .in('store_id', storeIds)
          .order('paid_at', { ascending: false }),
        supabase
          .from('orders')
          .select('id, store_id, total_amount, payment_status, payment_amount, execution_status, order_date, created_at')
          .in('store_id', storeIds),
      ]);

      const events = ((rawEvents || []) as PaymentEvent88[]).filter((ev) =>
        isSameLocalDay(ev.paid_at, today)
      );

      let cash = 0;
      let edc = 0;
      let qris = 0;
      let transfer = 0;

      for (const ev of events) {
        const amt = Number(ev.amount || 0);
        const bucket = (ev as any).ledger_bucket || ev.method;
        if (bucket === 'cash') cash += amt;
        else if (bucket === 'edc') edc += amt;
        else if (bucket === 'qris') qris += amt;
        else transfer += amt;
      }

      const total = cash + edc + qris + transfer;

      // Compute Omzet Order Dibuat Hari Ini vs Belum Bayar / Piutang Hari Ini
      let todayOrderTurnover = 0;
      let todayOrderCount = 0;
      let unpaidReceivablesToday = 0;
      let unpaidCountToday = 0;
      const todayOrderIds = new Set<string>();

      for (const o of (rawOrders || []) as unknown as LaundryOrder88[]) {
        if (o.execution_status === 'cancelled') continue;
        if (!isSameLocalDay(o.order_date || o.created_at, today)) continue;
        todayOrderIds.add(o.id);
        todayOrderTurnover += Number(o.total_amount || 0);
        todayOrderCount += 1;
        const rem = getRemainingBalance(o);
        if (rem > 0) {
          unpaidReceivablesToday += rem;
          unpaidCountToday += 1;
        }
      }

      // Money received today from orders created on previous days (pelunasan/DP order kemarin)
      const previousOrdersSettledToday = events
        .filter((ev) => ev.kind === 'settlement' || (ev.order_id && !todayOrderIds.has(ev.order_id)))
        .reduce((sum, ev) => sum + Number(ev.amount || 0), 0);

      return {
        cash,
        edc,
        qris,
        transfer,
        total,
        paymentCount: events.length,
        todayOrderTurnover,
        todayOrderCount,
        previousOrdersSettledToday,
        unpaidReceivablesToday,
        unpaidCountToday,
        events,
      };
    },
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['payment-events'] });
    queryClient.invalidateQueries({ queryKey: ['orders'] });
  };

  return { ...query, invalidate };
}
