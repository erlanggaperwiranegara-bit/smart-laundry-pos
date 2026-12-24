import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Archive,
  ArrowLeft,
  BarChart3,
  Boxes,
  Building2,
  ClipboardList,
  Home,
  Landmark,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Printer,
  Shirt,
  Sparkles,
  TrendingUp,
  UserCog,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { StoreSelector } from '@/components/stores/StoreSelector';
import { PrinterSettingsModal } from '@/components/thermal/PrinterSettingsModal';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { useThermalPrinter } from '@/contexts/ThermalPrinterContext';
import { getBranchCodeByStore, isOwnerRole, ROLE_LABELS } from '@/types/laundryPro88';

interface AppLayoutProps {
  children: React.ReactNode;
}

interface NavGroup {
  groupLabel: string;
  items: Array<{
    label: string;
    path: string;
    icon: React.ComponentType<{ className?: string }>;
  }>;
}

export const AppLayout: React.FC<AppLayoutProps> = ({ children }) => {
  const { appRole, canIron, homePermissions, user, signOut } = useAuth();
  const { currentStore, userStores, archivedAssignedStore } = useStore();
  const { settings: printerSettings, connectionStatus: printerConnStatus } = useThermalPrinter();
  const location = useLocation();
  const navigate = useNavigate();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [printerSettingsOpen, setPrinterSettingsOpen] = useState(false);

  const isFieldRole =
    appRole === 'kasir' ||
    appRole === 'operator' ||
    appRole === 'setrika' ||
    appRole === 'delivery';
  const isOwner = isOwnerRole(appRole);
  const activeUserStores = userStores.filter((s) => s.is_active !== false);
  const canUseBranchSwitcher = isOwner || activeUserStores.length > 1;
  const isHomeRoute = location.pathname === '/home';
  const branchCode = getBranchCodeByStore(currentStore?.store_id, currentStore?.store_name);

  const handleLogout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  // Graceful screen if a non-owner staff user's assigned branch has been archived by Owner
  if (!isOwner && archivedAssignedStore && !currentStore) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border-2 border-amber-300 bg-white shadow-lg p-6 text-center space-y-4">
          <div className="h-14 w-14 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
            <Archive className="h-7 w-7" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-black text-slate-900">Cabang Sedang Dinonaktifkan</h1>
            <p className="text-sm text-slate-600">
              Cabang penempatan Anda (<b>{archivedAssignedStore.store_name || 'Cabang'}</b>) saat ini dinonaktifkan / diarsipkan oleh Owner.
            </p>
            <p className="text-xs text-slate-500">
              Data riwayat transaksi tetap aman. Silakan hubungi Owner jika cabang perlu diaktifkan kembali atau Anda perlu dipindahkan ke cabang lain.
            </p>
          </div>
          <Button
            type="button"
            onClick={handleLogout}
            className="w-full h-12 font-extrabold bg-slate-900 hover:bg-slate-800 text-white rounded-xl"
          >
            <LogOut className="h-4 w-4 mr-2" />
            Keluar dari Akun
          </Button>
        </div>
      </div>
    );
  }

  // Field roles (Kasir, Operator/Setrika, Delivery) on /home render their own dedicated,
  // distraction-free tablet header & workspace with ZERO sidebar/admin clutter.
  if (isFieldRole && isHomeRoute) {
    return (
      <div className="min-h-screen bg-slate-100/80">
        <main className="mx-auto max-w-6xl px-4 py-4 sm:px-6 sm:py-5">{children}</main>
      </div>
    );
  }

  // Field roles on secondary operational pages (e.g., Kasir on /pos or /order-history)
  if (isFieldRole) {
    return (
      <div className="min-h-screen bg-slate-100/80 flex flex-col">
        <header className="sticky top-0 z-40 border-b bg-white shadow-sm">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate('/home')}
              className="h-12 px-4 text-sm sm:text-base font-bold gap-2 border-slate-300"
            >
              <ArrowLeft className="h-5 w-5" />
              <span>Kembali ke Beranda {ROLE_LABELS[appRole]}</span>
            </Button>

            <div className="flex items-center gap-2">
              {appRole === 'kasir' && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPrinterSettingsOpen(true)}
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
                {user?.full_name}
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
        <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-4 sm:px-6 sm:py-6">
          {children}
        </main>
        <PrinterSettingsModal open={printerSettingsOpen} onOpenChange={setPrinterSettingsOpen} />
      </div>
    );
  }

  // Grouped Sidebar Navigation for Owner & Manager (ZERO horizontal scrolling!)
  const navGroups: NavGroup[] = isOwner
    ? [
        {
          groupLabel: 'Operasional',
          items: [
            { label: 'Dashboard', path: '/home', icon: Home },
            { label: 'Produksi & Order', path: '/order-history', icon: ClipboardList },
            { label: 'Input Order', path: '/pos', icon: Plus },
            { label: 'Pelanggan', path: '/customers', icon: Users },
            { label: 'Layanan', path: '/services', icon: Wrench },
            { label: 'Gudang', path: '/warehouse', icon: Boxes },
            { label: 'Kasbon Karyawan', path: '/kasbon', icon: Wallet },
          ],
        },
        {
          groupLabel: 'Manajemen Owner',
          items: [
            { label: 'Cabang & Toko', path: '/stores', icon: Building2 },
            { label: 'Laporan & Keuangan', path: '/revenue-report', icon: BarChart3 },
            { label: 'Analitik, CRM & Forecast', path: '/analytics', icon: TrendingUp },
            { label: 'Setoran Bank & QRIS', path: '/reconciliation', icon: Landmark },
            { label: 'Karyawan & Akses', path: '/employees', icon: UserCog },
            { label: 'Log Aktivitas', path: '/audit-logs', icon: Activity },
          ],
        },
      ]
    : [
        {
          groupLabel: 'Operasional Cabang',
          items: [
            { label: 'Dashboard', path: '/home', icon: Home },
            { label: 'Produksi & Order', path: '/order-history', icon: ClipboardList },
            ...(homePermissions.can_create_order
              ? [{ label: 'Input Order', path: '/pos', icon: Plus }]
              : []),
            { label: 'Pelanggan', path: '/customers', icon: Users },
            { label: 'Layanan', path: '/services', icon: Wrench },
            { label: 'Gudang', path: '/warehouse', icon: Boxes },
            { label: 'Kasbon Karyawan', path: '/kasbon', icon: Wallet },
            { label: 'Setoran Bank & QRIS', path: '/reconciliation', icon: Landmark },
            ...(canIron ? [{ label: 'Setrika', path: '/setrika', icon: Shirt }] : []),
            { label: 'Kinerja Setrika', path: '/ironing-performance', icon: Sparkles },
          ],
        },
      ];

  const handleNavClick = (path: string) => {
    navigate(path);
    setMobileMenuOpen(false);
  };

  const renderSidebarNav = (collapsed: boolean) => (
    <div className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5">
      {navGroups.map((group) => (
        <div key={group.groupLabel} className="space-y-1">
          {!collapsed && (
            <p className="px-3 pb-1 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              {group.groupLabel}
            </p>
          )}
          {group.items.map(({ label, path, icon: Icon }) => {
            const active = location.pathname === path;
            return (
              <button
                key={path}
                type="button"
                title={collapsed ? label : undefined}
                onClick={() => handleNavClick(path)}
                className={`w-full min-h-[46px] rounded-xl px-3 py-2 flex items-center gap-3 font-bold text-sm transition-all ${
                  collapsed ? 'justify-center px-0' : ''
                } ${
                  active
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                {!collapsed && <span className="truncate">{label}</span>}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-100/80 flex">
      {/* Desktop / Tablet Landscape Collapsible Left Sidebar */}
      <aside
        className={`hidden lg:flex flex-col sticky top-0 h-screen bg-white border-r border-slate-200 shadow-sm shrink-0 transition-all duration-200 ${
          sidebarCollapsed ? 'w-20' : 'w-64'
        }`}
      >
        {/* Brand Header */}
        <div className="h-16 px-3.5 border-b flex items-center justify-between gap-2">
          <div className={`flex items-center gap-2.5 min-w-0 ${sidebarCollapsed ? 'justify-center w-full' : ''}`}>
            <div className="h-10 w-10 rounded-xl bg-blue-600 text-white flex items-center justify-center font-black text-base shrink-0">
              88
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <p className="font-extrabold text-slate-900 text-sm leading-tight truncate">
                  Laundry Pro 88
                </p>
                <Badge className="bg-slate-900 text-white text-[10px] font-bold mt-0.5">
                  {ROLE_LABELS[appRole]}
                </Badge>
              </div>
            )}
          </div>
          {!sidebarCollapsed && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              title="Perkecil Sidebar"
              onClick={() => setSidebarCollapsed(true)}
              className="h-9 w-9 text-slate-500 hover:text-slate-800 shrink-0"
            >
              <PanelLeftClose className="h-4 w-4" />
            </Button>
          )}
        </div>

        {renderSidebarNav(sidebarCollapsed)}

        {/* Sidebar Footer: Expand button (when collapsed) & Logout */}
        <div className="p-2.5 border-t space-y-1.5">
          {sidebarCollapsed && (
            <Button
              type="button"
              variant="ghost"
              title="Perbesar Sidebar"
              onClick={() => setSidebarCollapsed(false)}
              className="w-full h-11 justify-center text-slate-600"
            >
              <PanelLeftOpen className="h-5 w-5" />
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            title={sidebarCollapsed ? 'Keluar (Logout)' : undefined}
            onClick={handleLogout}
            className={`w-full h-11 font-bold text-rose-700 border-rose-200 hover:bg-rose-50 ${
              sidebarCollapsed ? 'px-0 justify-center' : 'justify-start px-3'
            }`}
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {!sidebarCollapsed && <span className="ml-2">Keluar (Logout)</span>}
          </Button>
        </div>
      </aside>

      {/* Mobile / Portrait Tablet Slide-Over Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-white h-full shadow-2xl flex flex-col">
            <div className="h-16 px-4 border-b flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl bg-blue-600 text-white flex items-center justify-center font-black text-sm">
                  88
                </div>
                <div>
                  <p className="font-extrabold text-slate-900 text-sm">Laundry Pro 88</p>
                  <Badge className="bg-slate-900 text-white text-[10px] font-bold">
                    {ROLE_LABELS[appRole]}
                  </Badge>
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setMobileMenuOpen(false)}
                className="h-10 w-10"
              >
                <X className="h-5 w-5" />
              </Button>
            </div>
            {renderSidebarNav(false)}
            <div className="p-3 border-t">
              <Button
                type="button"
                variant="outline"
                onClick={handleLogout}
                className="w-full h-11 font-bold text-rose-700 border-rose-200 hover:bg-rose-50"
              >
                <LogOut className="h-4 w-4 mr-2" />
                Keluar (Logout)
              </Button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Slim Top Bar */}
        <header className="sticky top-0 z-30 h-16 border-b bg-white/95 backdrop-blur px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Buka Menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden h-11 w-11 shrink-0"
            >
              <Menu className="h-5 w-5" />
            </Button>
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-slate-900 truncate">
                {user?.full_name || user?.email}
              </p>
              <p className="text-xs text-slate-500 hidden sm:block">
                {ROLE_LABELS[appRole]} •{' '}
                {isOwner
                  ? 'Akses Semua Cabang'
                  : activeUserStores.length > 1
                    ? `Cabang Aktif: ${branchCode} (${activeUserStores.length} cabang)`
                    : `Cabang ${branchCode}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPrinterSettingsOpen(true)}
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

        {/* Key operational pages by active store_id so switching branches cleanly resets
            drafts, open modals, and Realtime channel subscriptions without cross-branch leakage */}
        <main
          key={location.pathname === '/stores' ? 'stores-mgmt' : currentStore?.store_id || 'no-store'}
          className="flex-1 mx-auto w-full max-w-7xl px-4 py-5 sm:px-6 sm:py-6"
        >
          {children}
        </main>
      </div>
      <PrinterSettingsModal open={printerSettingsOpen} onOpenChange={setPrinterSettingsOpen} />
    </div>
  );
};
