import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Boxes,
  Building2,
  ClipboardList,
  Home,
  Landmark,
  LogOut,
  Menu,
  Plus,
  Printer,
  Shirt,
  Sparkles,
  TrendingUp,
  UserCog,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { StoreSelector } from '@/components/stores/StoreSelector';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { useThermalPrinter } from '@/contexts/ThermalPrinterContext';
import { getBranchCodeByStore, ROLE_LABELS } from '@/types/laundryPro88';
import {
  evaluateUserPermissions,
  getNavigationItems,
  getRoleBadges,
  type NavIconKey,
  type NavTone,
  type RoleBadgeMeta,
} from '@/lib/permissions';

export const NAV_ICON_MAP: Record<NavIconKey, React.ComponentType<{ className?: string }>> = {
  home: Home,
  orders: ClipboardList,
  pos: Plus,
  customers: Users,
  services: Wrench,
  warehouse: Boxes,
  kasbon: Wallet,
  stores: Building2,
  reports: BarChart3,
  analytics: TrendingUp,
  reconciliation: Landmark,
  employees: UserCog,
  audit: Activity,
  setrika: Sparkles,
  ironing_performance: Shirt,
};

function getFieldNavButtonClass(tone: NavTone | undefined, compact: boolean): string {
  const heightCls = compact ? 'h-11 px-3 text-xs' : 'h-12 px-3.5 text-sm';
  if (tone === 'purple') {
    return `${heightCls} font-extrabold bg-purple-600 hover:bg-purple-700 text-white rounded-xl shadow-sm`;
  }
  if (tone === 'cyan') {
    return `${heightCls} font-bold border-cyan-300 text-cyan-900 bg-cyan-50/70 hover:bg-cyan-100 rounded-xl`;
  }
  if (tone === 'indigo') {
    return `${heightCls} font-bold border-indigo-300 text-indigo-900 bg-indigo-50/70 hover:bg-indigo-100 rounded-xl`;
  }
  return `${heightCls} font-bold border-slate-300 text-slate-800 bg-white hover:bg-slate-50 rounded-xl`;
}

function getRoleBadgeClass(tone: RoleBadgeMeta['tone'], compact: boolean): string {
  const sizeCls = compact ? 'text-[11px]' : '';
  if (tone === 'purple') return `bg-purple-100 text-purple-900 border border-purple-300 font-bold ${sizeCls}`;
  if (tone === 'orange') return `bg-orange-100 text-orange-900 border border-orange-300 font-bold ${sizeCls}`;
  if (tone === 'blue') return `bg-blue-100 text-blue-800 border border-blue-300 font-bold ${sizeCls}`;
  if (tone === 'emerald') return `bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold ${sizeCls}`;
  return `bg-slate-900 text-white font-bold ${sizeCls}`;
}

export interface AppHeaderTopbarProps {
  variant: 'topbar';
  mode: 'admin' | 'field_secondary';
  onOpenMobileMenu?: () => void;
  onOpenPrinterSettings?: () => void;
}

export interface AppHeaderWorkspaceProps {
  variant: 'workspace';
  title: string;
  subtitle: React.ReactNode;
  accentColor?: 'blue' | 'purple' | 'orange';
  compact?: boolean;
  /** When embedded inside a secondary route (e.g. /setrika), topbar already holds back/logout. */
  embedded?: boolean;
  /** Optional workspace-specific actions (e.g. Catat Pengeluaran, Tutup Shift, Printer, Segarkan). */
  extraActions?: React.ReactNode;
  /** Optional bottom strip inside the header card (e.g. Setrika date + active count). */
  footerBar?: React.ReactNode;
}

export type AppHeaderProps = AppHeaderTopbarProps | AppHeaderWorkspaceProps;

/**
 * Unified Navigation & Header Component (Single Source of Truth).
 * All role menus, dual-role shortcuts (e.g. Delivery + can_iron, Kasir + can_iron),
 * and role badges are derived strictly from `src/lib/permissions.ts`.
 */
export const AppHeader: React.FC<AppHeaderProps> = (props) => {
  const { user, signOut } = useAuth();
  const { currentStore, userStores } = useStore();
  const { settings: printerSettings, connectionStatus: printerConnStatus } = useThermalPrinter();
  const navigate = useNavigate();
  const location = useLocation();

  if (!user) return null;

  const perms = evaluateUserPermissions(user);
  const navItems = getNavigationItems(user);
  const roleBadges = getRoleBadges(user);
  const branchCode = getBranchCodeByStore(
    currentStore?.store_id || user.store_id || '',
    currentStore?.store_name
  );
  const activeUserStores = userStores.filter((s) => s.is_active !== false);
  const canUseBranchSwitcher = perms.isOwner || activeUserStores.length > 1;

  const handleLogout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  // =========================================================================
  // VARIANT 1: TOPBAR (AppLayout for Owner/Manager & Field Secondary Pages)
  // =========================================================================
  if (props.variant === 'topbar') {
    if (props.mode === 'field_secondary') {
      return (
        <header className="sticky top-0 z-40 border-b bg-white shadow-sm">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate('/home')}
              className="h-12 px-4 text-sm sm:text-base font-bold gap-2 border-slate-300"
            >
              <ArrowLeft className="h-5 w-5" />
              <span>Kembali ke Beranda {ROLE_LABELS[perms.appRole]}</span>
            </Button>

            <div className="flex items-center gap-2">
              {perms.appRole === 'kasir' && props.onOpenPrinterSettings && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={props.onOpenPrinterSettings}
                  className="h-11 px-3 text-xs font-bold border-slate-300 text-slate-800"
                  title="Pengaturan Printer Thermal"
                >
                  <Printer className="h-4 w-4 sm:mr-1.5 text-blue-600" />
                  <span className="hidden sm:inline">Printer {printerSettings.paperWidth}mm</span>
                </Button>
              )}
              <Badge className="bg-blue-600 text-white font-mono text-xs px-2.5 py-1">
                {branchCode}
              </Badge>
              <span className="hidden sm:inline text-sm font-semibold text-slate-700">
                {user.full_name || user.email}
              </span>
              <Button
                type="button"
                variant="ghost"
                onClick={handleLogout}
                className="h-12 px-3 text-rose-700 hover:bg-rose-50 hover:text-rose-800 font-semibold"
              >
                <LogOut className="h-4 w-4 sm:mr-1.5" />
                <span className="hidden sm:inline">Keluar</span>
              </Button>
            </div>
          </div>
        </header>
      );
    }

    // Owner & Manager slim top bar
    return (
      <header className="sticky top-0 z-30 h-16 border-b bg-white/95 backdrop-blur px-4 sm:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {props.onOpenMobileMenu && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Buka Menu"
              onClick={props.onOpenMobileMenu}
              className="lg:hidden h-11 w-11 shrink-0"
            >
              <Menu className="h-5 w-5" />
            </Button>
          )}
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-slate-900 truncate">
              {user.full_name || user.email}
            </p>
            <p className="text-xs text-slate-500 hidden sm:block">
              {ROLE_LABELS[perms.appRole]} •{' '}
              {perms.isOwner
                ? 'Akses Semua Cabang'
                : activeUserStores.length > 1
                  ? `Cabang Aktif: ${branchCode} (${activeUserStores.length} cabang)`
                  : `Cabang ${branchCode}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {props.onOpenPrinterSettings && (
            <Button
              type="button"
              variant="outline"
              onClick={props.onOpenPrinterSettings}
              className="h-10 px-3 text-xs font-bold border-slate-300 text-slate-800 hover:bg-slate-50"
              title="Pengaturan Printer Thermal"
            >
              <Printer className="h-4 w-4 sm:mr-1.5 text-blue-600" />
              <span className="hidden md:inline">Printer ({printerSettings.paperWidth}mm)</span>
              {printerSettings.printMethod === 'web_bluetooth' && (
                <span
                  className={`ml-1.5 h-2 w-2 rounded-full inline-block ${
                    printerConnStatus === 'connected' ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
              )}
            </Button>
          )}
          {canUseBranchSwitcher ? (
            <StoreSelector />
          ) : (
            <Badge
              variant="outline"
              className="h-10 px-3 text-xs font-bold border-blue-200 bg-blue-50 text-blue-900"
            >
              {currentStore?.store_name || `Cabang ${branchCode}`}
            </Badge>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={handleLogout}
            className="lg:hidden h-10 px-3 text-xs font-bold text-rose-700 border-rose-200"
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </header>
    );
  }

  // =========================================================================
  // VARIANT 2: WORKSPACE HEADER (Kasir, Setrika, Delivery Home Views)
  // =========================================================================
  const {
    title,
    subtitle,
    accentColor = 'blue',
    compact = false,
    embedded = false,
    extraActions,
    footerBar,
  } = props;

  const cardBorderCls =
    accentColor === 'purple'
      ? 'border-purple-200'
      : accentColor === 'orange'
        ? 'border-orange-200'
        : 'border-slate-200';
  const branchBgCls =
    accentColor === 'purple'
      ? 'bg-purple-600'
      : accentColor === 'orange'
        ? 'bg-orange-600'
        : 'bg-blue-600';

  // Permission-driven navigation buttons (exclude current route & omit when embedded inside AppLayout)
  const fieldNavButtons = embedded
    ? []
    : navItems.filter(
        (item) => item.showInFieldHeader && item.path !== location.pathname
      );

  return (
    <Card className={`${cardBorderCls} shadow-sm rounded-2xl bg-white`}>
      <CardContent className={compact ? 'p-3.5 sm:p-4 space-y-3' : 'p-4 sm:p-5 space-y-3'}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`${compact ? 'h-11 w-11 text-base' : 'h-12 w-12 text-lg'} rounded-xl ${branchBgCls} text-white flex items-center justify-center font-black shrink-0`}
            >
              {branchCode}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <h1
                  className={`${compact ? 'text-base sm:text-lg' : 'text-lg sm:text-xl'} font-black text-slate-900 truncate`}
                >
                  {title}
                </h1>
                {roleBadges.map((b) => (
                  <Badge key={b.label} className={getRoleBadgeClass(b.tone, compact)}>
                    {b.label}
                  </Badge>
                ))}
              </div>
              <p className={`${compact ? 'text-xs' : 'text-xs sm:text-sm'} text-slate-600 font-medium`}>
                {subtitle}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Permission-driven navigation items from src/lib/permissions.ts */}
            {fieldNavButtons.map((item) => {
              const Icon = NAV_ICON_MAP[item.icon] || Sparkles;
              const isSolid = item.tone === 'purple';
              return (
                <Button
                  key={item.id}
                  type="button"
                  variant={isSolid ? 'default' : 'outline'}
                  onClick={() => navigate(item.path)}
                  className={getFieldNavButtonClass(item.tone, compact)}
                >
                  <Icon className={`${compact ? 'h-4 w-4 sm:mr-1.5' : 'h-4 w-4 mr-1.5'}`} />
                  <span className={compact ? 'hidden sm:inline' : ''}>{item.label}</span>
                </Button>
              );
            })}

            {/* Workspace-local actions (e.g. Pengeluaran, Tutup Shift, Printer, Segarkan) */}
            {extraActions}

            {!embedded && (
              <Button
                type="button"
                variant="outline"
                onClick={handleLogout}
                className={`${compact ? 'h-11 px-3 text-xs' : 'h-12 px-4 text-sm'} font-bold border-rose-200 text-rose-700 hover:bg-rose-50 rounded-xl`}
              >
                <LogOut className={compact ? 'h-4 w-4 sm:mr-1.5' : 'h-5 w-5 mr-1.5'} />
                <span className={compact ? 'hidden sm:inline' : ''}>
                  {compact ? 'Keluar' : 'Logout'}
                </span>
              </Button>
            )}
          </div>
        </div>

        {footerBar}
      </CardContent>
    </Card>
  );
};
