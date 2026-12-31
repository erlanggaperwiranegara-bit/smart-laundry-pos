import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calculator,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Landmark,
  Lock,
  QrCode,
  RefreshCw,
  Save,
  Sparkles,
  Unlock,
  Wallet,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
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
import { formatRp, isOwnerRole } from '@/types/laundryPro88';
import type {
  CustomBankDeposit,
  DepositEnvelopeBalanceSummary,
  MonthlyReconciliationLiveRow,
} from '@/types/monthlyReconciliation';
import {
  MONTH_LABELS_ID,
  computeCashVariance,
  computeExpectedRemainingCash,
  computeQrisVariance,
  estimateQrisMdrFee,
  exportMonthlyReconciliationToExcel,
  formatPeriodLabel,
  formatUploadTimeWib,
  formatVarianceText,
  isBackdatedDeposit,
  summarizeMonthEnvelopeFlow,
} from '@/utils/monthlyReconciliationHelpers';
import { formatDateIndoShort } from '@/utils/warehouseHelpers';

function renderVarianceBadge(variance: number | null | undefined) {
  const { label, tone } = formatVarianceText(variance);
  if (tone === 'match') {
    return (
      <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 font-extrabold text-xs">
        {label}
      </Badge>
    );
  }
  if (tone === 'short') {
    return (
      <Badge className="bg-rose-100 text-rose-900 border border-rose-300 font-extrabold text-xs">
        {label}
      </Badge>
    );
  }
  if (tone === 'over') {
    return (
      <Badge className="bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs">
        {label}
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="text-slate-500 border-slate-300 font-semibold text-xs">
      {label}
    </Badge>
  );
}

export const MonthlyReconciliationTab: React.FC = () => {
  const { appRole } = useAuth();
  const queryClient = useQueryClient();
  const isOwner = isOwnerRole(appRole);

  const now = useMemo(() => new Date(), []);
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState<number>(now.getFullYear());
  const [exporting, setExporting] = useState(false);

  // Active drawer/modal for per-branch closing
  const [activeRow, setActiveRow] = useState<MonthlyReconciliationLiveRow | null>(null);
  const [openingCashInput, setOpeningCashInput] = useState<string>('0');
  const [actualPhysicalInput, setActualPhysicalInput] = useState<string>('');
  const [cashNotesInput, setCashNotesInput] = useState<string>('');
  const [qrisSettledInput, setQrisSettledInput] = useState<string>('0');
  const [qrisMdrInput, setQrisMdrInput] = useState<string>('0');
  const [qrisPendingInput, setQrisPendingInput] = useState<string>('0');
  const [qrisNotesInput, setQrisNotesInput] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);

  if (!isOwner) {
    return (
      <Card className="border-rose-200 bg-rose-50">
        <CardContent className="p-6 text-center text-rose-800 font-bold">
          Akses ditolak: Tutup Buku &amp; Rekonsiliasi Bulanan (Tunai &amp; QRIS) khusus untuk Owner.
        </CardContent>
      </Card>
    );
  }

  const periodRange = useMemo(() => {
    const mm = String(selectedMonth).padStart(2, '0');
    const lastDay = new Date(selectedYear, selectedMonth, 0).getDate();
    return {
      startDate: `${selectedYear}-${mm}-01`,
      endDate: `${selectedYear}-${mm}-${String(lastDay).padStart(2, '0')}`,
    };
  }, [selectedMonth, selectedYear]);

  // 1. Live summary per branch via SECURITY DEFINER RPC
  const {
    data: summaryRows = [],
    isLoading: loadingSummary,
    refetch: refetchSummary,
    isRefetching,
  } = useQuery({
    queryKey: ['monthly-reconciliation', 'summary', selectedYear, selectedMonth],
    queryFn: async (): Promise<MonthlyReconciliationLiveRow[]> => {
      const { data, error } = await (supabase as any).rpc('monthly_reconciliation_live_summary', {
        p_period_month: selectedMonth,
        p_period_year: selectedYear,
      });
      if (error) throw error;
      return (Array.isArray(data) ? data : []).map((r: any) => ({
        ...r,
        opening_cash_balance: Number(r.opening_cash_balance || 0),
        pos_cash_in_snapshot: Number(r.pos_cash_in_snapshot || 0),
        drawer_expenses_snapshot: Number(r.drawer_expenses_snapshot || 0),
        drawer_kasbon_snapshot: Number(r.drawer_kasbon_snapshot || 0),
        verified_deposits_snapshot: Number(r.verified_deposits_snapshot || 0),
        pending_deposits_amount: Number(r.pending_deposits_amount || 0),
        expected_remaining_cash: Number(r.expected_remaining_cash || 0),
        actual_physical_cash:
          r.actual_physical_cash !== null && r.actual_physical_cash !== undefined
            ? Number(r.actual_physical_cash)
            : null,
        cash_variance:
          r.cash_variance !== null && r.cash_variance !== undefined
            ? Number(r.cash_variance)
            : null,
        pos_qris_in_snapshot: Number(r.pos_qris_in_snapshot || 0),
        qris_tx_count_snapshot: Number(r.qris_tx_count_snapshot || 0),
        qris_bank_settled: Number(r.qris_bank_settled || 0),
        qris_mdr_fee: Number(r.qris_mdr_fee || 0),
        qris_pending_settlement: Number(r.qris_pending_settlement || 0),
        qris_variance: Number(r.qris_variance || 0),
      }));
    },
  });

  // 2. Verified deposits in selected month (for audit drawer & Sheet 2 Excel export)
  const { data: verifiedDeposits = [], refetch: refetchDeposits } = useQuery({
    queryKey: ['monthly-reconciliation', 'verified-deposits', selectedYear, selectedMonth],
    queryFn: async (): Promise<CustomBankDeposit[]> => {
      const [depRes, storesRes] = await Promise.all([
        (supabase as any)
          .from('custom_bank_deposits')
          .select('*, custom_bank_deposit_items(*)')
          .eq('status', 'VERIFIED')
          .gte('deposit_date', periodRange.startDate)
          .lte('deposit_date', periodRange.endDate)
          .order('deposit_date', { ascending: false }),
        (supabase as any).from('stores').select('id, name, branch_code'),
      ]);
      if (depRes.error) throw depRes.error;
      const storeMap = new Map<string, { name: string; branch_code: string }>();
      for (const s of storesRes.data || []) {
        storeMap.set(s.id, { name: s.name, branch_code: s.branch_code || '' });
      }
      return (depRes.data || []).map((d: any) => ({
        ...d,
        total_amount: Number(d.total_amount || 0),
        actual_bank_amount: Number(d.actual_bank_amount ?? d.total_amount ?? 0),
        envelope_used_amount: Number(d.envelope_used_amount || 0),
        envelope_usage_type: d.envelope_usage_type || null,
        envelope_usage_note: d.envelope_usage_note || null,
        deposit_kind: d.deposit_kind || 'BRANCH_DEPOSIT',
        items: (d.custom_bank_deposit_items || []).map((it: any) => ({
          ...it,
          amount: Number(it.amount || 0),
          branch_name: storeMap.get(it.branch_id)?.name || '-',
          branch_code: storeMap.get(it.branch_id)?.branch_code || '',
        })),
      }));
    },
  });

  // 3. Global Envelope Pool Balance (Cabang vs Aktual Masuk BCA vs Sisa Amplop)
  const { data: envelopeBalance, refetch: refetchEnvelopeBalance } = useQuery({
    queryKey: ['deposit-envelope-balance'],
    queryFn: async (): Promise<DepositEnvelopeBalanceSummary | null> => {
      const { data, error } = await (supabase as any).rpc('get_deposit_envelope_balance');
      if (error || !data) return null;
      return {
        verified_balance: Number(data.verified_balance || 0),
        pending_delta: Number(data.pending_delta || 0),
        projected_balance: Number(data.projected_balance || 0),
        pending_usage_count: Number(data.pending_usage_count || 0),
        pending_usage_amount: Number(data.pending_usage_amount || 0),
        pending_kasbon_count: Number(data.pending_kasbon_count || 0),
        pending_kasbon_amount: Number(data.pending_kasbon_amount || 0),
        by_staff: Array.isArray(data.by_staff) ? data.by_staff : [],
      };
    },
  });

  const monthEnvelopeFlow = useMemo(
    () => summarizeMonthEnvelopeFlow(verifiedDeposits),
    [verifiedDeposits]
  );

  const openBranchModal = (row: MonthlyReconciliationLiveRow) => {
    setActiveRow(row);
    setOpeningCashInput(String(Math.round(row.opening_cash_balance)));
    setActualPhysicalInput(
      row.actual_physical_cash !== null ? String(Math.round(row.actual_physical_cash)) : ''
    );
    setCashNotesInput(row.cash_notes || '');
    setQrisSettledInput(String(Math.round(row.qris_bank_settled)));
    setQrisMdrInput(String(Math.round(row.qris_mdr_fee)));
    setQrisPendingInput(String(Math.round(row.qris_pending_settlement)));
    setQrisNotesInput(row.qris_notes || '');
  };

  // Live preview calculations inside modal
  const modalPreview = useMemo(() => {
    if (!activeRow) return null;
    const opening = activeRow.has_prev_month_balance
      ? activeRow.opening_cash_balance
      : Number(openingCashInput || 0);
    const expectedCash = computeExpectedRemainingCash({
      openingCashBalance: opening,
      posCashIn: activeRow.pos_cash_in_snapshot,
      drawerExpenses: activeRow.drawer_expenses_snapshot,
      drawerKasbon: activeRow.drawer_kasbon_snapshot,
      verifiedDeposits: activeRow.verified_deposits_snapshot,
    });
    const actualCash =
      actualPhysicalInput.trim() === '' ? null : Number(actualPhysicalInput);
    const cashVar = computeCashVariance(actualCash, expectedCash);

    const settled = Math.max(0, Number(qrisSettledInput || 0));
    const mdr = Math.max(0, Number(qrisMdrInput || 0));
    const pending = Math.max(0, Number(qrisPendingInput || 0));
    const qrisVar = computeQrisVariance({
      posQrisIn: activeRow.pos_qris_in_snapshot,
      qrisBankSettled: settled,
      qrisMdrFee: mdr,
      qrisPendingSettlement: pending,
    });

    return {
      opening,
      expectedCash,
      actualCash,
      cashVar,
      qrisTotalAccounted: settled + mdr + pending,
      qrisVar,
    };
  }, [
    activeRow,
    openingCashInput,
    actualPhysicalInput,
    qrisSettledInput,
    qrisMdrInput,
    qrisPendingInput,
  ]);

  const activeBranchDeposits = useMemo(() => {
    if (!activeRow) return [];
    return verifiedDeposits
      .map((d) => {
        const branchItem = d.items.find((i) => i.branch_id === activeRow.branch_id);
        return branchItem ? { deposit: d, branchAmount: branchItem.amount } : null;
      })
      .filter((x): x is { deposit: CustomBankDeposit; branchAmount: number } => Boolean(x));
  }, [activeRow, verifiedDeposits]);

  const handleSaveOrClose = async (action: 'SAVE_DRAFT' | 'CLOSE') => {
    if (!activeRow || !modalPreview) return;
    if (action === 'CLOSE' && actualPhysicalInput.trim() === '') {
      toast.error('Isi Sisa Fisik Amplop Akhir Bulan terlebih dahulu sebelum mengunci Tutup Buku.');
      return;
    }
    setSaving(true);
    try {
      const { error } = await (supabase as any).rpc('monthly_reconciliation_save', {
        p_branch_id: activeRow.branch_id,
        p_period_month: selectedMonth,
        p_period_year: selectedYear,
        p_opening_cash_balance: Number(modalPreview.opening || 0),
        p_actual_physical_cash:
          actualPhysicalInput.trim() === '' ? null : Number(actualPhysicalInput),
        p_cash_notes: cashNotesInput,
        p_qris_bank_settled: Math.max(0, Number(qrisSettledInput || 0)),
        p_qris_mdr_fee: Math.max(0, Number(qrisMdrInput || 0)),
        p_qris_pending_settlement: Math.max(0, Number(qrisPendingInput || 0)),
        p_qris_notes: qrisNotesInput,
        p_action: action,
      });
      if (error) throw error;

      setActiveRow(null);
      await Promise.all([
        refetchSummary(),
        refetchDeposits(),
        queryClient.invalidateQueries({ queryKey: ['custom-bank-deposits'] }),
      ]);
      toast.success(
        action === 'CLOSE'
          ? `Tutup Buku ${activeRow.branch_name} (${formatPeriodLabel(selectedMonth, selectedYear)}) BERHASIL DIKUNCI (CLOSED).`
          : `Draft rekonsiliasi ${activeRow.branch_name} tersimpan.`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menyimpan tutup buku bulanan.');
    } finally {
      setSaving(false);
    }
  };

  const handleUnlock = async () => {
    if (!activeRow?.reconciliation_id) return;
    setSaving(true);
    try {
      const { error } = await (supabase as any).rpc('monthly_reconciliation_unlock', {
        p_reconciliation_id: activeRow.reconciliation_id,
      });
      if (error) throw error;

      setActiveRow(null);
      await Promise.all([
        refetchSummary(),
        queryClient.invalidateQueries({ queryKey: ['custom-bank-deposits'] }),
      ]);
      toast.success(`Kunci Tutup Buku ${activeRow.branch_name} dibuka kembali (OPEN).`);
    } catch (err: any) {
      toast.error(err?.message || 'Gagal membuka kunci Tutup Buku.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportExcel = async () => {
    if (summaryRows.length === 0) {
      toast.error('Tidak ada data cabang untuk diekspor.');
      return;
    }
    setExporting(true);
    try {
      await exportMonthlyReconciliationToExcel({
        month: selectedMonth,
        year: selectedYear,
        rows: summaryRows,
        verifiedDeposits,
      });
      toast.success('Excel Tutup Buku & Selisih Bulanan (2 Sheet) berhasil diunduh.');
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengekspor Excel.');
    } finally {
      setExporting(false);
    }
  };

  const yearChoices = useMemo(() => {
    const y = now.getFullYear();
    return [y - 1, y, y + 1];
  }, [now]);

  return (
    <div className="space-y-5">
      {/* Header & Period Filter Bar */}
      <Card className="border-slate-200 rounded-2xl bg-white shadow-sm">
        <CardContent className="p-4 flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label className="text-xs font-extrabold uppercase text-slate-500">Bulan Tutup Buku</Label>
              <Select
                value={String(selectedMonth)}
                onValueChange={(v) => setSelectedMonth(Number(v))}
              >
                <SelectTrigger className="h-11 w-[170px] rounded-xl font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MONTH_LABELS_ID.map((m, idx) => (
                    <SelectItem key={m} value={String(idx + 1)}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-extrabold uppercase text-slate-500">Tahun</Label>
              <Select
                value={String(selectedYear)}
                onValueChange={(v) => setSelectedYear(Number(v))}
              >
                <SelectTrigger className="h-11 w-[115px] rounded-xl font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {yearChoices.map((y) => (
                    <SelectItem key={y} value={String(y)}>
                      {y}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void refetchSummary();
                void refetchDeposits();
                void refetchEnvelopeBalance();
              }}
              disabled={isRefetching}
              className="h-11 rounded-xl font-bold"
            >
              <RefreshCw className={`h-4 w-4 mr-1.5 ${isRefetching ? 'animate-spin' : ''}`} />
              Segarkan
            </Button>
          </div>

          <Button
            type="button"
            disabled={exporting || loadingSummary}
            onClick={handleExportExcel}
            className="h-11 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold"
          >
            <FileSpreadsheet className="h-4 w-4 mr-2" />
            {exporting ? 'Menyiapkan Excel...' : 'Export Tutup Buku (.xlsx)'}
          </Button>
        </CardContent>
      </Card>

      {/* 1. KARTU PANTAUAN BERJALAN (REAL-TIME PER CABANG) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-black uppercase tracking-wide text-slate-700 flex items-center gap-2">
            <Wallet className="h-4 w-4 text-blue-600" />
            Pantauan Saldo Kas &amp; QRIS Berjalan — {formatPeriodLabel(selectedMonth, selectedYear)}
          </h3>
          <span className="text-xs text-slate-500">
            Update real-time dari POS, Pengeluaran Laci, Kasbon Laci, &amp; Setoran Verified
          </span>
        </div>

        {/* Ringkasan Kontrol Amplop Pusat (Cabang vs Aktual Masuk BCA) */}
        <Card className="rounded-2xl border-2 border-blue-200 bg-blue-50/50 shadow-sm">
          <CardContent className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <span className="text-xs font-black uppercase tracking-wide text-blue-900 flex items-center gap-1.5">
                <Landmark className="h-4 w-4 text-blue-700" />
                Kontrol Amplop Setoran Pusat ({formatPeriodLabel(selectedMonth, selectedYear)} • Verified)
              </span>
              {envelopeBalance && (
                <Badge className="bg-slate-900 text-white text-xs font-extrabold">
                  Saldo Mengendap di Amplop Saat Ini: {formatRp(envelopeBalance.verified_balance)}
                </Badge>
              )}
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-xl bg-white border border-blue-200 p-2.5">
                <span className="text-slate-500 block">Total Diambil dari Cabang</span>
                <b className="text-sm font-black text-slate-900">
                  {formatRp(monthEnvelopeFlow.totalBranchDeposited)}
                </b>
              </div>
              <div className="rounded-xl bg-white border border-emerald-200 p-2.5">
                <span className="text-slate-500 block">Aktual Masuk Rekening BCA</span>
                <b className="text-sm font-black text-emerald-800">
                  {formatRp(monthEnvelopeFlow.totalActualBankIn)}
                </b>
              </div>
              <div className="rounded-xl bg-white border border-rose-200 p-2.5">
                <span className="text-slate-500 block">Dipakai dari Amplop (Kasbon/dll)</span>
                <b className="text-sm font-black text-rose-700">
                  {formatRp(monthEnvelopeFlow.totalEnvelopeUsed)}
                </b>
                {monthEnvelopeFlow.totalKasbonUsed > 0 && (
                  <span className="block text-[10px] text-rose-600 font-bold">
                    Kasbon: {formatRp(monthEnvelopeFlow.totalKasbonUsed)}
                  </span>
                )}
              </div>
              <div className="rounded-xl bg-white border border-amber-300 p-2.5">
                <span className="text-slate-500 block">Selisih Amplop Bulan Ini</span>
                <b className="text-sm font-black text-amber-900">
                  {monthEnvelopeFlow.netMonthEnvelopeDelta >= 0 ? '+' : '-'}
                  {formatRp(Math.abs(monthEnvelopeFlow.netMonthEnvelopeDelta))}
                </b>
                <span className="block text-[10px] text-slate-500">
                  Cabang = BCA + Dipakai + Selisih
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {summaryRows.map((row) => {
            const shortName = row.branch_name.replace('Laundry Pro 88 - ', '');
            return (
              <Card
                key={row.branch_id}
                className={`rounded-2xl border-2 shadow-sm ${
                  row.status === 'CLOSED'
                    ? 'border-emerald-300 bg-emerald-50/30'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge className="bg-slate-900 text-white font-mono text-xs">
                        {row.branch_code || 'CAB'}
                      </Badge>
                      <span className="font-black text-slate-900">{shortName}</span>
                    </div>
                    <Badge
                      variant="outline"
                      className={
                        row.status === 'CLOSED'
                          ? 'bg-emerald-100 text-emerald-900 border-emerald-300 font-extrabold'
                          : 'bg-amber-50 text-amber-800 border-amber-300 font-bold'
                      }
                    >
                      {row.status === 'CLOSED' ? 'CLOSED' : 'OPEN'}
                    </Badge>
                  </div>

                  <div className="rounded-xl bg-blue-50/70 border border-blue-200 p-3">
                    <div className="text-[11px] font-bold uppercase text-blue-800">
                      Sisa Tunai Seharusnya di Cabang
                    </div>
                    <div className="text-2xl font-black text-blue-950 mt-0.5">
                      {formatRp(row.expected_remaining_cash)}
                    </div>
                    <div className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                      <span>Saldo Awal: <b>{formatRp(row.opening_cash_balance)}</b></span>
                      <span>Tunai POS: <b className="text-emerald-700">+{formatRp(row.pos_cash_in_snapshot)}</b></span>
                      <span>Keluar Laci: <b className="text-rose-700">-{formatRp(row.drawer_expenses_snapshot)}</b></span>
                      <span>Kasbon Laci: <b className="text-rose-700">-{formatRp(row.drawer_kasbon_snapshot)}</b></span>
                      <span className="col-span-2">
                        Setoran Verified: <b className="text-blue-700">-{formatRp(row.verified_deposits_snapshot)}</b>
                        {row.pending_deposits_amount > 0 && (
                          <span className="ml-1 text-amber-700">
                            (Pending: {formatRp(row.pending_deposits_amount)})
                          </span>
                        )}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-xl bg-purple-50/70 border border-purple-200 p-3 flex items-center justify-between">
                    <div>
                      <div className="text-[11px] font-bold uppercase text-purple-800 flex items-center gap-1">
                        <QrCode className="h-3.5 w-3.5" /> Total QRIS POS Bulan Ini
                      </div>
                      <div className="text-lg font-black text-purple-950">
                        {formatRp(row.pos_qris_in_snapshot)}
                      </div>
                    </div>
                    <Badge variant="outline" className="bg-white border-purple-300 text-purple-800 font-bold text-xs">
                      {row.qris_tx_count_snapshot} tx
                    </Badge>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* 2. TABEL TUTUP BUKU AKHIR BULAN (1 LAYAR OWNER & BUNA) */}
      <Card className="border-slate-200 rounded-2xl overflow-hidden shadow-sm bg-white">
        <CardHeader className="bg-slate-50/80 border-b pb-3">
          <CardTitle className="text-base font-black text-slate-900 flex items-center gap-2">
            <Calculator className="h-5 w-5 text-emerald-700" />
            Tutup Buku &amp; Deteksi Selisih Bulanan — {formatPeriodLabel(selectedMonth, selectedYear)}
          </CardTitle>
          <CardDescription>
            Hijau = Klop (Rp 0) • Merah = Kurang / Minus • Kuning = Lebih / Plus. Setelah dikunci (<strong>CLOSED</strong>), setoran mundur ke bulan ini otomatis diblokir.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loadingSummary ? (
            <div className="p-10 text-center text-slate-500 text-sm">Memuat kalkulasi tutup buku...</div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50">
                    <TableHead className="font-extrabold">Cabang</TableHead>
                    <TableHead className="text-right font-extrabold">Saldo Tunai Seharusnya</TableHead>
                    <TableHead className="text-right font-extrabold">Fisik Sisa Amplop</TableHead>
                    <TableHead className="text-center font-extrabold">Selisih Tunai</TableHead>
                    <TableHead className="text-right font-extrabold">QRIS POS</TableHead>
                    <TableHead className="text-right font-extrabold">Cair + MDR + Pending</TableHead>
                    <TableHead className="text-center font-extrabold">Selisih QRIS</TableHead>
                    <TableHead className="text-center font-extrabold">Status</TableHead>
                    <TableHead className="text-right font-extrabold">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {summaryRows.map((row) => {
                    const qrisAccounted =
                      row.qris_bank_settled + row.qris_mdr_fee + row.qris_pending_settlement;
                    return (
                      <TableRow key={row.branch_id} className="hover:bg-slate-50/80">
                        <TableCell>
                          <div className="font-extrabold text-slate-900">
                            {row.branch_name.replace('Laundry Pro 88 - ', '')}
                          </div>
                          <div className="text-xs text-slate-500 font-mono">{row.branch_code}</div>
                        </TableCell>
                        <TableCell className="text-right font-bold text-slate-900">
                          {formatRp(row.expected_remaining_cash)}
                        </TableCell>
                        <TableCell className="text-right font-bold">
                          {row.actual_physical_cash !== null
                            ? formatRp(row.actual_physical_cash)
                            : <span className="text-slate-400 font-normal">Belum diisi</span>}
                        </TableCell>
                        <TableCell className="text-center">
                          {renderVarianceBadge(row.cash_variance)}
                        </TableCell>
                        <TableCell className="text-right font-bold text-purple-900">
                          {formatRp(row.pos_qris_in_snapshot)}
                        </TableCell>
                        <TableCell className="text-right font-semibold text-slate-700">
                          {formatRp(qrisAccounted)}
                        </TableCell>
                        <TableCell className="text-center">
                          {renderVarianceBadge(row.qris_variance)}
                        </TableCell>
                        <TableCell className="text-center">
                          <Badge
                            variant="outline"
                            className={
                              row.status === 'CLOSED'
                                ? 'bg-emerald-100 text-emerald-900 border-emerald-300 font-extrabold'
                                : 'bg-amber-50 text-amber-800 border-amber-300 font-bold'
                            }
                          >
                            {row.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => openBranchModal(row)}
                            className={`h-9 rounded-xl font-bold ${
                              row.status === 'CLOSED'
                                ? 'bg-slate-800 hover:bg-slate-900 text-white'
                                : 'bg-blue-700 hover:bg-blue-800 text-white'
                            }`}
                          >
                            {row.status === 'CLOSED' ? 'Lihat / Buka Kunci' : 'Hitung / Tutup Buku'}
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. DRAWER / MODAL HITUNG & TUTUP BUKU PER CABANG */}
      <Dialog open={activeRow !== null} onOpenChange={(o) => !o && setActiveRow(null)}>
        <DialogContent className="rounded-2xl max-w-3xl max-h-[90vh] overflow-y-auto">
          {activeRow && modalPreview && (
            <>
              <DialogHeader>
                <DialogTitle className="font-black text-lg flex flex-wrap items-center gap-2">
                  <Building2 className="h-5 w-5 text-blue-700" />
                  <span>
                    Tutup Buku {activeRow.branch_name} — {formatPeriodLabel(selectedMonth, selectedYear)}
                  </span>
                  <Badge
                    variant="outline"
                    className={
                      activeRow.status === 'CLOSED'
                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300 font-extrabold'
                        : 'bg-amber-50 text-amber-800 border-amber-300 font-bold'
                    }
                  >
                    {activeRow.status}
                  </Badge>
                </DialogTitle>
                <DialogDescription>
                  Audit otomatis Tunai &amp; QRIS periode tgl 1–akhir bulan.
                  {activeRow.closed_at && (
                    <span className="block text-emerald-700 font-bold mt-1">
                      Dikunci oleh {activeRow.closed_by_name} pada {formatUploadTimeWib(activeRow.closed_at)} WIB
                    </span>
                  )}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-5">
                {/* BLOK A: TUNAI */}
                <div className="rounded-2xl border-2 border-blue-200 bg-blue-50/30 p-4 space-y-3.5">
                  <div className="flex items-center justify-between">
                    <h4 className="font-black text-blue-950 flex items-center gap-2">
                      <Landmark className="h-4 w-4 text-blue-700" />
                      1. Rekonsiliasi Kas Tunai
                    </h4>
                    {renderVarianceBadge(modalPreview.cashVar)}
                  </div>

                  {activeRow.pending_deposits_amount > 0 && activeRow.status === 'OPEN' && (
                    <div className="rounded-xl bg-amber-50 border border-amber-300 p-2.5 text-xs text-amber-900 flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                      <span>
                        Masih ada setoran bank berstatus <strong>Menunggu Verifikasi</strong> sebesar{' '}
                        <strong>{formatRp(activeRow.pending_deposits_amount)}</strong> pada bulan ini. Verifikasi dulu agar masuk perhitungan!
                      </span>
                    </div>
                  )}

                  {/* Audit formula breakdown */}
                  <div className="bg-white rounded-xl border border-blue-100 p-3 space-y-2 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <span className="font-bold text-slate-700">Saldo Awal Amplop</span>
                        <div className="text-[11px] text-slate-500">
                          {activeRow.has_prev_month_balance
                            ? 'Otomatis ditarik dari Fisik Sisa Amplop bulan sebelumnya'
                            : 'Bulan pertama: bisa diisi manual oleh Owner'}
                        </div>
                      </div>
                      {activeRow.status === 'OPEN' && !activeRow.has_prev_month_balance ? (
                        <Input
                          type="number"
                          value={openingCashInput}
                          onChange={(e) => setOpeningCashInput(e.target.value)}
                          className="h-9 w-40 text-right font-bold rounded-lg"
                        />
                      ) : (
                        <span className="font-extrabold text-slate-900">
                          {formatRp(modalPreview.opening)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-emerald-800">
                      <span>(+) Pembayaran Tunai POS (tgl 1–akhir bulan, bersih refund)</span>
                      <span className="font-bold">+{formatRp(activeRow.pos_cash_in_snapshot)}</span>
                    </div>
                    <div className="flex items-center justify-between text-rose-700">
                      <span>(−) Pengeluaran Tunai dari Laci Kasir</span>
                      <span className="font-bold">-{formatRp(activeRow.drawer_expenses_snapshot)}</span>
                    </div>
                    <div className="flex items-center justify-between text-rose-700">
                      <span>(−) Kasbon Tunai dari Laci Kasir (non-transfer pusat)</span>
                      <span className="font-bold">-{formatRp(activeRow.drawer_kasbon_snapshot)}</span>
                    </div>
                    <div className="flex items-center justify-between text-blue-800">
                      <span>(−) Setoran Bank Verified ({activeBranchDeposits.length} struk)</span>
                      <span className="font-bold">-{formatRp(activeRow.verified_deposits_snapshot)}</span>
                    </div>
                    <div className="border-t pt-2 flex items-center justify-between font-black text-blue-950 text-base">
                      <span>= Sisa Tunai Seharusnya</span>
                      <span>{formatRp(modalPreview.expectedCash)}</span>
                    </div>
                  </div>

                  {/* List of verified deposits for audit */}
                  {activeBranchDeposits.length > 0 && (
                    <div className="bg-white rounded-xl border p-2.5 space-y-1.5">
                      <div className="text-[11px] font-extrabold uppercase text-slate-500">
                        Daftar Setoran Verified Bulan Ini ({activeBranchDeposits.length})
                      </div>
                      <div className="max-h-36 overflow-y-auto divide-y text-xs">
                        {activeBranchDeposits.map(({ deposit, branchAmount }) => {
                          const backdated = isBackdatedDeposit(deposit.deposit_date, deposit.created_at);
                          return (
                            <div key={deposit.id} className="py-1.5 flex items-center justify-between gap-2">
                              <div>
                                <span className="font-bold text-slate-800">
                                  {formatDateIndoShort(deposit.deposit_date)}
                                </span>
                                <span className="text-slate-500 ml-1.5">
                                  (Diunggah: {formatUploadTimeWib(deposit.created_at)})
                                </span>
                                {backdated && (
                                  <Badge variant="outline" className="ml-1.5 text-[10px] border-amber-300 bg-amber-50 text-amber-800">
                                    Tanggal Mundur
                                  </Badge>
                                )}
                                {deposit.notes && (
                                  <div className="text-[11px] text-slate-500">{deposit.notes}</div>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-extrabold text-emerald-800">
                                  {formatRp(branchAmount)}
                                </span>
                                {deposit.receipt_image_url && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setPreviewPhotoUrl(deposit.receipt_image_url)}
                                    className="h-7 px-2 text-blue-700"
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Physical envelope input */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-extrabold text-slate-800">
                        Sisa Fisik Amplop Akhir Bulan (Rp) *
                      </Label>
                      <Input
                        type="number"
                        min={0}
                        disabled={activeRow.status === 'CLOSED'}
                        value={actualPhysicalInput}
                        onChange={(e) => setActualPhysicalInput(e.target.value)}
                        placeholder="Contoh: 150000"
                        className="h-11 rounded-xl bg-white font-black text-base"
                      />
                      <p className="text-[11px] text-slate-500">
                        Isi sisa uang amplop bulan ini setelah setoran tgl 1 pagi, tanpa mencampur laci tgl 1.
                      </p>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs font-extrabold text-slate-800">
                        Catatan Selisih / Tunai (Opsional)
                      </Label>
                      <Textarea
                        rows={2}
                        disabled={activeRow.status === 'CLOSED'}
                        value={cashNotesInput}
                        onChange={(e) => setCashNotesInput(e.target.value)}
                        placeholder="Contoh: uang lecek/receh Rp150rb lanjut saldo bulan depan"
                        className="rounded-xl bg-white"
                      />
                    </div>
                  </div>
                </div>

                {/* BLOK B: QRIS */}
                <div className="rounded-2xl border-2 border-purple-200 bg-purple-50/30 p-4 space-y-3.5">
                  <div className="flex items-center justify-between">
                    <h4 className="font-black text-purple-950 flex items-center gap-2">
                      <QrCode className="h-4 w-4 text-purple-700" />
                      2. Rekonsiliasi QRIS
                    </h4>
                    {renderVarianceBadge(modalPreview.qrisVar)}
                  </div>

                  <div className="bg-white rounded-xl border border-purple-100 p-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-purple-800">
                        Total Transaksi QRIS POS (tgl 1–akhir bulan)
                      </div>
                      <div className="text-xl font-black text-purple-950">
                        {formatRp(activeRow.pos_qris_in_snapshot)}
                      </div>
                    </div>
                    <Badge variant="outline" className="border-purple-300 text-purple-800 font-extrabold">
                      {activeRow.qris_tx_count_snapshot} transaksi
                    </Badge>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-extrabold text-slate-800">
                        Total Dana QRIS Cair di Bank (Rp)
                      </Label>
                      <Input
                        type="number"
                        min={0}
                        disabled={activeRow.status === 'CLOSED'}
                        value={qrisSettledInput}
                        onChange={(e) => setQrisSettledInput(e.target.value)}
                        className="h-11 rounded-xl bg-white font-bold"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs font-extrabold text-slate-800">
                          Total Potongan MDR (Rp)
                        </Label>
                        {activeRow.status === 'OPEN' && (
                          <button
                            type="button"
                            onClick={() =>
                              setQrisMdrInput(
                                String(estimateQrisMdrFee(activeRow.pos_qris_in_snapshot, 0.7))
                              )
                            }
                            className="text-[11px] font-extrabold text-purple-700 hover:underline flex items-center gap-0.5"
                          >
                            <Sparkles className="h-3 w-3" />
                            Estimasi 0,7%
                          </button>
                        )}
                      </div>
                      <Input
                        type="number"
                        min={0}
                        disabled={activeRow.status === 'CLOSED'}
                        value={qrisMdrInput}
                        onChange={(e) => setQrisMdrInput(e.target.value)}
                        className="h-11 rounded-xl bg-white font-bold"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs font-extrabold text-slate-800">
                        Pending Cair Akhir Bulan (Rp)
                      </Label>
                      <Input
                        type="number"
                        min={0}
                        disabled={activeRow.status === 'CLOSED'}
                        value={qrisPendingInput}
                        onChange={(e) => setQrisPendingInput(e.target.value)}
                        placeholder="QRIS tgl 30/31 belum cair"
                        className="h-11 rounded-xl bg-white font-bold"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between bg-white rounded-xl border border-purple-100 px-3 py-2 text-xs">
                    <span className="text-slate-600">
                      Total Dipertanggungjawabkan (Cair + MDR + Pending):{' '}
                      <strong className="text-slate-900">{formatRp(modalPreview.qrisTotalAccounted)}</strong>
                    </span>
                    <span>
                      Selisih QRIS: {renderVarianceBadge(modalPreview.qrisVar)}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs font-extrabold text-slate-800">
                      Catatan QRIS (Opsional)
                    </Label>
                    <Textarea
                      rows={2}
                      disabled={activeRow.status === 'CLOSED'}
                      value={qrisNotesInput}
                      onChange={(e) => setQrisNotesInput(e.target.value)}
                      placeholder="Contoh: settlement tgl 31 masuk rekening tgl 2 pagi"
                      className="rounded-xl bg-white"
                    />
                  </div>
                </div>
              </div>

              <DialogFooter className="gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setActiveRow(null)}
                  className="rounded-xl"
                >
                  Tutup
                </Button>

                {activeRow.status === 'CLOSED' ? (
                  <Button
                    type="button"
                    disabled={saving}
                    onClick={handleUnlock}
                    className="rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-extrabold"
                  >
                    <Unlock className="h-4 w-4 mr-1.5" />
                    {saving ? 'Membuka...' : 'Buka Kunci (Revisi Darurat)'}
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saving}
                      onClick={() => handleSaveOrClose('SAVE_DRAFT')}
                      className="rounded-xl border-blue-300 text-blue-800 hover:bg-blue-50 font-extrabold"
                    >
                      <Save className="h-4 w-4 mr-1.5" />
                      Simpan Draft
                    </Button>
                    <Button
                      type="button"
                      disabled={saving}
                      onClick={() => handleSaveOrClose('CLOSE')}
                      className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold"
                    >
                      <Lock className="h-4 w-4 mr-1.5" />
                      {saving ? 'Mengunci...' : 'Kunci Tutup Buku (CLOSED)'}
                    </Button>
                  </>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Lightbox Photo Preview */}
      <Dialog open={Boolean(previewPhotoUrl)} onOpenChange={(o) => !o && setPreviewPhotoUrl(null)}>
        <DialogContent className="rounded-2xl max-w-xl">
          <DialogHeader>
            <DialogTitle className="font-black">Foto Struk ATM</DialogTitle>
          </DialogHeader>
          {previewPhotoUrl && (
            <img
              src={previewPhotoUrl}
              alt="Struk ATM Setoran"
              className="w-full max-h-[70vh] object-contain rounded-xl border"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
