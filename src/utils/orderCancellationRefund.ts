import { supabase } from '@/integrations/supabase/client';
import {
  formatRp,
  getOrderDisplayCode,
  getRemainingBalance,
  isSameLocalDay,
  type LaundryOrder88,
  type ManagerAuditLogEntry,
  type OrderRefund88,
  type PaymentEvent88,
  type RevisionRequest,
} from '@/types/laundryPro88';
import { logAuditEvent } from '@/services/auditLogService';

export type RefundMethodOption = 'cash' | 'transfer' | 'qris' | 'edc';

export const REFUND_METHOD_LABELS: Record<RefundMethodOption, string> = {
  cash: 'Tunai (Potong Laci Kasir)',
  transfer: 'Transfer Bank (Non-Tunai)',
  qris: 'QRIS / E-Wallet (Non-Tunai)',
  edc: 'EDC / Kartu (Non-Tunai)',
};

export function getRefundMethodShortLabel(method?: string | null): string {
  const m = String(method || '').toLowerCase();
  if (m === 'cash' || m === 'tunai') return 'Tunai';
  if (m === 'qris') return 'QRIS';
  if (m === 'edc') return 'EDC';
  if (m === 'transfer') return 'Transfer';
  return method || 'Transfer';
}

/**
 * Rule:
 * - Cash payment -> default refund Cash (deducts active shift cash drawer)
 * - QRIS / Transfer / EDC / other non-cash -> default refund Transfer (does NOT deduct physical cash drawer)
 */
export function resolveDefaultRefundMethod(originalPaymentMethod?: string | null): RefundMethodOption {
  const m = String(originalPaymentMethod || '').trim().toLowerCase();
  if (m === 'cash' || m === 'tunai') return 'cash';
  return 'transfer';
}

export function resolveRefundLedgerBucket(method?: string | null): 'cash' | 'qris' | 'edc' | 'transfer' {
  const m = String(method || '').trim().toLowerCase();
  if (m === 'cash' || m === 'tunai') return 'cash';
  if (m === 'qris') return 'qris';
  if (m === 'edc') return 'edc';
  return 'transfer';
}

/**
 * Computes actual money received (`paid_amount`) for an order — NEVER uses total_amount for DP/unpaid orders.
 */
export function resolveOrderPaidAmount(
  order: Pick<LaundryOrder88, 'total_amount' | 'payment_status' | 'payment_amount'>,
  paymentEventsForOrder?: Array<Pick<PaymentEvent88, 'amount'>>
): number {
  if (paymentEventsForOrder && paymentEventsForOrder.length > 0) {
    const sum = paymentEventsForOrder.reduce((acc, ev) => acc + Math.max(0, Number(ev.amount || 0)), 0);
    return Math.round(sum);
  }
  if (order.payment_status === 'pending') return 0;
  if (order.payment_status === 'down_payment') {
    return Math.max(0, Math.round(Number(order.payment_amount || 0)));
  }
  if (order.payment_status === 'completed' || order.payment_status === 'refunded') {
    const paid =
      order.payment_amount !== null && order.payment_amount !== undefined && Number(order.payment_amount) > 0
        ? Number(order.payment_amount)
        : Number(order.total_amount || 0);
    return Math.max(0, Math.round(paid));
  }
  return Math.max(0, Math.round(Number(order.payment_amount || 0)));
}

/**
 * Pure shift drawer formula (anti double deduction):
 *   Target Cash Fisik = Modal Awal + Pembayaran Tunai Masuk - Pengeluaran Laci - Refund Tunai
 */
export function computeShiftTargetCash(params: {
  openingCash: number;
  grossCashSales: number;
  cashDrawerExpenses: number;
  cashRefunds: number;
}): number {
  const raw =
    Number(params.openingCash || 0) +
    Number(params.grossCashSales || 0) -
    Number(params.cashDrawerExpenses || 0) -
    Number(params.cashRefunds || 0);
  return Math.max(0, Math.round(raw));
}

export interface ComputedDailyCashLedger {
  // Net received today per bucket (Payments In - Refunds Out) — anti-double-deduction!
  cash: number;
  edc: number;
  qris: number;
  transfer: number;
  total: number;
  // Gross payments received today (before refunds)
  grossCash: number;
  grossEdc: number;
  grossQris: number;
  grossTransfer: number;
  grossTotal: number;
  // Refunds executed today
  cashRefunds: number;
  edcRefunds: number;
  qrisRefunds: number;
  transferRefunds: number;
  nonCashRefunds: number;
  totalRefunds: number;
  refundCount: number;
  paymentCount: number;
  // Accrual basis (excludes cancelled orders; also exposes cancelled orders separately for visibility)
  todayOrderTurnover: number;
  todayOrderCount: number;
  cancelledTodayTurnover: number;
  cancelledTodayCount: number;
  previousOrdersSettledToday: number;
  unpaidReceivablesToday: number;
  unpaidCountToday: number;
  events: PaymentEvent88[];
  refunds: OrderRefund88[];
}

/**
 * Pure daily cash & accrual ledger computation (used by useDailyRevenueLedger + verified by unit tests).
 * Guarantees zero double deduction:
 * - Cash basis: Net Revenue = Total Payments In (including orders later cancelled) - Total Refunds Out
 * - Accrual basis: Valid Order Turnover excludes cancelled orders (cancelled orders shown separately)
 */
export function computeDailyCashLedgerSummary(params: {
  allEvents: PaymentEvent88[];
  allRefunds: OrderRefund88[];
  allOrders: Array<
    Pick<
      LaundryOrder88,
      'id' | 'store_id' | 'total_amount' | 'payment_status' | 'payment_amount' | 'execution_status' | 'order_date' | 'created_at'
    >
  >;
  today?: Date;
}): ComputedDailyCashLedger {
  const today = params.today || new Date();

  const events = (params.allEvents || []).filter((ev) => isSameLocalDay(ev.paid_at, today));
  const refunds = (params.allRefunds || []).filter((rf) => isSameLocalDay(rf.refunded_at, today));

  let grossCash = 0;
  let grossEdc = 0;
  let grossQris = 0;
  let grossTransfer = 0;

  for (const ev of events) {
    const amt = Math.max(0, Number(ev.amount || 0));
    const bucket = (ev as any).ledger_bucket || ev.method;
    if (bucket === 'cash') grossCash += amt;
    else if (bucket === 'edc') grossEdc += amt;
    else if (bucket === 'qris') grossQris += amt;
    else grossTransfer += amt;
  }

  let cashRefunds = 0;
  let edcRefunds = 0;
  let qrisRefunds = 0;
  let transferRefunds = 0;

  for (const rf of refunds) {
    const amt = Math.max(0, Number(rf.refund_amount || 0));
    if (amt <= 0) continue;
    const bucket = resolveRefundLedgerBucket(rf.ledger_bucket || rf.refund_method);
    if (bucket === 'cash') cashRefunds += amt;
    else if (bucket === 'edc') edcRefunds += amt;
    else if (bucket === 'qris') qrisRefunds += amt;
    else transferRefunds += amt;
  }

  const grossTotal = grossCash + grossEdc + grossQris + grossTransfer;
  const nonCashRefunds = edcRefunds + qrisRefunds + transferRefunds;
  const totalRefunds = cashRefunds + nonCashRefunds;

  const cash = grossCash - cashRefunds;
  const edc = grossEdc - edcRefunds;
  const qris = grossQris - qrisRefunds;
  const transfer = grossTransfer - transferRefunds;
  const total = grossTotal - totalRefunds;

  let todayOrderTurnover = 0;
  let todayOrderCount = 0;
  let cancelledTodayTurnover = 0;
  let cancelledTodayCount = 0;
  let unpaidReceivablesToday = 0;
  let unpaidCountToday = 0;
  const todayOrderIds = new Set<string>();

  for (const o of params.allOrders || []) {
    if (!isSameLocalDay(o.order_date || o.created_at, today)) continue;
    todayOrderIds.add(o.id);
    if (o.execution_status === 'cancelled') {
      cancelledTodayTurnover += Number(o.total_amount || 0);
      cancelledTodayCount += 1;
      continue;
    }
    todayOrderTurnover += Number(o.total_amount || 0);
    todayOrderCount += 1;
    const rem = getRemainingBalance(o as LaundryOrder88);
    if (rem > 0) {
      unpaidReceivablesToday += rem;
      unpaidCountToday += 1;
    }
  }

  const previousOrdersSettledToday = events
    .filter((ev) => ev.kind === 'settlement' || (ev.order_id && !todayOrderIds.has(ev.order_id)))
    .reduce((sum, ev) => sum + Number(ev.amount || 0), 0);

  return {
    cash,
    edc,
    qris,
    transfer,
    total,
    grossCash,
    grossEdc,
    grossQris,
    grossTransfer,
    grossTotal,
    cashRefunds,
    edcRefunds,
    qrisRefunds,
    transferRefunds,
    nonCashRefunds,
    totalRefunds,
    refundCount: refunds.filter((r) => Number(r.refund_amount || 0) > 0).length,
    paymentCount: events.length,
    todayOrderTurnover,
    todayOrderCount,
    cancelledTodayTurnover,
    cancelledTodayCount,
    previousOrdersSettledToday,
    unpaidReceivablesToday,
    unpaidCountToday,
    events,
    refunds,
  };
}

/**
 * Fetches actual paid_amount and original payment method for an order from payment_events (fallback to order fields).
 */
export async function fetchOrderPaidInfo(order: LaundryOrder88): Promise<{
  paidAmount: number;
  originalMethod: string | null;
  alreadyRefunded: boolean;
}> {
  const [{ data: payRows }, { data: existingRefund }] = await Promise.all([
    (supabase as any)
      .from('payment_events')
      .select('amount, method, ledger_bucket, paid_at')
      .eq('order_id', order.id)
      .eq('store_id', order.store_id)
      .order('paid_at', { ascending: false }),
    (supabase as any)
      .from('order_refunds')
      .select('id, refund_amount')
      .eq('order_id', order.id)
      .maybeSingle(),
  ]);

  const rows = (payRows || []) as Array<{ amount: number; method: string; ledger_bucket?: string }>;
  const paidAmount = resolveOrderPaidAmount(order, rows);
  const originalMethod =
    rows.length > 0
      ? rows[0].ledger_bucket || rows[0].method
      : order.payment_method || null;

  return {
    paidAmount,
    originalMethod,
    alreadyRefunded: !!existingRefund,
  };
}

export interface ExecuteCancelOrderResult {
  alreadyCancelled: boolean;
  refundAmount: number;
  refundMethod: RefundMethodOption | null;
  refundCreated: boolean;
}

/**
 * Idempotent order cancellation + automatic refund execution.
 * - Prevents duplicate refunds via both live pre-check AND DB UNIQUE(order_id) constraint.
 * - Refunds strictly `paid_amount` (Rp 0 for unpaid orders; exact DP for DP orders; full paid for paid orders).
 * - Preserves closed historical shifts; records refund timestamp at cancellation execution time (today).
 */
export async function executeOrderCancellationWithRefund(params: {
  order: LaundryOrder88;
  reason: string;
  refundMethod?: RefundMethodOption;
  actorUserId?: string | null;
  actorName: string;
  actorRoleLabel: string;
  auditAction: 'cancel_order' | 'approve_revision';
  auditActionLabel: string;
  updatedRevisionRequest?: RevisionRequest | null;
}): Promise<ExecuteCancelOrderResult> {
  const { order, reason } = params;

  // 1. Live idempotency check against database before creating any refund
  const [{ data: liveOrder }, { data: existingRefund }] = await Promise.all([
    supabase
      .from('orders')
      .select('id, execution_status, payment_status, payment_amount, total_amount, payment_method, refund_amount, refund_method')
      .eq('id', order.id)
      .eq('store_id', order.store_id)
      .maybeSingle(),
    (supabase as any)
      .from('order_refunds')
      .select('id, refund_amount, refund_method')
      .eq('order_id', order.id)
      .maybeSingle(),
  ]);

  if ((liveOrder as any)?.execution_status === 'cancelled' || existingRefund) {
    return {
      alreadyCancelled: true,
      refundAmount: Number(existingRefund?.refund_amount ?? (liveOrder as any)?.refund_amount ?? 0),
      refundMethod: (existingRefund?.refund_method ?? (liveOrder as any)?.refund_method ?? null) as RefundMethodOption | null,
      refundCreated: false,
    };
  }

  // 2. Determine actual paid_amount from payment_events (never total_amount for unpaid/DP!)
  const { paidAmount, originalMethod } = await fetchOrderPaidInfo(order);
  const resolvedRefundMethod: RefundMethodOption | null =
    paidAmount > 0
      ? params.refundMethod || resolveDefaultRefundMethod(originalMethod)
      : null;
  const ledgerBucket = resolvedRefundMethod
    ? resolveRefundLedgerBucket(resolvedRefundMethod)
    : 'transfer';
  const nowIso = new Date().toISOString();

  // 3. Insert refund record ONLY if paidAmount > 0 (idempotent against UNIQUE(order_id))
  let refundCreated = false;
  if (paidAmount > 0 && resolvedRefundMethod) {
    const { error: refError } = await (supabase as any).from('order_refunds').insert({
      order_id: order.id,
      order_code: getOrderDisplayCode(order),
      store_id: order.store_id,
      customer_name: order.customer_name,
      original_paid_amount: paidAmount,
      refund_amount: paidAmount,
      original_payment_method: originalMethod,
      refund_method: resolvedRefundMethod,
      ledger_bucket: ledgerBucket,
      reason: reason.trim(),
      executed_by_user_id: params.actorUserId || null,
      executed_by_name: params.actorName,
      refunded_at: nowIso,
    });

    if (refError) {
      const code = String(refError.code || '');
      const msg = String(refError.message || '').toLowerCase();
      // Ignore unique constraint race condition (already refunded by concurrent click)
      if (code === '23505' || msg.includes('duplicate key') || msg.includes('unique')) {
        return {
          alreadyCancelled: true,
          refundAmount: paidAmount,
          refundMethod: resolvedRefundMethod,
          refundCreated: false,
        };
      }
      throw new Error(refError.message || 'Gagal mencatat pengembalian dana (refund)');
    }
    refundCreated = true;
  }

  // 4. Build audit log entry with exact refund info
  const existingLogs = Array.isArray(order.manager_audit_logs) ? order.manager_audit_logs : [];
  const refundDetail =
    paidAmount > 0 && resolvedRefundMethod
      ? `Status: Dibatalkan • Refund otomatis ${formatRp(paidAmount)} via ${getRefundMethodShortLabel(resolvedRefundMethod)} (dari tagihan ${formatRp(order.total_amount)})`
      : `Status: Dibatalkan • Belum ada pembayaran (Refund Rp 0)`;

  const auditEntry: ManagerAuditLogEntry = {
    id:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `audit-${Date.now()}`,
    actor_name: params.actorName,
    actor_role: params.actorRoleLabel,
    action: params.auditAction,
    action_label: params.auditActionLabel,
    reason: reason.trim(),
    detail: refundDetail,
    created_at: nowIso,
  };

  // 5. Update order status + refund summary columns
  const patch: Record<string, unknown> = {
    execution_status: 'cancelled',
    payment_status: paidAmount > 0 ? 'refunded' : order.payment_status,
    refund_amount: paidAmount,
    refund_method: resolvedRefundMethod,
    refunded_at: paidAmount > 0 ? nowIso : null,
    cancelled_at: nowIso,
    cancelled_by_name: params.actorName,
    cancel_reason: reason.trim(),
    manager_audit_logs: [auditEntry, ...existingLogs],
    updated_at: nowIso,
  };

  if (params.updatedRevisionRequest !== undefined) {
    patch.revision_request = params.updatedRevisionRequest;
  }

  const { error: orderErr } = await supabase
    .from('orders')
    .update(patch as any)
    .eq('id', order.id)
    .eq('store_id', order.store_id);

  if (orderErr) {
    throw new Error(orderErr.message || 'Gagal mengubah status pesanan menjadi dibatalkan');
  }

  // 6. Write immutable Owner audit log entries
  void logAuditEvent({
    storeId: order.store_id,
    action: 'order_cancelled',
    targetType: 'order',
    targetId: order.id,
    details: {
      order_code: getOrderDisplayCode(order),
      customer_name: order.customer_name,
      total_amount: Number(order.total_amount || 0),
      refund_amount: paidAmount,
      refund_method: resolvedRefundMethod,
      reason: reason.trim(),
    },
  });

  if (paidAmount > 0 && refundCreated) {
    void logAuditEvent({
      storeId: order.store_id,
      action: 'order_refund',
      targetType: 'order',
      targetId: order.id,
      details: {
        order_code: getOrderDisplayCode(order),
        customer_name: order.customer_name,
        refund_amount: paidAmount,
        refund_method: resolvedRefundMethod,
        reason: reason.trim(),
      },
    });
  }

  return {
    alreadyCancelled: false,
    refundAmount: paidAmount,
    refundMethod: resolvedRefundMethod,
    refundCreated,
  };
}
