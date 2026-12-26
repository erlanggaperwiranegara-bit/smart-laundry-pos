import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  Building2,
  Calendar,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Lock,
  MessageCircle,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Settings,
  Trash2,
  Unlock,
  Users,
  Wallet,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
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
import { isOwnerRole } from '@/types/laundryPro88';
import {
  PAYROLL_SOURCE_LABELS,
  PAYROLL_STATUS_LABELS,
  type EmployeePayrollProfile,
  type PayrollEmployeeRow,
  type PayrollPeriod,
  type PayrollSlip,
  type PayrollSlipAuditDetails,
  type PayrollSlipItem,
  type PayrollStatus,
} from '@/types/payroll';
import {
  MONTH_NAMES_ID,
  buildPayrollWhatsAppText,
  computeItemSubtotal,
  computeSlipTotals,
  formatDateIdShort,
  formatPayrollRp,
  formatPeriodMonthYear,
  formatSignedRp,
  getDefaultPeriodCutoff,
  normalizeWaPhone,
  roundUpToStep,
  summarizeSlipCategories,
} from '@/utils/payrollHelpers';
import { exportPayrollSlipToPdf } from '@/utils/payrollPdfExport';
import { exportPayrollPeriodToExcel } from '@/utils/payrollExcelExport';

type SubView = 'overview' | 'editor' | 'profiles';

function getStatusBadgeClass(status: PayrollStatus): string {
  if (status === 'PAID') return 'bg-emerald-100 text-emerald-800 border-emerald-300';
  if (status === 'FINALIZED') return 'bg-blue-100 text-blue-800 border-blue-300';
  return 'bg-amber-100 text-amber-800 border-amber-300';
}

function getDefaultPositionLabel(appRole: string): string {
  if (appRole === 'manager') return 'Manager';
  if (appRole === 'kasir') return 'Kasir';
  if (appRole === 'setrika') return 'Setrika';
  if (appRole === 'delivery') return 'Delivery';
  return appRole || 'Karyawan';
}

export const OwnerPayrollTab: React.FC = () => {
  const { appRole } = useAuth();
  const { userStores } = useStore();
  const queryClient = useQueryClient();

  const isOwner = isOwnerRole(appRole);

  const now = useMemo(() => new Date(), []);
  const [subView, setSubView] = useState<SubView>('overview');
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState<number>(now.getFullYear());
  const defaultCutoff = useMemo(
    () => getDefaultPeriodCutoff(selectedMonth, selectedYear),
    [selectedMonth, selectedYear]
  );
  const [startDate, setStartDate] = useState<string>(defaultCutoff.startDate);
  const [endDate, setEndDate] = useState<string>(defaultCutoff.endDate);

  // Sync cut-off dates when month/year picker changes
  useEffect(() => {
    const def = getDefaultPeriodCutoff(selectedMonth, selectedYear);
    setStartDate(def.startDate);
    setEndDate(def.endDate);
  }, [selectedMonth, selectedYear]);

  const [generating, setGenerating] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  // Selected Slip Editor state
  const [activeSlipId, setActiveSlipId] = useState<string | null>(null);
  const [draftItems, setDraftItems] = useState<PayrollSlipItem[]>([]);
  const [draftRoundedPay, setDraftRoundedPay] = useState<string>('');
  const [draftNotes, setDraftNotes] = useState<string>('');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [savingSlip, setSavingSlip] = useState(false);
  const [hideZeroRowsOnExport, setHideZeroRowsOnExport] = useState(true);
  const [pdfPaperSize, setPdfPaperSize] = useState<'a5' | 'a4'>('a5');

  // Modals: Add Custom Item, Audit Satuan/Kasbon/Revenue, Mark Paid, Edit Profile
  const [addItemModal, setAddItemModal] = useState<'EARNING' | 'DEDUCTION' | null>(null);
  const [newItemLabel, setNewItemLabel] = useState('');
  const [newItemQty, setNewItemQty] = useState('1');
  const [newItemPrice, setNewItemPrice] = useState('');

  const [auditModalMode, setAuditModalMode] = useState<'satuan' | 'kasbon' | 'revenue' | null>(null);

  const [markPaidOpen, setMarkPaidOpen] = useState(false);
  const [recordExpenseOnPaid, setRecordExpenseOnPaid] = useState(false);
  const [expenseStoreIdOnPaid, setExpenseStoreIdOnPaid] = useState<string>('EMP_BRANCH');
  const [markingPaid, setMarkingPaid] = useState(false);

  const [editingProfileEmp, setEditingProfileEmp] = useState<PayrollEmployeeRow | null>(null);
  const [profForm, setProfForm] = useState<{
    position_label: string;
    base_salary: string;
    overtime_daily_rate: string;
    overtime_hourly_rate: string;
    delivery_pickup_rate: string;
    default_laundry_allowance: string;
    default_attendance_bonus: string;
    revenue_bonus_enabled: boolean;
    revenue_bonus_threshold: string;
    rate_pky: string;
    rate_cmn: string;
    rate_ptr: string;
  }>({
    position_label: '',
    base_salary: '0',
    overtime_daily_rate: '50000',
    overtime_hourly_rate: '5000',
    delivery_pickup_rate: '700',
    default_laundry_allowance: '100000',
    default_attendance_bonus: '100000',
    revenue_bonus_enabled: false,
    revenue_bonus_threshold: '35000000',
    rate_pky: '25000',
    rate_cmn: '20000',
    rate_ptr: '20000',
  });
  const [savingProfile, setSavingProfile] = useState(false);

  // Hard UI guard: never render payroll data for non-Owner
  if (!isOwner) {
    return (
      <Card className="border-rose-200 bg-rose-50">
        <CardContent className="p-6 text-center text-rose-800 font-bold">
          Akses ditolak: Modul Slip Gaji hanya dapat diakses oleh Owner.
        </CardContent>
      </Card>
    );
  }

  // 1. Fetch active employees + payroll profiles
  const {
    data: employees = [],
    isLoading: loadingEmployees,
    refetch: refetchEmployees,
  } = useQuery({
    queryKey: ['owner-payroll', 'employees'],
    queryFn: async (): Promise<PayrollEmployeeRow[]> => {
      const [usersRes, profilesRes, storesRes] = await Promise.all([
        (supabase as any)
          .from('users')
          .select('id, full_name, email, phone, role, app_role, store_id, is_active')
          .eq('is_active', true)
          .order('full_name', { ascending: true }),
        (supabase as any).from('employee_payroll_profiles').select('*'),
        (supabase as any).from('stores').select('id, name, branch_code'),
      ]);

      if (usersRes.error) throw usersRes.error;
      if (profilesRes.error) throw profilesRes.error;
      if (storesRes.error) throw storesRes.error;

      const profileMap = new Map<string, EmployeePayrollProfile>();
      for (const p of profilesRes.data || []) {
        profileMap.set(p.user_id, {
          id: p.id,
          user_id: p.user_id,
          position_label: p.position_label,
          base_salary: Number(p.base_salary || 0),
          overtime_daily_rate: Number(p.overtime_daily_rate || 50000),
          overtime_hourly_rate: Number(p.overtime_hourly_rate || 5000),
          delivery_pickup_rate: Number(p.delivery_pickup_rate || 700),
          default_laundry_allowance: Number(p.default_laundry_allowance || 100000),
          default_attendance_bonus: Number(p.default_attendance_bonus || 100000),
          revenue_bonus_enabled: Boolean(p.revenue_bonus_enabled),
          revenue_bonus_threshold: Number(p.revenue_bonus_threshold || 35000000),
          revenue_bonus_rates:
            p.revenue_bonus_rates && typeof p.revenue_bonus_rates === 'object'
              ? p.revenue_bonus_rates
              : {},
          updated_at: p.updated_at,
        });
      }

      const storeMap = new Map<string, { name: string; branch_code: string | null }>();
      for (const s of storesRes.data || []) {
        storeMap.set(s.id, { name: s.name, branch_code: s.branch_code || null });
      }

      return (usersRes.data || [])
        .filter((u: any) => !(u.role === 'laundry_owner' && (u.app_role || 'owner') === 'owner'))
        .map((u: any) => {
          const appRoleVal = String(u.app_role || 'kasir');
          const storeInfo = u.store_id ? storeMap.get(u.store_id) : undefined;
          const existing = profileMap.get(u.id);
          const defaultProf: EmployeePayrollProfile = existing || {
            user_id: u.id,
            position_label: getDefaultPositionLabel(appRoleVal),
            base_salary: appRoleVal === 'manager' || appRoleVal === 'kasir' ? 1500000 : 0,
            overtime_daily_rate: 50000,
            overtime_hourly_rate: 5000,
            delivery_pickup_rate: 700,
            default_laundry_allowance: 100000,
            default_attendance_bonus: 100000,
            revenue_bonus_enabled: appRoleVal === 'manager',
            revenue_bonus_threshold: 35000000,
            revenue_bonus_rates:
              appRoleVal === 'manager' ? { PKY: 25000, CMN: 20000, PTR: 20000 } : {},
          };
          return {
            user_id: u.id,
            full_name: u.full_name || u.email,
            email: u.email,
            phone: u.phone || null,
            app_role: appRoleVal,
            store_id: u.store_id || null,
            store_name: storeInfo?.name || null,
            branch_code: storeInfo?.branch_code || null,
            is_active: Boolean(u.is_active),
            profile: defaultProf,
          };
        });
    },
  });

  // 2. Fetch payroll period + slips + items for selectedMonth/selectedYear
  const {
    data: periodBundle,
    isLoading: loadingPeriod,
    refetch: refetchPeriod,
  } = useQuery({
    queryKey: ['owner-payroll', 'period', selectedYear, selectedMonth],
    queryFn: async (): Promise<{
      period: PayrollPeriod | null;
      slips: Array<PayrollSlip & { items: PayrollSlipItem[] }>;
    }> => {
      const { data: periodRow, error: pErr } = await (supabase as any)
        .from('payroll_periods')
        .select('*')
        .eq('period_month', selectedMonth)
        .eq('period_year', selectedYear)
        .maybeSingle();

      if (pErr) throw pErr;
      if (!periodRow) return { period: null, slips: [] };

      const period: PayrollPeriod = {
        ...periodRow,
        total_payroll_amount: Number(periodRow.total_payroll_amount || 0),
      };

      const { data: slipRows, error: sErr } = await (supabase as any)
        .from('payroll_slips')
        .select('*')
        .eq('payroll_period_id', period.id)
        .order('employee_name_snapshot', { ascending: true });

      if (sErr) throw sErr;
      const slipIds = (slipRows || []).map((s: any) => s.id);
      let itemsBySlip = new Map<string, PayrollSlipItem[]>();

      if (slipIds.length > 0) {
        const { data: itemRows, error: iErr } = await (supabase as any)
          .from('payroll_slip_items')
          .select('*')
          .in('payroll_slip_id', slipIds)
          .order('sort_order', { ascending: true });
        if (iErr) throw iErr;

        for (const it of itemRows || []) {
          const list = itemsBySlip.get(it.payroll_slip_id) || [];
          list.push({
            id: it.id,
            payroll_slip_id: it.payroll_slip_id,
            section: it.section,
            item_code: it.item_code,
            item_label: it.item_label,
            sort_order: Number(it.sort_order || 0),
            quantity: Number(it.quantity || 0),
            unit_price: Number(it.unit_price || 0),
            subtotal: Number(it.subtotal || 0),
            source_type: it.source_type,
            is_overridden_by_owner: Boolean(it.is_overridden_by_owner),
          });
          itemsBySlip.set(it.payroll_slip_id, list);
        }
      }

      const slips = (slipRows || []).map((s: any) => ({
        ...s,
        gross_salary: Number(s.gross_salary || 0),
        total_deductions: Number(s.total_deductions || 0),
        net_salary_calculated: Number(s.net_salary_calculated || 0),
        rounded_take_home_pay: Number(s.rounded_take_home_pay || 0),
        rounding_diff: Number(s.rounding_diff || 0),
        items: itemsBySlip.get(s.id) || [],
      }));

      return { period, slips };
    },
  });

  // Sync cut-off inputs with loaded period when present
  useEffect(() => {
    if (periodBundle?.period) {
      setStartDate(periodBundle.period.start_date);
      setEndDate(periodBundle.period.end_date);
    }
  }, [periodBundle?.period?.id, periodBundle?.period?.start_date, periodBundle?.period?.end_date]);

  const currentPeriod = periodBundle?.period || null;
  const slips = periodBundle?.slips || [];

  const activeSlip = useMemo(
    () => slips.find((s) => s.id === activeSlipId) || null,
    [slips, activeSlipId]
  );

  // Sync editor draft state when opening a slip or after reload
  useEffect(() => {
    if (!activeSlip) return;
    setDraftItems(
      (activeSlip.items || []).map((it) => ({
        ...it,
      }))
    );
    setDraftRoundedPay(String(Math.round(Number(activeSlip.rounded_take_home_pay || 0))));
    setDraftNotes(activeSlip.owner_notes || '');
    setHasUnsavedChanges(false);
  }, [activeSlip?.id, activeSlip?.updated_at]);

  // 3. Audit details query for active slip (Satuan units, Kasbon list, Branch revenues)
  const { data: auditDetails, isLoading: loadingAudit } = useQuery({
    queryKey: ['owner-payroll', 'audit', activeSlipId],
    enabled: Boolean(activeSlipId) && subView === 'editor',
    queryFn: async (): Promise<PayrollSlipAuditDetails> => {
      const { data, error } = await (supabase as any).rpc('payroll_get_slip_audit_details', {
        p_slip_id: activeSlipId,
      });
      if (error) throw error;
      return {
        satuan_units: Array.isArray(data?.satuan_units) ? data.satuan_units : [],
        kasbon_items: Array.isArray(data?.kasbon_items) ? data.kasbon_items : [],
        branch_revenues: Array.isArray(data?.branch_revenues) ? data.branch_revenues : [],
      };
    },
  });

  // Live computed totals for the editor
  const editorTotals = useMemo(() => {
    const parsedRounded = draftRoundedPay.trim() === '' ? null : Number(draftRoundedPay);
    return computeSlipTotals(
      draftItems,
      parsedRounded !== null && Number.isFinite(parsedRounded) ? parsedRounded : null
    );
  }, [draftItems, draftRoundedPay]);

  // KPI metrics for overview
  const overviewKpis = useMemo(() => {
    let totalGross = 0;
    let totalKasbon = 0;
    let totalPayable = 0;
    let countDraft = 0;
    let countFinal = 0;
    let countPaid = 0;

    for (const s of slips) {
      totalGross += Number(s.gross_salary || 0);
      totalPayable += Number(s.rounded_take_home_pay || 0);
      const cat = summarizeSlipCategories(s.items || []);
      totalKasbon += cat.kasbonDeduction;
      if (s.status === 'PAID') countPaid += 1;
      else if (s.status === 'FINALIZED') countFinal += 1;
      else countDraft += 1;
    }

    return {
      employeeCount: slips.length,
      totalGross,
      totalKasbon,
      totalPayable,
      countDraft,
      countFinal,
      countPaid,
    };
  }, [slips]);

  // Handler: Generate or Refresh Draft Period
  const handleGenerateOrRefresh = async () => {
    if (!startDate || !endDate || endDate < startDate) {
      toast.error('Tanggal cut-off tidak valid. Tanggal akhir harus >= tanggal mulai.');
      return;
    }
    setGenerating(true);
    try {
      const { data, error } = await (supabase as any).rpc('payroll_generate_period_draft', {
        p_period_month: selectedMonth,
        p_period_year: selectedYear,
        p_start_date: startDate,
        p_end_date: endDate,
      });
      if (error) throw error;

      await Promise.all([
        refetchPeriod(),
        refetchEmployees(),
        queryClient.invalidateQueries({ queryKey: ['owner-payroll'] }),
      ]);

      toast.success(
        `Data gaji ${formatPeriodMonthYear(selectedMonth, selectedYear)} diperbarui: ${data?.created_slips || 0} slip baru, ${data?.refreshed_slips || 0} draft di-refresh${
          data?.skipped_locked_slips ? `, ${data.skipped_locked_slips} slip terkunci tetap aman` : ''
        }.`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menarik data gaji periode ini.');
    } finally {
      setGenerating(false);
    }
  };

  // Handler: Update item row in editor
  const handleItemFieldChange = (
    idx: number,
    field: 'quantity' | 'unit_price' | 'item_label',
    rawVal: string
  ) => {
    if (!activeSlip || activeSlip.status !== 'DRAFT') return;
    setDraftItems((prev) => {
      const next = [...prev];
      const cur = { ...next[idx] };
      if (field === 'item_label') {
        cur.item_label = rawVal;
      } else {
        const num = Math.max(0, Number(rawVal || 0));
        cur[field] = Number.isFinite(num) ? num : 0;
        cur.is_overridden_by_owner = true;
        cur.subtotal = Math.round(cur.quantity * cur.unit_price * 100) / 100;
      }
      next[idx] = cur;

      // Keep rounded_take_home_pay synchronized if previously no custom rounding diff
      const prevTotals = computeSlipTotals(prev, Number(draftRoundedPay || 0));
      const newTotals = computeSlipTotals(next);
      if (prevTotals.roundingDiff === 0) {
        setDraftRoundedPay(String(Math.round(newTotals.netSalaryCalculated)));
      }
      return next;
    });
    setHasUnsavedChanges(true);
  };

  const handleRemoveDraftItem = (idx: number) => {
    if (!activeSlip || activeSlip.status !== 'DRAFT') return;
    setDraftItems((prev) => {
      const prevTotals = computeSlipTotals(prev, Number(draftRoundedPay || 0));
      const next = prev.filter((_, i) => i !== idx);
      const newTotals = computeSlipTotals(next);
      if (prevTotals.roundingDiff === 0) {
        setDraftRoundedPay(String(Math.round(newTotals.netSalaryCalculated)));
      }
      return next;
    });
    setHasUnsavedChanges(true);
  };

  const handleConfirmAddItem = () => {
    if (!addItemModal || !activeSlip || activeSlip.status !== 'DRAFT') return;
    const label = newItemLabel.trim();
    if (!label) {
      toast.error('Nama item wajib diisi.');
      return;
    }
    const qty = Math.max(0, Number(newItemQty || 1));
    const price = Math.max(0, Number(newItemPrice || 0));
    const maxSort = draftItems
      .filter((i) => i.section === addItemModal)
      .reduce((m, i) => Math.max(m, i.sort_order), 0);

    const added: PayrollSlipItem = {
      section: addItemModal,
      item_code:
        addItemModal === 'EARNING'
          ? `BONUS_CUSTOM_${Date.now()}`
          : `DEDUCTION_CUSTOM_${Date.now()}`,
      item_label: label,
      sort_order: maxSort + 10,
      quantity: qty,
      unit_price: price,
      subtotal: Math.round(qty * price * 100) / 100,
      source_type: 'MANUAL',
      is_overridden_by_owner: true,
    };

    setDraftItems((prev) => {
      const prevTotals = computeSlipTotals(prev, Number(draftRoundedPay || 0));
      const next = [...prev, added];
      const newTotals = computeSlipTotals(next);
      if (prevTotals.roundingDiff === 0) {
        setDraftRoundedPay(String(Math.round(newTotals.netSalaryCalculated)));
      }
      return next;
    });

    setHasUnsavedChanges(true);
    setAddItemModal(null);
    setNewItemLabel('');
    setNewItemQty('1');
    setNewItemPrice('');
  };

  const handleSaveDraft = async (): Promise<boolean> => {
    if (!activeSlip || activeSlip.status !== 'DRAFT') return false;
    setSavingSlip(true);
    try {
      const parsedRounded =
        draftRoundedPay.trim() === ''
          ? editorTotals.netSalaryCalculated
          : Number(draftRoundedPay);

      const payloadItems = draftItems.map((it, idx) => ({
        section: it.section,
        item_code: it.item_code,
        item_label: it.item_label,
        sort_order: it.sort_order ?? (idx + 1) * 10,
        quantity: Number(it.quantity || 0),
        unit_price: Number(it.unit_price || 0),
        subtotal: computeItemSubtotal(it),
        source_type: it.source_type,
        is_overridden_by_owner: Boolean(it.is_overridden_by_owner),
      }));

      const { error } = await (supabase as any).rpc('payroll_save_slip_draft', {
        p_slip_id: activeSlip.id,
        p_items: payloadItems,
        p_rounded_take_home_pay: Number.isFinite(parsedRounded) ? parsedRounded : editorTotals.netSalaryCalculated,
        p_owner_notes: draftNotes,
      });
      if (error) throw error;

      setHasUnsavedChanges(false);
      await refetchPeriod();
      toast.success(`Draft slip gaji ${activeSlip.employee_name_snapshot} tersimpan.`);
      return true;
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menyimpan draft slip gaji.');
      return false;
    } finally {
      setSavingSlip(false);
    }
  };

  const handleSetSlipStatus = async (newStatus: 'DRAFT' | 'FINALIZED') => {
    if (!activeSlip) return;
    if (newStatus === 'FINALIZED' && hasUnsavedChanges) {
      const saved = await handleSaveDraft();
      if (!saved) return;
    }
    setSavingSlip(true);
    try {
      const { error } = await (supabase as any).rpc('payroll_set_slip_status', {
        p_slip_id: activeSlip.id,
        p_new_status: newStatus,
      });
      if (error) throw error;
      await refetchPeriod();
      toast.success(
        newStatus === 'FINALIZED'
          ? `Slip ${activeSlip.employee_name_snapshot} dikunci (Final).`
          : `Kunci slip ${activeSlip.employee_name_snapshot} dibuka kembali (Draft).`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengubah status slip.');
    } finally {
      setSavingSlip(false);
    }
  };

  const handleOpenMarkPaid = async () => {
    if (!activeSlip) return;
    if (activeSlip.status === 'DRAFT' && hasUnsavedChanges) {
      const saved = await handleSaveDraft();
      if (!saved) return;
    }
    setRecordExpenseOnPaid(false);
    setExpenseStoreIdOnPaid('EMP_BRANCH');
    setMarkPaidOpen(true);
  };

  const handleConfirmMarkPaid = async () => {
    if (!activeSlip) return;
    setMarkingPaid(true);
    try {
      const targetStoreUuid =
        recordExpenseOnPaid && expenseStoreIdOnPaid !== 'EMP_BRANCH'
          ? expenseStoreIdOnPaid
          : null;

      const { data, error } = await (supabase as any).rpc('payroll_mark_slip_paid', {
        p_slip_id: activeSlip.id,
        p_record_expense: recordExpenseOnPaid,
        p_expense_store_id: targetStoreUuid,
      });
      if (error) throw error;

      setMarkPaidOpen(false);
      await Promise.all([
        refetchPeriod(),
        queryClient.invalidateQueries({ queryKey: ['owner-payroll', 'audit', activeSlip.id] }),
        queryClient.invalidateQueries({ queryKey: ['kasbon'] }),
      ]);

      const kbMsg =
        data?.kasbon_deducted_count > 0
          ? ` • ${data.kasbon_deducted_count} kasbon otomatis ditandai terpotong`
          : '';
      const expMsg = data?.recorded_expense_id ? ' • Tercatat di Pengeluaran' : '';
      toast.success(`Slip ${activeSlip.employee_name_snapshot} ditandai SUDAH DIBAYAR${kbMsg}${expMsg}.`);
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menandai slip sudah dibayar.');
    } finally {
      setMarkingPaid(false);
    }
  };

  const handleExportPdf = (mode: 'download' | 'print') => {
    if (!activeSlip || !currentPeriod) return;
    const mergedSlip: PayrollSlip = {
      ...activeSlip,
      gross_salary: editorTotals.grossSalary,
      total_deductions: editorTotals.totalDeductions,
      net_salary_calculated: editorTotals.netSalaryCalculated,
      rounded_take_home_pay: editorTotals.roundedTakeHomePay,
      rounding_diff: editorTotals.roundingDiff,
      owner_notes: draftNotes.trim() || null,
    };
    exportPayrollSlipToPdf({
      slip: mergedSlip,
      period: currentPeriod,
      items: draftItems,
      paperSize: pdfPaperSize,
      hideZeroRows: hideZeroRowsOnExport,
      mode,
    });
    toast.success(mode === 'print' ? 'Membuka pratinjau cetak PDF...' : 'PDF Slip Gaji diunduh.');
  };

  const handleCopyWaText = async () => {
    if (!activeSlip || !currentPeriod) return;
    const mergedSlip: PayrollSlip = {
      ...activeSlip,
      gross_salary: editorTotals.grossSalary,
      total_deductions: editorTotals.totalDeductions,
      net_salary_calculated: editorTotals.netSalaryCalculated,
      rounded_take_home_pay: editorTotals.roundedTakeHomePay,
      rounding_diff: editorTotals.roundingDiff,
      owner_notes: draftNotes.trim() || null,
    };
    const text = buildPayrollWhatsAppText({
      slip: mergedSlip,
      period: currentPeriod,
      items: draftItems,
      hideZeroRows: hideZeroRowsOnExport,
    });
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Ringkasan slip gaji disalin — siap tempel ke WhatsApp karyawan.');
    } catch {
      toast.error('Gagal menyalin otomatis. Gunakan tombol Kirim ke WA.');
    }
  };

  const handleOpenWhatsApp = () => {
    if (!activeSlip || !currentPeriod) return;
    const emp = employees.find((e) => e.user_id === activeSlip.user_id);
    const mergedSlip: PayrollSlip = {
      ...activeSlip,
      gross_salary: editorTotals.grossSalary,
      total_deductions: editorTotals.totalDeductions,
      net_salary_calculated: editorTotals.netSalaryCalculated,
      rounded_take_home_pay: editorTotals.roundedTakeHomePay,
      rounding_diff: editorTotals.roundingDiff,
      owner_notes: draftNotes.trim() || null,
    };
    const text = buildPayrollWhatsAppText({
      slip: mergedSlip,
      period: currentPeriod,
      items: draftItems,
      hideZeroRows: hideZeroRowsOnExport,
    });
    const phone = normalizeWaPhone(emp?.phone);
    const url = phone
      ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleExportPeriodExcel = async () => {
    if (!currentPeriod || slips.length === 0) {
      toast.error('Belum ada data slip gaji untuk periode ini.');
      return;
    }
    setExportingExcel(true);
    try {
      await exportPayrollPeriodToExcel({ period: currentPeriod, slips });
      toast.success('Excel Rekap Gaji Bulanan berhasil diunduh.');
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengekspor Excel gaji.');
    } finally {
      setExportingExcel(false);
    }
  };

  const handleOpenEditProfile = (emp: PayrollEmployeeRow) => {
    setEditingProfileEmp(emp);
    const p = emp.profile;
    setProfForm({
      position_label: p.position_label || getDefaultPositionLabel(emp.app_role),
      base_salary: String(p.base_salary ?? 0),
      overtime_daily_rate: String(p.overtime_daily_rate ?? 50000),
      overtime_hourly_rate: String(p.overtime_hourly_rate ?? 5000),
      delivery_pickup_rate: String(p.delivery_pickup_rate ?? 700),
      default_laundry_allowance: String(p.default_laundry_allowance ?? 100000),
      default_attendance_bonus: String(p.default_attendance_bonus ?? 100000),
      revenue_bonus_enabled: Boolean(p.revenue_bonus_enabled),
      revenue_bonus_threshold: String(p.revenue_bonus_threshold ?? 35000000),
      rate_pky: String(p.revenue_bonus_rates?.PKY ?? 0),
      rate_cmn: String(p.revenue_bonus_rates?.CMN ?? 0),
      rate_ptr: String(p.revenue_bonus_rates?.PTR ?? 0),
    });
  };

  const handleSaveProfile = async () => {
    if (!editingProfileEmp) return;
    setSavingProfile(true);
    try {
      const rates: Record<string, number> = {};
      if (profForm.revenue_bonus_enabled) {
        const rPky = Math.max(0, Number(profForm.rate_pky || 0));
        const rCmn = Math.max(0, Number(profForm.rate_cmn || 0));
        const rPtr = Math.max(0, Number(profForm.rate_ptr || 0));
        if (rPky > 0) rates.PKY = rPky;
        if (rCmn > 0) rates.CMN = rCmn;
        if (rPtr > 0) rates.PTR = rPtr;
      }

      const { error } = await (supabase as any).rpc('payroll_upsert_employee_profile', {
        p_user_id: editingProfileEmp.user_id,
        p_position_label: profForm.position_label.trim() || getDefaultPositionLabel(editingProfileEmp.app_role),
        p_base_salary: Math.max(0, Number(profForm.base_salary || 0)),
        p_overtime_daily_rate: Math.max(0, Number(profForm.overtime_daily_rate || 0)),
        p_overtime_hourly_rate: Math.max(0, Number(profForm.overtime_hourly_rate || 0)),
        p_delivery_pickup_rate: Math.max(0, Number(profForm.delivery_pickup_rate || 0)),
        p_default_laundry_allowance: Math.max(0, Number(profForm.default_laundry_allowance || 0)),
        p_default_attendance_bonus: Math.max(0, Number(profForm.default_attendance_bonus || 0)),
        p_revenue_bonus_enabled: profForm.revenue_bonus_enabled,
        p_revenue_bonus_threshold: Math.max(0, Number(profForm.revenue_bonus_threshold || 35000000)),
        p_revenue_bonus_rates: rates,
      });
      if (error) throw error;

      setEditingProfileEmp(null);
      await refetchEmployees();
      toast.success(`Profil gaji ${editingProfileEmp.full_name} berhasil diperbarui.`);
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menyimpan profil gaji.');
    } finally {
      setSavingProfile(false);
    }
  };

  const yearChoices = useMemo(() => {
    const base = now.getFullYear();
    return [base - 1, base, base + 1];
  }, [now]);

  const earningItems = useMemo(
    () =>
      draftItems
        .map((it, origIdx) => ({ it, origIdx }))
        .filter((x) => x.it.section === 'EARNING')
        .sort((a, b) => (a.it.sort_order ?? 0) - (b.it.sort_order ?? 0)),
    [draftItems]
  );

  const deductionItems = useMemo(
    () =>
      draftItems
        .map((it, origIdx) => ({ it, origIdx }))
        .filter((x) => x.it.section === 'DEDUCTION')
        .sort((a, b) => (a.it.sort_order ?? 0) - (b.it.sort_order ?? 0)),
    [draftItems]
  );

  return (
    <div className="space-y-4">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-2xl p-2 shadow-sm">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSubView('overview')}
            className={`min-h-[42px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center gap-2 transition-all ${
              subView === 'overview'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <FileText className="h-4 w-4" />
            <span>Daftar Gaji Periode</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (!activeSlipId && slips.length > 0) setActiveSlipId(slips[0].id);
              setSubView('editor');
            }}
            disabled={slips.length === 0}
            className={`min-h-[42px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center gap-2 transition-all disabled:opacity-45 ${
              subView === 'editor'
                ? 'bg-blue-700 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Edit3 className="h-4 w-4" />
            <span>Editor &amp; Pratinjau Slip</span>
          </button>
          <button
            type="button"
            onClick={() => setSubView('profiles')}
            className={`min-h-[42px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center gap-2 transition-all ${
              subView === 'profiles'
                ? 'bg-indigo-700 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Settings className="h-4 w-4" />
            <span>Pengaturan Profil Gaji ({employees.length})</span>
          </button>
        </div>

        <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-800 font-bold">
          100% Khusus Owner
        </Badge>
      </div>

      {/* =================================================================== */}
      {/* SUB-VIEW 1: DAFTAR GAJI PERIODE (RINGKASAN SEMUA PEGAWAI)          */}
      {/* =================================================================== */}
      {subView === 'overview' && (
        <div className="space-y-4">
          {/* Period & Cut-off Control Card */}
          <Card className="border-slate-200 rounded-2xl bg-white shadow-sm">
            <CardContent className="p-4 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-3 space-y-1">
                  <Label className="text-xs font-extrabold uppercase text-slate-500">Bulan Gaji</Label>
                  <Select
                    value={String(selectedMonth)}
                    onValueChange={(v) => setSelectedMonth(Number(v))}
                  >
                    <SelectTrigger className="h-11 rounded-xl font-bold">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MONTH_NAMES_ID.map((m, i) => (
                        <SelectItem key={m} value={String(i + 1)}>
                          {m}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="md:col-span-2 space-y-1">
                  <Label className="text-xs font-extrabold uppercase text-slate-500">Tahun</Label>
                  <Select
                    value={String(selectedYear)}
                    onValueChange={(v) => setSelectedYear(Number(v))}
                  >
                    <SelectTrigger className="h-11 rounded-xl font-bold">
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

                <div className="md:col-span-2 space-y-1">
                  <Label className="text-xs font-extrabold uppercase text-slate-500">Cut-off Mulai</Label>
                  <Input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    disabled={currentPeriod !== null && currentPeriod.status !== 'DRAFT'}
                    className="h-11 rounded-xl font-semibold"
                  />
                </div>

                <div className="md:col-span-2 space-y-1">
                  <Label className="text-xs font-extrabold uppercase text-slate-500">Cut-off Akhir</Label>
                  <Input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    disabled={currentPeriod !== null && currentPeriod.status !== 'DRAFT'}
                    className="h-11 rounded-xl font-semibold"
                  />
                </div>

                <div className="md:col-span-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={handleGenerateOrRefresh}
                    disabled={generating}
                    className="h-11 flex-1 bg-blue-700 hover:bg-blue-800 text-white font-extrabold rounded-xl"
                  >
                    <RefreshCw className={`h-4 w-4 mr-1.5 ${generating ? 'animate-spin' : ''}`} />
                    {currentPeriod ? 'Refresh Data Otomatis' : 'Buat / Tarik Draft Gaji'}
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t text-xs text-slate-600">
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-blue-600" />
                  <span>
                    Menarik otomatis <strong>Produksi Setrika/Satuan</strong> (`COMPLETED`),{' '}
                    <strong>Omzet Cabang</strong> (&gt;35 jt), &amp; <strong>Kasbon</strong> belum terpotong pada{' '}
                    <strong>{formatDateIdShort(startDate)}</strong> s/d <strong>{formatDateIdShort(endDate)}</strong>.
                    Baris manual Owner &amp; slip terkunci tidak akan tertimpa.
                  </span>
                </div>
                {currentPeriod && slips.length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={exportingExcel}
                    onClick={handleExportPeriodExcel}
                    className="h-9 rounded-xl border-emerald-300 text-emerald-800 hover:bg-emerald-50 font-extrabold"
                  >
                    <FileSpreadsheet className="h-4 w-4 mr-1.5" />
                    {exportingExcel ? 'Menyiapkan...' : 'Export Excel Rekap (.xlsx)'}
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          {/* KPI Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Card className="border-slate-200 rounded-2xl">
              <CardContent className="p-4">
                <div className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-slate-600" /> Total Karyawan
                </div>
                <div className="text-2xl font-black text-slate-900 mt-1">{overviewKpis.employeeCount}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {formatPeriodMonthYear(selectedMonth, selectedYear)}
                </div>
              </CardContent>
            </Card>

            <Card className="border-blue-200 bg-blue-50/40 rounded-2xl">
              <CardContent className="p-4">
                <div className="text-xs font-bold text-blue-700 flex items-center gap-1.5">
                  <Wallet className="h-3.5 w-3.5" /> Total Gaji Kotor
                </div>
                <div className="text-xl font-black text-blue-950 mt-1">
                  {formatPayrollRp(overviewKpis.totalGross)}
                </div>
                <div className="text-[11px] text-blue-700/80 mt-0.5">Sebelum potongan</div>
              </CardContent>
            </Card>

            <Card className="border-rose-200 bg-rose-50/40 rounded-2xl">
              <CardContent className="p-4">
                <div className="text-xs font-bold text-rose-700 flex items-center gap-1.5">
                  <Banknote className="h-3.5 w-3.5" /> Potongan Kasbon
                </div>
                <div className="text-xl font-black text-rose-900 mt-1">
                  {formatPayrollRp(overviewKpis.totalKasbon)}
                </div>
                <div className="text-[11px] text-rose-700/80 mt-0.5">Auto-pull kasbon aktif</div>
              </CardContent>
            </Card>

            <Card className="border-emerald-300 bg-emerald-50/60 rounded-2xl">
              <CardContent className="p-4">
                <div className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Total Transfer (DIGENAPIN)
                </div>
                <div className="text-xl font-black text-emerald-950 mt-1">
                  {formatPayrollRp(overviewKpis.totalPayable)}
                </div>
                <div className="text-[11px] text-emerald-700 mt-0.5">Siap transfer ke pegawai</div>
              </CardContent>
            </Card>

            <Card className="border-slate-200 rounded-2xl col-span-2 lg:col-span-1">
              <CardContent className="p-4">
                <div className="text-xs font-bold text-slate-500">Progres Status</div>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300 text-[11px]">
                    Draft: {overviewKpis.countDraft}
                  </Badge>
                  <Badge variant="outline" className="bg-blue-50 text-blue-800 border-blue-300 text-[11px]">
                    Final: {overviewKpis.countFinal}
                  </Badge>
                  <Badge variant="outline" className="bg-emerald-50 text-emerald-800 border-emerald-300 text-[11px]">
                    Dibayar: {overviewKpis.countPaid}
                  </Badge>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Employee Payroll Summary Table */}
          <Card className="border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <CardHeader className="pb-3 bg-slate-50/70 border-b">
              <CardTitle className="text-base font-extrabold text-slate-900">
                Daftar Slip Gaji — {formatPeriodMonthYear(selectedMonth, selectedYear)}
              </CardTitle>
              <CardDescription>
                Klik <strong>Buka Slip</strong> untuk meninjau, mengedit lembur/bonus/potongan, membulatkan DIGENAPIN, cetak PDF, atau tandai Dibayar.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {loadingPeriod ? (
                <div className="p-10 text-center text-slate-500 text-sm">Memuat data periode gaji...</div>
              ) : slips.length === 0 ? (
                <div className="p-10 text-center space-y-3">
                  <p className="text-slate-600 font-semibold">
                    Belum ada draft slip gaji untuk <strong>{formatPeriodMonthYear(selectedMonth, selectedYear)}</strong>.
                  </p>
                  <p className="text-xs text-slate-500">
                    Pastikan tarif di tab <strong>Pengaturan Profil Gaji</strong> sudah sesuai, lalu klik tombol di bawah untuk menarik data otomatis.
                  </p>
                  <Button
                    type="button"
                    onClick={handleGenerateOrRefresh}
                    disabled={generating}
                    className="h-11 px-6 bg-blue-700 hover:bg-blue-800 text-white font-extrabold rounded-xl"
                  >
                    <RefreshCw className={`h-4 w-4 mr-2 ${generating ? 'animate-spin' : ''}`} />
                    Buat / Tarik Draft Gaji Periode Ini
                  </Button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50">
                        <TableHead className="font-extrabold">Pegawai &amp; Jabatan</TableHead>
                        <TableHead className="text-right font-extrabold">Gaji Pokok</TableHead>
                        <TableHead className="text-right font-extrabold">Jasa Setrika &amp; Satuan</TableHead>
                        <TableHead className="text-right font-extrabold">Bonus &amp; Lembur</TableHead>
                        <TableHead className="text-right font-extrabold">Total Potongan</TableHead>
                        <TableHead className="text-right font-extrabold">Total Diterima (DIGENAPIN)</TableHead>
                        <TableHead className="text-center font-extrabold">Status</TableHead>
                        <TableHead className="text-right font-extrabold">Aksi</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {slips.map((slip) => {
                        const cat = summarizeSlipCategories(slip.items || []);
                        return (
                          <TableRow key={slip.id} className="hover:bg-slate-50/80">
                            <TableCell>
                              <div className="font-extrabold text-slate-900">
                                {slip.employee_name_snapshot}
                              </div>
                              <div className="text-xs text-slate-500">
                                {slip.position_label_snapshot}
                                {slip.branch_name_snapshot ? ` • ${slip.branch_name_snapshot.replace('Laundry Pro 88 - ', '')}` : ''}
                              </div>
                            </TableCell>
                            <TableCell className="text-right font-semibold">
                              {formatPayrollRp(cat.baseSalary)}
                            </TableCell>
                            <TableCell className="text-right font-semibold text-indigo-700">
                              {formatPayrollRp(cat.productionCommission)}
                            </TableCell>
                            <TableCell className="text-right font-semibold text-blue-700">
                              {formatPayrollRp(cat.bonusAndOvertime)}
                            </TableCell>
                            <TableCell className="text-right font-semibold text-rose-700">
                              {slip.total_deductions > 0 ? `-${formatPayrollRp(slip.total_deductions)}` : 'Rp 0'}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="font-black text-emerald-800">
                                {formatPayrollRp(slip.rounded_take_home_pay)}
                              </div>
                              {slip.rounding_diff !== 0 && (
                                <div className="text-[11px] text-slate-500">
                                  Pembulatan {formatSignedRp(slip.rounding_diff)}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="text-center">
                              <Badge variant="outline" className={`font-bold ${getStatusBadgeClass(slip.status)}`}>
                                {PAYROLL_STATUS_LABELS[slip.status]}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right">
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => {
                                  setActiveSlipId(slip.id);
                                  setSubView('editor');
                                }}
                                className="h-9 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold"
                              >
                                Buka Slip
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
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-VIEW 2: EDITOR & PRATINJAU SLIP GAJI PER PEGAWAI               */}
      {/* =================================================================== */}
      {subView === 'editor' && activeSlip && currentPeriod && (
        <div className="space-y-4">
          {/* Top Bar: Back + Employee Switcher + Export Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-2xl p-3 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setSubView('overview')}
                className="h-10 rounded-xl font-bold"
              >
                <ArrowLeft className="h-4 w-4 mr-1.5" />
                Daftar Periode
              </Button>

              <Select
                value={activeSlip.id}
                onValueChange={(v) => {
                  setActiveSlipId(v);
                }}
              >
                <SelectTrigger className="h-10 w-[230px] rounded-xl font-extrabold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {slips.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.employee_name_snapshot} ({s.position_label_snapshot})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Badge variant="outline" className={`h-8 px-3 font-extrabold ${getStatusBadgeClass(activeSlip.status)}`}>
                {PAYROLL_STATUS_LABELS[activeSlip.status]}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700 bg-slate-50 border rounded-xl px-3 h-10 cursor-pointer">
                <Checkbox
                  checked={hideZeroRowsOnExport}
                  onCheckedChange={(v) => setHideZeroRowsOnExport(Boolean(v))}
                />
                <span>Sembunyikan baris Rp0</span>
              </label>

              <Select
                value={pdfPaperSize}
                onValueChange={(v) => setPdfPaperSize(v as 'a5' | 'a4')}
              >
                <SelectTrigger className="h-10 w-[105px] rounded-xl text-xs font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="a5">PDF A5</SelectItem>
                  <SelectItem value="a4">PDF A4</SelectItem>
                </SelectContent>
              </Select>

              <Button
                type="button"
                variant="outline"
                onClick={() => handleExportPdf('download')}
                className="h-10 rounded-xl font-bold border-blue-300 text-blue-800 hover:bg-blue-50"
              >
                <Download className="h-4 w-4 mr-1.5" />
                Download PDF
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() => handleExportPdf('print')}
                className="h-10 rounded-xl font-bold"
              >
                <Printer className="h-4 w-4 mr-1.5" />
                Print
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={handleCopyWaText}
                className="h-10 rounded-xl font-bold"
              >
                <Copy className="h-4 w-4 mr-1.5" />
                Salin WA
              </Button>

              <Button
                type="button"
                onClick={handleOpenWhatsApp}
                className="h-10 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              >
                <MessageCircle className="h-4 w-4 mr-1.5" />
                Kirim WA
              </Button>
            </div>
          </div>

          {/* Slip Preview & Inline Editor Card */}
          <Card className="border-slate-300 rounded-2xl overflow-hidden shadow-md bg-white">
            {/* Slip Kop Header */}
            <div className="bg-slate-900 text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold tracking-widest uppercase text-slate-300">
                  LAUNDRY PRO 88 — SLIP GAJI BULANAN
                </div>
                <h3 className="text-xl font-black mt-0.5">
                  GAJI BULAN {formatPeriodMonthYear(currentPeriod.period_month, currentPeriod.period_year).toUpperCase()}
                </h3>
                <div className="text-xs text-slate-300 mt-1">
                  Periode Cut-off: {formatDateIdShort(currentPeriod.start_date)} s/d {formatDateIdShort(currentPeriod.end_date)}
                </div>
              </div>
              <div className="bg-slate-800 border border-slate-700 rounded-xl px-4 py-2.5 text-right">
                <div className="text-xs text-slate-300">PEGAWAI</div>
                <div className="text-lg font-black">{activeSlip.employee_name_snapshot}</div>
                <div className="text-xs text-emerald-300 font-semibold">
                  {activeSlip.position_label_snapshot}
                  {activeSlip.branch_name_snapshot ? ` • ${activeSlip.branch_name_snapshot.replace('Laundry Pro 88 - ', '')}` : ''}
                </div>
              </div>
            </div>

            <CardContent className="p-4 sm:p-5 space-y-5">
              {/* SECTION A: PENDAPATAN */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-black uppercase tracking-wide text-blue-900">
                    A. Rincian Pendapatan
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setAuditModalMode('revenue')}
                      className="h-8 text-xs rounded-lg font-bold border-slate-300"
                    >
                      <Building2 className="h-3.5 w-3.5 mr-1" />
                      Cek Omzet Cabang
                    </Button>
                    {activeSlip.status === 'DRAFT' && (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setNewItemLabel('');
                          setNewItemQty('1');
                          setNewItemPrice('');
                          setAddItemModal('EARNING');
                        }}
                        className="h-8 text-xs rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold"
                      >
                        <Plus className="h-3.5 w-3.5 mr-1" />
                        Tambah Bonus / Item
                      </Button>
                    )}
                  </div>
                </div>

                <div className="border rounded-xl overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-blue-50/70">
                        <TableHead className="w-10 text-center font-extrabold">No</TableHead>
                        <TableHead className="font-extrabold">Item</TableHead>
                        <TableHead className="w-28 text-right font-extrabold">Jumlah</TableHead>
                        <TableHead className="w-40 text-right font-extrabold">Satuan Harga</TableHead>
                        <TableHead className="w-40 text-right font-extrabold">Total</TableHead>
                        {activeSlip.status === 'DRAFT' && <TableHead className="w-12" />}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {earningItems.map(({ it, origIdx }, idx) => {
                        const sub = computeItemSubtotal(it);
                        const isEditable = activeSlip.status === 'DRAFT';
                        return (
                          <TableRow key={`${it.item_code}-${origIdx}`}>
                            <TableCell className="text-center font-bold text-slate-500">
                              {idx + 1}
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {isEditable && it.source_type === 'MANUAL' ? (
                                  <Input
                                    value={it.item_label}
                                    onChange={(e) =>
                                      handleItemFieldChange(origIdx, 'item_label', e.target.value)
                                    }
                                    className="h-8 max-w-[260px] text-sm font-bold"
                                  />
                                ) : (
                                  <span className="font-bold text-slate-900">{it.item_label}</span>
                                )}
                                <Badge variant="outline" className="text-[10px] font-semibold text-slate-500">
                                  {PAYROLL_SOURCE_LABELS[it.source_type]}
                                </Badge>
                                {it.is_overridden_by_owner && it.source_type !== 'MANUAL' && (
                                  <Badge variant="outline" className="text-[10px] border-amber-300 bg-amber-50 text-amber-800">
                                    Diedit Owner
                                  </Badge>
                                )}
                                {it.item_code === 'IRON_SATUAN' && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setAuditModalMode('satuan')}
                                    className="h-6 px-2 text-[11px] font-extrabold text-indigo-700 hover:bg-indigo-50"
                                  >
                                    <Eye className="h-3 w-3 mr-1" />
                                    Lihat Rincian Satuan ({auditDetails?.satuan_units.length ?? '...'})
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="text-right">
                              {isEditable ? (
                                <Input
                                  type="number"
                                  min={0}
                                  step="any"
                                  value={it.quantity}
                                  onChange={(e) =>
                                    handleItemFieldChange(origIdx, 'quantity', e.target.value)
                                  }
                                  className="h-9 text-right font-bold"
                                />
                              ) : (
                                <span className="font-bold">{Number(it.quantity).toLocaleString('id-ID')}</span>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              {isEditable ? (
                                <Input
                                  type="number"
                                  min={0}
                                  step="any"
                                  value={it.unit_price}
                                  onChange={(e) =>
                                    handleItemFieldChange(origIdx, 'unit_price', e.target.value)
                                  }
                                  className="h-9 text-right font-bold"
                                />
                              ) : (
                                <span className="font-semibold">{formatPayrollRp(it.unit_price)}</span>
                              )}
                            </TableCell>
                            <TableCell className="text-right font-extrabold text-slate-900">
                              {formatPayrollRp(sub)}
                            </TableCell>
                            {isEditable && (
                              <TableCell className="text-center">
                                {it.source_type === 'MANUAL' && (
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    onClick={() => handleRemoveDraftItem(origIdx)}
                                    className="h-8 w-8 text-rose-600 hover:bg-rose-50"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                )}
                              </TableCell>
                            )}
                          </TableRow>
                        );
                      })}
                      <TableRow className="bg-blue-50 font-black">
                        <TableCell colSpan={4} className="text-right text-blue-950 text-sm">
                          Total Gaji (Pendapatan Kotor)
                        </TableCell>
                        <TableCell className="text-right text-blue-950 text-base">
                          {formatPayrollRp(editorTotals.grossSalary)}
                        </TableCell>
                        {activeSlip.status === 'DRAFT' && <TableCell />}
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>
              </div>

              {/* SECTION B: POTONGAN */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-black uppercase tracking-wide text-rose-900">
                    B. Potongan
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setAuditModalMode('kasbon')}
                      className="h-8 text-xs rounded-lg font-bold border-rose-200 text-rose-800 hover:bg-rose-50"
                    >
                      <Eye className="h-3.5 w-3.5 mr-1" />
                      Rincian Kasbon ({auditDetails?.kasbon_items.length ?? '...'})
                    </Button>
                    {activeSlip.status === 'DRAFT' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setNewItemLabel('');
                          setNewItemQty('1');
                          setNewItemPrice('');
                          setAddItemModal('DEDUCTION');
                        }}
                        className="h-8 text-xs rounded-lg border-rose-300 text-rose-700 hover:bg-rose-50 font-bold"
                      >
                        <Plus className="h-3.5 w-3.5 mr-1" />
                        Tambah Potongan
                      </Button>
                    )}
                  </div>
                </div>

                <div className="border rounded-xl overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-rose-50/70">
                        <TableHead className="w-10 text-center font-extrabold">No</TableHead>
                        <TableHead className="font-extrabold">Item Potongan</TableHead>
                        <TableHead className="w-28 text-right font-extrabold">Jumlah</TableHead>
                        <TableHead className="w-40 text-right font-extrabold">Satuan Harga</TableHead>
                        <TableHead className="w-40 text-right font-extrabold">Total</TableHead>
                        {activeSlip.status === 'DRAFT' && <TableHead className="w-12" />}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {deductionItems.map(({ it, origIdx }, idx) => {
                        const sub = computeItemSubtotal(it);
                        const isEditable = activeSlip.status === 'DRAFT';
                        return (
                          <TableRow key={`${it.item_code}-${origIdx}`}>
                            <TableCell className="text-center font-bold text-slate-500">
                              {idx + 1}
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {isEditable && it.source_type === 'MANUAL' && it.item_code !== 'DEDUCTION_KASBON_CUCI' ? (
                                  <Input
                                    value={it.item_label}
                                    onChange={(e) =>
                                      handleItemFieldChange(origIdx, 'item_label', e.target.value)
                                    }
                                    className="h-8 max-w-[260px] text-sm font-bold"
                                  />
                                ) : (
                                  <span className="font-bold text-slate-900">{it.item_label}</span>
                                )}
                                <Badge variant="outline" className="text-[10px] font-semibold text-slate-500">
                                  {PAYROLL_SOURCE_LABELS[it.source_type]}
                                </Badge>
                              </div>
                            </TableCell>
                            <TableCell className="text-right">
                              {isEditable ? (
                                <Input
                                  type="number"
                                  min={0}
                                  step="any"
                                  value={it.quantity}
                                  onChange={(e) =>
                                    handleItemFieldChange(origIdx, 'quantity', e.target.value)
                                  }
                                  className="h-9 text-right font-bold"
                                />
                              ) : (
                                <span className="font-bold">{Number(it.quantity).toLocaleString('id-ID')}</span>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              {isEditable ? (
                                <Input
                                  type="number"
                                  min={0}
                                  step="any"
                                  value={it.unit_price}
                                  onChange={(e) =>
                                    handleItemFieldChange(origIdx, 'unit_price', e.target.value)
                                  }
                                  className="h-9 text-right font-bold"
                                />
                              ) : (
                                <span className="font-semibold">{formatPayrollRp(it.unit_price)}</span>
                              )}
                            </TableCell>
                            <TableCell className="text-right font-extrabold text-rose-700">
                              -{formatPayrollRp(sub)}
                            </TableCell>
                            {isEditable && (
                              <TableCell className="text-center">
                                {it.source_type === 'MANUAL' && it.item_code !== 'DEDUCTION_KASBON_CUCI' && (
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    onClick={() => handleRemoveDraftItem(origIdx)}
                                    className="h-8 w-8 text-rose-600 hover:bg-rose-50"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                )}
                              </TableCell>
                            )}
                          </TableRow>
                        );
                      })}
                      <TableRow className="bg-rose-50 font-black">
                        <TableCell colSpan={4} className="text-right text-rose-950 text-sm">
                          Total Potongan
                        </TableCell>
                        <TableCell className="text-right text-rose-950 text-base">
                          -{formatPayrollRp(editorTotals.totalDeductions)}
                        </TableCell>
                        {activeSlip.status === 'DRAFT' && <TableCell />}
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>
              </div>

              {/* SECTION C: JUMLAH / DIGENAPIN + CATATAN */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                <div className="lg:col-span-5 space-y-2">
                  <Label className="text-xs font-extrabold uppercase text-slate-600">
                    Catatan Owner (opsional — tampil di slip)
                  </Label>
                  <Textarea
                    rows={4}
                    value={draftNotes}
                    disabled={activeSlip.status !== 'DRAFT'}
                    onChange={(e) => {
                      setDraftNotes(e.target.value);
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="Contoh: Transfer ke BCA a.n. pegawai, bonus tambahan bulan ini..."
                    className="rounded-xl"
                  />
                  {activeSlip.paid_at && (
                    <div className="text-xs text-emerald-700 font-bold">
                      Dibayar pada: {new Date(activeSlip.paid_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB
                      {activeSlip.recorded_expense_id ? ' • Sudah dicatat ke Laporan Pengeluaran' : ''}
                    </div>
                  )}
                </div>

                <div className="lg:col-span-7 bg-emerald-950 text-white rounded-2xl p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-emerald-100">
                    <span>Gaji Bersih Terhitung (Gaji Kotor − Potongan):</span>
                    <span className="font-extrabold text-base text-white">
                      {formatPayrollRp(editorTotals.netSalaryCalculated)}
                    </span>
                  </div>

                  <div className="border-t border-emerald-800 pt-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label className="text-sm font-black uppercase tracking-wide text-emerald-300">
                        JUMLAH / DIGENAPIN (Gaji Dibayarkan)
                      </Label>
                      {activeSlip.status === 'DRAFT' && (
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setDraftRoundedPay(
                                String(roundUpToStep(editorTotals.netSalaryCalculated, 10000))
                              );
                              setHasUnsavedChanges(true);
                            }}
                            className="h-7 text-xs font-extrabold rounded-lg bg-emerald-800 text-emerald-100 hover:bg-emerald-700 border border-emerald-600"
                          >
                            Bulatkan +Rp10.000
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setDraftRoundedPay(
                                String(roundUpToStep(editorTotals.netSalaryCalculated, 50000))
                              );
                              setHasUnsavedChanges(true);
                            }}
                            className="h-7 text-xs font-extrabold rounded-lg bg-emerald-800 text-emerald-100 hover:bg-emerald-700 border border-emerald-600"
                          >
                            Bulatkan +Rp50.000
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setDraftRoundedPay(String(Math.round(editorTotals.netSalaryCalculated)));
                              setHasUnsavedChanges(true);
                            }}
                            className="h-7 text-xs font-bold text-emerald-200 hover:bg-emerald-900"
                          >
                            Reset Pas
                          </Button>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      {activeSlip.status === 'DRAFT' ? (
                        <Input
                          type="number"
                          min={0}
                          step={500}
                          value={draftRoundedPay}
                          onChange={(e) => {
                            setDraftRoundedPay(e.target.value);
                            setHasUnsavedChanges(true);
                          }}
                          className="h-12 max-w-[240px] bg-white text-slate-900 text-xl font-black rounded-xl"
                        />
                      ) : (
                        <div className="text-2xl font-black text-white">
                          {formatPayrollRp(editorTotals.roundedTakeHomePay)}
                        </div>
                      )}

                      <div className="text-right">
                        <div className="text-xs text-emerald-200">Selisih pembulatan:</div>
                        <div
                          className={`text-sm font-black ${
                            editorTotals.roundingDiff > 0
                              ? 'text-amber-300'
                              : editorTotals.roundingDiff < 0
                                ? 'text-rose-300'
                                : 'text-emerald-200'
                          }`}
                        >
                          {formatSignedRp(editorTotals.roundingDiff)}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Action Footer Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t">
                <div className="text-xs text-slate-500">
                  {hasUnsavedChanges ? (
                    <span className="text-amber-700 font-extrabold">
                      • Ada perubahan yang belum disimpan
                    </span>
                  ) : (
                    <span>Semua angka sudah tersimpan di database.</span>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {activeSlip.status === 'DRAFT' && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={savingSlip}
                        onClick={handleSaveDraft}
                        className="h-11 px-5 rounded-xl font-extrabold border-slate-300"
                      >
                        <Save className="h-4 w-4 mr-1.5" />
                        {savingSlip ? 'Menyimpan...' : 'Simpan Draft'}
                      </Button>
                      <Button
                        type="button"
                        disabled={savingSlip}
                        onClick={() => handleSetSlipStatus('FINALIZED')}
                        className="h-11 px-5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-extrabold"
                      >
                        <Lock className="h-4 w-4 mr-1.5" />
                        Finalisasi / Kunci Slip
                      </Button>
                    </>
                  )}

                  {activeSlip.status === 'FINALIZED' && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={savingSlip}
                      onClick={() => handleSetSlipStatus('DRAFT')}
                      className="h-11 px-4 rounded-xl border-amber-300 text-amber-800 hover:bg-amber-50 font-extrabold"
                    >
                      <Unlock className="h-4 w-4 mr-1.5" />
                      Buka Kunci (Revisi)
                    </Button>
                  )}

                  {activeSlip.status !== 'PAID' && (
                    <Button
                      type="button"
                      disabled={savingSlip}
                      onClick={handleOpenMarkPaid}
                      className="h-11 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold"
                    >
                      <CheckCircle2 className="h-4 w-4 mr-1.5" />
                      Tandai Sudah Dibayar (PAID)
                    </Button>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-VIEW 3: PENGATURAN PROFIL GAJI PEGAWAI                         */}
      {/* =================================================================== */}
      {subView === 'profiles' && (
        <Card className="border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <CardHeader className="bg-slate-50/70 border-b pb-3">
            <CardTitle className="text-base font-extrabold text-slate-900">
              Pengaturan Profil &amp; Tarif Gaji Pegawai
            </CardTitle>
            <CardDescription>
              Atur Gaji Pokok, tarif lembur, tarif delivery pickup, bonus jatah cuci &amp; kerajinan, serta bonus omzet cabang (&gt;Rp35 jt) per pegawai.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {loadingEmployees ? (
              <div className="p-8 text-center text-slate-500 text-sm">Memuat daftar pegawai...</div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-slate-50">
                      <TableHead className="font-extrabold">Pegawai &amp; Cabang</TableHead>
                      <TableHead className="font-extrabold">Jabatan Slip</TableHead>
                      <TableHead className="text-right font-extrabold">Gaji Pokok</TableHead>
                      <TableHead className="text-right font-extrabold">Lembur (Hari / Jam)</TableHead>
                      <TableHead className="text-right font-extrabold">Delivery</TableHead>
                      <TableHead className="text-right font-extrabold">Cuci / Kerajinan</TableHead>
                      <TableHead className="font-extrabold">Bonus Omzet</TableHead>
                      <TableHead className="text-right font-extrabold">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {employees.map((emp) => {
                      const p = emp.profile;
                      const rateText = p.revenue_bonus_enabled
                        ? Object.entries(p.revenue_bonus_rates || {})
                            .filter(([, v]) => Number(v) > 0)
                            .map(([k, v]) => `${k}: ${formatPayrollRp(Number(v))}`)
                            .join(' • ') || 'Aktif (belum ada tarif cabang)'
                        : 'Nonaktif';

                      return (
                        <TableRow key={emp.user_id}>
                          <TableCell>
                            <div className="font-extrabold text-slate-900">{emp.full_name}</div>
                            <div className="text-xs text-slate-500">
                              {emp.store_name ? emp.store_name.replace('Laundry Pro 88 - ', '') : 'Semua Cabang'} • Role: {emp.app_role}
                            </div>
                          </TableCell>
                          <TableCell className="font-bold text-slate-700">{p.position_label}</TableCell>
                          <TableCell className="text-right font-bold">
                            {formatPayrollRp(p.base_salary)}
                          </TableCell>
                          <TableCell className="text-right text-xs font-semibold">
                            {formatPayrollRp(p.overtime_daily_rate)} / {formatPayrollRp(p.overtime_hourly_rate)}
                          </TableCell>
                          <TableCell className="text-right text-xs font-semibold">
                            {formatPayrollRp(p.delivery_pickup_rate)}/unit
                          </TableCell>
                          <TableCell className="text-right text-xs font-semibold">
                            {formatPayrollRp(p.default_laundry_allowance)} / {formatPayrollRp(p.default_attendance_bonus)}
                          </TableCell>
                          <TableCell className="text-xs">
                            {p.revenue_bonus_enabled ? (
                              <div className="text-indigo-800 font-bold">
                                <div>&gt;{formatPayrollRp(p.revenue_bonus_threshold)}</div>
                                <div className="text-[11px] font-normal text-slate-600">{rateText}</div>
                              </div>
                            ) : (
                              <span className="text-slate-400">Nonaktif</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => handleOpenEditProfile(emp)}
                              className="h-9 rounded-xl font-bold"
                            >
                              <Edit3 className="h-3.5 w-3.5 mr-1" />
                              Atur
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
      )}

      {/* =================================================================== */}
      {/* MODAL 1: TAMBAH ITEM BONUS / POTONGAN MANUAL                        */}
      {/* =================================================================== */}
      <Dialog open={addItemModal !== null} onOpenChange={(o) => !o && setAddItemModal(null)}>
        <DialogContent className="rounded-2xl max-w-md">
          <DialogHeader>
            <DialogTitle className="font-black">
              {addItemModal === 'EARNING' ? 'Tambah Bonus / Item Pendapatan' : 'Tambah Potongan Khusus'}
            </DialogTitle>
            <DialogDescription>
              Baris manual ini akan disimpan pada slip periode ini dan tidak tertimpa saat Refresh Data Otomatis.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="font-bold">Nama Item *</Label>
              <Input
                value={newItemLabel}
                onChange={(e) => setNewItemLabel(e.target.value)}
                placeholder={
                  addItemModal === 'EARNING'
                    ? 'Contoh: Bonus Asisten / Pengganti Kasir'
                    : 'Contoh: Potongan Seragam / Keterlambatan'
                }
                className="h-11 rounded-xl"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="font-bold">Jumlah</Label>
                <Input
                  type="number"
                  min={0}
                  step="any"
                  value={newItemQty}
                  onChange={(e) => setNewItemQty(e.target.value)}
                  className="h-11 rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <Label className="font-bold">Satuan Harga (Rp)</Label>
                <Input
                  type="number"
                  min={0}
                  value={newItemPrice}
                  onChange={(e) => setNewItemPrice(e.target.value)}
                  placeholder="0"
                  className="h-11 rounded-xl"
                />
              </div>
            </div>
            <div className="bg-slate-50 border rounded-xl p-3 flex items-center justify-between text-sm">
              <span className="font-semibold text-slate-600">Subtotal Otomatis:</span>
              <span className="font-black text-slate-900">
                {formatPayrollRp(Math.max(0, Number(newItemQty || 0)) * Math.max(0, Number(newItemPrice || 0)))}
              </span>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setAddItemModal(null)} className="rounded-xl">
              Batal
            </Button>
            <Button type="button" onClick={handleConfirmAddItem} className="rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-bold">
              Tambahkan ke Slip
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* =================================================================== */}
      {/* MODAL 2: AUDIT RINCIAN SATUAN / KASBON / OMZET CABANG               */}
      {/* =================================================================== */}
      <Dialog open={auditModalMode !== null} onOpenChange={(o) => !o && setAuditModalMode(null)}>
        <DialogContent className="rounded-2xl max-w-2xl max-h-[82vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-black">
              {auditModalMode === 'satuan'
                ? `Rincian Nota Satuan — ${activeSlip?.employee_name_snapshot}`
                : auditModalMode === 'kasbon'
                  ? `Rincian Kasbon — ${activeSlip?.employee_name_snapshot}`
                  : `Ringkasan Omzet Bersih Per Cabang`}
            </DialogTitle>
            <DialogDescription>
              Cut-off {formatDateIdShort(currentPeriod?.start_date)} s/d {formatDateIdShort(currentPeriod?.end_date)} (WIB)
            </DialogDescription>
          </DialogHeader>

          {loadingAudit ? (
            <div className="p-6 text-center text-slate-500 text-sm">Memuat rincian audit...</div>
          ) : auditModalMode === 'satuan' ? (
            auditDetails?.satuan_units.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Kode Order</TableHead>
                    <TableHead>Layanan</TableHead>
                    <TableHead>Selesai</TableHead>
                    <TableHead className="text-right">Jasa Final</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {auditDetails.satuan_units.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell className="font-bold">
                        {u.order_code || '-'}
                        <div className="text-[11px] text-slate-500">{u.customer_name}</div>
                      </TableCell>
                      <TableCell>
                        <div className="font-semibold">{u.service_name}</div>
                        {u.is_adjusted && (
                          <div className="text-[11px] text-amber-700 font-bold">
                            Adjust Owner{u.adjustment_note ? `: ${u.adjustment_note}` : ''}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-slate-600">
                        {formatDateIdShort(u.completed_at)}
                      </TableCell>
                      <TableCell className="text-right font-extrabold text-indigo-800">
                        {formatPayrollRp(u.final_commission)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <div className="p-6 text-center text-slate-500 text-sm">
                Tidak ada unit satuan selesai untuk pegawai ini pada periode cut-off.
              </div>
            )
          ) : auditModalMode === 'kasbon' ? (
            auditDetails?.kasbon_items.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tanggal</TableHead>
                    <TableHead>Alasan &amp; Jalur</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Nominal</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {auditDetails.kasbon_items.map((k) => (
                    <TableRow key={k.id}>
                      <TableCell className="text-xs font-semibold">
                        {formatDateIdShort(k.effective_date)}
                      </TableCell>
                      <TableCell>
                        <div className="font-semibold text-sm">{k.reason}</div>
                        <div className="text-[11px] text-slate-500">
                          {k.channel === 'CASH_DRAWER' ? 'Laci Kasir' : 'Transfer Pusat'} • Periode {k.payroll_period}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-[11px] font-bold">
                          {k.linked_to_this_slip ? 'Terpotong di Slip Ini' : k.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-extrabold text-rose-700">
                        {formatPayrollRp(k.amount)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <div className="p-6 text-center text-slate-500 text-sm">
                Tidak ada kasbon disetujui/dicairkan yang belum dipotong untuk pegawai ini.
              </div>
            )
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cabang</TableHead>
                  <TableHead className="text-right">Omzet Bersih Periode</TableHead>
                  <TableHead className="text-right">Kelebihan &gt;Rp35 jt (Poin)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(auditDetails?.branch_revenues || []).map((r) => {
                  const pts = Math.floor(Math.max(0, Number(r.net_revenue || 0) - 35000000) / 1000000);
                  return (
                    <TableRow key={r.store_id}>
                      <TableCell className="font-bold">
                        {r.store_name} ({r.branch_code})
                      </TableCell>
                      <TableCell className="text-right font-extrabold">
                        {formatPayrollRp(r.net_revenue)}
                      </TableCell>
                      <TableCell className="text-right font-bold text-indigo-700">
                        {pts} poin
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </DialogContent>
      </Dialog>

      {/* =================================================================== */}
      {/* MODAL 3: KONFIRMASI TANDAI SUDAH DIBAYAR (PAID)                     */}
      {/* =================================================================== */}
      <Dialog open={markPaidOpen} onOpenChange={setMarkPaidOpen}>
        <DialogContent className="rounded-2xl max-w-md">
          <DialogHeader>
            <DialogTitle className="font-black text-emerald-900">
              Konfirmasi Pembayaran Slip Gaji
            </DialogTitle>
            <DialogDescription>
              Slip gaji <strong>{activeSlip?.employee_name_snapshot}</strong> sebesar{' '}
              <strong>{formatPayrollRp(editorTotals.roundedTakeHomePay)}</strong> akan dikunci sebagai{' '}
              <strong>SUDAH DIBAYAR (PAID)</strong>.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-sm">
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 space-y-1">
              <div className="font-extrabold">Yang terjadi otomatis saat dikonfirmasi:</div>
              <div>• Slip dikunci permanen dan waktu pembayaran (`paid_at`) dicatat.</div>
              <div>• Seluruh kasbon pegawai pada periode ini otomatis ditandai <strong>DEDUCTED</strong> agar tidak terpotong ulang bulan depan.</div>
            </div>

            <label className="flex items-start gap-2.5 p-3 border rounded-xl cursor-pointer hover:bg-slate-50">
              <Checkbox
                checked={recordExpenseOnPaid}
                onCheckedChange={(v) => setRecordExpenseOnPaid(Boolean(v))}
                className="mt-0.5"
              />
              <div className="space-y-0.5">
                <div className="font-bold text-slate-900">
                  Catat otomatis total gaji dibayar ke Laporan Pengeluaran Cabang/Pusat
                </div>
                <div className="text-xs text-slate-500">
                  Biarkan tidak dicentang jika Owner sudah mencatat biaya gaji secara manual di Pengeluaran / Biaya Tetap agar tidak dobel.
                </div>
              </div>
            </label>

            {recordExpenseOnPaid && (
              <div className="space-y-1">
                <Label className="text-xs font-bold">Alokasi Cabang Pencatatan Pengeluaran</Label>
                <Select value={expenseStoreIdOnPaid} onValueChange={setExpenseStoreIdOnPaid}>
                  <SelectTrigger className="h-10 rounded-xl">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="EMP_BRANCH">Cabang Penempatan Pegawai (Otomatis)</SelectItem>
                    {userStores
                      .filter((s) => s.is_active !== false)
                      .map((s) => (
                        <SelectItem key={s.store_id} value={s.store_id}>
                          {s.store_name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setMarkPaidOpen(false)} className="rounded-xl">
              Batal
            </Button>
            <Button
              type="button"
              disabled={markingPaid}
              onClick={handleConfirmMarkPaid}
              className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold"
            >
              {markingPaid ? 'Memproses...' : 'Ya, Tandai Sudah Dibayar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* =================================================================== */}
      {/* MODAL 4: EDIT PROFIL GAJI PEGAWAI                                   */}
      {/* =================================================================== */}
      <Dialog
        open={editingProfileEmp !== null}
        onOpenChange={(o) => !o && setEditingProfileEmp(null)}
      >
        <DialogContent className="rounded-2xl max-w-lg max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-black">
              Profil Gaji — {editingProfileEmp?.full_name}
            </DialogTitle>
            <DialogDescription>
              Tarif ini dipakai otomatis saat Owner membuat / menarik draft slip gaji bulanan.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Label Jabatan di Slip</Label>
                <Input
                  value={profForm.position_label}
                  onChange={(e) => setProfForm((f) => ({ ...f, position_label: e.target.value }))}
                  placeholder="Kasir / Setrika / Manager"
                  className="h-10 rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Gaji Pokok (Rp)</Label>
                <Input
                  type="number"
                  min={0}
                  value={profForm.base_salary}
                  onChange={(e) => setProfForm((f) => ({ ...f, base_salary: e.target.value }))}
                  className="h-10 rounded-xl"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Lembur /hari</Label>
                <Input
                  type="number"
                  min={0}
                  value={profForm.overtime_daily_rate}
                  onChange={(e) => setProfForm((f) => ({ ...f, overtime_daily_rate: e.target.value }))}
                  className="h-10 rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Lembur /jam</Label>
                <Input
                  type="number"
                  min={0}
                  value={profForm.overtime_hourly_rate}
                  onChange={(e) => setProfForm((f) => ({ ...f, overtime_hourly_rate: e.target.value }))}
                  className="h-10 rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Delivery /unit</Label>
                <Input
                  type="number"
                  min={0}
                  value={profForm.delivery_pickup_rate}
                  onChange={(e) => setProfForm((f) => ({ ...f, delivery_pickup_rate: e.target.value }))}
                  className="h-10 rounded-xl"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Bonus Jatah Cuci (Default)</Label>
                <Input
                  type="number"
                  min={0}
                  value={profForm.default_laundry_allowance}
                  onChange={(e) =>
                    setProfForm((f) => ({ ...f, default_laundry_allowance: e.target.value }))
                  }
                  className="h-10 rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Bonus Kerajinan (Default)</Label>
                <Input
                  type="number"
                  min={0}
                  value={profForm.default_attendance_bonus}
                  onChange={(e) =>
                    setProfForm((f) => ({ ...f, default_attendance_bonus: e.target.value }))
                  }
                  className="h-10 rounded-xl"
                />
              </div>
            </div>

            <div className="border rounded-xl p-3.5 space-y-3 bg-indigo-50/40">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-extrabold text-indigo-950">
                    Bonus Omzet di Atas Target Cabang
                  </div>
                  <div className="text-xs text-slate-600">
                    Poin otomatis = FLOOR((Omzet Cabang − Batas) / 1.000.000) × Tarif Cabang
                  </div>
                </div>
                <Switch
                  checked={profForm.revenue_bonus_enabled}
                  onCheckedChange={(v) => setProfForm((f) => ({ ...f, revenue_bonus_enabled: v }))}
                />
              </div>

              {profForm.revenue_bonus_enabled && (
                <div className="space-y-3 pt-1">
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Batas Minimal Omzet Cabang (Rp)</Label>
                    <Input
                      type="number"
                      min={0}
                      value={profForm.revenue_bonus_threshold}
                      onChange={(e) =>
                        setProfForm((f) => ({ ...f, revenue_bonus_threshold: e.target.value }))
                      }
                      className="h-10 rounded-xl bg-white"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <Label className="text-xs font-bold">Tarif Pekayon (PKY)</Label>
                      <Input
                        type="number"
                        min={0}
                        value={profForm.rate_pky}
                        onChange={(e) => setProfForm((f) => ({ ...f, rate_pky: e.target.value }))}
                        className="h-10 rounded-xl bg-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs font-bold">Tarif Caman (CMN)</Label>
                      <Input
                        type="number"
                        min={0}
                        value={profForm.rate_cmn}
                        onChange={(e) => setProfForm((f) => ({ ...f, rate_cmn: e.target.value }))}
                        className="h-10 rounded-xl bg-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs font-bold">Tarif Patriot (PTR)</Label>
                      <Input
                        type="number"
                        min={0}
                        value={profForm.rate_ptr}
                        onChange={(e) => setProfForm((f) => ({ ...f, rate_ptr: e.target.value }))}
                        className="h-10 rounded-xl bg-white"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setEditingProfileEmp(null)}
              className="rounded-xl"
            >
              Batal
            </Button>
            <Button
              type="button"
              disabled={savingProfile}
              onClick={handleSaveProfile}
              className="rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white font-extrabold"
            >
              {savingProfile ? 'Menyimpan...' : 'Simpan Profil Gaji'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
