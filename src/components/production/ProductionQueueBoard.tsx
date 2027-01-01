import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  Layers,
  MapPin,
  Play,
  RefreshCw,
  RotateCcw,
  Shirt,
  Sparkles,
  Truck,
  UserCheck,
  UserCog,
  Zap,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  RACK_LOCATION_OPTIONS,
  formatDateTimeID,
  formatTimeID,
  getOrderDisplayCode,
  type IroningProductivityLog88,
  type LaundryOrder88,
} from '@/types/laundryPro88';
import type {
  BranchProductionUnit,
  ProductionCategoryFilter,
} from '@/types/productionUnits';
import {
  computePersonalProductionSummary,
  countOtherOrderActiveUnits,
  formatUnitSlotBadge,
  resolveOrderParentRack,
  resolveUnitDisplayCategory,
} from '@/utils/productionUnitsHelpers';
import { isOrderDelivery } from '@/utils/orderRouting';

interface ProductionQueueBoardProps {
  orders: LaundryOrder88[];
  legacyLogs?: IroningProductivityLog88[];
  canAssistAndReassign: boolean;
  showPersonalCard?: boolean;
  onChanged: () => void;
}

const RELEASE_TO_PENDING_VALUE = '__PENDING__';

export const ProductionQueueBoard: React.FC<ProductionQueueBoardProps> = ({
  orders,
  legacyLogs = [],
  canAssistAndReassign,
  showPersonalCard = true,
  onChanged,
}) => {
  const { user, appRole, canIron } = useAuth();
  const { currentStore } = useStore();
  const queryClient = useQueryClient();

  const storeId = currentStore?.store_id || user?.store_id || '';
  const staffId = user?.id || '';
  const canClaimUnits =
    appRole === 'setrika' ||
    appRole === 'operator' ||
    appRole === 'owner' ||
    appRole === 'manager' ||
    appRole === 'kepala_cabang' ||
    Boolean(canIron);

  const [categoryFilter, setCategoryFilter] = useState<ProductionCategoryFilter>('ALL');
  const [personalPeriod, setPersonalPeriod] = useState<'today' | 'month'>('today');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Finish / Assisted-Finish modal state
  const [finishModal, setFinishModal] = useState<{
    unit: BranchProductionUnit;
    order: LaundryOrder88;
    assisted: boolean;
    parentRack: string | null;
  } | null>(null);
  const [finishPcs, setFinishPcs] = useState<string>('');
  const [finishRack, setFinishRack] = useState<string>(RACK_LOCATION_OPTIONS[0]);
  const [finishCustomRack, setFinishCustomRack] = useState<string>('');
  const [submittingFinish, setSubmittingFinish] = useState(false);

  // Reassign modal state
  const [reassignModal, setReassignModal] = useState<{
    unit: BranchProductionUnit;
    order: LaundryOrder88;
  } | null>(null);
  const [reassignTargetStaffId, setReassignTargetStaffId] = useState<string>(
    RELEASE_TO_PENDING_VALUE
  );
  const [submittingReassign, setSubmittingReassign] = useState(false);

  const monthStartIso = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}-01T00:00:00+07:00`;
  }, []);

  // STRICTLY NON-FINANCIAL RPC reader — never returns prices or commissions!
  const {
    data: branchUnits = [],
    refetch: refetchUnits,
    isRefetching,
  } = useQuery({
    queryKey: ['production-work-units', 'branch', storeId],
    enabled: Boolean(storeId),
    refetchInterval: 15000,
    queryFn: async (): Promise<BranchProductionUnit[]> => {
      const { data, error } = await (supabase as any).rpc('get_branch_production_work_units', {
        p_store_id: storeId,
        p_include_completed_since: monthStartIso,
      });
      if (error) return [];
      return (data || []) as BranchProductionUnit[];
    },
  });

  // Eligible branch staff for Reassign dropdown (only fetched when canAssistAndReassign)
  const { data: branchIronStaff = [] } = useQuery({
    queryKey: ['production-branch-staff', storeId],
    enabled: Boolean(storeId && canAssistAndReassign),
    queryFn: async (): Promise<Array<{ id: string; full_name: string; app_role: string }>> => {
      const { data, error } = await (supabase as any)
        .from('users')
        .select('id, full_name, email, app_role, can_iron, store_id, is_active')
        .eq('is_active', true)
        .eq('store_id', storeId)
        .order('full_name', { ascending: true });
      if (error) return [];
      return ((data || []) as any[])
        .filter((u) => {
          const r = String(u.app_role || '').toLowerCase();
          return r === 'setrika' || r === 'operator' || Boolean(u.can_iron);
        })
        .map((u) => ({
          id: u.id,
          full_name: u.full_name || u.email || 'Staf',
          app_role: u.app_role || 'setrika',
        }));
    },
  });

  // Auto-refetch production units whenever active dryer_done/ironing order IDs change
  const activeProductionOrderIdsKey = useMemo(
    () =>
      orders
        .filter((o) => o.execution_status === 'dryer_done' || o.execution_status === 'ironing')
        .map((o) => `${o.id}:${o.execution_status}`)
        .sort()
        .join('|'),
    [orders]
  );

  useEffect(() => {
    if (storeId && activeProductionOrderIdsKey) {
      void refetchUnits();
    }
  }, [storeId, activeProductionOrderIdsKey, refetchUnits]);

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['production-work-units'] });
    queryClient.invalidateQueries({ queryKey: ['ironing-logs'] });
    queryClient.invalidateQueries({ queryKey: ['owner-production-units'] });
    queryClient.invalidateQueries({ queryKey: ['orders'] });
    void refetchUnits();
    onChanged();
  };

  // Personal non-financial achievement card ("Capaian Kerja Saya" — ZERO Rp!)
  const personalSummary = useMemo(
    () =>
      computePersonalProductionSummary({
        units: branchUnits,
        legacyLogs,
        staffId,
        period: personalPeriod,
      }),
    [branchUnits, legacyLogs, staffId, personalPeriod]
  );

  // Group units by order_id
  const unitsByOrderId = useMemo(() => {
    const map = new Map<string, BranchProductionUnit[]>();
    for (const u of branchUnits) {
      const arr = map.get(u.order_id) || [];
      arr.push(u);
      map.set(u.order_id, arr);
    }
    return map;
  }, [branchUnits]);

  // Active production orders (dryer_done or ironing) with their work units
  const allActiveOrderCards = useMemo(() => {
    return orders
      .filter((o) => {
        if (o.execution_status !== 'dryer_done' && o.execution_status !== 'ironing') return false;
        if (o.skip_iron || o.is_instant_order) return false;
        const units = unitsByOrderId.get(o.id) || [];
        return units.length > 0;
      })
      .map((order) => {
        const units = unitsByOrderId.get(order.id) || [];
        const completedCount = units.filter((u) => u.status === 'COMPLETED').length;
        const pendingCount = units.filter((u) => u.status === 'PENDING').length;
        const myActiveCount = units.filter(
          (u) => u.status === 'IN_PROGRESS' && u.assigned_staff_id === staffId
        ).length;
        const parentRack = resolveOrderParentRack(units, order.rack_location);
        const isExpress = (order.order_items || []).some((it) =>
          /(express|ekspres|kilat)/i.test(it.service_name || '')
        );
        const isDelivery = isOrderDelivery(order);
        const categories = new Set(units.map((u) => resolveUnitDisplayCategory(u)));
        return {
          order,
          units,
          completedCount,
          pendingCount,
          myActiveCount,
          parentRack,
          isExpress,
          isDelivery,
          categories,
        };
      });
  }, [orders, unitsByOrderId, staffId]);

  const deliveryOrderCount = useMemo(
    () => allActiveOrderCards.filter((c) => c.isDelivery).length,
    [allActiveOrderCards]
  );

  const orderCards = useMemo(() => {
    return allActiveOrderCards
      .filter((card) => {
        if (categoryFilter === 'ALL') return true;
        if (categoryFilter === 'MINE') return card.myActiveCount > 0;
        if (categoryFilter === 'DELIVERY') return card.isDelivery;
        return card.categories.has(categoryFilter);
      })
      .sort((a, b) => {
        // Mine first, then Express, then earliest deadline
        if (a.myActiveCount > 0 && b.myActiveCount === 0) return -1;
        if (b.myActiveCount > 0 && a.myActiveCount === 0) return 1;
        if (a.isExpress && !b.isExpress) return -1;
        if (b.isExpress && !a.isExpress) return 1;
        const aEst = a.order.estimated_completion
          ? new Date(a.order.estimated_completion).getTime()
          : Infinity;
        const bEst = b.order.estimated_completion
          ? new Date(b.order.estimated_completion).getTime()
          : Infinity;
        return aEst - bEst;
      });
  }, [allActiveOrderCards, categoryFilter]);

  const myActiveUnitsCount = useMemo(
    () =>
      branchUnits.filter((u) => u.status === 'IN_PROGRESS' && u.assigned_staff_id === staffId)
        .length,
    [branchUnits, staffId]
  );

  const handleClaimUnit = async (unit: BranchProductionUnit) => {
    const otherActive = countOtherOrderActiveUnits(branchUnits, staffId, unit.order_id);
    if (otherActive >= 2) {
      toast.error(
        `Anda masih memegang ${otherActive} unit aktif di nota lain. Selesaikan dulu sebelum mengambil nota baru.`
      );
      return;
    }
    setBusyId(unit.id);
    try {
      const { error } = await (supabase as any).rpc('claim_production_unit', {
        p_unit_id: unit.id,
      });
      if (error) throw error;
      toast.success(`Unit "${unit.service_name_snapshot}" (${formatUnitSlotBadge(unit)}) mulai dikerjakan!`);
      invalidateAll();
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengklaim unit produksi.');
    } finally {
      setBusyId(null);
    }
  };

  const handleClaimAllOrder = async (order: LaundryOrder88) => {
    const otherActive = countOtherOrderActiveUnits(branchUnits, staffId, order.id);
    if (otherActive >= 2) {
      toast.error(
        `Anda masih memegang ${otherActive} unit aktif di nota lain. Selesaikan dulu sebelum mengambil semua unit di nota baru.`
      );
      return;
    }
    setBusyId(order.id);
    try {
      const { data, error } = await (supabase as any).rpc('claim_all_order_units', {
        p_order_id: order.id,
      });
      if (error) throw error;
      toast.success(
        `${data?.claimed_count || ''} unit pada nota ${getOrderDisplayCode(order)} berhasil Anda ambil sekaligus!`
      );
      invalidateAll();
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengambil semua unit nota.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReleaseUnit = async (unit: BranchProductionUnit) => {
    setBusyId(unit.id);
    try {
      const { error } = await (supabase as any).rpc('release_production_unit', {
        p_unit_id: unit.id,
      });
      if (error) throw error;
      toast.success(`Klaim "${unit.service_name_snapshot}" dibatalkan dan dikembalikan ke antrean.`);
      invalidateAll();
    } catch (err: any) {
      toast.error(err?.message || 'Gagal membatalkan klaim.');
    } finally {
      setBusyId(null);
    }
  };

  const openFinishModal = (
    unit: BranchProductionUnit,
    order: LaundryOrder88,
    assisted: boolean,
    parentRack: string | null
  ) => {
    const cat = resolveUnitDisplayCategory(unit);
    const defaultPcs =
      unit.pcs_count && unit.pcs_count > 0
        ? String(unit.pcs_count)
        : cat === 'Satuan' || cat === 'Sepatu & Tas'
          ? '1'
          : '';
    setFinishModal({ unit, order, assisted, parentRack });
    setFinishPcs(defaultPcs);
    if (parentRack && RACK_LOCATION_OPTIONS.includes(parentRack)) {
      setFinishRack(parentRack);
      setFinishCustomRack('');
    } else if (parentRack) {
      setFinishRack(RACK_LOCATION_OPTIONS[0]);
      setFinishCustomRack(parentRack);
    } else {
      setFinishRack(RACK_LOCATION_OPTIONS[0]);
      setFinishCustomRack('');
    }
  };

  const handleConfirmFinishUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!finishModal) return;
    const pcsNum = parseInt(finishPcs.trim(), 10);
    if (!Number.isInteger(pcsNum) || pcsNum < 1) {
      toast.error('Jumlah potong (pcs) wajib diisi minimal 1 untuk kontrol QC internal.');
      return;
    }
    const finalRack = finishCustomRack.trim() || finishRack;
    if (!finalRack) {
      toast.error('Lokasi rak wajib dipilih.');
      return;
    }

    setSubmittingFinish(true);
    try {
      const rpcName = finishModal.assisted
        ? 'assisted_complete_production_unit'
        : 'complete_production_unit';
      const { data, error } = await (supabase as any).rpc(rpcName, {
        p_unit_id: finishModal.unit.id,
        p_pcs_count: pcsNum,
        p_rack_location: finalRack,
      });
      if (error) throw error;

      const sync = data?.sync;
      if (sync?.all_completed) {
        if (sync?.has_pcs_mismatch) {
          toast.warning(
            `Semua unit nota ${getOrderDisplayCode(finishModal.order)} selesai → Siap Diambil (${finalRack}). PERINGATAN INTERNAL: ${sync.mismatch_note}`,
            { duration: 7000 }
          );
        } else {
          toast.success(
            `Semua unit nota ${getOrderDisplayCode(finishModal.order)} selesai (${finalRack})! Nota berpindah ke Siap Diambil & tombol WA Selesai aktif.`
          );
        }
      } else {
        toast.success(
          finishModal.assisted
            ? `Unit dibantu tutup atas nama ${finishModal.unit.assigned_staff_name} (${finalRack}). Progres nota: ${sync?.completed_count}/${sync?.total_count}.`
            : `Unit selesai (${pcsNum} pcs • ${finalRack}). Progres nota: ${sync?.completed_count}/${sync?.total_count}.`
        );
      }

      setFinishModal(null);
      invalidateAll();
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menyelesaikan unit.');
    } finally {
      setSubmittingFinish(false);
    }
  };

  const handleConfirmReassign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reassignModal) return;
    setSubmittingReassign(true);
    try {
      const nextStaffId =
        reassignTargetStaffId === RELEASE_TO_PENDING_VALUE ? null : reassignTargetStaffId;
      const { error } = await (supabase as any).rpc('reassign_production_unit', {
        p_unit_id: reassignModal.unit.id,
        p_new_staff_id: nextStaffId,
      });
      if (error) throw error;
      toast.success(
        nextStaffId
          ? 'Kepemilikan unit berhasil dialihkan ke staf pengganti.'
          : 'Unit dikembalikan ke antrean PENDING.'
      );
      setReassignModal(null);
      invalidateAll();
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengalihkan pekerja.');
    } finally {
      setSubmittingReassign(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Personal Non-Financial Achievement Card ("Capaian Kerja Saya" — ZERO Rp / ZERO coworkers!) */}
      {showPersonalCard && (
        <Card className="border-emerald-200 bg-emerald-50/50 rounded-2xl shadow-sm">
          <CardContent className="p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Award className="h-5 w-5 text-emerald-600" />
                <div>
                  <h2 className="text-sm font-black text-emerald-950">Capaian Kerja Saya</h2>
                  <p className="text-[11px] text-emerald-800">
                    Jumlah keranjang &amp; unit selesai khusus akun Anda ({user?.full_name || 'Staf'})
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={personalPeriod === 'today' ? 'default' : 'outline'}
                  onClick={() => setPersonalPeriod('today')}
                  className="h-8 px-2.5 text-xs font-bold rounded-lg"
                >
                  Hari Ini
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={personalPeriod === 'month' ? 'default' : 'outline'}
                  onClick={() => setPersonalPeriod('month')}
                  className="h-8 px-2.5 text-xs font-bold rounded-lg"
                >
                  Bulan Ini
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-emerald-200 bg-white p-2.5 text-center">
                <p className="text-[11px] font-bold text-slate-500">Keranjang 7 kg</p>
                <p className="text-xl font-black text-emerald-900 mt-0.5">
                  {personalSummary.paket7KgCount}
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-white p-2.5 text-center">
                <p className="text-[11px] font-bold text-slate-500">Keranjang 4 kg</p>
                <p className="text-xl font-black text-blue-900 mt-0.5">
                  {personalSummary.paket4KgCount}
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-white p-2.5 text-center">
                <p className="text-[11px] font-bold text-slate-500">Unit Satuan</p>
                <p className="text-xl font-black text-purple-900 mt-0.5">
                  {personalSummary.satuanUnitCount}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Info Banner for Kasir without can_iron so they know how to claim or assign */}
      {!canClaimUnits && canAssistAndReassign && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs text-indigo-950 font-medium">
          Akun Kasir ini tidak mengaktifkan <b>Rangkap Setrika</b> (<code>can_iron = false</code>). Staf Setrika / Kasir Rangkap Setrika dapat langsung klik <b>Mulai Kerjakan</b> di akun mereka, atau Anda dapat membantu lewat tombol <b>Tugaskan Pekerja</b> / <b>Tandai Selesai a.n. Staf</b> di setiap slot keranjang di bawah ini.
        </div>
      )}

      {/* Filter Pills Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'ALL', label: 'Semua' },
              { id: 'Kiloan', label: 'Kiloan' },
              { id: 'Satuan', label: 'Satuan & Sprei' },
              { id: 'Sepatu & Tas', label: 'Sepatu & Tas' },
              { id: 'DELIVERY', label: `Delivery Pick-Up (${deliveryOrderCount})` },
              { id: 'MINE', label: `Sedang Saya Kerjakan (${myActiveUnitsCount})` },
            ] as Array<{ id: ProductionCategoryFilter; label: string }>
          ).map((f) => (
            <Button
              key={f.id}
              type="button"
              size="sm"
              variant={categoryFilter === f.id ? 'default' : 'outline'}
              onClick={() => setCategoryFilter(f.id)}
              className={`h-9 px-3 text-xs font-extrabold rounded-xl ${
                f.id === 'DELIVERY' && categoryFilter !== 'DELIVERY' && deliveryOrderCount > 0
                  ? 'border-orange-400 text-orange-800 bg-orange-50 hover:bg-orange-100'
                  : f.id === 'DELIVERY' && categoryFilter === 'DELIVERY'
                    ? 'bg-orange-600 hover:bg-orange-700 text-white'
                    : ''
              }`}
            >
              {f.id === 'DELIVERY' && <Truck className="h-3.5 w-3.5 mr-1" />}
              {f.label}
            </Button>
          ))}
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isRefetching}
          onClick={() => void refetchUnits()}
          className="h-9 px-3 text-xs font-bold rounded-xl"
        >
          <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${isRefetching ? 'animate-spin' : ''}`} />
          Segarkan Unit
        </Button>
      </div>

      {/* Parent Order Cards with Individual Claimable Slots */}
      {orderCards.length === 0 ? (
        <Card className="rounded-2xl border-dashed">
          <CardContent className="py-10 text-center space-y-1.5">
            <CheckCircle2 className="h-9 w-9 text-emerald-500 mx-auto" />
            <p className="text-sm font-extrabold text-slate-800">
              Tidak ada unit produksi pada filter ini
            </p>
            <p className="text-xs text-slate-500">
              Semua keranjang &amp; item yang cocok sudah selesai atau belum masuk antrean.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3.5">
          {orderCards.map(({ order, units, completedCount, pendingCount, parentRack, isExpress, isDelivery }) => {
            const code = getOrderDisplayCode(order);
            const isOverdue =
              order.estimated_completion &&
              new Date(order.estimated_completion).getTime() < Date.now();
            const otherActiveCount = countOtherOrderActiveUnits(branchUnits, staffId, order.id);

            return (
              <Card
                key={order.id}
                className={`rounded-2xl border-2 overflow-hidden bg-white shadow-sm ${
                  isExpress
                    ? 'border-amber-400'
                    : isOverdue
                      ? 'border-rose-300'
                      : isDelivery
                        ? 'border-orange-400'
                        : 'border-slate-200'
                }`}
              >
                <CardContent className="p-3.5 sm:p-4 space-y-3">
                  {/* Parent Order Header (NO prices, NO payment status, NO phone/WA!) */}
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-base sm:text-lg font-black text-blue-800 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-lg">
                          {code}
                        </span>
                        <span className="font-extrabold text-sm sm:text-base text-slate-900">
                          {order.customer_name}
                        </span>
                        {isDelivery && (
                          <Badge className="bg-orange-600 text-white border border-orange-700 font-black text-[11px] gap-1">
                            <Truck className="h-3 w-3" />
                            DELIVERY PICK-UP
                          </Badge>
                        )}
                        {isExpress && (
                          <Badge className="bg-amber-500 text-white font-black text-[11px] gap-0.5">
                            <Zap className="h-3 w-3" />
                            EXPRESS
                          </Badge>
                        )}
                        <Badge className="bg-purple-100 text-purple-900 border border-purple-300 font-extrabold text-[11px] gap-1">
                          <Layers className="h-3 w-3" />
                          {completedCount}/{units.length} Selesai
                        </Badge>
                        {parentRack && (
                          <Badge className="bg-emerald-700 text-white font-bold text-[11px] gap-1">
                            <MapPin className="h-3 w-3" />
                            {parentRack}
                          </Badge>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600">
                        <span className={isOverdue ? 'text-rose-700 font-bold' : ''}>
                          <Clock className="h-3.5 w-3.5 inline mr-1" />
                          Est: <b>{formatDateTimeID(order.estimated_completion)}</b>
                          {isOverdue ? ' (OVERDUE)' : ''}
                        </span>
                        {order.initial_condition_notes && (
                          <span className="text-amber-900 font-semibold">
                            Catatan: {order.initial_condition_notes}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Claim All Pending Units in this Order */}
                    {canClaimUnits && pendingCount >= 2 && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busyId === order.id}
                        onClick={() => void handleClaimAllOrder(order)}
                        className="h-9 px-3 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs rounded-xl shrink-0"
                      >
                        <Sparkles className="h-3.5 w-3.5 mr-1.5" />
                        Ambil Semua ({pendingCount} unit)
                      </Button>
                    )}
                  </div>

                  {/* Shared Parent Rack Reminder */}
                  {parentRack && completedCount > 0 && completedCount < units.length && (
                    <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-950 flex items-center gap-2">
                      <MapPin className="h-4 w-4 text-emerald-700 shrink-0" />
                      <span>
                        Unit sebelumnya sudah di <b>{parentRack}</b> — kumpulkan di rak yang sama!
                      </span>
                    </div>
                  )}

                  {/* Individual Slots */}
                  <div className="space-y-2">
                    {units.map((unit) => {
                      const slotLabel = formatUnitSlotBadge(unit);
                      const catLabel = resolveUnitDisplayCategory(unit);
                      const isMine =
                        unit.status === 'IN_PROGRESS' && unit.assigned_staff_id === staffId;
                      const isInProgress = unit.status === 'IN_PROGRESS';
                      const isCompleted = unit.status === 'COMPLETED';
                      const isPending = unit.status === 'PENDING';

                      return (
                        <div
                          key={unit.id}
                          className={`rounded-xl border p-2.5 sm:p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                            isCompleted
                              ? 'border-emerald-200 bg-emerald-50/40'
                              : isMine
                                ? 'border-purple-400 bg-purple-50/60'
                                : isInProgress
                                  ? 'border-amber-300 bg-amber-50/40'
                                  : 'border-slate-200 bg-slate-50/50'
                          }`}
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Shirt className="h-4 w-4 text-purple-600 shrink-0" />
                              <span className="font-extrabold text-xs sm:text-sm text-slate-900">
                                {unit.service_name_snapshot}
                              </span>
                              <Badge variant="outline" className="text-[10px] font-bold bg-white">
                                {slotLabel}
                              </Badge>
                              <Badge className="bg-slate-200 text-slate-800 text-[10px] font-bold">
                                {catLabel}
                              </Badge>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-600">
                              {isPending && (
                                <span className="text-slate-500 font-semibold">
                                  Belum diambil (PENDING)
                                </span>
                              )}
                              {isInProgress && (
                                <span className="text-purple-900 font-bold inline-flex items-center gap-1">
                                  <UserCheck className="h-3 w-3" />
                                  Dikerjakan: {unit.assigned_staff_name}
                                  {unit.started_at ? ` (${formatTimeID(unit.started_at)})` : ''}
                                </span>
                              )}
                              {isCompleted && (
                                <span className="text-emerald-800 font-bold inline-flex items-center gap-1">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Selesai oleh {unit.assigned_staff_name}
                                  {unit.pcs_count ? ` • ${unit.pcs_count} pcs` : ''}
                                  {unit.rack_location ? ` • ${unit.rack_location}` : ''}
                                  {unit.is_assisted_close && unit.completed_by_name
                                    ? ` (Dibantu tutup oleh ${unit.completed_by_name})`
                                    : ''}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Slot Action Buttons */}
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {isPending && canClaimUnits && (
                              <Button
                                type="button"
                                size="sm"
                                disabled={busyId === unit.id}
                                onClick={() => void handleClaimUnit(unit)}
                                title={
                                  otherActiveCount >= 2
                                    ? 'Selesaikan unit aktif di nota lain terlebih dahulu'
                                    : undefined
                                }
                                className="h-10 px-3 bg-purple-600 hover:bg-purple-700 text-white font-extrabold text-xs rounded-xl"
                              >
                                <Play className="h-3.5 w-3.5 mr-1" />
                                Mulai Kerjakan
                              </Button>
                            )}

                            {isPending && !canClaimUnits && canAssistAndReassign && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busyId === unit.id}
                                onClick={() => {
                                  setReassignModal({ unit, order });
                                  setReassignTargetStaffId(
                                    branchIronStaff[0]?.id || RELEASE_TO_PENDING_VALUE
                                  );
                                }}
                                className="h-10 px-3 text-xs font-extrabold border-indigo-300 text-indigo-900 bg-indigo-50 hover:bg-indigo-100 rounded-xl"
                              >
                                <UserCog className="h-3.5 w-3.5 mr-1" />
                                Tugaskan Pekerja
                              </Button>
                            )}

                            {isMine && (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={busyId === unit.id}
                                  onClick={() => openFinishModal(unit, order, false, parentRack)}
                                  className="h-10 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                                  Selesai
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={busyId === unit.id}
                                  onClick={() => void handleReleaseUnit(unit)}
                                  className="h-10 px-2.5 text-xs font-bold border-slate-300 text-slate-700 rounded-xl"
                                >
                                  <RotateCcw className="h-3.5 w-3.5 mr-1" />
                                  Batalkan Klaim
                                </Button>
                              </>
                            )}

                            {isInProgress && !isMine && canAssistAndReassign && (
                              <Button
                                type="button"
                                size="sm"
                                disabled={busyId === unit.id}
                                onClick={() => openFinishModal(unit, order, true, parentRack)}
                                className="h-10 px-3 bg-teal-600 hover:bg-teal-700 text-white font-extrabold text-xs rounded-xl"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                                Tandai Selesai a.n. {unit.assigned_staff_name}
                              </Button>
                            )}

                            {isInProgress && canAssistAndReassign && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busyId === unit.id}
                                onClick={() => {
                                  setReassignModal({ unit, order });
                                  setReassignTargetStaffId(RELEASE_TO_PENDING_VALUE);
                                }}
                                className="h-10 px-2.5 text-xs font-bold border-amber-300 text-amber-900 hover:bg-amber-50 rounded-xl"
                              >
                                <UserCog className="h-3.5 w-3.5 mr-1" />
                                Alihkan Pekerja
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Modal: Selesai Unit (Mandiri / Bantu Tutup) */}
      <Dialog
        open={Boolean(finishModal)}
        onOpenChange={(open) => !submittingFinish && !open && setFinishModal(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="font-extrabold text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              {finishModal?.assisted
                ? `Tandai Selesai a.n. ${finishModal.unit.assigned_staff_name}`
                : 'Selesaikan Unit Produksi'}
            </DialogTitle>
            <DialogDescription>
              Nota <b>{finishModal ? getOrderDisplayCode(finishModal.order) : ''}</b> •{' '}
              {finishModal?.unit.service_name_snapshot} (
              {finishModal ? formatUnitSlotBadge(finishModal.unit) : ''})
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmFinishUnit} className="space-y-3.5 py-1">
            {finishModal?.assisted && (
              <div className="rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-950 font-semibold">
                Mode <b>Bantu Tutup</b>: pengerjaan tetap tercatat atas nama{' '}
                <b>{finishModal.unit.assigned_staff_name}</b> dan tercatat dibantu tutup oleh akun Anda.
              </div>
            )}

            {finishModal?.parentRack && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-xs font-bold text-emerald-900 flex items-center gap-2">
                <MapPin className="h-4 w-4 text-emerald-700 shrink-0" />
                Unit sebelumnya sudah di <b>{finishModal.parentRack}</b> — lokasi rak otomatis disesuaikan.
              </div>
            )}

            {finishModal && isOrderDelivery(finishModal.order) && (
              <div className="rounded-xl border border-orange-300 bg-orange-50 p-2.5 text-xs font-bold text-orange-950 flex items-center gap-2">
                <Truck className="h-4 w-4 text-orange-600 shrink-0" />
                <span>
                  Paket <b>Delivery Pick-Up</b> — setelah disimpan ke rak, paket otomatis masuk ke
                  daftar <b>Siap di Rak</b> Kurir Delivery.
                </span>
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">
                Jumlah Potong Pakaian / Item (pcs) — Kontrol Internal QC *
              </Label>
              <Input
                type="number"
                min={1}
                step={1}
                value={finishPcs}
                onChange={(e) => setFinishPcs(e.target.value)}
                placeholder="Contoh: 14"
                className="h-11 font-black text-base"
                required
              />
              <p className="text-[11px] text-slate-500">
                Hanya untuk pengecekan internal saat slot terakhir selesai (tidak pernah tampil di WA pelanggan).
              </p>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Lokasi Rak Penyimpanan *</Label>
              <Select value={finishRack} onValueChange={setFinishRack}>
                <SelectTrigger className="h-11 font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RACK_LOCATION_OPTIONS.map((r) => (
                    <SelectItem key={r} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                value={finishCustomRack}
                onChange={(e) => setFinishCustomRack(e.target.value)}
                placeholder="Atau ketik rak custom (mis. Rak B2)..."
                className="h-10 text-xs"
              />
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={submittingFinish}
                onClick={() => setFinishModal(null)}
              >
                Batal
              </Button>
              <Button
                type="submit"
                disabled={submittingFinish}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold"
              >
                {submittingFinish ? 'Menyimpan...' : 'Konfirmasi Selesai'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal: Alihkan / Ambil Alih Pekerja */}
      <Dialog
        open={Boolean(reassignModal)}
        onOpenChange={(open) => !submittingReassign && !open && setReassignModal(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="font-extrabold text-amber-900 flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-600" />
              Alihkan / Ambil Alih Pekerja Unit
            </DialogTitle>
            <DialogDescription>
              {reassignModal?.unit.service_name_snapshot} (
              {reassignModal ? formatUnitSlotBadge(reassignModal.unit) : ''}) saat ini dipegang oleh{' '}
              <b>{reassignModal?.unit.assigned_staff_name}</b>.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmReassign} className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Pindahkan Kepemilikan Unit ke:</Label>
              <Select
                value={reassignTargetStaffId}
                onValueChange={setReassignTargetStaffId}
              >
                <SelectTrigger className="h-11 font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={RELEASE_TO_PENDING_VALUE}>
                    Kembalikan ke Antrean Terbuka (PENDING)
                  </SelectItem>
                  {branchIronStaff.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.full_name} ({s.app_role === 'kasir' ? 'Rangkap Setrika' : 'Setrika'})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={submittingReassign}
                onClick={() => setReassignModal(null)}
              >
                Batal
              </Button>
              <Button
                type="submit"
                disabled={submittingReassign}
                className="bg-amber-600 hover:bg-amber-700 text-white font-extrabold"
              >
                {submittingReassign ? 'Memproses...' : 'Simpan Pengalihan'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};
