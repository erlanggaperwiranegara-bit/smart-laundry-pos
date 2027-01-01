import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Plus,
  QrCode,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useStore } from '@/contexts/StoreContext';
import { useAuth } from '@/contexts/AuthContext';
import { CloseShiftModal } from '@/components/kasir/CloseShiftModal';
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
  formatRp,
  getBranchCodeByStore,
  type ShiftClosingReport88,
} from '@/types/laundryPro88';
import {
  exportDailyShiftClosingsToExcel,
  filterShiftClosings,
  formatShiftDateIndoWIB,
  formatShiftTimeWIB,
  getTodayWibDateStr,
  isBackdatedShiftClosing,
  summarizeShiftClosings,
} from '@/utils/shiftClosingHelpers';

type ShiftDateMode = 'single_day' | 'last_7_days' | 'this_month' | 'custom_range';

function shiftDateOffset(baseYmd: string, daysDelta: number): string {
  const d = new Date(`${baseYmd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + daysDelta);
  return d.toISOString().slice(0, 10);
}

export const DailyShiftClosingsTab: React.FC = () => {
  const { userStores } = useStore();
  const { user } = useAuth();
  const todayWib = useMemo(() => getTodayWibDateStr(), []);

  const [selectedBranch, setSelectedBranch] = useState<string>('ALL');
  const [dateMode, setDateMode] = useState<ShiftDateMode>('single_day');
  const [singleDate, setSingleDate] = useState<string>(todayWib);
  const [rangeStart, setRangeStart] = useState<string>(() => shiftDateOffset(todayWib, -6));
  const [rangeEnd, setRangeEnd] = useState<string>(todayWib);
  const [onlyWithDiff, setOnlyWithDiff] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [closeShiftOpen, setCloseShiftOpen] = useState(false);
  const [previewPhoto, setPreviewPhoto] = useState<{
    url: string;
    title: string;
    subtitle: string;
  } | null>(null);

  const activeBranchesOnly = useMemo(
    () => userStores.filter((s) => s.is_active !== false),
    [userStores]
  );
  const defaultModalStore = useMemo(
    () =>
      (selectedBranch !== 'ALL'
        ? activeBranchesOnly.find((s) => s.store_id === selectedBranch)
        : activeBranchesOnly[0]) || activeBranchesOnly[0],
    [selectedBranch, activeBranchesOnly]
  );

  const activeWindow = useMemo(() => {
    if (dateMode === 'single_day') {
      const target = singleDate || todayWib;
      return { startDate: target, endDate: target, label: target };
    }
    if (dateMode === 'last_7_days') {
      const start = shiftDateOffset(todayWib, -6);
      return { startDate: start, endDate: todayWib, label: `${start}_sd_${todayWib}` };
    }
    if (dateMode === 'this_month') {
      const start = `${todayWib.slice(0, 7)}-01`;
      return { startDate: start, endDate: todayWib, label: `Bulan_${todayWib.slice(0, 7)}` };
    }
    const start = rangeStart || todayWib;
    const end = rangeEnd || todayWib;
    return { startDate: start, endDate: end, label: `${start}_sd_${end}` };
  }, [dateMode, singleDate, rangeStart, rangeEnd, todayWib]);

  const targetStoreIds = useMemo(
    () =>
      selectedBranch === 'ALL'
        ? userStores.map((s) => s.store_id)
        : [selectedBranch],
    [selectedBranch, userStores]
  );

  const {
    data: allShifts = [],
    isLoading,
    isRefetching,
    refetch,
  } = useQuery({
    queryKey: ['shift-closings', 'owner-daily-report', targetStoreIds],
    enabled: targetStoreIds.length > 0,
    queryFn: async (): Promise<ShiftClosingReport88[]> => {
      const { data, error } = await (supabase as any)
        .from('shift_closings')
        .select('*')
        .in('store_id', targetStoreIds)
        .order('closed_at', { ascending: false })
        .limit(500);
      if (error) throw error;
      return (data || []) as ShiftClosingReport88[];
    },
  });

  const filteredShifts = useMemo(
    () =>
      filterShiftClosings(allShifts, {
        storeId: selectedBranch,
        startDate: activeWindow.startDate,
        endDate: activeWindow.endDate,
        onlyWithDiff,
      }),
    [allShifts, selectedBranch, activeWindow, onlyWithDiff]
  );

  const summary = useMemo(() => summarizeShiftClosings(filteredShifts), [filteredShifts]);

  const handleExport = async () => {
    if (filteredShifts.length === 0) {
      toast.error('Tidak ada data tutup kasir pada periode & cabang ini.');
      return;
    }
    setExporting(true);
    try {
      await exportDailyShiftClosingsToExcel({
        periodLabel: activeWindow.label,
        shifts: filteredShifts,
      });
      toast.success(`Export ${filteredShifts.length} data tutup kasir berhasil diunduh!`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal export Excel tutup kasir');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Filter Card */}
      <Card className="border-slate-200 rounded-2xl bg-white shadow-sm">
        <CardHeader className="pb-3 border-b bg-slate-50/70">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg font-black text-slate-900 flex items-center gap-2">
                <ClipboardCheck className="h-5 w-5 text-blue-600" />
                Rekap Tutup Kasir Harian &amp; Foto Amplop
              </CardTitle>
              <CardDescription>
                Pantau hasil tutup shift kasir per tanggal, selisih laci, uang amplop bersih, dan bukti foto amplop setiap cabang.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                onClick={() => setCloseShiftOpen(true)}
                className="h-10 px-4 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl"
              >
                <Plus className="h-4 w-4 mr-1.5" />
                Tutup Kasir Susulan
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => void refetch()}
                disabled={isRefetching}
                className="h-10 px-3.5 font-bold rounded-xl"
              >
                <RefreshCw className={`h-4 w-4 mr-1.5 ${isRefetching ? 'animate-spin' : ''}`} />
                Segarkan
              </Button>
              <Button
                type="button"
                disabled={exporting || filteredShifts.length === 0}
                onClick={() => void handleExport()}
                className="h-10 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-xl"
              >
                <FileSpreadsheet className="h-4 w-4 mr-1.5" />
                {exporting ? 'Menyiapkan...' : 'Export Excel (.xlsx)'}
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-4 space-y-3.5">
          {/* Branch filter */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-extrabold uppercase text-slate-500 flex items-center gap-1.5 mr-1">
              <Building2 className="h-4 w-4 text-blue-600" />
              Cabang:
            </span>
            <button
              type="button"
              onClick={() => setSelectedBranch('ALL')}
              className={`min-h-[38px] rounded-xl px-3.5 py-1.5 text-xs font-extrabold border-2 transition-all ${
                selectedBranch === 'ALL'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              Semua Cabang ({userStores.length})
            </button>
            {userStores.map((s) => {
              const code = getBranchCodeByStore(s.store_id, s.store_name);
              const active = selectedBranch === s.store_id;
              return (
                <button
                  key={s.store_id}
                  type="button"
                  onClick={() => setSelectedBranch(s.store_id)}
                  className={`min-h-[38px] rounded-xl px-3.5 py-1.5 text-xs font-extrabold border-2 transition-all ${
                    active
                      ? 'bg-blue-600 text-white border-blue-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-blue-50'
                  }`}
                >
                  {s.store_name.replace(/^Laundry Pro 88\s*-\s*/i, '')} ({code})
                </button>
              );
            })}
          </div>

          {/* Date Mode + Picker */}
          <div className="flex flex-wrap items-end gap-3 pt-1 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-extrabold uppercase text-slate-500 flex items-center gap-1.5 mr-1">
                <Calendar className="h-4 w-4 text-blue-600" />
                Periode:
              </span>
              {(
                [
                  { id: 'single_day', label: 'Per Tanggal (1 Hari)' },
                  { id: 'last_7_days', label: '7 Hari Terakhir' },
                  { id: 'this_month', label: 'Bulan Ini' },
                  { id: 'custom_range', label: 'Rentang Tanggal' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDateMode(opt.id)}
                  className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-bold border-2 transition-all ${
                    dateMode === opt.id
                      ? 'bg-blue-600 text-white border-blue-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {dateMode === 'single_day' && (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 font-bold"
                  onClick={() => setSingleDate(shiftDateOffset(singleDate || todayWib, -1))}
                >
                  ‹ Kemarin
                </Button>
                <Input
                  type="date"
                  value={singleDate}
                  onChange={(e) => setSingleDate(e.target.value)}
                  className="h-10 w-44 font-bold"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 font-bold"
                  onClick={() => setSingleDate(todayWib)}
                >
                  Hari Ini
                </Button>
              </div>
            )}

            {dateMode === 'custom_range' && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="space-y-0.5">
                  <Label className="text-[11px] font-bold text-slate-500">Dari Tanggal</Label>
                  <Input
                    type="date"
                    value={rangeStart}
                    onChange={(e) => setRangeStart(e.target.value)}
                    className="h-10 w-40 font-bold"
                  />
                </div>
                <div className="space-y-0.5">
                  <Label className="text-[11px] font-bold text-slate-500">Sampai Tanggal</Label>
                  <Input
                    type="date"
                    value={rangeEnd}
                    onChange={(e) => setRangeEnd(e.target.value)}
                    className="h-10 w-40 font-bold"
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setOnlyWithDiff((v) => !v)}
              className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-bold border-2 transition-all ml-auto ${
                onlyWithDiff
                  ? 'bg-red-600 text-white border-red-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-red-50'
              }`}
            >
              Hanya yang Ada Selisih ({filteredShifts.filter((s) => Number(s.cash_diff || 0) !== 0).length})
            </button>
          </div>
        </CardContent>
      </Card>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Card className="rounded-2xl border-slate-200 bg-white">
          <CardContent className="p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-slate-500">Jumlah Tutup Shift</p>
            <p className="text-2xl font-black text-slate-900">{summary.shiftCount}</p>
            <p className="text-[11px] text-slate-600">
              Foto amplop: <b>{summary.withPhotoCount}/{summary.shiftCount}</b>
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-emerald-200 bg-emerald-50/50">
          <CardContent className="p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-emerald-800 flex items-center gap-1">
              <Banknote className="h-3.5 w-3.5" />
              Uang Amplop Bersih
            </p>
            <p className="text-xl font-black text-emerald-900">
              {formatRp(summary.totalNetEnvelopeCash)}
            </p>
            <p className="text-[11px] text-emerald-800">
              Fisik di laci: {formatRp(summary.totalCashCounted)}
            </p>
          </CardContent>
        </Card>

        <Card
          className={`rounded-2xl ${
            summary.totalCashDiff === 0
              ? 'border-emerald-200 bg-white'
              : 'border-red-300 bg-red-50/60'
          }`}
        >
          <CardContent className="p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-slate-600">Total Selisih Laci</p>
            <p
              className={`text-xl font-black ${
                summary.totalCashDiff === 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {summary.totalCashDiff === 0
                ? 'Rp 0 (Cocok)'
                : `${summary.totalCashDiff > 0 ? '+' : '-'}${formatRp(Math.abs(summary.totalCashDiff))}`}
            </p>
            <p className="text-[11px] text-slate-600">
              Shift selisih: <b>{summary.mismatchCount}</b>
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-blue-200 bg-blue-50/40">
          <CardContent className="p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-blue-800 flex items-center gap-1">
              <QrCode className="h-3.5 w-3.5" />
              Non-Tunai (QRIS/EDC/TF)
            </p>
            <p className="text-xl font-black text-blue-900">
              {formatRp(summary.totalQris + summary.totalEdc + summary.totalTransfer)}
            </p>
            <p className="text-[11px] text-blue-800">
              QRIS {formatRp(summary.totalQris)} • TF {formatRp(summary.totalTransfer)}
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-slate-800 bg-slate-900 text-white col-span-2 lg:col-span-1">
          <CardContent className="p-3.5 space-y-1">
            <p className="text-[11px] font-bold uppercase text-slate-300 flex items-center gap-1">
              <Wallet className="h-3.5 w-3.5 text-emerald-400" />
              Total Omzet Shift
            </p>
            <p className="text-xl font-black text-emerald-400">
              {formatRp(summary.totalGrandRevenue)}
            </p>
            <p className="text-[11px] text-slate-300">
              Pengeluaran laci: {formatRp(summary.totalCashDrawerExpenses)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Shift List */}
      <Card className="rounded-2xl border-slate-200 bg-white">
        <CardContent className="p-4 space-y-3">
          {isLoading ? (
            <p className="py-10 text-center text-sm text-slate-500">Memuat data tutup kasir...</p>
          ) : filteredShifts.length === 0 ? (
            <div className="py-12 text-center space-y-1.5">
              <p className="text-base font-bold text-slate-700">
                Belum ada laporan Tutup Kasir pada periode ini.
              </p>
              <p className="text-xs text-slate-500">
                Coba ganti tanggal ke hari lain atau pilih &ldquo;7 Hari Terakhir&rdquo; / &ldquo;Bulan Ini&rdquo;.
              </p>
            </div>
          ) : (
            filteredShifts.map((sc) => {
              const opening = Number(sc.opening_cash || 0);
              const counted = Number(sc.cash_counted || 0);
              const netEnvelope = Math.max(0, counted - opening);
              const hasPhoto = Boolean(sc.envelope_photo_url && sc.envelope_photo_url.trim());
              const dateLabel = formatShiftDateIndoWIB(sc.closed_at);
              const timeRange = `${formatShiftTimeWIB(sc.clock_in_at)} – ${formatShiftTimeWIB(sc.closed_at)} WIB`;

              return (
                <div
                  key={sc.id}
                  className={`rounded-2xl border-2 p-4 space-y-3 ${
                    sc.cash_diff === 0
                      ? 'border-slate-200 bg-slate-50/60'
                      : 'border-red-300 bg-red-50/30'
                  }`}
                >
                  {/* Top Header */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge className="bg-blue-600 text-white font-mono font-bold">
                          {sc.branch_code}
                        </Badge>
                        <span className="font-extrabold text-slate-900">{sc.branch_name}</span>
                        <Badge variant="outline" className="bg-white font-bold text-slate-700">
                          <Calendar className="h-3 w-3 mr-1" />
                          {dateLabel}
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
                      </div>
                      <p className="text-xs text-slate-600">
                        Kasir: <b className="text-slate-900">{sc.cashier_name}</b> • Shift{' '}
                        <b>{timeRange}</b>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {hasPhoto ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setPreviewPhoto({
                              url: sc.envelope_photo_url!,
                              title: `Foto Amplop Tutup Kasir — ${sc.branch_code} (${dateLabel})`,
                              subtitle: `Kasir: ${sc.cashier_name} • ${timeRange} • Uang Amplop Bersih: ${formatRp(netEnvelope)}`,
                            })
                          }
                          className="h-9 bg-blue-50 border-blue-300 text-blue-800 hover:bg-blue-100 font-bold text-xs gap-1.5"
                        >
                          <Camera className="h-3.5 w-3.5" />
                          Lihat Foto Amplop
                        </Button>
                      ) : (
                        <Badge
                          variant="outline"
                          className="bg-slate-100 text-slate-600 border-slate-300 text-xs font-semibold"
                        >
                          Shift Lama • Tanpa Foto
                        </Badge>
                      )}

                      <Badge
                        className={
                          sc.cash_diff === 0
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold gap-1'
                            : 'bg-red-100 text-red-800 border border-red-300 font-bold gap-1'
                        }
                      >
                        {sc.cash_diff === 0 ? (
                          <>
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Laci Cocok (Rp 0)
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Selisih: {sc.cash_diff > 0 ? '+' : '-'}
                            {formatRp(Math.abs(sc.cash_diff))}
                          </>
                        )}
                      </Badge>
                    </div>
                  </div>

                  {/* Numbers Grid + Photo Thumbnail */}
                  <div className="flex flex-col md:flex-row gap-3">
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs flex-1">
                      <div className="rounded-xl bg-white border p-2.5">
                        <span className="text-slate-500 block">Modal Awal</span>
                        <b className="text-slate-900">{formatRp(opening)}</b>
                        <span className="text-[11px] text-rose-700 block mt-0.5">
                          Laci Keluar: -{formatRp(Number(sc.cash_drawer_expenses || 0))}
                          {Number(sc.kasbon_cash_drawer || 0) > 0
                            ? ` • Kasbon: -${formatRp(Number(sc.kasbon_cash_drawer || 0))}`
                            : ''}
                        </span>
                      </div>

                      <div className="rounded-xl bg-white border p-2.5">
                        <span className="text-slate-500 block">Cash Fisik / Target</span>
                        <b className="text-slate-900">
                          {formatRp(counted)} / {formatRp(sc.cash_expected)}
                        </b>
                        <span className="text-[11px] text-emerald-700 font-bold block mt-0.5">
                          Amplop Bersih: {formatRp(netEnvelope)}
                        </span>
                      </div>

                      <div className="rounded-xl bg-white border p-2.5">
                        <span className="text-slate-500 flex items-center gap-1">
                          <CreditCard className="h-3 w-3" /> EDC
                        </span>
                        <b className="text-slate-900">{formatRp(sc.edc_total)}</b>
                      </div>

                      <div className="rounded-xl bg-white border p-2.5">
                        <span className="text-slate-500 flex items-center gap-1">
                          <QrCode className="h-3 w-3" /> QRIS
                        </span>
                        <b className="text-slate-900">{formatRp(sc.qris_total)}</b>
                      </div>

                      <div className="rounded-xl bg-white border p-2.5">
                        <span className="text-slate-500 block">Transfer</span>
                        <b className="text-slate-900">{formatRp(sc.transfer_total)}</b>
                      </div>

                      <div className="rounded-xl bg-slate-900 text-white p-2.5">
                        <span className="text-slate-300 block">Total Omzet Shift</span>
                        <b className="text-emerald-400 text-sm">{formatRp(sc.grand_total)}</b>
                      </div>
                    </div>

                    {hasPhoto && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewPhoto({
                            url: sc.envelope_photo_url!,
                            title: `Foto Amplop Tutup Kasir — ${sc.branch_code} (${dateLabel})`,
                            subtitle: `Kasir: ${sc.cashier_name} • ${timeRange} • Uang Amplop Bersih: ${formatRp(netEnvelope)}`,
                          })
                        }
                        className="group relative w-full md:w-28 h-24 rounded-xl overflow-hidden border-2 border-blue-200 hover:border-blue-500 shrink-0 bg-slate-100"
                        title="Klik untuk memperbesar foto amplop"
                      >
                        <img
                          src={sc.envelope_photo_url!}
                          alt={`Amplop ${sc.branch_code}`}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        />
                        <span className="absolute inset-x-0 bottom-0 bg-slate-900/70 text-white text-[10px] font-bold py-0.5 flex items-center justify-center gap-1">
                          <Eye className="h-3 w-3" /> Perbesar
                        </span>
                      </button>
                    )}
                  </div>

                  {sc.notes && (
                    <p className="text-xs text-slate-700 bg-white border border-slate-200 rounded-xl px-3 py-2">
                      <b>Catatan Shift:</b> {sc.notes}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {/* Retroactive / Susulan Shift Closing Modal (All Active Branches) */}
      <CloseShiftModal
        open={closeShiftOpen}
        onOpenChange={setCloseShiftOpen}
        storeId={defaultModalStore?.store_id || ''}
        storeName={defaultModalStore?.store_name || 'Laundry Pro 88'}
        cashierName={user?.full_name || 'Owner'}
        clockInAt={null}
        allowBranchSwitch
        initialShiftDate={dateMode === 'single_day' && singleDate ? singleDate : shiftDateOffset(todayWib, -1)}
        onShiftClosed={() => void refetch()}
      />

      {/* Envelope Photo Lightbox Modal */}
      <Dialog open={!!previewPhoto} onOpenChange={(o) => !o && setPreviewPhoto(null)}>
        <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Camera className="h-5 w-5 text-blue-600" />
              {previewPhoto?.title}
            </DialogTitle>
            <DialogDescription>{previewPhoto?.subtitle}</DialogDescription>
          </DialogHeader>
          {previewPhoto && (
            <div className="space-y-3">
              <div className="rounded-xl overflow-hidden border bg-slate-950/5 flex items-center justify-center">
                <img
                  src={previewPhoto.url}
                  alt={previewPhoto.title}
                  className="max-h-[68vh] w-auto object-contain"
                />
              </div>
              {!previewPhoto.url.startsWith('data:') && (
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => window.open(previewPhoto.url, '_blank', 'noopener,noreferrer')}
                    className="font-bold gap-1.5"
                  >
                    <ExternalLink className="h-4 w-4" />
                    Buka Ukuran Penuh di Tab Baru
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
