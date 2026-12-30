import React, { useMemo, useState } from 'react';
import {
  Ban,
  Banknote,
  BarChart3,
  Building2,
  Calendar,
  ClipboardCheck,
  CreditCard,
  Edit2,
  Eye,
  FileSpreadsheet,
  QrCode,
  Receipt,
  RefreshCw,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useStore } from '@/contexts/StoreContext';
import { useAuth } from '@/contexts/AuthContext';
import { usePageTitle } from '@/hooks/usePageTitle';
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
  exportFinancialResumeToExcel,
  type FinancialMonthlyBucket,
} from '@/utils/excelExport';
import { IroningProductivityReport } from '@/components/reports/IroningProductivityReport';
import { OwnerProductionCommissionTab } from '@/components/reports/OwnerProductionCommissionTab';
import { OwnerPayrollTab } from '@/components/reports/OwnerPayrollTab';
import { MonthlyReconciliationTab } from '@/components/reconciliation/MonthlyReconciliationTab';
import { DailyShiftClosingsTab } from '@/components/reports/DailyShiftClosingsTab';
import { UnifiedExpensesTab } from '@/components/reports/UnifiedExpensesTab';
import { IncomeStatementTab } from '@/components/reports/IncomeStatementTab';
import {
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_FUNDING_LABELS,
  formatRp,
  getBranchCodeByStore,
  getBranchNameById,
  getExpenseCategoryDisplay,
  isOwnerRole,
  type ExpenseCategory88,
  type ExpenseFundingSource,
  type ExpenseRecord88,
} from '@/types/laundryPro88';

type PeriodPreset = '1m' | '6m' | '1y' | '5y' | 'custom';

const PERIOD_OPTIONS: Array<{ value: PeriodPreset; label: string }> = [
  { value: '1m', label: '1 Bulan' },
  { value: '6m', label: '6 Bulan' },
  { value: '1y', label: '1 Tahun' },
  { value: '5y', label: '5 Tahun' },
  { value: 'custom', label: 'Custom Date' },
];

const MONTH_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

function formatMonthKeyLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  const idx = Math.max(0, Math.min(11, Number(m) - 1));
  return `${MONTH_SHORT_ID[idx]} ${y}`;
}

function toLocalDateStr(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function computeDateWindow(
  preset: PeriodPreset,
  customStart: string,
  customEnd: string
): { startDate: string; endDate: string; startMonth: string; endMonth: string; label: string } {
  const now = new Date();
  const endDate = preset === 'custom' && customEnd ? customEnd : toLocalDateStr(now);

  let startObj: Date;
  if (preset === 'custom' && customStart) {
    startObj = new Date(`${customStart}T00:00:00`);
  } else if (preset === '1m') {
    startObj = new Date(now.getFullYear(), now.getMonth(), 1);
  } else if (preset === '6m') {
    startObj = new Date(now.getFullYear(), now.getMonth() - 5, 1);
  } else if (preset === '1y') {
    startObj = new Date(now.getFullYear(), now.getMonth() - 11, 1);
  } else {
    // 5 years (60 months)
    startObj = new Date(now.getFullYear(), now.getMonth() - 59, 1);
  }

  const startDate = preset === 'custom' && customStart ? customStart : toLocalDateStr(startObj);
  const startMonth = `${startDate.slice(0, 7)}-01`;
  const endMonth = `${endDate.slice(0, 7)}-01`;

  const presetLabel =
    preset === 'custom'
      ? `${startDate} s/d ${endDate}`
      : `${PERIOD_OPTIONS.find((p) => p.value === preset)?.label} (${startDate} s/d ${endDate})`;

  return { startDate, endDate, startMonth, endMonth, label: presetLabel };
}

interface MonthlyViewRow {
  store_id: string;
  month_start: string;
  cash_revenue: number;
  edc_revenue: number;
  qris_revenue: number;
  transfer_revenue: number;
  total_revenue: number;
  gross_revenue?: number;
  cash_refunds?: number;
  non_cash_refunds?: number;
  total_refunds?: number;
  refund_count?: number;
  exp_detergent: number;
  exp_plastic: number;
  exp_gas: number;
  exp_electricity: number;
  exp_kasbon?: number;
  exp_other: number;
  exp_cash_drawer: number;
  exp_owner_transfer: number;
  total_expenses: number;
  net_cash_flow: number;
}

export const RevenueReportPage: React.FC = () => {
  usePageTitle('Laporan & Keuangan — Laundry Pro 88');
  const { userStores } = useStore();
  const { appRole } = useAuth();
  const queryClient = useQueryClient();

  const isOwner = isOwnerRole(appRole);
  const canCorrectExpense = isOwner;

  const [activeReportTab, setActiveReportTab] = useState<
    'financial' | 'daily_shifts' | 'unified_expenses' | 'pnl' | 'ironing' | 'production_commission' | 'payroll' | 'monthly_closing'
  >('financial');
  const [voidExpenseTarget, setVoidExpenseTarget] = useState<ExpenseRecord88 | null>(null);
  const [voidExpenseReason, setVoidExpenseReason] = useState('');
  const [savingVoidExpense, setSavingVoidExpense] = useState(false);
  const [selectedBranch, setSelectedBranch] = useState<string>('ALL');
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('1y');
  const [customStart, setCustomStart] = useState<string>(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 2);
    return toLocalDateStr(d);
  });
  const [customEnd, setCustomEnd] = useState<string>(() => toLocalDateStr(new Date()));
  const [chartGrouping, setChartGrouping] = useState<'monthly' | 'yearly'>('monthly');
  const [exporting, setExporting] = useState(false);

  // Lightbox, Kasbon Detail & Correction modal
  const [previewPhoto, setPreviewPhoto] = useState<{ url: string; title: string } | null>(null);
  const [selectedKasbonEmployee, setSelectedKasbonEmployee] = useState<{
    employeeName: string;
    totalAmount: number;
    records: ExpenseRecord88[];
  } | null>(null);
  const [editingExpense, setEditingExpense] = useState<ExpenseRecord88 | null>(null);
  const [editCategory, setEditCategory] = useState<ExpenseCategory88>('other');
  const [editCustomCategory, setEditCustomCategory] = useState('');
  const [editEmployeeName, setEditEmployeeName] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editFunding, setEditFunding] = useState<ExpenseFundingSource>('cash_drawer');
  const [editDate, setEditDate] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const activeStoresOnly = useMemo(
    () => userStores.filter((s) => s.is_active !== false),
    [userStores]
  );
  const archivedStoresOnly = useMemo(
    () => userStores.filter((s) => s.is_active === false),
    [userStores]
  );

  const targetStoreIds = useMemo(() => {
    if (!isOwner || userStores.length <= 1) {
      return userStores.map((s) => s.store_id);
    }
    if (selectedBranch === 'ALL') {
      return userStores.map((s) => s.store_id);
    }
    if (selectedBranch === 'ACTIVE_ONLY') {
      return activeStoresOnly.map((s) => s.store_id);
    }
    return [selectedBranch];
  }, [isOwner, selectedBranch, userStores, activeStoresOnly]);

  const storeNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    userStores.forEach((s) => {
      map[s.store_id] = s.store_name;
    });
    return map;
  }, [userStores]);

  const dateWindow = useMemo(
    () => computeDateWindow(periodPreset, customStart, customEnd),
    [periodPreset, customStart, customEnd]
  );

  // 1. Optimized Monthly Financial Aggregation Query (fast up to 5+ years!)
  const {
    data: monthlyViewRows = [],
    isLoading: loadingMonthly,
    refetch: refetchMonthly,
    isRefetching,
  } = useQuery({
    queryKey: [
      'financial-report',
      'monthly-summary',
      targetStoreIds,
      dateWindow.startMonth,
      dateWindow.endMonth,
    ],
    enabled: targetStoreIds.length > 0,
    queryFn: async (): Promise<MonthlyViewRow[]> => {
      const { data, error } = await (supabase as any)
        .from('v_monthly_financial_summary')
        .select('*')
        .in('store_id', targetStoreIds)
        .gte('month_start', dateWindow.startMonth)
        .lte('month_start', dateWindow.endMonth)
        .order('month_start', { ascending: true });

      if (error) throw error;
      return (data || []) as MonthlyViewRow[];
    },
  });

  // 2. Detailed Expenses Query for the selected date window & branches
  const {
    data: detailedExpenses = [],
    isLoading: loadingExpenses,
    refetch: refetchExpenses,
  } = useQuery({
    queryKey: [
      'financial-report',
      'expenses-detail',
      targetStoreIds,
      dateWindow.startDate,
      dateWindow.endDate,
    ],
    enabled: targetStoreIds.length > 0,
    queryFn: async (): Promise<ExpenseRecord88[]> => {
      const { data, error } = await (supabase as any)
        .from('expenses')
        .select('*')
        .in('store_id', targetStoreIds)
        .gte('expense_date', dateWindow.startDate)
        .lte('expense_date', dateWindow.endDate)
        .order('expense_date', { ascending: false });

      if (error) throw error;
      return (data || []) as ExpenseRecord88[];
    },
  });

  // Merge multi-branch rows into unified chronological monthly buckets
  const monthlyBuckets: FinancialMonthlyBucket[] = useMemo(() => {
    const map = new Map<string, FinancialMonthlyBucket>();

    for (const row of monthlyViewRows) {
      const monthKey = String(row.month_start || '').slice(0, 7);
      if (!monthKey) continue;
      let bucket = map.get(monthKey);
      if (!bucket) {
        bucket = {
          monthKey,
          monthLabel: formatMonthKeyLabel(monthKey),
          cashRevenue: 0,
          edcRevenue: 0,
          qrisRevenue: 0,
          transferRevenue: 0,
          totalRevenue: 0,
          grossRevenue: 0,
          totalRefunds: 0,
          cashRefunds: 0,
          nonCashRefunds: 0,
          expDetergent: 0,
          expPlastic: 0,
          expGas: 0,
          expElectricity: 0,
          expKasbon: 0,
          expOther: 0,
          expCashDrawer: 0,
          expOwnerTransfer: 0,
          totalExpenses: 0,
          netCashFlow: 0,
        };
        map.set(monthKey, bucket);
      }
      const rowNetRev = Number(row.total_revenue || 0);
      const rowRefunds = Number(row.total_refunds || 0);
      const rowGrossRev =
        row.gross_revenue !== undefined && row.gross_revenue !== null
          ? Number(row.gross_revenue)
          : rowNetRev + rowRefunds;
      bucket.cashRevenue += Number(row.cash_revenue || 0);
      bucket.edcRevenue += Number(row.edc_revenue || 0);
      bucket.qrisRevenue += Number(row.qris_revenue || 0);
      bucket.transferRevenue += Number(row.transfer_revenue || 0);
      bucket.totalRevenue += rowNetRev;
      bucket.grossRevenue = (bucket.grossRevenue || 0) + rowGrossRev;
      bucket.totalRefunds = (bucket.totalRefunds || 0) + rowRefunds;
      bucket.cashRefunds = (bucket.cashRefunds || 0) + Number(row.cash_refunds || 0);
      bucket.nonCashRefunds = (bucket.nonCashRefunds || 0) + Number(row.non_cash_refunds || 0);
      bucket.expDetergent += Number(row.exp_detergent || 0);
      bucket.expPlastic += Number(row.exp_plastic || 0);
      bucket.expGas += Number(row.exp_gas || 0);
      bucket.expElectricity += Number(row.exp_electricity || 0);
      bucket.expKasbon += Number(row.exp_kasbon || 0);
      bucket.expOther += Number(row.exp_other || 0);
      bucket.expCashDrawer += Number(row.exp_cash_drawer || 0);
      bucket.expOwnerTransfer += Number(row.exp_owner_transfer || 0);
      bucket.totalExpenses += Number(row.total_expenses || 0);
      bucket.netCashFlow = bucket.totalRevenue - bucket.totalExpenses;
    }

    return Array.from(map.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  }, [monthlyViewRows]);

  const totals = useMemo(() => {
    return monthlyBuckets.reduce(
      (acc, m) => ({
        cashRevenue: acc.cashRevenue + m.cashRevenue,
        edcRevenue: acc.edcRevenue + m.edcRevenue,
        qrisRevenue: acc.qrisRevenue + m.qrisRevenue,
        transferRevenue: acc.transferRevenue + m.transferRevenue,
        totalRevenue: acc.totalRevenue + m.totalRevenue,
        grossRevenue: acc.grossRevenue + (m.grossRevenue ?? m.totalRevenue),
        totalRefunds: acc.totalRefunds + (m.totalRefunds || 0),
        cashRefunds: acc.cashRefunds + (m.cashRefunds || 0),
        nonCashRefunds: acc.nonCashRefunds + (m.nonCashRefunds || 0),
        expDetergent: acc.expDetergent + m.expDetergent,
        expPlastic: acc.expPlastic + m.expPlastic,
        expGas: acc.expGas + m.expGas,
        expElectricity: acc.expElectricity + m.expElectricity,
        expKasbon: acc.expKasbon + m.expKasbon,
        expOther: acc.expOther + m.expOther,
        expCashDrawer: acc.expCashDrawer + m.expCashDrawer,
        expOwnerTransfer: acc.expOwnerTransfer + m.expOwnerTransfer,
        totalExpenses: acc.totalExpenses + m.totalExpenses,
        netCashFlow: acc.netCashFlow + m.netCashFlow,
      }),
      {
        cashRevenue: 0,
        edcRevenue: 0,
        qrisRevenue: 0,
        transferRevenue: 0,
        totalRevenue: 0,
        grossRevenue: 0,
        totalRefunds: 0,
        cashRefunds: 0,
        nonCashRefunds: 0,
        expDetergent: 0,
        expPlastic: 0,
        expGas: 0,
        expElectricity: 0,
        expKasbon: 0,
        expOther: 0,
        expCashDrawer: 0,
        expOwnerTransfer: 0,
        totalExpenses: 0,
        netCashFlow: 0,
      }
    );
  }, [monthlyBuckets]);

  const chartData = useMemo(() => {
    if (chartGrouping === 'yearly' && periodPreset === '5y') {
      const yearMap = new Map<string, { label: string; Omzet: number; Pengeluaran: number; KasBersih: number }>();
      for (const m of monthlyBuckets) {
        const year = m.monthKey.slice(0, 4);
        const cur = yearMap.get(year) || { label: year, Omzet: 0, Pengeluaran: 0, KasBersih: 0 };
        cur.Omzet += m.totalRevenue;
        cur.Pengeluaran += m.totalExpenses;
        cur.KasBersih += m.netCashFlow;
        yearMap.set(year, cur);
      }
      return Array.from(yearMap.values());
    }

    return monthlyBuckets.map((m) => ({
      label: m.monthLabel,
      Omzet: m.totalRevenue,
      Pengeluaran: m.totalExpenses,
      KasBersih: m.netCashFlow,
    }));
  }, [chartGrouping, monthlyBuckets, periodPreset]);

  const netMarginPct =
    totals.totalRevenue > 0 ? Math.round((totals.netCashFlow / totals.totalRevenue) * 100) : 0;

  const branchLabel =
    isOwner && selectedBranch === 'ALL'
      ? `Semua ${userStores.length} Cabang`
      : storeNameMap[targetStoreIds[0]] || getBranchNameById(targetStoreIds[0]);

  const kasbonSummaryByEmployee = useMemo(() => {
    const map = new Map<
      string,
      {
        employeeName: string;
        count: number;
        totalAmount: number;
        records: ExpenseRecord88[];
      }
    >();

    detailedExpenses
      .filter((e) => e.category === 'kasbon')
      .forEach((exp) => {
        const display = (exp.employee_name || 'Tanpa Nama Karyawan').trim();
        const key = display.toLowerCase();
        const cur = map.get(key) || {
          employeeName: display,
          count: 0,
          totalAmount: 0,
          records: [],
        };
        cur.count += 1;
        cur.totalAmount += Number(exp.amount || 0);
        cur.records.push(exp);
        map.set(key, cur);
      });

    return Array.from(map.values()).sort((a, b) => b.totalAmount - a.totalAmount);
  }, [detailedExpenses]);

  const totalKasbonPeriod = useMemo(
    () => kasbonSummaryByEmployee.reduce((sum, r) => sum + r.totalAmount, 0),
    [kasbonSummaryByEmployee]
  );

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      await exportFinancialResumeToExcel({
        periodLabel: dateWindow.label,
        branchLabel,
        totals,
        monthlyBuckets,
        expenses: detailedExpenses,
        kasbonSummary: kasbonSummaryByEmployee.map((k) => ({
          employeeName: k.employeeName,
          count: k.count,
          totalAmount: k.totalAmount,
          datesLabel: k.records.map((r) => r.expense_date).join(', '),
        })),
        storeNameMap,
      });
      toast.success(
        'File Excel Resume Bulanan (.xlsx, 3 Sheet: Resume, Pengeluaran & Rekap Kasbon) berhasil diunduh!'
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengekspor file Excel');
    } finally {
      setExporting(false);
    }
  };

  const openEditExpense = (exp: ExpenseRecord88) => {
    setEditingExpense(exp);
    const validCats: ExpenseCategory88[] = [
      'detergent',
      'plastic',
      'gas',
      'electricity',
      'kasbon',
      'other',
    ];
    setEditCategory(
      validCats.includes(exp.category as ExpenseCategory88)
        ? (exp.category as ExpenseCategory88)
        : 'other'
    );
    setEditCustomCategory(exp.custom_category || '');
    setEditEmployeeName(exp.employee_name || '');
    setEditAmount(String(exp.amount));
    setEditFunding(exp.funding_source || 'cash_drawer');
    setEditDate(exp.expense_date);
    setEditNotes(exp.description || '');
  };

  const handleSaveExpenseCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExpense) return;
    const numAmt = Math.max(0, Number(editAmount) || 0);
    if (numAmt <= 0) {
      toast.error('Nominal pengeluaran harus lebih dari 0.');
      return;
    }

    setSavingEdit(true);
    try {
      const { error } = await (supabase as any)
        .from('expenses')
        .update({
          category: editCategory,
          custom_category: editCategory === 'other' ? editCustomCategory.trim() || null : null,
          employee_name: editCategory === 'kasbon' ? editEmployeeName.trim() || null : null,
          amount: numAmt,
          funding_source: editFunding,
          expense_date: editDate,
          description: editNotes.trim(),
        })
        .eq('id', editingExpense.id)
        .eq('store_id', editingExpense.store_id);

      if (error) throw error;

      toast.success('Koreksi pengeluaran berhasil disimpan.');
      setEditingExpense(null);
      queryClient.invalidateQueries({ queryKey: ['financial-report'] });
      queryClient.invalidateQueries({ queryKey: ['kasir-today-expenses'] });
      queryClient.invalidateQueries({ queryKey: ['shift-cash-expenses'] });
      void refetchMonthly();
      void refetchExpenses();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan koreksi pengeluaran');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleVoidExpense = async () => {
    if (!isOwner || !voidExpenseTarget) return;
    if (voidExpenseReason.trim().length < 3) {
      toast.error('Alasan Void wajib diisi minimal 3 karakter.');
      return;
    }
    setSavingVoidExpense(true);
    try {
      const { error } = await (supabase as any).rpc('expense_void_transaction', {
        p_expense_id: voidExpenseTarget.id,
        p_reason: voidExpenseReason.trim(),
      });
      if (error) throw error;
      toast.success('Catatan pengeluaran ditandai VOIDED & tercatat di Audit Log Gudang.');
      setVoidExpenseTarget(null);
      setVoidExpenseReason('');
      queryClient.invalidateQueries({ queryKey: ['financial-report'] });
      queryClient.invalidateQueries({ queryKey: ['unified-expenses'] });
      queryClient.invalidateQueries({ queryKey: ['pnl-data'] });
      queryClient.invalidateQueries({ queryKey: ['shift-cash-expenses'] });
      void refetchMonthly();
      void refetchExpenses();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal Void pengeluaran');
    } finally {
      setSavingVoidExpense(false);
    }
  };

  const formatCompactRp = (val: number) => {
    if (val >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(1)}M`;
    if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}jt`;
    if (val >= 1_000) return `${Math.round(val / 1_000)}rb`;
    return String(val);
  };

  return (
    <div className="space-y-5 pb-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <BarChart3 className="h-6 w-6 text-blue-600" />
            Laporan & Keuangan (1 Bulan – 5 Tahun)
          </h1>
          <p className="text-sm text-slate-600">
            Resume bulanan, tren Omzet vs Pengeluaran jangka panjang, audit foto nota & export Excel 2 sheet.
          </p>
        </div>

        {activeReportTab === 'financial' && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isRefetching}
              onClick={() => {
                void refetchMonthly();
                void refetchExpenses();
              }}
              className="h-11 px-4 font-bold rounded-xl"
            >
              <RefreshCw className={`h-4 w-4 mr-1.5 ${isRefetching ? 'animate-spin' : ''}`} />
              Segarkan
            </Button>
            <Button
              type="button"
              disabled={exporting || loadingMonthly}
              onClick={handleExportExcel}
              className="h-11 px-5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-xl"
            >
              <FileSpreadsheet className="h-4 w-4 mr-2" />
              {exporting ? 'Menyiapkan Excel...' : 'Export Resume Bulanan (.xlsx)'}
            </Button>
          </div>
        )}
      </div>

      {/* Top-Level Report Tabs: Keuangan & Kasbon | Pengeluaran Terpadu | Laba Rugi | Rekap Kinerja Setrika */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl bg-slate-200/70 p-1.5">
        <button
          type="button"
          onClick={() => setActiveReportTab('financial')}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 transition-all ${
            activeReportTab === 'financial'
              ? 'bg-white text-blue-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <BarChart3 className="h-4 w-4" />
          <span>Keuangan &amp; Kasbon</span>
        </button>
        {isOwner && (
          <button
            type="button"
            onClick={() => setActiveReportTab('daily_shifts')}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 transition-all ${
              activeReportTab === 'daily_shifts'
                ? 'bg-white text-blue-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardCheck className="h-4 w-4" />
            <span>Tutup Kasir Harian</span>
          </button>
        )}
        {isOwner && (
          <button
            type="button"
            onClick={() => setActiveReportTab('unified_expenses')}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 transition-all ${
              activeReportTab === 'unified_expenses'
                ? 'bg-white text-rose-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Receipt className="h-4 w-4" />
            <span>Pengeluaran Terpadu</span>
          </button>
        )}
        {isOwner && (
          <button
            type="button"
            onClick={() => setActiveReportTab('pnl')}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 transition-all ${
              activeReportTab === 'pnl'
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <TrendingUp className="h-4 w-4" />
            <span>Laba Rugi</span>
          </button>
        )}
        {isOwner && (
          <button
            type="button"
            onClick={() => setActiveReportTab('production_commission')}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 transition-all ${
              activeReportTab === 'production_commission'
                ? 'bg-white text-indigo-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="h-4 w-4" />
            <span>Rekap Produksi &amp; Jasa Karyawan</span>
          </button>
        )}
        {isOwner && (
          <button
            type="button"
            onClick={() => setActiveReportTab('payroll')}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 transition-all ${
              activeReportTab === 'payroll'
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Banknote className="h-4 w-4" />
            <span>Slip Gaji</span>
          </button>
        )}
        {isOwner && (
          <button
            type="button"
            onClick={() => setActiveReportTab('monthly_closing')}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 transition-all ${
              activeReportTab === 'monthly_closing'
                ? 'bg-white text-blue-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Wallet className="h-4 w-4" />
            <span>Tutup Buku Tunai &amp; QRIS</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveReportTab('ironing')}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 transition-all ${
            activeReportTab === 'ironing'
              ? 'bg-white text-purple-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Sparkles className="h-4 w-4" />
          <span>Rekap Kinerja Setrika</span>
        </button>
      </div>

      {activeReportTab === 'daily_shifts' && isOwner ? (
        <DailyShiftClosingsTab />
      ) : activeReportTab === 'monthly_closing' && isOwner ? (
        <MonthlyReconciliationTab />
      ) : activeReportTab === 'payroll' && isOwner ? (
        <OwnerPayrollTab />
      ) : activeReportTab === 'production_commission' && isOwner ? (
        <OwnerProductionCommissionTab />
      ) : activeReportTab === 'ironing' ? (
        <IroningProductivityReport mode="owner" />
      ) : activeReportTab === 'unified_expenses' && isOwner ? (
        <UnifiedExpensesTab />
      ) : activeReportTab === 'pnl' && isOwner ? (
        <IncomeStatementTab />
      ) : (
        <>
      {/* Filters Card: Branch & Time Range */}
      <Card className="border-slate-200 rounded-2xl bg-white shadow-sm">
        <CardContent className="p-4 space-y-3.5">
          {/* Branch Selector (Owner sees all 4 branches; Kepala Cabang sees assigned branch only) */}
          {isOwner && userStores.length > 1 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold uppercase text-slate-500 flex items-center gap-1.5 mr-1">
                <Building2 className="h-4 w-4 text-blue-600" />
                Cabang:
              </span>
              <button
                type="button"
                onClick={() => setSelectedBranch('ALL')}
                className={`min-h-[42px] rounded-xl px-3.5 py-1.5 text-xs sm:text-sm font-extrabold border-2 transition-all ${
                  selectedBranch === 'ALL'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {archivedStoresOnly.length > 0
                  ? `Semua + Arsip (${userStores.length})`
                  : `Semua ${userStores.length} Cabang`}
              </button>
              {archivedStoresOnly.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedBranch('ACTIVE_ONLY')}
                  className={`min-h-[42px] rounded-xl px-3.5 py-1.5 text-xs sm:text-sm font-bold border-2 transition-all ${
                    selectedBranch === 'ACTIVE_ONLY'
                      ? 'bg-emerald-700 text-white border-emerald-800'
                      : 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100'
                  }`}
                >
                  Hanya Aktif ({activeStoresOnly.length})
                </button>
              )}
              {userStores.map((s) => {
                const code = getBranchCodeByStore(s.store_id, s.store_name);
                const active = selectedBranch === s.store_id;
                const isArchivedBranch = s.is_active === false;
                return (
                  <button
                    key={s.store_id}
                    type="button"
                    onClick={() => setSelectedBranch(s.store_id)}
                    className={`min-h-[42px] rounded-xl px-3.5 py-1.5 text-xs sm:text-sm font-bold border-2 transition-all ${
                      active
                        ? isArchivedBranch
                          ? 'bg-amber-600 text-white border-amber-700'
                          : 'bg-blue-600 text-white border-blue-700'
                        : isArchivedBranch
                          ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {s.store_name.replace('Laundry Pro 88 - ', '')} ({code})
                    {isArchivedBranch ? ' • Arsip' : ''}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center gap-2 text-sm font-bold text-blue-900">
              <Building2 className="h-4 w-4 text-blue-600" />
              <span>Cabang: {branchLabel}</span>
            </div>
          )}

          {/* Time Range Preset + Custom Date */}
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <span className="text-xs font-extrabold uppercase text-slate-500 flex items-center gap-1.5 mr-1">
              <Calendar className="h-4 w-4 text-blue-600" />
              Rentang Waktu:
            </span>
            {PERIOD_OPTIONS.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() => setPeriodPreset(p.value)}
                className={`min-h-[42px] rounded-xl px-3.5 py-1.5 text-xs sm:text-sm font-bold border-2 transition-all ${
                  periodPreset === p.value
                    ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {p.label}
              </button>
            ))}

            {periodPreset === 'custom' && (
              <div className="flex flex-wrap items-center gap-2 ml-1">
                <Input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="h-10 w-40"
                />
                <span className="text-xs font-bold text-slate-500">s/d</span>
                <Input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="h-10 w-40"
                />
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* RESUME BULANAN: 3 Hero Financial Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 1. Total Pendapatan + 4 Methods */}
        <Card className="border-emerald-200 bg-white rounded-2xl shadow-sm">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-xs font-extrabold uppercase tracking-wide text-emerald-700">
                Pendapatan Diterima Bersih ({monthlyBuckets.length} Bulan)
              </CardTitle>
              <TrendingUp className="h-5 w-5 text-emerald-600" />
            </div>
            <p className="text-2xl sm:text-3xl font-black text-slate-900">
              {formatRp(totals.totalRevenue)}
            </p>
            {totals.totalRefunds > 0 && (
              <p className="text-[11px] font-semibold text-slate-600">
                Bayar Masuk {formatRp(totals.grossRevenue)} − Refund Batal{' '}
                <span className="text-rose-700 font-bold">{formatRp(totals.totalRefunds)}</span>
              </p>
            )}
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-2 pt-1 text-xs">
            <div className="rounded-lg bg-emerald-50 border border-emerald-100 p-2">
              <span className="text-emerald-800 font-semibold flex items-center gap-1">
                <Banknote className="h-3 w-3" /> Cash
              </span>
              <b className="text-slate-900 text-sm">{formatRp(totals.cashRevenue)}</b>
            </div>
            <div className="rounded-lg bg-indigo-50 border border-indigo-100 p-2">
              <span className="text-indigo-800 font-semibold flex items-center gap-1">
                <CreditCard className="h-3 w-3" /> EDC
              </span>
              <b className="text-slate-900 text-sm">{formatRp(totals.edcRevenue)}</b>
            </div>
            <div className="rounded-lg bg-blue-50 border border-blue-100 p-2">
              <span className="text-blue-800 font-semibold flex items-center gap-1">
                <QrCode className="h-3 w-3" /> QRIS
              </span>
              <b className="text-slate-900 text-sm">{formatRp(totals.qrisRevenue)}</b>
            </div>
            <div className="rounded-lg bg-cyan-50 border border-cyan-100 p-2">
              <span className="text-cyan-800 font-semibold flex items-center gap-1">
                <Building2 className="h-3 w-3" /> Transfer
              </span>
              <b className="text-slate-900 text-sm">{formatRp(totals.transferRevenue)}</b>
            </div>
          </CardContent>
        </Card>

        {/* 2. Total Pengeluaran + Categories & Funding Source */}
        <Card className="border-rose-200 bg-white rounded-2xl shadow-sm">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-xs font-extrabold uppercase tracking-wide text-rose-700">
                Total Pengeluaran Operasional
              </CardTitle>
              <TrendingDown className="h-5 w-5 text-rose-600" />
            </div>
            <p className="text-2xl sm:text-3xl font-black text-rose-700">
              {formatRp(totals.totalExpenses)}
            </p>
          </CardHeader>
          <CardContent className="space-y-1.5 pt-1 text-xs">
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <div className="flex justify-between">
                <span className="text-slate-600">Deterjen</span>
                <b>{formatRp(totals.expDetergent)}</b>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Plastik</span>
                <b>{formatRp(totals.expPlastic)}</b>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Gas</span>
                <b>{formatRp(totals.expGas)}</b>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Listrik</span>
                <b>{formatRp(totals.expElectricity)}</b>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Kasbon</span>
                <b className="text-purple-800">{formatRp(totals.expKasbon)}</b>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Lainnya</span>
                <b>{formatRp(totals.expOther)}</b>
              </div>
            </div>
            <div className="border-t pt-1.5 flex justify-between text-[11px] text-slate-600">
              <span>Laci Kasir: <b>{formatRp(totals.expCashDrawer)}</b></span>
              <span>Dana Owner: <b>{formatRp(totals.expOwnerTransfer)}</b></span>
            </div>
          </CardContent>
        </Card>

        {/* 3. Selisih Kas Bersih */}
        <Card className="border-slate-900 bg-slate-900 text-white rounded-2xl shadow-md flex flex-col justify-between">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-xs font-extrabold uppercase tracking-wide text-slate-300">
                Selisih Kas Bersih (Net Cash Flow)
              </CardTitle>
              <Wallet className="h-5 w-5 text-emerald-400" />
            </div>
            <p
              className={`text-3xl sm:text-4xl font-black tracking-tight ${
                totals.netCashFlow >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {formatRp(totals.netCashFlow)}
            </p>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-slate-300">
            <div className="flex items-center justify-between rounded-xl bg-white/10 px-3 py-2">
              <span>Margin Kas Bersih</span>
              <Badge className="bg-emerald-500 text-white font-black">{netMarginPct}%</Badge>
            </div>
            <p className="text-[11px] text-slate-400">
              Cabang: <b className="text-white">{branchLabel}</b> • Periode: {dateWindow.label}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* GRAFIK PERFORMA: Omzet vs Pengeluaran */}
      <Card className="border-slate-200 rounded-2xl bg-white shadow-sm">
        <CardHeader className="pb-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base font-extrabold text-slate-900">
              Grafik Performa: Omzet vs Pengeluaran
            </CardTitle>
            <CardDescription>
              Perbandingan pemasukan nyata dan pengeluaran operasional ({chartData.length}{' '}
              {chartGrouping === 'yearly' && periodPreset === '5y' ? 'tahun' : 'bulan'}).
            </CardDescription>
          </div>
          {periodPreset === '5y' && (
            <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
              <Button
                type="button"
                size="sm"
                variant={chartGrouping === 'monthly' ? 'default' : 'ghost'}
                onClick={() => setChartGrouping('monthly')}
                className="h-8 text-xs font-bold rounded-lg"
              >
                Per Bulan (60 Bln)
              </Button>
              <Button
                type="button"
                size="sm"
                variant={chartGrouping === 'yearly' ? 'default' : 'ghost'}
                onClick={() => setChartGrouping('yearly')}
                className="h-8 text-xs font-bold rounded-lg"
              >
                Ringkas Per Tahun (5 Thn)
              </Button>
            </div>
          )}
        </CardHeader>
        <CardContent className="pt-2">
          {loadingMonthly ? (
            <div className="h-[320px] flex items-center justify-center text-sm text-slate-500">
              Memuat grafik performa...
            </div>
          ) : chartData.length === 0 ? (
            <div className="h-[260px] flex items-center justify-center text-sm text-slate-500">
              Belum ada data transaksi pada rentang waktu ini.
            </div>
          ) : (
            <div className="w-full h-[340px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 10, right: 16, left: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#475569' }}
                    interval={chartData.length > 24 ? 5 : chartData.length > 12 ? 1 : 0}
                  />
                  <YAxis
                    tickFormatter={formatCompactRp}
                    tick={{ fontSize: 11, fill: '#475569' }}
                    width={58}
                  />
                  <Tooltip
                    formatter={(value: number, name: string) => [formatRp(value), name]}
                    contentStyle={{
                      borderRadius: '12px',
                      border: '1px solid #cbd5e1',
                      fontSize: '12px',
                      fontWeight: 600,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', fontWeight: 700 }} />
                  <Bar dataKey="Omzet" fill="#2563eb" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="Pengeluaran" fill="#e11d48" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      {/* REKAP POTONGAN KASBON KARYAWAN (PERIODE TERPILIH) */}
      <Card className="border-purple-200 rounded-2xl bg-white shadow-sm">
        <CardHeader className="pb-3 border-b bg-purple-50/50">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-extrabold text-purple-950 flex items-center gap-2">
                <Users className="h-5 w-5 text-purple-700" />
                Rekap Potongan Kasbon Karyawan ({kasbonSummaryByEmployee.length} karyawan)
              </CardTitle>
              <CardDescription>
                Otomatis mengelompokkan & menjumlahkan seluruh kasbon per karyawan pada periode{' '}
                <b>{dateWindow.label}</b> untuk memudahkan potong gaji.
              </CardDescription>
            </div>
            <Badge className="bg-purple-700 text-white font-extrabold text-xs px-3 py-1">
              Total Kasbon: {formatRp(totalKasbonPeriod)}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {kasbonSummaryByEmployee.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              Tidak ada transaksi kasbon karyawan pada periode & cabang terpilih.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50">
                    <TableHead className="font-bold">Nama Karyawan</TableHead>
                    <TableHead className="font-bold text-center">Jumlah Transaksi Kasbon</TableHead>
                    <TableHead className="font-bold text-right">Total Nominal Kasbon</TableHead>
                    <TableHead className="font-bold text-right">Detail Tanggal</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {kasbonSummaryByEmployee.map((row) => (
                    <TableRow key={row.employeeName}>
                      <TableCell className="font-extrabold text-slate-900">
                        {row.employeeName}
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge className="bg-purple-100 text-purple-900 border border-purple-300 font-bold">
                          {row.count}x kasbon
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-black text-purple-800">
                        {formatRp(row.totalAmount)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setSelectedKasbonEmployee(row)}
                          className="h-9 text-xs font-bold border-purple-300 text-purple-900 hover:bg-purple-50"
                        >
                          <Eye className="h-3.5 w-3.5 mr-1.5" />
                          Lihat Tanggal ({row.count})
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="bg-purple-50/60 font-extrabold">
                    <TableCell>TOTAL POTONGAN KASBON PERIODE INI</TableCell>
                    <TableCell className="text-center">
                      {kasbonSummaryByEmployee.reduce((s, r) => s + r.count, 0)} transaksi
                    </TableCell>
                    <TableCell className="text-right text-purple-900 text-base">
                      {formatRp(totalKasbonPeriod)}
                    </TableCell>
                    <TableCell />
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* TABEL RINCIAN PENGELUARAN + PREVIEW FOTO NOTA + KOREKSI */}
      <Card className="border-slate-200 rounded-2xl bg-white shadow-sm">
        <CardHeader className="pb-3 border-b bg-slate-50/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Receipt className="h-5 w-5 text-rose-600" />
                Rincian Pengeluaran Operasional ({detailedExpenses.length} transaksi)
              </CardTitle>
              <CardDescription>
                Dilengkapi foto nota, kategori custom Lainnya, dan catatan Kasbon per karyawan. Koreksi khusus Owner.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {loadingExpenses ? (
            <p className="py-8 text-center text-sm text-slate-500">Memuat rincian pengeluaran...</p>
          ) : detailedExpenses.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              Belum ada rincian pengeluaran tercatat pada periode ini.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50">
                    <TableHead className="font-bold">Tanggal</TableHead>
                    <TableHead className="font-bold">Cabang</TableHead>
                    <TableHead className="font-bold">Kasir</TableHead>
                    <TableHead className="font-bold">Kategori</TableHead>
                    <TableHead className="font-bold">Sumber Dana</TableHead>
                    <TableHead className="font-bold">Catatan</TableHead>
                    <TableHead className="font-bold text-right">Nominal</TableHead>
                    <TableHead className="font-bold text-center">Foto Nota</TableHead>
                    {canCorrectExpense && (
                      <TableHead className="font-bold text-right">Koreksi</TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {detailedExpenses.map((exp) => {
                    const code = getBranchCodeByStore(exp.store_id, storeNameMap[exp.store_id]);
                    return (
                      <TableRow key={exp.id}>
                        <TableCell className="font-mono text-xs whitespace-nowrap">
                          {exp.expense_date}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Badge variant="outline" className="font-mono font-bold text-xs">
                            {code}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs font-semibold">
                          {exp.recorded_by_name || '-'}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="secondary"
                            className={`text-xs font-bold ${
                              exp.category === 'kasbon' ? 'bg-purple-100 text-purple-900' : ''
                            }`}
                          >
                            {getExpenseCategoryDisplay(exp)}
                          </Badge>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Badge
                            className={
                              exp.funding_source === 'owner_transfer'
                                ? 'bg-blue-100 text-blue-900 text-xs'
                                : 'bg-amber-100 text-amber-900 text-xs'
                            }
                          >
                            {EXPENSE_FUNDING_LABELS[exp.funding_source || 'cash_drawer']}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-slate-700 max-w-[240px]">
                          {exp.description || '-'}
                        </TableCell>
                        <TableCell className="text-right font-extrabold text-rose-700 whitespace-nowrap">
                          {formatRp(exp.amount)}
                        </TableCell>
                        <TableCell className="text-center">
                          {exp.receipt_photo_url ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setPreviewPhoto({
                                  url: exp.receipt_photo_url!,
                                  title: `${exp.expense_date} • ${EXPENSE_CATEGORY_LABELS[exp.category] || exp.category} (${formatRp(exp.amount)})`,
                                })
                              }
                              className="h-9 px-2.5 text-xs font-bold"
                            >
                              <Eye className="h-3.5 w-3.5 mr-1 text-blue-600" />
                              Lihat Nota
                            </Button>
                          ) : (
                            <Badge variant="outline" className="text-[11px] font-semibold text-slate-500 border-slate-300 bg-slate-50">
                              Tanpa Nota
                            </Badge>
                          )}
                        </TableCell>
                        {canCorrectExpense && (
                          <TableCell className="text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => openEditExpense(exp)}
                                className="h-9 px-2.5 text-blue-700 hover:bg-blue-50"
                              >
                                <Edit2 className="h-4 w-4" />
                              </Button>
                              {isOwner && (exp as unknown as { status?: string }).status !== 'VOIDED' && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => {
                                    setVoidExpenseTarget(exp);
                                    setVoidExpenseReason('');
                                  }}
                                  className="h-9 px-2.5 text-rose-700 hover:bg-rose-50 text-xs font-bold"
                                  title="Void Pengeluaran (Tanpa Hapus Permanen)"
                                >
                                  <Ban className="h-4 w-4 mr-1" />
                                  Void
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Void Expense Modal (Replaces Hard Delete) */}
      <Dialog open={!!voidExpenseTarget} onOpenChange={(v) => !v && setVoidExpenseTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-rose-700">
              <Ban className="h-5 w-5" />
              Void Catatan Pengeluaran
            </DialogTitle>
            <DialogDescription>
              {voidExpenseTarget
                ? `${getExpenseCategoryDisplay(voidExpenseTarget)} • ${formatRp(voidExpenseTarget.amount)} (tidak dihapus permanen, dicatat di Audit Log Gudang)`
                : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-1">
            <Label className="text-xs font-bold">Alasan Void (Wajib) *</Label>
            <Textarea
              rows={3}
              value={voidExpenseReason}
              onChange={(e) => setVoidExpenseReason(e.target.value)}
              placeholder="Contoh: Salah input nominal / transaksi dobel..."
            />
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setVoidExpenseTarget(null)}>
              Batal
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={savingVoidExpense || voidExpenseReason.trim().length < 3}
              onClick={() => void handleVoidExpense()}
              className="font-bold"
            >
              {savingVoidExpense ? 'Memproses...' : 'Konfirmasi Void'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Kasbon Detail Dates Modal */}
      <Dialog
        open={!!selectedKasbonEmployee}
        onOpenChange={(v) => !v && setSelectedKasbonEmployee(null)}
      >
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-purple-950">
              <Users className="h-5 w-5 text-purple-700" />
              Rincian Pengambilan Kasbon — {selectedKasbonEmployee?.employeeName}
            </DialogTitle>
            <DialogDescription>
              Total potongan pada periode {dateWindow.label}:{' '}
              <b className="text-purple-900">
                {formatRp(selectedKasbonEmployee?.totalAmount || 0)}
              </b>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-1">
            {(selectedKasbonEmployee?.records || []).map((rec) => (
              <div
                key={rec.id}
                className="rounded-xl border border-purple-200 bg-purple-50/40 p-3 flex items-start justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className="font-mono font-bold bg-white">
                      {rec.expense_date}
                    </Badge>
                    <Badge variant="secondary" className="font-mono text-[10px]">
                      {getBranchCodeByStore(rec.store_id, storeNameMap[rec.store_id])}
                    </Badge>
                    <Badge
                      className={
                        rec.funding_source === 'owner_transfer'
                          ? 'bg-blue-100 text-blue-900 text-[10px]'
                          : 'bg-amber-100 text-amber-900 text-[10px]'
                      }
                    >
                      {EXPENSE_FUNDING_LABELS[rec.funding_source || 'cash_drawer']}
                    </Badge>
                  </div>
                  <p className="font-semibold text-slate-800">{rec.description || '-'}</p>
                  <p className="text-[11px] text-slate-500">
                    Dicatat oleh: {rec.recorded_by_name || '-'}
                  </p>
                </div>
                <span className="text-sm font-black text-purple-900 whitespace-nowrap">
                  {formatRp(rec.amount)}
                </span>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setSelectedKasbonEmployee(null)}
              className="h-10"
            >
              Tutup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Receipt Photo Lightbox Modal */}
      <Dialog open={!!previewPhoto} onOpenChange={(v) => !v && setPreviewPhoto(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Foto Nota Pengeluaran</DialogTitle>
            <DialogDescription>{previewPhoto?.title}</DialogDescription>
          </DialogHeader>
          {previewPhoto && (
            <div className="flex justify-center bg-slate-100 rounded-xl p-3">
              <img
                src={previewPhoto.url}
                alt={previewPhoto.title}
                className="max-h-[70vh] w-auto rounded-lg object-contain shadow"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Correction Modal (Owner / Kepala Cabang Only) */}
      <Dialog open={!!editingExpense} onOpenChange={(v) => !v && setEditingExpense(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Koreksi Pengeluaran (Khusus Owner)</DialogTitle>
            <DialogDescription>
              Perbaiki salah input nominal, kategori, kasbon, sumber dana, atau catatan.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveExpenseCorrection} className="space-y-3.5 py-1">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Tanggal</Label>
                <Input
                  type="date"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="h-10"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Nominal (Rp)</Label>
                <Input
                  type="number"
                  min={100}
                  value={editAmount}
                  onChange={(e) => setEditAmount(e.target.value)}
                  className="h-10 font-bold"
                  required
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Kategori</Label>
                <Select
                  value={editCategory}
                  onValueChange={(v) => setEditCategory(v as ExpenseCategory88)}
                >
                  <SelectTrigger className="h-10">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="detergent">Deterjen</SelectItem>
                    <SelectItem value="plastic">Plastik</SelectItem>
                    <SelectItem value="gas">Gas</SelectItem>
                    <SelectItem value="electricity">Listrik</SelectItem>
                    <SelectItem value="kasbon">Kasbon</SelectItem>
                    <SelectItem value="other">Lainnya</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Sumber Dana</Label>
                <Select
                  value={editFunding}
                  onValueChange={(v) => setEditFunding(v as ExpenseFundingSource)}
                >
                  <SelectTrigger className="h-10">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash_drawer">Laci Kasir</SelectItem>
                    <SelectItem value="owner_transfer">Transfer / Dana Owner</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {editCategory === 'other' && (
              <div className="space-y-1">
                <Label className="text-xs font-bold">Nama Kategori Custom</Label>
                <Input
                  value={editCustomCategory}
                  onChange={(e) => setEditCustomCategory(e.target.value)}
                  placeholder="Contoh: Lakban, Hanger, Servis Mesin"
                  className="h-10"
                />
              </div>
            )}
            {editCategory === 'kasbon' && (
              <div className="space-y-1">
                <Label className="text-xs font-bold">Nama Karyawan (Kasbon)</Label>
                <Input
                  value={editEmployeeName}
                  onChange={(e) => setEditEmployeeName(e.target.value)}
                  placeholder="Nama karyawan yang kasbon"
                  className="h-10"
                />
              </div>
            )}
            <div className="space-y-1">
              <Label className="text-xs font-bold">Catatan</Label>
              <Textarea
                rows={2}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                required
              />
            </div>
            <DialogFooter className="gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditingExpense(null)}
                className="h-10"
              >
                Batal
              </Button>
              <Button
                type="submit"
                disabled={savingEdit}
                className="h-10 bg-blue-600 hover:bg-blue-700 text-white font-bold"
              >
                {savingEdit ? 'Menyimpan...' : 'Simpan Koreksi'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
        </>
      )}
    </div>
  );
};

export default RevenueReportPage;
