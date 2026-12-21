import type { AppRole } from '@/types/laundryPro88';

export interface HomePermissions88 {
  show_daily_revenue: boolean;
  can_record_expense: boolean;
  can_close_shift: boolean;
  can_create_order: boolean;
  can_pickup_order: boolean;
  show_tab_washer_dryer: boolean;
  show_tab_ironing_queue: boolean;
  show_tab_ironing_progress: boolean;
  show_tab_ready_rack: boolean;
  show_tab_hold: boolean;
}

export type HomePermissionKey = keyof HomePermissions88;

export type PartialHomePermissions88 = Partial<HomePermissions88> | null | undefined;

export interface ActionPermissions88 {
  // Diskon & Harga
  can_give_discount: boolean;
  max_discount_amount: number | null;
  max_discount_percent: number | null;
  can_edit_price: boolean;
  // Pengajuan, Batal & Refund
  can_request_refund: boolean;
  can_cancel_order: boolean;
  can_refund_order: boolean;
  cancel_window_hours: number | null;
  // Pengeluaran & Kas (Opsi 1: > max_expense_amount wajib foto nota)
  max_expense_amount: number | null;
  // Data Pelanggan & Laporan
  can_view_full_phone: boolean;
  can_export_excel: boolean;
  order_history_days: number | null;
  // Operasional & Cetak
  can_reprint_receipt: boolean;
  can_change_rack: boolean;
  can_manage_service_availability: boolean;
}

export type ActionPermissionBoolKey =
  | 'can_give_discount'
  | 'can_edit_price'
  | 'can_request_refund'
  | 'can_cancel_order'
  | 'can_refund_order'
  | 'can_view_full_phone'
  | 'can_export_excel'
  | 'can_reprint_receipt'
  | 'can_change_rack'
  | 'can_manage_service_availability';

export type ActionPermissionNumKey =
  | 'max_discount_amount'
  | 'max_discount_percent'
  | 'cancel_window_hours'
  | 'max_expense_amount'
  | 'order_history_days';

export type PartialActionPermissions88 = Partial<ActionPermissions88> | null | undefined;

export const HOME_PERMISSION_ITEMS: Array<{
  key: HomePermissionKey;
  label: string;
  description: string;
  group: 'header_actions' | 'home_tabs';
}> = [
  {
    key: 'show_daily_revenue',
    label: 'Panel Pendapatan Masuk Hari Ini',
    description: 'Menampilkan CASH, EDC, QRIS, TRANSFER, Total Bersih, Piutang & Refund Batal',
    group: 'header_actions',
  },
  {
    key: 'can_record_expense',
    label: 'Tombol Catat Pengeluaran',
    description: 'Mengizinkan input pengeluaran operasional (ikut divalidasi di RLS Supabase)',
    group: 'header_actions',
  },
  {
    key: 'can_close_shift',
    label: 'Tombol Tutup Shift / Cek Laci',
    description: 'Mengizinkan tutup shift & rekap laci kasir (ikut divalidasi di RLS Supabase)',
    group: 'header_actions',
  },
  {
    key: 'can_create_order',
    label: 'Tombol + Tambah Pesanan Baru',
    description: 'Mengizinkan akses input pesanan baru / POS (ikut divalidasi di RLS Supabase)',
    group: 'header_actions',
  },
  {
    key: 'can_pickup_order',
    label: 'Tombol Pengambilan Laundry',
    description: 'Mengizinkan tombol pencarian cepat & serah terima pengambilan laundry',
    group: 'header_actions',
  },
  {
    key: 'show_tab_washer_dryer',
    label: 'Tab Masuk Washer & Dryer',
    description: 'Menampilkan tab antrean cuci & pengeringan di Beranda Kasir',
    group: 'home_tabs',
  },
  {
    key: 'show_tab_ironing_queue',
    label: 'Tab Antrean Setrika',
    description: 'Menampilkan order Setrika Saja, Satuan, Sepatu/Tas/Dry Clean & selesai dryer sebelum diklaim',
    group: 'home_tabs',
  },
  {
    key: 'show_tab_ironing_progress',
    label: 'Tab Sedang Disetrika',
    description: 'Menampilkan tab order yang sedang disetrika beserta tombol Kirim WA',
    group: 'home_tabs',
  },
  {
    key: 'show_tab_ready_rack',
    label: 'Tab Siap Diambil di Rak',
    description: 'Menampilkan tab pesanan selesai di rak & serah terima pelanggan',
    group: 'home_tabs',
  },
  {
    key: 'show_tab_hold',
    label: 'Tab Tertahan / Perhatian',
    description: 'Menampilkan tab order selisih potong, revisi pending, & mendekati deadline',
    group: 'home_tabs',
  },
];

export const ACTION_PERMISSION_BOOL_ITEMS: Array<{
  key: ActionPermissionBoolKey;
  label: string;
  description: string;
  group: 'discount_price' | 'cancel_refund' | 'customer_report' | 'operations_print';
}> = [
  {
    key: 'can_give_discount',
    label: 'Beri Diskon Manual',
    description: 'Mengizinkan input diskon (% / Rp) di POS (divalidasi di UI & RLS Supabase)',
    group: 'discount_price',
  },
  {
    key: 'can_edit_price',
    label: 'Edit Harga Satuan di Keranjang',
    description: 'Mengizinkan ubah harga satuan item secara manual di POS (default: hanya Owner)',
    group: 'discount_price',
  },
  {
    key: 'can_request_refund',
    label: 'Ajukan Batal / Revisi / Refund',
    description: 'Mengizinkan mengirim pengajuan batal/revisi/refund ke antrean approval Manager/Owner',
    group: 'cancel_refund',
  },
  {
    key: 'can_cancel_order',
    label: 'Batalkan Order Langsung',
    description: 'Mengizinkan pembatalan order langsung (edit/batal mundur 30 hari tetap khusus Owner)',
    group: 'cancel_refund',
  },
  {
    key: 'can_refund_order',
    label: 'Proses Refund Langsung',
    description: 'Mengizinkan pencatatan pengembalian dana ke tabel order_refunds (divalidasi RLS)',
    group: 'cancel_refund',
  },
  {
    key: 'can_view_full_phone',
    label: 'Lihat Nomor WA Penuh',
    description: 'Jika OFF, nomor tampil disensor (0852-****-0388), tapi tombol Kirim WA tetap aktif',
    group: 'customer_report',
  },
  {
    key: 'can_export_excel',
    label: 'Export Excel (.xlsx)',
    description: 'Mengizinkan unduh file Excel dari daftar Pelanggan, Gudang, dan Rekap Setrika',
    group: 'customer_report',
  },
  {
    key: 'can_reprint_receipt',
    label: 'Cetak Ulang Struk',
    description: 'Mengizinkan cetak struk lebih dari 1x (reprint_count & Log Aktivitas selalu dicatat)',
    group: 'operations_print',
  },
  {
    key: 'can_change_rack',
    label: 'Pindah Lokasi Rak',
    description: 'Mengizinkan mengubah lokasi rak setelah order tersimpan di rak (divalidasi trigger DB)',
    group: 'operations_print',
  },
  {
    key: 'can_manage_service_availability',
    label: 'Aktif/Nonaktifkan Layanan Sementara',
    description: 'Mengizinkan ON/OFF ketersediaan layanan saat mesin rusak tanpa akses ubah harga master',
    group: 'operations_print',
  },
];

export const ACTION_PERMISSION_NUM_KEYS: ActionPermissionNumKey[] = [
  'max_discount_amount',
  'max_discount_percent',
  'cancel_window_hours',
  'max_expense_amount',
  'order_history_days',
];

export function isPureIroningRole(appRole?: AppRole | string | null): boolean {
  return appRole === 'setrika' || appRole === 'operator';
}

export function getDefaultCanIronForRole(appRole?: AppRole | string | null): boolean {
  return isPureIroningRole(appRole);
}

export function canUserIron(
  user?: { app_role?: AppRole | string | null; can_iron?: boolean | null } | null,
  fallbackRole?: AppRole | string | null
): boolean {
  const role = user?.app_role ?? fallbackRole;
  if (isPureIroningRole(role)) return true;
  return Boolean(user?.can_iron);
}

export function getDefaultHomePermissionsForRole(
  appRole?: AppRole | string | null
): HomePermissions88 {
  if (
    appRole === 'owner' ||
    appRole === 'manager' ||
    appRole === 'kepala_cabang' ||
    appRole === 'kasir'
  ) {
    return {
      show_daily_revenue: true,
      can_record_expense: true,
      can_close_shift: true,
      can_create_order: true,
      can_pickup_order: true,
      show_tab_washer_dryer: true,
      show_tab_ironing_queue: true,
      show_tab_ironing_progress: true,
      show_tab_ready_rack: true,
      show_tab_hold: true,
    };
  }

  return {
    show_daily_revenue: false,
    can_record_expense: false,
    can_close_shift: false,
    can_create_order: false,
    can_pickup_order: false,
    show_tab_washer_dryer: false,
    show_tab_ironing_queue: false,
    show_tab_ironing_progress: false,
    show_tab_ready_rack: false,
    show_tab_hold: false,
  };
}

export function resolveHomePermissions(
  appRole?: AppRole | string | null,
  raw?: PartialHomePermissions88
): HomePermissions88 {
  const defaults = getDefaultHomePermissionsForRole(appRole);
  if (appRole === 'owner') {
    return defaults;
  }
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const resolved: HomePermissions88 = { ...defaults };
  for (const item of HOME_PERMISSION_ITEMS) {
    const val = raw[item.key];
    if (typeof val === 'boolean') {
      resolved[item.key] = val;
    }
  }
  return resolved;
}

export function sanitizeHomePermissionsForSave(
  perms: HomePermissions88 | null
): HomePermissions88 | null {
  if (!perms) return null;
  return {
    show_daily_revenue: Boolean(perms.show_daily_revenue),
    can_record_expense: Boolean(perms.can_record_expense),
    can_close_shift: Boolean(perms.can_close_shift),
    can_create_order: Boolean(perms.can_create_order),
    can_pickup_order: Boolean(perms.can_pickup_order),
    show_tab_washer_dryer: Boolean(perms.show_tab_washer_dryer),
    show_tab_ironing_queue: Boolean(perms.show_tab_ironing_queue),
    show_tab_ironing_progress: Boolean(perms.show_tab_ironing_progress),
    show_tab_ready_rack: Boolean(perms.show_tab_ready_rack),
    show_tab_hold: Boolean(perms.show_tab_hold),
  };
}

export function getDefaultActionPermissionsForRole(
  appRole?: AppRole | string | null
): ActionPermissions88 {
  if (appRole === 'owner') {
    return {
      can_give_discount: true,
      max_discount_amount: null,
      max_discount_percent: null,
      can_edit_price: true,
      can_request_refund: true,
      can_cancel_order: true,
      can_refund_order: true,
      cancel_window_hours: null,
      max_expense_amount: null,
      can_view_full_phone: true,
      can_export_excel: true,
      order_history_days: null,
      can_reprint_receipt: true,
      can_change_rack: true,
      can_manage_service_availability: true,
    };
  }

  if (appRole === 'manager' || appRole === 'kepala_cabang') {
    return {
      can_give_discount: true,
      max_discount_amount: null,
      max_discount_percent: null,
      can_edit_price: false,
      can_request_refund: true,
      can_cancel_order: true,
      can_refund_order: true,
      cancel_window_hours: null,
      max_expense_amount: null,
      can_view_full_phone: true,
      can_export_excel: true,
      order_history_days: null,
      can_reprint_receipt: true,
      can_change_rack: true,
      can_manage_service_availability: true,
    };
  }

  if (appRole === 'kasir') {
    return {
      can_give_discount: false,
      max_discount_amount: null,
      max_discount_percent: null,
      can_edit_price: false,
      can_request_refund: true,
      can_cancel_order: false,
      can_refund_order: false,
      cancel_window_hours: null,
      max_expense_amount: null,
      can_view_full_phone: true,
      can_export_excel: false,
      order_history_days: null,
      can_reprint_receipt: true,
      can_change_rack: true,
      can_manage_service_availability: false,
    };
  }

  if (appRole === 'delivery') {
    return {
      can_give_discount: false,
      max_discount_amount: null,
      max_discount_percent: null,
      can_edit_price: false,
      can_request_refund: false,
      can_cancel_order: false,
      can_refund_order: false,
      cancel_window_hours: null,
      max_expense_amount: null,
      can_view_full_phone: true,
      can_export_excel: false,
      order_history_days: null,
      can_reprint_receipt: false,
      can_change_rack: false,
      can_manage_service_availability: false,
    };
  }

  // setrika / operator
  return {
    can_give_discount: false,
    max_discount_amount: null,
    max_discount_percent: null,
    can_edit_price: false,
    can_request_refund: false,
    can_cancel_order: false,
    can_refund_order: false,
    cancel_window_hours: null,
    max_expense_amount: null,
    can_view_full_phone: false,
    can_export_excel: false,
    order_history_days: null,
    can_reprint_receipt: false,
    can_change_rack: false,
    can_manage_service_availability: false,
  };
}

export function resolveActionPermissions(
  appRole?: AppRole | string | null,
  raw?: PartialActionPermissions88
): ActionPermissions88 {
  const defaults = getDefaultActionPermissionsForRole(appRole);
  if (appRole === 'owner') {
    return defaults;
  }
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }

  const resolved: ActionPermissions88 = { ...defaults };
  for (const item of ACTION_PERMISSION_BOOL_ITEMS) {
    const val = raw[item.key];
    if (typeof val === 'boolean') {
      resolved[item.key] = val;
    }
  }
  for (const numKey of ACTION_PERMISSION_NUM_KEYS) {
    const val = raw[numKey];
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      resolved[numKey] = val;
    } else if (val === null) {
      resolved[numKey] = null;
    }
  }
  return resolved;
}

export function sanitizeActionPermissionsForSave(
  perms: ActionPermissions88 | null
): Record<string, boolean | number> | null {
  if (!perms) return null;
  const cleaned: Record<string, boolean | number> = {};
  for (const item of ACTION_PERMISSION_BOOL_ITEMS) {
    cleaned[item.key] = Boolean(perms[item.key]);
  }
  for (const numKey of ACTION_PERMISSION_NUM_KEYS) {
    const val = perms[numKey];
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      cleaned[numKey] = val;
    }
  }
  return cleaned;
}

export function countCustomOverrides(
  appRole: AppRole | string | null | undefined,
  rawHome: PartialHomePermissions88,
  rawAction?: PartialActionPermissions88
): number {
  let count = 0;
  if (rawHome && typeof rawHome === 'object') {
    const defaults = getDefaultHomePermissionsForRole(appRole);
    for (const item of HOME_PERMISSION_ITEMS) {
      if (typeof rawHome[item.key] === 'boolean' && rawHome[item.key] !== defaults[item.key]) {
        count += 1;
      }
    }
  }
  if (rawAction && typeof rawAction === 'object') {
    const actionDefaults = getDefaultActionPermissionsForRole(appRole);
    for (const item of ACTION_PERMISSION_BOOL_ITEMS) {
      if (
        typeof rawAction[item.key] === 'boolean' &&
        rawAction[item.key] !== actionDefaults[item.key]
      ) {
        count += 1;
      }
    }
    for (const numKey of ACTION_PERMISSION_NUM_KEYS) {
      const val = rawAction[numKey];
      if (typeof val === 'number' && Number.isFinite(val) && val !== actionDefaults[numKey]) {
        count += 1;
      }
    }
  }
  return count;
}

export type KasirHomeTab =
  | 'washer_dryer'
  | 'ironing_queue'
  | 'ironing_progress'
  | 'ready_rack'
  | 'attention';

export function getAllowedKasirTabs(perms: HomePermissions88): KasirHomeTab[] {
  const tabs: KasirHomeTab[] = [];
  if (perms.show_tab_washer_dryer) tabs.push('washer_dryer');
  if (perms.show_tab_ironing_queue) tabs.push('ironing_queue');
  if (perms.show_tab_ironing_progress) tabs.push('ironing_progress');
  if (perms.show_tab_ready_rack) tabs.push('ready_rack');
  if (perms.show_tab_hold) tabs.push('attention');
  return tabs;
}

/**
 * Masks an Indonesian phone number as "0852-****-0388" when `can_view_full_phone = false`.
 * WhatsApp links still use the underlying unmasked number behind the scenes.
 */
export function maskPhoneNumber(phone?: string | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '-';
  const local = digits.startsWith('62') ? `0${digits.slice(2)}` : digits;
  if (local.length <= 6) {
    return `${local.slice(0, 2)}****`;
  }
  const prefix = local.slice(0, 4);
  const last4 = local.slice(-4);
  return `${prefix}-****-${last4}`;
}

export function formatPhoneForUser(
  phone: string | null | undefined,
  canViewFullPhone: boolean
): string {
  if (!phone || !phone.trim()) return '-';
  return canViewFullPhone ? phone : maskPhoneNumber(phone);
}

/**
 * Validates a manual discount against ActionPermissions88 (matches DB private.is_discount_allowed).
 */
export function validateDiscountByPermissions(
  subtotal: number,
  discountAmount: number,
  perms: ActionPermissions88
): { allowed: boolean; reason?: string } {
  if (discountAmount <= 0) return { allowed: true };
  if (!perms.can_give_discount) {
    return {
      allowed: false,
      reason: 'Akun Anda tidak memiliki izin memberikan diskon manual.',
    };
  }
  if (perms.max_discount_amount !== null && discountAmount > perms.max_discount_amount) {
    return {
      allowed: false,
      reason: `Diskon melebihi batas maksimal Rp ${perms.max_discount_amount.toLocaleString('id-ID')}.`,
    };
  }
  if (perms.max_discount_percent !== null && subtotal > 0) {
    const pct = (discountAmount * 100) / subtotal;
    if (pct > perms.max_discount_percent + 0.01) {
      return {
        allowed: false,
        reason: `Diskon (${pct.toFixed(1)}%) melebihi batas maksimal ${perms.max_discount_percent}%.`,
      };
    }
  }
  return { allowed: true };
}

/**
 * Checks whether a non-owner user may directly cancel an order within cancel_window_hours.
 */
export function canCancelOrderByWindow(
  orderCreatedAt: string | Date | null | undefined,
  perms: ActionPermissions88,
  isOwner: boolean,
  now: Date = new Date()
): { allowed: boolean; reason?: string } {
  if (isOwner) return { allowed: true };
  if (!perms.can_cancel_order) {
    return { allowed: false, reason: 'Anda tidak memiliki izin membatalkan order secara langsung.' };
  }
  if (perms.cancel_window_hours === null) return { allowed: true };

  const created = orderCreatedAt ? new Date(orderCreatedAt) : now;
  if (Number.isNaN(created.getTime())) return { allowed: true };

  if (perms.cancel_window_hours <= 0) {
    const toWibDate = (d: Date) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);
    if (toWibDate(created) !== toWibDate(now)) {
      return {
        allowed: false,
        reason: 'Pembatalan langsung hanya diizinkan pada shift/hari yang sama.',
      };
    }
    return { allowed: true };
  }

  const diffMs = now.getTime() - created.getTime();
  if (diffMs > perms.cancel_window_hours * 3600 * 1000) {
    return {
      allowed: false,
      reason: `Batas waktu pembatalan (${perms.cancel_window_hours} jam setelah input) telah terlewati.`,
    };
  }
  return { allowed: true };
}
