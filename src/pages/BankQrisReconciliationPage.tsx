import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Eye,
  FileSpreadsheet,
  Landmark,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import {
  formatRp,
  getBranchCodeByStore,
  getBranchNameById,
  isOwnerRole,
  type ShiftClosingReport88,
} from '@/types/laundryPro88';
import {
  BANK_DEPOSIT_STATUS_META,
  type BankDepositRow,
  type BankDepositShiftRow,
  type BankDepositStatus,
  type NonCashChannel,
  type QrisSettlementRow,
} from '@/types/waveA';
import {
  computeMonthlyVerifiedMdrTotal,
  computeQrisMdrFee,
  computeShiftDepositAmounts,
  exportBankDepositsToExcel,
  summarizeSelectedShiftsByBranch,
  uploadDepositProofImage,
} from '@/utils/reconciliationHelpers';
import { formatDateIndoShort, formatDateTimeIndoShort } from '@/utils/warehouseHelpers';

type ReconTab = 'submit_deposit' | 'deposit_history' | 'qris_recon';

const BANK_PRESETS = [
  'BCA Laundry Pro 88',
  'Mandiri Laundry Pro 88',
  'BRI Laundry Pro 88',
  'Setor Tunai ke Owner',
];

function getWibTodayStr(): string {
  const shifted = new Date(Date.now() + 7 * 3600 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getWibDaysAgoStr(days: number): string {
  const shifted = new Date(Date.now() - days * 24 * 3600 * 1000 + 7 * 3600 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function renderCashDiffBadge(cashDiff: number) {
  if (cashDiff === 0) {
    return (
      <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px] font-bold">
        Laci Cocok Rp 0
      </Badge>
    );
  }
  if (cashDiff < 0) {
    return (
      <Badge className="bg-rose-100 text-rose-900 border border-rose-300 text-[11px] font-bold">
        Laci Tekor {formatRp(cashDiff)}
      </Badge>
    );
  }
  return (
    <Badge className="bg-sky-100 text-sky-900 border border-sky-300 text-[11px] font-bold">
      Laci Lebih +{formatRp(cashDiff)}
    </Badge>
  );
}

export const BankQrisReconciliationPage: React.FC = () => {
  usePageTitle('Rekonsiliasi Setoran Bank & QRIS — Laundry Pro 88');
  const { appRole } = useAuth();
  const { userStores } = useStore();
  const queryClient = useQueryClient();

  const isOwner = isOwnerRole(appRole);
  const todayWib = useMemo(() => getWibTodayStr(), []);
  const currentMonthKey = todayWib.slice(0, 7);

  const [activeTab, setActiveTab] = useState<ReconTab>('submit_deposit');

  // --- Tab 1: Submit Bank Deposit state ---
  const [shiftRangePreset, setShiftRangePreset] = useState<'7d' | '14d' | '30d' | 'all' | 'custom'>('14d');
  const [shiftStartDate, setShiftStartDate] = useState<string>(() => getWibDaysAgoStr(14));
  const [shiftEndDate, setShiftEndDate] = useState<string>(() => todayWib);
  const [shiftBranchFilter, setShiftBranchFilter] = useState<string>('ALL');
  const [selectedShiftIds, setSelectedShiftIds] = useState<string[]>([]);

  const [depositDate, setDepositDate] = useState<string>(() => todayWib);
  const [bankDestination, setBankDestination] = useState<string>(BANK_PRESETS[0]);
  const [actualTransferInput, setActualTransferInput] = useState<string>('');
  const [actualEditedManually, setActualEditedManually] = useState<boolean>(false);
  const [depositNotes, setDepositNotes] = useState<string>('');
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [uploadingProof, setUploadingProof] = useState<boolean>(false);
  const [submittingDeposit, setSubmittingDeposit] = useState<boolean>(false);

  // --- Tab 2: History & Verification state ---
  const [historyMonth, setHistoryMonth] = useState<string>(currentMonthKey);
  const [historyBranchFilter, setHistoryBranchFilter] = useState<string>('ALL');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'ALL' | BankDepositStatus>('ALL');
  const [expandedDepositIds, setExpandedDepositIds] = useState<Record<string, boolean>>({});
  const [previewProofUrl, setPreviewProofUrl] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<BankDepositRow | null>(null);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);

  // --- Tab 3: QRIS / EDC Reconciliation (Owner-only) ---
  const [qrisStart, setQrisStart] = useState<string>(() => `${currentMonthKey}-01`);
  const [qrisEnd, setQrisEnd] = useState<string>(() => todayWib);
  const [qrisStoreFilter, setQrisStoreFilter] = useState<string>('ALL');
  const [qrisChannel, setQrisChannel] = useState<NonCashChannel>('QRIS');
  const [qrisPosGrossInput, setQrisPosGrossInput] = useState<string>('');
  const [qrisBankSettledInput, setQrisBankSettledInput] = useState<string>('');
  const [qrisNotes, setQrisNotes] = useState<string>('');
  const [savingQris, setSavingQris] = useState<boolean>(false);

  // Idempotent MDR -> P&L Sync Preview Modal state
  const [syncModalOpen, setSyncModalOpen] = useState<boolean>(false);
  const [syncMonth, setSyncMonth] = useState<string>(currentMonthKey);
  const [syncStoreId, setSyncStoreId] = useState<string>('ALL');
  const [manualOtherBankFeeInput, setManualOtherBankFeeInput] = useState<string>('0');
  const [syncNoteInput, setSyncNoteInput] = useState<string>('');
  const [syncingPnl, setSyncingPnl] = useState<boolean>(false);

  // ---------------- QUERIES ----------------
  const {
    data: allShiftClosings = [],
    isLoading: loadingShifts,
    refetch: refetchShifts,
  } = useQuery({
    queryKey: ['wave-a-recon', 'shift-closings'],
    queryFn: async (): Promise<ShiftClosingReport88[]> => {
      const { data, error } = await (supabase as any)
        .from('shift_closings')
        .select('*')
        .order('closed_at', { ascending: false })
        .limit(400);
      if (error) throw error;
      return (data || []) as ShiftClosingReport88[];
    },
  });

  const {
    data: depositShifts = [],
    refetch: refetchDepositShifts,
  } = useQuery({
    queryKey: ['wave-a-recon', 'bank-deposit-shifts'],
    queryFn: async (): Promise<BankDepositShiftRow[]> => {
      const { data, error } = await (supabase as any)
        .from('bank_deposit_shifts')
        .select('*')
        .order('shift_closed_at', { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data || []) as BankDepositShiftRow[];
    },
  });

  const {
    data: deposits = [],
    isLoading: loadingDeposits,
    refetch: refetchDeposits,
  } = useQuery({
    queryKey: ['wave-a-recon', 'bank-deposits'],
    queryFn: async (): Promise<BankDepositRow[]> => {
      const { data, error } = await (supabase as any)
        .from('bank_deposits')
        .select('*')
        .order('deposit_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) throw error;
      return (data || []) as BankDepositRow[];
    },
  });

  const {
    data: qrisSettlements = [],
    refetch: refetchQris,
  } = useQuery({
    queryKey: ['wave-a-recon', 'qris-settlements'],
    enabled: isOwner,
    queryFn: async (): Promise<QrisSettlementRow[]> => {
      const { data, error } = await (supabase as any)
        .from('qris_settlements')
        .select('*')
        .order('period_end', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data || []) as QrisSettlementRow[];
    },
  });

  // POS Non-cash payment_events for QRIS/EDC/Transfer tab (Owner-only)
  const { data: posNonCashRecap = { qris: 0, edc: 0, transfer: 0, total: 0, txCount: 0 } } = useQuery({
    queryKey: ['wave-a-recon', 'pos-noncash', qrisStart, qrisEnd, qrisStoreFilter],
    enabled: isOwner && activeTab === 'qris_recon',
    queryFn: async () => {
      let q = (supabase as any)
        .from('payment_events')
        .select('payment_method, amount, store_id, paid_at')
        .gte('paid_at', `${qrisStart}T00:00:00+07:00`)
        .lte('paid_at', `${qrisEnd}T23:59:59+07:00`);
      if (qrisStoreFilter !== 'ALL') {
        q = q.eq('store_id', qrisStoreFilter);
      }
      const { data, error } = await q;
      if (error) throw error;
      let qris = 0;
      let edc = 0;
      let transfer = 0;
      let txCount = 0;
      for (const row of data || []) {
        const m = String(row.payment_method || '').toLowerCase();
        const amt = Number(row.amount || 0);
        if (m === 'qris') {
          qris += amt;
          txCount += 1;
        } else if (m === 'edc') {
          edc += amt;
          txCount += 1;
        } else if (m === 'transfer') {
          transfer += amt;
          txCount += 1;
        }
      }
      return {
        qris: Math.round(qris),
        edc: Math.round(edc),
        transfer: Math.round(transfer),
        total: Math.round(qris + edc + transfer),
        txCount,
      };
    },
  });

  // Fetch current monthly_pnl_overrides.bank_interest for Sync Preview Modal (Refinement #2)
  const { data: currentBankInterestOverride } = useQuery({
    queryKey: ['wave-a-recon', 'pnl-bank-interest', syncMonth, syncStoreId],
    enabled: isOwner && syncModalOpen,
    queryFn: async (): Promise<{ override_amount: number; note: string | null } | null> => {
      const scopeKey = syncStoreId === 'ALL' ? 'ALL' : syncStoreId;
      const { data, error } = await (supabase as any)
        .from('monthly_pnl_overrides')
        .select('override_amount, note')
        .eq('scope_key', scopeKey)
        .eq('period_month', syncMonth)
        .eq('line_key', 'bank_interest')
        .eq('is_active', true)
        .maybeSingle();
      if (error) return null;
      return data as { override_amount: number; note: string | null } | null;
    },
  });

  const refreshAll = () => {
    void refetchShifts();
    void refetchDepositShifts();
    void refetchDeposits();
    if (isOwner) void refetchQris();
  };

  // Active (non-rejected) shift_ids already linked to a bank deposit
  const activelyDepositedShiftIds = useMemo(() => {
    const set = new Set<string>();
    for (const row of depositShifts) {
      if (row.is_active) set.add(row.shift_id);
    }
    return set;
  }, [depositShifts]);

  // Shifts grouped by deposit_id for Tab 2 inspection
  const shiftsByDepositId = useMemo(() => {
    const map: Record<string, BankDepositShiftRow[]> = {};
    for (const row of depositShifts) {
      if (!map[row.deposit_id]) map[row.deposit_id] = [];
      map[row.deposit_id].push(row);
    }
    return map;
  }, [depositShifts]);

  // Filtered UNDEPOSITED shifts for Tab 1
  const undepositedShifts = useMemo(() => {
    let startCutoff: string | null = null;
    let endCutoff: string | null = null;
    if (shiftRangePreset === '7d') startCutoff = getWibDaysAgoStr(7);
    else if (shiftRangePreset === '14d') startCutoff = getWibDaysAgoStr(14);
    else if (shiftRangePreset === '30d') startCutoff = getWibDaysAgoStr(30);
    else if (shiftRangePreset === 'custom') {
      startCutoff = shiftStartDate || null;
      endCutoff = shiftEndDate || null;
    }

    return allShiftClosings.filter((sc) => {
      if (activelyDepositedShiftIds.has(sc.id)) return false;
      if (shiftBranchFilter !== 'ALL' && sc.store_id !== shiftBranchFilter) return false;
      const wibDate = new Date(new Date(sc.closed_at).getTime() + 7 * 3600 * 1000)
        .toISOString()
        .slice(0, 10);
      if (startCutoff && wibDate < startCutoff) return false;
      if (endCutoff && wibDate > endCutoff) return false;
      return true;
    });
  }, [
    allShiftClosings,
    activelyDepositedShiftIds,
    shiftBranchFilter,
    shiftRangePreset,
    shiftStartDate,
    shiftEndDate,
  ]);

  const selectedShiftObjects = useMemo(
    () => allShiftClosings.filter((sc) => selectedShiftIds.includes(sc.id) && !activelyDepositedShiftIds.has(sc.id)),
    [allShiftClosings, selectedShiftIds, activelyDepositedShiftIds]
  );

  const selectionSummary = useMemo(
    () => summarizeSelectedShiftsByBranch(selectedShiftObjects),
    [selectedShiftObjects]
  );

  // Auto-sync actualTransferInput when shift selection changes (unless user manually typed)
  useEffect(() => {
    if (!actualEditedManually) {
      setActualTransferInput(
        selectedShiftObjects.length > 0 ? String(selectionSummary.grandExpectedTotal) : ''
      );
    }
  }, [selectionSummary.grandExpectedTotal, selectedShiftObjects.length, actualEditedManually]);

  const actualTransferNum = Number(actualTransferInput || 0);
  const depositVariance = Math.round(actualTransferNum - selectionSummary.grandExpectedTotal);

  const toggleShift = (id: string) => {
    setActualEditedManually(false);
    setSelectedShiftIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleAllVisibleShifts = () => {
    setActualEditedManually(false);
    const visibleIds = undepositedShifts.map((s) => s.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedShiftIds.includes(id));
    if (allSelected) {
      setSelectedShiftIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedShiftIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const handleUploadProof = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingProof(true);
    try {
      const { url, sizeKB } = await uploadDepositProofImage(file);
      setProofUrl(url);
      toast.success(`Bukti transfer siap diunggah (${sizeKB} KB).`);
    } catch {
      toast.error('Gagal memproses foto bukti transfer.');
    } finally {
      setUploadingProof(false);
    }
  };

  const handleSubmitDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedShiftObjects.length === 0) {
      toast.error('Pilih minimal 1 shift Tutup Shift yang akan disetor.');
      return;
    }
    if (!bankDestination.trim()) {
      toast.error('Tujuan rekening/bank wajib diisi.');
      return;
    }
    if (actualTransferInput.trim() === '' || Number.isNaN(actualTransferNum)) {
      toast.error('Nominal aktual yang ditransfer wajib diisi.');
      return;
    }
    if (depositVariance !== 0 && !depositNotes.trim()) {
      toast.error('Catatan wajib diisi karena nominal aktual berbeda dengan Total Wajib Setor.');
      return;
    }

    setSubmittingDeposit(true);
    try {
      const { data, error } = await (supabase as any).rpc('bank_deposit_submit', {
        p_shift_ids: selectedShiftObjects.map((s) => s.id),
        p_deposit_date: depositDate,
        p_bank_destination: bankDestination.trim(),
        p_actual_transferred_amount: actualTransferNum,
        p_notes: depositNotes.trim() || null,
        p_proof_url: proofUrl,
      });
      if (error) throw error;
      toast.success(`Setoran ${data?.deposit_code || ''} berhasil diajukan ke Owner!`);
      setSelectedShiftIds([]);
      setActualTransferInput('');
      setActualEditedManually(false);
      setDepositNotes('');
      setProofUrl(null);
      refreshAll();
      setActiveTab('deposit_history');
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengajukan setoran bank.');
    } finally {
      setSubmittingDeposit(false);
    }
  };

  const handleVerifyDeposit = async (deposit: BankDepositRow) => {
    setReviewingId(deposit.id);
    try {
      const { error } = await (supabase as any).rpc('bank_deposit_review', {
        p_deposit_id: deposit.id,
        p_decision: 'VERIFIED',
        p_reject_reason: null,
      });
      if (error) throw error;
      toast.success(`Setoran ${deposit.deposit_code} terverifikasi cocok di mutasi bank!`);
      refreshAll();
    } catch (err: any) {
      toast.error(err?.message || 'Gagal memverifikasi setoran.');
    } finally {
      setReviewingId(null);
    }
  };

  const handleConfirmRejectDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    if (!rejectReason.trim()) {
      toast.error('Alasan penolakan wajib diisi.');
      return;
    }
    setReviewingId(rejectTarget.id);
    try {
      const { error } = await (supabase as any).rpc('bank_deposit_review', {
        p_deposit_id: rejectTarget.id,
        p_decision: 'REJECTED',
        p_reject_reason: rejectReason.trim(),
      });
      if (error) throw error;
      toast.success(
        `Setoran ${rejectTarget.deposit_code} ditolak. Semua shift telah dikembalikan ke antrean Belum Disetor.`
      );
      setRejectTarget(null);
      setRejectReason('');
      refreshAll();
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menolak setoran.');
    } finally {
      setReviewingId(null);
    }
  };

  // Filtered deposit history (Tab 2)
  const filteredDeposits = useMemo(() => {
    return deposits.filter((d) => {
      if (historyMonth && historyMonth !== 'ALL' && !d.deposit_date.startsWith(historyMonth)) {
        return false;
      }
      if (historyStatusFilter !== 'ALL' && d.status !== historyStatusFilter) {
        return false;
      }
      if (historyBranchFilter !== 'ALL') {
        const subs = Array.isArray(d.branch_subtotals) ? d.branch_subtotals : [];
        if (!subs.some((b) => b.store_id === historyBranchFilter)) return false;
      }
      return true;
    });
  }, [deposits, historyMonth, historyStatusFilter, historyBranchFilter]);

  const historyStats = useMemo(() => {
    let submittedCount = 0;
    let submittedTotal = 0;
    let verifiedCount = 0;
    let verifiedTotal = 0;
    let rejectedCount = 0;
    for (const d of filteredDeposits) {
      if (d.status === 'SUBMITTED') {
        submittedCount += 1;
        submittedTotal += Number(d.actual_transferred_amount || 0);
      } else if (d.status === 'VERIFIED') {
        verifiedCount += 1;
        verifiedTotal += Number(d.actual_transferred_amount || 0);
      } else if (d.status === 'REJECTED') {
        rejectedCount += 1;
      }
    }
    return { submittedCount, submittedTotal, verifiedCount, verifiedTotal, rejectedCount };
  }, [filteredDeposits]);

  const handleExportDeposits = async () => {
    setExportingExcel(true);
    try {
      await exportBankDepositsToExcel({
        periodLabel: historyMonth === 'ALL' ? 'Semua_Bulan' : historyMonth,
        deposits: filteredDeposits,
      });
      toast.success('File Excel Rekap Setoran Bank berhasil diunduh.');
    } catch {
      toast.error('Gagal mengekspor Excel.');
    } finally {
      setExportingExcel(false);
    }
  };

  // Tab 3: QRIS / EDC Settlement Record
  const qrisPosGrossNum = Number(qrisPosGrossInput || 0);
  const qrisBankSettledNum = Number(qrisBankSettledInput || 0);
  const qrisMdrPreview = computeQrisMdrFee(qrisPosGrossNum, qrisBankSettledNum);
  const qrisMdrRatePct =
    qrisPosGrossNum > 0 ? Math.round((qrisMdrPreview / qrisPosGrossNum) * 10000) / 100 : 0;

  const handleRecordQrisSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (qrisPosGrossNum <= 0) {
      toast.error('Total Gross di POS harus lebih dari 0.');
      return;
    }
    if (qrisBankSettledNum < 0) {
      toast.error('Nominal cair di bank tidak boleh negatif.');
      return;
    }
    setSavingQris(true);
    try {
      const { error } = await (supabase as any).rpc('qris_settlement_record', {
        p_period_start: qrisStart,
        p_period_end: qrisEnd,
        p_store_id: qrisStoreFilter === 'ALL' ? null : qrisStoreFilter,
        p_payment_channel: qrisChannel,
        p_pos_gross_amount: qrisPosGrossNum,
        p_bank_settled_amount: qrisBankSettledNum,
        p_notes: qrisNotes.trim() || null,
      });
      if (error) throw error;
      toast.success(`Rekonsiliasi ${qrisChannel} berhasil dicatat (MDR: ${formatRp(qrisMdrPreview)}).`);
      setQrisPosGrossInput('');
      setQrisBankSettledInput('');
      setQrisNotes('');
      await refetchQris();
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mencatat settlement non-tunai.');
    } finally {
      setSavingQris(false);
    }
  };

  // Idempotent MDR Sync preview calculations (Refinement #2)
  const recomputedMonthlyMdr = useMemo(
    () =>
      computeMonthlyVerifiedMdrTotal(
        qrisSettlements,
        syncMonth,
        syncStoreId === 'ALL' ? null : syncStoreId
      ),
    [qrisSettlements, syncMonth, syncStoreId]
  );

  const manualOtherBankFeeNum = Math.max(0, Number(manualOtherBankFeeInput || 0));
  const finalSyncedBankInterest = recomputedMonthlyMdr + manualOtherBankFeeNum;

  const handleConfirmSyncMdrToPnl = async () => {
    setSyncingPnl(true);
    try {
      const { data, error } = await (supabase as any).rpc('qris_sync_mdr_to_pnl', {
        p_period_month: syncMonth,
        p_store_id: syncStoreId === 'ALL' ? null : syncStoreId,
        p_manual_other_bank_fee: manualOtherBankFeeNum,
        p_note: syncNoteInput.trim() || null,
      });
      if (error) throw error;
      toast.success(
        `Biaya Admin Bank/MDR (${formatRp(Number(data?.final_override_amount ?? finalSyncedBankInterest))}) tersinkronisasi idempoten ke Laba Rugi ${syncMonth}!`
      );
      setSyncModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ['pnl-data'] });
      queryClient.invalidateQueries({ queryKey: ['wave-a-recon', 'pnl-bank-interest'] });
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menyinkronkan MDR ke Laba Rugi.');
    } finally {
      setSyncingPnl(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <Landmark className="h-6 w-6 text-blue-600" />
            Rekonsiliasi Setoran Bank & QRIS
          </h1>
          <p className="text-sm text-slate-600">
            {isOwner
              ? 'Verifikasi setoran tunai multi-hari & gabungan lintas cabang, plus rekonsiliasi settlement QRIS/EDC.'
              : 'Kumpulkan dan ajukan setoran tunai shift kasir (bisa multi-hari & lintas cabang yang Anda pegang) untuk diverifikasi Owner.'}
          </p>
        </div>
        <Button type="button" variant="outline" onClick={refreshAll} className="h-10 font-bold">
          <RefreshCw className={`h-4 w-4 mr-2 ${loadingShifts || loadingDeposits ? 'animate-spin' : ''}`} />
          Muat Ulang
        </Button>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={activeTab === 'submit_deposit' ? 'default' : 'outline'}
          onClick={() => setActiveTab('submit_deposit')}
          className="h-11 px-4 font-extrabold"
        >
          <Send className="h-4 w-4 mr-2" />
          1. Buat Setoran Bank
          {undepositedShifts.length > 0 && (
            <Badge className="ml-2 bg-amber-500 text-white font-bold">
              {undepositedShifts.length}
            </Badge>
          )}
        </Button>
        <Button
          type="button"
          variant={activeTab === 'deposit_history' ? 'default' : 'outline'}
          onClick={() => setActiveTab('deposit_history')}
          className="h-11 px-4 font-extrabold"
        >
          <ShieldCheck className="h-4 w-4 mr-2" />
          2. Riwayat & Verifikasi Setoran
          {historyStats.submittedCount > 0 && (
            <Badge className="ml-2 bg-blue-600 text-white font-bold">
              {historyStats.submittedCount}
            </Badge>
          )}
        </Button>
        {isOwner && (
          <Button
            type="button"
            variant={activeTab === 'qris_recon' ? 'default' : 'outline'}
            onClick={() => setActiveTab('qris_recon')}
            className="h-11 px-4 font-extrabold"
          >
            <QrCode className="h-4 w-4 mr-2" />
            3. Rekonsiliasi QRIS / EDC (Owner)
          </Button>
        )}
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: BUAT SETORAN BANK (MULTI-HARI & MULTI-CABANG)                  */}
      {/* ===================================================================== */}
      {activeTab === 'submit_deposit' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
          {/* Left 2 cols: Undeposited Shifts Queue */}
          <div className="xl:col-span-2 space-y-4">
            <Card className="border-slate-200">
              <CardHeader className="pb-3 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base font-extrabold">
                      Antrean Shift Belum Disetor ({undepositedShifts.length} shift)
                    </CardTitle>
                    <CardDescription>
                      Centang 1 atau banyak shift (bisa lintas hari & gabungan cabang PKY + CMN + PTR dalam 1 transfer).
                    </CardDescription>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={toggleAllVisibleShifts}
                    disabled={undepositedShifts.length === 0}
                    className="h-9 font-bold shrink-0"
                  >
                    {undepositedShifts.length > 0 &&
                    undepositedShifts.every((s) => selectedShiftIds.includes(s.id))
                      ? 'Batalkan Semua'
                      : 'Pilih Semua yang Tampil'}
                  </Button>
                </div>

                {/* Filters */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                  {(
                    [
                      { k: '7d', label: '7 Hari' },
                      { k: '14d', label: '14 Hari' },
                      { k: '30d', label: '30 Hari' },
                      { k: 'all', label: 'Semua' },
                      { k: 'custom', label: 'Custom' },
                    ] as const
                  ).map((p) => (
                    <Button
                      key={p.k}
                      type="button"
                      size="sm"
                      variant={shiftRangePreset === p.k ? 'default' : 'outline'}
                      onClick={() => setShiftRangePreset(p.k)}
                      className="h-8 text-xs font-bold"
                    >
                      {p.label}
                    </Button>
                  ))}

                  {shiftRangePreset === 'custom' && (
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="date"
                        value={shiftStartDate}
                        onChange={(e) => setShiftStartDate(e.target.value)}
                        className="h-8 w-36 text-xs"
                      />
                      <span className="text-xs text-slate-400">s/d</span>
                      <Input
                        type="date"
                        value={shiftEndDate}
                        onChange={(e) => setShiftEndDate(e.target.value)}
                        className="h-8 w-36 text-xs"
                      />
                    </div>
                  )}

                  <div className="ml-auto flex items-center gap-1.5">
                    <Building2 className="h-3.5 w-3.5 text-slate-400" />
                    <Select value={shiftBranchFilter} onValueChange={setShiftBranchFilter}>
                      <SelectTrigger className="h-8 w-44 text-xs font-bold">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">Semua Cabang Saya</SelectItem>
                        {userStores.map((s) => (
                          <SelectItem key={s.store_id} value={s.store_id}>
                            {s.store_name.replace(/^Laundry Pro 88\s*[-–]\s*/i, '')} (
                            {getBranchCodeByStore(s.store_id, s.store_name)})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50">
                        <TableHead className="w-10 text-center">Pilih</TableHead>
                        <TableHead>Shift & Cabang</TableHead>
                        <TableHead className="text-right">Modal / Kas Fisik</TableHead>
                        <TableHead className="text-right">Setoran Fisik</TableHead>
                        <TableHead className="text-right">Setoran Seharusnya & Selisih Laci</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {undepositedShifts.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center py-10 text-slate-500">
                            Tidak ada shift yang belum disetor pada filter ini. Semua shift sudah rapi!
                          </TableCell>
                        </TableRow>
                      ) : (
                        undepositedShifts.map((sc) => {
                          const checked = selectedShiftIds.includes(sc.id);
                          const amts = computeShiftDepositAmounts(sc);
                          return (
                            <TableRow
                              key={sc.id}
                              onClick={() => toggleShift(sc.id)}
                              className={`cursor-pointer transition-colors ${
                                checked ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                              }`}
                            >
                              <TableCell className="text-center" onClick={(e) => e.stopPropagation()}>
                                <Checkbox
                                  checked={checked}
                                  onCheckedChange={() => toggleShift(sc.id)}
                                />
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-1.5">
                                  <Badge className="bg-slate-900 text-white font-mono text-[10px]">
                                    {sc.branch_code || getBranchCodeByStore(sc.store_id)}
                                  </Badge>
                                  <span className="font-extrabold text-slate-900 text-xs">
                                    {formatDateTimeIndoShort(sc.closed_at)}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-500 mt-0.5">
                                  Kasir: <b>{sc.cashier_name}</b>
                                </p>
                              </TableCell>
                              <TableCell className="text-right text-xs">
                                <p className="text-slate-500">Modal: {formatRp(sc.opening_cash)}</p>
                                <p className="font-bold text-slate-800">
                                  Fisik: {formatRp(sc.cash_counted)}
                                </p>
                              </TableCell>
                              <TableCell className="text-right">
                                <p
                                  className={`font-black text-sm ${
                                    amts.physicalDepositAmount < 0
                                      ? 'text-rose-700'
                                      : 'text-blue-700'
                                  }`}
                                >
                                  {formatRp(amts.physicalDepositAmount)}
                                </p>
                                <p className="text-[10px] text-slate-400">Kas Fisik − Modal</p>
                              </TableCell>
                              <TableCell className="text-right space-y-1">
                                <p className="text-xs font-semibold text-slate-700">
                                  Seharusnya: {formatRp(amts.systemExpectedDepositAmount)}
                                </p>
                                <div>{renderCashDiffBadge(amts.cashDiff)}</div>
                              </TableCell>
                            </TableRow>
                          );
                        })
                      )}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Right 1 col: Per-Branch Subtotal Summary + Submit Form */}
          <div className="space-y-4">
            <Card className="border-2 border-blue-200 shadow-sm">
              <CardHeader className="pb-3 bg-blue-50/50 border-b border-blue-100">
                <CardTitle className="text-base font-extrabold text-blue-950">
                  Ringkasan Setoran ({selectedShiftObjects.length} Shift Dipilih)
                </CardTitle>
                <CardDescription>
                  Subtotal dipisahkan jelas per cabang + Total Keseluruhan Gabungan.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-4 space-y-3">
                {selectionSummary.subtotals.length === 0 ? (
                  <p className="text-xs text-slate-500 italic text-center py-3">
                    Centang minimal 1 shift di tabel sebelah kiri untuk menghitung setoran.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selectionSummary.subtotals.map((sub) => (
                      <div
                        key={sub.store_id}
                        className="rounded-xl border border-slate-200 bg-white p-2.5 flex items-center justify-between gap-2"
                      >
                        <div>
                          <div className="flex items-center gap-1.5">
                            <Badge className="bg-slate-900 text-white font-mono text-[10px]">
                              {sub.branch_code}
                            </Badge>
                            <span className="text-xs font-bold text-slate-800">
                              {sub.shift_count} shift
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Seharusnya: {formatRp(sub.system_expected_amount)}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-sm font-black text-slate-900">
                            {formatRp(sub.expected_amount)}
                          </p>
                          {sub.total_cash_diff !== 0 && (
                            <p
                              className={`text-[10px] font-bold ${
                                sub.total_cash_diff < 0 ? 'text-rose-700' : 'text-sky-700'
                              }`}
                            >
                              Selisih laci: {formatRp(sub.total_cash_diff)}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}

                    <div className="rounded-xl bg-slate-900 text-white p-3.5 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                          Total Wajib Setor (Fisik)
                        </span>
                        <span className="text-xl font-black text-emerald-400">
                          {formatRp(selectionSummary.grandExpectedTotal)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span>Total Seharusnya (Sistem):</span>
                        <span>{formatRp(selectionSummary.grandSystemExpectedTotal)}</span>
                      </div>
                      {selectionSummary.grandCashDiff !== 0 && (
                        <div className="flex items-center justify-between text-[11px] text-amber-300 font-bold">
                          <span>Akumulasi Selisih Laci Kasir:</span>
                          <span>{formatRp(selectionSummary.grandCashDiff)}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <form onSubmit={handleSubmitDeposit} className="space-y-3 pt-2 border-t border-slate-100">
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Tanggal Setor *</Label>
                    <Input
                      type="date"
                      value={depositDate}
                      onChange={(e) => setDepositDate(e.target.value)}
                      required
                      className="h-10 font-semibold"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Tujuan Rekening / Bank *</Label>
                    <div className="flex flex-wrap gap-1 mb-1.5">
                      {BANK_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setBankDestination(preset)}
                          className={`text-[11px] px-2 py-1 rounded-md border font-bold ${
                            bankDestination === preset
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                    <Input
                      value={bankDestination}
                      onChange={(e) => setBankDestination(e.target.value)}
                      placeholder="Nama bank / rekening tujuan"
                      required
                      className="h-10 font-semibold"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Nominal Aktual Ditransfer (Rp) *</Label>
                    <Input
                      type="number"
                      value={actualTransferInput}
                      onChange={(e) => {
                        setActualEditedManually(true);
                        setActualTransferInput(e.target.value);
                      }}
                      placeholder="Otomatis terisi sesuai total"
                      required
                      className="h-11 font-black text-base"
                    />
                    {selectedShiftObjects.length > 0 && (
                      <div
                        className={`text-xs font-bold px-2.5 py-1.5 rounded-lg ${
                          depositVariance === 0
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-amber-50 text-amber-900 border border-amber-300'
                        }`}
                      >
                        {depositVariance === 0
                          ? 'Cocok 100% dengan Total Wajib Setor (Selisih Rp 0)'
                          : `Selisih Transfer: ${depositVariance > 0 ? '+' : ''}${formatRp(
                              depositVariance
                            )} — Catatan WAJIB diisi!`}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs font-bold">
                      Catatan {depositVariance !== 0 ? '(WAJIB karena ada selisih) *' : '(Opsional)'}
                    </Label>
                    <Textarea
                      rows={2}
                      value={depositNotes}
                      onChange={(e) => setDepositNotes(e.target.value)}
                      placeholder="Misal: Setoran gabungan 3 cabang 21-23 Des"
                      required={depositVariance !== 0}
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Bukti Transfer / Struk ATM (Opsional)</Label>
                    <div className="flex items-center gap-2">
                      <label className="flex-1 cursor-pointer">
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleUploadProof}
                          className="hidden"
                        />
                        <div className="h-10 rounded-lg border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 flex items-center justify-center gap-2 text-xs font-bold text-slate-700">
                          <Upload className="h-4 w-4" />
                          {uploadingProof
                            ? 'Mengompresi...'
                            : proofUrl
                              ? 'Ganti Foto Bukti'
                              : 'Unggah Foto Bukti (≤200KB)'}
                        </div>
                      </label>
                      {proofUrl && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setPreviewProofUrl(proofUrl)}
                          className="h-10"
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </div>

                  <Button
                    type="submit"
                    disabled={submittingDeposit || selectedShiftObjects.length === 0}
                    className="w-full h-12 font-extrabold text-base bg-blue-600 hover:bg-blue-700"
                  >
                    <Send className="h-4 w-4 mr-2" />
                    {submittingDeposit ? 'Mengajukan Setoran...' : 'Ajukan Setoran ke Owner'}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: RIWAYAT & VERIFIKASI SETORAN                                   */}
      {/* ===================================================================== */}
      {activeTab === 'deposit_history' && (
        <div className="space-y-4">
          {/* Summary KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card className="border-amber-200 bg-amber-50/40">
              <CardContent className="p-4">
                <p className="text-xs font-extrabold uppercase text-amber-800">Menunggu Verifikasi Owner</p>
                <p className="text-2xl font-black text-amber-950 mt-1">
                  {formatRp(historyStats.submittedTotal)}
                </p>
                <p className="text-xs text-amber-800 mt-0.5">{historyStats.submittedCount} batch setoran</p>
              </CardContent>
            </Card>
            <Card className="border-emerald-200 bg-emerald-50/40">
              <CardContent className="p-4">
                <p className="text-xs font-extrabold uppercase text-emerald-800">Terverifikasi Mutasi Bank</p>
                <p className="text-2xl font-black text-emerald-950 mt-1">
                  {formatRp(historyStats.verifiedTotal)}
                </p>
                <p className="text-xs text-emerald-800 mt-0.5">{historyStats.verifiedCount} batch cocok</p>
              </CardContent>
            </Card>
            <Card className="border-rose-200 bg-rose-50/40">
              <CardContent className="p-4">
                <p className="text-xs font-extrabold uppercase text-rose-800">Ditolak / Perlu Revisi</p>
                <p className="text-2xl font-black text-rose-950 mt-1">
                  {historyStats.rejectedCount} batch
                </p>
                <p className="text-xs text-rose-800 mt-0.5">Shift otomatis kembali ke antrean</p>
              </CardContent>
            </Card>
          </div>

          {/* Filter & Export Bar */}
          <Card className="border-slate-200">
            <CardContent className="p-3.5 flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-slate-400" />
                <Input
                  type="month"
                  value={historyMonth === 'ALL' ? '' : historyMonth}
                  onChange={(e) => setHistoryMonth(e.target.value || 'ALL')}
                  className="h-9 w-40 text-xs font-bold"
                />
                <Button
                  type="button"
                  size="sm"
                  variant={historyMonth === 'ALL' ? 'default' : 'outline'}
                  onClick={() => setHistoryMonth('ALL')}
                  className="h-9 text-xs font-bold"
                >
                  Semua Bulan
                </Button>
              </div>

              <Select value={historyBranchFilter} onValueChange={setHistoryBranchFilter}>
                <SelectTrigger className="h-9 w-44 text-xs font-bold">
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

              <Select
                value={historyStatusFilter}
                onValueChange={(v) => setHistoryStatusFilter(v as 'ALL' | BankDepositStatus)}
              >
                <SelectTrigger className="h-9 w-44 text-xs font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Semua Status</SelectItem>
                  <SelectItem value="SUBMITTED">Menunggu Verifikasi</SelectItem>
                  <SelectItem value="VERIFIED">Cocok di Mutasi Bank</SelectItem>
                  <SelectItem value="REJECTED">Ditolak / Revisi</SelectItem>
                </SelectContent>
              </Select>

              <Button
                type="button"
                variant="outline"
                onClick={handleExportDeposits}
                disabled={exportingExcel || filteredDeposits.length === 0}
                className="ml-auto h-9 font-bold border-emerald-300 text-emerald-800 hover:bg-emerald-50"
              >
                <FileSpreadsheet className="h-4 w-4 mr-1.5" />
                {exportingExcel ? 'Mengekspor...' : 'Export Excel (.xlsx)'}
              </Button>
            </CardContent>
          </Card>

          {/* Deposit Cards List */}
          {filteredDeposits.length === 0 ? (
            <Card className="border-slate-200">
              <CardContent className="py-12 text-center text-slate-500">
                Belum ada catatan setoran bank pada filter ini.
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredDeposits.map((dep) => {
                const statusMeta = BANK_DEPOSIT_STATUS_META[dep.status];
                const subs = Array.isArray(dep.branch_subtotals) ? dep.branch_subtotals : [];
                const shiftRows = shiftsByDepositId[dep.id] || [];
                const isExpanded = Boolean(expandedDepositIds[dep.id]);

                return (
                  <Card key={dep.id} className="border-slate-200 shadow-sm">
                    <CardContent className="p-4 space-y-3">
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-black text-base text-slate-900">
                              {dep.deposit_code}
                            </span>
                            <Badge className={`border font-bold text-xs ${statusMeta.colorClass}`}>
                              {statusMeta.label}
                            </Badge>
                            <Badge variant="outline" className="text-xs font-semibold">
                              {dep.bank_destination}
                            </Badge>
                          </div>
                          <p className="text-xs text-slate-500">
                            Tgl Setor: <b>{formatDateIndoShort(dep.deposit_date)}</b> • Diajukan oleh:{' '}
                            <b>{dep.submitted_by_name}</b> ({dep.submitted_role}) pada{' '}
                            {formatDateTimeIndoShort(dep.submitted_at)}
                            {dep.verified_by_name && (
                              <>
                                {' '}
                                • Direview oleh: <b>{dep.verified_by_name}</b>
                              </>
                            )}
                          </p>
                        </div>

                        {/* Owner Verification Buttons */}
                        <div className="flex flex-wrap items-center gap-2">
                          {dep.proof_url && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setPreviewProofUrl(dep.proof_url)}
                              className="h-9 text-xs font-bold"
                            >
                              <Eye className="h-3.5 w-3.5 mr-1.5" />
                              Lihat Bukti
                            </Button>
                          )}
                          {isOwner && dep.status === 'SUBMITTED' && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => handleVerifyDeposit(dep)}
                                disabled={reviewingId === dep.id}
                                className="h-9 text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                                Cocok di Mutasi Bank
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setRejectTarget(dep);
                                  setRejectReason('');
                                }}
                                disabled={reviewingId === dep.id}
                                className="h-9 text-xs font-extrabold border-rose-300 text-rose-700 hover:bg-rose-50"
                              >
                                <XCircle className="h-3.5 w-3.5 mr-1.5" />
                                Tolak / Minta Revisi
                              </Button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Per-Branch Subtotals Chips */}
                      {subs.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {subs.map((b) => (
                            <div
                              key={b.store_id}
                              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs flex items-center gap-2"
                            >
                              <Badge className="bg-slate-800 text-white font-mono text-[10px]">
                                {b.branch_code}
                              </Badge>
                              <span className="font-bold text-slate-800">
                                {b.shift_count} shift • {formatRp(b.expected_amount)}
                              </span>
                              <span className="text-[11px] text-slate-500">
                                (Seharusnya {formatRp(b.system_expected_amount)})
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Monetary Summary Strip */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50 rounded-xl p-3 border border-slate-200">
                        <div>
                          <p className="text-[11px] font-bold text-slate-500">Total Wajib Setor (Fisik)</p>
                          <p className="text-sm font-black text-slate-900">
                            {formatRp(dep.expected_total_amount)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] font-bold text-slate-500">Seharusnya (Sistem)</p>
                          <p className="text-sm font-bold text-slate-700">
                            {formatRp(dep.system_expected_total_amount)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] font-bold text-slate-500">Aktual Ditransfer</p>
                          <p className="text-sm font-black text-blue-700">
                            {formatRp(dep.actual_transferred_amount)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] font-bold text-slate-500">Selisih Setoran</p>
                          <p
                            className={`text-sm font-black ${
                              dep.variance_amount === 0
                                ? 'text-emerald-700'
                                : 'text-rose-700'
                            }`}
                          >
                            {dep.variance_amount > 0 ? '+' : ''}
                            {formatRp(dep.variance_amount)}
                          </p>
                        </div>
                      </div>

                      {dep.notes && (
                        <p className="text-xs text-slate-700 bg-slate-50 rounded-lg px-3 py-2 border border-slate-200">
                          <b>Catatan:</b> {dep.notes}
                        </p>
                      )}
                      {dep.reject_reason && (
                        <p className="text-xs text-rose-900 bg-rose-50 rounded-lg px-3 py-2 border border-rose-200 flex items-center gap-1.5">
                          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                          <span>
                            <b>Alasan Penolakan Owner:</b> {dep.reject_reason}
                          </span>
                        </p>
                      )}

                      {/* Expandable Per-Shift Transparency Table (Refinement #1) */}
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDepositIds((prev) => ({ ...prev, [dep.id]: !prev[dep.id] }))
                          }
                          className="text-xs font-extrabold text-blue-700 hover:underline flex items-center gap-1"
                        >
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                          {isExpanded
                            ? 'Sembunyikan Rincian Shift'
                            : `Lihat Rincian ${shiftRows.length} Shift & Selisih Laci`}
                        </button>

                        {isExpanded && (
                          <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200">
                            <Table>
                              <TableHeader>
                                <TableRow className="bg-slate-50">
                                  <TableHead>Cabang & Tutup Shift</TableHead>
                                  <TableHead>Kasir</TableHead>
                                  <TableHead className="text-right">Modal</TableHead>
                                  <TableHead className="text-right">Kas Fisik</TableHead>
                                  <TableHead className="text-right">Setoran Fisik</TableHead>
                                  <TableHead className="text-right">Setoran Seharusnya</TableHead>
                                  <TableHead className="text-right">Selisih Laci</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {shiftRows.map((sr) => (
                                  <TableRow key={sr.id}>
                                    <TableCell className="text-xs">
                                      <Badge className="bg-slate-900 text-white font-mono text-[10px] mr-1.5">
                                        {sr.branch_code}
                                      </Badge>
                                      {formatDateTimeIndoShort(sr.shift_closed_at)}
                                    </TableCell>
                                    <TableCell className="text-xs font-semibold">
                                      {sr.cashier_name}
                                    </TableCell>
                                    <TableCell className="text-right text-xs">
                                      {formatRp(sr.opening_cash)}
                                    </TableCell>
                                    <TableCell className="text-right text-xs font-semibold">
                                      {formatRp(sr.cash_counted)}
                                    </TableCell>
                                    <TableCell className="text-right text-xs font-black text-blue-700">
                                      {formatRp(sr.expected_cash_amount)}
                                    </TableCell>
                                    <TableCell className="text-right text-xs font-semibold text-slate-700">
                                      {formatRp(sr.system_expected_cash_amount)}
                                    </TableCell>
                                    <TableCell className="text-right">
                                      {renderCashDiffBadge(sr.cash_diff)}
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>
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

      {/* ===================================================================== */}
      {/* TAB 3: REKONSILIASI QRIS / EDC (KHUSUS OWNER)                         */}
      {/* ===================================================================== */}
      {isOwner && activeTab === 'qris_recon' && (
        <div className="space-y-5">
          {/* POS Non-Cash Recap */}
          <Card className="border-slate-200">
            <CardHeader className="pb-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base font-extrabold flex items-center gap-2">
                  <CreditCard className="h-5 w-5 text-indigo-600" />
                  Rekap Transaksi Non-Tunai di POS (Otomatis)
                </CardTitle>
                <CardDescription>
                  Bandingkan total gross POS di bawah ini dengan dana bersih yang cair ke rekening bank (setelah potongan MDR/admin).
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="date"
                  value={qrisStart}
                  onChange={(e) => setQrisStart(e.target.value)}
                  className="h-9 w-36 text-xs font-bold"
                />
                <span className="text-xs text-slate-400 font-bold">s/d</span>
                <Input
                  type="date"
                  value={qrisEnd}
                  onChange={(e) => setQrisEnd(e.target.value)}
                  className="h-9 w-36 text-xs font-bold"
                />
                <Select value={qrisStoreFilter} onValueChange={setQrisStoreFilter}>
                  <SelectTrigger className="h-9 w-44 text-xs font-bold">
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
              </div>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {(
                [
                  { ch: 'QRIS' as NonCashChannel, label: 'QRIS (POS Gross)', val: posNonCashRecap.qris, cls: 'border-indigo-200 bg-indigo-50/50 text-indigo-950' },
                  { ch: 'EDC' as NonCashChannel, label: 'EDC (POS Gross)', val: posNonCashRecap.edc, cls: 'border-sky-200 bg-sky-50/50 text-sky-950' },
                  { ch: 'TRANSFER' as NonCashChannel, label: 'Transfer (POS Gross)', val: posNonCashRecap.transfer, cls: 'border-teal-200 bg-teal-50/50 text-teal-950' },
                  { ch: 'ALL_NON_CASH' as NonCashChannel, label: 'Total Non-Tunai', val: posNonCashRecap.total, cls: 'border-slate-300 bg-slate-900 text-white' },
                ]
              ).map((item) => (
                <div key={item.ch} className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2 ${item.cls}`}>
                  <div>
                    <p className="text-xs font-bold opacity-80">{item.label}</p>
                    <p className="text-xl font-black mt-1">{formatRp(item.val)}</p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={item.ch === 'ALL_NON_CASH' ? 'secondary' : 'outline'}
                    onClick={() => {
                      setQrisChannel(item.ch);
                      setQrisPosGrossInput(String(item.val));
                    }}
                    className="h-7 text-[11px] font-bold w-fit"
                  >
                    Pakai ke Form
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
            {/* Record Settlement Form */}
            <Card className="border-slate-200">
              <CardHeader className="pb-3">
                <CardTitle className="text-base font-extrabold">
                  Catat Settlement / Dana Cair di Bank
                </CardTitle>
                <CardDescription>
                  Sistem menghitung otomatis selisih potongan MDR / Biaya Admin Bank.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleRecordQrisSettlement} className="space-y-3">
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Channel Pembayaran</Label>
                    <Select
                      value={qrisChannel}
                      onValueChange={(v) => setQrisChannel(v as NonCashChannel)}
                    >
                      <SelectTrigger className="h-10 font-bold">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="QRIS">QRIS</SelectItem>
                        <SelectItem value="EDC">EDC</SelectItem>
                        <SelectItem value="TRANSFER">Transfer</SelectItem>
                        <SelectItem value="ALL_NON_CASH">Gabungan Non-Tunai</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Total Gross di POS (Rp) *</Label>
                    <Input
                      type="number"
                      min={1}
                      value={qrisPosGrossInput}
                      onChange={(e) => setQrisPosGrossInput(e.target.value)}
                      placeholder="Contoh: 5000000"
                      required
                      className="h-10 font-bold"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Nominal Cair di Rekening Bank (Rp) *</Label>
                    <Input
                      type="number"
                      min={0}
                      value={qrisBankSettledInput}
                      onChange={(e) => setQrisBankSettledInput(e.target.value)}
                      placeholder="Contoh: 4965000"
                      required
                      className="h-10 font-bold"
                    />
                  </div>

                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold text-amber-900">Potongan MDR / Admin Bank</p>
                      <p className="text-[11px] text-amber-800">Tarif efektif: {qrisMdrRatePct}%</p>
                    </div>
                    <p className="text-lg font-black text-amber-950">{formatRp(qrisMdrPreview)}</p>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Catatan (Opsional)</Label>
                    <Textarea
                      rows={2}
                      value={qrisNotes}
                      onChange={(e) => setQrisNotes(e.target.value)}
                      placeholder="Misal: Settlement QRIS BCA 18-24 Des"
                    />
                  </div>

                  <Button
                    type="submit"
                    disabled={savingQris}
                    className="w-full h-11 font-extrabold bg-indigo-600 hover:bg-indigo-700"
                  >
                    {savingQris ? 'Menyimpan...' : 'Simpan Settlement Terverifikasi'}
                  </Button>
                </form>
              </CardContent>
            </Card>

            {/* Settlement History + Idempotent Sync to P&L */}
            <Card className="xl:col-span-2 border-slate-200">
              <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base font-extrabold">
                    Riwayat Settlement Non-Tunai & Sinkronisasi ke Laba Rugi
                  </CardTitle>
                  <CardDescription>
                    Sinkronisasi menghitung ulang total MDR terverifikasi bulan terkait secara idempoten (anti dobel).
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  onClick={() => {
                    setSyncMonth(qrisEnd.slice(0, 7) || currentMonthKey);
                    setSyncStoreId(qrisStoreFilter);
                    setManualOtherBankFeeInput('0');
                    setSyncNoteInput('');
                    setSyncModalOpen(true);
                  }}
                  className="h-9 font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white shrink-0"
                >
                  <RefreshCw className="h-4 w-4 mr-1.5" />
                  Sinkronkan MDR ke Laba Rugi
                </Button>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50">
                        <TableHead>Periode & Cabang</TableHead>
                        <TableHead>Channel</TableHead>
                        <TableHead className="text-right">POS Gross</TableHead>
                        <TableHead className="text-right">Cair Bank</TableHead>
                        <TableHead className="text-right">MDR / Admin</TableHead>
                        <TableHead>Catatan</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {qrisSettlements.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={6} className="text-center py-8 text-slate-500">
                            Belum ada catatan settlement QRIS/EDC.
                          </TableCell>
                        </TableRow>
                      ) : (
                        qrisSettlements.map((row) => (
                          <TableRow key={row.id}>
                            <TableCell className="text-xs">
                              <p className="font-bold text-slate-900">
                                {formatDateIndoShort(row.period_start)} –{' '}
                                {formatDateIndoShort(row.period_end)}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {row.store_id ? getBranchNameById(row.store_id) : 'Semua Cabang'}
                              </p>
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="font-bold text-xs">
                                {row.payment_channel}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right text-xs font-semibold">
                              {formatRp(row.pos_gross_amount)}
                            </TableCell>
                            <TableCell className="text-right text-xs font-bold text-emerald-700">
                              {formatRp(row.bank_settled_amount)}
                            </TableCell>
                            <TableCell className="text-right text-xs font-black text-amber-800">
                              {formatRp(row.mdr_fee_amount)}
                            </TableCell>
                            <TableCell className="text-xs text-slate-600 max-w-[180px] truncate">
                              {row.notes || '-'}
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* Lightbox: Proof Photo */}
      <Dialog open={Boolean(previewProofUrl)} onOpenChange={(o) => !o && setPreviewProofUrl(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-extrabold">Bukti Transfer Setoran Bank</DialogTitle>
          </DialogHeader>
          {previewProofUrl && (
            <img
              src={previewProofUrl}
              alt="Bukti transfer setoran"
              className="w-full max-h-[70vh] object-contain rounded-lg border"
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Modal: Reject Bank Deposit */}
      <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-extrabold text-rose-800">
              Tolak / Minta Revisi Setoran {rejectTarget?.deposit_code}
            </DialogTitle>
            <DialogDescription>
              Semua shift di dalam batch ini akan otomatis dilepas dan kembali muncul di antrean{' '}
              <b>Belum Disetor</b> agar Manager bisa mengajukan ulang dengan benar.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmRejectDeposit} className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Alasan Penolakan (WAJIB) *</Label>
              <Textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Contoh: Mutasi BCA belum masuk nominal Rp 350.000, mohon cek ulang bukti transfer."
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRejectTarget(null)}>
                Batal
              </Button>
              <Button
                type="submit"
                disabled={Boolean(reviewingId)}
                className="bg-rose-600 hover:bg-rose-700 font-bold"
              >
                Konfirmasi Tolak Setoran
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal: Idempotent MDR -> P&L Sync Preview (Refinement #2) */}
      <Dialog open={syncModalOpen} onOpenChange={setSyncModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-extrabold flex items-center gap-2">
              <RefreshCw className="h-5 w-5 text-emerald-600" />
              Pratinjau Sinkronisasi MDR ke Laba Rugi (Idempoten)
            </DialogTitle>
            <DialogDescription>
              Sistem menghitung ulang total seluruh potongan MDR terverifikasi pada bulan terpilih — tidak akan menggandakan angka meski diklik lebih dari sekali.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Bulan Laba Rugi</Label>
                <Input
                  type="month"
                  value={syncMonth}
                  onChange={(e) => setSyncMonth(e.target.value)}
                  className="h-9 font-bold"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Cakupan Cabang</Label>
                <Select value={syncStoreId} onValueChange={setSyncStoreId}>
                  <SelectTrigger className="h-9 text-xs font-bold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">Semua Cabang (Konsolidasi)</SelectItem>
                    {userStores.map((s) => (
                      <SelectItem key={s.store_id} value={s.store_id}>
                        {s.store_name.replace(/^Laundry Pro 88\s*[-–]\s*/i, '')}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">Nilai Saat Ini di Laba Rugi (Biaya Admin Bank):</span>
                <span className="font-bold text-slate-900">
                  {currentBankInterestOverride
                    ? formatRp(currentBankInterestOverride.override_amount)
                    : 'Rp 0 (Belum ada override)'}
                </span>
              </div>
              {currentBankInterestOverride?.note && (
                <p className="text-[11px] text-slate-500 italic">
                  Catatan lama: {currentBankInterestOverride.note}
                </p>
              )}
              <div className="flex justify-between pt-2 border-t border-slate-200">
                <span className="text-slate-700 font-semibold">
                  Total MDR Terverifikasi Bulan {syncMonth}:
                </span>
                <span className="font-black text-amber-800">{formatRp(recomputedMonthlyMdr)}</span>
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-bold">
                Komponen Biaya Bank Manual Lainnya (Opsional, misal admin bulanan rekening)
              </Label>
              <Input
                type="number"
                min={0}
                value={manualOtherBankFeeInput}
                onChange={(e) => setManualOtherBankFeeInput(e.target.value)}
                className="h-10 font-bold"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-bold">Catatan Tambahan (Opsional)</Label>
              <Input
                value={syncNoteInput}
                onChange={(e) => setSyncNoteInput(e.target.value)}
                placeholder="Biarkan kosong untuk catatan otomatis dari sistem"
                className="h-9 text-xs"
              />
            </div>

            <div className="rounded-xl bg-emerald-900 text-white p-3.5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-emerald-200">
                  Nilai Baru di Laba Rugi (bank_interest)
                </p>
                <p className="text-[11px] text-emerald-300">
                  MDR {formatRp(recomputedMonthlyMdr)} + Manual {formatRp(manualOtherBankFeeNum)}
                </p>
              </div>
              <p className="text-xl font-black">{formatRp(finalSyncedBankInterest)}</p>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setSyncModalOpen(false)}>
              Batal
            </Button>
            <Button
              type="button"
              onClick={handleConfirmSyncMdrToPnl}
              disabled={syncingPnl}
              className="bg-emerald-600 hover:bg-emerald-700 font-extrabold"
            >
              {syncingPnl ? 'Menyinkronkan...' : 'Konfirmasi & Simpan ke Laba Rugi'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
