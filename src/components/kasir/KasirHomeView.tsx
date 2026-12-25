import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  FileWarning,
  LogOut,
  MapPin,
  MessageCircle,
  PackageCheck,
  Phone,
  Play,
  Plus,
  Printer,
  QrCode,
  Receipt,
  Search,
  Shirt,
  Sparkles,
  UserCheck,
  Wallet,
  Waves,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import {
  recordPaymentEvent,
  useDailyRevenueLedger,
} from '@/hooks/useDailyRevenueLedger';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { CloseShiftModal } from '@/components/kasir/CloseShiftModal';
import { QuickPickupModal } from '@/components/kasir/QuickPickupModal';
import { KasirExpenseModal } from '@/components/kasir/KasirExpenseModal';
import { PrinterSettingsModal } from '@/components/thermal/PrinterSettingsModal';
import { BranchIncomingShipmentsCard } from '@/components/warehouse/BranchIncomingShipmentsCard';
import { ProductionQueueBoard } from '@/components/production/ProductionQueueBoard';
import { useThermalPrinter } from '@/contexts/ThermalPrinterContext';
import {
  FinishDryerModal,
  HandoverVerificationModal,
  RevisionRequestModal,
  StartWasherModal,
} from '@/components/orders/ProductionActionModals';
import { OrderOutputActionsDialog } from '@/components/pos/OrderOutputActionsDialog';
import {
  STATUS_META,
  buildIroningWAMessage,
  buildOrderCreatedWAMessage,
  buildReadyPickupWAMessage,
  buildWashingWAMessage,
  buildWhatsAppUrl,
  formatPaymentStatusLabel,
  formatRp,
  formatTimeID,
  formatTodayDateID,
  getBranchCodeByStore,
  getLast4Phone,
  getOrderDisplayCode,
  getOrderFinalPcs,
  getRemainingBalance,
  type LaundryOrder88,
  type PaymentMethod88,
} from '@/types/laundryPro88';
import {
  getOrderItemTypeBadges,
  isOrderDirectSetrika,
  isOrderKasirDoesIroning,
  isOrderKasirOnly,
  isOrderNonIroningSetrika,
} from '@/utils/orderRouting';
import {
  formatPhoneForUser,
  getAllowedKasirTabs,
  type KasirHomeTab,
} from '@/utils/homePermissions';
import { computeEstimatedSessionWIB, formatDateTimeWIB } from '@/utils/estimatedSession';
import {
  getCompletedTodayOrders,
  getUnifiedOrderStatusBadge,
  searchKasirOrders,
} from '@/utils/kasirSearch';
import { logAuditEvent } from '@/services/auditLogService';

const NEAR_DEADLINE_MS = 6 * 3600 * 1000;

export const KasirHomeView: React.FC = () => {
  const { user, canIron, homePermissions, actionPermissions, clockInAt, signOut } = useAuth();
  const { currentStore } = useStore();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const allowedTabs = useMemo(() => getAllowedKasirTabs(homePermissions), [homePermissions]);
  const [activeTab, setActiveTab] = useState<KasirHomeTab>(() => allowedTabs[0] || 'washer_dryer');
  const [quickSearchInput, setQuickSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showCompletedToday, setShowCompletedToday] = useState(false);
  const [claimingOrderId, setClaimingOrderId] = useState<string | null>(null);
  const [showCloseShift, setShowCloseShift] = useState(false);
  const [showQuickPickup, setShowQuickPickup] = useState(false);
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [showPrinterSettings, setShowPrinterSettings] = useState(false);
  const { settings: printerSettings, connectionStatus: printerConnStatus } = useThermalPrinter();

  // Debounce Find Otomatis (~200ms) for smooth instant filtering across all tabs
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(quickSearchInput.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [quickSearchInput]);

  // Keep activeTab always synced to the first allowed tab if Owner disables a tab
  useEffect(() => {
    if (allowedTabs.length > 0 && !allowedTabs.includes(activeTab)) {
      setActiveTab(allowedTabs[0]);
    }
  }, [allowedTabs, activeTab]);

  // Action modal states
  const [washerOrder, setWasherOrder] = useState<LaundryOrder88 | null>(null);
  const [dryerOrder, setDryerOrder] = useState<LaundryOrder88 | null>(null);
  const [handoverOrder, setHandoverOrder] = useState<LaundryOrder88 | null>(null);
  const [revisionOrder, setRevisionOrder] = useState<LaundryOrder88 | null>(null);
  const [outputOrder, setOutputOrder] = useState<LaundryOrder88 | null>(null);

  const storeId = currentStore?.store_id || '';
  const branchCode = getBranchCodeByStore(storeId, currentStore?.store_name);
  const cashierName = user?.full_name || user?.email || 'Kasir';

  const {
    data: revenue = {
      cash: 0,
      edc: 0,
      qris: 0,
      transfer: 0,
      total: 0,
      paymentCount: 0,
      todayOrderTurnover: 0,
      todayOrderCount: 0,
      previousOrdersSettledToday: 0,
      unpaidReceivablesToday: 0,
      unpaidCountToday: 0,
      events: [],
    },
    invalidate: invalidateRevenue,
  } = useDailyRevenueLedger(storeId ? [storeId] : []);

  const { data: orders = [], refetch: refetchOrders } = useQuery({
    queryKey: ['orders', 'kasir-home', storeId],
    enabled: !!storeId,
    refetchInterval: 15000,
    queryFn: async (): Promise<LaundryOrder88[]> => {
      const { data, error } = await supabase
        .from('orders')
        .select('*, order_items(*)')
        .eq('store_id', storeId)
        .eq('order_items.store_id', storeId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as unknown as LaundryOrder88[];
    },
  });

  // Realtime subscription on public.orders for this branch so orders claimed/finished
  // by setrika staff (or dual-role staff) immediately appear/move without manual reload.
  useEffect(() => {
    if (!storeId || typeof (supabase as any).channel !== 'function') return;
    const channel = (supabase as any)
      .channel(`kasir-orders-${storeId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `store_id=eq.${storeId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['orders', 'kasir-home', storeId] });
          void queryClient.invalidateQueries({ queryKey: ['production-work-units'] });
          void refetchOrders();
        }
      )
      .subscribe();

    return () => {
      try {
        void (supabase as any).removeChannel?.(channel);
      } catch {
        // ignore channel cleanup errors
      }
    };
  }, [storeId, queryClient, refetchOrders]);

  const refreshAll = () => {
    invalidateRevenue();
    queryClient.invalidateQueries({ queryKey: ['orders'] });
    queryClient.invalidateQueries({ queryKey: ['production-work-units'] });
    void refetchOrders();
  };

  const updateOrder = async (order: LaundryOrder88, patch: Record<string, unknown>) => {
    const { error } = await supabase
      .from('orders')
      .update(patch)
      .eq('id', order.id)
      .eq('store_id', storeId);
    if (error) throw error;
    refreshAll();
  };

  // Filtered tab datasets
  const washerDryerOrders = useMemo(
    () => orders.filter((o) => ['in_queue', 'washer'].includes(o.execution_status)),
    [orders]
  );

  // New Tab 2: Antrean Setrika — dryer_done (Setrika Saja, Satuan, Sepatu/Tas/Dry Clean/Sandal, & selesai dryer belum diklaim)
  const ironingQueueOrders = useMemo(
    () =>
      orders
        .filter((o) => o.execution_status === 'dryer_done')
        .sort((a, b) => {
          const aTime = a.created_at ? new Date(a.created_at).getTime() : 0;
          const bTime = b.created_at ? new Date(b.created_at).getTime() : 0;
          return bTime - aTime;
        }),
    [orders]
  );

  const ironingProgressOrders = useMemo(
    () =>
      orders
        .filter((o) => o.execution_status === 'ironing')
        .sort((a, b) => {
          const aTime = a.ironing_started_at ? new Date(a.ironing_started_at).getTime() : 0;
          const bTime = b.ironing_started_at ? new Date(b.ironing_started_at).getTime() : 0;
          return bTime - aTime;
        }),
    [orders]
  );

  const readyRackOrders = useMemo(
    () => orders.filter((o) => o.execution_status === 'ready_for_pickup'),
    [orders]
  );

  const attentionOrders = useMemo(() => {
    const nowMs = Date.now();
    return orders.filter((o) => {
      if (o.execution_status === 'held_mismatch') return true;
      if (o.revision_request?.status === 'pending') return true;
      if (
        !['completed', 'cancelled', 'ready_for_pickup'].includes(o.execution_status) &&
        o.estimated_completion &&
        new Date(o.estimated_completion).getTime() - nowMs <= NEAR_DEADLINE_MS
      ) {
        return true;
      }
      return false;
    });
  }, [orders]);

  const completedTodayOrders = useMemo(() => getCompletedTodayOrders(orders), [orders]);

  const isSearching = debouncedSearch.length > 0;
  const searchResultOrders = useMemo(
    () => (isSearching ? searchKasirOrders(orders, debouncedSearch, storeId) : []),
    [isSearching, orders, debouncedSearch, storeId]
  );

  const displayedOrders = isSearching
    ? searchResultOrders
    : showCompletedToday
      ? completedTodayOrders
      : activeTab === 'washer_dryer'
        ? washerDryerOrders
        : activeTab === 'ironing_queue'
          ? ironingQueueOrders
          : activeTab === 'ironing_progress'
            ? ironingProgressOrders
            : activeTab === 'ready_rack'
              ? readyRackOrders
              : attentionOrders;

  // Handlers
  const handleStartWasher = async (order: LaundryOrder88, washerPcs: number) => {
    await updateOrder(order, {
      execution_status: 'washer',
      washer_pcs: washerPcs,
      total_qty_pcs: washerPcs,
      mismatch_stage: null,
      mismatch_note: null,
    });
    toast.success(`${getOrderDisplayCode(order)} masuk Proses Washer (${washerPcs} pcs).`);
  };

  const buildCurrentStoreWAMeta = () => ({
    name: currentStore?.store_name || 'Laundry Pro 88',
    address: currentStore?.store_address ?? null,
    phone: currentStore?.store_phone ?? null,
    open_hour: currentStore?.store_open_hour ?? null,
    close_hour: currentStore?.store_close_hour ?? null,
    instagram_handle: currentStore?.store_instagram_handle ?? null,
    google_review_url: currentStore?.store_google_review_url ?? null,
    cashier_name: user?.full_name || null,
  });

  const handleSendWashingWA = async (order: LaundryOrder88) => {
    const msg = buildWashingWAMessage(order, buildCurrentStoreWAMeta());
    window.open(buildWhatsAppUrl(order.customer_phone, msg), '_blank', 'noopener,noreferrer');
    await updateOrder(order, { wa_washed_sent: true });
    toast.success(`WA "Sedang Dicuci" dibuka untuk ${order.customer_name}`);
  };

  const handleFinishDryer = async (
    order: LaundryOrder88,
    dryerPcs: number,
    rackLocation?: string
  ) => {
    const washerPcs = Number(order.washer_pcs || 0);
    if (dryerPcs !== washerPcs) {
      const diff = Math.abs(washerPcs - dryerPcs);
      await updateOrder(order, {
        execution_status: 'held_mismatch',
        dryer_pcs: dryerPcs,
        mismatch_stage: 'dryer',
        mismatch_note: `Selisih ${diff} pcs saat keluar Dryer (Washer: ${washerPcs} pcs vs Dryer: ${dryerPcs} pcs). Cek ulang di mesin sebelum lanjut!`,
      });
      setActiveTab('attention');
      toast.error(
        `TERTAHAN (SELISIH POTONG): ${getOrderDisplayCode(order)} — Washer ${washerPcs} vs Dryer ${dryerPcs} pcs!`
      );
      return;
    }

    if (isOrderKasirOnly(order)) {
      const nowIso = new Date().toISOString();
      const targetRack = rackLocation?.trim() || 'Rak Bawah A1';
      await updateOrder(order, {
        execution_status: 'ready_for_pickup',
        dryer_pcs: dryerPcs,
        rack_location: targetRack,
        rack_stored_at: nowIso,
        mismatch_stage: null,
        mismatch_note: null,
      });
      toast.success(
        `${getOrderDisplayCode(order)} selesai proses Kasir (${dryerPcs} pcs) → Siap Diambil di ${targetRack}!`
      );
      return;
    }

    await updateOrder(order, {
      execution_status: 'dryer_done',
      dryer_pcs: dryerPcs,
      mismatch_stage: null,
      mismatch_note: null,
    });
    toast.success(
      `${getOrderDisplayCode(order)} cocok (${dryerPcs} pcs) → Keranjang Bersih (siap diteruskan ke Setrika)!`
    );
  };

  const handleSendIroningWA = async (order: LaundryOrder88) => {
    const msg = buildIroningWAMessage(order, buildCurrentStoreWAMeta());
    window.open(buildWhatsAppUrl(order.customer_phone, msg), '_blank', 'noopener,noreferrer');
    const sentAt = new Date().toISOString();
    try {
      await updateOrder(order, {
        wa_ironing_sent: true,
        ironing_wa_sent_at: sentAt,
      });
      toast.success(
        `WA "Sedang Disetrika" dibuka untuk ${order.customer_name} (Tercatat ${formatTimeID(sentAt)})`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan status WA Terkirim');
    }
  };

  const handleSendReadyWA = async (order: LaundryOrder88) => {
    const msg = buildReadyPickupWAMessage(order, buildCurrentStoreWAMeta());
    window.open(buildWhatsAppUrl(order.customer_phone, msg), '_blank', 'noopener,noreferrer');
    await updateOrder(order, { wa_ready_sent: true });
    toast.success(`WA "Siap Diambil" dibuka untuk ${order.customer_name}`);
  };

  const handleConfirmHandover = async (
    order: LaundryOrder88,
    settlement?: { paymentMethod: PaymentMethod88; cashReceived?: number }
  ) => {
    const remainingBefore = getRemainingBalance(order);
    const patch: Record<string, unknown> = {
      execution_status: 'completed',
    };
    if (settlement && remainingBefore > 0) {
      patch.payment_status = 'completed';
      patch.payment_method = settlement.paymentMethod;
      patch.payment_amount = order.total_amount;
      if (settlement.cashReceived !== undefined) {
        patch.cash_received = settlement.cashReceived;
      }
      // Record settlement payment today so Daily Revenue immediately increases!
      await recordPaymentEvent({
        order,
        amount: remainingBefore,
        method: settlement.paymentMethod,
        kind: 'settlement',
        cashierName,
      });
    }
    await updateOrder(order, patch);
    toast.success(
      settlement && remainingBefore > 0
        ? `Pelunasan ${formatRp(remainingBefore)} masuk ke Pendapatan Hari Ini & ${getOrderDisplayCode(order)} selesai diserahkan!`
        : `${getOrderDisplayCode(order)} berhasil diserahkan ke pelanggan!`
    );
  };

  const handleSendOrderCreatedWA = (order: LaundryOrder88) => {
    const msg = buildOrderCreatedWAMessage(order, buildCurrentStoreWAMeta());
    window.open(buildWhatsAppUrl(order.customer_phone, msg), '_blank', 'noopener,noreferrer');
    toast.success(`Nota Digital WA dibuka untuk ${order.customer_name}`);
  };

  // Claim order directly from Antrean Setrika (ONLY for dual-role kasir/manager with can_iron = true!)
  const handleClaimStartIroning = async (order: LaundryOrder88) => {
    if (!canIron || !user?.id || !storeId) return;
    setClaimingOrderId(order.id);
    try {
      const startedAt = new Date().toISOString();
      await updateOrder(order, {
        execution_status: 'ironing',
        ironing_staff_id: user.id,
        ironing_staff_name: cashierName,
        ironing_started_at: startedAt,
        mismatch_stage: null,
        mismatch_note: null,
      });
      toast.success(
        `${getOrderDisplayCode(order)} mulai dikerjakan (${cashierName}) → pindah ke Sedang Disetrika!`
      );
      if (homePermissions.show_tab_ironing_progress) {
        setShowCompletedToday(false);
        setActiveTab('ironing_progress');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memulai setrika');
    } finally {
      setClaimingOrderId(null);
    }
  };

  const handleSubmitRevision = async (
    order: LaundryOrder88,
    payload: {
      type: 'cancel' | 'weight_revision';
      reason: string;
      proposedWeightKg?: number;
      proposedTotal?: number;
    }
  ) => {
    if (!actionPermissions.can_request_refund) {
      toast.error('Otoritas ditolak: akun Anda tidak memiliki izin mengajukan batal / revisi / refund.');
      return;
    }
    await updateOrder(order, {
      revision_request: {
        type: payload.type,
        reason: payload.reason,
        proposed_weight_kg: payload.proposedWeightKg,
        proposed_total: payload.proposedTotal,
        requested_by: cashierName,
        requested_at: new Date().toISOString(),
        status: 'pending',
      },
    });
    void logAuditEvent({
      storeId: order.store_id,
      action: 'order_cancel_requested',
      targetType: 'order',
      targetId: order.id,
      details: {
        order_code: getOrderDisplayCode(order),
        customer_name: order.customer_name,
        request_type: payload.type,
        reason: payload.reason,
        proposed_total: payload.proposedTotal ?? null,
      },
    });
    toast.success(
      `Pengajuan ${payload.type === 'cancel' ? 'Pembatalan' : 'Revisi'} untuk ${getOrderDisplayCode(order)} terkirim ke Manager/Owner.`
    );
  };

  const handleLogout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="space-y-5 pb-6">
      {/* a. HEADER RINGKAS KASIR */}
      <Card className="border-slate-200 shadow-sm rounded-2xl bg-white">
        <CardContent className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="h-12 w-12 rounded-xl bg-blue-600 text-white flex items-center justify-center font-black text-lg flex-shrink-0">
              {branchCode}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-black text-slate-900">
                  {currentStore?.store_name || 'Laundry Pro 88'}
                </h1>
                <Badge className="bg-blue-100 text-blue-800 border border-blue-300 font-bold">
                  Kasir
                </Badge>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 font-medium">
                Petugas: <b>{cashierName}</b>
                {clockInAt ? ` (Masuk ${formatTimeID(clockInAt)})` : ''} • {formatTodayDateID()}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canIron && (
              <Button
                type="button"
                onClick={() => navigate('/setrika')}
                className="h-12 px-4 text-sm font-extrabold bg-purple-600 hover:bg-purple-700 text-white rounded-xl shadow-sm"
              >
                <Sparkles className="h-5 w-5 mr-2" />
                Setrika
              </Button>
            )}
            {actionPermissions.can_manage_service_availability && (
              <Button
                type="button"
                variant="outline"
                onClick={() => navigate('/services')}
                className="h-12 px-3.5 text-sm font-bold border-cyan-300 text-cyan-900 bg-cyan-50/70 hover:bg-cyan-100 rounded-xl"
              >
                <Wrench className="h-4 w-4 mr-1.5" />
                Status Layanan
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate('/kasbon')}
              className="h-12 px-3.5 text-sm font-bold border-indigo-300 text-indigo-900 bg-indigo-50/70 hover:bg-indigo-100 rounded-xl"
            >
              <Wallet className="h-4 w-4 mr-1.5" />
              Kasbon
            </Button>
            {homePermissions.can_record_expense && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowExpenseModal(true)}
                className="h-12 px-4 text-sm font-bold border-rose-300 text-rose-800 bg-rose-50/70 hover:bg-rose-100 rounded-xl"
              >
                <Receipt className="h-5 w-5 mr-2" />
                Catat Pengeluaran
              </Button>
            )}
            {homePermissions.can_close_shift && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowCloseShift(true)}
                className="h-12 px-4 text-sm font-bold border-blue-300 text-blue-800 bg-blue-50/70 hover:bg-blue-100 rounded-xl"
              >
                <ClipboardCheck className="h-5 w-5 mr-2" />
                Tutup Shift / Cek Laci
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowPrinterSettings(true)}
              className="h-12 px-3.5 text-sm font-bold border-slate-300 text-slate-800 bg-slate-50 hover:bg-slate-100 rounded-xl"
              title="Pengaturan Printer Thermal"
            >
              <Printer className="h-5 w-5 mr-1.5 text-blue-600" />
              <span>Printer {printerSettings.paperWidth}mm</span>
              {printerSettings.printMethod === 'web_bluetooth' && (
                <span
                  className={`ml-1.5 h-2.5 w-2.5 rounded-full inline-block ${
                    printerConnStatus === 'connected' ? 'bg-emerald-500' : 'bg-slate-400'
                  }`}
                />
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleLogout}
              className="h-12 px-4 text-sm font-bold border-rose-200 text-rose-700 hover:bg-rose-50 rounded-xl"
            >
              <LogOut className="h-5 w-5 mr-1.5" />
              Logout
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Kiriman Gudang Pusat Menunggu Konfirmasi (otomatis sembunyi jika 0) */}
      <BranchIncomingShipmentsCard />

      {/* b. KARTU PENDAPATAN MASUK HARI INI (AUTO-UPDATE REAL-TIME) */}
      {homePermissions.show_daily_revenue && (
      <Card className="border-emerald-200 shadow-md rounded-2xl overflow-hidden bg-white">
        <CardContent className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm sm:text-base font-extrabold uppercase tracking-wide text-slate-700">
                Pendapatan Masuk Hari Ini (Uang Diterima Nyata)
              </h2>
              <p className="text-xs text-slate-500">
                Otomatis menghitung: Order Lunas hari ini + DP hari ini + Pelunasan order kemarin yang dibayar hari ini
              </p>
            </div>
            <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-xs">
              {revenue.paymentCount} transaksi bayar hari ini
            </Badge>
          </div>

          {/* 4 Kotak Sejajar: Cash | EDC | QRIS | Transfer */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-xl border-2 border-emerald-200 bg-emerald-50/70 p-3.5">
              <div className="flex items-center justify-between text-emerald-800 text-xs font-bold mb-1">
                <span>CASH (TUNAI)</span>
                <Banknote className="h-4 w-4" />
              </div>
              <p className="text-xl sm:text-2xl font-black text-slate-900">
                {formatRp(revenue.cash)}
              </p>
            </div>
            <div className="rounded-xl border-2 border-indigo-200 bg-indigo-50/70 p-3.5">
              <div className="flex items-center justify-between text-indigo-800 text-xs font-bold mb-1">
                <span>EDC</span>
                <CreditCard className="h-4 w-4" />
              </div>
              <p className="text-xl sm:text-2xl font-black text-slate-900">
                {formatRp(revenue.edc)}
              </p>
            </div>
            <div className="rounded-xl border-2 border-blue-200 bg-blue-50/70 p-3.5">
              <div className="flex items-center justify-between text-blue-800 text-xs font-bold mb-1">
                <span>QRIS</span>
                <QrCode className="h-4 w-4" />
              </div>
              <p className="text-xl sm:text-2xl font-black text-slate-900">
                {formatRp(revenue.qris)}
              </p>
            </div>
            <div className="rounded-xl border-2 border-cyan-200 bg-cyan-50/70 p-3.5">
              <div className="flex items-center justify-between text-cyan-800 text-xs font-bold mb-1">
                <span>TRANSFER</span>
                <Building2 className="h-4 w-4" />
              </div>
              <p className="text-xl sm:text-2xl font-black text-slate-900">
                {formatRp(revenue.transfer)}
              </p>
            </div>
          </div>

          {/* 1 Baris Besar Menonjol: TOTAL PENDAPATAN HARI INI + Info Piutang */}
          <div className="rounded-2xl bg-slate-900 text-white p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-300">
                TOTAL PENDAPATAN BERSIH HARI INI
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                Belum Lunas / Piutang Hari Ini:{' '}
                <span className="font-bold text-amber-300">
                  {formatRp(revenue.unpaidReceivablesToday)} ({revenue.unpaidCountToday} order — tidak masuk total di kanan)
                </span>
                {revenue.totalRefunds > 0 && (
                  <>
                    {' • '}Refund Batal:{' '}
                    <span className="font-bold text-rose-300">
                      -{formatRp(revenue.totalRefunds)} ({revenue.refundCount} order)
                    </span>
                  </>
                )}
              </p>
            </div>
            <p className="text-3xl sm:text-4xl font-black text-emerald-400 tracking-tight">
              {formatRp(revenue.total)}
            </p>
          </div>
        </CardContent>
      </Card>
      )}

      {/* c. 2 TOMBOL UTAMA BERUKURAN BESAR */}
      {(homePermissions.can_create_order || homePermissions.can_pickup_order) && (
      <div
        className={`grid grid-cols-1 gap-3.5 ${
          homePermissions.can_create_order && homePermissions.can_pickup_order ? 'sm:grid-cols-2' : ''
        }`}
      >
        {homePermissions.can_create_order && (
          <Button
            type="button"
            onClick={() => navigate('/pos')}
            className="h-20 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white shadow-md text-lg sm:text-xl font-black flex items-center justify-center gap-3 active:scale-[0.99]"
          >
            <Plus className="h-7 w-7 stroke-[3]" />
            <span>+ Tambah Pesanan Baru</span>
          </Button>
        )}

        {homePermissions.can_pickup_order && (
          <Button
            type="button"
            onClick={() => setShowQuickPickup(true)}
            className="h-20 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-md text-lg sm:text-xl font-black flex items-center justify-center gap-3 active:scale-[0.99]"
          >
            <Search className="h-7 w-7 stroke-[2.5]" />
            <span>Pengambilan Laundry</span>
          </Button>
        )}
      </div>
      )}

      {/* d. FIND OTOMATIS & DAFTAR KERJA RINGKAS (TAB CEPAT SESUAI OTORITAS) */}
      {allowedTabs.length > 0 ? (
      <Card className="border-slate-200 shadow-sm rounded-2xl bg-white">
        <CardContent className="p-4 sm:p-5 space-y-4">
          {/* Find Otomatis (Cross-Tab Instant Search, debounce ~200ms) + Selesai Hari Ini shortcut */}
          <div className="flex flex-col md:flex-row md:items-center gap-2.5">
            <div className="relative flex-1">
              <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={quickSearchInput}
                onChange={(e) => {
                  setQuickSearchInput(e.target.value);
                  if (e.target.value.trim()) setShowCompletedToday(false);
                }}
                placeholder="Cari cepat (Kode Order / Nama / No. WA / Layanan)..."
                aria-label="Cari cepat lintas tab"
                className="h-12 pl-10 pr-10 text-sm sm:text-base font-semibold bg-slate-50/70 border-2 border-slate-200 focus:bg-white rounded-xl"
              />
              {quickSearchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setQuickSearchInput('');
                    setDebouncedSearch('');
                  }}
                  aria-label="Bersihkan pencarian"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 h-8 w-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setQuickSearchInput('');
                setDebouncedSearch('');
                setShowCompletedToday((prev) => !prev);
              }}
              className={`min-h-[48px] px-3.5 rounded-xl border-2 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 whitespace-nowrap transition-all ${
                showCompletedToday && !isSearching
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-emerald-50/60 text-emerald-950 border-emerald-200 hover:bg-emerald-100/70'
              }`}
            >
              <Zap className="h-4 w-4 shrink-0" />
              <span>Selesai Hari Ini (Instan/Ambil)</span>
              <Badge
                className={
                  showCompletedToday && !isSearching
                    ? 'bg-white text-slate-900 font-black'
                    : 'bg-emerald-200 text-emerald-950 font-black'
                }
              >
                {completedTodayOrders.length}
              </Badge>
            </button>
          </div>

          {isSearching ? (
            <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-blue-950">
              <span>
                Hasil <b>Find Otomatis</b> lintas seluruh status (termasuk Antrean Setrika &amp; Self Service) untuk{' '}
                <b>&ldquo;{debouncedSearch}&rdquo;</b>: <b>{searchResultOrders.length} order</b>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setQuickSearchInput('');
                  setDebouncedSearch('');
                }}
                className="h-8 text-xs font-bold bg-white"
              >
                <X className="h-3.5 w-3.5 mr-1" />
                Kembali ke Tab
              </Button>
            </div>
          ) : (
            <div
              className={`grid grid-cols-1 gap-2 ${
                allowedTabs.length >= 5
                  ? 'sm:grid-cols-2 lg:grid-cols-5'
                  : allowedTabs.length === 4
                    ? 'sm:grid-cols-2 lg:grid-cols-4'
                    : allowedTabs.length === 3
                      ? 'sm:grid-cols-3'
                      : allowedTabs.length === 2
                        ? 'sm:grid-cols-2'
                        : ''
              }`}
            >
              {homePermissions.show_tab_washer_dryer && (
                <button
                  type="button"
                  onClick={() => {
                    setShowCompletedToday(false);
                    setActiveTab('washer_dryer');
                  }}
                  className={`min-h-[54px] rounded-xl border-2 px-3 py-2.5 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                    !showCompletedToday && activeTab === 'washer_dryer'
                      ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                      : 'bg-blue-50/50 text-blue-900 border-blue-200 hover:bg-blue-50'
                  }`}
                >
                  <Waves className="h-4 w-4 shrink-0" />
                  <span>Masuk Washer &amp; Dryer</span>
                  <Badge
                    className={
                      !showCompletedToday && activeTab === 'washer_dryer'
                        ? 'bg-white text-blue-700 font-black'
                        : 'bg-blue-100 text-blue-800 font-black'
                    }
                  >
                    {washerDryerOrders.length}
                  </Badge>
                </button>
              )}

              {homePermissions.show_tab_ironing_queue && (
                <button
                  type="button"
                  onClick={() => {
                    setShowCompletedToday(false);
                    setActiveTab('ironing_queue');
                  }}
                  className={`min-h-[54px] rounded-xl border-2 px-3 py-2.5 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                    !showCompletedToday && activeTab === 'ironing_queue'
                      ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                      : ironingQueueOrders.length > 0
                        ? 'bg-indigo-50 text-indigo-950 border-indigo-300 hover:bg-indigo-100'
                        : 'bg-indigo-50/40 text-indigo-900 border-indigo-200 hover:bg-indigo-50'
                  }`}
                >
                  <Shirt className="h-4 w-4 shrink-0" />
                  <span>Antrean Setrika</span>
                  <Badge
                    className={
                      !showCompletedToday && activeTab === 'ironing_queue'
                        ? 'bg-white text-indigo-700 font-black'
                        : 'bg-indigo-200 text-indigo-950 font-black'
                    }
                  >
                    {ironingQueueOrders.length}
                  </Badge>
                </button>
              )}

              {homePermissions.show_tab_ironing_progress && (
                <button
                  type="button"
                  onClick={() => {
                    setShowCompletedToday(false);
                    setActiveTab('ironing_progress');
                  }}
                  className={`min-h-[54px] rounded-xl border-2 px-3 py-2.5 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                    !showCompletedToday && activeTab === 'ironing_progress'
                      ? 'bg-purple-600 text-white border-purple-700 shadow-sm'
                      : ironingProgressOrders.length > 0
                        ? 'bg-purple-50 text-purple-900 border-purple-300 hover:bg-purple-100'
                        : 'bg-purple-50/40 text-purple-900 border-purple-200 hover:bg-purple-50'
                  }`}
                >
                  <Sparkles className="h-4 w-4 shrink-0" />
                  <span>Sedang Disetrika</span>
                  <Badge
                    className={
                      !showCompletedToday && activeTab === 'ironing_progress'
                        ? 'bg-white text-purple-700 font-black'
                        : 'bg-purple-200 text-purple-900 font-black'
                    }
                  >
                    {ironingProgressOrders.length}
                  </Badge>
                </button>
              )}

              {homePermissions.show_tab_ready_rack && (
                <button
                  type="button"
                  onClick={() => {
                    setShowCompletedToday(false);
                    setActiveTab('ready_rack');
                  }}
                  className={`min-h-[54px] rounded-xl border-2 px-3 py-2.5 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                    !showCompletedToday && activeTab === 'ready_rack'
                      ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                      : 'bg-emerald-50/50 text-emerald-900 border-emerald-200 hover:bg-emerald-50'
                  }`}
                >
                  <PackageCheck className="h-4 w-4 shrink-0" />
                  <span>Siap Diambil di Rak</span>
                  <Badge
                    className={
                      !showCompletedToday && activeTab === 'ready_rack'
                        ? 'bg-white text-emerald-700 font-black'
                        : 'bg-emerald-100 text-emerald-800 font-black'
                    }
                  >
                    {readyRackOrders.length}
                  </Badge>
                </button>
              )}

              {homePermissions.show_tab_hold && (
                <button
                  type="button"
                  onClick={() => {
                    setShowCompletedToday(false);
                    setActiveTab('attention');
                  }}
                  className={`min-h-[54px] rounded-xl border-2 px-3 py-2.5 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                    !showCompletedToday && activeTab === 'attention'
                      ? 'bg-red-600 text-white border-red-700 shadow-sm'
                      : attentionOrders.length > 0
                        ? 'bg-red-50 text-red-800 border-red-300 hover:bg-red-100'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>Tertahan / Perhatian</span>
                  <Badge
                    className={
                      !showCompletedToday && activeTab === 'attention'
                        ? 'bg-white text-red-700 font-black'
                        : attentionOrders.length > 0
                          ? 'bg-red-200 text-red-900 font-black'
                          : 'bg-slate-200 text-slate-700 font-black'
                    }
                  >
                    {attentionOrders.length}
                  </Badge>
                </button>
              )}
            </div>
          )}

          {/* Per-Unit Claim & Assisted Close Panel for Antrean Setrika / Sedang Disetrika */}
          {!isSearching &&
            !showCompletedToday &&
            (activeTab === 'ironing_queue' || activeTab === 'ironing_progress') && (
              <ProductionQueueBoard
                orders={orders}
                canAssistAndReassign
                showPersonalCard={false}
                onChanged={refreshAll}
              />
            )}

          {/* Order Cards List */}
          {!isSearching && !showCompletedToday && activeTab === 'ironing_queue' ? null : displayedOrders.length === 0 ? (
            <div className="rounded-xl border border-dashed py-12 text-center text-base text-slate-500">
              Tidak ada order di daftar ini saat ini.
            </div>
          ) : (
            <div className="space-y-3">
              {displayedOrders.map((order) => {
                const code = getOrderDisplayCode(order);
                const last4 = getLast4Phone(order.customer_phone);
                const pcs = getOrderFinalPcs(order);
                const remaining = getRemainingBalance(order);
                const meta = isSearching || showCompletedToday
                  ? getUnifiedOrderStatusBadge(order)
                  : STATUS_META[order.execution_status] || {
                      label: order.execution_status,
                      colorClass: 'bg-slate-100 text-slate-800',
                    };
                const estSession = computeEstimatedSessionWIB({
                  orderDate: order.order_date || order.created_at,
                  estimatedCompletion: order.estimated_completion,
                  closeHour: currentStore?.store_close_hour,
                  isInstantOrder: Boolean(order.is_instant_order),
                });
                const isOverdue =
                  order.estimated_completion &&
                  !['completed', 'cancelled', 'ready_for_pickup'].includes(order.execution_status) &&
                  new Date(order.estimated_completion).getTime() < Date.now();

                return (
                  <div
                    key={order.id}
                    className={`rounded-2xl border-2 p-4 space-y-3 ${
                      order.execution_status === 'held_mismatch'
                        ? 'border-red-400 bg-red-50/40'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    {/* 4-Layer Anti-Mixup Identity Row */}
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xl font-black text-blue-700 bg-blue-50 border border-blue-200 px-3 py-0.5 rounded-lg">
                            {code}
                          </span>
                          <span className="text-lg font-extrabold text-slate-900">
                            {order.customer_name} (..{last4})
                          </span>
                          <Badge variant="outline" className={`text-xs font-bold ${meta.colorClass}`}>
                            {meta.label}
                          </Badge>
                          {isOrderKasirDoesIroning(order) && (
                            <Badge className="bg-amber-100 text-amber-950 border border-amber-300 text-xs font-extrabold">
                              Kasir: Cuci &amp; Setrika
                            </Badge>
                          )}
                          {isOrderKasirOnly(order) && !isOrderKasirDoesIroning(order) && (
                            <Badge className="bg-cyan-100 text-cyan-950 border border-cyan-300 text-xs font-bold">
                              Jalur Kasir (Langsung Rak)
                            </Badge>
                          )}
                          {isOrderDirectSetrika(order) && (
                            <Badge className="bg-purple-100 text-purple-900 border border-purple-300 text-xs font-bold">
                              {isOrderNonIroningSetrika(order) ? 'Perawatan Non-Pakaian' : 'Langsung Setrika'}
                            </Badge>
                          )}
                          {getOrderItemTypeBadges(order)
                            .filter((b) => b.label !== 'Kasir: Cuci & Setrika')
                            .map((b) => (
                              <Badge
                                key={b.label}
                                variant="outline"
                                className="text-[11px] font-bold bg-slate-50 text-slate-800 border-slate-300"
                              >
                                {b.label}
                              </Badge>
                            ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
                          <Badge variant="secondary" className="gap-1 font-bold text-xs">
                            <Shirt className="h-3.5 w-3.5" />
                            {pcs != null ? `${pcs} pcs` : 'Belum dihitung pcs'}
                          </Badge>
                          {order.rack_location && (
                            <Badge className="bg-emerald-700 text-white gap-1 font-bold text-xs">
                              <MapPin className="h-3.5 w-3.5" />
                              {order.rack_location}
                            </Badge>
                          )}
                          <Badge variant={remaining > 0 ? 'destructive' : 'default'} className="text-xs font-bold">
                            {remaining > 0
                              ? `BELUM LUNAS • Sisa ${formatRp(remaining)}`
                              : formatPaymentStatusLabel(order.payment_status)}
                          </Badge>
                          <span className="text-xs text-slate-600 inline-flex items-center gap-1">
                            Masuk: <b>{formatDateTimeWIB(order.order_date || order.created_at)}</b>
                          </span>
                          <span className={`text-xs inline-flex items-center gap-1 ${isOverdue ? 'text-red-700 font-bold' : 'text-slate-600'}`}>
                            <Clock className="h-3.5 w-3.5" />
                            Est: <b>{estSession.display}</b>
                            {isOverdue && ' (OVERDUE!)'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-lg font-black text-slate-900">
                          {formatRp(order.total_amount)}
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setOutputOrder(order)}
                          className="h-11 px-3 text-xs font-bold"
                        >
                          <Printer className="h-4 w-4 mr-1" />
                          Cetak / WA
                        </Button>
                      </div>
                    </div>

                    {/* Ironing Executor Info Banner (shown in Sedang Disetrika & whenever execution_status === 'ironing') */}
                    {order.execution_status === 'ironing' && (
                      <div className="rounded-xl border border-purple-200 bg-purple-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-purple-950">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="inline-flex items-center gap-1.5 font-extrabold">
                            <UserCheck className="h-4 w-4 text-purple-700" />
                            Penyetrika: {order.ironing_staff_name || 'Penyetrika'}
                          </span>
                          <span className="inline-flex items-center gap-1 text-purple-800 font-semibold">
                            <Clock className="h-3.5 w-3.5" />
                            Mulai: {order.ironing_started_at ? formatTimeID(order.ironing_started_at) : '-'}
                          </span>
                          <span className="inline-flex items-center gap-1 text-slate-700 font-semibold">
                            <Phone className="h-3.5 w-3.5 text-slate-500" />
                            WA: {formatPhoneForUser(order.customer_phone, actionPermissions.can_view_full_phone)}
                          </span>
                        </div>
                        {(order.wa_ironing_sent || order.ironing_wa_sent_at) && (
                          <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold text-xs">
                            ✓ WA Terkirim{order.ironing_wa_sent_at ? ` • ${formatTimeID(order.ironing_wa_sent_at)}` : ''}
                          </Badge>
                        )}
                      </div>
                    )}

                    {/* Internal pcs mismatch warning (NEVER included in customer WA text!) */}
                    {order.mismatch_stage === 'ironing' && order.mismatch_note && (
                      <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3 text-xs sm:text-sm text-red-900 font-bold flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
                        <span>PERINGATAN INTERNAL: {order.mismatch_note}</span>
                      </div>
                    )}

                    {/* Mismatch warning */}
                    {order.execution_status === 'held_mismatch' && order.mismatch_note && (
                      <div className="rounded-xl border-2 border-red-400 bg-red-100 p-3 text-sm text-red-900 font-semibold flex flex-wrap items-center justify-between gap-2">
                        <span>⚠️ {order.mismatch_note}</span>
                        {order.mismatch_stage === 'dryer' && (
                          <Button
                            type="button"
                            variant="destructive"
                            className="h-12 font-bold"
                            onClick={() => setDryerOrder(order)}
                          >
                            Cek Ulang & Input Ulang Dryer
                          </Button>
                        )}
                      </div>
                    )}

                    {/* Pending Revision Badge */}
                    {order.revision_request?.status === 'pending' && (
                      <div className="rounded-xl border border-amber-400 bg-amber-50 p-3 text-xs sm:text-sm text-amber-950 font-semibold">
                        ⏳ Menunggu Persetujuan Manager/Owner (
                        {order.revision_request.type === 'cancel' ? 'Pembatalan' : 'Revisi Berat'}):{' '}
                        "{order.revision_request.reason}"
                      </div>
                    )}

                    {/* Big Tablet-Friendly Action Buttons (NO DELETE!) */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t">
                      <div className="flex flex-wrap gap-2">
                        {order.execution_status === 'in_queue' && (
                          <Button
                            type="button"
                            onClick={() => setWasherOrder(order)}
                            className="h-12 px-4 text-sm font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-xl"
                          >
                            <Waves className="h-5 w-5 mr-2" />
                            Tahap 1: Masuk Washer (Input Pcs)
                          </Button>
                        )}

                        {order.execution_status === 'washer' && (
                          <>
                            {!order.skip_washer && (
                              <Button
                                type="button"
                                onClick={() => void handleSendWashingWA(order)}
                                variant={order.wa_washed_sent ? 'outline' : 'default'}
                                className={`h-12 px-4 text-sm font-bold rounded-xl ${
                                  order.wa_washed_sent
                                    ? 'border-emerald-400 text-emerald-800'
                                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                }`}
                              >
                                <MessageCircle className="h-5 w-5 mr-2" />
                                {order.wa_washed_sent
                                  ? isOrderKasirDoesIroning(order)
                                    ? 'WA Sedang Diproses ✓'
                                    : 'WA Sedang Dicuci ✓'
                                  : isOrderKasirDoesIroning(order)
                                    ? 'Kirim WA: Sedang Diproses'
                                    : 'Kirim WA: Sedang Dicuci'}
                              </Button>
                            )}
                            <Button
                              type="button"
                              onClick={() => setDryerOrder(order)}
                              className={`h-12 px-4 text-sm font-bold text-white rounded-xl ${
                                isOrderKasirOnly(order)
                                  ? 'bg-emerald-600 hover:bg-emerald-700'
                                  : 'bg-sky-600 hover:bg-sky-700'
                              }`}
                            >
                              <CheckCircle2 className="h-5 w-5 mr-2" />
                              {isOrderKasirOnly(order)
                                ? 'Selesai & Taruh di Rak'
                                : 'Tahap 2: Keluar Dryer (Input Pcs)'}
                            </Button>
                          </>
                        )}

                        {order.execution_status === 'dryer_done' && (
                          <>
                            {canIron && (
                              <Button
                                type="button"
                                disabled={claimingOrderId === order.id}
                                onClick={() => void handleClaimStartIroning(order)}
                                className="h-12 px-4 text-sm font-extrabold bg-purple-600 hover:bg-purple-700 text-white rounded-xl"
                              >
                                <Play className="h-4 w-4 mr-1.5 fill-current" />
                                {claimingOrderId === order.id ? 'Memproses...' : 'Mulai Setrika'}
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => setOutputOrder(order)}
                              className="h-12 px-4 text-sm font-bold border-amber-300 text-amber-900 bg-amber-50/70 hover:bg-amber-100 rounded-xl"
                            >
                              <Printer className="h-4 w-4 mr-1.5" />
                              Lihat / Cetak Label
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => handleSendOrderCreatedWA(order)}
                              className="h-12 px-4 text-sm font-bold border-emerald-300 text-emerald-900 bg-emerald-50/70 hover:bg-emerald-100 rounded-xl"
                            >
                              <MessageCircle className="h-4 w-4 mr-1.5" />
                              Kirim Nota WA
                            </Button>
                          </>
                        )}

                        {order.execution_status === 'ironing' && (
                          <Button
                            type="button"
                            onClick={() => void handleSendIroningWA(order)}
                            variant={order.wa_ironing_sent || order.ironing_wa_sent_at ? 'outline' : 'default'}
                            className={`h-12 px-4 text-sm font-bold rounded-xl ${
                              order.wa_ironing_sent || order.ironing_wa_sent_at
                                ? 'border-emerald-400 text-emerald-800 bg-emerald-50/50 hover:bg-emerald-100'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            }`}
                          >
                            <MessageCircle className="h-5 w-5 mr-2" />
                            {order.wa_ironing_sent || order.ironing_wa_sent_at
                              ? `Kirim Ulang WA (Terkirim${order.ironing_wa_sent_at ? ` ${formatTimeID(order.ironing_wa_sent_at)}` : ''})`
                              : isOrderNonIroningSetrika(order)
                                ? 'Kirim WA: Sedang Diproses'
                                : 'Kirim WA'}
                          </Button>
                        )}

                        {order.execution_status === 'ready_for_pickup' && (
                          <>
                            <Button
                              type="button"
                              onClick={() => void handleSendReadyWA(order)}
                              variant={order.wa_ready_sent ? 'outline' : 'default'}
                              className={`h-12 px-4 text-sm font-bold rounded-xl ${
                                order.wa_ready_sent
                                  ? 'border-emerald-400 text-emerald-800'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              }`}
                            >
                              <MessageCircle className="h-5 w-5 mr-2" />
                              {order.wa_ready_sent ? 'WA Siap Diambil ✓' : 'Kirim WA: Siap Diambil'}
                            </Button>
                            <Button
                              type="button"
                              onClick={() => setHandoverOrder(order)}
                              className="h-12 px-5 text-sm font-extrabold bg-green-700 hover:bg-green-800 text-white rounded-xl"
                            >
                              <PackageCheck className="h-5 w-5 mr-2" />
                              Serahkan ke Pelanggan
                            </Button>
                          </>
                        )}
                      </div>

                      {/* Kasir NEVER has DELETE — only Ajukan Batal / Revisi (gated by can_request_refund) */}
                      {actionPermissions.can_request_refund &&
                        order.execution_status !== 'cancelled' &&
                        order.revision_request?.status !== 'pending' && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setRevisionOrder(order)}
                            className="h-12 px-3.5 text-xs sm:text-sm font-bold border-amber-300 text-amber-900 hover:bg-amber-50 rounded-xl"
                          >
                            <FileWarning className="h-4 w-4 mr-1.5" />
                            Ajukan Batal / Revisi
                          </Button>
                        )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
      ) : (
        <Card className="border-slate-200 rounded-2xl bg-white">
          <CardContent className="py-10 text-center text-sm text-slate-500">
            Tab antrean beranda dinonaktifkan oleh Owner untuk akun ini.
          </CardContent>
        </Card>
      )}

      {/* Modals */}
      {homePermissions.can_close_shift && (
      <CloseShiftModal
        open={showCloseShift}
        onOpenChange={setShowCloseShift}
        storeId={storeId}
        storeName={currentStore?.store_name || 'Laundry Pro 88'}
        cashierName={cashierName}
        clockInAt={clockInAt}
        revenue={revenue}
        ownerWhatsapp={currentStore?.store_owner_whatsapp}
      />
      )}

      {homePermissions.can_record_expense && (
      <KasirExpenseModal
        open={showExpenseModal}
        onOpenChange={setShowExpenseModal}
        storeId={storeId}
        storeName={currentStore?.store_name || 'Laundry Pro 88'}
        cashierId={user?.id}
        cashierName={cashierName}
        onExpenseAdded={refreshAll}
      />
      )}
      {homePermissions.can_pickup_order && (
      <QuickPickupModal
        open={showQuickPickup}
        onOpenChange={setShowQuickPickup}
        orders={orders}
        onSelectForHandover={(o) => setHandoverOrder(o)}
      />
      )}
      <StartWasherModal
        open={!!washerOrder}
        onOpenChange={(o) => !o && setWasherOrder(null)}
        order={washerOrder}
        onConfirm={handleStartWasher}
      />
      <FinishDryerModal
        open={!!dryerOrder}
        onOpenChange={(o) => !o && setDryerOrder(null)}
        order={dryerOrder}
        onConfirm={handleFinishDryer}
      />
      <HandoverVerificationModal
        open={!!handoverOrder}
        onOpenChange={(o) => !o && setHandoverOrder(null)}
        order={handoverOrder}
        onConfirmHandover={handleConfirmHandover}
      />
      <RevisionRequestModal
        open={!!revisionOrder}
        onOpenChange={(o) => !o && setRevisionOrder(null)}
        order={revisionOrder}
        onSubmit={handleSubmitRevision}
      />
      <PrinterSettingsModal
        open={showPrinterSettings}
        onOpenChange={setShowPrinterSettings}
      />

      <OrderOutputActionsDialog
        open={!!outputOrder}
        onOpenChange={(o) => !o && setOutputOrder(null)}
        order={outputOrder}
        store={{
          name: currentStore?.store_name || 'Laundry Pro 88',
          address: currentStore?.store_address,
          phone: currentStore?.store_phone,
          logo_url: currentStore?.store_logo_url,
          receipt_terms: currentStore?.store_receipt_terms,
          open_hour: currentStore?.store_open_hour,
          close_hour: currentStore?.store_close_hour,
          instagram_handle: currentStore?.store_instagram_handle,
          google_review_url: currentStore?.store_google_review_url,
        }}
        title="Output Nota WA, Struk Thermal & Stiker Produksi"
      />
    </div>
  );
};
