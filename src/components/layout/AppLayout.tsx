import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Archive,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PrinterSettingsModal } from '@/components/thermal/PrinterSettingsModal';
import { AppHeader, NAV_ICON_MAP } from '@/components/layout/AppHeader';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { ROLE_LABELS } from '@/types/laundryPro88';
import {
  evaluateUserPermissions,
  getNavigationGroups,
} from '@/lib/permissions';

interface AppLayoutProps {
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({ children }) => {
  const { user, signOut } = useAuth();
  const { currentStore, archivedAssignedStore } = useStore();
  const location = useLocation();
  const navigate = useNavigate();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [printerSettingsOpen, setPrinterSettingsOpen] = useState(false);

  const perms = evaluateUserPermissions(user);
  const navGroups = getNavigationGroups(user);
  const isHomeRoute = location.pathname === '/home';

  const handleLogout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  // Graceful screen if a non-owner staff user's assigned branch has been archived by Owner
  if (!perms.isOwner && archivedAssignedStore && !currentStore) {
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

  // Field roles (Kasir, Setrika, Delivery) on /home render their workspace with shared AppHeader
  // (variant="workspace") for a distraction-free tablet interface without sidebar clutter.
  if (perms.isFieldRole && isHomeRoute) {
    return (
      <div className="min-h-screen bg-slate-100/80">
        <main className="mx-auto max-w-6xl px-4 py-4 sm:px-6 sm:py-5">{children}</main>
      </div>
    );
  }

  // Field roles on secondary operational pages (e.g., /pos, /setrika, /kasbon, /order-history)
  if (perms.isFieldRole) {
    return (
      <div className="min-h-screen bg-slate-100/80 flex flex-col">
        <AppHeader
          variant="topbar"
          mode="field_secondary"
          onOpenPrinterSettings={() => setPrinterSettingsOpen(true)}
        />
        <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-4 sm:px-6 sm:py-6">
          {children}
        </main>
        <PrinterSettingsModal open={printerSettingsOpen} onOpenChange={setPrinterSettingsOpen} />
      </div>
    );
  }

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
          {group.items.map((item) => {
            const Icon = NAV_ICON_MAP[item.icon];
            const active = location.pathname === item.path;
            return (
              <button
                key={item.path}
                type="button"
                title={collapsed ? item.label : undefined}
                onClick={() => handleNavClick(item.path)}
                className={`w-full min-h-[46px] rounded-xl px-3 py-2 flex items-center gap-3 font-bold text-sm transition-all ${
                  collapsed ? 'justify-center px-0' : ''
                } ${
                  active
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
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
                  {ROLE_LABELS[perms.appRole]}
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
                    {ROLE_LABELS[perms.appRole]}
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
        <AppHeader
          variant="topbar"
          mode="admin"
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenPrinterSettings={() => setPrinterSettingsOpen(true)}
        />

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
