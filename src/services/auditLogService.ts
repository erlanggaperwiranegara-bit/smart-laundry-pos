import { supabase } from '@/integrations/supabase/client';

export type AuditActionType =
  | 'order_cancelled'
  | 'order_cancel_requested'
  | 'order_refund'
  | 'manual_discount'
  | 'price_edited'
  | 'receipt_reprint'
  | 'rack_changed'
  | 'service_availability_changed'
  | 'ironing_reassigned'
  | 'employee_permissions_updated'
  | 'order_force_completed'
  | 'order_bulk_force_completed';

export interface AuditLogRow {
  id: string;
  store_id: string | null;
  actor_id: string | null;
  actor_name: string;
  action: AuditActionType | string;
  target_type: string;
  target_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export const AUDIT_ACTION_LABELS: Record<string, { label: string; colorClass: string }> = {
  order_cancelled: { label: 'Batal Order', colorClass: 'bg-rose-100 text-rose-900 border-rose-300' },
  order_cancel_requested: {
    label: 'Pengajuan Batal/Revisi',
    colorClass: 'bg-amber-100 text-amber-900 border-amber-300',
  },
  order_refund: { label: 'Refund Dana', colorClass: 'bg-red-100 text-red-900 border-red-300' },
  manual_discount: { label: 'Diskon Manual', colorClass: 'bg-indigo-100 text-indigo-900 border-indigo-300' },
  price_edited: { label: 'Edit Harga Manual', colorClass: 'bg-orange-100 text-orange-900 border-orange-300' },
  receipt_reprint: { label: 'Cetak Ulang Struk', colorClass: 'bg-sky-100 text-sky-900 border-sky-300' },
  rack_changed: { label: 'Pindah Lokasi Rak', colorClass: 'bg-teal-100 text-teal-900 border-teal-300' },
  service_availability_changed: {
    label: 'Status Layanan ON/OFF',
    colorClass: 'bg-cyan-100 text-cyan-900 border-cyan-300',
  },
  ironing_reassigned: {
    label: 'Ganti Penyetrika',
    colorClass: 'bg-purple-100 text-purple-900 border-purple-300',
  },
  employee_permissions_updated: {
    label: 'Ubah Otoritas Karyawan',
    colorClass: 'bg-slate-900 text-white border-slate-900',
  },
  order_force_completed: {
    label: 'Selesaikan Order Paksa',
    colorClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  },
  order_bulk_force_completed: {
    label: 'Selesaikan Order Massal',
    colorClass: 'bg-emerald-900 text-white border-emerald-900',
  },
};

/**
 * Best-effort audit logger backed by public.log_audit_event RPC.
 * Never throws so operational actions are not interrupted if audit write fails.
 */
export async function logAuditEvent(params: {
  storeId?: string | null;
  action: AuditActionType | string;
  targetType: string;
  targetId?: string | null;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    await (supabase as any).rpc('log_audit_event', {
      p_store_id: params.storeId ?? null,
      p_action: params.action,
      p_target_type: params.targetType,
      p_target_id: params.targetId ?? null,
      p_details: params.details ?? {},
    });
  } catch (err) {
    console.warn('Audit log write skipped:', err);
  }
}

/**
 * Atomically increments orders.reprint_count via server RPC, enforcing can_reprint_receipt
 * and recording an audit_logs entry whenever reprint_count > 1.
 */
export async function recordReceiptReprint(
  orderId: string,
  printMode: string = 'receipt'
): Promise<number> {
  const { data, error } = await (supabase as any).rpc('record_receipt_reprint', {
    p_order_id: orderId,
    p_print_mode: printMode,
  });
  if (error) {
    throw new Error(error.message || 'Gagal mencatat cetak ulang struk');
  }
  return typeof data === 'number' ? data : Number(data || 1);
}

/**
 * Toggles services.is_active via server RPC for Owner, Manager, or staff with
 * can_manage_service_availability = true (without touching master prices).
 */
export async function toggleServiceAvailabilityRpc(
  serviceId: string,
  isActive: boolean
): Promise<{ id: string; name: string; is_active: boolean }> {
  const { data, error } = await (supabase as any).rpc('toggle_service_availability', {
    p_service_id: serviceId,
    p_is_active: isActive,
  });
  if (error) {
    throw new Error(error.message || 'Gagal mengubah status ketersediaan layanan');
  }
  return data as { id: string; name: string; is_active: boolean };
}
