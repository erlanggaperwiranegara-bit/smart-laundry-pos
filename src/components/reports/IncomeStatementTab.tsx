import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Copy,
  Edit2,
  FileSpreadsheet,
  Printer,
  RefreshCw,
  RotateCcw,
  TrendingUp,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type {
  MonthlyPnlOverrideRow,
  PnlLineKey,
  PnlTaxMode,
  UnifiedExpenseRow,
  WarehouseTransactionRow,
} from '@/types/warehouse';
import {
  computeIncomeStatement,
  exportIncomeStatementToExcel,
  formatAccountingRp,
  formatMarginLabel,
  type PnlRowComputed,
} from '@/utils/pnlCalculations';
import { formatRp, getBranchCodeByStore, getBranchNameById } from '@/types/laundryPro88';

const MONTH_LABELS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function getCurrentMonthStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function getPreviousMonthStr(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y || 2026, (m || 1) - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthTitle(ym: string): string {
  const [y, m] = ym.split('-');
  const idx = Math.max(0, Math.min(11, Number(m) - 1));
  return `${MONTH_LABELS[idx]} ${y}`;
}

function getMonthBoundsWib(ym: string): {
  startDate: string;
  endDate: string;
  startIso: string;
  endIso: string;
} {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr) || new Date().getFullYear();
  const m = Number(mStr) || new Date().getMonth() + 1;
  const lastDay = new Date(y, m, 0).getDate();
  const mm = String(m).padStart(2, '0');
  const dd = String(lastDay).padStart(2, '0');
  return {
    startDate: `${y}-${mm}-01`,
    endDate: `${y}-${mm}-${dd}`,
    startIso: `${y}-${mm}-01T00:00:00+07:00`,
    endIso: `${y}-${mm}-${dd}T23:59:59+07:00`,
  };
}

export const IncomeStatementTab: React.FC = () => {
  const { userStores } = useStore();
  const queryClient = useQueryClient();

  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonthStr);
  const [selectedStoreId, setSelectedStoreId] = useState<string>('ALL');

  // Edit Line Modal State
  const [editRow, setEditRow] = useState<PnlRowComputed | null>(null);
  const [editAmountInput, setEditAmountInput] = useState<string>('');
  const [editNoteInput, setEditNoteInput] = useState<string>('');
  const [editTaxMode, setEditTaxMode] = useState<PnlTaxMode>('none');
  const [editTaxRateInput, setEditTaxRateInput] = useState<string>('0.5');
  const [savingEdit, setSavingEdit] = useState(false);
  const [copyingDepreciation, setCopyingDepreciation] = useState(false);

  const bounds = useMemo(() => getMonthBoundsWib(selectedMonth), [selectedMonth]);
  const scopeKey = selectedStoreId === 'ALL' ? 'ALL' : selectedStoreId;
  const targetStoreUuid = selectedStoreId === 'ALL' ? null : selectedStoreId;
  const prevMonth = useMemo(() => getPreviousMonthStr(selectedMonth), [selectedMonth]);

  // 1. Auto Sales Revenue (POS non-cancelled orders in selected month & branch)
  const {
    data: salesRevenueAuto = 0,
    isLoading: loadingRev,
    refetch: refetchRev,
  } = useQuery({
    queryKey: ['pnl-data', 'sales-revenue', selectedMonth, selectedStoreId],
    queryFn: async (): Promise<number> => {
      let q = supabase
        .from('orders')
        .select('total_amount, execution_status, store_id, order_date')
        .neq('execution_status', 'cancelled')
        .gte('order_date', bounds.startIso)
        .lte('order_date', bounds.endIso);
      if (selectedStoreId !== 'ALL') {
        q = q.eq('store_id', selectedStoreId);
      }
      const { data, error } = await q;
      if (error) throw error;
      return (data || []).reduce((sum, r) => sum + Number(r.total_amount || 0), 0);
    },
  });

  // 2. Auto COGS (Warehouse OUT unit_price_snapshot, non-VOIDED)
  const { data: warehouseOuts = [], refetch: refetchCogs } = useQuery({
    queryKey: ['pnl-data', 'warehouse-cogs', selectedMonth],
    queryFn: async (): Promise<WarehouseTransactionRow[]> => {
      const { data, error } = await (supabase as any)
        .from('warehouse_transactions')
        .select('*')
        .eq('journal_type', 'OUT')
        .neq('status', 'VOIDED')
        .gte('tx_date', bounds.startDate)
        .lte('tx_date', bounds.endDate);
      if (error) throw error;
      return (data || []) as WarehouseTransactionRow[];
    },
  });

  // 3. Auto OPEX & Fixed Costs (non-VOIDED, excluding WAREHOUSE_PURCHASE)
  const { data: expenses = [], refetch: refetchExp } = useQuery({
    queryKey: ['pnl-data', 'expenses', selectedMonth],
    queryFn: async (): Promise<UnifiedExpenseRow[]> => {
      const { data, error } = await (supabase as any)
        .from('expenses')
        .select('*')
        .neq('status', 'VOIDED')
        .gte('expense_date', bounds.startDate)
        .lte('expense_date', bounds.endDate);
      if (error) throw error;
      return (data || []) as UnifiedExpenseRow[];
    },
  });

  // 4. Non-destructive Owner Manual Overrides
  const { data: overrides = [], refetch: refetchOverrides } = useQuery({
    queryKey: ['pnl-data', 'overrides', scopeKey, selectedMonth],
    queryFn: async (): Promise<MonthlyPnlOverrideRow[]> => {
      const { data, error } = await (supabase as any)
        .from('monthly_pnl_overrides')
        .select('*')
        .eq('scope_key', scopeKey)
        .eq('period_month', selectedMonth)
        .eq('is_active', true);
      if (error) throw error;
      return (data || []) as MonthlyPnlOverrideRow[];
    },
  });

  const statement = useMemo(
    () =>
      computeIncomeStatement({
        salesRevenueAuto,
        warehouseOutTransactions: warehouseOuts,
        expenses,
        overrides,
        selectedStoreId,
      }),
    [salesRevenueAuto, warehouseOuts, expenses, overrides, selectedStoreId]
  );

  const branchLabel =
    selectedStoreId === 'ALL' ? 'Semua Cabang' : getBranchNameById(selectedStoreId);

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['pnl-data'] });
    void refetchRev();
    void refetchCogs();
    void refetchExp();
    void refetchOverrides();
  };

  const openEditDialog = (row: PnlRowComputed) => {
    if (!row.editable) return;
    setEditRow(row);
    setEditAmountInput(String(Math.round(row.effectiveAmount)));
    setEditNoteInput(row.isManual ? row.note : '');
    if (row.key === 'tax') {
      setEditTaxMode(row.taxMode || 'none');
      setEditTaxRateInput(String(row.taxRate ?? 0.5));
    }
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRow) return;

    setSavingEdit(true);
    try {
      const isTax = editRow.key === 'tax';
      const numAmt = Math.max(0, Number(editAmountInput) || 0);
      const numRate = Math.max(0, Number(editTaxRateInput) || 0);

      const { error } = await (supabase as any).rpc('upsert_monthly_pnl_override', {
        p_store_id: targetStoreUuid,
        p_period_month: selectedMonth,
        p_line_key: editRow.key as PnlLineKey,
        p_override_amount: isTax && editTaxMode !== 'manual' ? null : numAmt,
        p_tax_mode: isTax ? editTaxMode : null,
        p_tax_rate: isTax && (editTaxMode === 'pct_revenue' || editTaxMode === 'pct_ebt') ? numRate : null,
        p_note: editNoteInput.trim() || null,
      });

      if (error) throw error;

      toast.success(`Baris "${editRow.label}" berhasil diperbarui (data transaksi asli tetap aman).`);
      setEditRow(null);
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan penyesuaian Laba Rugi');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleResetToAuto = async (lineKey: string, label: string) => {
    setSavingEdit(true);
    try {
      const { error } = await (supabase as any).rpc('reset_monthly_pnl_override', {
        p_store_id: targetStoreUuid,
        p_period_month: selectedMonth,
        p_line_key: lineKey,
      });
      if (error) throw error;
      toast.success(`"${label}" dikembalikan ke perhitungan otomatis POS.`);
      setEditRow(null);
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal reset baris');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCopyLastMonthDepreciation = async () => {
    setCopyingDepreciation(true);
    try {
      const { data, error } = await (supabase as any)
        .from('monthly_pnl_overrides')
        .select('*')
        .eq('scope_key', scopeKey)
        .eq('period_month', prevMonth)
        .eq('line_key', 'opex_depreciation')
        .eq('is_active', true)
        .maybeSingle();

      if (error) throw error;
      if (!data) {
        toast.info(`Belum ada nilai Penyusutan di bulan ${formatMonthTitle(prevMonth)}.`);
        return;
      }

      const prevRow = data as MonthlyPnlOverrideRow;
      const { error: upsertErr } = await (supabase as any).rpc('upsert_monthly_pnl_override', {
        p_store_id: targetStoreUuid,
        p_period_month: selectedMonth,
        p_line_key: 'opex_depreciation',
        p_override_amount: Number(prevRow.override_amount || 0),
        p_tax_mode: null,
        p_tax_rate: null,
        p_note: prevRow.note || `Disalin dari ${formatMonthTitle(prevMonth)}`,
      });
      if (upsertErr) throw upsertErr;

      toast.success(
        `Penyusutan ${formatRp(Number(prevRow.override_amount || 0))} disalin dari ${formatMonthTitle(prevMonth)}.`
      );
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyalin penyusutan bulan lalu');
    } finally {
      setCopyingDepreciation(false);
    }
  };

  const handlePrintPdf = () => {
    const htmlRows = statement.rows
      .map((r) => {
        const bg = r.isFinalNet
          ? 'background:#d1fae5;font-weight:800;'
          : r.isSubtotal
            ? 'background:#f8fafc;font-weight:700;'
            : '';
        const pad = r.isIndented ? 'padding-left:24px;' : '';
        return `<tr style="${bg}">
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;${pad}">${r.label}${r.isManual ? ' [Manual]' : ''}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;">${formatAccountingRp(r.effectiveAmount, Boolean(r.isDeduction))}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:12px;">${r.note}</td>
        </tr>`;
      })
      .join('');

    const w = window.open('', '_blank', 'width=900,height=700');
    if (!w) {
      toast.error('Izinkan popup browser untuk Cetak / Simpan PDF.');
      return;
    }
    w.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Laporan Laba Rugi — ${formatMonthTitle(selectedMonth)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #0f172a; padding: 28px; }
    h1 { font-size: 18px; margin: 0 0 4px 0; }
    p { font-size: 12px; color: #475569; margin: 0 0 18px 0; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { background: #0f172a; color: #ffffff; padding: 9px 10px; text-align: left; }
    th:nth-child(2) { text-align: right; }
  </style>
</head>
<body>
  <h1>LAPORAN LABA RUGI (INCOME STATEMENT) — LAUNDRY PRO 88</h1>
  <p>Periode: <b>${formatMonthTitle(selectedMonth)}</b> &bull; Cabang: <b>${branchLabel}</b></p>
  <table>
    <thead>
      <tr>
        <th style="width:45%;">Keterangan</th>
        <th style="width:20%;">Nominal (Rp)</th>
        <th style="width:35%;">Perhitungan / Catatan</th>
      </tr>
    </thead>
    <tbody>${htmlRows}</tbody>
  </table>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`);
    w.document.close();
  };

  return (
    <div className="space-y-4">
      {/* Filter & Export Toolbar */}
      <Card className="border-slate-200 rounded-2xl bg-white">
        <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-700">
              <Calendar className="h-4 w-4 text-emerald-600" />
              Periode:
            </span>
            <Input
              type="month"
              value={selectedMonth}
              onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
              className="h-9 w-44 font-bold bg-white"
            />

            <div className="flex flex-wrap items-center gap-1.5 ml-1">
              <button
                type="button"
                onClick={() => setSelectedStoreId('ALL')}
                className={`h-9 px-3 rounded-xl text-xs font-extrabold border transition-all ${
                  selectedStoreId === 'ALL'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Semua Cabang
              </button>
              {userStores.map((st) => (
                <button
                  key={st.store_id}
                  type="button"
                  onClick={() => setSelectedStoreId(st.store_id)}
                  className={`h-9 px-3 rounded-xl text-xs font-bold border transition-all ${
                    selectedStoreId === st.store_id
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {getBranchCodeByStore(st.store_id)}
                  {st.is_active === false ? ' (Arsip)' : ''}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={refreshAll} className="h-9 font-bold">
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Segarkan
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handlePrintPdf}
              className="h-9 font-bold border-slate-300"
            >
              <Printer className="h-4 w-4 mr-1.5" />
              Cetak / PDF
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() =>
                void exportIncomeStatementToExcel({
                  periodLabel: formatMonthTitle(selectedMonth),
                  branchLabel,
                  statement,
                })
              }
              className="h-9 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold"
            >
              <FileSpreadsheet className="h-4 w-4 mr-1.5" />
              Export Excel (.xlsx)
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Margin Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Card className="border-slate-200 rounded-2xl bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-bold text-slate-500">Laba Kotor (Gross Profit)</p>
            <p className="text-xl font-black text-slate-900 mt-0.5">{formatRp(statement.grossProfit)}</p>
            <Badge variant="outline" className="mt-1.5 text-[11px] font-bold bg-blue-50 text-blue-800 border-blue-200">
              {formatMarginLabel('Gross Margin', statement.grossMarginPct)}
            </Badge>
          </CardContent>
        </Card>
        <Card className="border-slate-200 rounded-2xl bg-white">
          <CardContent className="p-4">
            <p className="text-xs font-bold text-slate-500">Laba Operasional (EBIT)</p>
            <p className="text-xl font-black text-slate-900 mt-0.5">{formatRp(statement.ebit)}</p>
            <Badge variant="outline" className="mt-1.5 text-[11px] font-bold bg-indigo-50 text-indigo-800 border-indigo-200">
              {formatMarginLabel('Operating Margin', statement.operatingMarginPct)}
            </Badge>
          </CardContent>
        </Card>
        <Card className="border-emerald-300 rounded-2xl bg-emerald-50/70">
          <CardContent className="p-4">
            <p className="text-xs font-extrabold text-emerald-900">Laba Bersih Setelah Pajak (Net Profit)</p>
            <p
              className={`text-xl font-black mt-0.5 ${
                statement.netProfit >= 0 ? 'text-emerald-800' : 'text-rose-700'
              }`}
            >
              {formatRp(statement.netProfit)}
            </p>
            <Badge className="mt-1.5 text-[11px] font-extrabold bg-emerald-700 text-white">
              {formatMarginLabel('Net Margin', statement.netMarginPct)}
            </Badge>
          </CardContent>
        </Card>
      </div>

      {/* 3-Column Income Statement Table */}
      <Card className="border-slate-200 rounded-2xl bg-white overflow-hidden">
        <CardHeader className="pb-3 border-b bg-slate-50/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-emerald-600" />
                Laporan Laba Rugi (Income Statement) — {formatMonthTitle(selectedMonth)} ({branchLabel})
              </CardTitle>
              <CardDescription>
                Klik langsung pada baris non-subtotal untuk mengedit nominal / catatan secara
                non-destruktif (tidak mengubah data transaksi asli POS/Gudang).
              </CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={copyingDepreciation}
              onClick={() => void handleCopyLastMonthDepreciation()}
              className="h-9 text-xs font-bold border-indigo-300 text-indigo-900 bg-white hover:bg-indigo-50"
            >
              <Copy className="h-3.5 w-3.5 mr-1.5" />
              {copyingDepreciation ? 'Menyalin...' : 'Salin Penyusutan Bulan Lalu'}
            </Button>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {loadingRev ? (
            <p className="py-10 text-center text-sm text-slate-500">
              Menghitung Laporan Laba Rugi...
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-900 hover:bg-slate-900">
                    <TableHead className="text-white font-extrabold w-[44%]">Keterangan</TableHead>
                    <TableHead className="text-white font-extrabold text-right w-[20%]">
                      Nominal (Rp)
                    </TableHead>
                    <TableHead className="text-white font-extrabold w-[36%]">
                      Perhitungan / Catatan
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {statement.rows.map((row) => (
                    <React.Fragment key={row.key}>
                      {row.key === 'opex_salary' && (
                        <TableRow className="bg-slate-50/80 hover:bg-slate-50/80">
                          <TableCell
                            colSpan={3}
                            className="text-xs font-extrabold uppercase tracking-wider text-slate-600 py-2"
                          >
                            Beban Operasional (OPEX):
                          </TableCell>
                        </TableRow>
                      )}
                      <TableRow
                        onClick={() => row.editable && openEditDialog(row)}
                        className={
                          row.isFinalNet
                            ? 'bg-emerald-100/80 hover:bg-emerald-100 border-t-2 border-emerald-400'
                            : row.isSubtotal
                              ? 'bg-slate-100/80 hover:bg-slate-100 border-t border-slate-300'
                              : row.editable
                                ? 'cursor-pointer hover:bg-blue-50/60 transition-colors'
                                : ''
                        }
                      >
                        <TableCell
                          className={`text-sm ${
                            row.isFinalNet
                              ? 'font-black text-emerald-950'
                              : row.isSubtotal
                                ? 'font-extrabold text-slate-900'
                                : 'font-semibold text-slate-800'
                          } ${row.isIndented ? 'pl-8' : ''}`}
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{row.label}</span>
                            {row.isManual && (
                              <Badge className="bg-amber-100 text-amber-950 border border-amber-400 text-[10px] font-extrabold">
                                Manual
                              </Badge>
                            )}
                            {row.editable && (
                              <Edit2 className="h-3 w-3 text-slate-400 inline-block" />
                            )}
                          </div>
                        </TableCell>
                        <TableCell
                          className={`text-right font-mono text-sm whitespace-nowrap ${
                            row.isFinalNet
                              ? statement.netProfit >= 0
                                ? 'font-black text-emerald-900 text-base'
                                : 'font-black text-rose-700 text-base'
                              : row.isSubtotal
                                ? 'font-extrabold text-slate-900'
                                : row.isDeduction && row.effectiveAmount > 0
                                  ? 'font-bold text-rose-700'
                                  : 'font-bold text-slate-900'
                          }`}
                        >
                          {formatAccountingRp(row.effectiveAmount, Boolean(row.isDeduction))}
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">
                          <span
                            className={
                              row.isFinalNet
                                ? 'font-extrabold text-emerald-900'
                                : row.isSubtotal
                                  ? 'font-bold text-slate-800'
                                  : ''
                            }
                          >
                            {row.note}
                          </span>
                        </TableCell>
                      </TableRow>
                    </React.Fragment>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Non-Destructive Line Edit Modal */}
      <Dialog open={!!editRow} onOpenChange={(o) => !o && setEditRow(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Edit2 className="h-4 w-4 text-blue-600" />
              Edit Baris Laba Rugi
            </DialogTitle>
            <DialogDescription>
              {editRow?.label} • {formatMonthTitle(selectedMonth)} ({branchLabel}). Nilai otomatis
              POS: <b>{formatRp(editRow?.autoAmount ?? 0)}</b>.
            </DialogDescription>
          </DialogHeader>

          {editRow && (
            <form onSubmit={handleSaveOverride} className="space-y-4 py-1">
              {editRow.key === 'tax' ? (
                <div className="space-y-3">
                  <Label className="text-xs font-bold">Mode Perhitungan Pajak</Label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: 'none', label: 'Tanpa Pajak (Rp 0)' },
                        { id: 'pct_revenue', label: '% dari Omzet' },
                        { id: 'pct_ebt', label: '% dari EBT' },
                        { id: 'manual', label: 'Nominal Rp Manual' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setEditTaxMode(m.id)}
                        className={`h-10 rounded-xl border text-xs font-bold px-2 ${
                          editTaxMode === m.id
                            ? 'bg-blue-600 text-white border-blue-700'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  {(editTaxMode === 'pct_revenue' || editTaxMode === 'pct_ebt') && (
                    <div className="space-y-1">
                      <Label className="text-xs font-bold">Tarif Pajak (%)</Label>
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        step="0.1"
                        value={editTaxRateInput}
                        onChange={(e) => setEditTaxRateInput(e.target.value)}
                        className="h-11 font-extrabold"
                      />
                    </div>
                  )}

                  {editTaxMode === 'manual' && (
                    <div className="space-y-1">
                      <Label className="text-xs font-bold">Nominal Pajak Manual (Rp)</Label>
                      <Input
                        type="number"
                        min={0}
                        value={editAmountInput}
                        onChange={(e) => setEditAmountInput(e.target.value)}
                        className="h-11 font-extrabold"
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-1">
                  <Label className="text-xs font-bold">Nominal Penyesuaian (Rp) *</Label>
                  <Input
                    type="number"
                    min={0}
                    value={editAmountInput}
                    onChange={(e) => setEditAmountInput(e.target.value)}
                    className="h-11 text-lg font-extrabold"
                    required
                  />
                </div>
              )}

              <div className="space-y-1">
                <Label className="text-xs font-bold">Perhitungan / Catatan (Opsional)</Label>
                <Textarea
                  rows={2}
                  value={editNoteInput}
                  onChange={(e) => setEditNoteInput(e.target.value)}
                  placeholder={editRow.defaultNote}
                  className="text-sm"
                />
              </div>

              <DialogFooter className="flex flex-wrap justify-between gap-2 pt-2">
                {editRow.isManual && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={savingEdit}
                    onClick={() => void handleResetToAuto(editRow.key, editRow.label)}
                    className="border-amber-400 text-amber-900 hover:bg-amber-50 font-bold text-xs"
                  >
                    <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                    Reset ke Otomatis POS
                  </Button>
                )}
                <div className="flex items-center gap-2 ml-auto">
                  <Button type="button" variant="outline" onClick={() => setEditRow(null)}>
                    Batal
                  </Button>
                  <Button
                    type="submit"
                    disabled={savingEdit}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold"
                  >
                    {savingEdit ? 'Menyimpan...' : 'Simpan Penyesuaian'}
                  </Button>
                </div>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
