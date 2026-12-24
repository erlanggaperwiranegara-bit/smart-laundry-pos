import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Ban,
  Banknote,
  Calendar,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Edit2,
  Eye,
  FileSpreadsheet,
  History,
  Lock,
  Plus,
  RefreshCw,
  Settings,
  ShieldAlert,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { useDailyRevenueLedger } from '@/hooks/useDailyRevenueLedger';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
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
  KasbonDisburseModal,
  KasbonReviewModal,
  KasbonVoidModal,
} from '@/components/kasbon/KasbonModals';
import {
  DEFAULT_KASBON_SETTINGS,
  KASBON_AUDIT_ACTION_META,
  KASBON_CHANNEL_META,
  KASBON_STATUS_META,
  type KasbonAuditLogRow,
  type KasbonEmployeeRow,
  type KasbonRequestRow,
  type KasbonSettingsRow,
  type KasbonVoidReturnRow,
} from '@/types/kasbon';
import {
  computeEmployeePeriodUsage,
  evaluateKasbonCutoffWindow,
  exportKasbonPayrollToExcel,
  getKasbonEffectiveAmount,
  getWibNowParts,
  groupKasbonForPayroll,
  resolveEmployeeKasbonCap,
  suggestKasbonChannel,
} from '@/utils/kasbonHelpers';
import { formatDateIndoShort, formatDateTimeIndoShort } from '@/utils/warehouseHelpers';
import {
  formatRp,
  getBranchCodeByStore,
  getBranchNameById,
  isOwnerRole,
  ROLE_LABELS,
} from '@/types/laundryPro88';

type KasbonTab = 'submit' | 'drawer_payout' | 'owner_queue' | 'payroll' | 'audit' | 'settings';

const QUICK_AMOUNTS = [50000, 100000, 150000, 250000, 500000];

export const KasbonPage: React.FC = () => {
  usePageTitle('Kasbon Karyawan — Laundry Pro 88');
  const { user, appRole } = useAuth();
  const { currentStore, userStores } = useStore();
  const queryClient = useQueryClient();

  const isOwner = isOwnerRole(appRole);
  const canDisburseDrawer = isOwner || appRole === 'kasir' || appRole === 'manager';
  const activeStoreId = currentStore?.store_id || userStores[0]?.store_id || '';
  const wibNow = useMemo(() => getWibNowParts(), []);

  const [activeTab, setActiveTab] = useState<KasbonTab>(isOwner ? 'owner_queue' : 'submit');

  // Submit form state
  const [targetEmployeeId, setTargetEmployeeId] = useState<string>(user?.id || '');
  const [reqAmountInput, setReqAmountInput] = useState<string>('');
  const [reqReason, setReqReason] = useState<string>('');
  const [reqBranchId, setReqBranchId] = useState<string>(activeStoreId);
  const [isEmergencyOverride, setIsEmergencyOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Owner Queue filters
  const [queueStatusFilter, setQueueStatusFilter] = useState<string>('PENDING');
  const [queueBranchFilter, setQueueBranchFilter] = useState<string>('ALL');
  const [queueChannelFilter, setQueueChannelFilter] = useState<string>('ALL');

  // Payroll tab filter
  const [payrollPeriod, setPayrollPeriod] = useState<string>(wibNow.period);
  const [markingDeducted, setMarkingDeducted] = useState(false);

  // Modals
  const [reviewTarget, setReviewTarget] = useState<KasbonRequestRow | null>(null);
  const [disburseTarget, setDisburseTarget] = useState<KasbonRequestRow | null>(null);
  const [voidTarget, setVoidTarget] = useState<KasbonRequestRow | null>(null);
  const [previewProofUrl, setPreviewProofUrl] = useState<string | null>(null);
  const [payrollEditTarget, setPayrollEditTarget] = useState<KasbonRequestRow | null>(null);
  const [payrollEditPeriod, setPayrollEditPeriod] = useState<string>('');
  const [payrollEditReason, setPayrollEditReason] = useState<string>('');
  const [savingPayrollEdit, setSavingPayrollEdit] = useState(false);

  // Settings form state
  const [cfgCutoffStart, setCfgCutoffStart] = useState('15');
  const [cfgCutoffEnd, setCfgCutoffEnd] = useState('31');
  const [cfgStaffCap, setCfgStaffCap] = useState('500000');
  const [cfgManagerCap, setCfgManagerCap] = useState('750000');
  const [cfgDrawerMax, setCfgDrawerMax] = useState('150000');
  const [cfgMinReserve, setCfgMinReserve] = useState('200000');
  const [savingSettings, setSavingSettings] = useState(false);

  // Employee Cap Edit Modal
  const [capTarget, setCapTarget] = useState<KasbonEmployeeRow | null>(null);
  const [capOverrideInput, setCapOverrideInput] = useState('');
  const [capEligible, setCapEligible] = useState(true);
  const [capReason, setCapReason] = useState('');
  const [savingCap, setSavingCap] = useState(false);

  useEffect(() => {
    if (!targetEmployeeId && user?.id) setTargetEmployeeId(user.id);
  }, [user?.id, targetEmployeeId]);

  useEffect(() => {
    if (!reqBranchId && activeStoreId) setReqBranchId(activeStoreId);
  }, [activeStoreId, reqBranchId]);

  // 1. Settings
  const { data: settings = DEFAULT_KASBON_SETTINGS, refetch: refetchSettings } = useQuery({
    queryKey: ['kasbon-settings'],
    queryFn: async (): Promise<KasbonSettingsRow> => {
      const { data, error } = await (supabase as any)
        .from('kasbon_settings')
        .select('*')
        .eq('id', 1)
        .maybeSingle();
      if (error || !data) return DEFAULT_KASBON_SETTINGS;
      return data as KasbonSettingsRow;
    },
  });

  useEffect(() => {
    setCfgCutoffStart(String(settings.cutoff_start_day));
    setCfgCutoffEnd(String(settings.cutoff_end_day));
    setCfgStaffCap(String(Math.round(settings.default_staff_cap)));
    setCfgManagerCap(String(Math.round(settings.default_manager_cap)));
    setCfgDrawerMax(String(Math.round(settings.cash_drawer_max_amount)));
    setCfgMinReserve(String(Math.round(settings.min_drawer_reserve)));
  }, [settings]);

  // 2. Kasbon requests (RLS automatically scopes per role)
  const {
    data: requests = [],
    isLoading: loadingRequests,
    refetch: refetchRequests,
  } = useQuery({
    queryKey: ['kasbon-requests'],
    queryFn: async (): Promise<KasbonRequestRow[]> => {
      const { data, error } = await (supabase as any)
        .from('kasbon_requests')
        .select('*')
        .order('requested_at', { ascending: false });
      if (error) throw error;
      return (data || []) as KasbonRequestRow[];
    },
  });

  // 3. Active employees (for Owner submit-on-behalf, cap config, and Kasir pemberi selector)
  const { data: employees = [], refetch: refetchEmployees } = useQuery({
    queryKey: ['kasbon-employees'],
    queryFn: async (): Promise<KasbonEmployeeRow[]> => {
      const { data, error } = await supabase
        .from('users')
        .select('id, full_name, email, role, app_role, store_id, is_active, kasbon_cap_override, is_kasbon_eligible')
        .eq('is_active', true)
        .order('full_name', { ascending: true });
      if (error) return [];
      return (data || []) as unknown as KasbonEmployeeRow[];
    },
  });

  // 4. Open void returns for drawer estimation
  const { data: openVoidReturns = [] } = useQuery({
    queryKey: ['kasbon-open-void-returns', activeStoreId],
    enabled: canDisburseDrawer && !!activeStoreId,
    queryFn: async (): Promise<KasbonVoidReturnRow[]> => {
      const { data, error } = await (supabase as any)
        .from('kasbon_void_returns')
        .select('*')
        .eq('store_id', activeStoreId)
        .is('shift_id', null);
      if (error) return [];
      return (data || []) as KasbonVoidReturnRow[];
    },
  });

  // 5. Audit logs (Owner only)
  const { data: auditLogs = [], refetch: refetchAudit } = useQuery({
    queryKey: ['kasbon-audit-logs'],
    enabled: isOwner,
    queryFn: async (): Promise<KasbonAuditLogRow[]> => {
      const { data, error } = await (supabase as any)
        .from('kasbon_audit_logs')
        .select('*')
        .order('timestamp', { ascending: false })
        .limit(150);
      if (error) return [];
      return (data || []) as KasbonAuditLogRow[];
    },
  });

  // 6. Live cash drawer estimation for active branch (Modal 200rb + Cash Masuk - OPEX Laci - Refund - Kasbon Laci + Void Return)
  const { data: branchRevenue } = useDailyRevenueLedger(
    canDisburseDrawer && activeStoreId ? [activeStoreId] : []
  );

  const todayDateStr = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  const { data: todayCashDrawerExpenses = 0 } = useQuery({
    queryKey: ['kasbon-drawer-expenses', activeStoreId, todayDateStr],
    enabled: canDisburseDrawer && !!activeStoreId,
    queryFn: async (): Promise<number> => {
      const { data, error } = await (supabase as any)
        .from('expenses')
        .select('amount, funding_source, status')
        .eq('store_id', activeStoreId)
        .eq('expense_date', todayDateStr)
        .eq('funding_source', 'cash_drawer')
        .neq('status', 'VOIDED');
      if (error) return 0;
      return (data || []).reduce((s: number, e: { amount?: number }) => s + Number(e.amount || 0), 0);
    },
  });

  const openBranchKasbonDisbursed = useMemo(() => {
    return requests
      .filter(
        (r) =>
          r.status === 'DISBURSED' &&
          r.channel === 'CASH_DRAWER' &&
          !r.shift_id &&
          (r.disburse_branch_id || r.home_branch_id) === activeStoreId
      )
      .reduce((s, r) => s + getKasbonEffectiveAmount(r), 0);
  }, [requests, activeStoreId]);

  const openBranchVoidReturnsTotal = useMemo(
    () => openVoidReturns.reduce((s, r) => s + Number(r.amount || 0), 0),
    [openVoidReturns]
  );

  const estimatedActiveDrawerCash = useMemo(() => {
    const grossCash =
      (branchRevenue?.grossCash ??
        (branchRevenue?.cash || 0) + (branchRevenue?.cashRefunds || 0)) || 0;
    const cashRefunds = Number(branchRevenue?.cashRefunds || 0);
    // Standard opening drawer float Rp 200.000
    return Math.max(
      0,
      200000 +
        grossCash -
        todayCashDrawerExpenses -
        cashRefunds -
        openBranchKasbonDisbursed +
        openBranchVoidReturnsTotal
    );
  }, [
    branchRevenue,
    todayCashDrawerExpenses,
    openBranchKasbonDisbursed,
    openBranchVoidReturnsTotal,
  ]);

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['kasbon-requests'] });
    queryClient.invalidateQueries({ queryKey: ['kasbon-settings'] });
    queryClient.invalidateQueries({ queryKey: ['kasbon-audit-logs'] });
    queryClient.invalidateQueries({ queryKey: ['kasbon-open-void-returns'] });
    queryClient.invalidateQueries({ queryKey: ['shift-kasbon'] });
    void refetchRequests();
    void refetchSettings();
    void refetchEmployees();
    if (isOwner) void refetchAudit();
  };

  // Cutoff & Selected Employee Cap Context
  const cutoffInfo = useMemo(() => evaluateKasbonCutoffWindow(settings), [settings]);

  const employeeMap = useMemo(() => {
    const m = new Map<string, KasbonEmployeeRow>();
    employees.forEach((e) => m.set(e.id, e));
    return m;
  }, [employees]);

  const activeFormEmployee: KasbonEmployeeRow = useMemo(() => {
    const found = employeeMap.get(isOwner ? targetEmployeeId : user?.id || '');
    if (found) return found;
    return {
      id: user?.id || '',
      full_name: user?.full_name || user?.email || 'Karyawan',
      email: user?.email || '',
      role: 'staff',
      app_role: appRole,
      store_id: activeStoreId || null,
      is_active: true,
      kasbon_cap_override: null,
      is_kasbon_eligible: true,
    };
  }, [employeeMap, isOwner, targetEmployeeId, user, appRole, activeStoreId]);

  const activeFormCap = useMemo(
    () => resolveEmployeeKasbonCap(activeFormEmployee, settings),
    [activeFormEmployee, settings]
  );

  const activeFormUsed = useMemo(
    () => computeEmployeePeriodUsage(requests, activeFormEmployee.id, cutoffInfo.period),
    [requests, activeFormEmployee.id, cutoffInfo.period]
  );

  const activeFormRemaining = Math.max(0, activeFormCap - activeFormUsed);
  const myRequests = useMemo(
    () => requests.filter((r) => r.employee_id === user?.id),
    [requests, user?.id]
  );

  // Branch Drawer Payout Queue (APPROVED + CASH_DRAWER for accessible branches)
  const drawerPayoutQueue = useMemo(() => {
    const allowedBranchIds = new Set(userStores.map((s) => s.store_id));
    return requests.filter((r) => {
      if (r.status !== 'APPROVED' || r.channel !== 'CASH_DRAWER') return false;
      if (isOwner) return true;
      const b = r.disburse_branch_id || r.home_branch_id;
      return b ? allowedBranchIds.has(b) : false;
    });
  }, [requests, isOwner, userStores]);

  // Owner Queue Filtered
  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === 'PENDING').length,
    [requests]
  );
  const approvedCount = useMemo(
    () => requests.filter((r) => r.status === 'APPROVED').length,
    [requests]
  );

  const filteredOwnerQueue = useMemo(() => {
    return requests.filter((r) => {
      if (queueStatusFilter !== 'ALL' && r.status !== queueStatusFilter) return false;
      if (queueChannelFilter !== 'ALL' && r.channel !== queueChannelFilter) return false;
      if (queueBranchFilter !== 'ALL') {
        const b = r.disburse_branch_id || r.home_branch_id;
        if (b !== queueBranchFilter) return false;
      }
      return true;
    });
  }, [requests, queueStatusFilter, queueChannelFilter, queueBranchFilter]);

  // Payroll grouping
  const payrollGroups = useMemo(
    () => groupKasbonForPayroll(requests, payrollPeriod),
    [requests, payrollPeriod]
  );
  const totalPayrollDisbursed = useMemo(
    () => payrollGroups.reduce((s, g) => s + g.totalDisbursed, 0),
    [payrollGroups]
  );
  const totalPayrollDeducted = useMemo(
    () => payrollGroups.reduce((s, g) => s + g.totalDeducted, 0),
    [payrollGroups]
  );

  // Branch staff options for Cashier Disburser selector
  const branchStaffOptions = useMemo(() => {
    const targetBranch =
      disburseTarget?.disburse_branch_id || activeStoreId || disburseTarget?.home_branch_id;
    const list = employees.filter(
      (e) =>
        e.id === user?.id ||
        !targetBranch ||
        e.store_id === targetBranch ||
        e.app_role === 'owner' ||
        e.app_role === 'manager'
    );
    return list.length > 0 ? list : [activeFormEmployee];
  }, [employees, disburseTarget, activeStoreId, user?.id, activeFormEmployee]);

  // Handlers
  const handleSubmitKasbon = async (e: React.FormEvent) => {
    e.preventDefault();
    const numAmt = Math.max(0, Number(reqAmountInput) || 0);
    if (numAmt <= 0) {
      toast.error('Nominal pengajuan wajib lebih dari Rp 0.');
      return;
    }
    if (reqReason.trim().length < 3) {
      toast.error('Keperluan / alasan kasbon wajib diisi minimal 3 karakter.');
      return;
    }
    if (!cutoffInfo.isOpen && !(isOwner && isEmergencyOverride)) {
      toast.error(
        `Pengajuan reguler hanya dibuka tgl ${cutoffInfo.startDay} s.d. ${cutoffInfo.effectiveEndDay}. Hubungi Owner jika darurat.`
      );
      return;
    }
    if (isOwner && isEmergencyOverride && overrideReason.trim().length < 3) {
      toast.error('Alasan Override Darurat wajib diisi minimal 3 karakter.');
      return;
    }

    setSubmitting(true);
    try {
      const { error } = await (supabase as any).rpc('kasbon_submit_request', {
        p_employee_id: isOwner ? activeFormEmployee.id : user?.id,
        p_requested_amount: numAmt,
        p_reason: reqReason.trim(),
        p_disburse_branch_id: reqBranchId || activeFormEmployee.store_id || activeStoreId || null,
        p_is_emergency_override: isOwner ? isEmergencyOverride : false,
        p_override_reason: isOwner && isEmergencyOverride ? overrideReason.trim() : null,
      });
      if (error) throw error;

      toast.success(
        `Pengajuan kasbon ${formatRp(numAmt)} berhasil dikirim dan menunggu ACC Owner!`
      );
      setReqAmountInput('');
      setReqReason('');
      setIsEmergencyOverride(false);
      setOverrideReason('');
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengirim pengajuan kasbon');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelPending = async (req: KasbonRequestRow) => {
    try {
      const { error } = await (supabase as any).rpc('kasbon_cancel_pending', {
        p_kasbon_id: req.id,
        p_reason: 'Dibatalkan oleh pengaju sebelum disetujui Owner',
      });
      if (error) throw error;
      toast.success('Pengajuan kasbon dibatalkan — sisa plafon langsung kembali.');
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal membatalkan pengajuan');
    }
  };

  const handleSwitchChannel = async (req: KasbonRequestRow) => {
    const nextChannel = req.channel === 'CASH_DRAWER' ? 'HQ_TRANSFER' : 'CASH_DRAWER';
    try {
      const { error } = await (supabase as any).rpc('kasbon_update_channel', {
        p_kasbon_id: req.id,
        p_channel: nextChannel,
        p_reason: `Dialihkan Owner ke ${nextChannel === 'HQ_TRANSFER' ? 'Transfer Pusat' : 'Laci Kasir'}`,
      });
      if (error) throw error;
      toast.success(
        `Jalur pencairan ${req.employee_name} dialihkan ke ${KASBON_CHANNEL_META[nextChannel].label}.`
      );
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengalihkan jalur');
    }
  };

  const handleMarkDeducted = async (kasbonIds: string[], label: string) => {
    if (kasbonIds.length === 0) return;
    setMarkingDeducted(true);
    try {
      const { data, error } = await (supabase as any).rpc('kasbon_mark_deducted', {
        p_kasbon_ids: kasbonIds,
        p_note: `Sudah dipotong gaji periode ${payrollPeriod} (${label})`,
      });
      if (error) throw error;
      const res = (data || {}) as { deducted_count?: number; deducted_total?: number };
      toast.success(
        `${res.deducted_count || kasbonIds.length} kasbon (${formatRp(res.deducted_total || 0)}) ditandai SUDAH DIPOTONG GAJI & terkunci!`
      );
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menandai potong gaji');
    } finally {
      setMarkingDeducted(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const { error } = await (supabase as any).rpc('kasbon_update_settings', {
        p_cutoff_start_day: Number(cfgCutoffStart),
        p_cutoff_end_day: Number(cfgCutoffEnd),
        p_default_staff_cap: Number(cfgStaffCap),
        p_default_manager_cap: Number(cfgManagerCap),
        p_cash_drawer_max_amount: Number(cfgDrawerMax),
        p_min_drawer_reserve: Number(cfgMinReserve),
      });
      if (error) throw error;
      toast.success('Pengaturan kebijakan Kasbon disimpan & tercatat di Audit Log.');
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan kasbon');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveEmployeeCap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!capTarget) return;
    const trimmed = capOverrideInput.trim();
    const overrideNum = trimmed === '' ? null : Math.max(0, Number(trimmed) || 0);
    setSavingCap(true);
    try {
      const { error } = await (supabase as any).rpc('kasbon_update_employee_cap', {
        p_employee_id: capTarget.id,
        p_cap_override: overrideNum,
        p_is_eligible: capEligible,
        p_reason: capReason.trim() || null,
      });
      if (error) throw error;
      toast.success(`Plafon kasbon ${capTarget.full_name || capTarget.email} berhasil diperbarui.`);
      setCapTarget(null);
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memperbarui plafon karyawan');
    } finally {
      setSavingCap(false);
    }
  };

  const handleSavePayrollPeriodEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payrollEditTarget) return;
    setSavingPayrollEdit(true);
    try {
      const { error } = await (supabase as any).rpc('kasbon_update_payroll_period', {
        p_kasbon_id: payrollEditTarget.id,
        p_payroll_period: payrollEditPeriod,
        p_reason: payrollEditReason.trim() || null,
      });
      if (error) throw error;
      toast.success(`Periode potong gaji diubah ke ${payrollEditPeriod}.`);
      setPayrollEditTarget(null);
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengubah periode gaji');
    } finally {
      setSavingPayrollEdit(false);
    }
  };

  const usedPct = activeFormCap > 0 ? Math.min(100, Math.round((activeFormUsed / activeFormCap) * 100)) : 100;

  return (
    <div className="space-y-5 pb-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <Wallet className="h-6 w-6 text-indigo-600" />
            Kasbon Karyawan
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            Piutang karyawan terpisah penuh dari Omzet &amp; OPEX • Validasi cut-off server WIB &amp;
            plafon lintas 4 cabang.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={refreshAll} className="h-10 font-bold self-start sm:self-auto">
          <RefreshCw className="h-4 w-4 mr-1.5" />
          Segarkan
        </Button>
      </div>

      {/* Role-aware Sub-Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl bg-slate-200/70 p-1.5">
        {isOwner && (
          <button
            type="button"
            onClick={() => setActiveTab('owner_queue')}
            className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-1.5 transition-all ${
              activeTab === 'owner_queue'
                ? 'bg-white text-indigo-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardList className="h-4 w-4" />
            <span>Antrean ACC &amp; Pencairan</span>
            {pendingCount > 0 && (
              <Badge className="bg-amber-500 text-white text-[10px] px-1.5">{pendingCount}</Badge>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => setActiveTab('submit')}
          className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-1.5 transition-all ${
            activeTab === 'submit'
              ? 'bg-white text-blue-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Plus className="h-4 w-4" />
          <span>Ajukan Kasbon</span>
        </button>

        {canDisburseDrawer && (
          <button
            type="button"
            onClick={() => setActiveTab('drawer_payout')}
            className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-1.5 transition-all ${
              activeTab === 'drawer_payout'
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Banknote className="h-4 w-4" />
            <span>Cairkan di Laci Cabang</span>
            {drawerPayoutQueue.length > 0 && (
              <Badge className="bg-emerald-600 text-white text-[10px] px-1.5">
                {drawerPayoutQueue.length}
              </Badge>
            )}
          </button>
        )}

        {isOwner && (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('payroll')}
              className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-1.5 transition-all ${
                activeTab === 'payroll'
                  ? 'bg-white text-emerald-800 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>Rekap Potong Gaji</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('audit')}
              className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-1.5 transition-all ${
                activeTab === 'audit'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="h-4 w-4" />
              <span>Riwayat / Audit</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-1.5 transition-all ${
                activeTab === 'settings'
                  ? 'bg-white text-purple-800 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Settings className="h-4 w-4" />
              <span>Pengaturan Kasbon</span>
            </button>
          </>
        )}
      </div>

      {/* ================= TAB 1: AJUKAN KASBON (SEMUA KARYAWAN) ================= */}
      {activeTab === 'submit' && (
        <div className="space-y-4">
          {/* Period Cut-off Status Banner */}
          <div
            className={`rounded-2xl border-2 p-4 flex flex-wrap items-center justify-between gap-2 text-sm ${
              cutoffInfo.isOpen
                ? 'border-emerald-300 bg-emerald-50/70 text-emerald-950'
                : 'border-amber-300 bg-amber-50/80 text-amber-950'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <Calendar className="h-5 w-5 shrink-0 mt-0.5" />
              <div>
                <p className="font-extrabold">
                  {cutoffInfo.isOpen
                    ? `Periode Pengajuan Kasbon DIBUKA (Tgl ${cutoffInfo.startDay} – ${cutoffInfo.effectiveEndDay} WIB)`
                    : `Periode Pengajuan Reguler DITUTUP (Buka Tgl ${cutoffInfo.startDay} – ${cutoffInfo.effectiveEndDay} setiap bulan)`}
                </p>
                <p className="text-xs opacity-90">
                  Hari ini tgl <b>{cutoffInfo.day}</b> ({cutoffInfo.period}) WIB • Potong gaji
                  otomatis pada tanggal 1–3 bulan berikutnya sesuai tanggal cair aktual.
                </p>
              </div>
            </div>
            <Badge
              className={
                cutoffInfo.isOpen
                  ? 'bg-emerald-600 text-white font-bold'
                  : 'bg-amber-600 text-white font-bold'
              }
            >
              {cutoffInfo.isOpen ? 'BUKA' : 'TUTUP'}
            </Badge>
          </div>

          {/* Monthly Cap Progress Card */}
          <Card className="border-slate-200 rounded-2xl bg-white">
            <CardContent className="p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold uppercase text-slate-500">
                    Sisa Plafon Bulan {cutoffInfo.period} — {activeFormEmployee.full_name}
                  </p>
                  <p className="text-xl sm:text-2xl font-black text-slate-900">
                    Terpakai {formatRp(activeFormUsed)}{' '}
                    <span className="text-sm font-semibold text-slate-500">
                      / {formatRp(activeFormCap)}
                    </span>
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-500 font-semibold">Sisa Plafon</p>
                  <p className="text-xl font-black text-emerald-700">
                    {formatRp(activeFormRemaining)}
                  </p>
                </div>
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    usedPct >= 90 ? 'bg-rose-500' : usedPct >= 60 ? 'bg-amber-500' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${usedPct}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-500">
                Akumulasi dihitung otomatis lintas 4 cabang (PKY, CMN, PTR, STM) dari status Menunggu
                ACC, Disetujui, &amp; Sudah Cair.
              </p>
            </CardContent>
          </Card>

          {/* Compact Submission Form */}
          <Card className="border-blue-200 rounded-2xl bg-white">
            <CardHeader className="pb-3 border-b bg-blue-50/40">
              <CardTitle className="text-base font-extrabold text-blue-950">
                Form Pengajuan Kasbon
              </CardTitle>
              <CardDescription>
                Pengajuan akan masuk antrean ACC Owner sebelum dapat dicairkan lewat Laci Kasir atau
                Transfer Pusat.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              <form onSubmit={handleSubmitKasbon} className="space-y-4">
                {isOwner && (
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Ajukan Atas Nama Karyawan (Owner) *</Label>
                    <Select
                      value={targetEmployeeId}
                      onValueChange={(val) => {
                        setTargetEmployeeId(val);
                        const emp = employeeMap.get(val);
                        if (emp?.store_id) setReqBranchId(emp.store_id);
                      }}
                    >
                      <SelectTrigger className="h-11 bg-white font-bold">
                        <SelectValue placeholder="Pilih karyawan..." />
                      </SelectTrigger>
                      <SelectContent>
                        {employees.map((e) => (
                          <SelectItem key={e.id} value={e.id}>
                            {e.full_name || e.email} ({e.app_role || 'staff'}) —{' '}
                            {e.store_id ? getBranchCodeByStore(e.store_id) : 'Pusat'}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Nominal Kasbon (Rp) *</Label>
                    <Input
                      type="number"
                      min={10000}
                      step={5000}
                      value={reqAmountInput}
                      onChange={(e) => setReqAmountInput(e.target.value)}
                      placeholder="Contoh: 150000"
                      className="h-12 text-lg font-extrabold"
                      required
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_AMOUNTS.map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setReqAmountInput(String(amt))}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-blue-50 hover:border-blue-300"
                        >
                          {formatRp(amt)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">Cabang Pencairan Pilihan</Label>
                    <Select value={reqBranchId} onValueChange={setReqBranchId}>
                      <SelectTrigger className="h-12 bg-white font-bold">
                        <SelectValue placeholder="Pilih cabang..." />
                      </SelectTrigger>
                      <SelectContent>
                        {userStores
                          .filter((s) => s.is_active !== false)
                          .map((s) => (
                            <SelectItem key={s.store_id} value={s.store_id}>
                              {s.store_name}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                    {Number(reqAmountInput) > 0 && (
                      <p className="text-[11px] text-slate-600">
                        Saran jalur otomatis:{' '}
                        <b>
                          {suggestKasbonChannel(Number(reqAmountInput), settings) === 'CASH_DRAWER'
                            ? 'Laci Kasir Cabang'
                            : 'Transfer Pusat (Owner)'}
                        </b>
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">Alasan / Keperluan Kasbon *</Label>
                  <Textarea
                    rows={2}
                    value={reqReason}
                    onChange={(e) => setReqReason(e.target.value)}
                    placeholder="Contoh: Keperluan biaya sekolah anak / berobat..."
                    required
                  />
                </div>

                {isOwner && (
                  <div className="rounded-xl border border-orange-200 bg-orange-50/70 p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs">
                        <p className="font-extrabold text-orange-950 flex items-center gap-1.5">
                          <ShieldAlert className="h-4 w-4 text-orange-600" />
                          Override Darurat (Khusus Owner)
                        </p>
                        <p className="text-[11px] text-orange-900">
                          Izinkan pengajuan di luar tanggal cut-off atau melebihi plafon bulanan.
                        </p>
                      </div>
                      <Switch
                        checked={isEmergencyOverride}
                        onCheckedChange={setIsEmergencyOverride}
                      />
                    </div>
                    {isEmergencyOverride && (
                      <Input
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                        placeholder="Wajib isi alasan Override Darurat (minimal 3 karakter)..."
                        className="h-10 bg-white border-orange-300 text-xs font-semibold"
                        required
                      />
                    )}
                  </div>
                )}

                <Button
                  type="submit"
                  disabled={submitting || (!cutoffInfo.isOpen && !(isOwner && isEmergencyOverride))}
                  className="w-full h-12 bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm rounded-xl"
                >
                  {submitting ? 'Mengirim Pengajuan...' : 'Kirim Pengajuan Kasbon'}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Personal History List */}
          <Card className="border-slate-200 rounded-2xl bg-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-extrabold text-slate-900">
                Status Pengajuan Kasbon Saya ({myRequests.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {myRequests.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  Belum ada riwayat pengajuan kasbon.
                </p>
              ) : (
                myRequests.map((req) => {
                  const stMeta = KASBON_STATUS_META[req.status];
                  const chMeta = KASBON_CHANNEL_META[req.channel];
                  const effective = getKasbonEffectiveAmount(req);
                  const adjusted =
                    req.approved_amount !== null &&
                    Number(req.approved_amount) !== Number(req.requested_amount);
                  return (
                    <div
                      key={req.id}
                      className="rounded-xl border border-slate-200 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge className={`border text-[11px] font-bold ${stMeta.colorClass}`}>
                            {stMeta.label}
                          </Badge>
                          <Badge variant="outline" className={`text-[11px] font-bold ${chMeta.colorClass}`}>
                            {chMeta.shortLabel}
                          </Badge>
                          <span className="text-xs text-slate-500">
                            {formatDateIndoShort(req.requested_at)}
                          </span>
                        </div>
                        <p className="text-base font-black text-slate-900">
                          {formatRp(effective)}
                          {adjusted && (
                            <span className="ml-2 text-xs font-semibold text-slate-500 line-through">
                              Ajuan {formatRp(req.requested_amount)}
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-slate-700">&ldquo;{req.reason}&rdquo;</p>
                        {req.approval_note && (
                          <p className="text-[11px] font-semibold text-indigo-800">
                            Catatan Owner: {req.approval_note}
                          </p>
                        )}
                        {req.disbursed_at && (
                          <p className="text-[11px] text-emerald-700 font-semibold">
                            Cair {formatDateTimeIndoShort(req.disbursed_at)} oleh{' '}
                            {req.disbursed_by_name} • Potong Gaji: {req.payroll_period}
                          </p>
                        )}
                      </div>

                      {req.status === 'PENDING' && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handleCancelPending(req)}
                          className="h-10 border-rose-300 text-rose-700 hover:bg-rose-50 font-bold text-xs shrink-0"
                        >
                          <XCircle className="h-4 w-4 mr-1.5" />
                          Batalkan Pengajuan
                        </Button>
                      )}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ================= TAB 2: CAIRKAN DI LACI CABANG (KASIR / MANAGER / OWNER) ================= */}
      {activeTab === 'drawer_payout' && canDisburseDrawer && (
        <div className="space-y-4">
          <Card className="border-emerald-200 bg-emerald-50/40 rounded-2xl">
            <CardContent className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <div>
                <p className="font-extrabold text-emerald-950">
                  Antrean Pencairan Kasbon Laci Kasir — {currentStore?.store_name}
                </p>
                <p className="text-slate-600 text-xs">
                  Hanya pengajuan berstatus <b>Disetujui Owner (APPROVED)</b> jalur Laci Kasir yang
                  muncul di sini. Cadangan minimal laci wajib tersisa:{' '}
                  <b>{formatRp(settings.min_drawer_reserve)}</b>.
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-slate-500 font-bold">Estimasi Kas Laci Aktif</p>
                <p className="text-lg font-black text-emerald-800">
                  {formatRp(estimatedActiveDrawerCash)}
                </p>
              </div>
            </CardContent>
          </Card>

          {drawerPayoutQueue.length === 0 ? (
            <Card className="rounded-2xl">
              <CardContent className="py-10 text-center text-sm text-slate-500">
                Tidak ada kasbon APPROVED jalur Laci Kasir yang menunggu pencairan saat ini.
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {drawerPayoutQueue.map((req) => {
                const amt = getKasbonEffectiveAmount(req);
                return (
                  <Card key={req.id} className="border-blue-200 rounded-2xl bg-white">
                    <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge className="bg-blue-100 text-blue-900 border border-blue-300 text-xs font-extrabold">
                            Siap Cair (ACC Owner)
                          </Badge>
                          <Badge variant="outline" className="text-xs font-bold">
                            {getBranchCodeByStore(req.disburse_branch_id || req.home_branch_id || '')}
                          </Badge>
                          <span className="text-xs text-slate-500">
                            ACC {formatDateTimeIndoShort(req.approved_at)}
                          </span>
                        </div>
                        <p className="text-base font-black text-slate-900">
                          {req.employee_name}{' '}
                          <span className="text-xs font-semibold text-slate-500">
                            ({req.employee_role})
                          </span>{' '}
                          — <span className="text-emerald-700">{formatRp(amt)}</span>
                        </p>
                        <p className="text-xs text-slate-600">&ldquo;{req.reason}&rdquo;</p>
                      </div>

                      <Button
                        type="button"
                        onClick={() => setDisburseTarget(req)}
                        className="h-11 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl shrink-0"
                      >
                        <Banknote className="h-4 w-4 mr-1.5" />
                        Cairkan dari Laci
                      </Button>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 3: ANTREAN ACC & PENCAIRAN (KHUSUS OWNER) ================= */}
      {activeTab === 'owner_queue' && isOwner && (
        <div className="space-y-4">
          {/* Quick Status & Filter Bar */}
          <Card className="border-slate-200 rounded-2xl bg-white">
            <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'PENDING', label: `Menunggu ACC (${pendingCount})` },
                  { id: 'APPROVED', label: `Siap Cair (${approvedCount})` },
                  { id: 'DISBURSED', label: 'Sudah Cair' },
                  { id: 'DEDUCTED', label: 'Dipotong Gaji' },
                  { id: 'ALL', label: `Semua (${requests.length})` },
                ].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setQueueStatusFilter(s.id)}
                    className={`h-9 px-3 rounded-xl text-xs font-extrabold border transition-all ${
                      queueStatusFilter === s.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select value={queueBranchFilter} onValueChange={setQueueBranchFilter}>
                  <SelectTrigger className="h-9 w-40 text-xs font-bold bg-white">
                    <SelectValue placeholder="Semua Cabang" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">Semua Cabang</SelectItem>
                    {userStores.map((s) => (
                      <SelectItem key={s.store_id} value={s.store_id}>
                        {getBranchCodeByStore(s.store_id)} — {s.store_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={queueChannelFilter} onValueChange={setQueueChannelFilter}>
                  <SelectTrigger className="h-9 w-36 text-xs font-bold bg-white">
                    <SelectValue placeholder="Semua Jalur" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">Semua Jalur</SelectItem>
                    <SelectItem value="CASH_DRAWER">Laci Kasir</SelectItem>
                    <SelectItem value="HQ_TRANSFER">Transfer Pusat</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          {loadingRequests ? (
            <p className="py-10 text-center text-sm text-slate-500">Memuat data kasbon...</p>
          ) : filteredOwnerQueue.length === 0 ? (
            <Card className="rounded-2xl">
              <CardContent className="py-10 text-center text-sm text-slate-500">
                Tidak ada data kasbon untuk filter ini.
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredOwnerQueue.map((req) => {
                const stMeta = KASBON_STATUS_META[req.status];
                const chMeta = KASBON_CHANNEL_META[req.channel];
                const emp = employeeMap.get(req.employee_id);
                const empCap = resolveEmployeeKasbonCap(
                  emp || { app_role: req.employee_role, kasbon_cap_override: null },
                  settings
                );
                const empUsed = computeEmployeePeriodUsage(requests, req.employee_id, req.request_period);
                const effective = getKasbonEffectiveAmount(req);
                const adjusted =
                  req.approved_amount !== null &&
                  Number(req.approved_amount) !== Number(req.requested_amount);
                const isLockedDeducted = req.status === 'DEDUCTED';

                return (
                  <Card
                    key={req.id}
                    className={`rounded-2xl border-2 ${
                      req.status === 'PENDING'
                        ? 'border-amber-300 bg-amber-50/20'
                        : req.status === 'VOIDED'
                          ? 'border-slate-200 opacity-70'
                          : 'border-slate-200 bg-white'
                    }`}
                  >
                    <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge className={`border text-[11px] font-extrabold ${stMeta.colorClass}`}>
                            {stMeta.label}
                          </Badge>
                          <Badge variant="outline" className={`text-[11px] font-bold ${chMeta.colorClass}`}>
                            {chMeta.shortLabel}
                          </Badge>
                          <Badge variant="outline" className="text-[11px] font-bold bg-white">
                            {getBranchCodeByStore(req.disburse_branch_id || req.home_branch_id || '')}
                          </Badge>
                          {req.is_emergency_override && (
                            <Badge className="bg-orange-100 text-orange-950 border border-orange-300 text-[10px] font-extrabold">
                              Override Darurat
                            </Badge>
                          )}
                          {isLockedDeducted && (
                            <Badge className="bg-slate-800 text-white text-[10px] gap-1">
                              <Lock className="h-3 w-3" /> Terkunci
                            </Badge>
                          )}
                          <span className="text-xs text-slate-500">
                            Diajukan {formatDateTimeIndoShort(req.requested_at)}
                          </span>
                        </div>

                        <p className="text-base font-black text-slate-900">
                          {req.employee_name}{' '}
                          <span className="text-xs font-semibold text-slate-500">
                            ({ROLE_LABELS[req.employee_role as keyof typeof ROLE_LABELS] || req.employee_role})
                          </span>{' '}
                          •{' '}
                          <span className={req.status === 'VOIDED' ? 'line-through text-slate-400' : 'text-indigo-700'}>
                            {formatRp(effective)}
                          </span>
                          {adjusted && (
                            <span className="ml-2 text-xs font-semibold text-slate-500 line-through">
                              Ajuan {formatRp(req.requested_amount)}
                            </span>
                          )}
                        </p>

                        <p className="text-xs text-slate-700">
                          <b>Keperluan:</b> {req.reason}
                          {req.requested_by !== req.employee_id && (
                            <span className="text-slate-500"> (diinput oleh {req.requested_by_name})</span>
                          )}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
                          <span>
                            Plafon {req.request_period}: <b>{formatRp(empUsed)}</b> /{' '}
                            <b>{formatRp(empCap)}</b> (Sisa {formatRp(Math.max(0, empCap - empUsed))})
                          </span>
                          <span>
                            Potong Gaji: <b>{req.payroll_period}</b>
                          </span>
                          {req.disbursed_by_name && (
                            <span className="text-emerald-800 font-semibold">
                              Cair oleh: {req.disbursed_by_name} ({formatDateIndoShort(req.disbursed_at)})
                            </span>
                          )}
                          {req.void_reason && (
                            <span className="text-rose-700 font-bold">
                              Void: &ldquo;{req.void_reason}&rdquo; ({req.voided_by_name})
                            </span>
                          )}
                        </div>

                        {(req.approval_proof_url || req.handover_proof_url) && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {req.approval_proof_url && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => setPreviewProofUrl(req.approval_proof_url || null)}
                                className="h-7 px-2 text-[11px] text-blue-700"
                              >
                                <Eye className="h-3.5 w-3.5 mr-1" />
                                Bukti ACC
                              </Button>
                            )}
                            {req.handover_proof_url && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => setPreviewProofUrl(req.handover_proof_url || null)}
                                className="h-7 px-2 text-[11px] text-emerald-700"
                              >
                                <Eye className="h-3.5 w-3.5 mr-1" />
                                Bukti Cair
                              </Button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Owner Action Buttons */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {req.status === 'PENDING' && (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => setReviewTarget(req)}
                            className="h-10 px-4 bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs rounded-xl"
                          >
                            <CheckCircle2 className="h-4 w-4 mr-1.5" />
                            ACC / Adjust
                          </Button>
                        )}

                        {req.status === 'APPROVED' && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => setDisburseTarget(req)}
                              className="h-10 px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl"
                            >
                              {req.channel === 'CASH_DRAWER' ? (
                                <Banknote className="h-4 w-4 mr-1.5" />
                              ) : (
                                <CreditCard className="h-4 w-4 mr-1.5" />
                              )}
                              {req.channel === 'CASH_DRAWER' ? 'Cairkan Laci' : 'Tandai Transfer Cair'}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => void handleSwitchChannel(req)}
                              className="h-10 px-3 text-xs font-bold"
                            >
                              <ArrowLeftRight className="h-3.5 w-3.5 mr-1" />
                              Alihkan Jalur
                            </Button>
                          </>
                        )}

                        {req.status === 'DISBURSED' && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setPayrollEditTarget(req);
                                setPayrollEditPeriod(req.payroll_period);
                                setPayrollEditReason('');
                              }}
                              className="h-9 px-2.5 text-xs font-bold"
                            >
                              <Edit2 className="h-3.5 w-3.5 mr-1" />
                              Periode Gaji
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              disabled={markingDeducted}
                              onClick={() => void handleMarkDeducted([req.id], req.employee_name)}
                              className="h-9 px-3 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs"
                            >
                              <Lock className="h-3.5 w-3.5 mr-1" />
                              Dipotong Gaji
                            </Button>
                          </>
                        )}

                        {['PENDING', 'APPROVED', 'DISBURSED'].includes(req.status) && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setVoidTarget(req)}
                            className="h-9 px-2.5 text-xs font-bold border-rose-300 text-rose-700 hover:bg-rose-50"
                          >
                            <Ban className="h-3.5 w-3.5 mr-1" />
                            Void
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 4: REKAP POTONG GAJI (KHUSUS OWNER) ================= */}
      {activeTab === 'payroll' && isOwner && (
        <div className="space-y-4">
          <Card className="border-slate-200 rounded-2xl bg-white">
            <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Label className="text-xs font-extrabold text-slate-700">Periode Potong Gaji:</Label>
                <Input
                  type="month"
                  value={payrollPeriod}
                  onChange={(e) => e.target.value && setPayrollPeriod(e.target.value)}
                  className="h-10 w-44 font-bold bg-white"
                />
                <Badge className="bg-amber-100 text-amber-950 border border-amber-300 text-xs font-extrabold">
                  Wajib Potong: {formatRp(totalPayrollDisbursed)}
                </Badge>
                <Badge className="bg-slate-800 text-white text-xs font-extrabold">
                  Sudah Dipotong: {formatRp(totalPayrollDeducted)}
                </Badge>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  void exportKasbonPayrollToExcel({
                    payrollPeriod,
                    groups: payrollGroups,
                    resolveBranchLabel: (sid) => (sid ? getBranchNameById(sid) : 'Pusat'),
                  })
                }
                className="h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs"
              >
                <FileSpreadsheet className="h-4 w-4 mr-1.5" />
                Export Rekap Gaji (.xlsx)
              </Button>
            </CardContent>
          </Card>

          {payrollGroups.length === 0 ? (
            <Card className="rounded-2xl">
              <CardContent className="py-10 text-center text-sm text-slate-500">
                Tidak ada kasbon cair (DISBURSED/DEDUCTED) pada periode potong gaji {payrollPeriod}.
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {payrollGroups.map((group) => (
                <Card key={group.employeeId} className="border-slate-200 rounded-2xl bg-white overflow-hidden">
                  <CardHeader className="pb-2.5 bg-slate-50/70 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base font-extrabold text-slate-900">
                        {group.employeeName}{' '}
                        <span className="text-xs font-semibold text-slate-500">
                          ({group.employeeRole} •{' '}
                          {group.homeBranchId ? getBranchCodeByStore(group.homeBranchId) : 'Pusat'})
                        </span>
                      </CardTitle>
                      <CardDescription>
                        Wajib Potong (DISBURSED):{' '}
                        <b className="text-emerald-800">{formatRp(group.totalDisbursed)}</b> • Sudah
                        Dipotong (DEDUCTED): <b>{formatRp(group.totalDeducted)}</b>
                      </CardDescription>
                    </div>
                    {group.disbursedIds.length > 0 ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={markingDeducted}
                        onClick={() =>
                          void handleMarkDeducted(group.disbursedIds, group.employeeName)
                        }
                        className="h-10 bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs rounded-xl"
                      >
                        <Lock className="h-4 w-4 mr-1.5" />
                        Tandai Sudah Dipotong Gaji ({group.disbursedIds.length})
                      </Button>
                    ) : (
                      <Badge className="bg-slate-800 text-white text-xs font-bold gap-1">
                        <Lock className="h-3.5 w-3.5" /> Lunas Dipotong Gaji
                      </Badge>
                    )}
                  </CardHeader>
                  <CardContent className="p-0">
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-white">
                            <TableHead className="text-xs font-bold">Tanggal Cair</TableHead>
                            <TableHead className="text-xs font-bold">Cabang Cair</TableHead>
                            <TableHead className="text-xs font-bold">Jalur</TableHead>
                            <TableHead className="text-xs font-bold">Kasir / Pemberi</TableHead>
                            <TableHead className="text-xs font-bold text-right">Nominal</TableHead>
                            <TableHead className="text-xs font-bold text-center">Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {group.records.map((r) => (
                            <TableRow key={r.id}>
                              <TableCell className="text-xs whitespace-nowrap">
                                {formatDateIndoShort(r.disbursed_at)}
                              </TableCell>
                              <TableCell className="text-xs">
                                {getBranchCodeByStore(r.disburse_branch_id || r.home_branch_id || '')}
                              </TableCell>
                              <TableCell className="text-xs">
                                {KASBON_CHANNEL_META[r.channel].shortLabel}
                              </TableCell>
                              <TableCell className="text-xs">{r.disbursed_by_name || '-'}</TableCell>
                              <TableCell className="text-right font-extrabold text-slate-900">
                                {formatRp(getKasbonEffectiveAmount(r))}
                              </TableCell>
                              <TableCell className="text-center">
                                <Badge
                                  className={`border text-[10px] font-bold ${KASBON_STATUS_META[r.status].colorClass}`}
                                >
                                  {KASBON_STATUS_META[r.status].label}
                                </Badge>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 5: AUDIT LOG KASBON (KHUSUS OWNER) ================= */}
      {activeTab === 'audit' && isOwner && (
        <Card className="border-slate-200 rounded-2xl bg-white">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-extrabold text-slate-900">
              Audit Log Kasbon Karyawan ({auditLogs.length})
            </CardTitle>
            <CardDescription>
              Merekam setiap pengajuan, override darurat, adjust nominal, pencairan, potong gaji,
              void, dan perubahan pengaturan.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {auditLogs.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">Belum ada log audit kasbon.</p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-slate-50">
                      <TableHead className="text-xs font-bold">Waktu (WIB)</TableHead>
                      <TableHead className="text-xs font-bold">Aksi</TableHead>
                      <TableHead className="text-xs font-bold">Pelaku</TableHead>
                      <TableHead className="text-xs font-bold">Alasan / Keterangan</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {auditLogs.map((log) => {
                      const meta = KASBON_AUDIT_ACTION_META[log.action] || {
                        label: log.action,
                        colorClass: 'bg-slate-100 text-slate-800 border-slate-300',
                      };
                      return (
                        <TableRow key={log.id}>
                          <TableCell className="text-xs whitespace-nowrap">
                            {formatDateTimeIndoShort(log.timestamp)}
                          </TableCell>
                          <TableCell>
                            <Badge className={`border text-[10px] font-bold ${meta.colorClass}`}>
                              {meta.label}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs font-bold">
                            {log.actor_name}{' '}
                            <span className="font-normal text-slate-500">({log.role})</span>
                          </TableCell>
                          <TableCell className="text-xs text-slate-700">{log.reason || '-'}</TableCell>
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

      {/* ================= TAB 6: PENGATURAN KASBON (KHUSUS OWNER) ================= */}
      {activeTab === 'settings' && isOwner && (
        <div className="space-y-4">
          <Card className="border-purple-200 rounded-2xl bg-white">
            <CardHeader className="pb-3 border-b bg-purple-50/40">
              <CardTitle className="text-base font-extrabold text-purple-950">
                Kebijakan Cut-Off, Plafon Default, &amp; Batas Laci Kasir
              </CardTitle>
              <CardDescription>
                Seluruh validasi memakai waktu server zona <b>Asia/Jakarta</b>. Tanggal akhir 31
                otomatis menyesuaikan 28/29/30/31 tiap bulan.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              <form onSubmit={handleSaveSettings} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Tanggal Mulai Cut-Off (1–31)</Label>
                    <Input
                      type="number"
                      min={1}
                      max={31}
                      value={cfgCutoffStart}
                      onChange={(e) => setCfgCutoffStart(e.target.value)}
                      className="h-11 font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Tanggal Akhir Cut-Off (31 = Akhir Bulan)</Label>
                    <Input
                      type="number"
                      min={1}
                      max={31}
                      value={cfgCutoffEnd}
                      onChange={(e) => setCfgCutoffEnd(e.target.value)}
                      className="h-11 font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Plafon Default Staf Non-Manager (Rp)</Label>
                    <Input
                      type="number"
                      min={0}
                      step={50000}
                      value={cfgStaffCap}
                      onChange={(e) => setCfgStaffCap(e.target.value)}
                      className="h-11 font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Plafon Default Manager (Rp)</Label>
                    <Input
                      type="number"
                      min={0}
                      step={50000}
                      value={cfgManagerCap}
                      onChange={(e) => setCfgManagerCap(e.target.value)}
                      className="h-11 font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Batas Saran Cair Laci Kasir (Rp)</Label>
                    <Input
                      type="number"
                      min={0}
                      step={25000}
                      value={cfgDrawerMax}
                      onChange={(e) => setCfgDrawerMax(e.target.value)}
                      className="h-11 font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Sisa Minimal Wajib di Laci Kasir (Rp)</Label>
                    <Input
                      type="number"
                      min={0}
                      step={25000}
                      value={cfgMinReserve}
                      onChange={(e) => setCfgMinReserve(e.target.value)}
                      className="h-11 font-bold"
                    />
                  </div>
                </div>
                <Button
                  type="submit"
                  disabled={savingSettings}
                  className="h-11 px-6 bg-purple-700 hover:bg-purple-800 text-white font-extrabold text-xs rounded-xl"
                >
                  {savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan Kasbon'}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Per-Employee Cap Override Table */}
          <Card className="border-slate-200 rounded-2xl bg-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-extrabold text-slate-900">
                Plafon Khusus &amp; Eligibilitas per Karyawan
              </CardTitle>
              <CardDescription>
                Kosongkan plafon khusus untuk mengikuti plafon default role (Staf:{' '}
                {formatRp(settings.default_staff_cap)} / Manager:{' '}
                {formatRp(settings.default_manager_cap)}).
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-slate-50">
                      <TableHead className="text-xs font-bold">Karyawan</TableHead>
                      <TableHead className="text-xs font-bold">Role &amp; Cabang</TableHead>
                      <TableHead className="text-xs font-bold text-right">Plafon Efektif</TableHead>
                      <TableHead className="text-xs font-bold text-center">Eligibilitas</TableHead>
                      <TableHead className="text-xs font-bold text-right">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {employees.map((emp) => {
                      const effCap = resolveEmployeeKasbonCap(emp, settings);
                      const hasOverride = emp.kasbon_cap_override !== null && emp.kasbon_cap_override !== undefined;
                      return (
                        <TableRow key={emp.id}>
                          <TableCell className="text-xs font-bold text-slate-900">
                            {emp.full_name || emp.email}
                          </TableCell>
                          <TableCell className="text-xs">
                            {emp.app_role || 'staff'} •{' '}
                            {emp.store_id ? getBranchCodeByStore(emp.store_id) : 'Pusat'}
                          </TableCell>
                          <TableCell className="text-right text-xs font-extrabold">
                            {formatRp(effCap)}
                            {hasOverride && (
                              <Badge className="ml-1.5 bg-teal-100 text-teal-900 text-[10px]">
                                Khusus
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-center">
                            {emp.is_kasbon_eligible === false ? (
                              <Badge variant="destructive" className="text-[10px]">
                                Nonaktif
                              </Badge>
                            ) : (
                              <Badge className="bg-emerald-100 text-emerald-900 text-[10px]">
                                Aktif
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setCapTarget(emp);
                                setCapOverrideInput(
                                  hasOverride ? String(Math.round(Number(emp.kasbon_cap_override))) : ''
                                );
                                setCapEligible(emp.is_kasbon_eligible !== false);
                                setCapReason('');
                              }}
                              className="h-8 text-xs font-bold"
                            >
                              <Edit2 className="h-3.5 w-3.5 mr-1" />
                              Atur
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Modals */}
      <KasbonReviewModal
        open={!!reviewTarget}
        onOpenChange={(o) => !o && setReviewTarget(null)}
        request={reviewTarget}
        settings={settings}
        employeeCap={
          reviewTarget
            ? resolveEmployeeKasbonCap(
                employeeMap.get(reviewTarget.employee_id) || {
                  app_role: reviewTarget.employee_role,
                  kasbon_cap_override: null,
                },
                settings
              )
            : settings.default_staff_cap
        }
        employeeUsed={
          reviewTarget
            ? computeEmployeePeriodUsage(requests, reviewTarget.employee_id, reviewTarget.request_period)
            : 0
        }
        onSuccess={refreshAll}
      />

      <KasbonDisburseModal
        open={!!disburseTarget}
        onOpenChange={(o) => !o && setDisburseTarget(null)}
        request={disburseTarget}
        settings={settings}
        activeStoreId={activeStoreId}
        currentUserId={user?.id || ''}
        isOwner={isOwner}
        branchStaffOptions={branchStaffOptions}
        estimatedDrawerCash={estimatedActiveDrawerCash}
        onSwitchToHqTransfer={(r) => void handleSwitchChannel(r)}
        onSuccess={refreshAll}
      />

      <KasbonVoidModal
        open={!!voidTarget}
        onOpenChange={(o) => !o && setVoidTarget(null)}
        request={voidTarget}
        onSuccess={refreshAll}
      />

      {/* Edit Payroll Period Modal (Owner) */}
      <Dialog open={!!payrollEditTarget} onOpenChange={(o) => !o && setPayrollEditTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Ubah Periode Potong Gaji</DialogTitle>
            <DialogDescription>
              {payrollEditTarget?.employee_name} •{' '}
              {payrollEditTarget ? formatRp(getKasbonEffectiveAmount(payrollEditTarget)) : ''}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSavePayrollPeriodEdit} className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs font-bold">Periode Potong Gaji Baru (YYYY-MM) *</Label>
              <Input
                type="month"
                value={payrollEditPeriod}
                onChange={(e) => setPayrollEditPeriod(e.target.value)}
                className="h-11 font-bold"
                required
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-bold">Alasan Perubahan</Label>
              <Input
                value={payrollEditReason}
                onChange={(e) => setPayrollEditReason(e.target.value)}
                placeholder="Contoh: Digeser ke gajian bulan berikutnya atas persetujuan Owner"
                className="h-11"
              />
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setPayrollEditTarget(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={savingPayrollEdit} className="bg-blue-600 text-white font-bold">
                {savingPayrollEdit ? 'Menyimpan...' : 'Simpan Periode'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Employee Cap Override Modal (Owner) */}
      <Dialog open={!!capTarget} onOpenChange={(o) => !o && setCapTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Atur Plafon Kasbon — {capTarget?.full_name || capTarget?.email}</DialogTitle>
            <DialogDescription>
              Kosongkan nominal jika ingin kembali memakai plafon default role.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEmployeeCap} className="space-y-3.5">
            <div className="space-y-1">
              <Label className="text-xs font-bold">Plafon Khusus (Rp — opsional)</Label>
              <Input
                type="number"
                min={0}
                step={50000}
                value={capOverrideInput}
                onChange={(e) => setCapOverrideInput(e.target.value)}
                placeholder="Kosong = ikut plafon default role"
                className="h-11 font-bold"
              />
            </div>
            <div className="flex items-center justify-between rounded-xl border bg-slate-50 px-3 py-2.5">
              <div className="text-xs">
                <p className="font-bold text-slate-900">Izinkan Mengajukan Kasbon</p>
                <p className="text-[11px] text-slate-500">
                  Jika nonaktif, karyawan tidak dapat mengajukan kasbon reguler.
                </p>
              </div>
              <Switch checked={capEligible} onCheckedChange={setCapEligible} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-bold">Catatan / Alasan</Label>
              <Input
                value={capReason}
                onChange={(e) => setCapReason(e.target.value)}
                placeholder="Opsional..."
                className="h-10"
              />
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setCapTarget(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={savingCap} className="bg-teal-700 text-white font-bold">
                {savingCap ? 'Menyimpan...' : 'Simpan'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Proof Image Lightbox */}
      <Dialog open={!!previewProofUrl} onOpenChange={(o) => !o && setPreviewProofUrl(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Foto Bukti Kasbon</DialogTitle>
          </DialogHeader>
          {previewProofUrl && (
            <img
              src={previewProofUrl}
              alt="Bukti kasbon"
              className="w-full max-h-[70vh] object-contain rounded-xl border"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default KasbonPage;
