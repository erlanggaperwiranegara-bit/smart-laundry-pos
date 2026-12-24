import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Calendar,
  CheckCircle2,
  Clock,
  FileWarning,
  MapPin,
  MessageCircle,
  PackageCheck,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Unlock,
  UserCheck,
  Waves,
  Zap,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useStore } from '@/contexts/StoreContext';
import { useAuth } from '@/contexts/AuthContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { recordPaymentEvent } from '@/hooks/useDailyRevenueLedger';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  FinishDryerModal,
  FinishIroningModal,
  HandoverVerificationModal,
  RevisionRequestModal,
  StartWasherModal,
} from '@/components/orders/ProductionActionModals';
import { ForceCompleteOrderModal } from '@/components/orders/ForceCompleteOrderModal';
import {
  matchesOrderDateFilter,
  type OrderDateBasis,
  type OrderDatePreset,
} from '@/utils/overdueHelpers';
import { OrderOutputActionsDialog } from '@/components/pos/OrderOutputActionsDialog';
import {
  ManagerDirectCancelModal,
  ManagerReassignIroningModal,
  ManagerResolveMismatchModal,
  ManagerReviewApprovalModal,
  OrderAuditLogBadgeList,
} from '@/components/orders/ManagerDirectActionModals';
import { extractOrderIroningVolume } from '@/utils/ironingProductivity';
import {
  getOrderItemTypeBadges,
  isOrderDirectSetrika,
  isOrderKasirDoesIroning,
  isOrderKasirOnly,
  isOrderNonIroningSetrika,
} from '@/utils/orderRouting';
import {
  executeOrderCancellationWithRefund,
  getRefundMethodShortLabel,
  type RefundMethodOption,
} from '@/utils/orderCancellationRefund';
import {
  STATUS_META,
  buildIroningWAMessage,
  buildReadyPickupWAMessage,
  buildWashingWAMessage,
  buildWhatsAppUrl,
  formatDateTimeID,
  formatPaymentMethodLabel,
  formatPaymentStatusLabel,
  formatRp,
  getLast4Phone,
  getOrderDisplayCode,
  getRemainingBalance,
  isAdminOrManagerRole,
  isOwnerRole,
  ROLE_LABELS,
  type LaundryOrder88,
  type ManagerAuditLogEntry,
  type PaymentMethod88,
  type ProductionStatus,
} from '@/types/laundryPro88';
import { canCancelOrderByWindow } from '@/utils/homePermissions';
import { logAuditEvent } from '@/services/auditLogService';

const STATUS_TABS = [
  { id: 'all', label: 'Semua' },
  { id: 'in_queue', label: '1. Antrean' },
  { id: 'washer', label: '2. Washer' },
  { id: 'dryer_done', label: '3. Keranjang Bersih' },
  { id: 'ironing', label: '4. Setrika' },
  { id: 'ready_for_pickup', label: '5. Selesai (Di Rak)' },
  { id: 'held_mismatch', label: 'Tertahan (Selisih)' },
  { id: 'pending_revision', label: 'Menunggu Approval' },
  { id: 'completed', label: 'Diambil / Lunas' },
  { id: 'cancelled', label: 'Dibatalkan' },
];

export const OrderHistory = () => {
  usePageTitle('Produksi & Daftar Order - Laundry Pro 88');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { currentStore, userStores, switchStore } = useStore();
  const { user, appRole, actionPermissions } = useAuth();
  const queryClient = useQueryClient();

  const initialTab = searchParams.get('status') || 'all';
  const initialQuery = searchParams.get('q') || '';
  const [statusFilter, setStatusFilter] = useState<string>(initialTab);
  const [searchTerm, setSearchTerm] = useState(initialQuery);
  const [datePreset, setDatePreset] = useState<OrderDatePreset>('all');
  const [dateBasis, setDateBasis] = useState<OrderDateBasis>('order_date');
  const [specificDate, setSpecificDate] = useState<string>('');
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [forceCompleteModal, setForceCompleteModal] = useState<{
    orders: LaundryOrder88[];
    isBulk: boolean;
  } | null>(null);

  const isOwner = isOwnerRole(appRole);

  // Sync URL query parameters (?q=KODE_ORDER&store=STORE_ID&status=...) on mount & URL changes
  const urlQueryParam = searchParams.get('q');
  const urlStoreParam = searchParams.get('store');
  const urlStatusParam = searchParams.get('status');

  useEffect(() => {
    if (urlStoreParam && urlStoreParam !== currentStore?.store_id) {
      const canSwitch = userStores.some((s) => s.store_id === urlStoreParam);
      if (canSwitch) {
        switchStore(urlStoreParam);
      }
    }
  }, [urlStoreParam, currentStore?.store_id, userStores, switchStore]);

  useEffect(() => {
    if (urlQueryParam !== null) {
      setSearchTerm(urlQueryParam);
      setStatusFilter(urlStatusParam || 'all');
      setDatePreset('all');
    } else if (urlStatusParam) {
      setStatusFilter(urlStatusParam);
    }
  }, [urlQueryParam, urlStatusParam]);

  // Modal targets
  const [washerOrder, setWasherOrder] = useState<LaundryOrder88 | null>(null);
  const [dryerOrder, setDryerOrder] = useState<LaundryOrder88 | null>(null);
  const [ironingOrder, setIroningOrder] = useState<LaundryOrder88 | null>(null);
  const [handoverOrder, setHandoverOrder] = useState<LaundryOrder88 | null>(null);
  const [revisionOrder, setRevisionOrder] = useState<LaundryOrder88 | null>(null);
  const [outputOrder, setOutputOrder] = useState<LaundryOrder88 | null>(null);
  const [resolveMismatchOrder, setResolveMismatchOrder] = useState<LaundryOrder88 | null>(null);
  const [directCancelOrder, setDirectCancelOrder] = useState<LaundryOrder88 | null>(null);
  const [reassignIroningOrder, setReassignIroningOrder] = useState<LaundryOrder88 | null>(null);
  const [reviewApprovalTarget, setReviewApprovalTarget] = useState<{
    order: LaundryOrder88;
    decision: 'approve' | 'reject';
  } | null>(null);

  const isApprover = isAdminOrManagerRole(appRole);
  const canDoWasherDryer = appRole === 'kasir' || isApprover;
  const canDoIroning = appRole === 'operator' || appRole === 'setrika' || isApprover;
  const canDoHandover = appRole === 'kasir' || appRole === 'delivery' || isApprover;

  const {
    data: orders = [],
    isLoading,
    refetch,
    isRefetching,
  } = useQuery({
    queryKey: ['orders', 'pro88-board', currentStore?.store_id],
    enabled: !!currentStore?.store_id,
    queryFn: async (): Promise<LaundryOrder88[]> => {
      if (!currentStore?.store_id) return [];
      const { data, error } = await supabase
        .from('orders')
        .select('*, order_items(*)')
        .eq('store_id', currentStore.store_id)
        .eq('order_items.store_id', currentStore.store_id)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return (data || []) as unknown as LaundryOrder88[];
    },
  });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['orders'] });
    queryClient.invalidateQueries({ queryKey: ['payment-events'] });
    queryClient.invalidateQueries({ queryKey: ['financial-report'] });
    queryClient.invalidateQueries({ queryKey: ['revenue-summary'] });
    void refetch();
  };

  const updateOrderFields = async (order: LaundryOrder88, patch: Record<string, unknown>) => {
    if (!currentStore?.store_id) return;
    const { error } = await supabase
      .from('orders')
      .update(patch)
      .eq('id', order.id)
      .eq('store_id', currentStore.store_id);
    if (error) throw error;
    refreshAll();
  };

  // Stage 1: Antrean -> Washer
  const handleStartWasher = async (order: LaundryOrder88, washerPcs: number) => {
    await updateOrderFields(order, {
      execution_status: 'washer',
      washer_pcs: washerPcs,
      total_qty_pcs: washerPcs,
      mismatch_stage: null,
      mismatch_note: null,
    });
    toast.success(
      `Order ${getOrderDisplayCode(order)} masuk Proses Washer (${washerPcs} pcs). Klik "Kirim WA: Sedang Dicuci" untuk kabari pelanggan.`
    );
  };

  const resolveOrderStoreWAMeta = (order: LaundryOrder88) => {
    const matched = userStores.find((s) => s.store_id === order.store_id) || currentStore;
    return {
      name: matched?.store_name || 'Laundry Pro 88',
      address: matched?.store_address ?? null,
      phone: matched?.store_phone ?? null,
      open_hour: matched?.store_open_hour ?? null,
      close_hour: matched?.store_close_hour ?? null,
      instagram_handle: matched?.store_instagram_handle ?? null,
      google_review_url: matched?.store_google_review_url ?? null,
      cashier_name: user?.full_name || null,
    };
  };

  // Stage 1 WA: Sedang Dicuci
  const handleSendWashingWA = async (order: LaundryOrder88) => {
    const msg = buildWashingWAMessage(order, resolveOrderStoreWAMeta(order));
    window.open(buildWhatsAppUrl(order.customer_phone, msg), '_blank', 'noopener,noreferrer');
    await updateOrderFields(order, { wa_washed_sent: true });
    toast.success(`WA "Sedang Dicuci" dibuka untuk ${order.customer_name}`);
  };

  // Stage 2: Washer -> Dryer -> Keranjang Bersih (or directly Siap Diambil di Rak for Kasir-only route!)
  const handleFinishDryer = async (
    order: LaundryOrder88,
    dryerPcs: number,
    rackLocation?: string
  ) => {
    const washerPcs = Number(order.washer_pcs || 0);
    if (dryerPcs !== washerPcs) {
      const diff = Math.abs(washerPcs - dryerPcs);
      await updateOrderFields(order, {
        execution_status: 'held_mismatch',
        dryer_pcs: dryerPcs,
        mismatch_stage: 'dryer',
        mismatch_note: `Selisih ${diff} pcs saat keluar Dryer (Washer: ${washerPcs} pcs vs Dryer: ${dryerPcs} pcs). Cek ulang di mesin sebelum lanjut!`,
      });
      toast.error(
        `TERTAHAN (SELISIH POTONG): ${getOrderDisplayCode(order)} — Washer ${washerPcs} pcs vs Dryer ${dryerPcs} pcs!`
      );
      return;
    }

    if (isOrderKasirOnly(order)) {
      const nowIso = new Date().toISOString();
      const targetRack = rackLocation?.trim() || 'Rak Bawah A1';
      await updateOrderFields(order, {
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

    await updateOrderFields(order, {
      execution_status: 'dryer_done',
      dryer_pcs: dryerPcs,
      mismatch_stage: null,
      mismatch_note: null,
    });
    toast.success(
      `${getOrderDisplayCode(order)} cocok (${dryerPcs} pcs) → Keranjang Bersih (Siap Setrika)`
    );
  };

  // Stage 3a: Keranjang Bersih -> Proses Setrika
  const handleStartIroning = async (order: LaundryOrder88) => {
    await updateOrderFields(order, {
      execution_status: 'ironing',
      mismatch_stage: null,
      mismatch_note: null,
    });
    toast.success(
      `${getOrderDisplayCode(order)} masuk Proses Setrika. Wajib klik "Kirim WA: Sedang Disetrika"!`
    );
  };

  // Stage 3 WA: Sedang Disetrika
  const handleSendIroningWA = async (order: LaundryOrder88) => {
    const msg = buildIroningWAMessage(order, resolveOrderStoreWAMeta(order));
    window.open(buildWhatsAppUrl(order.customer_phone, msg), '_blank', 'noopener,noreferrer');
    await updateOrderFields(order, {
      wa_ironing_sent: true,
      ironing_wa_sent_at: new Date().toISOString(),
    });
    toast.success(`WA "Sedang Disetrika" dibuka untuk ${order.customer_name}`);
  };

  // Stage 3b: Selesai Setrika & Packing -> Rak Bawah
  const handleConfirmIroningMatch = async (
    order: LaundryOrder88,
    ironingPcs: number,
    rackLocation: string
  ) => {
    const completedAt = new Date().toISOString();
    const volume = extractOrderIroningVolume(order.order_items);
    const staffId = order.ironing_staff_id || user?.id || null;
    const staffName = order.ironing_staff_name || user?.full_name || ROLE_LABELS[appRole];
    const startedAt = order.ironing_started_at || completedAt;
    const durationMinutes = Math.max(
      1,
      Math.round((new Date(completedAt).getTime() - new Date(startedAt).getTime()) / 60000)
    );

    await updateOrderFields(order, {
      execution_status: 'ready_for_pickup',
      ironing_pcs: ironingPcs,
      total_qty_pcs: ironingPcs,
      ironing_completed_at: completedAt,
      ironing_snapshot_paket_4kg: volume.paket4KgCount,
      ironing_snapshot_paket_7kg: volume.paket7KgCount,
      ironing_snapshot_kiloan_lain_kg: volume.kiloanLainKg,
      ironing_snapshot_kg: volume.estimatedTotalKg,
      ironing_snapshot_pcs: volume.satuanPcsCount,
      ironing_snapshot_non_clothing_pcs: volume.nonClothingPcsCount,
      rack_location: rackLocation,
      rack_stored_at: completedAt,
      mismatch_stage: null,
      mismatch_note: null,
    });

    const hasAnySetrikaWork =
      volume.paket4KgCount > 0 ||
      volume.paket7KgCount > 0 ||
      volume.satuanPcsCount > 0 ||
      volume.nonClothingPcsCount > 0 ||
      volume.kiloanLainKg > 0;

    if (staffId && hasAnySetrikaWork && !order.skip_iron) {
      try {
        await (supabase as any).from('ironing_productivity_logs').insert({
          order_id: order.id,
          order_code: getOrderDisplayCode(order),
          store_id: order.store_id,
          customer_name: order.customer_name,
          staff_id: staffId,
          staff_name: staffName,
          started_at: startedAt,
          completed_at: completedAt,
          duration_minutes: durationMinutes,
          paket_4kg_count: volume.paket4KgCount,
          paket_7kg_count: volume.paket7KgCount,
          satuan_pcs_count: volume.satuanPcsCount,
          non_clothing_pcs_count: volume.nonClothingPcsCount,
          kiloan_lain_kg: volume.kiloanLainKg,
          total_kg: volume.estimatedTotalKg,
          total_pcs: volume.satuanPcsCount,
          items_summary: volume.itemsSummaryText,
        });
        queryClient.invalidateQueries({ queryKey: ['ironing-logs'] });
      } catch {
        // Non-fatal
      }
    }

    toast.success(
      `${getOrderDisplayCode(order)} selesai (${ironingPcs} pcs) & disimpan di ${rackLocation}!`
    );
  };

  const handleFlagIroningMismatch = async (order: LaundryOrder88, ironingPcs: number) => {
    const dryerPcs = Number(order.dryer_pcs ?? order.washer_pcs ?? 0);
    const diff = Math.abs(dryerPcs - ironingPcs);
    await updateOrderFields(order, {
      execution_status: 'held_mismatch',
      ironing_pcs: ironingPcs,
      mismatch_stage: 'ironing',
      mismatch_note: `Selisih ${diff} pcs saat selesai Setrika (Dryer: ${dryerPcs} pcs vs Setrika: ${ironingPcs} pcs).`,
    });
    toast.error(
      `TERTAHAN (SELISIH POTONG): ${getOrderDisplayCode(order)} — Dryer ${dryerPcs} pcs vs Setrika ${ironingPcs} pcs!`
    );
  };

  // Stage 4 WA: Siap Diambil
  const handleSendReadyWA = async (order: LaundryOrder88) => {
    const msg = buildReadyPickupWAMessage(order, resolveOrderStoreWAMeta(order));
    window.open(buildWhatsAppUrl(order.customer_phone, msg), '_blank', 'noopener,noreferrer');
    await updateOrderFields(order, { wa_ready_sent: true });
    toast.success(`WA "Siap Diambil" dibuka untuk ${order.customer_name}`);
  };

  // Stage 5: Handover Verification + Mandatory Settlement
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
      await recordPaymentEvent({
        order,
        amount: remainingBefore,
        method: settlement.paymentMethod,
        kind: 'settlement',
        cashierName: user?.full_name || user?.email || 'Petugas',
      });
      queryClient.invalidateQueries({ queryKey: ['payment-events'] });
    }
    await updateOrderFields(order, patch);
    toast.success(`${getOrderDisplayCode(order)} telah diserahkan — Diambil / Selesai Penuh!`);
  };

  // Revision / Cancel Request (No DELETE for Kasir!)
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
    await updateOrderFields(order, {
      revision_request: {
        type: payload.type,
        reason: payload.reason,
        proposed_weight_kg: payload.proposedWeightKg,
        proposed_total: payload.proposedTotal,
        requested_by: user?.full_name || user?.email || 'Kasir',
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
      `Pengajuan ${payload.type === 'cancel' ? 'Pembatalan' : 'Revisi Berat'} untuk ${getOrderDisplayCode(order)} dikirim ke Manager/Owner.`
    );
  };

  const createAuditEntry = (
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
    const auditEntry = createAuditEntry(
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

    await updateOrderFields(order, patch);
    toast.success(
      `${getOrderDisplayCode(order)} berhasil di-adjust (${payload.adjustedPcs} pcs) & dibuka kuncinya!`
    );
  };

  const handleDirectCancelOrder = async (
    order: LaundryOrder88,
    reason: string,
    refundMethod?: RefundMethodOption
  ) => {
    const result = await executeOrderCancellationWithRefund({
      order,
      reason,
      refundMethod,
      actorUserId: user?.id,
      actorName: user?.full_name || user?.email || ROLE_LABELS[appRole],
      actorRoleLabel: ROLE_LABELS[appRole],
      auditAction: 'cancel_order',
      auditActionLabel: 'Batalkan Order Langsung',
    });

    refreshAll();
    if (result.alreadyCancelled) {
      toast.info(`${getOrderDisplayCode(order)} sudah berstatus dibatalkan (tidak ada refund ganda).`);
      return;
    }
    if (result.refundAmount > 0 && result.refundMethod) {
      toast.success(
        `${getOrderDisplayCode(order)} dibatalkan • Refund otomatis ${formatRp(result.refundAmount)} (${getRefundMethodShortLabel(result.refundMethod)}) tercatat & pendapatan diperbarui.`
      );
    } else {
      toast.success(
        `${getOrderDisplayCode(order)} dibatalkan (Belum Bayar • Refund Rp 0) & tercatat di Jejak Audit.`
      );
    }
  };

  const handleReassignIroning = async (
    order: LaundryOrder88,
    payload: { staffId: string; staffName: string; reason: string }
  ) => {
    const existingLogs = Array.isArray(order.manager_audit_logs) ? order.manager_audit_logs : [];
    const prevName = order.ironing_staff_name || 'Belum diklaim';
    const auditEntry = createAuditEntry(
      'reassign_ironing',
      'Ganti Penyetrika',
      payload.reason,
      `Penyetrika dialihkan dari "${prevName}" ke "${payload.staffName}"`
    );

    await updateOrderFields(order, {
      execution_status: 'ironing',
      ironing_staff_id: payload.staffId,
      ironing_staff_name: payload.staffName,
      ironing_started_at: order.ironing_started_at || new Date().toISOString(),
      manager_audit_logs: [auditEntry, ...existingLogs],
    });
    void logAuditEvent({
      storeId: order.store_id,
      action: 'ironing_reassigned',
      targetType: 'order',
      targetId: order.id,
      details: {
        order_code: getOrderDisplayCode(order),
        customer_name: order.customer_name,
        from_staff: prevName,
        to_staff: payload.staffName,
        reason: payload.reason,
      },
    });
    toast.success(
      `Penyetrika ${getOrderDisplayCode(order)} dialihkan ke ${payload.staffName} & tercatat di Jejak Audit.`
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
      return;
    }

    const existingLogs = Array.isArray(order.manager_audit_logs) ? order.manager_audit_logs : [];
    const auditEntry = createAuditEntry(
      approve ? 'approve_revision' : 'reject_revision',
      approve
        ? 'Setujui Revisi Berat/Harga'
        : isCancel
          ? 'Tolak Pembatalan Order'
          : 'Tolak Revisi Berat/Harga',
      reason,
      order.revision_request.proposed_total
        ? `Usulan total: ${formatRp(order.revision_request.proposed_total)}`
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
    await updateOrderFields(order, patch);
    toast.success(
      approve
        ? `Pengajuan ${getOrderDisplayCode(order)} DISETUJUI & tercatat di Jejak Audit.`
        : `Pengajuan ${getOrderDisplayCode(order)} DITOLAK & tercatat di Jejak Audit.`
    );
  };

  const filteredOrders = useMemo(() => {
    return orders.filter((order) => {
      if (statusFilter === 'pending_revision') {
        if (order.revision_request?.status !== 'pending') return false;
      } else if (statusFilter !== 'all') {
        if (order.execution_status !== statusFilter) return false;
      }

      if (!matchesOrderDateFilter(order, datePreset, dateBasis, specificDate)) {
        return false;
      }

      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const code = getOrderDisplayCode(order).toLowerCase();
        const name = (order.customer_name || '').toLowerCase();
        const phone = (order.customer_phone || '').toLowerCase();
        const rack = (order.rack_location || '').toLowerCase();
        return code.includes(q) || name.includes(q) || phone.includes(q) || rack.includes(q);
      }
      return true;
    });
  }, [orders, statusFilter, datePreset, dateBasis, specificDate, searchTerm]);

  const selectableVisibleOrders = useMemo(
    () =>
      filteredOrders.filter(
        (o) => o.execution_status !== 'completed' && o.execution_status !== 'cancelled'
      ),
    [filteredOrders]
  );

  const selectableVisibleIdSet = useMemo(
    () => new Set(selectableVisibleOrders.map((o) => o.id)),
    [selectableVisibleOrders]
  );

  const validSelectedIds = useMemo(
    () => selectedOrderIds.filter((id) => selectableVisibleIdSet.has(id)),
    [selectedOrderIds, selectableVisibleIdSet]
  );

  const allVisibleSelectableChecked =
    selectableVisibleOrders.length > 0 &&
    validSelectedIds.length === selectableVisibleOrders.length;

  useEffect(() => {
    setSelectedOrderIds([]);
  }, [currentStore?.store_id, statusFilter, datePreset, dateBasis, specificDate]);

  const toggleSelectOrder = (orderId: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]
    );
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelectableChecked) {
      setSelectedOrderIds([]);
    } else {
      setSelectedOrderIds(selectableVisibleOrders.map((o) => o.id));
    }
  };

  const countByTab = useMemo(() => {
    const counts: Record<string, number> = { all: orders.length, pending_revision: 0 };
    for (const o of orders) {
      counts[o.execution_status] = (counts[o.execution_status] || 0) + 1;
      if (o.revision_request?.status === 'pending') counts.pending_revision += 1;
    }
    return counts;
  }, [orders]);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            Produksi & Pelacakan Order — {currentStore?.store_name}
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground">
            SOP Hitung Per-Pieces 3 Tahap (Washer → Dryer → Setrika) • Identitas Anti-Tertukar • Tanpa Hapus Transaksi
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => refreshAll()} disabled={isRefetching}>
            <RefreshCw className={`h-4 w-4 mr-1.5 ${isRefetching ? 'animate-spin' : ''}`} />
            Segarkan
          </Button>
          {(appRole === 'kasir' || isApprover) && (
            <Button size="sm" className="bg-blue-600 hover:bg-blue-700" onClick={() => navigate('/pos')}>
              <Plus className="h-4 w-4 mr-1.5" />
              Order Baru
            </Button>
          )}
        </div>
      </div>

      {/* Search, Date Filter & Status Tabs */}
      <div className="space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <Input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Cari Kode Order (PKY-042), Nama Pelanggan, 4 digit HP, atau Lokasi Rak..."
              className="pl-9 bg-white"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5">
            <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-600">
              <Calendar className="h-3.5 w-3.5" />
            </span>
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'today', label: 'Hari Ini' },
                { id: 'yesterday', label: 'Kemarin' },
                { id: 'last_7_days', label: '7 Hari' },
                { id: 'specific', label: 'Tanggal' },
              ] as const
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setDatePreset(preset.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold border transition-all ${
                  datePreset === preset.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {preset.label}
              </button>
            ))}

            {datePreset === 'specific' && (
              <Input
                type="date"
                value={specificDate}
                onChange={(e) => setSpecificDate(e.target.value)}
                className="h-7 w-36 text-xs px-2"
              />
            )}

            <div className="flex items-center gap-0.5 pl-1 ml-0.5 border-l border-slate-200">
              <button
                type="button"
                onClick={() => setDateBasis('order_date')}
                className={`rounded-md px-2 py-1 text-[11px] font-bold transition-all ${
                  dateBasis === 'order_date'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Tgl Masuk
              </button>
              <button
                type="button"
                onClick={() => setDateBasis('estimated_completion')}
                className={`rounded-md px-2 py-1 text-[11px] font-bold transition-all ${
                  dateBasis === 'estimated_completion'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Tgl Estimasi
              </button>
            </div>
          </div>
        </div>

        {/* Owner-only Bulk Action Toolbar */}
        {isOwner && selectableVisibleOrders.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2">
            <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer select-none">
              <Checkbox
                checked={allVisibleSelectableChecked}
                onCheckedChange={() => toggleSelectAllVisible()}
              />
              <span>
                Pilih Semua Order Aktif yang Tampil ({selectableVisibleOrders.length})
              </span>
            </label>

            {validSelectedIds.length > 0 && (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 text-xs text-slate-600"
                  onClick={() => setSelectedOrderIds([])}
                >
                  Batal Pilih
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold rounded-lg"
                  onClick={() => {
                    const selected = selectableVisibleOrders.filter((o) =>
                      validSelectedIds.includes(o.id)
                    );
                    if (selected.length > 0) {
                      setForceCompleteModal({ orders: selected, isBulk: true });
                    }
                  }}
                >
                  <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                  Selesaikan Terpilih ({validSelectedIds.length})
                </Button>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-1.5">
          {STATUS_TABS.map((tab) => {
            const cnt = countByTab[tab.id] || 0;
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold border transition-all ${
                  active
                    ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                    : tab.id === 'held_mismatch' && cnt > 0
                      ? 'bg-red-50 text-red-700 border-red-300 hover:bg-red-100'
                      : tab.id === 'pending_revision' && cnt > 0
                        ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {tab.label} ({cnt})
              </button>
            );
          })}
        </div>
      </div>

      {/* Order Cards */}
      {isLoading ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            Memuat daftar order cabang...
          </CardContent>
        </Card>
      ) : filteredOrders.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            Tidak ada order yang cocok dengan filter ini.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filteredOrders.map((order) => {
            const code = getOrderDisplayCode(order);
            const last4 = getLast4Phone(order.customer_phone);
            const remaining = getRemainingBalance(order);
            const statusMeta = STATUS_META[order.execution_status] || {
              label: order.execution_status,
              colorClass: 'bg-slate-100 text-slate-700',
            };
            const isOverdue =
              order.estimated_completion &&
              !['completed', 'cancelled', 'ready_for_pickup'].includes(order.execution_status) &&
              new Date(order.estimated_completion).getTime() < Date.now();
            const hasPendingRevision = order.revision_request?.status === 'pending';

            const isSelectableForBulk =
              isOwner &&
              order.execution_status !== 'completed' &&
              order.execution_status !== 'cancelled';
            const isBulkChecked = isSelectableForBulk && validSelectedIds.includes(order.id);
            const hasWriteOff = Boolean((order as unknown as { write_off_at?: string | null }).write_off_at);

            return (
              <Card
                key={order.id}
                className={`overflow-hidden border-2 transition-all ${
                  isBulkChecked
                    ? 'border-emerald-500 bg-emerald-50/20'
                    : order.execution_status === 'held_mismatch'
                      ? 'border-red-400 bg-red-50/30'
                      : hasPendingRevision
                        ? 'border-amber-400 bg-amber-50/20'
                        : 'border-slate-200 bg-white'
                }`}
              >
                <CardContent className="p-4 space-y-3">
                  {/* Top Row: Anti-Mixup Identity + Status + Price */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {isSelectableForBulk && (
                          <Checkbox
                            checked={isBulkChecked}
                            onCheckedChange={() => toggleSelectOrder(order.id)}
                          />
                        )}
                        <span className="font-mono text-lg font-black tracking-wider text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-lg">
                          {code}
                        </span>
                        <span className="text-base font-bold text-slate-900">
                          {order.customer_name}
                        </span>
                        <span className="font-mono text-xs font-extrabold bg-slate-900 text-white px-2 py-0.5 rounded">
                          ••{last4}
                        </span>
                        {order.rack_location && (
                          <Badge className="bg-emerald-700 text-white gap-1">
                            <MapPin className="h-3 w-3" />
                            {order.rack_location}
                          </Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        <Badge variant="outline" className={`font-bold ${statusMeta.colorClass}`}>
                          {statusMeta.label}
                        </Badge>
                        {order.is_instant_order && (
                          <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold gap-1">
                            <Zap className="h-3 w-3" />
                            Self Service / Instan
                          </Badge>
                        )}
                        {isOrderKasirDoesIroning(order) && (
                          <Badge className="bg-amber-100 text-amber-950 border border-amber-300 font-extrabold">
                            Kasir: Cuci &amp; Setrika
                          </Badge>
                        )}
                        {isOrderKasirOnly(order) && !isOrderKasirDoesIroning(order) && (
                          <Badge className="bg-cyan-100 text-cyan-950 border border-cyan-300 font-bold">
                            Jalur Kasir (Langsung Rak)
                          </Badge>
                        )}
                        {isOrderDirectSetrika(order) && (
                          <Badge className="bg-purple-100 text-purple-900 border border-purple-300 font-bold">
                            {isOrderNonIroningSetrika(order) ? 'Perawatan Non-Pakaian' : 'Langsung Setrika'}
                          </Badge>
                        )}
                        {getOrderItemTypeBadges(order)
                          .filter(
                            (b) =>
                              b.label !== 'Self Service / Instan' &&
                              b.label !== 'Kasir: Cuci & Setrika'
                          )
                          .map((b) => (
                            <Badge
                              key={b.label}
                              variant="outline"
                              className="text-[11px] font-bold bg-slate-50 text-slate-800 border-slate-300"
                            >
                              {b.label}
                            </Badge>
                          ))}
                        <Badge
                          variant={remaining > 0 ? 'destructive' : 'secondary'}
                          className="font-semibold"
                        >
                          {formatPaymentStatusLabel(order.payment_status)}
                          {order.payment_method
                            ? ` • ${formatPaymentMethodLabel(order.payment_method)}`
                            : ''}
                          {remaining > 0 ? ` (Sisa ${formatRp(remaining)})` : ''}
                        </Badge>
                        {hasWriteOff && remaining > 0 && (
                          <Badge className="bg-amber-100 text-amber-950 border border-amber-400 font-extrabold">
                            Piutang / Write-off
                          </Badge>
                        )}
                        {order.is_instant_order ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                            <Clock className="h-3.5 w-3.5" />
                            Selesai: {formatDateTimeID(order.completed_at || order.order_date || order.created_at)}
                          </span>
                        ) : (
                          <span className={`inline-flex items-center gap-1 ${isOverdue ? 'text-red-600 font-bold' : ''}`}>
                            <Clock className="h-3.5 w-3.5" />
                            Est: {formatDateTimeID(order.estimated_completion)}
                            {isOverdue && ' (OVERDUE!)'}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-right">
                      <p className="text-lg font-extrabold text-slate-900">
                        {formatRp(order.total_amount)}
                      </p>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs text-blue-700 px-2"
                        onClick={() => setOutputOrder(order)}
                      >
                        <Printer className="h-3.5 w-3.5 mr-1" />
                        {order.is_instant_order ? 'Struk / Nota WA' : 'WA / Thermal / Stiker'}
                      </Button>
                    </div>
                  </div>

                  {/* Services + Perfume + Condition Notes */}
                  <div className="rounded-lg bg-slate-50 border px-3 py-2 text-xs text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
                    <span>
                      <b>Layanan:</b>{' '}
                      {(order.order_items || [])
                        .map((i) =>
                          i.service_type === 'kilo' && i.weight_kg
                            ? `${i.service_name} (${i.weight_kg} kg)`
                            : `${i.service_name} (${i.quantity}x)`
                        )
                        .join(', ')}
                    </span>
                    {order.perfume && (
                      <span>
                        <b>Parfum:</b> {order.perfume}
                      </span>
                    )}
                    {order.initial_condition_notes && (
                      <span className="text-amber-800">
                        <b>Catatan Awal:</b> {order.initial_condition_notes}
                      </span>
                    )}
                  </div>

                  {/* 3-Stage Piece-Count Tracker (Hidden for Instant / Self Service orders) */}
                  {!order.is_instant_order && (
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div className="rounded-lg border bg-white px-2.5 py-1.5 flex items-center justify-between">
                        <span className="text-slate-500 font-medium">1. Washer</span>
                        <span className="font-bold text-slate-900">
                          {order.washer_pcs != null ? `${order.washer_pcs} pcs` : '-'}
                        </span>
                      </div>
                      <div
                        className={`rounded-lg border px-2.5 py-1.5 flex items-center justify-between ${
                          order.mismatch_stage === 'dryer'
                            ? 'bg-red-100 border-red-400 text-red-900'
                            : 'bg-white'
                        }`}
                      >
                        <span className="font-medium opacity-75">2. Dryer</span>
                        <span className="font-bold">
                          {order.dryer_pcs != null ? `${order.dryer_pcs} pcs` : '-'}
                        </span>
                      </div>
                      <div
                        className={`rounded-lg border px-2.5 py-1.5 flex items-center justify-between ${
                          order.mismatch_stage === 'ironing'
                            ? 'bg-red-100 border-red-400 text-red-900'
                            : 'bg-white'
                        }`}
                      >
                        <span className="font-medium opacity-75">3. Setrika</span>
                        <span className="font-bold">
                          {order.ironing_pcs != null ? `${order.ironing_pcs} pcs` : '-'}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Cancelled + Refund Indicator Banner */}
                  {order.execution_status === 'cancelled' && (
                    <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-extrabold">
                        PESANAN DIBATALKAN
                        {order.cancel_reason ? ` — ${order.cancel_reason}` : ''}
                      </span>
                      <Badge className="bg-rose-600 text-white font-bold">
                        {Number(order.refund_amount || 0) > 0
                          ? `Refund ${formatRp(Number(order.refund_amount || 0))} (${getRefundMethodShortLabel(order.refund_method)})`
                          : 'Belum Bayar • Refund Rp 0'}
                      </Badge>
                    </div>
                  )}

                  {/* Mismatch Alert Banner */}
                  {order.execution_status === 'held_mismatch' && (
                    <div className="rounded-xl border-2 border-red-400 bg-red-100/80 p-3 text-xs text-red-900 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="h-4 w-4 text-red-700 mt-0.5 flex-shrink-0" />
                        <div>
                          <p className="font-bold">PROSES TERKUNCI — SELISIH POTONG</p>
                          <p>{order.mismatch_note}</p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {isApprover && (
                          <Button
                            size="sm"
                            className="bg-blue-600 hover:bg-blue-700 text-white font-bold"
                            onClick={() => setResolveMismatchOrder(order)}
                          >
                            <Unlock className="h-4 w-4 mr-1.5" />
                            Adjust Pcs & Buka Kunci
                          </Button>
                        )}
                        {order.mismatch_stage === 'dryer' && canDoWasherDryer && (
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => setDryerOrder(order)}
                          >
                            Cek Ulang & Input Dryer
                          </Button>
                        )}
                        {order.mismatch_stage === 'ironing' && canDoIroning && (
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => setIroningOrder(order)}
                          >
                            Cek Ulang & Input Setrika
                          </Button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Pending Cancel/Revision Approval Banner */}
                  {hasPendingRevision && order.revision_request && (
                    <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <p className="font-bold flex items-center gap-1.5">
                          <FileWarning className="h-4 w-4 text-amber-700" />
                          MENUNGGU PERSETUJUAN MANAGER/OWNER (
                          {order.revision_request.type === 'cancel'
                            ? 'Pembatalan Order'
                            : 'Revisi Berat'}
                          )
                        </p>
                        <p>
                          <b>Alasan:</b> {order.revision_request.reason}
                        </p>
                        <p className="text-[11px] text-amber-800">
                          Diajukan oleh {order.revision_request.requested_by}
                          {order.revision_request.proposed_total
                            ? ` • Usulan total baru: ${formatRp(order.revision_request.proposed_total)}`
                            : ''}
                        </p>
                      </div>
                      {isApprover && (
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            className="bg-emerald-600 hover:bg-emerald-700 text-white"
                            onClick={() => setReviewApprovalTarget({ order, decision: 'approve' })}
                          >
                            <ThumbsUp className="h-3.5 w-3.5 mr-1" />
                            Setujui
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="border-rose-300 text-rose-700"
                            onClick={() => setReviewApprovalTarget({ order, decision: 'reject' })}
                          >
                            <ThumbsDown className="h-3.5 w-3.5 mr-1" />
                            Tolak
                          </Button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Stage Action Buttons + WA + Cancel/Revision Request (NO DELETE!) */}
                  {!['completed', 'cancelled'].includes(order.execution_status) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t">
                      <div className="flex flex-wrap gap-2">
                        {/* Stage 1: Antrean -> Washer */}
                        {order.execution_status === 'in_queue' && canDoWasherDryer && (
                          <Button
                            size="sm"
                            className="bg-blue-600 hover:bg-blue-700 text-white"
                            onClick={() => setWasherOrder(order)}
                          >
                            <Waves className="h-4 w-4 mr-1.5" />
                            Tahap 1: Masuk Washer (Input Pcs)
                          </Button>
                        )}

                        {/* Stage 1 WA + Stage 2 Dryer */}
                        {order.execution_status === 'washer' && (
                          <>
                            {!order.skip_washer && (
                              <Button
                                size="sm"
                                variant={order.wa_washed_sent ? 'outline' : 'default'}
                                className={
                                  order.wa_washed_sent
                                    ? 'border-emerald-300 text-emerald-700'
                                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                }
                                onClick={() => void handleSendWashingWA(order)}
                              >
                                <MessageCircle className="h-4 w-4 mr-1.5" />
                                {order.wa_washed_sent
                                  ? isOrderKasirDoesIroning(order)
                                    ? 'WA Sedang Diproses Terkirim ✓'
                                    : 'WA Sedang Dicuci Terkirim ✓'
                                  : isOrderKasirDoesIroning(order)
                                    ? 'Kirim WA: Sedang Diproses'
                                    : 'Kirim WA: Sedang Dicuci'}
                              </Button>
                            )}
                            {canDoWasherDryer && (
                              <Button
                                size="sm"
                                className={
                                  isOrderKasirOnly(order)
                                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                    : 'bg-cyan-600 hover:bg-cyan-700 text-white'
                                }
                                onClick={() => setDryerOrder(order)}
                              >
                                <CheckCircle2 className="h-4 w-4 mr-1.5" />
                                {isOrderKasirOnly(order)
                                  ? 'Selesai & Taruh di Rak'
                                  : 'Tahap 2: Keluar Dryer (Input Pcs)'}
                              </Button>
                            )}
                          </>
                        )}

                        {/* Stage 3a: Keranjang Bersih -> Mulai Setrika */}
                        {order.execution_status === 'dryer_done' && canDoIroning && (
                          <Button
                            size="sm"
                            className="bg-purple-600 hover:bg-purple-700 text-white"
                            onClick={() => void handleStartIroning(order)}
                          >
                            <Sparkles className="h-4 w-4 mr-1.5" />
                            Tahap 3: Mulai Setrika
                          </Button>
                        )}
                        {order.execution_status === 'dryer_done' && isApprover && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="border-purple-300 text-purple-800 hover:bg-purple-50 font-bold"
                            onClick={() => setReassignIroningOrder(order)}
                          >
                            <UserCheck className="h-4 w-4 mr-1.5" />
                            Tugaskan Penyetrika
                          </Button>
                        )}

                        {/* Stage 3b: Proses Setrika -> WA Wajib + Selesai Setrika & Packing + Ganti Penyetrika (Manager/Owner) */}
                        {order.execution_status === 'ironing' && (
                          <>
                            {order.ironing_staff_name && (
                              <Badge className="bg-purple-100 text-purple-900 border border-purple-300 font-bold flex items-center gap-1 px-2.5">
                                <UserCheck className="h-3.5 w-3.5" />
                                Penyetrika: {order.ironing_staff_name}
                              </Badge>
                            )}
                            {isApprover && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="border-purple-300 text-purple-800 hover:bg-purple-50 font-bold"
                                onClick={() => setReassignIroningOrder(order)}
                              >
                                <UserCheck className="h-4 w-4 mr-1.5" />
                                Ganti Penyetrika
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant={order.wa_ironing_sent ? 'outline' : 'default'}
                              className={
                                order.wa_ironing_sent
                                  ? 'border-purple-300 text-purple-700'
                                  : 'bg-purple-600 hover:bg-purple-700 text-white animate-pulse'
                              }
                              onClick={() => void handleSendIroningWA(order)}
                            >
                              <MessageCircle className="h-4 w-4 mr-1.5" />
                              {order.wa_ironing_sent
                                ? 'WA Sedang Disetrika Terkirim ✓'
                                : 'WAJIB • Kirim WA: Sedang Disetrika'}
                            </Button>
                            {canDoIroning && (
                              <Button
                                size="sm"
                                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                                onClick={() => setIroningOrder(order)}
                              >
                                <PackageCheck className="h-4 w-4 mr-1.5" />
                                Selesai Setrika & Packing (Rak Bawah)
                              </Button>
                            )}
                          </>
                        )}

                        {/* Stage 4 & 5: Selesai Di Rak -> WA Siap Diambil + Serahkan / Diambil */}
                        {order.execution_status === 'ready_for_pickup' && (
                          <>
                            <Button
                              size="sm"
                              variant={order.wa_ready_sent ? 'outline' : 'default'}
                              className={
                                order.wa_ready_sent
                                  ? 'border-emerald-300 text-emerald-700'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              }
                              onClick={() => void handleSendReadyWA(order)}
                            >
                              <MessageCircle className="h-4 w-4 mr-1.5" />
                              {order.wa_ready_sent
                                ? 'WA Siap Diambil Terkirim ✓'
                                : 'Kirim WA: Siap Diambil'}
                            </Button>
                            {canDoHandover && (
                              <Button
                                size="sm"
                                className="bg-green-700 hover:bg-green-800 text-white"
                                onClick={() => setHandoverOrder(order)}
                              >
                                <PackageCheck className="h-4 w-4 mr-1.5" />
                                Serahkan / Diambil
                              </Button>
                            )}
                          </>
                        )}
                      </div>

                      {/* Right-side Governance Actions: Force Complete (Manager/Owner) + Cancel/Revision */}
                      <div className="flex flex-wrap items-center gap-2">
                        {isApprover && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="border-emerald-400 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 text-xs font-extrabold"
                            onClick={() =>
                              setForceCompleteModal({ orders: [order], isBulk: false })
                            }
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                            Selesaikan Order
                          </Button>
                        )}

                        {canCancelOrderByWindow(order.created_at, actionPermissions, isOwnerRole(appRole))
                          .allowed ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold"
                            onClick={() => setDirectCancelOrder(order)}
                          >
                            <Ban className="h-3.5 w-3.5 mr-1" />
                            Batalkan Order
                          </Button>
                        ) : (
                          !hasPendingRevision &&
                          actionPermissions.can_request_refund && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="border-amber-300 text-amber-800 hover:bg-amber-50 text-xs"
                              onClick={() => setRevisionOrder(order)}
                            >
                              <FileWarning className="h-3.5 w-3.5 mr-1" />
                              Ajukan Batal / Revisi
                            </Button>
                          )
                        )}
                      </div>
                    </div>
                  )}

                  {/* Completed Instant Order Cancellation (Refund Batal) */}
                  {order.is_instant_order && order.execution_status === 'completed' && (
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t">
                      {canCancelOrderByWindow(order.created_at, actionPermissions, isOwnerRole(appRole))
                        .allowed ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold"
                          onClick={() => setDirectCancelOrder(order)}
                        >
                          <Ban className="h-3.5 w-3.5 mr-1" />
                          Batalkan Transaksi (Refund)
                        </Button>
                      ) : (
                        !hasPendingRevision &&
                        actionPermissions.can_request_refund && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="border-amber-300 text-amber-800 hover:bg-amber-50 text-xs"
                            onClick={() => setRevisionOrder(order)}
                          >
                            <FileWarning className="h-3.5 w-3.5 mr-1" />
                            Ajukan Batal / Refund
                          </Button>
                        )
                      )}
                    </div>
                  )}

                  {/* Audit Log Timeline (Visible to Owner & Manager) */}
                  <OrderAuditLogBadgeList logs={order.manager_audit_logs} />
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Production & Verification Modals */}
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
      <FinishIroningModal
        open={!!ironingOrder}
        onOpenChange={(o) => !o && setIroningOrder(null)}
        order={ironingOrder}
        onConfirmMatch={handleConfirmIroningMatch}
        onFlagMismatch={handleFlagIroningMismatch}
        onSendIroningWA={handleSendIroningWA}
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
      <ManagerDirectCancelModal
        open={!!directCancelOrder}
        onOpenChange={(v) => !v && setDirectCancelOrder(null)}
        order={directCancelOrder}
        onConfirm={handleDirectCancelOrder}
      />
      <ManagerReassignIroningModal
        open={!!reassignIroningOrder}
        onOpenChange={(v) => !v && setReassignIroningOrder(null)}
        order={reassignIroningOrder}
        onConfirm={handleReassignIroning}
      />
      <ForceCompleteOrderModal
        open={!!forceCompleteModal}
        onOpenChange={(v) => !v && setForceCompleteModal(null)}
        orders={forceCompleteModal?.orders || []}
        isBulkMode={forceCompleteModal?.isBulk || false}
        onSuccess={() => {
          setSelectedOrderIds([]);
          refreshAll();
        }}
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
        title="Output Nota, Struk Thermal & Stiker Produksi"
      />
    </div>
  );
};
