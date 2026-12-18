import type { AppRole } from '@/types/laundryPro88';

export interface HomePermissions88 {
  show_daily_revenue: boolean;
  can_record_expense: boolean;
  can_close_shift: boolean;
  can_create_order: boolean;
  can_pickup_order: boolean;
  show_tab_washer_dryer: boolean;
  show_tab_ironing_progress: boolean;
  show_tab_ready_rack: boolean;
  show_tab_hold: boolean;
}

export type HomePermissionKey = keyof HomePermissions88;

export type PartialHomePermissions88 = Partial<HomePermissions88> | null | undefined;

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
    show_tab_ironing_progress: Boolean(perms.show_tab_ironing_progress),
    show_tab_ready_rack: Boolean(perms.show_tab_ready_rack),
    show_tab_hold: Boolean(perms.show_tab_hold),
  };
}

export function countCustomOverrides(
  appRole: AppRole | string | null | undefined,
  raw: PartialHomePermissions88
): number {
  if (!raw || typeof raw !== 'object') return 0;
  const defaults = getDefaultHomePermissionsForRole(appRole);
  let count = 0;
  for (const item of HOME_PERMISSION_ITEMS) {
    if (typeof raw[item.key] === 'boolean' && raw[item.key] !== defaults[item.key]) {
      count += 1;
    }
  }
  return count;
}

export type KasirHomeTab = 'washer_dryer' | 'ironing_progress' | 'ready_rack' | 'attention';

export function getAllowedKasirTabs(perms: HomePermissions88): KasirHomeTab[] {
  const tabs: KasirHomeTab[] = [];
  if (perms.show_tab_washer_dryer) tabs.push('washer_dryer');
  if (perms.show_tab_ironing_progress) tabs.push('ironing_progress');
  if (perms.show_tab_ready_rack) tabs.push('ready_rack');
  if (perms.show_tab_hold) tabs.push('attention');
  return tabs;
}
