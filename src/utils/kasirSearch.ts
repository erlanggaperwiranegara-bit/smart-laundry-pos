import {
  getLast4Phone,
  getOrderDisplayCode,
  isSameLocalDay,
  type LaundryOrder88,
} from '@/types/laundryPro88';

export interface UnifiedOrderStatusBadge {
  label: string;
  colorClass: string;
}

/**
 * Maps any order to a clear, kasir-friendly status badge for Find Otomatis cross-tab results.
 */
export function getUnifiedOrderStatusBadge(order: LaundryOrder88): UnifiedOrderStatusBadge {
  if (order.execution_status === 'completed') {
    if (order.is_instant_order) {
      return {
        label: 'Selesai • Instan',
        colorClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      };
    }
    return {
      label: 'Selesai / Diambil',
      colorClass: 'bg-slate-200 text-slate-800 border-slate-300',
    };
  }

  switch (order.execution_status) {
    case 'in_queue':
    case 'washer':
      return {
        label:
          order.execution_status === 'in_queue'
            ? 'Masuk Washer & Dryer (Antrean)'
            : 'Masuk Washer & Dryer (Cuci)',
        colorClass: 'bg-blue-100 text-blue-900 border-blue-300',
      };
    case 'dryer_done':
      return {
        label: 'Antrean Setrika',
        colorClass: 'bg-indigo-100 text-indigo-900 border-indigo-300',
      };
    case 'ironing':
      return {
        label: 'Sedang Disetrika',
        colorClass: 'bg-purple-100 text-purple-900 border-purple-300',
      };
    case 'ready_for_pickup':
      return {
        label: 'Siap Diambil di Rak',
        colorClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      };
    case 'out_for_delivery':
      return {
        label: 'Sedang Diantar',
        colorClass: 'bg-orange-100 text-orange-900 border-orange-300',
      };
    case 'held_mismatch':
      return {
        label: 'Tertahan (Selisih Potong)',
        colorClass: 'bg-red-100 text-red-900 border-red-300',
      };
    case 'cancelled':
      return {
        label: 'Dibatalkan',
        colorClass: 'bg-rose-100 text-rose-900 border-rose-300',
      };
    default:
      return {
        label: order.execution_status || 'Aktif',
        colorClass: 'bg-slate-100 text-slate-800 border-slate-300',
      };
  }
}

/**
 * Pure cross-tab instant search for Beranda Kasir ("Find Otomatis").
 * Matches order code, customer name, phone (normalized digits & last 4 digits — works even when masked!),
 * rack location, and order_items[].service_name strictly within the provided branch-scoped orders array.
 */
export function searchKasirOrders(
  orders: LaundryOrder88[],
  rawQuery: string,
  storeId?: string
): LaundryOrder88[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const qDigits = q.replace(/\D/g, '');

  return orders.filter((order) => {
    if (storeId && order.store_id !== storeId) return false;

    const code = getOrderDisplayCode(order).toLowerCase();
    const rawCode = String(order.order_code || '').toLowerCase();
    const name = String(order.customer_name || '').toLowerCase();
    const rawPhone = String(order.customer_phone || '');
    const phoneDigits = rawPhone.replace(/\D/g, '');
    const phoneLocal = phoneDigits.startsWith('62') ? `0${phoneDigits.slice(2)}` : phoneDigits;
    const last4 = getLast4Phone(rawPhone).toLowerCase();
    const rack = String(order.rack_location || '').toLowerCase();

    if (
      code.includes(q) ||
      rawCode.includes(q) ||
      name.includes(q) ||
      last4.includes(q) ||
      rack.includes(q)
    ) {
      return true;
    }

    if (
      qDigits.length >= 2 &&
      (phoneDigits.includes(qDigits) || phoneLocal.includes(qDigits))
    ) {
      return true;
    }

    const items = Array.isArray(order.order_items) ? order.order_items : [];
    return items.some((it) =>
      String(it.service_name || '')
        .toLowerCase()
        .includes(q)
    );
  });
}

/**
 * Returns orders completed today (including Self Service / Instant orders) for quick verification
 * without cluttering active production queues.
 */
export function getCompletedTodayOrders(
  orders: LaundryOrder88[],
  now: Date = new Date()
): LaundryOrder88[] {
  return orders.filter(
    (o) =>
      o.execution_status === 'completed' &&
      isSameLocalDay(o.completed_at || o.order_date || o.created_at, now)
  );
}
