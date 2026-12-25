import React, { useMemo, useState } from 'react';
import {
  Award,
  Building2,
  Calendar,
  Clock,
  Eye,
  FileSpreadsheet,
  Package,
  RefreshCw,
  Scale,
  Sparkles,
  Users,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
  getBranchCodeByStore,
  getBranchNameById,
  type IroningProductivityLog88,
} from '@/types/laundryPro88';
import {
  formatCountNumber,
  formatDurationMinutes,
  formatKgNumber,
  resolveIroningLogBreakdown,
} from '@/utils/ironingProductivity';
import { exportIroningProductivityToExcel } from '@/utils/excelExport';

type TimeFilter = 'daily' | 'monthly' | 'custom';

interface IroningProductivityReportProps {
  mode: 'owner' | 'manager';
}

interface StaffProductivityRow {
  key: string;
  staffId: string;
  staffName: string;
  storeId: string;
  branchName: string;
  branchCode: string;
  orderCount: number;
  paket4KgCount: number;
  paket7KgCount: number;
  satuanPcsCount: number;
  nonClothingPcsCount: number;
  kiloanLainKg: number;
  estimatedTotalKg: number;
  avgDurationMinutes: number;
  logs: IroningProductivityLog88[];
}

function toLocalDateStr(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export const IroningProductivityReport: React.FC<IroningProductivityReportProps> = ({ mode }) => {
  const { actionPermissions } = useAuth();
  const { currentStore, userStores } = useStore();
  const isOwner = mode === 'owner';

  const [selectedBranch, setSelectedBranch] = useState<string>(
    isOwner ? 'ALL' : currentStore?.store_id || userStores[0]?.store_id || ''
  );
  const [timeFilter, setTimeFilter] = useState<TimeFilter>('monthly');
  const [selectedDay, setSelectedDay] = useState<string>(() => toLocalDateStr(new Date()));
  const [selectedMonth, setSelectedMonth] = useState<string>(() =>
    toLocalDateStr(new Date()).slice(0, 7)
  );
  const [customStart, setCustomStart] = useState<string>(() => {
    const now = new Date();
    return toLocalDateStr(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [customEnd, setCustomEnd] = useState<string>(() => toLocalDateStr(new Date()));

  const [detailTarget, setDetailTarget] = useState<StaffProductivityRow | null>(null);
  const [exporting, setExporting] = useState(false);

  const storeNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    userStores.forEach((s) => {
      map[s.store_id] = s.store_name;
    });
    return map;
  }, [userStores]);

  // Manager is strictly bound to their own branch; Owner can filter ALL or specific branch
  const targetStoreIds = useMemo(() => {
    if (!isOwner) {
      const own = currentStore?.store_id || userStores[0]?.store_id;
      return own ? [own] : [];
    }
    if (selectedBranch === 'ALL') {
      return userStores.map((s) => s.store_id);
    }
    return [selectedBranch];
  }, [isOwner, selectedBranch, currentStore, userStores]);

  const {
    data: allLogs = [],
    isLoading,
    refetch,
    isRefetching,
  } = useQuery({
    queryKey: ['ironing-logs', 'report', mode, targetStoreIds],
    enabled: targetStoreIds.length > 0,
    queryFn: async (): Promise<IroningProductivityLog88[]> => {
      try {
        const { data, error } = await (supabase as any)
          .from('ironing_productivity_logs')
          .select('*')
          .in('store_id', targetStoreIds)
          .eq('is_voided', false)
          .order('completed_at', { ascending: false });
        if (error) return [];
        return (data || []) as IroningProductivityLog88[];
      } catch {
        return [];
      }
    },
  });

  // Load active penyetrika & dual-role (can_iron = true) accounts for target branches
  // so every eligible ironing staff automatically appears in Rekap Kinerja Setrika under their branch
  const { data: activeIroningStaff = [], refetch: refetchStaff } = useQuery({
    queryKey: ['ironing-staff-roster', mode, targetStoreIds],
    enabled: targetStoreIds.length > 0,
    queryFn: async (): Promise<
      Array<{
        id: string;
        full_name: string | null;
        email: string;
        app_role?: string | null;
        can_iron?: boolean | null;
        store_id: string | null;
      }>
    > => {
      try {
        const { data: rpcData, error: rpcErr } = await (supabase as any).rpc(
          'get_eligible_ironing_staff_for_stores',
          { p_store_ids: targetStoreIds }
        );
        if (!rpcErr && Array.isArray(rpcData)) {
          return (rpcData as Array<{
            id: string;
            full_name: string | null;
            email: string;
            app_role?: string | null;
            can_iron?: boolean | null;
            store_id: string | null;
            is_active?: boolean;
          }>).filter((u) => u.is_active !== false && !!u.store_id);
        }

        const { data, error } = await supabase
          .from('users')
          .select('id, full_name, email, app_role, can_iron, store_id, is_active')
          .in('store_id', targetStoreIds)
          .eq('is_active', true);
        if (error) return [];
        return ((data || []) as unknown as Array<{
          id: string;
          full_name: string | null;
          email: string;
          app_role?: string | null;
          can_iron?: boolean | null;
          store_id: string | null;
          is_active?: boolean;
        }>).filter(
          (u) =>
            u.is_active !== false &&
            (u.app_role === 'setrika' || u.app_role === 'operator' || Boolean(u.can_iron)) &&
            !!u.store_id
        );
      } catch {
        return [];
      }
    },
  });

  const periodLabel = useMemo(() => {
    if (timeFilter === 'daily') return `Harian (${selectedDay})`;
    if (timeFilter === 'monthly') return `Bulanan (${selectedMonth})`;
    return `Custom (${customStart} s/d ${customEnd})`;
  }, [timeFilter, selectedDay, selectedMonth, customStart, customEnd]);

  const filteredLogs = useMemo(() => {
    return allLogs.filter((log) => {
      const logDate = toLocalDateStr(new Date(log.completed_at));
      if (timeFilter === 'daily') return logDate === selectedDay;
      if (timeFilter === 'monthly') return logDate.startsWith(selectedMonth);
      const start = customStart || '0000-01-01';
      const end = customEnd || '9999-12-31';
      return logDate >= start && logDate <= end;
    });
  }, [allLogs, timeFilter, selectedDay, selectedMonth, customStart, customEnd]);

  // Group strictly by (staff_id + store_id)
  const summaryRows = useMemo((): StaffProductivityRow[] => {
    const map = new Map<
      string,
      {
        staffId: string;
        staffName: string;
        storeId: string;
        orderCount: number;
        paket4KgCount: number;
        paket7KgCount: number;
        satuanPcsCount: number;
        nonClothingPcsCount: number;
        kiloanLainKg: number;
        estimatedTotalKg: number;
        totalDuration: number;
        logs: IroningProductivityLog88[];
      }
    >();

    // Seed every active setrika staff in targetStoreIds first so they always appear per branch
    for (const staff of activeIroningStaff) {
      if (!staff.store_id) continue;
      const key = `${staff.id}::${staff.store_id}`;
      if (!map.has(key)) {
        map.set(key, {
          staffId: staff.id,
          staffName: staff.full_name || staff.email,
          storeId: staff.store_id,
          orderCount: 0,
          paket4KgCount: 0,
          paket7KgCount: 0,
          satuanPcsCount: 0,
          nonClothingPcsCount: 0,
          kiloanLainKg: 0,
          estimatedTotalKg: 0,
          totalDuration: 0,
          logs: [],
        });
      }
    }

    for (const log of filteredLogs) {
      const b = resolveIroningLogBreakdown(log);
      const key = `${log.staff_id}::${log.store_id}`;
      const existing = map.get(key) || {
        staffId: log.staff_id,
        staffName: log.staff_name || 'Penyetrika',
        storeId: log.store_id,
        orderCount: 0,
        paket4KgCount: 0,
        paket7KgCount: 0,
        satuanPcsCount: 0,
        nonClothingPcsCount: 0,
        kiloanLainKg: 0,
        estimatedTotalKg: 0,
        totalDuration: 0,
        logs: [],
      };
      existing.orderCount += 1;
      existing.paket4KgCount += b.paket4KgCount;
      existing.paket7KgCount += b.paket7KgCount;
      existing.satuanPcsCount += b.satuanPcsCount;
      existing.nonClothingPcsCount += b.nonClothingPcsCount;
      existing.kiloanLainKg += b.kiloanLainKg;
      existing.estimatedTotalKg += b.estimatedTotalKg;
      existing.totalDuration += Number(log.duration_minutes || 0);
      existing.logs.push(log);
      map.set(key, existing);
    }

    return Array.from(map.entries())
      .map(([key, row]) => {
        const branchName = storeNameMap[row.storeId] || getBranchNameById(row.storeId);
        return {
          key,
          staffId: row.staffId,
          staffName: row.staffName,
          storeId: row.storeId,
          branchName,
          branchCode: getBranchCodeByStore(row.storeId, branchName),
          orderCount: row.orderCount,
          paket4KgCount: Math.round(row.paket4KgCount * 100) / 100,
          paket7KgCount: Math.round(row.paket7KgCount * 100) / 100,
          satuanPcsCount: Math.round(row.satuanPcsCount),
          nonClothingPcsCount: Math.round(row.nonClothingPcsCount),
          kiloanLainKg: Math.round(row.kiloanLainKg * 100) / 100,
          estimatedTotalKg: Math.round(row.estimatedTotalKg * 100) / 100,
          avgDurationMinutes:
            row.orderCount > 0 ? Math.round(row.totalDuration / row.orderCount) : 0,
          logs: row.logs,
        };
      })
      .sort(
        (a, b) =>
          b.estimatedTotalKg - a.estimatedTotalKg ||
          b.satuanPcsCount - a.satuanPcsCount ||
          b.orderCount - a.orderCount ||
          a.branchCode.localeCompare(b.branchCode) ||
          a.staffName.localeCompare(b.staffName)
      );
  }, [filteredLogs, activeIroningStaff, storeNameMap]);

  const grandTotals = useMemo(() => {
    let orders = 0;
    let paket4 = 0;
    let paket7 = 0;
    let satuan = 0;
    let nonClothing = 0;
    let kiloanLain = 0;
    let estTotalKg = 0;
    let durationSum = 0;

    for (const log of filteredLogs) {
      const b = resolveIroningLogBreakdown(log);
      orders += 1;
      paket4 += b.paket4KgCount;
      paket7 += b.paket7KgCount;
      satuan += b.satuanPcsCount;
      nonClothing += b.nonClothingPcsCount;
      kiloanLain += b.kiloanLainKg;
      estTotalKg += b.estimatedTotalKg;
      durationSum += Number(log.duration_minutes || 0);
    }

    return {
      orderCount: orders,
      paket4KgCount: Math.round(paket4 * 100) / 100,
      paket7KgCount: Math.round(paket7 * 100) / 100,
      satuanPcsCount: Math.round(satuan),
      nonClothingPcsCount: Math.round(nonClothing),
      kiloanLainKg: Math.round(kiloanLain * 100) / 100,
      estimatedTotalKg: Math.round(estTotalKg * 100) / 100,
      avgDuration: orders > 0 ? Math.round(durationSum / orders) : 0,
    };
  }, [filteredLogs]);

  const showKiloanLainCol = grandTotals.kiloanLainKg > 0;
  const showNonClothingCol = grandTotals.nonClothingPcsCount > 0;
  const detailHasKiloanLain = (detailTarget?.kiloanLainKg || 0) > 0;
  const detailHasNonClothing = (detailTarget?.nonClothingPcsCount || 0) > 0;

  const branchLabel =
    isOwner && selectedBranch === 'ALL'
      ? `Semua ${userStores.length} Cabang`
      : storeNameMap[targetStoreIds[0]] || getBranchNameById(targetStoreIds[0]);

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      await exportIroningProductivityToExcel({
        periodLabel,
        branchLabel,
        summaryRows: summaryRows.map((r) => ({
          staffName: r.staffName,
          branchName: r.branchName,
          orderCount: r.orderCount,
          paket4KgCount: r.paket4KgCount,
          paket7KgCount: r.paket7KgCount,
          satuanPcsCount: r.satuanPcsCount,
          nonClothingPcsCount: r.nonClothingPcsCount,
          kiloanLainKg: r.kiloanLainKg,
          estimatedTotalKg: r.estimatedTotalKg,
          avgDurationMinutes: r.avgDurationMinutes,
          orderCodes: r.logs.map((l) => l.order_code),
        })),
        detailLogs: filteredLogs,
        storeNameMap,
      });
      toast.success('File Excel Rekap Kinerja Setrika (.xlsx, 2 Sheet) berhasil diunduh!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengekspor Excel kinerja setrika');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Filter Controls Card */}
      <Card className="border-purple-200 rounded-2xl bg-white shadow-sm">
        <CardContent className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-purple-600" />
                Rekap Kinerja Penyetrika ({isOwner ? 'Owner — Multi Cabang' : `Khusus ${branchLabel}`})
              </h2>
              <p className="text-xs sm:text-sm text-slate-600">
                Pemisahan volume permanen: <b>Paket 4 kg</b>, <b>Paket 7 kg</b>,{' '}
                <b>Satuan (pcs)</b>, dan <b>Est. Total (kg)</b> — tanpa nominal uang/omzet.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void refetch();
                  void refetchStaff();
                }}
                disabled={isRefetching}
                className="h-10 px-3.5 font-bold rounded-xl"
              >
                <RefreshCw className={`h-4 w-4 mr-1.5 ${isRefetching ? 'animate-spin' : ''}`} />
                Segarkan
              </Button>
              {actionPermissions.can_export_excel && (
                <Button
                  type="button"
                  disabled={exporting || isLoading}
                  onClick={() => void handleExportExcel()}
                  className="h-10 px-4 bg-purple-600 hover:bg-purple-700 text-white font-extrabold rounded-xl"
                >
                  <FileSpreadsheet className="h-4 w-4 mr-1.5" />
                  {exporting ? 'Menyiapkan...' : 'Export Excel (.xlsx)'}
                </Button>
              )}
            </div>
          </div>

          {/* Branch Filter (Owner Only) */}
          {isOwner && userStores.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t">
              <span className="text-xs font-extrabold uppercase text-slate-500 flex items-center gap-1.5 mr-1">
                <Building2 className="h-4 w-4 text-purple-600" />
                Cabang:
              </span>
              <button
                type="button"
                onClick={() => setSelectedBranch('ALL')}
                className={`min-h-[40px] rounded-xl px-3.5 py-1.5 text-xs sm:text-sm font-extrabold border-2 transition-all ${
                  selectedBranch === 'ALL'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                Semua {userStores.length} Cabang
              </button>
              {userStores.map((s) => {
                const code = getBranchCodeByStore(s.store_id, s.store_name);
                const active = selectedBranch === s.store_id;
                return (
                  <button
                    key={s.store_id}
                    type="button"
                    onClick={() => setSelectedBranch(s.store_id)}
                    className={`min-h-[40px] rounded-xl px-3.5 py-1.5 text-xs sm:text-sm font-extrabold border-2 transition-all ${
                      active
                        ? 'bg-purple-600 text-white border-purple-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-purple-50'
                    }`}
                  >
                    {code} — {s.store_name.replace('Laundry Pro 88 - ', '')}
                  </button>
                );
              })}
            </div>
          )}

          {/* Time Range Filter: Harian / Bulanan / Custom Tanggal */}
          <div className="flex flex-wrap items-end gap-3 pt-1 border-t">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold uppercase text-slate-500 flex items-center gap-1.5 mr-1">
                <Calendar className="h-4 w-4 text-purple-600" />
                Periode:
              </span>
              {(
                [
                  { id: 'daily', label: 'Harian' },
                  { id: 'monthly', label: 'Bulanan' },
                  { id: 'custom', label: 'Custom Tanggal' },
                ] as Array<{ id: TimeFilter; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTimeFilter(opt.id)}
                  className={`min-h-[40px] rounded-xl px-3.5 py-1.5 text-xs sm:text-sm font-extrabold border-2 transition-all ${
                    timeFilter === opt.id
                      ? 'bg-purple-600 text-white border-purple-700'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {timeFilter === 'daily' && (
              <div className="space-y-1">
                <Label className="text-[11px] font-bold text-slate-600">Pilih Tanggal</Label>
                <Input
                  type="date"
                  value={selectedDay}
                  onChange={(e) => setSelectedDay(e.target.value)}
                  className="h-10 w-44 text-sm font-semibold"
                />
              </div>
            )}

            {timeFilter === 'monthly' && (
              <div className="space-y-1">
                <Label className="text-[11px] font-bold text-slate-600">Pilih Bulan</Label>
                <Input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="h-10 w-44 text-sm font-semibold"
                />
              </div>
            )}

            {timeFilter === 'custom' && (
              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1">
                  <Label className="text-[11px] font-bold text-slate-600">Dari</Label>
                  <Input
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="h-10 w-40 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-bold text-slate-600">Sampai</Label>
                  <Input
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="h-10 w-40 text-sm"
                  />
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 5 Volume-Only KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
        <Card className="rounded-2xl border-emerald-200 bg-emerald-50/70">
          <CardContent className="p-3.5 space-y-1">
            <p className="text-[11px] font-extrabold uppercase text-emerald-800 flex items-center gap-1">
              <Award className="h-3.5 w-3.5" />
              Jml Order
            </p>
            <p className="text-2xl font-black text-emerald-950">{grandTotals.orderCount}</p>
            <p className="text-[11px] text-emerald-800/80">
              {summaryRows.length} penyetrika • {formatDurationMinutes(grandTotals.avgDuration)}/ord
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-sky-200 bg-sky-50/70">
          <CardContent className="p-3.5 space-y-1">
            <p className="text-[11px] font-extrabold uppercase text-sky-800">Paket 4 kg</p>
            <p className="text-2xl font-black text-sky-950">
              {formatCountNumber(grandTotals.paket4KgCount)}{' '}
              <span className="text-sm font-bold">pkt</span>
            </p>
            <p className="text-[11px] text-sky-800/80">
              = {formatKgNumber(grandTotals.paket4KgCount * 4)} kg
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-blue-200 bg-blue-50/70">
          <CardContent className="p-3.5 space-y-1">
            <p className="text-[11px] font-extrabold uppercase text-blue-800">Paket 7 kg</p>
            <p className="text-2xl font-black text-blue-950">
              {formatCountNumber(grandTotals.paket7KgCount)}{' '}
              <span className="text-sm font-bold">pkt</span>
            </p>
            <p className="text-[11px] text-blue-800/80">
              = {formatKgNumber(grandTotals.paket7KgCount * 7)} kg
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-purple-200 bg-purple-50/70">
          <CardContent className="p-3.5 space-y-1">
            <p className="text-[11px] font-extrabold uppercase text-purple-800 flex items-center gap-1">
              <Package className="h-3.5 w-3.5" />
              Satuan Pakaian &amp; DC
            </p>
            <p className="text-2xl font-black text-purple-950">
              {grandTotals.satuanPcsCount} <span className="text-sm font-bold">pcs</span>
            </p>
            <p className="text-[11px] text-purple-800/80">
              {showNonClothingCol
                ? `Non-Pakaian (Sepatu/Tas/Sandal): ${grandTotals.nonClothingPcsCount} pcs`
                : 'Pakaian satuan & Dry Clean'}
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-slate-300 bg-white col-span-2 md:col-span-1">
          <CardContent className="p-3.5 space-y-1">
            <p className="text-[11px] font-extrabold uppercase text-slate-600 flex items-center gap-1">
              <Scale className="h-3.5 w-3.5" />
              Est. Total (kg)
            </p>
            <p className="text-2xl font-black text-slate-900">
              {formatKgNumber(grandTotals.estimatedTotalKg)}{' '}
              <span className="text-sm font-bold">kg</span>
            </p>
            <p className="text-[11px] text-slate-500">
              {showKiloanLainCol
                ? `Termasuk ${formatKgNumber(grandTotals.kiloanLainKg)} kg kiloan lain`
                : '(4kg×4) + (7kg×7)'}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Productivity Table with Separate 4 kg / 7 kg / Satuan (pcs) / Est. Total (kg) Columns */}
      <Card className="border-slate-200 rounded-2xl bg-white shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <Users className="h-5 w-5 text-purple-600" />
                Tabel Rekap Kinerja Setrika
              </CardTitle>
              <CardDescription>
                Periode: <b>{periodLabel}</b> • Cabang: <b>{branchLabel}</b>
              </CardDescription>
            </div>
            <Badge
              variant="outline"
              className="font-bold text-purple-800 border-purple-300 bg-purple-50"
            >
              {summaryRows.length} Penyetrika • {grandTotals.orderCount} Order
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="py-10 text-center text-sm text-slate-500">
              Memuat data kinerja penyetrika...
            </div>
          ) : summaryRows.length === 0 ? (
            <div className="py-10 text-center space-y-1.5 text-slate-500">
              <p className="text-sm font-bold text-slate-700">
                Belum ada catatan selesai setrika pada periode ini
              </p>
              <p className="text-xs">
                Coba ubah filter ke <b>Bulanan</b> atau selesaikan order dari akun role Setrika.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="font-extrabold">Nama Penyetrika</TableHead>
                    <TableHead className="font-extrabold">Cabang</TableHead>
                    <TableHead className="text-center font-extrabold">Jml Order</TableHead>
                    <TableHead className="text-center font-extrabold text-sky-800">
                      Paket 4 kg
                    </TableHead>
                    <TableHead className="text-center font-extrabold text-blue-800">
                      Paket 7 kg
                    </TableHead>
                    <TableHead className="text-center font-extrabold text-purple-800">
                      Satuan Pakaian (pcs)
                    </TableHead>
                    {showNonClothingCol && (
                      <TableHead className="text-center font-extrabold text-amber-800">
                        Non-Pakaian (Sepatu/Tas/Sandal)
                      </TableHead>
                    )}
                    {showKiloanLainCol && (
                      <TableHead className="text-right font-extrabold text-slate-700">
                        Kiloan Lain (kg)
                      </TableHead>
                    )}
                    <TableHead className="text-right font-extrabold">Est. Total (kg)</TableHead>
                    <TableHead className="text-center font-extrabold">Rata-rata Durasi</TableHead>
                    <TableHead className="text-right font-extrabold">Rincian</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {summaryRows.map((row) => (
                    <TableRow key={row.key}>
                      <TableCell className="font-extrabold text-slate-900">
                        {row.staffName}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono font-bold mr-1.5">
                          {row.branchCode}
                        </Badge>
                        <span className="text-xs text-slate-600">
                          {row.branchName.replace('Laundry Pro 88 - ', '')}
                        </span>
                      </TableCell>
                      <TableCell className="text-center font-extrabold text-emerald-700">
                        {row.orderCount}
                      </TableCell>
                      <TableCell className="text-center font-black text-sky-900">
                        {formatCountNumber(row.paket4KgCount)}
                      </TableCell>
                      <TableCell className="text-center font-black text-blue-900">
                        {formatCountNumber(row.paket7KgCount)}
                      </TableCell>
                      <TableCell className="text-center font-black text-purple-900">
                        {row.satuanPcsCount}
                      </TableCell>
                      {showNonClothingCol && (
                        <TableCell className="text-center font-black text-amber-800">
                          {row.nonClothingPcsCount}
                        </TableCell>
                      )}
                      {showKiloanLainCol && (
                        <TableCell className="text-right font-bold text-slate-700">
                          {formatKgNumber(row.kiloanLainKg)} kg
                        </TableCell>
                      )}
                      <TableCell className="text-right font-black text-slate-950">
                        {formatKgNumber(row.estimatedTotalKg)} kg
                      </TableCell>
                      <TableCell className="text-center text-sm font-semibold text-slate-700">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          {formatDurationMinutes(row.avgDurationMinutes)}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setDetailTarget(row)}
                          className="h-9 font-bold border-purple-200 text-purple-800 hover:bg-purple-50"
                        >
                          <Eye className="h-3.5 w-3.5 mr-1.5" />
                          Lihat ({row.orderCount})
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Modal Rincian Kode Order per Penyetrika with Separate 4 kg / 7 kg / Satuan (pcs) Columns */}
      <Dialog open={!!detailTarget} onOpenChange={(o) => !o && setDetailTarget(null)}>
        <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-purple-900">
              <Sparkles className="h-5 w-5 text-purple-600" />
              Rincian Order Setrika — {detailTarget?.staffName}
            </DialogTitle>
            <DialogDescription>
              {detailTarget?.branchName} • {periodLabel} • Total:{' '}
              <b>{detailTarget?.orderCount} order</b> (Paket 4 kg:{' '}
              <b>{formatCountNumber(detailTarget?.paket4KgCount || 0)}</b>, Paket 7 kg:{' '}
              <b>{formatCountNumber(detailTarget?.paket7KgCount || 0)}</b>, Satuan:{' '}
              <b>{detailTarget?.satuanPcsCount || 0} pcs</b>, Est. Total:{' '}
              <b>{formatKgNumber(detailTarget?.estimatedTotalKg || 0)} kg</b>)
            </DialogDescription>
          </DialogHeader>

          {detailTarget && (
            detailTarget.logs.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500">
                Belum ada order yang selesai disetrika oleh <b>{detailTarget.staffName}</b> pada periode{' '}
                <b>{periodLabel}</b>.
              </div>
            ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="font-extrabold">Kode Order</TableHead>
                    <TableHead className="font-extrabold">Pelanggan & Waktu</TableHead>
                    <TableHead className="text-center font-extrabold text-sky-800">4 kg</TableHead>
                    <TableHead className="text-center font-extrabold text-blue-800">7 kg</TableHead>
                    <TableHead className="text-center font-extrabold text-purple-800">
                      Satuan Pakaian
                    </TableHead>
                    {detailHasNonClothing && (
                      <TableHead className="text-center font-extrabold text-amber-800">
                        Non-Pakaian
                      </TableHead>
                    )}
                    {detailHasKiloanLain && (
                      <TableHead className="text-right font-extrabold text-slate-700">
                        Lain (kg)
                      </TableHead>
                    )}
                    <TableHead className="text-right font-extrabold">Est. Total</TableHead>
                    <TableHead className="text-center font-extrabold">Durasi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {detailTarget.logs.map((log) => {
                    const b = resolveIroningLogBreakdown(log);
                    return (
                      <TableRow key={log.id}>
                        <TableCell>
                          <span className="font-mono text-sm font-black text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md">
                            {log.order_code}
                          </span>
                        </TableCell>
                        <TableCell>
                          <p className="font-bold text-sm text-slate-900">{log.customer_name}</p>
                          <p className="text-[11px] text-slate-500">
                            {formatDateTimeID(log.completed_at)}
                          </p>
                          {log.items_summary && (
                            <p className="text-[11px] text-slate-600 mt-0.5">{log.items_summary}</p>
                          )}
                        </TableCell>
                        <TableCell className="text-center font-black text-sky-900">
                          {formatCountNumber(b.paket4KgCount)}
                        </TableCell>
                        <TableCell className="text-center font-black text-blue-900">
                          {formatCountNumber(b.paket7KgCount)}
                        </TableCell>
                        <TableCell className="text-center font-black text-purple-900">
                          {b.satuanPcsCount}
                        </TableCell>
                        {detailHasNonClothing && (
                          <TableCell className="text-center font-black text-amber-800">
                            {b.nonClothingPcsCount}
                          </TableCell>
                        )}
                        {detailHasKiloanLain && (
                          <TableCell className="text-right font-bold text-slate-700">
                            {formatKgNumber(b.kiloanLainKg)}
                          </TableCell>
                        )}
                        <TableCell className="text-right font-black text-slate-900">
                          {formatKgNumber(b.estimatedTotalKg)} kg
                        </TableCell>
                        <TableCell className="text-center text-xs font-semibold text-slate-600">
                          {formatDurationMinutes(log.duration_minutes)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            )
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
