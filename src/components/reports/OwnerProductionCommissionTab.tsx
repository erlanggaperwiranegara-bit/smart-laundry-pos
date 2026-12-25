import React, { useMemo, useState } from 'react';
import {
  Calculator,
  Calendar,
  Edit2,
  Eye,
  FileSpreadsheet,
  RefreshCw,
  Settings2,
  Sliders,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useStore } from '@/contexts/StoreContext';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  formatDateTimeID,
  formatRp,
  getBranchCodeByStore,
  getBranchNameById,
  type IroningProductivityLog88,
} from '@/types/laundryPro88';
import type {
  OwnerProductionUnitRow,
  OwnerStaffCommissionSummaryRow,
} from '@/types/productionUnits';
import {
  buildOwnerStaffCommissionSummary,
  computeUnitCommissionAmount,
  exportOwnerProductionCommissionToExcel,
  formatUnitSlotBadge,
  getEffectiveUnitCommission,
} from '@/utils/productionUnitsHelpers';

function getWibTodayStr(): string {
  const shifted = new Date(Date.now() + 7 * 3600 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const OwnerProductionCommissionTab: React.FC = () => {
  const { userStores } = useStore();
  const queryClient = useQueryClient();

  const todayWib = useMemo(() => getWibTodayStr(), []);
  const [startDate, setStartDate] = useState<string>(() => `${todayWib.slice(0, 7)}-01`);
  const [endDate, setEndDate] = useState<string>(() => todayWib);
  const [selectedBranch, setSelectedBranch] = useState<string>('ALL');
  const [selectedStaffId, setSelectedStaffId] = useState<string>('ALL');

  // Quick Default Tariff Panel state
  const [showQuickTariff, setShowQuickTariff] = useState(false);
  const [rate7KgInput, setRate7KgInput] = useState('10500');
  const [rate4KgInput, setRate4KgInput] = useState('6000');
  const [rateSpreiPctInput, setRateSpreiPctInput] = useState('10');
  const [rateSatuanPctInput, setRateSatuanPctInput] = useState('20');
  const [savingTariff, setSavingTariff] = useState(false);

  // Drill-down & Adjust Unit modal state
  const [drillStaff, setDrillStaff] = useState<OwnerStaffCommissionSummaryRow | null>(null);
  const [adjustUnit, setAdjustUnit] = useState<OwnerProductionUnitRow | null>(null);
  const [adjType, setAdjType] = useState<'FIXED' | 'PERCENTAGE'>('FIXED');
  const [adjValue, setAdjValue] = useState('');
  const [adjNote, setAdjNote] = useState('');
  const [savingAdjust, setSavingAdjust] = useState(false);

  // Recalculate Period confirmation modal
  const [recalcModalOpen, setRecalcModalOpen] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [exporting, setExporting] = useState(false);

  const startIso = `${startDate}T00:00:00+07:00`;
  const endIso = `${endDate}T23:59:59+07:00`;

  const storeNameMap = useMemo(() => {
    const m: Record<string, string> = {};
    userStores.forEach((s) => {
      m[s.store_id] = s.store_name;
    });
    return m;
  }, [userStores]);

  // 1. OWNER-ONLY direct query on `production_work_units` (protected by Owner-only RLS!)
  const {
    data: rawUnits = [],
    isLoading: loadingUnits,
    refetch: refetchUnits,
  } = useQuery({
    queryKey: ['owner-production-units', startIso, endIso, selectedBranch],
    queryFn: async (): Promise<OwnerProductionUnitRow[]> => {
      let q = (supabase as any)
        .from('production_work_units')
        .select(
          '*, orders:order_id(order_code, customer_name, execution_status)'
        )
        .eq('status', 'COMPLETED')
        .gte('completed_at', startIso)
        .lte('completed_at', endIso)
        .order('completed_at', { ascending: false });
      if (selectedBranch !== 'ALL') {
        q = q.eq('store_id', selectedBranch);
      }
      const { data, error } = await q;
      if (error) throw error;
      return ((data || []) as any[]).map((r) => ({
        ...r,
        normal_unit_price_snapshot: Number(r.normal_unit_price_snapshot || 0),
        commission_value_snapshot: Number(r.commission_value_snapshot || 0),
        commission_amount_snapshot: Number(r.commission_amount_snapshot || 0),
        adjusted_commission_value:
          r.adjusted_commission_value !== null ? Number(r.adjusted_commission_value) : null,
        adjusted_commission_amount:
          r.adjusted_commission_amount !== null ? Number(r.adjusted_commission_amount) : null,
        order_code: r.orders?.order_code || r.order_id?.slice(0, 8),
        customer_name: r.orders?.customer_name || '-',
        order_execution_status: r.orders?.execution_status || 'ready_for_pickup',
      })) as OwnerProductionUnitRow[];
    },
  });

  // 2. Hybrid query: historical pre-slot `ironing_productivity_logs` in the same completed_at window
  const { data: legacyLogs = [], refetch: refetchLegacy } = useQuery({
    queryKey: ['owner-production-legacy-logs', startIso, endIso, selectedBranch],
    queryFn: async (): Promise<IroningProductivityLog88[]> => {
      let q = (supabase as any)
        .from('ironing_productivity_logs')
        .select('*')
        .eq('is_voided', false)
        .gte('completed_at', startIso)
        .lte('completed_at', endIso)
        .order('completed_at', { ascending: false });
      if (selectedBranch !== 'ALL') {
        q = q.eq('store_id', selectedBranch);
      }
      const { data, error } = await q;
      if (error) return [];
      return (data || []) as IroningProductivityLog88[];
    },
  });

  // 3. Load all active services across branches for Quick Default Tariff panel
  const { data: allServices = [] } = useQuery({
    queryKey: ['owner-all-services-commission'],
    enabled: showQuickTariff,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('services')
        .select('id, name, skip_iron, skip_production, is_addon, is_active, commission_type, commission_value')
        .eq('is_active', true);
      if (error) return [];
      return (data || []) as any[];
    },
  });

  const validUnits = useMemo(
    () =>
      rawUnits.filter((u) => {
        if (u.order_execution_status === 'cancelled') return false;
        if (selectedStaffId !== 'ALL' && u.assigned_staff_id !== selectedStaffId) return false;
        return true;
      }),
    [rawUnits, selectedStaffId]
  );

  const filteredLegacyLogs = useMemo(
    () =>
      legacyLogs.filter((l) =>
        selectedStaffId === 'ALL' ? true : l.staff_id === selectedStaffId
      ),
    [legacyLogs, selectedStaffId]
  );

  const summaryRows = useMemo(
    () =>
      buildOwnerStaffCommissionSummary({
        units: validUnits,
        legacyLogs: filteredLegacyLogs,
        defaultRate7Kg: Number(rate7KgInput) || 10500,
        defaultRate4Kg: Number(rate4KgInput) || 6000,
        storeNameMap,
      }),
    [validUnits, filteredLegacyLogs, rate7KgInput, rate4KgInput, storeNameMap]
  );

  const staffOptions = useMemo(() => {
    const map = new Map<string, string>();
    rawUnits.forEach((u) => {
      if (u.assigned_staff_id) map.set(u.assigned_staff_id, u.assigned_staff_name || 'Staf');
    });
    legacyLogs.forEach((l) => {
      if (l.staff_id) map.set(l.staff_id, l.staff_name || 'Staf');
    });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [rawUnits, legacyLogs]);

  const grandTotals = useMemo(() => {
    return summaryRows.reduce(
      (acc, r) => ({
        p7Qty: acc.p7Qty + r.paket7KgCount,
        p7Rp: acc.p7Rp + r.paket7KgCommission,
        p4Qty: acc.p4Qty + r.paket4KgCount,
        p4Rp: acc.p4Rp + r.paket4KgCommission,
        satQty: acc.satQty + r.satuanUnitCount,
        satRp: acc.satRp + r.satuanCommission,
        totalRp: acc.totalRp + r.totalCommission,
      }),
      { p7Qty: 0, p7Rp: 0, p4Qty: 0, p4Rp: 0, satQty: 0, satRp: 0, totalRp: 0 }
    );
  }, [summaryRows]);

  const refreshAll = () => {
    void refetchUnits();
    void refetchLegacy();
    queryClient.invalidateQueries({ queryKey: ['services'] });
  };

  // Quick Tariff Bulk Update (Owner only)
  const handleApplyQuickTariffs = async () => {
    const r7 = Math.max(0, Number(rate7KgInput) || 0);
    const r4 = Math.max(0, Number(rate4KgInput) || 0);
    const rSprei = Math.max(0, Math.min(100, Number(rateSpreiPctInput) || 0));
    const rSatuan = Math.max(0, Math.min(100, Number(rateSatuanPctInput) || 0));

    const prodServices = allServices.filter(
      (s) => !s.is_addon && !s.skip_production && !s.skip_iron
    );
    const ids7 = prodServices
      .filter((s) => /(^|[^0-9])7\s*KG/i.test(s.name || ''))
      .map((s) => s.id);
    const ids4 = prodServices
      .filter((s) => /(^|[^0-9])4\s*KG/i.test(s.name || ''))
      .map((s) => s.id);
    const idsSprei = prodServices
      .filter(
        (s) =>
          !ids7.includes(s.id) &&
          !ids4.includes(s.id) &&
          /(SPREI|BEDCOVER|BED COVER|SELIMUT)/i.test(s.name || '')
      )
      .map((s) => s.id);
    const idsSatuan = prodServices
      .filter(
        (s) => !ids7.includes(s.id) && !ids4.includes(s.id) && !idsSprei.includes(s.id)
      )
      .map((s) => s.id);

    setSavingTariff(true);
    try {
      if (ids7.length > 0) {
        const { error } = await (supabase as any).rpc('owner_update_service_commission', {
          p_service_ids: ids7,
          p_commission_type: 'FIXED',
          p_commission_value: r7,
          p_generate_production_unit: true,
        });
        if (error) throw error;
      }
      if (ids4.length > 0) {
        const { error } = await (supabase as any).rpc('owner_update_service_commission', {
          p_service_ids: ids4,
          p_commission_type: 'FIXED',
          p_commission_value: r4,
          p_generate_production_unit: true,
        });
        if (error) throw error;
      }
      if (idsSprei.length > 0) {
        const { error } = await (supabase as any).rpc('owner_update_service_commission', {
          p_service_ids: idsSprei,
          p_commission_type: 'PERCENTAGE',
          p_commission_value: rSprei,
          p_generate_production_unit: true,
        });
        if (error) throw error;
      }
      if (idsSatuan.length > 0) {
        const { error } = await (supabase as any).rpc('owner_update_service_commission', {
          p_service_ids: idsSatuan,
          p_commission_type: 'PERCENTAGE',
          p_commission_value: rSatuan,
          p_generate_production_unit: true,
        });
        if (error) throw error;
      }

      toast.success(
        `Tarif default berhasil diperbarui (7kg: ${formatRp(r7)}, 4kg: ${formatRp(r4)}, Sprei: ${rSprei}%, Satuan: ${rSatuan}%). Berlaku untuk unit baru & yang belum dikunci.`
      );
      refreshAll();
    } catch (err: any) {
      toast.error(err?.message || 'Gagal memperbarui tarif default.');
    } finally {
      setSavingTariff(false);
    }
  };

  // Open Adjust modal for a single completed unit
  const openAdjustModal = (unit: OwnerProductionUnitRow) => {
    setAdjustUnit(unit);
    const curType =
      unit.adjusted_commission_type ||
      (unit.commission_type_snapshot === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED');
    setAdjType(curType);
    const curVal =
      unit.adjusted_commission_value ??
      (curType === 'PERCENTAGE'
        ? unit.commission_value_snapshot
        : getEffectiveUnitCommission(unit));
    setAdjValue(String(curVal));
    setAdjNote(unit.adjustment_note || '');
  };

  const adjPreviewAmount = adjustUnit
    ? computeUnitCommissionAmount(
        adjType,
        Number(adjValue || 0),
        adjustUnit.normal_unit_price_snapshot
      )
    : 0;

  const handleSaveAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustUnit) return;
    if (adjNote.trim().length < 3) {
      toast.error('Catatan alasan penyesuaian wajib diisi minimal 3 karakter.');
      return;
    }
    setSavingAdjust(true);
    try {
      const { error } = await (supabase as any).rpc('owner_adjust_unit_commission', {
        p_unit_id: adjustUnit.id,
        p_adjusted_type: adjType,
        p_adjusted_value: Number(adjValue || 0),
        p_adjustment_note: adjNote.trim(),
      });
      if (error) throw error;
      toast.success(`Penyesuaian jasa unit berhasil disimpan (${formatRp(adjPreviewAmount)}).`);
      setAdjustUnit(null);
      setDrillStaff(null);
      refreshAll();
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menyimpan penyesuaian jasa.');
    } finally {
      setSavingAdjust(false);
    }
  };

  const handleRecalculatePeriod = async () => {
    setRecalculating(true);
    try {
      const { data, error } = await (supabase as any).rpc(
        'owner_recalculate_period_commissions',
        {
          p_start_at: startIso,
          p_end_at: endIso,
          p_store_id: selectedBranch === 'ALL' ? null : selectedBranch,
        }
      );
      if (error) throw error;
      toast.success(
        `Berhasil menghitung ulang ${data?.recalculated_units ?? 0} unit non-adjusted sesuai tarif master terbaru!`
      );
      setRecalcModalOpen(false);
      refreshAll();
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menghitung ulang periode.');
    } finally {
      setRecalculating(false);
    }
  };

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      const branchLabel =
        selectedBranch === 'ALL' ? 'Semua Cabang' : getBranchNameById(selectedBranch);
      await exportOwnerProductionCommissionToExcel({
        periodLabel: `${startDate}_sd_${endDate}`,
        branchLabel,
        summaryRows,
        detailUnits: validUnits,
        storeNameMap,
      });
      toast.success('Excel 2 Sheet Rekap Jasa Produksi (.xlsx) berhasil diunduh!');
    } catch {
      toast.error('Gagal mengekspor Excel.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header + Actions */}
      <Card className="border-purple-200 bg-white rounded-2xl">
        <CardHeader className="pb-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-lg font-black text-slate-900 flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-purple-600" />
              Rekap Produksi &amp; Jasa Karyawan (Khusus Owner)
            </CardTitle>
            <CardDescription>
              Dihitung berdasarkan tanggal selesai (<code>completed_at</code>) &amp; harga katalog normal sebelum diskon nota. Menggabungkan data unit baru dan histori bulan berjalan.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setShowQuickTariff((v) => !v)}
              className="h-9 font-bold border-purple-300 text-purple-900 hover:bg-purple-50"
            >
              <Settings2 className="h-4 w-4 mr-1.5" />
              Panel Cepat Tarif Default
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setRecalcModalOpen(true)}
              className="h-9 font-bold border-amber-300 text-amber-900 hover:bg-amber-50"
            >
              <Calculator className="h-4 w-4 mr-1.5" />
              Recalculate Periode
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={exporting || summaryRows.length === 0}
              onClick={() => void handleExportExcel()}
              className="h-9 font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              <FileSpreadsheet className="h-4 w-4 mr-1.5" />
              {exporting ? 'Mengekspor...' : 'Export Excel 2 Sheet (.xlsx)'}
            </Button>
          </div>
        </CardHeader>

        {/* Quick Tariff Panel */}
        {showQuickTariff && (
          <CardContent className="pt-0 pb-4">
            <div className="rounded-xl border-2 border-purple-200 bg-purple-50/50 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-extrabold text-purple-950 flex items-center gap-1.5">
                    <Sliders className="h-4 w-4 text-purple-700" />
                    Ubah Cepat Tarif Default Master Layanan (Semua Cabang)
                  </p>
                  <p className="text-xs text-purple-800">
                    Hanya berlaku untuk unit baru &amp; unit terbuka (PENDING/IN_PROGRESS). Histori yang sudah selesai tetap aman kecuali Anda klik Recalculate Periode.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs font-bold">Setrika 7 kg (Rp / keranjang)</Label>
                  <Input
                    type="number"
                    min={0}
                    value={rate7KgInput}
                    onChange={(e) => setRate7KgInput(e.target.value)}
                    className="h-10 bg-white font-bold"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-bold">Setrika 4 kg (Rp / keranjang)</Label>
                  <Input
                    type="number"
                    min={0}
                    value={rate4KgInput}
                    onChange={(e) => setRate4KgInput(e.target.value)}
                    className="h-10 bg-white font-bold"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-bold">Sprei / Bedcover (%)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={rateSpreiPctInput}
                    onChange={(e) => setRateSpreiPctInput(e.target.value)}
                    className="h-10 bg-white font-bold"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-bold">Satuan / Sepatu / Tas (%)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={rateSatuanPctInput}
                    onChange={(e) => setRateSatuanPctInput(e.target.value)}
                    className="h-10 bg-white font-bold"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  disabled={savingTariff}
                  onClick={() => void handleApplyQuickTariffs()}
                  className="h-9 bg-purple-700 hover:bg-purple-800 text-white font-extrabold text-xs"
                >
                  {savingTariff ? 'Menyimpan Tarif...' : 'Terapkan Tarif Default ke Master Layanan'}
                </Button>
              </div>
            </div>
          </CardContent>
        )}

        {/* Filter Bar */}
        <CardContent className="pt-0 pb-4">
          <div className="flex flex-wrap items-center gap-2.5 rounded-xl bg-slate-50 border border-slate-200 p-3">
            <div className="flex items-center gap-1.5">
              <Calendar className="h-4 w-4 text-slate-500" />
              <Input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-9 w-36 bg-white text-xs font-bold"
              />
              <span className="text-xs font-bold text-slate-400">s/d</span>
              <Input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="h-9 w-36 bg-white text-xs font-bold"
              />
            </div>

            <Select value={selectedBranch} onValueChange={setSelectedBranch}>
              <SelectTrigger className="h-9 w-44 bg-white text-xs font-bold">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Semua Cabang</SelectItem>
                {userStores.map((s) => (
                  <SelectItem key={s.store_id} value={s.store_id}>
                    {s.store_name.replace(/^Laundry Pro 88\s*[-–]\s*/i, '')} (
                    {getBranchCodeByStore(s.store_id, s.store_name)})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={selectedStaffId} onValueChange={setSelectedStaffId}>
              <SelectTrigger className="h-9 w-44 bg-white text-xs font-bold">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Semua Karyawan</SelectItem>
                {staffOptions.map(([id, name]) => (
                  <SelectItem key={id} value={id}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={refreshAll}
              className="h-9 text-xs font-bold ml-auto bg-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loadingUnits ? 'animate-spin' : ''}`} />
              Segarkan
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-bold uppercase text-slate-500">Setrika 7 kg</p>
            <p className="text-xl font-black text-slate-900 mt-1">{grandTotals.p7Qty} keranjang</p>
            <p className="text-xs font-bold text-blue-700 mt-0.5">{formatRp(grandTotals.p7Rp)}</p>
          </CardContent>
        </Card>
        <Card className="border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-bold uppercase text-slate-500">Setrika 4 kg</p>
            <p className="text-xl font-black text-slate-900 mt-1">{grandTotals.p4Qty} keranjang</p>
            <p className="text-xs font-bold text-indigo-700 mt-0.5">{formatRp(grandTotals.p4Rp)}</p>
          </CardContent>
        </Card>
        <Card className="border-slate-200">
          <CardContent className="p-4">
            <p className="text-xs font-bold uppercase text-slate-500">Satuan / Sprei / Sepatu</p>
            <p className="text-xl font-black text-slate-900 mt-1">{grandTotals.satQty} unit</p>
            <p className="text-xs font-bold text-purple-700 mt-0.5">{formatRp(grandTotals.satRp)}</p>
          </CardContent>
        </Card>
        <Card className="border-2 border-emerald-400 bg-emerald-50/50">
          <CardContent className="p-4">
            <p className="text-xs font-extrabold uppercase text-emerald-800">Total Jasa Produksi</p>
            <p className="text-2xl font-black text-emerald-950 mt-1">
              {formatRp(grandTotals.totalRp)}
            </p>
            <p className="text-[11px] text-emerald-800 mt-0.5">
              {summaryRows.length} karyawan aktif pada periode ini
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Per-Staff Payroll Summary Table */}
      <Card className="border-slate-200 rounded-2xl overflow-hidden">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-slate-50">
                  <TableHead className="font-bold">Karyawan</TableHead>
                  <TableHead className="font-bold">Cabang</TableHead>
                  <TableHead className="text-right font-bold">Setrika 7 kg</TableHead>
                  <TableHead className="text-right font-bold">Setrika 4 kg</TableHead>
                  <TableHead className="text-right font-bold">Satuan</TableHead>
                  <TableHead className="text-right font-bold">Total Jasa Produksi</TableHead>
                  <TableHead className="text-right font-bold">Rincian</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summaryRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center py-10 text-slate-500">
                      Belum ada unit produksi selesai pada rentang tanggal &amp; cabang ini.
                    </TableCell>
                  </TableRow>
                ) : (
                  summaryRows.map((row) => (
                    <TableRow key={row.key}>
                      <TableCell className="font-extrabold text-slate-900">
                        {row.staffName}
                        {row.legacyLogsCount > 0 && (
                          <p className="text-[10px] font-normal text-slate-500">
                            Termasuk {row.legacyLogsCount} nota histori pra-slot
                          </p>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono text-xs font-bold">
                          {row.branchCode}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right text-xs">
                        <p className="font-black text-slate-900">{row.paket7KgCount} krj</p>
                        <p className="text-blue-700 font-semibold">
                          {formatRp(row.paket7KgCommission)}
                        </p>
                      </TableCell>
                      <TableCell className="text-right text-xs">
                        <p className="font-black text-slate-900">{row.paket4KgCount} krj</p>
                        <p className="text-indigo-700 font-semibold">
                          {formatRp(row.paket4KgCommission)}
                        </p>
                      </TableCell>
                      <TableCell className="text-right text-xs">
                        <p className="font-black text-slate-900">{row.satuanUnitCount} unit</p>
                        <p className="text-purple-700 font-semibold">
                          {formatRp(row.satuanCommission)}
                        </p>
                      </TableCell>
                      <TableCell className="text-right font-black text-base text-emerald-800">
                        {formatRp(row.totalCommission)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setDrillStaff(row)}
                          className="h-8 text-xs font-bold"
                        >
                          <Eye className="h-3.5 w-3.5 mr-1" />
                          Rincian ({row.units.length})
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Modal: Drill-Down Unit per Karyawan + Adjust Jasa */}
      <Dialog open={Boolean(drillStaff)} onOpenChange={(o) => !o && setDrillStaff(null)}>
        <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-black text-lg">
              Rincian Unit &amp; Penyesuaian Jasa — {drillStaff?.staffName} ({drillStaff?.branchCode})
            </DialogTitle>
            <DialogDescription>
              Total Jasa Periode: <b>{formatRp(drillStaff?.totalCommission || 0)}</b> • Klik{' '}
              <b>Adjust Jasa</b> untuk mengubah nominal atau persentase unit tertentu secara khusus.
            </DialogDescription>
          </DialogHeader>

          {drillStaff && drillStaff.units.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              Seluruh data karyawan ini pada periode terpilih berasal dari histori pra-slot ({drillStaff.legacyLogsCount} nota).
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50">
                    <TableHead>Nota &amp; Selesai</TableHead>
                    <TableHead>Layanan &amp; Slot</TableHead>
                    <TableHead className="text-right">Harga Normal</TableHead>
                    <TableHead className="text-right">Tarif / %</TableHead>
                    <TableHead className="text-right">Nominal Jasa</TableHead>
                    <TableHead className="text-right">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(drillStaff?.units || []).map((u) => {
                    const effComm = getEffectiveUnitCommission(u);
                    const isAdjusted = u.adjusted_commission_amount !== null;
                    const rateLabel = isAdjusted
                      ? u.adjusted_commission_type === 'PERCENTAGE'
                        ? `${u.adjusted_commission_value}% (Adj)`
                        : `Tetap ${formatRp(u.adjusted_commission_value || 0)} (Adj)`
                      : u.commission_type_snapshot === 'FIXED'
                        ? `Tetap ${formatRp(u.commission_value_snapshot)}`
                        : u.commission_type_snapshot === 'PERCENTAGE'
                          ? `${u.commission_value_snapshot}%`
                          : 'Tanpa Jasa';

                    return (
                      <TableRow key={u.id}>
                        <TableCell className="text-xs">
                          <p className="font-mono font-black text-blue-800">{u.order_code}</p>
                          <p className="text-[11px] text-slate-500">
                            {formatDateTimeID(u.completed_at)}
                          </p>
                          {u.is_assisted_close && (
                            <Badge className="mt-1 bg-teal-100 text-teal-900 border border-teal-300 text-[10px] font-bold">
                              <UserCheck className="h-3 w-3 mr-1" />
                              Dibantu tutup oleh {u.completed_by_name}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-xs">
                          <p className="font-bold text-slate-900">{u.service_name_snapshot}</p>
                          <p className="text-[11px] text-slate-500">
                            {formatUnitSlotBadge(u)}
                            {u.rack_location ? ` • ${u.rack_location}` : ''}
                          </p>
                        </TableCell>
                        <TableCell className="text-right text-xs font-semibold">
                          {formatRp(u.normal_unit_price_snapshot)}
                        </TableCell>
                        <TableCell className="text-right text-xs font-semibold">
                          {rateLabel}
                        </TableCell>
                        <TableCell className="text-right">
                          <p className="font-black text-sm text-emerald-800">
                            {formatRp(effComm)}
                          </p>
                          {isAdjusted && (
                            <div className="space-y-0.5 mt-0.5">
                              <Badge className="bg-amber-100 text-amber-950 border border-amber-300 text-[10px] font-bold">
                                Disesuaikan Owner
                              </Badge>
                              {u.adjustment_note && (
                                <p className="text-[10px] text-amber-900 italic">
                                  &ldquo;{u.adjustment_note}&rdquo;
                                </p>
                              )}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openAdjustModal(u)}
                            className="h-8 text-xs font-bold border-amber-300 text-amber-900 hover:bg-amber-50"
                          >
                            <Edit2 className="h-3.5 w-3.5 mr-1" />
                            Adjust Jasa
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal: Adjust Jasa Per Unit */}
      <Dialog open={Boolean(adjustUnit)} onOpenChange={(o) => !savingAdjust && !o && setAdjustUnit(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="font-extrabold text-amber-950">
              Adjust Jasa Unit (Khusus Owner)
            </DialogTitle>
            <DialogDescription>
              {adjustUnit?.order_code} • {adjustUnit?.service_name_snapshot} (Harga katalog normal:{' '}
              <b>{formatRp(adjustUnit?.normal_unit_price_snapshot || 0)}</b>)
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveAdjust} className="space-y-3 py-1">
            <div className="space-y-1">
              <Label className="text-xs font-bold">Tipe Penyesuaian</Label>
              <Select
                value={adjType}
                onValueChange={(v) => setAdjType(v as 'FIXED' | 'PERCENTAGE')}
              >
                <SelectTrigger className="h-10 font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="FIXED">Nominal Tetap (Rp)</SelectItem>
                  <SelectItem value="PERCENTAGE">Persentase (% dari harga normal)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-bold">
                {adjType === 'PERCENTAGE' ? 'Persentase Baru (%)' : 'Nominal Jasa Baru (Rp)'} *
              </Label>
              <Input
                type="number"
                min={0}
                max={adjType === 'PERCENTAGE' ? 100 : undefined}
                value={adjValue}
                onChange={(e) => setAdjValue(e.target.value)}
                className="h-10 font-black"
                required
              />
            </div>

            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 flex items-center justify-between">
              <span className="text-xs font-bold text-emerald-900">Jasa Akhir Unit Ini:</span>
              <span className="text-lg font-black text-emerald-950">
                {formatRp(adjPreviewAmount)}
              </span>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-bold">Catatan Penyesuaian Owner (Wajib) *</Label>
              <Textarea
                rows={2}
                value={adjNote}
                onChange={(e) => setAdjNote(e.target.value)}
                placeholder="Contoh: Sepatu sangat kotor & ekstra treatment"
                required
              />
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={savingAdjust}
                onClick={() => setAdjustUnit(null)}
              >
                Batal
              </Button>
              <Button
                type="submit"
                disabled={savingAdjust}
                className="bg-amber-600 hover:bg-amber-700 text-white font-extrabold"
              >
                {savingAdjust ? 'Menyimpan...' : 'Simpan Penyesuaian'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal: Konfirmasi Recalculate Periode */}
      <Dialog open={recalcModalOpen} onOpenChange={(o) => !recalculating && setRecalcModalOpen(o)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="font-extrabold">
              Hitung Ulang Tarif Periode Berjalan?
            </DialogTitle>
            <DialogDescription>
              Aksi ini akan menerapkan tarif master layanan terbaru pada seluruh unit selesai di periode{' '}
              <b>
                {startDate} s/d {endDate}
              </b>{' '}
              ({selectedBranch === 'ALL' ? 'Semua Cabang' : getBranchNameById(selectedBranch)}).
              Unit yang sudah pernah Anda <b>Adjust manual</b> tetap dipertahankan.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={recalculating}
              onClick={() => setRecalcModalOpen(false)}
            >
              Batal
            </Button>
            <Button
              type="button"
              disabled={recalculating}
              onClick={() => void handleRecalculatePeriod()}
              className="bg-amber-600 hover:bg-amber-700 text-white font-extrabold"
            >
              {recalculating ? 'Menghitung Ulang...' : 'Ya, Hitung Ulang Sekarang'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
