import {
  isAdminOrManagerRole,
  isOwnerRole,
  ROLE_LABELS,
  type AppRole,
} from '@/types/laundryPro88';
import {
  canUserIron,
  isPureIroningRole,
  resolveActionPermissions,
  resolveHomePermissions,
  type ActionPermissions88,
  type HomePermissions88,
  type PartialActionPermissions88,
  type PartialHomePermissions88,
} from '@/utils/homePermissions';

export interface PermissionProfileInput {
  id?: string | null;
  role?: string | null;
  app_role?: AppRole | string | null;
  store_id?: string | null;
  can_iron?: boolean | null;
  all_branches?: boolean | null;
  home_permissions?: PartialHomePermissions88;
  action_permissions?: PartialActionPermissions88;
}

export interface UserPermissions {
  appRole: AppRole;
  isOwner: boolean;
  isManager: boolean;
  isFieldRole: boolean;
  isPureSetrika: boolean;
  canIron: boolean;

  // Core module capabilities (Single Source of Truth)
  canAccessPOS: boolean;
  canAccessOrderHistory: boolean;
  canAccessCustomers: boolean;
  canAccessExpenses: boolean;
  canAccessIroningQueue: boolean;
  canAccessIroningPerformance: boolean;
  canAccessDelivery: boolean;
  canAccessWarehouse: boolean;
  canEditOrVoidWarehouse: boolean;
  canConfirmBranchDistribution: boolean;
  canAccessKasbon: boolean;
  canSubmitCustomDeposit: boolean;
  canVerifyCustomDeposit: boolean;
  canAccessMonthlyClosing: boolean;
  canAccessOwnerReports: boolean;
  canAccessPayroll: boolean;
  canViewProductionCommission: boolean;
  canManageMasterData: boolean;
  canAccessServices: boolean;

  // Granular JSONB permissions
  homePermissions: HomePermissions88;
  actionPermissions: ActionPermissions88;
}

export type PermissionCapabilityKey = {
  [K in keyof UserPermissions]: UserPermissions[K] extends boolean ? K : never;
}[keyof UserPermissions];

export type NavIconKey =
  | 'home'
  | 'orders'
  | 'pos'
  | 'customers'
  | 'services'
  | 'warehouse'
  | 'kasbon'
  | 'stores'
  | 'reports'
  | 'analytics'
  | 'reconciliation'
  | 'employees'
  | 'audit'
  | 'setrika'
  | 'ironing_performance';

export type NavTone = 'default' | 'purple' | 'indigo' | 'cyan' | 'emerald' | 'blue';

export interface NavigationItem {
  id: string;
  label: string;
  path: string;
  icon: NavIconKey;
  group: string;
  tone?: NavTone;
  /** Shown as a direct action button in field-role workspace headers (Kasir/Setrika/Delivery). */
  showInFieldHeader?: boolean;
}

export interface NavigationGroup {
  groupLabel: string;
  items: NavigationItem[];
}

export interface RoleBadgeMeta {
  label: string;
  tone: 'blue' | 'purple' | 'orange' | 'slate' | 'emerald';
}

export function resolveNormalizedAppRole(
  profile?: PermissionProfileInput | null
): AppRole {
  if (!profile) return 'kasir';
  const raw = (profile.app_role || '').toLowerCase();
  if (
    raw === 'owner' ||
    raw === 'manager' ||
    raw === 'kepala_cabang' ||
    raw === 'kasir' ||
    raw === 'setrika' ||
    raw === 'operator' ||
    raw === 'delivery'
  ) {
    return raw as AppRole;
  }
  return profile.role === 'laundry_owner' ? 'owner' : 'kasir';
}

/**
 * Single Source of Truth for evaluating every role, dual-role flag (`can_iron`),
 * `home_permissions`, and `action_permissions` across the entire app.
 */
export function evaluateUserPermissions(
  profile?: PermissionProfileInput | null
): UserPermissions {
  const appRole = resolveNormalizedAppRole(profile);
  const isOwner =
    isOwnerRole(appRole) ||
    (profile?.role === 'laundry_owner' && !profile?.app_role);
  const isManager = !isOwner && isAdminOrManagerRole(appRole);
  const isPureSetrika = isPureIroningRole(appRole);
  const isDelivery = appRole === 'delivery';
  const isKasir = !isOwner && !isManager && !isPureSetrika && !isDelivery;
  const isFieldRole = isKasir || isPureSetrika || isDelivery;

  const canIron = isOwner ? true : canUserIron(profile, appRole);
  const homePermissions = resolveHomePermissions(appRole, profile?.home_permissions);
  const actionPermissions = resolveActionPermissions(appRole, profile?.action_permissions);

  const canAccessPOS = isOwner || ((isManager || isKasir) && homePermissions.can_create_order);
  const canAccessOrderHistory = isOwner || isManager || isKasir;
  const canAccessCustomers = isOwner || isManager || isKasir;
  const canAccessExpenses = isOwner || ((isManager || isKasir) && homePermissions.can_record_expense);
  const canAccessIroningQueue = isOwner || canIron;
  const canAccessIroningPerformance = isOwner || isManager;
  const canAccessDelivery = isOwner || isDelivery;
  const canAccessWarehouse = isOwner || isManager;
  const canEditOrVoidWarehouse = isOwner;
  const canConfirmBranchDistribution = isOwner || isManager || isKasir || isPureSetrika || canIron;
  const canAccessKasbon = Boolean(profile);
  const canSubmitCustomDeposit = isOwner || isManager;
  const canVerifyCustomDeposit = isOwner;
  const canAccessMonthlyClosing = isOwner;
  const canAccessOwnerReports = isOwner;
  const canAccessPayroll = isOwner;
  const canViewProductionCommission = isOwner;
  const canManageMasterData = isOwner;
  const canAccessServices =
    isOwner || isManager || Boolean(actionPermissions.can_manage_service_availability);

  return {
    appRole,
    isOwner,
    isManager,
    isFieldRole,
    isPureSetrika,
    canIron,
    canAccessPOS,
    canAccessOrderHistory,
    canAccessCustomers,
    canAccessExpenses,
    canAccessIroningQueue,
    canAccessIroningPerformance,
    canAccessDelivery,
    canAccessWarehouse,
    canEditOrVoidWarehouse,
    canConfirmBranchDistribution,
    canAccessKasbon,
    canSubmitCustomDeposit,
    canVerifyCustomDeposit,
    canAccessMonthlyClosing,
    canAccessOwnerReports,
    canAccessPayroll,
    canViewProductionCommission,
    canManageMasterData,
    canAccessServices,
    homePermissions,
    actionPermissions,
  };
}

/**
 * Generates visible role badges consistently across every header (including dual-role badges).
 */
export function getRoleBadges(profile?: PermissionProfileInput | null): RoleBadgeMeta[] {
  const perms = evaluateUserPermissions(profile);
  const badges: RoleBadgeMeta[] = [];

  if (perms.isOwner) {
    badges.push({ label: ROLE_LABELS.owner, tone: 'slate' });
  } else if (perms.isManager) {
    badges.push({ label: ROLE_LABELS[perms.appRole], tone: 'blue' });
    if (perms.canIron) {
      badges.push({ label: 'Rangkap Setrika', tone: 'purple' });
    }
  } else if (perms.isPureSetrika) {
    badges.push({ label: 'Setrika', tone: 'purple' });
  } else if (perms.appRole === 'delivery') {
    badges.push({ label: 'Peran: Delivery', tone: 'orange' });
    if (perms.canIron) {
      badges.push({ label: 'Rangkap Setrika', tone: 'purple' });
    }
  } else {
    badges.push({ label: 'Kasir', tone: 'blue' });
    if (perms.canIron) {
      badges.push({ label: 'Rangkap Setrika', tone: 'purple' });
    }
  }

  return badges;
}

/**
 * Single Source of Truth for navigation items across Sidebar (Owner/Manager)
 * AND Workspace Header buttons (Kasir/Setrika/Delivery).
 */
export function getNavigationItems(profile?: PermissionProfileInput | null): NavigationItem[] {
  if (!profile) return [];
  const p = evaluateUserPermissions(profile);
  const items: NavigationItem[] = [];

  if (p.isOwner) {
    items.push(
      { id: 'home', label: 'Dashboard', path: '/home', icon: 'home', group: 'Operasional' },
      { id: 'orders', label: 'Produksi & Order', path: '/order-history', icon: 'orders', group: 'Operasional' },
      { id: 'pos', label: 'Input Order', path: '/pos', icon: 'pos', group: 'Operasional' },
      { id: 'customers', label: 'Pelanggan', path: '/customers', icon: 'customers', group: 'Operasional' },
      { id: 'services', label: 'Layanan', path: '/services', icon: 'services', group: 'Operasional' },
      { id: 'warehouse', label: 'Gudang', path: '/warehouse', icon: 'warehouse', group: 'Operasional' },
      { id: 'kasbon', label: 'Kasbon Karyawan', path: '/kasbon', icon: 'kasbon', group: 'Operasional' },
      { id: 'stores', label: 'Cabang & Toko', path: '/stores', icon: 'stores', group: 'Manajemen Owner' },
      { id: 'reports', label: 'Laporan & Keuangan', path: '/revenue-report', icon: 'reports', group: 'Manajemen Owner' },
      { id: 'analytics', label: 'Analitik, CRM & Forecast', path: '/analytics', icon: 'analytics', group: 'Manajemen Owner' },
      { id: 'reconciliation', label: 'Setoran Bank & QRIS', path: '/reconciliation', icon: 'reconciliation', group: 'Manajemen Owner' },
      { id: 'employees', label: 'Karyawan & Akses', path: '/employees', icon: 'employees', group: 'Manajemen Owner' },
      { id: 'audit', label: 'Log Aktivitas', path: '/audit-logs', icon: 'audit', group: 'Manajemen Owner' }
    );
    return items;
  }

  if (p.isManager) {
    items.push(
      { id: 'home', label: 'Dashboard', path: '/home', icon: 'home', group: 'Operasional Cabang' },
      { id: 'orders', label: 'Produksi & Order', path: '/order-history', icon: 'orders', group: 'Operasional Cabang' }
    );
    if (p.canAccessPOS) {
      items.push({ id: 'pos', label: 'Input Order', path: '/pos', icon: 'pos', group: 'Operasional Cabang' });
    }
    items.push(
      { id: 'customers', label: 'Pelanggan', path: '/customers', icon: 'customers', group: 'Operasional Cabang' },
      { id: 'services', label: 'Layanan', path: '/services', icon: 'services', group: 'Operasional Cabang' },
      { id: 'warehouse', label: 'Gudang', path: '/warehouse', icon: 'warehouse', group: 'Operasional Cabang' },
      { id: 'kasbon', label: 'Kasbon Karyawan', path: '/kasbon', icon: 'kasbon', group: 'Operasional Cabang' },
      { id: 'reconciliation', label: 'Setoran Bank & QRIS', path: '/reconciliation', icon: 'reconciliation', group: 'Operasional Cabang' }
    );
    if (p.canAccessIroningQueue) {
      items.push({ id: 'setrika', label: 'Setrika', path: '/setrika', icon: 'setrika', group: 'Operasional Cabang', tone: 'purple' });
    }
    if (p.canAccessIroningPerformance) {
      items.push({ id: 'ironing_performance', label: 'Kinerja Setrika', path: '/ironing-performance', icon: 'ironing_performance', group: 'Operasional Cabang' });
    }
    return items;
  }

  // Field Roles: Kasir, Setrika, Delivery
  items.push({
    id: 'home',
    label: `Beranda ${ROLE_LABELS[p.appRole]}`,
    path: '/home',
    icon: 'home',
    group: 'Menu Lapangan',
    showInFieldHeader: false,
  });

  // Any non-pure-setrika field role with can_iron = true (Kasir + can_iron, Delivery + can_iron)
  if (p.canAccessIroningQueue && !p.isPureSetrika) {
    items.push({
      id: 'setrika',
      label: 'Setrika',
      path: '/setrika',
      icon: 'setrika',
      group: 'Menu Lapangan',
      tone: 'purple',
      showInFieldHeader: true,
    });
  }

  if (p.canAccessServices) {
    items.push({
      id: 'services',
      label: 'Status Layanan',
      path: '/services',
      icon: 'services',
      group: 'Menu Lapangan',
      tone: 'cyan',
      showInFieldHeader: true,
    });
  }

  if (p.canAccessKasbon) {
    items.push({
      id: 'kasbon',
      label: 'Kasbon',
      path: '/kasbon',
      icon: 'kasbon',
      group: 'Menu Lapangan',
      tone: 'indigo',
      showInFieldHeader: true,
    });
  }

  return items;
}

export function getNavigationGroups(profile?: PermissionProfileInput | null): NavigationGroup[] {
  const flat = getNavigationItems(profile);
  const groupMap = new Map<string, NavigationItem[]>();
  for (const item of flat) {
    const arr = groupMap.get(item.group) || [];
    arr.push(item);
    groupMap.set(item.group, arr);
  }
  return Array.from(groupMap.entries()).map(([groupLabel, items]) => ({
    groupLabel,
    items,
  }));
}

/**
 * Maps every protected app route to its required capability key in `UserPermissions`.
 */
export const ROUTE_CAPABILITY_MAP: Record<string, PermissionCapabilityKey | null> = {
  '/home': null, // All authenticated users
  '/pos': 'canAccessPOS',
  '/order-history': 'canAccessOrderHistory',
  '/customers': 'canAccessCustomers',
  '/expenses': 'canAccessExpenses',
  '/services': 'canAccessServices',
  '/warehouse': 'canAccessWarehouse',
  '/setrika': 'canAccessIroningQueue',
  '/ironing-performance': 'canAccessIroningPerformance',
  '/kasbon': 'canAccessKasbon',
  '/reconciliation': 'canSubmitCustomDeposit',
  '/revenue-report': 'canAccessOwnerReports',
  '/analytics': 'canAccessOwnerReports',
  '/stores': 'canManageMasterData',
  '/employees': 'canManageMasterData',
  '/audit-logs': 'canManageMasterData',
  '/whatsapp-broadcast': 'canManageMasterData',
};

export function canAccessRoute(
  profile: PermissionProfileInput | null | undefined,
  pathname: string
): boolean {
  if (!profile) return false;
  const cleanPath = pathname.split('?')[0].replace(/\/+$/, '') || '/';
  const requiredKey = ROUTE_CAPABILITY_MAP[cleanPath];
  if (requiredKey === undefined || requiredKey === null) return true;
  const perms = evaluateUserPermissions(profile);
  return Boolean(perms[requiredKey]);
}
