import type { LaundryOrder88, ProductionStatus } from '@/types/laundryPro88';

export type OrderDatePreset = 'all' | 'today' | 'yesterday' | 'last_7_days' | 'specific';
export type OrderDateBasis = 'order_date' | 'estimated_completion';
export type OverdueTabKey = 'in_production' | 'ready_rack';

export interface ProductionStageProgressItem {
  key: 'washer' | 'dryer' | 'ironing';
  label: string;
  state: 'done' | 'active' | 'pending' | 'skipped' | 'mismatch';
}

const WIB_OFFSET_MS = 7 * 3600 * 1000;

/**
 * Converts a Date or ISO timestamp into WIB calendar day string "YYYY-MM-DD".
 */
export function toWibDateKey(input?: string | Date | null): string | null {
  if (!input) return null;
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  const shifted = new Date(d.getTime() + WIB_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Shifts a YYYY-MM-DD key by N days.
 */
export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Evaluates whether an order matches the chosen date filter preset and basis (WIB calendar day).
 */
export function matchesOrderDateFilter(
  order: Pick<LaundryOrder88, 'order_date' | 'created_at' | 'estimated_completion'>,
  preset: OrderDatePreset,
  basis: OrderDateBasis,
  specificDate: string = '',
  now: Date = new Date()
): boolean {
  if (preset === 'all') return true;

  const rawDate =
    basis === 'estimated_completion'
      ? order.estimated_completion
      : order.order_date || order.created_at;

  const targetKey = toWibDateKey(rawDate);
  if (!targetKey) return false;

  const todayKey = toWibDateKey(now);
  if (!todayKey) return false;

  if (preset === 'today') {
    return targetKey === todayKey;
  }
  if (preset === 'yesterday') {
    return targetKey === shiftDateKey(todayKey, -1);
  }
  if (preset === 'last_7_days') {
    const startKey = shiftDateKey(todayKey, -6);
    return targetKey >= startKey && targetKey <= todayKey;
  }
  if (preset === 'specific') {
    if (!specificDate.trim()) return true;
    return targetKey === specificDate.trim();
  }
  return true;
}

/**
 * Formats an order's item list into a readable service summary with qty:
 * e.g. "4KG CUCI SETRIKA (1x), KOIN CUCI (2x)"
 */
export function formatOrderServiceSummary(
  order: Pick<LaundryOrder88, 'order_items'>
): string {
  const items = order.order_items || [];
  if (items.length === 0) return 'Layanan tidak tercatat';
  return items
    .map((item) => {
      const qtyNum = Number(item.quantity || 1);
      const qtyLabel = Number.isInteger(qtyNum) ? String(qtyNum) : qtyNum.toFixed(1);
      if (item.service_type === 'kilo' && item.weight_kg && Number(item.weight_kg) > 0 && qtyNum === 1) {
        return `${item.service_name} (${item.weight_kg} kg)`;
      }
      return `${item.service_name} (${qtyLabel}x)`;
    })
    .join(', ');
}

/**
 * Returns human-friendly process status label in Indonesian for Overdue cards.
 */
export function getOverdueProcessStatusLabel(status: ProductionStatus | string): string {
  switch (status) {
    case 'in_queue':
      return 'Antrean';
    case 'washer':
    case 'in_progress':
      return 'Washer';
    case 'dryer_done':
      return 'Keranjang Bersih';
    case 'ironing':
      return 'Setrika';
    case 'ready_for_pickup':
      return 'Siap Diambil di Rak';
    case 'out_for_delivery':
      return 'Sedang Diantar';
    case 'held_mismatch':
      return 'Tertahan (Selisih)';
    case 'completed':
      return 'Diambil / Selesai Penuh';
    case 'cancelled':
      return 'Dibatalkan';
    default:
      return String(status);
  }
}

/**
 * Builds the 3-step stage progress indicator (Washer / Dryer / Setrika) for an order.
 */
export function getOrderStageProgress(
  order: Pick<
    LaundryOrder88,
    'execution_status' | 'skip_washer' | 'skip_iron' | 'mismatch_stage'
  >
): ProductionStageProgressItem[] {
  const status = order.execution_status;
  const skipWasher = Boolean(order.skip_washer);
  const skipIron = Boolean(order.skip_iron);

  let washerState: ProductionStageProgressItem['state'] = 'pending';
  let dryerState: ProductionStageProgressItem['state'] = 'pending';
  let ironingState: ProductionStageProgressItem['state'] = 'pending';

  if (skipWasher) {
    washerState = 'skipped';
    dryerState = 'skipped';
  } else {
    if (status === 'in_queue') {
      washerState = 'pending';
      dryerState = 'pending';
    } else if (status === 'washer' || status === 'in_progress') {
      washerState = 'active';
      dryerState = 'pending';
    } else if (status === 'held_mismatch' && order.mismatch_stage === 'dryer') {
      washerState = 'done';
      dryerState = 'mismatch';
    } else {
      washerState = 'done';
      dryerState = 'done';
    }
  }

  if (skipIron) {
    ironingState = 'skipped';
  } else {
    if (status === 'ironing') {
      ironingState = 'active';
    } else if (status === 'held_mismatch' && order.mismatch_stage === 'ironing') {
      ironingState = 'mismatch';
    } else if (
      status === 'ready_for_pickup' ||
      status === 'out_for_delivery' ||
      status === 'completed'
    ) {
      ironingState = 'done';
    } else {
      ironingState = 'pending';
    }
  }

  return [
    { key: 'washer', label: 'Washer', state: washerState },
    { key: 'dryer', label: 'Dryer', state: dryerState },
    { key: 'ironing', label: 'Setrika', state: ironingState },
  ];
}

/**
 * Classifies an overdue/near-deadline order into one of the two priority tabs:
 * - 'in_production': still in queue/washer/dryer/ironing/held_mismatch (urgent red!)
 * - 'ready_rack': already ready_for_pickup or out_for_delivery past estimate (yellow/gray)
 */
export function classifyOverdueTab(
  order: Pick<LaundryOrder88, 'execution_status' | 'estimated_completion'>,
  nowMs: number = Date.now(),
  nearDeadlineMs: number = 6 * 3600 * 1000
): OverdueTabKey | null {
  if (order.execution_status === 'completed' || order.execution_status === 'cancelled') {
    return null;
  }
  if (!order.estimated_completion) return null;
  const estMs = new Date(order.estimated_completion).getTime();
  if (Number.isNaN(estMs)) return null;

  if (order.execution_status === 'ready_for_pickup' || order.execution_status === 'out_for_delivery') {
    return estMs < nowMs ? 'ready_rack' : null;
  }

  return estMs - nowMs <= nearDeadlineMs ? 'in_production' : null;
}

/**
 * Builds the canonical deep-link URL to /order-history that carries order code & store_id.
 */
export function buildOrderHistoryDeepLink(params: {
  orderCode: string;
  storeId?: string | null;
  statusTab?: string | null;
}): string {
  const qs = new URLSearchParams();
  if (params.orderCode.trim()) qs.set('q', params.orderCode.trim());
  if (params.storeId) qs.set('store', params.storeId);
  if (params.statusTab && params.statusTab !== 'all') qs.set('status', params.statusTab);
  const query = qs.toString();
  return query ? `/order-history?${query}` : '/order-history';
}
