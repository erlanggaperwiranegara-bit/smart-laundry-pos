import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  LogOut,
  MapPin,
  RefreshCw,
  Shirt,
  Sparkles,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  RACK_LOCATION_OPTIONS,
  STATUS_META,
  formatDateTimeID,
  formatTimeID,
  formatTodayDateID,
  getBranchCodeByStore,
  getOrderDisplayCode,
  type IroningProductivityLog88,
  type LaundryOrder88,
} from '@/types/laundryPro88';
import {
  extractOrderIroningVolume,
  formatCountNumber,
  formatDurationMinutes,
  formatKgNumber,
  resolveIroningLogBreakdown,
} from '@/utils/ironingProductivity';
import {
  getOrderItemTypeBadges,
  isOrderDirectSetrika,
  isOrderNonIroningSetrika,
} from '@/utils/orderRouting';
import { BranchIncomingShipmentsCard } from '@/components/warehouse/BranchIncomingShipmentsCard';
import { ProductionQueueBoard } from '@/components/production/ProductionQueueBoard';

type MainTab = 'queue' | 'achievements';
type AchievementFilter = 'today' | 'month' | 'custom';

function toLocalDateStr(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

interface SetrikaHomeViewProps {
  embedded?: boolean;
}

export const SetrikaHomeView: React.FC<SetrikaHomeViewProps> = ({ embedded = false }) => {
  const { user, appRole, clockInAt, signOut } = useAuth();
  const { currentStore } = useStore();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<MainTab>('queue');
  const [achievementFilter, setAchievementFilter] = useState<AchievementFilter>('today');
  const [customStartDate, setCustomStartDate] = useState<string>(() => {
    const now = new Date();
    return toLocalDateStr(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [customEndDate, setCustomEndDate] = useState<string>(() => toLocalDateStr(new Date()));

  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [finishTarget, setFinishTarget] = useState<LaundryOrder88 | null>(null);
  const [finishPcsInput, setFinishPcsInput] = useState('');
  const [selectedRack, setSelectedRack] = useState<string>(RACK_LOCATION_OPTIONS[0]);
  const [customRack, setCustomRack] = useState('');
  const [submittingFinish, setSubmittingFinish] = useState(false);

  const storeId = currentStore?.store_id || user?.store_id || '';
  const branchCode = getBranchCodeByStore(storeId, currentStore?.store_name);
  const staffId = user?.id || '';
  const staffName = user?.full_name || user?.email || 'Penyetrika';

  // Fetch branch-scoped orders (strictly own branch)
  const {
    data: orders = [],
    refetch: refetchOrders,
    isRefetching: refetchingOrders,
  } = useQuery({
    queryKey: ['orders', 'setrika-home', storeId],
    enabled: !!storeId,
    refetchInterval: 15000,
    queryFn: async (): Promise<LaundryOrder88[]> => {
      const { data, error } = await supabase
        .from('orders')
        .select('*, order_items(*)')
        .eq('store_id', storeId)
        .eq('order_items.store_id', storeId)
        .order('estimated_completion', { ascending: true });
      if (error) throw error;
      return (data || []) as unknown as LaundryOrder88[];
    },
  });

  useEffect(() => {
    if (!storeId || typeof (supabase as any).channel !== 'function') return;
    const channel = (supabase as any)
      .channel(`setrika-orders-${storeId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `store_id=eq.${storeId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['orders', 'setrika-home', storeId] });
          void queryClient.invalidateQueries({ queryKey: ['production-work-units'] });
          void refetchOrders();
        }
      )
      .subscribe();
    return () => {
      try {
        void (supabase as any).removeChannel?.(channel);
      } catch {
        // ignore
      }
    };
  }, [storeId, queryClient, refetchOrders]);

  // Fetch permanent ironing productivity logs for the logged-in penyetrika
  const {
    data: myLogs = [],
    refetch: refetchLogs,
    isRefetching: refetchingLogs,
  } = useQuery({
    queryKey: ['ironing-logs', 'mine', storeId, staffId],
    enabled: !!storeId && !!staffId,
    queryFn: async (): Promise<IroningProductivityLog88[]> => {
      try {
        const { data, error } = await (supabase as any)
          .from('ironing_productivity_logs')
          .select('*')
          .eq('store_id', storeId)
          .eq('staff_id', staffId)
          .eq('is_voided', false)
          .order('completed_at', { ascending: false });
        if (error) return [];
        return (data || []) as IroningProductivityLog88[];
      } catch {
        return [];
      }
    },
  });

  const isRefreshing = refetchingOrders || refetchingLogs;

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['orders'] });
    queryClient.invalidateQueries({ queryKey: ['ironing-logs'] });
    queryClient.invalidateQueries({ queryKey: ['production-work-units'] });
    void refetchOrders();
    void refetchLogs();
  };

  const queueOrders = useMemo(() => {
    const relevant = orders.filter(
      (o) =>
        (o.execution_status === 'dryer_done' || o.execution_status === 'ironing') &&
        !o.skip_iron &&
        !o.is_instant_order
    );

    const rank = (o: LaundryOrder88) => {
      if (o.execution_status === 'ironing' && o.ironing_staff_id === staffId) return 0;
      if (o.execution_status === 'dryer_done') return 1;
      return 2;
    };

    return [...relevant].sort((a, b) => {
      const diff = rank(a) - rank(b);
      if (diff !== 0) return diff;
      const aEst = a.estimated_completion ? new Date(a.estimated_completion).getTime() : Infinity;
      const bEst = b.estimated_completion ? new Date(b.estimated_completion).getTime() : Infinity;
      return aEst - bEst;
    });
  }, [orders, staffId]);

  const myActiveCount = useMemo(
    () =>
      queueOrders.filter((o) => o.execution_status === 'ironing' && o.ironing_staff_id === staffId)
        .length,
    [queueOrders, staffId]
  );

  // Filter "Capaian Saya" logs by Hari Ini / Bulan Ini / Custom Tanggal
  const filteredMyLogs = useMemo(() => {
    const now = new Date();
    const todayStr = toLocalDateStr(now);
    const monthPrefix = todayStr.slice(0, 7);

    return myLogs.filter((log) => {
      const logDate = toLocalDateStr(new Date(log.completed_at));
      if (achievementFilter === 'today') return logDate === todayStr;
      if (achievementFilter === 'month') return logDate.startsWith(monthPrefix);
      const start = customStartDate || '0000-01-01';
      const end = customEndDate || '9999-12-31';
      return logDate >= start && logDate <= end;
    });
  }, [myLogs, achievementFilter, customStartDate, customEndDate]);

  const mySummary = useMemo(() => {
    let paket4 = 0;
    let paket7 = 0;
    let satuan = 0;
    let kiloanLain = 0;
    let estTotalKg = 0;

    for (const log of filteredMyLogs) {
      const b = resolveIroningLogBreakdown(log);
      paket4 += b.paket4KgCount;
      paket7 += b.paket7KgCount;
      satuan += b.satuanPcsCount;
      kiloanLain += b.kiloanLainKg;
      estTotalKg += b.estimatedTotalKg;
    }

    return {
      orderCount: filteredMyLogs.length,
      paket4KgCount: Math.round(paket4 * 100) / 100,
      paket7KgCount: Math.round(paket7 * 100) / 100,
      satuanPcsCount: Math.round(satuan),
      kiloanLainKg: Math.round(kiloanLain * 100) / 100,
      estimatedTotalKg: Math.round(estTotalKg * 100) / 100,
    };
  }, [filteredMyLogs]);

  // Step 1: Claim & lock order to currently logged-in penyetrika
  const handleStartIroning = async (order: LaundryOrder88) => {
    if (!staffId || !storeId) return;
    if (order.ironing_staff_id && order.ironing_staff_id !== staffId) {
      toast.error(
        `Order ini sudah dikunci oleh ${order.ironing_staff_name || 'penyetrika lain'}.`
      );
      return;
    }

    setBusyOrderId(order.id);
    try {
      const orderStoreId = order.store_id || storeId;
      const { data: latest } = await supabase
        .from('orders')
        .select('id, execution_status, ironing_staff_id, ironing_staff_name')
        .eq('id', order.id)
        .eq('store_id', orderStoreId)
        .maybeSingle();

      const latestRow = latest as unknown as LaundryOrder88 | null;
      if (
        latestRow?.ironing_staff_id &&
        latestRow.ironing_staff_id !== staffId &&
        latestRow.execution_status === 'ironing'
      ) {
        toast.error(
          `Order baru saja diklaim oleh ${latestRow.ironing_staff_name || 'penyetrika lain'}.`
        );
        refreshAll();
        return;
      }

      const startedAt = new Date().toISOString();
      const { error } = await supabase
        .from('orders')
        .update({
          execution_status: 'ironing',
          ironing_staff_id: staffId,
          ironing_staff_name: staffName,
          ironing_started_at: startedAt,
          mismatch_stage: null,
          mismatch_note: null,
        } as any)
        .eq('id', order.id)
        .eq('store_id', orderStoreId);

      if (error) throw error;

      toast.success(
        `${getOrderDisplayCode(order)} terkunci atas nama Anda (${staffName}). Selamat menyetrika!`
      );
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memulai setrika');
    } finally {
      setBusyOrderId(null);
    }
  };

  const openFinishDialog = (order: LaundryOrder88) => {
    if (order.ironing_staff_id && order.ironing_staff_id !== staffId) {
      toast.error(
        `Hanya ${order.ironing_staff_name || 'penyetrika terkait'} yang dapat menyelesaikan order ini.`
      );
      return;
    }
    const prefillPcs =
      order.ironing_pcs ?? order.dryer_pcs ?? order.washer_pcs ?? order.total_qty_pcs ?? null;
    setFinishTarget(order);
    setFinishPcsInput(prefillPcs && prefillPcs > 0 ? String(prefillPcs) : '');
    setSelectedRack(order.rack_location || RACK_LOCATION_OPTIONS[0]);
    setCustomRack('');
  };

  const parsedFinishPcs = parseInt(finishPcsInput.trim(), 10);
  const isFinishPcsValid =
    finishPcsInput.trim() !== '' && Number.isInteger(parsedFinishPcs) && parsedFinishPcs >= 1;

  // Step 2: Finish ironing, advance production status, & permanently snapshot 4kg/7kg/satuan/lain counts
  const handleConfirmFinish = async () => {
    if (!finishTarget || !staffId || !storeId) return;
    if (finishTarget.ironing_staff_id && finishTarget.ironing_staff_id !== staffId) {
      toast.error('Order ini bukan milik Anda.');
      return;
    }

    if (!isFinishPcsValid) {
      toast.error(
        'Jumlah Total Potong Pakaian / Item (pcs) wajib diisi minimal 1 pcs sebelum menyelesaikan proses.'
      );
      return;
    }

    const finalRack = customRack.trim() || selectedRack;
    if (!finalRack) {
      toast.error('Pilih lokasi rak penyimpanan terlebih dahulu.');
      return;
    }

    setSubmittingFinish(true);
    try {
      const completedAt = new Date().toISOString();
      const startedAt = finishTarget.ironing_started_at || completedAt;
      const durationMinutes = Math.max(
        1,
        Math.round((new Date(completedAt).getTime() - new Date(startedAt).getTime()) / 60000)
      );

      const volume = extractOrderIroningVolume(finishTarget.order_items);
      const orderCode = getOrderDisplayCode(finishTarget);
      const confirmedPcs = parsedFinishPcs;

      const orderStoreId = finishTarget.store_id || storeId;

      // 1. Update order to next production stage + permanent snapshot columns
      const { error: orderErr } = await supabase
        .from('orders')
        .update({
          execution_status: 'ready_for_pickup',
          ironing_staff_id: staffId,
          ironing_staff_name: staffName,
          ironing_started_at: startedAt,
          ironing_completed_at: completedAt,
          ironing_snapshot_paket_4kg: volume.paket4KgCount,
          ironing_snapshot_paket_7kg: volume.paket7KgCount,
          ironing_snapshot_kiloan_lain_kg: volume.kiloanLainKg,
          ironing_snapshot_kg: volume.estimatedTotalKg,
          ironing_snapshot_pcs: volume.satuanPcsCount,
          ironing_snapshot_non_clothing_pcs: volume.nonClothingPcsCount,
          ironing_pcs: confirmedPcs,
          total_qty_pcs: confirmedPcs,
          rack_location: finalRack,
          rack_stored_at: completedAt,
          mismatch_stage: null,
          mismatch_note: null,
        } as any)
        .eq('id', finishTarget.id)
        .eq('store_id', orderStoreId);

      if (orderErr) throw orderErr;

      // 2. Permanently record immutable productivity snapshot strictly under the order's original store_id
      // Non-clothing items (Sepatu, Tas, Sandal) are logged in their own `non_clothing_pcs_count` column
      // without inflating clothing satuan_pcs_count or estimatedTotalKg!
      const hasAnySetrikaWork =
        volume.paket4KgCount > 0 ||
        volume.paket7KgCount > 0 ||
        volume.satuanPcsCount > 0 ||
        volume.nonClothingPcsCount > 0 ||
        volume.kiloanLainKg > 0;

      if (hasAnySetrikaWork && !finishTarget.skip_iron) {
        const { error: logErr } = await (supabase as any).from('ironing_productivity_logs').insert({
          order_id: finishTarget.id,
          order_code: orderCode,
          store_id: orderStoreId,
          customer_name: finishTarget.customer_name,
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

        if (logErr) {
          console.warn('Ironing log insert warning:', logErr);
        }
      }

      toast.success(
        volume.nonClothingPcsCount > 0 && volume.estimatedTotalKg === 0 && volume.satuanPcsCount === 0
          ? `${orderCode} selesai perawatan (${volume.nonClothingPcsCount} pcs non-pakaian) → ${finalRack}!`
          : `${orderCode} selesai setrika (4 kg: ${formatCountNumber(volume.paket4KgCount)} • 7 kg: ${formatCountNumber(volume.paket7KgCount)} • Satuan: ${volume.satuanPcsCount} pcs • Est: ${formatKgNumber(volume.estimatedTotalKg)} kg) → ${finalRack}!`
      );
      setFinishTarget(null);
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyelesaikan setrika');
    } finally {
      setSubmittingFinish(false);
    }
  };

  const handleLogout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  const finishVolume = useMemo(
    () => (finishTarget ? extractOrderIroningVolume(finishTarget.order_items) : null),
    [finishTarget]
  );

  return (
    <div className="mx-auto max-w-xl space-y-4 pb-8">
      {/* Compact Mobile-First Header */}
      <Card className="border-purple-200 shadow-sm rounded-2xl bg-white">
        <CardContent className="p-3.5 sm:p-4 space-y-3">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-11 w-11 rounded-xl bg-purple-600 text-white flex items-center justify-center font-black text-base shrink-0">
                {branchCode}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h1 className="text-base sm:text-lg font-black text-slate-900 truncate">
                    {staffName}
                  </h1>
                  <Badge className="bg-purple-100 text-purple-900 border border-purple-300 text-[11px] font-bold">
                    {appRole === 'setrika' || appRole === 'operator'
                      ? 'Setrika'
                      : 'Rangkap Setrika'}
                  </Badge>
                </div>
                <p className="text-xs text-slate-600 truncate">
                  {currentStore?.store_name}
                  {clockInAt ? ` • Masuk ${formatTimeID(clockInAt)}` : ''}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {!embedded && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => navigate('/kasbon')}
                  className="h-11 px-3 font-bold border-indigo-300 text-indigo-900 bg-indigo-50/70 hover:bg-indigo-100 rounded-xl text-xs"
                >
                  <Wallet className="h-4 w-4 sm:mr-1.5" />
                  <span className="hidden sm:inline">Kasbon</span>
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="icon"
                title="Segarkan"
                onClick={refreshAll}
                disabled={isRefreshing}
                className="h-11 w-11 rounded-xl"
              >
                <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
              </Button>
              {!embedded && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleLogout}
                  className="h-11 px-3 font-bold border-rose-200 text-rose-700 hover:bg-rose-50 rounded-xl"
                >
                  <LogOut className="h-4 w-4 sm:mr-1.5" />
                  <span className="hidden sm:inline">Keluar</span>
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pt-2 border-t">
            <span>{formatTodayDateID()}</span>
            <div className="flex items-center gap-2">
              <Badge className="bg-blue-600 text-white font-mono text-[11px] font-bold">
                Cabang Aktif: {currentStore?.store_name?.replace('Laundry Pro 88 - ', '') || branchCode} ({branchCode})
              </Badge>
              {myActiveCount > 0 && (
                <span className="font-bold text-purple-700">
                  Aktif Anda: {myActiveCount}
                </span>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Pending incoming warehouse shipments for this branch (auto-hides when 0) */}
      <BranchIncomingShipmentsCard compact />

      {/* ONLY 2 MAIN TABS (Mobile-First Big Touch Buttons) */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => setActiveTab('queue')}
          className={`min-h-[54px] rounded-2xl border-2 px-3 py-2.5 text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 transition-all active:scale-[0.98] ${
            activeTab === 'queue'
              ? 'bg-purple-600 text-white border-purple-700 shadow-sm'
              : 'bg-white text-purple-950 border-purple-200 hover:bg-purple-50'
          }`}
        >
          <Shirt className="h-5 w-5 shrink-0" />
          <span>Antrean Setrika</span>
          <Badge
            className={
              activeTab === 'queue'
                ? 'bg-white text-purple-700 font-black'
                : 'bg-purple-100 text-purple-800 font-black'
            }
          >
            {queueOrders.length}
          </Badge>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('achievements')}
          className={`min-h-[54px] rounded-2xl border-2 px-3 py-2.5 text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 transition-all active:scale-[0.98] ${
            activeTab === 'achievements'
              ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
              : 'bg-white text-emerald-950 border-emerald-200 hover:bg-emerald-50'
          }`}
        >
          <Award className="h-5 w-5 shrink-0" />
          <span>Capaian Saya</span>
          <Badge
            className={
              activeTab === 'achievements'
                ? 'bg-white text-emerald-700 font-black'
                : 'bg-emerald-100 text-emerald-800 font-black'
            }
          >
            {myLogs.length}
          </Badge>
        </button>
      </div>

      {/* TAB 1: ANTREAN PRODUKSI PER KERANJANG/UNIT (NO prices, NO payment status, NO phone/WA, NO Rp!) */}
      {activeTab === 'queue' && (
        <ProductionQueueBoard
          orders={orders}
          legacyLogs={myLogs}
          canAssistAndReassign={
            appRole === 'owner' || appRole === 'manager' || appRole === 'kepala_cabang'
          }
          showPersonalCard
          onChanged={refreshAll}
        />
      )}

      {/* Legacy fallback kept unreachable */}
      {false && activeTab === 'queue' && (
        <div className="space-y-3">
          {queueOrders.length === 0 ? (
            <Card className="rounded-2xl border-dashed">
              <CardContent className="py-12 text-center space-y-2">
                <CheckCircle2 className="h-10 w-10 text-emerald-500 mx-auto" />
                <p className="text-base font-bold text-slate-800">Antrean Setrika Kosong</p>
                <p className="text-xs text-slate-500">
                  Belum ada keranjang bersih yang siap disetrika di cabang {branchCode}.
                </p>
              </CardContent>
            </Card>
          ) : (
            queueOrders.map((order) => {
              const code = getOrderDisplayCode(order);
              const vol = extractOrderIroningVolume(order.order_items);
              const meta = STATUS_META[order.execution_status] || {
                label: order.execution_status,
                colorClass: 'bg-slate-100 text-slate-800',
              };
              const isOverdue =
                order.estimated_completion &&
                new Date(order.estimated_completion).getTime() < Date.now();
              const isIroning = order.execution_status === 'ironing';
              const isMine = isIroning && order.ironing_staff_id === staffId;
              const isLockedByOther =
                isIroning && !!order.ironing_staff_id && order.ironing_staff_id !== staffId;
              const pcsCount = order.dryer_pcs ?? order.washer_pcs ?? null;
              const showOtherKg = vol.kiloanLainKg > 0;

              return (
                <Card
                  key={order.id}
                  className={`rounded-2xl border-2 transition-all ${
                    isMine
                      ? 'border-purple-500 bg-purple-50/30 shadow-sm'
                      : isLockedByOther
                        ? 'border-amber-300 bg-amber-50/30 opacity-90'
                        : 'border-slate-200 bg-white'
                  }`}
                >
                  <CardContent className="p-4 space-y-3">
                    {/* Top Row: Kode Order + Nama Pelanggan + Status (NO PHONE, NO PRICE) */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xl font-black text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-lg">
                            {code}
                          </span>
                          <Badge variant="outline" className={`font-bold text-xs ${meta.colorClass}`}>
                            {meta.label}
                          </Badge>
                          {isOrderDirectSetrika(order) && (
                            <Badge className="bg-purple-100 text-purple-900 border border-purple-300 text-[11px] font-bold">
                              {isOrderNonIroningSetrika(order)
                                ? 'Perawatan Non-Pakaian'
                                : 'Langsung Setrika'}
                            </Badge>
                          )}
                          {getOrderItemTypeBadges(order).map((b) => (
                            <Badge
                              key={b.label}
                              variant="outline"
                              className="text-[10px] font-bold bg-slate-50 text-slate-800 border-slate-300"
                            >
                              {b.label}
                            </Badge>
                          ))}
                        </div>
                        <p className="text-base font-extrabold text-slate-900">
                          {order.customer_name}
                        </p>
                      </div>

                      {pcsCount != null && (
                        <Badge className="bg-sky-600 text-white font-bold text-xs px-2.5 py-1 shrink-0">
                          {pcsCount} pcs baju
                        </Badge>
                      )}
                    </div>

                    {/* Separate Columns: 4 kg | 7 kg | Satuan (pcs) [+ Kiloan Lain if > 0] */}
                    <div
                      className={`grid gap-2 ${showOtherKg ? 'grid-cols-4' : 'grid-cols-3'}`}
                    >
                      <div className="rounded-xl border border-sky-200 bg-sky-50/80 px-2 py-2 text-center">
                        <p className="text-[11px] font-bold text-sky-800">4 kg</p>
                        <p className="text-lg font-black text-sky-950">
                          {formatCountNumber(vol.paket4KgCount)}
                        </p>
                      </div>
                      <div className="rounded-xl border border-blue-200 bg-blue-50/80 px-2 py-2 text-center">
                        <p className="text-[11px] font-bold text-blue-800">7 kg</p>
                        <p className="text-lg font-black text-blue-950">
                          {formatCountNumber(vol.paket7KgCount)}
                        </p>
                      </div>
                      <div className="rounded-xl border border-purple-200 bg-purple-50/80 px-2 py-2 text-center">
                        <p className="text-[11px] font-bold text-purple-800">Satuan (pcs)</p>
                        <p className="text-lg font-black text-purple-950">{vol.satuanPcsCount}</p>
                      </div>
                      {showOtherKg && (
                        <div className="rounded-xl border border-slate-200 bg-slate-100 px-2 py-2 text-center">
                          <p className="text-[11px] font-bold text-slate-700">Lain (kg)</p>
                          <p className="text-lg font-black text-slate-900">
                            {formatKgNumber(vol.kiloanLainKg)}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Compact Est. Total & Perfume row */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-slate-700">
                        Est. Total: <b className="text-slate-950">{formatKgNumber(vol.estimatedTotalKg)} kg</b>
                      </span>
                      {order.perfume && (
                        <Badge variant="secondary" className="text-xs font-semibold">
                          Parfum: {order.perfume}
                        </Badge>
                      )}
                    </div>

                    {/* Rincian Layanan (tanpa harga) + Estimasi + Catatan Kondisi Awal */}
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5 text-xs sm:text-sm text-slate-700">
                      <p>
                        <b className="text-slate-900">Rincian:</b>{' '}
                        {vol.itemsSummaryText || 'Layanan laundry'}
                      </p>
                      <p
                        className={`flex items-center gap-1.5 ${
                          isOverdue ? 'text-red-700 font-bold' : 'text-slate-600'
                        }`}
                      >
                        <Clock className="h-4 w-4 shrink-0" />
                        <span>
                          Est. Selesai: <b>{formatDateTimeID(order.estimated_completion)}</b>
                          {isOverdue && ' (OVERDUE!)'}
                        </span>
                      </p>
                      {order.initial_condition_notes && (
                        <p className="flex items-start gap-1.5 text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-semibold">
                          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                          <span>Catatan Awal: {order.initial_condition_notes}</span>
                        </p>
                      )}
                    </div>

                    {/* 2-Step Action Area (1 Order = 1 Penyetrika Lock) */}
                    <div className="pt-1">
                      {order.execution_status === 'dryer_done' && (
                        <Button
                          type="button"
                          disabled={busyOrderId === order.id}
                          onClick={() => void handleStartIroning(order)}
                          className="w-full h-14 text-base font-extrabold bg-purple-600 hover:bg-purple-700 text-white rounded-xl shadow-sm"
                        >
                          <Sparkles className="h-5 w-5 mr-2" />
                          {busyOrderId === order.id ? 'Mengunci Order...' : 'Mulai Setrika'}
                        </Button>
                      )}

                      {isMine && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-xs font-bold text-purple-900 bg-purple-100/80 border border-purple-200 rounded-xl px-3 py-2">
                            <span className="flex items-center gap-1.5">
                              <UserCheck className="h-4 w-4 text-purple-700" />
                              Sedang Anda kerjakan
                            </span>
                            {order.ironing_started_at && (
                              <span>Mulai {formatTimeID(order.ironing_started_at)}</span>
                            )}
                          </div>
                          <Button
                            type="button"
                            onClick={() => openFinishDialog(order)}
                            className="w-full h-14 text-base font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-sm"
                          >
                            <CheckCircle2 className="h-5 w-5 mr-2" />
                            Selesai Setrika
                          </Button>
                        </div>
                      )}

                      {isIroning && !order.ironing_staff_id && (
                        <Button
                          type="button"
                          disabled={busyOrderId === order.id}
                          onClick={() => void handleStartIroning(order)}
                          className="w-full h-14 text-base font-extrabold bg-purple-600 hover:bg-purple-700 text-white rounded-xl"
                        >
                          <Sparkles className="h-5 w-5 mr-2" />
                          Klaim & Lanjutkan Setrika
                        </Button>
                      )}

                      {isLockedByOther && (
                        <div className="rounded-xl border-2 border-amber-300 bg-amber-100/70 px-3.5 py-3 flex items-start gap-2.5 text-xs sm:text-sm text-amber-950">
                          <Lock className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                          <div>
                            <p className="font-extrabold">
                              Dikunci oleh {order.ironing_staff_name || 'Penyetrika Lain'}
                            </p>
                            <p className="text-xs text-amber-900/90 mt-0.5">
                              {order.ironing_started_at
                                ? `Mulai ${formatTimeID(order.ironing_started_at)} • `
                                : ''}
                              Hanya Manager/Owner yang dapat mengalihkan order ini.
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: CAPAIAN SAYA (Paket 4 kg, Paket 7 kg, Satuan pcs, Jumlah Order — NO price/phone!) */}
      {activeTab === 'achievements' && (
        <div className="space-y-4">
          {/* Period Filter */}
          <Card className="rounded-2xl border-slate-200 bg-white">
            <CardContent className="p-3.5 space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'today', label: 'Hari Ini' },
                    { id: 'month', label: 'Bulan Ini' },
                    { id: 'custom', label: 'Custom' },
                  ] as Array<{ id: AchievementFilter; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAchievementFilter(opt.id)}
                    className={`h-11 rounded-xl border-2 text-xs sm:text-sm font-extrabold transition-all ${
                      achievementFilter === opt.id
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {achievementFilter === 'custom' && (
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <div className="space-y-1">
                    <Label htmlFor="my-start-date" className="text-xs font-bold text-slate-600">
                      Dari Tanggal
                    </Label>
                    <Input
                      id="my-start-date"
                      type="date"
                      value={customStartDate}
                      onChange={(e) => setCustomStartDate(e.target.value)}
                      className="h-11 text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="my-end-date" className="text-xs font-bold text-slate-600">
                      Sampai Tanggal
                    </Label>
                    <Input
                      id="my-end-date"
                      type="date"
                      value={customEndDate}
                      onChange={(e) => setCustomEndDate(e.target.value)}
                      className="h-11 text-sm"
                    />
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 4 Summary Cards: Paket 4 kg | Paket 7 kg | Satuan (pcs) | Jumlah Order */}
          <div className="grid grid-cols-2 gap-2.5">
            <Card className="rounded-2xl border-sky-200 bg-sky-50/80">
              <CardContent className="p-3.5 text-center space-y-0.5">
                <p className="text-[11px] font-bold uppercase text-sky-800">Paket 4 kg</p>
                <p className="text-2xl font-black text-sky-950">
                  {formatCountNumber(mySummary.paket4KgCount)}
                </p>
                <p className="text-xs font-semibold text-sky-700">paket</p>
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-blue-200 bg-blue-50/80">
              <CardContent className="p-3.5 text-center space-y-0.5">
                <p className="text-[11px] font-bold uppercase text-blue-800">Paket 7 kg</p>
                <p className="text-2xl font-black text-blue-950">
                  {formatCountNumber(mySummary.paket7KgCount)}
                </p>
                <p className="text-xs font-semibold text-blue-700">paket</p>
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-purple-200 bg-purple-50/80">
              <CardContent className="p-3.5 text-center space-y-0.5">
                <p className="text-[11px] font-bold uppercase text-purple-800">Satuan (pcs)</p>
                <p className="text-2xl font-black text-purple-950">{mySummary.satuanPcsCount}</p>
                <p className="text-xs font-semibold text-purple-700">pcs</p>
              </CardContent>
            </Card>

            <Card className="rounded-2xl border-emerald-200 bg-emerald-50/80">
              <CardContent className="p-3.5 text-center space-y-0.5">
                <p className="text-[11px] font-bold uppercase text-emerald-800">Jumlah Order</p>
                <p className="text-2xl font-black text-emerald-950">{mySummary.orderCount}</p>
                <p className="text-xs font-semibold text-emerald-700">order selesai</p>
              </CardContent>
            </Card>
          </div>

          {/* Compact Est. Total Kg bar (+ Kiloan Lain only if > 0) */}
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
            <span className="font-bold text-slate-700">
              Estimasi Total Kiloan:{' '}
              <b className="text-blue-900">{formatKgNumber(mySummary.estimatedTotalKg)} kg</b>
            </span>
            {mySummary.kiloanLainKg > 0 && (
              <Badge variant="outline" className="font-bold text-slate-700">
                Kiloan Lain: {formatKgNumber(mySummary.kiloanLainKg)} kg
              </Badge>
            )}
          </div>

          {/* Completed Orders List with Separate Columns: 4 kg | 7 kg | Satuan (pcs) */}
          {filteredMyLogs.length === 0 ? (
            <Card className="rounded-2xl border-dashed">
              <CardContent className="py-10 text-center space-y-1.5">
                <Calendar className="h-9 w-9 text-slate-400 mx-auto" />
                <p className="text-sm font-bold text-slate-700">
                  Belum ada order selesai setrika pada periode ini
                </p>
                <p className="text-xs text-slate-500">
                  Selesaikan order di tab Antrean Setrika untuk menambah capaian Anda.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {filteredMyLogs.map((log) => {
                const b = resolveIroningLogBreakdown(log);
                const hasOther = b.kiloanLainKg > 0;
                return (
                  <Card key={log.id} className="rounded-2xl border-slate-200 bg-white">
                    <CardContent className="p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-base font-black text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md">
                              {log.order_code}
                            </span>
                            <span className="text-sm font-extrabold text-slate-900">
                              {log.customer_name}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-1">
                            Selesai: {formatDateTimeID(log.completed_at)} • Durasi:{' '}
                            <b>{formatDurationMinutes(log.duration_minutes)}</b>
                          </p>
                        </div>
                        <Badge variant="outline" className="text-xs font-extrabold text-slate-800 shrink-0">
                          Est. {formatKgNumber(b.estimatedTotalKg)} kg
                        </Badge>
                      </div>

                      {/* Separate Columns: 4 kg | 7 kg | Satuan (pcs) [+ Lain if > 0] */}
                      <div className={`grid gap-1.5 ${hasOther ? 'grid-cols-4' : 'grid-cols-3'}`}>
                        <div className="rounded-lg bg-sky-50 border border-sky-200 px-2 py-1.5 text-center">
                          <span className="text-[10px] font-bold text-sky-800 block">4 kg</span>
                          <span className="text-sm font-black text-sky-950">
                            {formatCountNumber(b.paket4KgCount)}
                          </span>
                        </div>
                        <div className="rounded-lg bg-blue-50 border border-blue-200 px-2 py-1.5 text-center">
                          <span className="text-[10px] font-bold text-blue-800 block">7 kg</span>
                          <span className="text-sm font-black text-blue-950">
                            {formatCountNumber(b.paket7KgCount)}
                          </span>
                        </div>
                        <div className="rounded-lg bg-purple-50 border border-purple-200 px-2 py-1.5 text-center">
                          <span className="text-[10px] font-bold text-purple-800 block">
                            Satuan (pcs)
                          </span>
                          <span className="text-sm font-black text-purple-950">
                            {b.satuanPcsCount}
                          </span>
                        </div>
                        {hasOther && (
                          <div className="rounded-lg bg-slate-100 border border-slate-200 px-2 py-1.5 text-center">
                            <span className="text-[10px] font-bold text-slate-700 block">
                              Lain (kg)
                            </span>
                            <span className="text-sm font-black text-slate-900">
                              {formatKgNumber(b.kiloanLainKg)}
                            </span>
                          </div>
                        )}
                      </div>

                      {log.items_summary && (
                        <p className="text-xs text-slate-600 bg-slate-50 border rounded-lg px-2.5 py-1.5">
                          {log.items_summary}
                        </p>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Step 2 Confirmation Dialog: Separate 4kg/7kg/Satuan Snapshot (NO manual input, NO phone/price!) */}
      <Dialog open={!!finishTarget} onOpenChange={(o) => !o && setFinishTarget(null)}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-emerald-800">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              Konfirmasi Selesai Setrika
            </DialogTitle>
            <DialogDescription>
              Order <b>{finishTarget ? getOrderDisplayCode(finishTarget) : ''}</b> •{' '}
              <b>{finishTarget?.customer_name}</b>
            </DialogDescription>
          </DialogHeader>

          {finishTarget && finishVolume && (
            <div className="space-y-4 py-1">
              {/* Auto-calculated permanent breakdown */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-emerald-900">
                    Volume Tercatat Otomatis (Permanen)
                  </p>
                  <Badge className="bg-emerald-700 text-white font-bold text-xs">
                    Est. {formatKgNumber(finishVolume.estimatedTotalKg)} kg
                  </Badge>
                </div>

                <div
                  className={`grid gap-2 ${
                    finishVolume.kiloanLainKg > 0 ? 'grid-cols-4' : 'grid-cols-3'
                  }`}
                >
                  <div className="rounded-lg bg-white border border-sky-200 p-2 text-center">
                    <span className="text-[11px] font-bold text-sky-800 block">Paket 4 kg</span>
                    <span className="text-xl font-black text-sky-950">
                      {formatCountNumber(finishVolume.paket4KgCount)}
                    </span>
                  </div>
                  <div className="rounded-lg bg-white border border-blue-200 p-2 text-center">
                    <span className="text-[11px] font-bold text-blue-800 block">Paket 7 kg</span>
                    <span className="text-xl font-black text-blue-950">
                      {formatCountNumber(finishVolume.paket7KgCount)}
                    </span>
                  </div>
                  <div className="rounded-lg bg-white border border-purple-200 p-2 text-center">
                    <span className="text-[11px] font-bold text-purple-800 block">Satuan</span>
                    <span className="text-xl font-black text-purple-950">
                      {finishVolume.satuanPcsCount}
                    </span>
                  </div>
                  {finishVolume.kiloanLainKg > 0 && (
                    <div className="rounded-lg bg-white border border-slate-200 p-2 text-center">
                      <span className="text-[11px] font-bold text-slate-700 block">Lain (kg)</span>
                      <span className="text-xl font-black text-slate-900">
                        {formatKgNumber(finishVolume.kiloanLainKg)}
                      </span>
                    </div>
                  )}
                </div>

                {finishVolume.itemsSummaryText && (
                  <p className="text-xs text-slate-700">{finishVolume.itemsSummaryText}</p>
                )}
              </div>

              {/* Required Piece Count Confirmation (pre-filled from /pos or Washer/Dryer if available, editable) */}
              <div className="space-y-1.5">
                <Label htmlFor="setrika-finish-pcs" className="text-sm font-extrabold text-slate-800">
                  Jumlah Total Potong Pakaian / Item (pcs) *
                </Label>
                <Input
                  id="setrika-finish-pcs"
                  type="number"
                  min={1}
                  required
                  value={finishPcsInput}
                  onChange={(e) => setFinishPcsInput(e.target.value)}
                  placeholder="Wajib diisi (contoh: 12)"
                  className="h-11 text-base font-bold"
                />
                {!isFinishPcsValid && (
                  <p className="text-xs font-semibold text-rose-600">
                    Wajib diisi: masukkan jumlah potong pakaian/item (minimal 1 pcs) sebelum menyelesaikan proses setrika.
                  </p>
                )}
              </div>

              {/* Quick tap Rack Location */}
              <div className="space-y-2">
                <Label className="text-sm font-extrabold text-slate-800 flex items-center gap-1.5">
                  <MapPin className="h-4 w-4 text-emerald-600" />
                  Pilih Lokasi Rak Penyimpanan *
                </Label>
                <div className="grid grid-cols-3 gap-2">
                  {RACK_LOCATION_OPTIONS.map((rack) => (
                    <button
                      key={rack}
                      type="button"
                      onClick={() => {
                        setSelectedRack(rack);
                        setCustomRack('');
                      }}
                      className={`min-h-[44px] rounded-xl border-2 px-2 py-2 text-xs font-extrabold transition-all ${
                        selectedRack === rack && !customRack
                          ? 'bg-emerald-600 text-white border-emerald-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {rack}
                    </button>
                  ))}
                </div>
                <Input
                  value={customRack}
                  onChange={(e) => setCustomRack(e.target.value)}
                  placeholder="Atau ketik kode rak lain (opsional)"
                  className="h-11 text-sm"
                />
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setFinishTarget(null)}
              disabled={submittingFinish}
              className="h-12 font-bold rounded-xl"
            >
              Batal
            </Button>
            <Button
              type="button"
              disabled={submittingFinish || !isFinishPcsValid}
              onClick={() => void handleConfirmFinish()}
              className="h-12 font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl"
            >
              {submittingFinish ? 'Menyimpan...' : 'Simpan & Selesai Setrika'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
