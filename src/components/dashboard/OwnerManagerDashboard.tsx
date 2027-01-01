import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Banknote,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  ExternalLink,
  FileWarning,
  MapPin,
  MessageCircle,
  Plus,
  QrCode,
  RefreshCw,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  TrendingUp,
  Unlock,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useStore } from '@/contexts/StoreContext';
import { useAuth } from '@/contexts/AuthContext';
import { useDailyRevenueLedger } from '@/hooks/useDailyRevenueLedger';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  formatShiftDateIndoWIB,
  getTodayWibDateStr,
  isBackdatedShiftClosing,
  shiftWibDateStr,
} from '@/utils/shiftClosingHelpers';
import { CloseShiftModal } from '@/components/kasir/CloseShiftModal';
import {
  ManagerResolveMismatchModal,
  ManagerReviewApprovalModal,
  OrderAuditLogBadgeList,
} from '@/components/orders/ManagerDirectActionModals';
import { ForceCompleteOrderModal } from '@/components/orders/ForceCompleteOrderModal';
import {
  buildOrderHistoryDeepLink,
  classifyOverdueTab,
  formatOrderServiceSummary,
  getOrderStageProgress,
  getOverdueProcessStatusLabel,
  matchesOrderDateFilter,
  type OrderDateBasis,
  type OrderDatePreset,
  type OverdueTabKey,
} from '@/utils/overdueHelpers';
import {
  executeOrderCancellationWithRefund,
  getRefundMethodShortLabel,
  type RefundMethodOption,
} from '@/utils/orderCancellationRefund';
import {
  buildOverdueRackReminderWAMessage,
  buildWhatsAppUrl,
  formatDateTimeID,
  formatRp,
  formatTimeID,
  formatTodayDateID,
  getBranchCodeByStore,
  getBranchNameById,
  getLast4Phone,
  getOrderDisplayCode,
  getRemainingBalance,
  isAdminOrManagerRole,
  ROLE_LABELS,
  type LaundryOrder88,
  type ManagerAuditLogEntry,
  type ProductionStatus,
  type ShiftClosingReport88,
} from '@/types/laundryPro88';

const THREE_DAYS_MS = 3 * 24 * 3600 * 1000;
const NEAR_DEADLINE_MS = 6 * 3600 * 1000;

export const OwnerManagerDashboard: React.FC = () => {
  const { currentStore, userStores, switchStore } = useStore();
  const { user, appRole, homePermissions } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const isOwner = appRole === 'owner';
  const canForceComplete = isAdminOrManagerRole(appRole);
  const activeOperationalStores = useMemo(
    () => userStores.filter((s) => s.is_active !== false),
    [userStores]
  );

  const [selectedBranchFilter, setSelectedBranchFilter] = useState<string>('ALL');
  const [overdueTab, setOverdueTab] = useState<OverdueTabKey>('in_production');
  const [overdueDatePreset, setOverdueDatePreset] = useState<OrderDatePreset>('all');
  const [overdueDateBasis, setOverdueDateBasis] = useState<OrderDateBasis>('estimated_completion');
  const [overdueSpecificDate, setOverdueSpecificDate] = useState<string>('');
  const [selectedOverdueIds, setSelectedOverdueIds] = useState<string[]>([]);
  const [forceCompleteModal, setForceCompleteModal] = useState<{
    orders: LaundryOrder88[];
    isBulk: boolean;
  } | null>(null);
  const [resolveMismatchOrder, setResolveMismatchOrder] = useState<LaundryOrder88 | null>(null);
  const [backdateShiftOpen, setBackdateShiftOpen] = useState(false);
  const [shiftPhotoPreview, setShiftPhotoPreview] = useState<{
    url: string;
    title: string;
    subtitle: string;
  } | null>(null);
  const [reviewApprovalTarget, setReviewApprovalTarget] = useState<{
    order: LaundryOrder88;
    decision: 'approve' | 'reject';
  } | null>(null);

  // Owner can aggregate across all active branches or filter 1 branch.
  // Manager is ALWAYS isolated strictly to the single active branch selected in Branch Switcher.
  const targetStoreIds = useMemo(() => {
    if (!isOwner) {
      const own = currentStore?.store_id || activeOperationalStores[0]?.store_id;
      return own ? [own] : [];
    }
    if (selectedBranchFilter === 'ALL') {
      return activeOperationalStores.map((s) => s.store_id);
    }
    return [selectedBranchFilter];
  }, [isOwner, selectedBranchFilter, currentStore?.store_id, activeOperationalStores]);

  // 1. Live cash-basis daily revenue ledger (Order Lunas + DP + Pelunasan hari ini)
  const {
    data: dailyRevenue = {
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
    isLoading: loadingRevenue,
    invalidate: invalidateRevenue,
  } = useDailyRevenueLedger(targetStoreIds);

  // Orders across selected branch(es)
  const {
    data: orders = [],
    refetch: refetchOrders,
    isRefetching,
  } = useQuery({
    queryKey: ['orders', 'owner-dashboard', targetStoreIds],
    enabled: targetStoreIds.length > 0,
    queryFn: async (): Promise<LaundryOrder88[]> => {
      const { data, error } = await supabase
        .from('orders')
        .select('*, order_items(*)')
        .in('store_id', targetStoreIds)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return (data || []) as unknown as LaundryOrder88[];
    },
  });

  // Shift Closing Reports submitted by Kasir
  const { data: shiftClosings = [], refetch: refetchShifts } = useQuery({
    queryKey: ['shift-closings', targetStoreIds],
    enabled: targetStoreIds.length > 0,
    queryFn: async (): Promise<ShiftClosingReport88[]> => {
      try {
        const { data, error } = await (supabase as any)
          .from('shift_closings')
          .select('*')
          .in('store_id', targetStoreIds)
          .order('closed_at', { ascending: false });
        if (error) return [];
        return (data || []) as ShiftClosingReport88[];
      } catch {
        return [];
      }
    },
  });

  const refreshAll = () => {
    invalidateRevenue();
    void refetchOrders();
    void refetchShifts();
  };

  const nowMs = Date.now();

  // 2. Order Mendekati Deadline / Overdue (dipisah: Masih di Produksi vs Sudah di Rak)
  const overdueInProductionOrders = useMemo(() => {
    return orders.filter(
      (o) => classifyOverdueTab(o, nowMs, NEAR_DEADLINE_MS) === 'in_production'
    );
  }, [orders, nowMs]);

  const overdueReadyRackOrders = useMemo(() => {
    return orders.filter(
      (o) => classifyOverdueTab(o, nowMs, NEAR_DEADLINE_MS) === 'ready_rack'
    );
  }, [orders, nowMs]);

  const deadlineOrders = overdueInProductionOrders;

  const filteredOverdueOrders = useMemo(() => {
    const source =
      overdueTab === 'in_production' ? overdueInProductionOrders : overdueReadyRackOrders;
    return source.filter((o) =>
      matchesOrderDateFilter(o, overdueDatePreset, overdueDateBasis, overdueSpecificDate)
    );
  }, [
    overdueTab,
    overdueInProductionOrders,
    overdueReadyRackOrders,
    overdueDatePreset,
    overdueDateBasis,
    overdueSpecificDate,
  ]);

  useEffect(() => {
    setSelectedOverdueIds([]);
  }, [overdueTab, selectedBranchFilter, overdueDatePreset, overdueDateBasis, overdueSpecificDate]);

  const visibleOverdueIdSet = useMemo(
    () => new Set(filteredOverdueOrders.map((o) => o.id)),
    [filteredOverdueOrders]
  );
  const validSelectedOverdueIds = useMemo(
    () => selectedOverdueIds.filter((id) => visibleOverdueIdSet.has(id)),
    [selectedOverdueIds, visibleOverdueIdSet]
  );
  const allVisibleOverdueSelected =
    filteredOverdueOrders.length > 0 &&
    validSelectedOverdueIds.length === filteredOverdueOrders.length;

  const toggleOverdueSelect = (orderId: string) => {
    setSelectedOverdueIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]
    );
  };

  const toggleSelectAllOverdue = () => {
    if (allVisibleOverdueSelected) {
      setSelectedOverdueIds([]);
    } else {
      setSelectedOverdueIds(filteredOverdueOrders.map((o) => o.id));
    }
  };

  const openOrderDeepLink = (order: LaundryOrder88) => {
    switchStore(order.store_id);
    navigate(
      buildOrderHistoryDeepLink({
        orderCode: getOrderDisplayCode(order),
        storeId: order.store_id,
      })
    );
  };

  // 3. Order Tertahan (Selisih Potong / Komplain)
  const heldMismatchOrders = useMemo(() => {
    return orders.filter((o) => o.execution_status === 'held_mismatch');
  }, [orders]);

  // 4. Order Menunggu Persetujuan Batal/Revisi
  const pendingApprovalOrders = useMemo(() => {
    return orders.filter((o) => o.revision_request?.status === 'pending');
  }, [orders]);

  // 5. Paket Mengendap di Rak (> 3 Hari)
  const staleRackOrders = useMemo(() => {
    return orders
      .filter((o) => {
        if (o.execution_status !== 'ready_for_pickup') return false;
        const storedAt = o.rack_stored_at || o.updated_at || o.created_at;
        return nowMs - new Date(storedAt).getTime() >= THREE_DAYS_MS;
      })
      .map((o) => {
        const storedAt = o.rack_stored_at || o.updated_at || o.created_at;
        const days = Math.floor((nowMs - new Date(storedAt).getTime()) / (24 * 3600 * 1000));
        return { order: o, days };
      });
  }, [orders, nowMs]);

  const openOrderBranch = (storeId: string, statusTab?: string) => {
    switchStore(storeId);
    navigate(statusTab ? `/order-history?status=${statusTab}` : '/order-history');
  };

  const buildAuditEntry = (
    action: ManagerAuditLogEntry['action'],
    actionLabel: string,
    reason: string,
    detail?: string
  ): ManagerAuditLogEntry => ({
    id:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `audit-${Date.now()}`,
    actor_name: user?.full_name || user?.email || ROLE_LABELS[appRole],
    actor_role: ROLE_LABELS[appRole],
    action,
    action_label: actionLabel,
    reason,
    detail,
    created_at: new Date().toISOString(),
  });

  const handleDirectResolveMismatch = async (
    order: LaundryOrder88,
    payload: {
      adjustedPcs: number;
      nextStatus: ProductionStatus;
      rackLocation?: string;
      reason: string;
    }
  ) => {
    const existingLogs = Array.isArray(order.manager_audit_logs) ? order.manager_audit_logs : [];
    const auditEntry = buildAuditEntry(
      'adjust_mismatch',
      'Adjust Selisih & Buka Kunci',
      payload.reason,
      `Jumlah potong disesuaikan ke ${payload.adjustedPcs} pcs → status ${payload.nextStatus}${
        payload.rackLocation ? ` (${payload.rackLocation})` : ''
      }`
    );

    const patch: Record<string, unknown> = {
      execution_status: payload.nextStatus,
      washer_pcs: order.washer_pcs ?? payload.adjustedPcs,
      dryer_pcs: payload.adjustedPcs,
      ironing_pcs: payload.nextStatus === 'ready_for_pickup' ? payload.adjustedPcs : order.ironing_pcs,
      mismatch_stage: null,
      mismatch_note: null,
      manager_audit_logs: [auditEntry, ...existingLogs],
    };
    if (payload.nextStatus === 'ready_for_pickup' && payload.rackLocation) {
      patch.rack_location = payload.rackLocation;
      patch.rack_stored_at = new Date().toISOString();
    }

    const { error } = await supabase
      .from('orders')
      .update(patch)
      .eq('id', order.id)
      .eq('store_id', order.store_id);

    if (error) {
      toast.error(error.message);
      return;
    }
    queryClient.invalidateQueries({ queryKey: ['orders'] });
    refreshAll();
    toast.success(
      `${getOrderDisplayCode(order)} berhasil di-adjust (${payload.adjustedPcs} pcs), dibuka kuncinya & dicatat di Jejak Audit.`
    );
  };

  const handleReviewRevisionWithReason = async (
    order: LaundryOrder88,
    approve: boolean,
    reason: string,
    refundMethod?: RefundMethodOption
  ) => {
    if (!order.revision_request) return;
    const isCancel = order.revision_request.type === 'cancel';

    const updatedReq = {
      ...order.revision_request,
      status: approve ? ('approved' as const) : ('rejected' as const),
      reviewed_by: user?.full_name || ROLE_LABELS[appRole],
      reviewed_at: new Date().toISOString(),
      review_note: reason,
    };

    if (approve && isCancel) {
      try {
        const result = await executeOrderCancellationWithRefund({
          order,
          reason,
          refundMethod,
          actorUserId: user?.id,
          actorName: user?.full_name || user?.email || ROLE_LABELS[appRole],
          actorRoleLabel: ROLE_LABELS[appRole],
          auditAction: 'approve_revision',
          auditActionLabel: 'Setujui Pembatalan Order',
          updatedRevisionRequest: updatedReq,
        });
        queryClient.invalidateQueries({ queryKey: ['orders'] });
        queryClient.invalidateQueries({ queryKey: ['payment-events'] });
        queryClient.invalidateQueries({ queryKey: ['financial-report'] });
        refreshAll();
        if (result.alreadyCancelled) {
          toast.info(`${getOrderDisplayCode(order)} sudah dibatalkan sebelumnya (anti dobel refund).`);
        } else if (result.refundAmount > 0 && result.refundMethod) {
          toast.success(
            `Pembatalan ${getOrderDisplayCode(order)} DISETUJUI • Refund otomatis ${formatRp(result.refundAmount)} (${getRefundMethodShortLabel(result.refundMethod)}) tercatat.`
          );
        } else {
          toast.success(`Pembatalan ${getOrderDisplayCode(order)} DISETUJUI (Refund Rp 0).`);
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Gagal menyetujui pembatalan');
      }
      return;
    }

    const existingLogs = Array.isArray(order.manager_audit_logs) ? order.manager_audit_logs : [];
    const auditEntry = buildAuditEntry(
      approve ? 'approve_revision' : 'reject_revision',
      approve
        ? 'Setujui Revisi Berat/Harga'
        : isCancel
          ? 'Tolak Pembatalan Order'
          : 'Tolak Revisi Berat/Harga',
      reason,
      order.revision_request.proposed_total
        ? `Total diusulkan: ${formatRp(order.revision_request.proposed_total)}`
        : undefined
    );

    const patch: Record<string, unknown> = {
      revision_request: updatedReq,
      manager_audit_logs: [auditEntry, ...existingLogs],
    };
    if (
      approve &&
      order.revision_request.type === 'weight_revision' &&
      order.revision_request.proposed_total
    ) {
      patch.total_amount = order.revision_request.proposed_total;
      patch.subtotal = order.revision_request.proposed_total;
    }

    const { error } = await supabase
      .from('orders')
      .update(patch)
      .eq('id', order.id)
      .eq('store_id', order.store_id);

    if (error) {
      toast.error(error.message);
      return;
    }
    queryClient.invalidateQueries({ queryKey: ['orders'] });
    refreshAll();
    toast.success(
      approve
        ? `Pengajuan ${getOrderDisplayCode(order)} DISETUJUI & tercatat di Jejak Audit.`
        : `Pengajuan ${getOrderDisplayCode(order)} DITOLAK & tercatat di Jejak Audit.`
    );
  };

  const recentAuditOrders = useMemo(() => {
    return orders.filter((o) => Array.isArray(o.manager_audit_logs) && o.manager_audit_logs.length > 0);
  }, [orders]);

  const handleSendStaleReminder = (order: LaundryOrder88, days: number) => {
    const matched = userStores.find((s) => s.store_id === order.store_id) || currentStore;
    const storeMeta = {
      name: matched?.store_name || getBranchNameById(order.store_id),
      address: matched?.store_address ?? null,
      phone: matched?.store_phone ?? null,
      open_hour: matched?.store_open_hour ?? null,
      close_hour: matched?.store_close_hour ?? null,
      instagram_handle: matched?.store_instagram_handle ?? null,
      google_review_url: matched?.store_google_review_url ?? null,
    };
    const msg = buildOverdueRackReminderWAMessage(order, storeMeta, days);
    window.open(buildWhatsAppUrl(order.customer_phone, msg), '_blank', 'noopener,noreferrer');
    toast.success(`Membuka WA pengingat untuk ${order.customer_name} (${getOrderDisplayCode(order)})`);
  };

  return (
    <div className="space-y-5 pb-6">
      {/* Header + Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900">
            Dashboard {ROLE_LABELS[appRole]} — Laundry Pro 88
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 font-medium">
            {formatTodayDateID()} • Pantau pendapatan nyata, deadline, selisih potong, approval & rekap tutup shift
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={refreshAll}
            disabled={isRefetching}
            className="h-12 px-4 font-bold rounded-xl"
          >
            <RefreshCw className={`h-4 w-4 mr-1.5 ${isRefetching ? 'animate-spin' : ''}`} />
            Segarkan
          </Button>
          {(isOwner || homePermissions.can_create_order) && (
            <Button
              onClick={() => navigate('/pos')}
              className="h-12 px-4 font-bold bg-blue-600 hover:bg-blue-700 rounded-xl"
            >
              <Plus className="h-4 w-4 mr-1.5" />
              Input Order
            </Button>
          )}
        </div>
      </div>

      {/* Filter Per Cabang atau Gabungan Cabang Aktif (Khusus Owner; Manager selalu terisolasi per 1 cabang aktif) */}
      {isOwner && activeOperationalStores.length > 1 ? (
        <div className="rounded-2xl border bg-white p-3.5 flex flex-wrap items-center gap-2 shadow-sm">
          <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500 flex items-center gap-1.5 mr-1">
            <Building2 className="h-4 w-4 text-blue-600" />
            Filter Cabang:
          </span>
          <button
            type="button"
            onClick={() => setSelectedBranchFilter('ALL')}
            className={`min-h-[44px] rounded-xl px-4 py-2 text-sm font-extrabold border-2 transition-all ${
              selectedBranchFilter === 'ALL'
                ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Semua {activeOperationalStores.length} Cabang Aktif
          </button>
          {activeOperationalStores.map((store) => {
            const code = getBranchCodeByStore(store.store_id, store.store_name);
            const active = selectedBranchFilter === store.store_id;
            return (
              <button
                key={store.store_id}
                type="button"
                onClick={() => setSelectedBranchFilter(store.store_id)}
                className={`min-h-[44px] rounded-xl px-3.5 py-2 text-sm font-bold border-2 transition-all ${
                  active
                    ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {store.store_name.replace('Laundry Pro 88 - ', '')} ({code})
              </button>
            );
          })}
        </div>
      ) : (currentStore || activeOperationalStores[0]) ? (
        <div className="rounded-2xl border border-blue-200 bg-blue-50/60 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-blue-950">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-blue-600" />
            <span>
              Cabang Aktif: {(currentStore || activeOperationalStores[0]).store_name}
            </span>
            <Badge className="bg-blue-600 text-white font-mono">
              {getBranchCodeByStore(
                (currentStore || activeOperationalStores[0]).store_id,
                (currentStore || activeOperationalStores[0]).store_name
              )}
            </Badge>
          </div>
          {!isOwner && activeOperationalStores.length > 1 && (
            <span className="text-xs font-medium text-blue-800">
              Terisolasi 1 cabang • Ganti cabang lewat pemilih cabang di kanan atas
            </span>
          )}
        </div>
      ) : null}

      {/* 1. Pendapatan Masuk Hari Ini + 4 Metode Bayar */}
      {(isOwner || homePermissions.show_daily_revenue) && (
      <Card className="border-emerald-200 shadow-md rounded-2xl bg-white">
        <CardContent className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm sm:text-base font-extrabold uppercase tracking-wide text-slate-800 flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-emerald-600" />
                1. Pendapatan Masuk Hari Ini (Cash, EDC, QRIS, Transfer)
              </h2>
              <p className="text-xs text-slate-500">
                Uang benar-benar diterima hari ini (Lunas + DP + Pelunasan order kemarin). Belum Bayar dihitung terpisah sebagai Piutang.
              </p>
            </div>
            <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold">
              {dailyRevenue.paymentCount} pembayaran masuk
            </Badge>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              { label: 'CASH', value: dailyRevenue.cash, icon: Banknote, cls: 'border-emerald-200 bg-emerald-50/70 text-emerald-800' },
              { label: 'EDC', value: dailyRevenue.edc, icon: CreditCard, cls: 'border-indigo-200 bg-indigo-50/70 text-indigo-800' },
              { label: 'QRIS', value: dailyRevenue.qris, icon: QrCode, cls: 'border-blue-200 bg-blue-50/70 text-blue-800' },
              { label: 'TRANSFER', value: dailyRevenue.transfer, icon: Building2, cls: 'border-cyan-200 bg-cyan-50/70 text-cyan-800' },
            ].map(({ label, value, icon: Icon, cls }) => (
              <div key={label} className={`rounded-xl border-2 p-3.5 ${cls}`}>
                <div className="flex items-center justify-between text-xs font-bold mb-1">
                  <span>{label}</span>
                  <Icon className="h-4 w-4" />
                </div>
                <p className="text-xl font-black text-slate-900">
                  {loadingRevenue ? '...' : formatRp(value)}
                </p>
              </div>
            ))}
          </div>

          <div className="rounded-2xl bg-slate-900 text-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-slate-300">
                TOTAL PENDAPATAN BERSIH HARI INI
              </p>
              <p className="text-xs text-slate-400">
                Piutang / Belum Lunas Hari Ini:{' '}
                <span className="font-bold text-amber-300">
                  {formatRp(dailyRevenue.unpaidReceivablesToday)} ({dailyRevenue.unpaidCountToday} order)
                </span>
                {dailyRevenue.totalRefunds > 0 && (
                  <>
                    {' • '}Refund Batal:{' '}
                    <span className="font-bold text-rose-300">
                      -{formatRp(dailyRevenue.totalRefunds)} ({dailyRevenue.refundCount} order)
                    </span>
                  </>
                )}
              </p>
            </div>
            <p className="text-3xl font-black text-emerald-400">
              {loadingRevenue ? '...' : formatRp(dailyRevenue.total)}
            </p>
          </div>
        </CardContent>
      </Card>
      )}

      {/* KPI Counter Strip (KPI 2..5) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="border-orange-200 bg-orange-50/50 rounded-2xl">
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-orange-800 text-xs font-bold">
              <span>2. Deadline / Overdue</span>
              <Clock className="h-4 w-4" />
            </div>
            <p className="text-3xl font-black text-orange-700 mt-1">
              {overdueInProductionOrders.length}
            </p>
            <p className="text-xs text-slate-600">
              Produksi • +{overdueReadyRackOrders.length} di rak lewat est.
            </p>
          </CardContent>
        </Card>

        <Card className="border-red-300 bg-red-50/50 rounded-2xl">
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-red-800 text-xs font-bold">
              <span>3. Tertahan (Selisih)</span>
              <AlertTriangle className="h-4 w-4" />
            </div>
            <p className="text-3xl font-black text-red-700 mt-1">{heldMismatchOrders.length}</p>
            <p className="text-xs text-slate-600">Selisih potong / komplain</p>
          </CardContent>
        </Card>

        <Card className="border-amber-300 bg-amber-50/50 rounded-2xl">
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-amber-900 text-xs font-bold">
              <span>4. Approval Batal/Revisi</span>
              <FileWarning className="h-4 w-4" />
            </div>
            <p className="text-3xl font-black text-amber-800 mt-1">{pendingApprovalOrders.length}</p>
            <p className="text-xs text-slate-600">Pengajuan dari Kasir</p>
          </CardContent>
        </Card>

        <Card className="border-purple-200 bg-purple-50/50 rounded-2xl">
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-purple-800 text-xs font-bold">
              <span>5. Mengendap &gt; 3 Hari</span>
              <Archive className="h-4 w-4" />
            </div>
            <p className="text-3xl font-black text-purple-700 mt-1">{staleRackOrders.length}</p>
            <p className="text-xs text-slate-600">Paket di Rak Bawah</p>
          </CardContent>
        </Card>
      </div>

      {/* 4 Actionable Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Antrean Persetujuan Batal/Revisi */}
        <Card className="border-amber-200 rounded-2xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-extrabold text-amber-900 flex items-center gap-2">
              <FileWarning className="h-5 w-5" />
              Antrean Persetujuan Batal / Revisi ({pendingApprovalOrders.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {pendingApprovalOrders.length === 0 ? (
              <p className="text-sm text-slate-500 py-5 text-center">
                Tidak ada pengajuan batal/revisi yang menunggu.
              </p>
            ) : (
              pendingApprovalOrders.map((order) => (
                <div
                  key={order.id}
                  className="rounded-xl border-2 border-amber-200 bg-amber-50/50 p-3.5 space-y-2.5 text-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-slate-900">
                      <span className="font-mono text-blue-700 mr-2">
                        {getOrderDisplayCode(order)}
                      </span>
                      {order.customer_name} • {getLast4Phone(order.customer_phone)}
                    </span>
                    <Badge variant="outline" className="font-bold">
                      {order.revision_request?.type === 'cancel' ? 'Pembatalan' : 'Revisi Berat'}
                    </Badge>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-700">
                    <b>Alasan:</b> {order.revision_request?.reason}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-xs text-slate-500">
                      Oleh: {order.revision_request?.requested_by}
                    </span>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        className="h-11 px-4 text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl"
                        onClick={() => setReviewApprovalTarget({ order, decision: 'approve' })}
                      >
                        <ThumbsUp className="h-4 w-4 mr-1.5" />
                        Setujui
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11 px-4 text-sm font-bold border-rose-300 text-rose-700 rounded-xl"
                        onClick={() => setReviewApprovalTarget({ order, decision: 'reject' })}
                      >
                        <ThumbsDown className="h-4 w-4 mr-1.5" />
                        Tolak
                      </Button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Order Tertahan (Selisih Potong) */}
        <Card className="border-red-200 rounded-2xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-extrabold text-red-900 flex items-center gap-2">
              <AlertTriangle className="h-5 w-5" />
              Order Tertahan — Selisih Potong ({heldMismatchOrders.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {heldMismatchOrders.length === 0 ? (
              <p className="text-sm text-slate-500 py-5 text-center">
                Semua hitungan potong cocok. Tidak ada order tertahan.
              </p>
            ) : (
              heldMismatchOrders.map((order) => (
                <div
                  key={order.id}
                  className="rounded-xl border-2 border-red-200 bg-red-50/60 p-3.5 space-y-2 text-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-slate-900">
                      <span className="font-mono text-red-700 mr-2">
                        {getOrderDisplayCode(order)}
                      </span>
                      {order.customer_name} • {getLast4Phone(order.customer_phone)}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        type="button"
                        className="h-11 px-3.5 text-xs font-extrabold bg-blue-600 hover:bg-blue-700 text-white rounded-xl"
                        onClick={() => setResolveMismatchOrder(order)}
                      >
                        <Unlock className="h-4 w-4 mr-1.5" />
                        Adjust & Buka Kunci
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11 px-3 text-xs font-bold border-red-300 text-red-800 rounded-xl"
                        onClick={() => openOrderBranch(order.store_id, 'held_mismatch')}
                      >
                        Detail
                      </Button>
                    </div>
                  </div>
                  <p className="text-xs sm:text-sm text-red-900 font-medium">{order.mismatch_note}</p>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Order Mendekati Deadline / Overdue (Enriched + Priority Tabs + Date Filter + Force Complete + Owner Bulk) */}
        <Card className="border-orange-200 rounded-2xl lg:col-span-2">
          <CardHeader className="pb-3 space-y-3 border-b bg-slate-50/50">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base font-extrabold text-orange-950 flex items-center gap-2">
                <Clock className="h-5 w-5 text-orange-600" />
                Order Mendekati Deadline / Overdue (
                {overdueInProductionOrders.length + overdueReadyRackOrders.length})
              </CardTitle>

              {/* Priority Tabs: Masih di Produksi (Red) vs Sudah di Rak (Yellow/Gray) */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setOverdueTab('in_production')}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold border transition-all ${
                    overdueTab === 'in_production'
                      ? 'bg-red-600 text-white border-red-700 shadow-sm'
                      : 'bg-red-50 text-red-800 border-red-200 hover:bg-red-100'
                  }`}
                >
                  <span>Masih di Produksi</span>
                  <Badge
                    className={
                      overdueTab === 'in_production'
                        ? 'bg-white text-red-700 px-1.5 text-[11px] font-black'
                        : 'bg-red-600 text-white px-1.5 text-[11px] font-black'
                    }
                  >
                    {overdueInProductionOrders.length}
                  </Badge>
                </button>
                <button
                  type="button"
                  onClick={() => setOverdueTab('ready_rack')}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold border transition-all ${
                    overdueTab === 'ready_rack'
                      ? 'bg-amber-600 text-white border-amber-700 shadow-sm'
                      : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                  }`}
                >
                  <span>Sudah di Rak (Belum Diambil)</span>
                  <Badge
                    className={
                      overdueTab === 'ready_rack'
                        ? 'bg-white text-amber-800 px-1.5 text-[11px] font-black'
                        : 'bg-amber-600 text-white px-1.5 text-[11px] font-black'
                    }
                  >
                    {overdueReadyRackOrders.length}
                  </Badge>
                </button>
              </div>
            </div>

            {/* Date Filter Bar (Preset + Basis: Order Date vs Estimated Completion) */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 font-bold text-slate-600 mr-0.5">
                  <Calendar className="h-3.5 w-3.5" />
                  Tanggal:
                </span>
                {(
                  [
                    { id: 'all', label: 'Semua' },
                    { id: 'today', label: 'Hari Ini' },
                    { id: 'yesterday', label: 'Kemarin' },
                    { id: 'last_7_days', label: '7 Hari' },
                    { id: 'specific', label: 'Pilih Tanggal' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setOverdueDatePreset(p.id)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-bold border transition-all ${
                      overdueDatePreset === p.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
                {overdueDatePreset === 'specific' && (
                  <Input
                    type="date"
                    value={overdueSpecificDate}
                    onChange={(e) => setOverdueSpecificDate(e.target.value)}
                    className="h-7 w-36 text-xs bg-white px-2"
                  />
                )}
              </div>

              <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => setOverdueDateBasis('order_date')}
                  className={`rounded-md px-2 py-1 text-[11px] font-bold transition-all ${
                    overdueDateBasis === 'order_date'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Tgl Masuk
                </button>
                <button
                  type="button"
                  onClick={() => setOverdueDateBasis('estimated_completion')}
                  className={`rounded-md px-2 py-1 text-[11px] font-bold transition-all ${
                    overdueDateBasis === 'estimated_completion'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Tgl Estimasi
                </button>
              </div>
            </div>

            {/* Owner-only Bulk Action Toolbar */}
            {isOwner && filteredOverdueOrders.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer select-none">
                  <Checkbox
                    checked={allVisibleOverdueSelected}
                    onCheckedChange={() => toggleSelectAllOverdue()}
                  />
                  <span>
                    Pilih Semua yang Tampil ({filteredOverdueOrders.length})
                  </span>
                </label>

                {validSelectedOverdueIds.length > 0 && (
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 text-xs text-slate-600"
                      onClick={() => setSelectedOverdueIds([])}
                    >
                      Batal Pilih
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold rounded-lg"
                      onClick={() => {
                        const selectedOrders = filteredOverdueOrders.filter((o) =>
                          validSelectedOverdueIds.includes(o.id)
                        );
                        if (selectedOrders.length > 0) {
                          setForceCompleteModal({ orders: selectedOrders, isBulk: true });
                        }
                      }}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                      Selesaikan Terpilih ({validSelectedOverdueIds.length})
                    </Button>
                  </div>
                )}
              </div>
            )}
          </CardHeader>

          <CardContent className="space-y-2.5 pt-3 max-h-[540px] overflow-y-auto">
            {filteredOverdueOrders.length === 0 ? (
              <p className="text-sm text-slate-500 py-6 text-center">
                {overdueTab === 'in_production'
                  ? 'Tidak ada order yang masih di produksi melewati / mendekati deadline untuk filter ini.'
                  : 'Tidak ada order yang sudah di rak melewati tanggal estimasi untuk filter ini.'}
              </p>
            ) : (
              filteredOverdueOrders.map((order) => {
                const isOverdue =
                  order.estimated_completion &&
                  new Date(order.estimated_completion).getTime() < nowMs;
                const remaining = getRemainingBalance(order);
                const serviceSummary = formatOrderServiceSummary(order);
                const processLabel = getOverdueProcessStatusLabel(order.execution_status);
                const stages = getOrderStageProgress(order);
                const isChecked = validSelectedOverdueIds.includes(order.id);
                const isProdTab = overdueTab === 'in_production';

                return (
                  <div
                    key={order.id}
                    className={`rounded-xl border p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-sm transition-all ${
                      isChecked
                        ? 'border-emerald-500 bg-emerald-50/40 ring-1 ring-emerald-300'
                        : isProdTab
                          ? 'border-red-200 bg-red-50/40'
                          : 'border-amber-200 bg-amber-50/40'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      {isOwner && (
                        <Checkbox
                          checked={isChecked}
                          onCheckedChange={() => toggleOverdueSelect(order.id)}
                          className="mt-1 shrink-0"
                        />
                      )}
                      <div className="space-y-1.5 min-w-0 flex-1">
                        {/* Identity + Branch + Unpaid Badge */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-black text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md">
                            {getOrderDisplayCode(order)}
                          </span>
                          <span className="font-extrabold text-slate-900">
                            {order.customer_name} • {getLast4Phone(order.customer_phone)}
                          </span>
                          {isOwner && selectedBranchFilter === 'ALL' && (
                            <Badge variant="outline" className="text-[10px] font-bold bg-white border-slate-300">
                              {getBranchCodeByStore(order.store_id)}
                            </Badge>
                          )}
                          {remaining > 0 ? (
                            <Badge variant="destructive" className="text-[10px] font-extrabold">
                              Belum Lunas • Sisa {formatRp(remaining)}
                            </Badge>
                          ) : (
                            <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-bold">
                              Lunas
                            </Badge>
                          )}
                        </div>

                        {/* Estimate Line */}
                        <p
                          className={`text-xs ${
                            isProdTab
                              ? isOverdue
                                ? 'text-red-700 font-extrabold'
                                : 'text-orange-800 font-bold'
                              : 'text-amber-900 font-bold'
                          }`}
                        >
                          {isProdTab
                            ? isOverdue
                              ? 'OVERDUE PRODUKSI • '
                              : 'Segera Deadline • '
                            : 'Di Rak (Lewat Estimasi) • '}
                          Est: {formatDateTimeID(order.estimated_completion)}
                          {order.rack_location ? ` • Rak: ${order.rack_location}` : ''}
                        </p>

                        {/* Enriched: Ringkasan Layanan + Qty */}
                        <p className="text-xs text-slate-800 bg-white/90 border border-slate-200 rounded-lg px-2.5 py-1.5">
                          <span className="font-bold text-slate-600">Layanan: </span>
                          <span className="font-semibold">{serviceSummary}</span>
                        </p>

                        {/* Enriched: Status Proses + Indikator Progres Washer / Dryer / Setrika */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <Badge
                            className={
                              isProdTab
                                ? 'bg-red-100 text-red-900 border border-red-300 text-[11px] font-extrabold'
                                : 'bg-amber-100 text-amber-950 border border-amber-300 text-[11px] font-extrabold'
                            }
                          >
                            Status: {processLabel}
                          </Badge>
                          <div className="inline-flex flex-wrap items-center gap-1 text-[11px]">
                            {stages.map((st, idx) => (
                              <React.Fragment key={st.key}>
                                <span
                                  className={`px-2 py-0.5 rounded-md font-bold border ${
                                    st.state === 'done'
                                      ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                      : st.state === 'active'
                                        ? 'bg-blue-600 text-white border-blue-700'
                                        : st.state === 'mismatch'
                                          ? 'bg-red-600 text-white border-red-700'
                                          : st.state === 'skipped'
                                            ? 'bg-slate-100 text-slate-400 border-slate-200 line-through'
                                            : 'bg-white text-slate-500 border-slate-300'
                                  }`}
                                >
                                  {st.label}
                                  {st.state === 'done' ? ' ✓' : st.state === 'active' ? ' •' : ''}
                                </span>
                                {idx < stages.length - 1 && (
                                  <span className="text-slate-400 font-bold">→</span>
                                )}
                              </React.Fragment>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Action Buttons: Lihat Order (Deep-Link) + Selesaikan Order (Manager/Owner) */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        type="button"
                        variant="outline"
                        className="h-10 px-3.5 text-xs font-bold rounded-xl bg-white border-slate-300"
                        onClick={() => openOrderDeepLink(order)}
                      >
                        <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
                        Lihat Order
                      </Button>
                      {canForceComplete && (
                        <Button
                          type="button"
                          className="h-10 px-3.5 text-xs font-extrabold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white"
                          onClick={() =>
                            setForceCompleteModal({ orders: [order], isBulk: false })
                          }
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                          Selesaikan Order
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* Paket Mengendap di Rak > 3 Hari */}
        <Card className="border-purple-200 rounded-2xl">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-extrabold text-purple-900 flex items-center gap-2">
              <Archive className="h-5 w-5" />
              Paket Mengendap di Rak &gt; 3 Hari ({staleRackOrders.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {staleRackOrders.length === 0 ? (
              <p className="text-sm text-slate-500 py-5 text-center">
                Tidak ada paket mengendap lebih dari 3 hari.
              </p>
            ) : (
              staleRackOrders.map(({ order, days }) => {
                const remaining = getRemainingBalance(order);
                return (
                  <div
                    key={order.id}
                    className="rounded-xl border border-purple-200 bg-purple-50/50 p-3.5 flex flex-wrap items-center justify-between gap-2 text-sm"
                  >
                    <div className="space-y-1">
                      <p className="font-extrabold text-slate-900">
                        <span className="font-mono text-purple-800 mr-2">
                          {getOrderDisplayCode(order)}
                        </span>
                        {order.customer_name} • {getLast4Phone(order.customer_phone)}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <Badge variant="secondary" className="gap-1 font-bold">
                          <MapPin className="h-3 w-3" />
                          {order.rack_location || 'Rak Bawah'}
                        </Badge>
                        <Badge variant="destructive" className="font-bold">
                          {days} hari di rak
                        </Badge>
                        {remaining > 0 && (
                          <span className="font-bold text-rose-700">
                            Sisa: {formatRp(remaining)}
                          </span>
                        )}
                      </div>
                    </div>
                    <Button
                      type="button"
                      className="h-11 px-4 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl"
                      onClick={() => handleSendStaleReminder(order, days)}
                    >
                      <MessageCircle className="h-4 w-4 mr-1.5" />
                      WA Pengingat
                    </Button>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>

      {/* Rekap Tutup Shift Kasir */}
      <Card className="border-slate-200 rounded-2xl bg-white">
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <ClipboardCheck className="h-5 w-5 text-blue-600" />
              Hasil Rekap Tutup Shift Kasir ({shiftClosings.length})
            </CardTitle>
            <Button
              type="button"
              size="sm"
              onClick={() => setBackdateShiftOpen(true)}
              className="h-9 px-3.5 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl text-xs"
            >
              <Plus className="h-4 w-4 mr-1" />
              Tutup Kasir Susulan
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {shiftClosings.length === 0 ? (
            <p className="text-sm text-slate-500 py-5 text-center">
              Belum ada rekap Tutup Shift dari kasir. Kasir dapat mengirimnya lewat tombol "Tutup Shift / Cek Laci".
            </p>
          ) : (
            shiftClosings.map((sc) => (
              <div
                key={sc.id}
                className="rounded-xl border-2 border-slate-200 bg-slate-50/70 p-4 space-y-2.5 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className="bg-blue-600 text-white font-mono font-bold">
                      {sc.branch_code}
                    </Badge>
                    <span className="font-extrabold text-slate-900">{sc.branch_name}</span>
                    <Badge variant="outline" className="bg-white font-bold text-slate-700 text-xs">
                      {formatShiftDateIndoWIB(sc.closed_at)}
                    </Badge>
                    {isBackdatedShiftClosing(sc.closed_at, sc.created_at) && (
                      <Badge
                        variant="outline"
                        className="bg-amber-50 border-amber-300 text-amber-900 font-bold text-[11px] gap-1"
                      >
                        <Clock className="h-3 w-3" />
                        Tutup Shift Susulan
                      </Badge>
                    )}
                    <span className="text-xs text-slate-600">
                      • Kasir: <b>{sc.cashier_name}</b> ({formatTimeID(sc.clock_in_at)} –{' '}
                      {formatTimeID(sc.closed_at)})
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {sc.envelope_photo_url ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          setShiftPhotoPreview({
                            url: sc.envelope_photo_url!,
                            title: `Foto Amplop Tutup Kasir — ${sc.branch_code} (${formatShiftDateIndoWIB(sc.closed_at)})`,
                            subtitle: `Kasir: ${sc.cashier_name} (${formatTimeID(sc.clock_in_at)} – ${formatTimeID(sc.closed_at)})`,
                          })
                        }
                        className="h-8 bg-blue-50 border-blue-300 text-blue-800 hover:bg-blue-100 font-bold text-xs gap-1"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        Foto Amplop
                      </Button>
                    ) : (
                      <Badge variant="outline" className="bg-white text-slate-500 text-[11px]">
                        Shift Lama • Tanpa Foto
                      </Badge>
                    )}
                    <Badge
                      className={
                        sc.cash_diff === 0
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold'
                          : 'bg-red-100 text-red-800 border border-red-300 font-bold'
                      }
                    >
                      {sc.cash_diff === 0
                        ? 'Laci Cocok (Selisih Rp 0)'
                        : `Selisih Laci: ${sc.cash_diff > 0 ? '+' : '-'}${formatRp(Math.abs(sc.cash_diff))}`}
                    </Badge>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
                  <div className="rounded-lg bg-white border p-2">
                    <span className="text-slate-500 block">Modal + Cash - Laci</span>
                    <b>
                      {formatRp(sc.opening_cash || 0)} + {formatRp(sc.cash_sales ?? sc.cash_expected)} -{' '}
                      <span className="text-rose-700">{formatRp(sc.cash_drawer_expenses || 0)}</span>
                    </b>
                  </div>
                  <div className="rounded-lg bg-white border p-2">
                    <span className="text-slate-500 block">Cash (Fisik / Target)</span>
                    <b>
                      {formatRp(sc.cash_counted)} / {formatRp(sc.cash_expected)}
                    </b>
                  </div>
                  <div className="rounded-lg bg-white border p-2">
                    <span className="text-slate-500 block">EDC</span>
                    <b>{formatRp(sc.edc_total)}</b>
                  </div>
                  <div className="rounded-lg bg-white border p-2">
                    <span className="text-slate-500 block">QRIS</span>
                    <b>{formatRp(sc.qris_total)}</b>
                  </div>
                  <div className="rounded-lg bg-white border p-2">
                    <span className="text-slate-500 block">Transfer</span>
                    <b>{formatRp(sc.transfer_total)}</b>
                  </div>
                  <div className="rounded-lg bg-slate-900 text-white p-2">
                    <span className="text-slate-300 block">Total Omzet Shift</span>
                    <b className="text-emerald-400">{formatRp(sc.grand_total)}</b>
                  </div>
                </div>

                {sc.notes && (
                  <p className="text-xs text-slate-600">
                    <b>Catatan:</b> {sc.notes}
                  </p>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>
      {/* Jejak Audit Aksi Manager (Dipantau Owner) */}
      {recentAuditOrders.length > 0 && (
        <Card className="border-blue-200 rounded-2xl bg-white">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-blue-600" />
              Jejak Audit Aksi Manager / Owner ({recentAuditOrders.length} order)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {recentAuditOrders.slice(0, 6).map((order) => (
              <div key={order.id} className="space-y-1.5">
                <p className="text-xs font-extrabold text-slate-800">
                  <span className="font-mono text-blue-700 mr-1.5">{getOrderDisplayCode(order)}</span>
                  {order.customer_name} • {getLast4Phone(order.customer_phone)}
                </p>
                <OrderAuditLogBadgeList logs={order.manager_audit_logs} />
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Manager Direct Action Modals */}
      <ManagerResolveMismatchModal
        open={!!resolveMismatchOrder}
        onOpenChange={(v) => !v && setResolveMismatchOrder(null)}
        order={resolveMismatchOrder}
        onConfirm={handleDirectResolveMismatch}
      />

      <ManagerReviewApprovalModal
        open={!!reviewApprovalTarget}
        onOpenChange={(v) => !v && setReviewApprovalTarget(null)}
        order={reviewApprovalTarget?.order || null}
        decision={reviewApprovalTarget?.decision || 'approve'}
        onConfirm={handleReviewRevisionWithReason}
      />

      <ForceCompleteOrderModal
        open={!!forceCompleteModal}
        onOpenChange={(v) => !v && setForceCompleteModal(null)}
        orders={forceCompleteModal?.orders || []}
        isBulkMode={forceCompleteModal?.isBulk || false}
        onSuccess={() => {
          setSelectedOverdueIds([]);
          refreshAll();
        }}
      />

      {/* Retroactive Shift Closing Modal (Owner & Manager — All Accessible Branches) */}
      <CloseShiftModal
        open={backdateShiftOpen}
        onOpenChange={setBackdateShiftOpen}
        storeId={
          selectedBranchFilter !== 'ALL'
            ? selectedBranchFilter
            : currentStore?.store_id || userStores.find((s) => s.is_active !== false)?.store_id || ''
        }
        storeName={
          userStores.find((s) => s.store_id === selectedBranchFilter)?.store_name ||
          currentStore?.store_name ||
          'Laundry Pro 88'
        }
        cashierName={user?.full_name || (isOwner ? 'Owner' : 'Manager')}
        clockInAt={null}
        allowBranchSwitch
        initialShiftDate={shiftWibDateStr(getTodayWibDateStr(), -1)}
        onShiftClosed={() => refreshAll()}
      />

      {/* Shift Envelope Photo Preview Dialog */}
      <Dialog open={!!shiftPhotoPreview} onOpenChange={(o) => !o && setShiftPhotoPreview(null)}>
        <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Camera className="h-5 w-5 text-blue-600" />
              {shiftPhotoPreview?.title}
            </DialogTitle>
            <DialogDescription>{shiftPhotoPreview?.subtitle}</DialogDescription>
          </DialogHeader>
          {shiftPhotoPreview && (
            <div className="space-y-3">
              <div className="rounded-xl overflow-hidden border bg-slate-950/5 flex items-center justify-center">
                <img
                  src={shiftPhotoPreview.url}
                  alt={shiftPhotoPreview.title}
                  className="max-h-[68vh] w-auto object-contain"
                />
              </div>
              {!shiftPhotoPreview.url.startsWith('data:') && (
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      window.open(shiftPhotoPreview.url, '_blank', 'noopener,noreferrer')
                    }
                    className="font-bold gap-1.5"
                  >
                    <ExternalLink className="h-4 w-4" />
                    Buka di Tab Baru
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
