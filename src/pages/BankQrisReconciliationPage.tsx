import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  BellRing,
  Building2,
  Calculator,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  Landmark,
  RefreshCw,
  Send,
  ShieldCheck,
  Upload,
  Wallet,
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
import { formatRp, getBranchCodeByStore, isOwnerRole } from '@/types/laundryPro88';
import {
  CUSTOM_DEPOSIT_STATUS_META,
  ENVELOPE_USAGE_LABELS,
  type CustomBankDeposit,
  type CustomDepositStatus,
  type DepositEnvelopeBalanceSummary,
  type DepositKind,
  type EnvelopeUsageType,
} from '@/types/monthlyReconciliation';
import {
  MONTH_LABELS_ID,
  computeDepositEnvelopeDelta,
  formatUploadTimeWib,
  getWibTodayStr,
  isBackdatedDeposit,
  validateDepositEnvelopeAmounts,
} from '@/utils/monthlyReconciliationHelpers';
import { uploadDepositProofImage } from '@/utils/reconciliationHelpers';
import { extractWarehouseErrorMessage, formatDateIndoShort } from '@/utils/warehouseHelpers';
import { MonthlyReconciliationTab } from '@/components/reconciliation/MonthlyReconciliationTab';

type PageTab = 'submit_deposit' | 'deposit_history' | 'monthly_closing';

const DEFAULT_ENVELOPE_SUMMARY: DepositEnvelopeBalanceSummary = {
  verified_balance: 0,
  pending_delta: 0,
  projected_balance: 0,
  pending_usage_count: 0,
  pending_usage_amount: 0,
  pending_kasbon_count: 0,
  pending_kasbon_amount: 0,
  by_staff: [],
};

export const BankQrisReconciliationPage: React.FC = () => {
  usePageTitle('Setoran Bank & Tutup Buku Bulanan — Laundry Pro 88');
  const { appRole } = useAuth();
  const { userStores } = useStore();
  const queryClient = useQueryClient();

  const isOwner = isOwnerRole(appRole);
  const todayWib = useMemo(() => getWibTodayStr(), []);
  const now = useMemo(() => new Date(), []);

  const [activeTab, setActiveTab] = useState<PageTab>('submit_deposit');

  // Active branches accessible to current user (Manager sees assigned active branches, Owner sees all active branches)
  const activeBranches = useMemo(
    () => userStores.filter((s) => s.is_active !== false),
    [userStores]
  );

  // --- Tab 1: Input Setoran Custom + Buku Besar Amplop ---
  const [depositKind, setDepositKind] = useState<DepositKind>('BRANCH_DEPOSIT');
  const [depositDate, setDepositDate] = useState<string>(todayWib);
  const [branchAmounts, setBranchAmounts] = useState<Record<string, string>>({});
  const [actualBankInput, setActualBankInput] = useState<string>('');
  const [actualBankTouched, setActualBankTouched] = useState<boolean>(false);
  const [hasEnvelopeUsage, setHasEnvelopeUsage] = useState<boolean>(false);
  const [envelopeUsedInput, setEnvelopeUsedInput] = useState<string>('');
  const [envelopeUsageType, setEnvelopeUsageType] = useState<EnvelopeUsageType>('KASBON');
  const [envelopeUsageNote, setEnvelopeUsageNote] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const branchSubtotal = useMemo(() => {
    if (depositKind === 'ENVELOPE_SETTLEMENT') return 0;
    let sum = 0;
    for (const b of activeBranches) {
      const val = Number(branchAmounts[b.store_id] || 0);
      if (Number.isFinite(val) && val > 0) sum += val;
    }
    return Math.round(sum);
  }, [activeBranches, branchAmounts, depositKind]);

  // Keep actual bank input automatically synced with branch subtotal until user manually overrides it
  useEffect(() => {
    if (depositKind === 'BRANCH_DEPOSIT' && !actualBankTouched) {
      setActualBankInput(branchSubtotal > 0 ? String(branchSubtotal) : '');
    }
  }, [branchSubtotal, depositKind, actualBankTouched]);

  const filledItems = useMemo(() => {
    if (depositKind === 'ENVELOPE_SETTLEMENT') return [];
    return activeBranches
      .map((b) => ({
        branch_id: b.store_id,
        branch_name: b.store_name,
        amount: Math.round(Number(branchAmounts[b.store_id] || 0)),
      }))
      .filter((x) => Number.isFinite(x.amount) && x.amount > 0);
  }, [activeBranches, branchAmounts, depositKind]);

  // Live Envelope Pool Balance (Global + Per Staff)
  const {
    data: envelopeSummary = DEFAULT_ENVELOPE_SUMMARY,
    refetch: refetchEnvelopeSummary,
  } = useQuery({
    queryKey: ['deposit-envelope-balance'],
    queryFn: async (): Promise<DepositEnvelopeBalanceSummary> => {
      const { data, error } = await (supabase as any).rpc('get_deposit_envelope_balance');
      if (error) return DEFAULT_ENVELOPE_SUMMARY;
      return {
        verified_balance: Number(data?.verified_balance || 0),
        pending_delta: Number(data?.pending_delta || 0),
        projected_balance: Number(data?.projected_balance || 0),
        pending_usage_count: Number(data?.pending_usage_count || 0),
        pending_usage_amount: Number(data?.pending_usage_amount || 0),
        pending_kasbon_count: Number(data?.pending_kasbon_count || 0),
        pending_kasbon_amount: Number(data?.pending_kasbon_amount || 0),
        by_staff: Array.isArray(data?.by_staff)
          ? data.by_staff.map((r: any) => ({
              staff_name: String(r.staff_name || '-'),
              verified_balance: Number(r.verified_balance || 0),
              pending_delta: Number(r.pending_delta || 0),
            }))
          : [],
      };
    },
  });

  const actualBankNum = Math.max(0, Math.round(Number(actualBankInput || 0)));
  const envelopeUsedNum = hasEnvelopeUsage
    ? Math.max(0, Math.round(Number(envelopeUsedInput || 0)))
    : 0;

  const formValidation = useMemo(
    () =>
      validateDepositEnvelopeAmounts({
        depositKind,
        branchSubtotal,
        actualBankAmount: actualBankNum,
        envelopeUsedAmount: envelopeUsedNum,
        availableEnvelopeBalance: envelopeSummary.projected_balance,
        envelopeUsageType: hasEnvelopeUsage && envelopeUsedNum > 0 ? envelopeUsageType : null,
        envelopeUsageNote: hasEnvelopeUsage ? envelopeUsageNote : '',
      }),
    [
      depositKind,
      branchSubtotal,
      actualBankNum,
      envelopeUsedNum,
      envelopeSummary.projected_balance,
      hasEnvelopeUsage,
      envelopeUsageType,
      envelopeUsageNote,
    ]
  );

  // --- Tab 2: History & Verification ---
  const [historyMonth, setHistoryMonth] = useState<number>(now.getMonth() + 1);
  const [historyYear, setHistoryYear] = useState<number>(now.getFullYear());
  const [statusFilter, setStatusFilter] = useState<'ALL' | CustomDepositStatus>('ALL');

  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<CustomBankDeposit | null>(null);
  const [rejectReason, setRejectReason] = useState<string>('');

  // Owner Edit modal
  const [editTarget, setEditTarget] = useState<CustomBankDeposit | null>(null);
  const [editDate, setEditDate] = useState<string>('');
  const [editAmounts, setEditAmounts] = useState<Record<string, string>>({});
  const [editActualBank, setEditActualBank] = useState<string>('');
  const [editHasUsage, setEditHasUsage] = useState<boolean>(false);
  const [editUsedAmount, setEditUsedAmount] = useState<string>('');
  const [editUsageType, setEditUsageType] = useState<EnvelopeUsageType>('KASBON');
  const [editUsageNote, setEditUsageNote] = useState<string>('');
  const [editNotes, setEditNotes] = useState<string>('');
  const [savingEdit, setSavingEdit] = useState(false);

  const historyRange = useMemo(() => {
    const mm = String(historyMonth).padStart(2, '0');
    const lastDay = new Date(historyYear, historyMonth, 0).getDate();
    return {
      startDate: `${historyYear}-${mm}-01`,
      endDate: `${historyYear}-${mm}-${String(lastDay).padStart(2, '0')}`,
    };
  }, [historyMonth, historyYear]);

  const {
    data: deposits = [],
    isLoading: loadingDeposits,
    refetch: refetchDeposits,
    isRefetching,
  } = useQuery({
    queryKey: ['custom-bank-deposits', historyYear, historyMonth],
    queryFn: async (): Promise<CustomBankDeposit[]> => {
      const [depRes, storesRes] = await Promise.all([
        (supabase as any)
          .from('custom_bank_deposits')
          .select('*, custom_bank_deposit_items(*)')
          .gte('deposit_date', historyRange.startDate)
          .lte('deposit_date', historyRange.endDate)
          .order('deposit_date', { ascending: false })
          .order('created_at', { ascending: false }),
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
        deposit_kind: (d.deposit_kind || 'BRANCH_DEPOSIT') as DepositKind,
        items: (d.custom_bank_deposit_items || []).map((it: any) => ({
          ...it,
          amount: Number(it.amount || 0),
          branch_name: storeMap.get(it.branch_id)?.name || '-',
          branch_code: storeMap.get(it.branch_id)?.branch_code || '',
        })),
      }));
    },
  });

  const filteredDeposits = useMemo(() => {
    if (statusFilter === 'ALL') return deposits;
    return deposits.filter((d) => d.status === statusFilter);
  }, [deposits, statusFilter]);

  const pendingCount = useMemo(
    () => deposits.filter((d) => d.status === 'PENDING').length,
    [deposits]
  );

  const editBranchSubtotal = useMemo(() => {
    if (!editTarget || editTarget.deposit_kind === 'ENVELOPE_SETTLEMENT') return 0;
    let sum = 0;
    for (const b of activeBranches) {
      const val = Number(editAmounts[b.store_id] || 0);
      if (Number.isFinite(val) && val > 0) sum += val;
    }
    return Math.round(sum);
  }, [editTarget, activeBranches, editAmounts]);

  const editEnvelopeDelta = useMemo(
    () =>
      computeDepositEnvelopeDelta({
        branchSubtotal: editBranchSubtotal,
        actualBankAmount: Math.max(0, Math.round(Number(editActualBank || 0))),
        envelopeUsedAmount: editHasUsage ? Math.max(0, Math.round(Number(editUsedAmount || 0))) : 0,
      }),
    [editBranchSubtotal, editActualBank, editHasUsage, editUsedAmount]
  );

  const refreshAll = async () => {
    await Promise.all([
      refetchDeposits(),
      refetchEnvelopeSummary(),
      queryClient.invalidateQueries({ queryKey: ['monthly-reconciliation'] }),
      queryClient.invalidateQueries({ queryKey: ['deposit-envelope-balance'] }),
    ]);
  };

  // Handlers
  const handleReceiptFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingReceipt(true);
    try {
      const uploaded = await uploadDepositProofImage(file);
      setReceiptUrl(uploaded.url);
      toast.success(`Foto struk ATM terunggah (${uploaded.sizeKB} KB).`);
    } catch (err: unknown) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal mengunggah foto struk ATM.'));
    } finally {
      setUploadingReceipt(false);
      e.target.value = '';
    }
  };

  const handleSubmitDeposit = async () => {
    if (!depositDate) {
      toast.error('Tanggal setoran wajib diisi.');
      return;
    }
    if (!formValidation.valid) {
      toast.error(formValidation.error || 'Periksa kembali nominal setoran.');
      return;
    }
    if (formValidation.envelopeDelta !== 0 && !notes.trim() && !hasEnvelopeUsage) {
      toast.error(
        'Karena nominal masuk BCA berbeda dengan subtotal cabang, mohon tulis catatan singkat (mis. uang ditolak ATM / ikut setor sisa kemarin).'
      );
      return;
    }

    setSubmitting(true);
    try {
      const { error } = await (supabase as any).rpc('custom_deposit_submit_v2', {
        p_deposit_date: depositDate,
        p_items: filledItems.map((x) => ({
          branch_id: x.branch_id,
          amount: x.amount,
        })),
        p_actual_bank_amount: actualBankNum,
        p_envelope_used_amount: envelopeUsedNum,
        p_envelope_usage_type: envelopeUsedNum > 0 ? envelopeUsageType : null,
        p_envelope_usage_note: envelopeUsedNum > 0 ? envelopeUsageNote.trim() : null,
        p_deposit_kind: depositKind,
        p_receipt_image_url: receiptUrl,
        p_notes: notes.trim() || null,
      });
      if (error) throw error;

      const [yStr, mStr] = depositDate.split('-');
      if (Number(yStr) && Number(mStr)) {
        setHistoryYear(Number(yStr));
        setHistoryMonth(Number(mStr));
      }

      setBranchAmounts({});
      setActualBankInput('');
      setActualBankTouched(false);
      setHasEnvelopeUsage(false);
      setEnvelopeUsedInput('');
      setEnvelopeUsageNote('');
      setNotes('');
      setReceiptUrl(null);
      setDepositDate(todayWib);
      setDepositKind('BRANCH_DEPOSIT');

      await refreshAll();

      toast.success(
        depositKind === 'ENVELOPE_SETTLEMENT'
          ? `Laporan sisa amplop berhasil dikirim (Masuk BCA ${formatRp(actualBankNum)}${envelopeUsedNum > 0 ? `, Dipakai ${formatRp(envelopeUsedNum)}` : ''}). Menunggu verifikasi Owner.`
          : `Setoran masuk BCA ${formatRp(actualBankNum)} berhasil dikirim (${filledItems.length} cabang). Menunggu verifikasi Owner.`
      );
      setActiveTab('deposit_history');
    } catch (err: unknown) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal mengirim setoran bank.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyDeposit = async (dep: CustomBankDeposit) => {
    setReviewingId(dep.id);
    try {
      const { error } = await (supabase as any).rpc('custom_deposit_review', {
        p_deposit_id: dep.id,
        p_decision: 'VERIFIED',
        p_rejection_reason: null,
      });
      if (error) throw error;
      await refreshAll();
      toast.success(
        `Setoran masuk BCA ${formatRp(dep.actual_bank_amount)} berhasil DIVERIFIKASI.`
      );
    } catch (err: unknown) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal memverifikasi setoran.'));
    } finally {
      setReviewingId(null);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget) return;
    if (rejectReason.trim().length < 3) {
      toast.error('Alasan penolakan wajib diisi minimal 3 karakter.');
      return;
    }
    setReviewingId(rejectTarget.id);
    try {
      const { error } = await (supabase as any).rpc('custom_deposit_review', {
        p_deposit_id: rejectTarget.id,
        p_decision: 'REJECTED',
        p_rejection_reason: rejectReason.trim(),
      });
      if (error) throw error;
      setRejectTarget(null);
      setRejectReason('');
      await refreshAll();
      toast.success('Setoran ditolak dengan alasan tercatat.');
    } catch (err: unknown) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal menolak setoran.'));
    } finally {
      setReviewingId(null);
    }
  };

  const handleOpenOwnerEdit = (dep: CustomBankDeposit) => {
    setEditTarget(dep);
    setEditDate(dep.deposit_date);
    const map: Record<string, string> = {};
    for (const it of dep.items || []) {
      map[it.branch_id] = String(Math.round(it.amount));
    }
    setEditAmounts(map);
    setEditActualBank(String(Math.round(dep.actual_bank_amount ?? dep.total_amount ?? 0)));
    const hasUsed = Number(dep.envelope_used_amount || 0) > 0;
    setEditHasUsage(hasUsed);
    setEditUsedAmount(hasUsed ? String(Math.round(dep.envelope_used_amount)) : '');
    setEditUsageType(dep.envelope_usage_type || 'KASBON');
    setEditUsageNote(dep.envelope_usage_note || '');
    setEditNotes(dep.notes || '');
  };

  const handleSaveOwnerEdit = async () => {
    if (!editTarget) return;
    const isSettlement = editTarget.deposit_kind === 'ENVELOPE_SETTLEMENT';
    const items = isSettlement
      ? []
      : activeBranches
          .map((b) => ({
            branch_id: b.store_id,
            amount: Math.round(Number(editAmounts[b.store_id] || 0)),
          }))
          .filter((x) => Number.isFinite(x.amount) && x.amount > 0);

    if (!isSettlement && items.length === 0) {
      toast.error('Minimal 1 cabang harus memiliki nominal > Rp 0.');
      return;
    }

    const editActualNum = Math.max(0, Math.round(Number(editActualBank || 0)));
    const editUsedNum = editHasUsage ? Math.max(0, Math.round(Number(editUsedAmount || 0))) : 0;
    if (editUsedNum > 0 && editUsageNote.trim().length < 3) {
      toast.error('Keterangan pemakaian sisa amplop wajib diisi minimal 3 karakter.');
      return;
    }

    setSavingEdit(true);
    try {
      const { error } = await (supabase as any).rpc('custom_deposit_owner_edit_v2', {
        p_deposit_id: editTarget.id,
        p_deposit_date: editDate,
        p_items: items,
        p_actual_bank_amount: editActualNum,
        p_envelope_used_amount: editUsedNum,
        p_envelope_usage_type: editUsedNum > 0 ? editUsageType : null,
        p_envelope_usage_note: editUsedNum > 0 ? editUsageNote.trim() : null,
        p_notes: editNotes.trim() || null,
        p_receipt_image_url: null,
      });
      if (error) throw error;
      setEditTarget(null);
      await refreshAll();
      toast.success('Tanggal, nominal cabang, & nominal aktual masuk BCA berhasil diperbarui.');
    } catch (err: unknown) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal mengedit setoran.'));
    } finally {
      setSavingEdit(false);
    }
  };

  const yearChoices = useMemo(() => {
    const y = now.getFullYear();
    return [y - 1, y, y + 1];
  }, [now]);

  return (
    <div className="space-y-5 pb-8">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 flex items-center gap-2.5">
            <Landmark className="h-7 w-7 text-blue-700" />
            <span>Setoran Bank &amp; Rekonsiliasi QRIS</span>
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {isOwner
              ? 'Input setoran bank custom, pantau saldo sisa amplop otomatis, verifikasi mutasi BCA, dan Tutup Buku Bulanan.'
              : 'Input cepat setoran tunai ATM per cabang — sisa uang ditolak ATM/receh tercatat otomatis di Saldo Amplop.'}
          </p>
        </div>
      </div>

      {/* Live Envelope Pool Balance Banner (Always Visible to Manager & Owner) */}
      <Card
        className={`rounded-2xl border-2 shadow-sm ${
          envelopeSummary.projected_balance > 500000
            ? 'border-amber-400 bg-amber-50/70'
            : 'border-blue-200 bg-blue-50/50'
        }`}
      >
        <CardContent className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wide text-slate-700 flex items-center gap-1.5">
                <Wallet className="h-4 w-4 text-blue-700" />
                Saldo Sisa Amplop Belum Tersetor (Akumulasi Otomatis)
              </span>
              {envelopeSummary.projected_balance > 500000 && (
                <Badge className="bg-amber-600 text-white text-[11px] font-extrabold gap-1">
                  <AlertTriangle className="h-3 w-3" />
                  Saldo Mengendap &gt; Rp 500rb
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap items-baseline gap-3">
              <span className="text-2xl sm:text-3xl font-black text-slate-900">
                {formatRp(envelopeSummary.verified_balance)}
              </span>
              <span className="text-xs text-slate-600 font-semibold">
                Terverifikasi Owner
                {envelopeSummary.pending_delta !== 0 && (
                  <>
                    {' '}
                    • Pending:{' '}
                    <b className="text-amber-800">
                      {envelopeSummary.pending_delta > 0 ? '+' : '-'}
                      {formatRp(Math.abs(envelopeSummary.pending_delta))}
                    </b>{' '}
                    (Proyeksi: <b>{formatRp(envelopeSummary.projected_balance)}</b>)
                  </>
                )}
              </span>
            </div>
            {isOwner && envelopeSummary.by_staff.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] font-bold text-slate-500">Audit per petugas:</span>
                {envelopeSummary.by_staff.map((st) => (
                  <Badge
                    key={st.staff_name}
                    variant="outline"
                    className="bg-white border-slate-300 text-slate-800 text-[11px] font-bold"
                  >
                    {st.staff_name}: {formatRp(st.verified_balance + st.pending_delta)}
                    {st.pending_delta !== 0 ? ' (incl. pending)' : ''}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          {envelopeSummary.projected_balance > 0 && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setActiveTab('submit_deposit');
                setDepositKind('ENVELOPE_SETTLEMENT');
                setActualBankTouched(true);
                setActualBankInput('');
              }}
              className="h-10 bg-white border-blue-300 text-blue-800 hover:bg-blue-100 font-extrabold text-xs rounded-xl shrink-0"
            >
              <Banknote className="h-4 w-4 mr-1.5" />
              Setor / Catat Pakai Sisa Amplop
            </Button>
          )}
        </CardContent>
      </Card>

      {/* Owner Prominent Alert Banner for Pending Kasbon / Envelope Usage */}
      {isOwner && envelopeSummary.pending_usage_count > 0 && (
        <div className="rounded-2xl border-2 border-rose-400 bg-rose-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-rose-950">
            <BellRing className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-black text-rose-900">
                Pemberitahuan Penting Owner: Ada {envelopeSummary.pending_usage_count} Setoran Memakai Sisa Uang Amplop (Total {formatRp(envelopeSummary.pending_usage_amount)})
              </p>
              <p className="text-xs text-rose-800 mt-0.5">
                {envelopeSummary.pending_kasbon_count > 0 ? (
                  <>
                    Termasuk <b>{envelopeSummary.pending_kasbon_count} transaksi Kasbon Karyawan</b>{' '}
                    senilai <b>{formatRp(envelopeSummary.pending_kasbon_amount)}</b>. Pastikan sudah
                    tercatat rapi di menu <b>Kasbon Karyawan</b> sebelum klik Verifikasi.
                  </>
                ) : (
                  'Silakan periksa keterangan pemakaian sisa amplop pada tab Riwayat & Verifikasi sebelum klik Verifikasi.'
                )}
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setActiveTab('deposit_history');
              setStatusFilter('PENDING');
            }}
            className="h-10 bg-rose-600 hover:bg-rose-700 text-white font-extrabold rounded-xl shrink-0"
          >
            Periksa Sekarang
          </Button>
        </div>
      )}

      {/* Top Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl bg-slate-200/70 p-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('submit_deposit')}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center gap-2 transition-all ${
            activeTab === 'submit_deposit'
              ? 'bg-white text-blue-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Send className="h-4 w-4" />
          <span>Input Setoran Custom</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('deposit_history')}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center gap-2 transition-all ${
            activeTab === 'deposit_history'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <ShieldCheck className="h-4 w-4" />
          <span>{isOwner ? 'Riwayat & Verifikasi Setoran' : 'Riwayat Setoran'}</span>
          {pendingCount > 0 && (
            <Badge className="bg-amber-500 text-white text-[11px] font-black px-1.5">
              {pendingCount}
            </Badge>
          )}
        </button>

        {isOwner && (
          <button
            type="button"
            onClick={() => setActiveTab('monthly_closing')}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-extrabold flex items-center gap-2 transition-all ${
              activeTab === 'monthly_closing'
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Calculator className="h-4 w-4" />
            <span>Tutup Buku &amp; Selisih Bulanan (Tunai &amp; QRIS)</span>
          </button>
        )}
      </div>

      {/* =================================================================== */}
      {/* TAB 1: INPUT SETORAN CUSTOM + BUKU BESAR AMPLOP OTOMATIS            */}
      {/* =================================================================== */}
      {activeTab === 'submit_deposit' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-7 border-slate-200 rounded-2xl shadow-sm bg-white">
            <CardHeader className="pb-3 border-b bg-slate-50/70">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base font-black text-slate-900">
                    Form Setoran Tunai Bank &amp; Pencatatan Sisa Amplop
                  </CardTitle>
                  <CardDescription>
                    Isi rincian amplop cabang + nominal aktual masuk BCA sesuai struk ATM. Sisa uang receh/ditolak ATM terhitung otomatis!
                  </CardDescription>
                </div>
              </div>

              {/* Mode Switcher */}
              <div className="flex flex-wrap gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setDepositKind('BRANCH_DEPOSIT');
                    setActualBankTouched(false);
                  }}
                  className={`h-9 px-3.5 rounded-xl text-xs font-extrabold border-2 transition-all ${
                    depositKind === 'BRANCH_DEPOSIT'
                      ? 'bg-blue-600 text-white border-blue-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Setoran Cabang (Reguler)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDepositKind('ENVELOPE_SETTLEMENT');
                    setActualBankTouched(true);
                    setActualBankInput('');
                  }}
                  className={`h-9 px-3.5 rounded-xl text-xs font-extrabold border-2 transition-all ${
                    depositKind === 'ENVELOPE_SETTLEMENT'
                      ? 'bg-amber-600 text-white border-amber-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50'
                  }`}
                >
                  Setor / Pakai Sisa Amplop Saja (Saldo: {formatRp(envelopeSummary.projected_balance)})
                </button>
              </div>
            </CardHeader>

            <CardContent className="p-5 space-y-5">
              {/* 1. Tanggal Setoran (deposit_date) */}
              <div className="space-y-1.5">
                <Label className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                  <Calendar className="h-4 w-4 text-blue-600" />
                  Tanggal Setoran (Pembukuan) *
                </Label>
                <Input
                  type="date"
                  value={depositDate}
                  onChange={(e) => setDepositDate(e.target.value)}
                  className="h-12 max-w-[240px] rounded-xl font-bold text-base"
                />
                <p className="text-xs text-blue-800 bg-blue-50 border border-blue-200 rounded-xl px-3 py-2">
                  Jika setor pagi tgl 1 untuk omzet bulan lalu, pilih tanggal akhir bulan lalu (misal 30/31).
                </p>
                {depositDate && depositDate !== todayWib && (
                  <div className="text-xs text-amber-900 bg-amber-50 border border-amber-300 rounded-xl px-3 py-2 flex items-center gap-2">
                    <Clock className="h-4 w-4 shrink-0 text-amber-600" />
                    <span>
                      <strong>Tanggal Mundur terdeteksi:</strong> masuk pembukuan tanggal{' '}
                      <strong>{formatDateIndoShort(depositDate)}</strong>, namun waktu unggah asli hari ini tetap tercatat agar Owner/Buna mudah cek mutasi m-Banking.
                    </span>
                  </div>
                )}
              </div>

              {/* 2. Nominal Diambil dari Cabang (only in BRANCH_DEPOSIT mode) */}
              {depositKind === 'BRANCH_DEPOSIT' && (
                <div className="space-y-2.5">
                  <Label className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                    <Building2 className="h-4 w-4 text-blue-600" />
                    1. Rincian Uang Amplop Diambil dari Cabang
                  </Label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {activeBranches.map((branch) => {
                      const code = getBranchCodeByStore(branch.store_id, branch.store_name);
                      const shortName = branch.store_name.replace('Laundry Pro 88 - ', '');
                      return (
                        <div
                          key={branch.store_id}
                          className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-extrabold text-slate-900">{shortName}</span>
                            <Badge className="bg-slate-800 text-white font-mono text-[11px]">
                              {code}
                            </Badge>
                          </div>
                          <Input
                            type="number"
                            min={0}
                            step={500}
                            value={branchAmounts[branch.store_id] || ''}
                            onChange={(e) =>
                              setBranchAmounts((prev) => ({
                                ...prev,
                                [branch.store_id]: e.target.value,
                              }))
                            }
                            placeholder="0 (kosongkan jika tidak setor)"
                            className="h-11 rounded-xl bg-white font-black text-base"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. Nominal Aktual Masuk Rekening BCA (Sesuai Struk ATM) */}
              <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50/50 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label className="text-sm font-extrabold text-emerald-950 flex items-center gap-1.5">
                    <Landmark className="h-4 w-4 text-emerald-700" />
                    {depositKind === 'BRANCH_DEPOSIT'
                      ? '2. Nominal Aktual Masuk Rekening BCA (Sesuai Struk ATM) *'
                      : 'Nominal Sisa Amplop yang Disetor ke Rekening BCA (Rp)'}
                  </Label>
                  {depositKind === 'BRANCH_DEPOSIT' && actualBankTouched && branchSubtotal > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setActualBankTouched(false);
                        setActualBankInput(String(branchSubtotal));
                      }}
                      className="h-8 bg-white text-xs font-bold border-emerald-300 text-emerald-800"
                    >
                      Samakan ({formatRp(branchSubtotal)})
                    </Button>
                  )}
                </div>
                <Input
                  type="number"
                  min={0}
                  step={1000}
                  value={actualBankInput}
                  onChange={(e) => {
                    setActualBankTouched(true);
                    setActualBankInput(e.target.value);
                  }}
                  placeholder={
                    depositKind === 'BRANCH_DEPOSIT'
                      ? 'Otomatis sama dgn total cabang — ubah sesuai angka struk BCA'
                      : '0 jika seluruhnya dipakai untuk kasbon/tunai ke Owner'
                  }
                  className="h-12 rounded-xl bg-white font-black text-lg text-emerald-950"
                />
                <p className="text-xs text-emerald-900">
                  Isi <b>sama persis</b> dengan nominal pada struk transfer BCA (mis.{' '}
                  <b>Rp 4.550.000</b>). Jika ada uang receh/lecek ditolak ATM, selisihnya otomatis
                  dicatat sebagai <b>Saldo Sisa Amplop</b>.
                </p>
              </div>

              {/* 4. Opsional: Pemakaian Sisa Amplop (Kasbon / Operasional / Tunai ke Owner) */}
              <div
                className={`rounded-2xl border-2 p-4 space-y-3 ${
                  hasEnvelopeUsage
                    ? 'border-rose-300 bg-rose-50/50'
                    : 'border-slate-200 bg-slate-50/60'
                }`}
              >
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <Checkbox
                    checked={hasEnvelopeUsage}
                    onCheckedChange={(checked) => {
                      const next = Boolean(checked);
                      setHasEnvelopeUsage(next);
                      if (!next) {
                        setEnvelopeUsedInput('');
                        setEnvelopeUsageNote('');
                      }
                    }}
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <span className="text-sm font-extrabold text-slate-900 block">
                      Ada Pemakaian dari Sisa Uang Amplop? (Opsional — Kasbon / Operasional / Tunai ke Owner)
                    </span>
                    <span className="text-xs text-slate-600 block">
                      Biarkan tidak dicentang jika sisa amplop masih utuh di amplop. Jika dicentang,{' '}
                      <b>Owner otomatis mendapat notifikasi peringatan</b> saat verifikasi.
                    </span>
                  </div>
                </label>

                {hasEnvelopeUsage && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-rose-200">
                    <div className="space-y-1">
                      <Label className="text-xs font-extrabold text-rose-950">
                        Nominal Dipakai dari Amplop (Rp) *
                      </Label>
                      <Input
                        type="number"
                        min={0}
                        step={1000}
                        value={envelopeUsedInput}
                        onChange={(e) => setEnvelopeUsedInput(e.target.value)}
                        placeholder="Contoh: 100000"
                        className="h-11 rounded-xl bg-white font-black text-base"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs font-extrabold text-rose-950">
                        Keperluan Pemakaian *
                      </Label>
                      <Select
                        value={envelopeUsageType}
                        onValueChange={(v) => setEnvelopeUsageType(v as EnvelopeUsageType)}
                      >
                        <SelectTrigger className="h-11 rounded-xl bg-white font-bold">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(Object.keys(ENVELOPE_USAGE_LABELS) as EnvelopeUsageType[]).map((k) => (
                            <SelectItem key={k} value={k}>
                              {ENVELOPE_USAGE_LABELS[k]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="sm:col-span-2 space-y-1">
                      <Label className="text-xs font-extrabold text-rose-950">
                        Keterangan Pemakaian (Wajib — mis. Nama Karyawan Kasbon) *
                      </Label>
                      <Input
                        value={envelopeUsageNote}
                        onChange={(e) => setEnvelopeUsageNote(e.target.value)}
                        placeholder="Contoh: Dipakai kasbon Mba Riska Rp 100.000 / diserahkan tunai ke Owner"
                        className="h-11 rounded-xl bg-white"
                      />
                    </div>

                    {envelopeUsageType === 'KASBON' && envelopeUsedNum > 0 && (
                      <div className="sm:col-span-2 rounded-xl border border-rose-300 bg-rose-100/80 px-3 py-2 text-xs font-bold text-rose-900 flex items-center gap-2">
                        <BellRing className="h-4 w-4 shrink-0 text-rose-700" />
                        <span>
                          Notifikasi peringatan <b>Kasbon dari Amplop ({formatRp(envelopeUsedNum)})</b>{' '}
                          akan langsung muncul di layar verifikasi Owner!
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 5. Upload Foto Struk ATM */}
              <div className="space-y-2">
                <Label className="text-sm font-extrabold text-slate-900">
                  Foto Struk ATM / Bukti Transfer (Opsional — Rekomendasi)
                </Label>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border-2 border-dashed border-blue-300 bg-blue-50/50 hover:bg-blue-50 text-blue-800 font-bold text-sm cursor-pointer">
                    <Upload className="h-4 w-4" />
                    <span>{uploadingReceipt ? 'Mengompres & Mengunggah...' : 'Pilih / Foto Struk ATM'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingReceipt}
                      onChange={handleReceiptFileChange}
                      className="hidden"
                    />
                  </label>
                  {receiptUrl && (
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setPreviewPhotoUrl(receiptUrl)}
                        className="h-9 rounded-xl font-bold text-emerald-800 border-emerald-300 bg-emerald-50"
                      >
                        <Eye className="h-4 w-4 mr-1" />
                        Lihat Foto Terunggah
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setReceiptUrl(null)}
                        className="h-9 text-rose-600 font-bold"
                      >
                        Hapus
                      </Button>
                    </div>
                  )}
                </div>
              </div>

              {/* 6. Catatan */}
              <div className="space-y-1.5">
                <Label className="text-sm font-extrabold text-slate-900">
                  Catatan{' '}
                  {formValidation.envelopeDelta !== 0 && !hasEnvelopeUsage ? (
                    <span className="text-rose-600">* (Wajib karena ada selisih amplop)</span>
                  ) : (
                    '(Opsional)'
                  )}
                </Label>
                <Textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Contoh: Sisa uang amplop Rp 210.600 (uang lecek/receh ditolak ATM)"
                  className="rounded-xl"
                />
              </div>
            </CardContent>
          </Card>

          {/* Right Column: Live Summary & Envelope Ledger Preview */}
          <div className="lg:col-span-5 space-y-4">
            <Card className="border-2 border-emerald-300 bg-emerald-950 text-white rounded-2xl shadow-md">
              <CardContent className="p-5 space-y-4">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                    NOMINAL AKTUAL MASUK REKENING BCA
                  </div>
                  <div className="text-3xl sm:text-4xl font-black mt-1">
                    {formatRp(actualBankNum)}
                  </div>
                  <div className="text-xs text-emerald-200 mt-1">
                    Tanggal Pembukuan: <strong>{formatDateIndoShort(depositDate)}</strong> •{' '}
                    {depositKind === 'BRANCH_DEPOSIT'
                      ? `${filledItems.length} cabang diisi`
                      : 'Penyelesaian Sisa Amplop'}
                  </div>
                </div>

                <div className="rounded-xl bg-emerald-900/70 border border-emerald-700 p-3.5 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-emerald-200">Subtotal Uang Cabang</span>
                    <span className="font-extrabold">{formatRp(branchSubtotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-emerald-200">Masuk BCA (Struk ATM)</span>
                    <span className="font-extrabold text-emerald-300">
                      -{formatRp(actualBankNum)}
                    </span>
                  </div>
                  {envelopeUsedNum > 0 && (
                    <div className="flex justify-between text-rose-200">
                      <span>Dipakai ({ENVELOPE_USAGE_LABELS[envelopeUsageType]})</span>
                      <span className="font-extrabold">-{formatRp(envelopeUsedNum)}</span>
                    </div>
                  )}
                  <div className="border-t border-emerald-700 pt-2 flex justify-between text-sm">
                    <span className="font-bold text-amber-200">Perubahan Sisa Amplop</span>
                    <span className="font-black text-amber-300">
                      {formValidation.envelopeDelta > 0
                        ? `+${formatRp(formValidation.envelopeDelta)}`
                        : formValidation.envelopeDelta < 0
                          ? `-${formatRp(Math.abs(formValidation.envelopeDelta))}`
                          : 'Rp 0 (Pas)'}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs text-emerald-100">
                    <span>Saldo Sisa Amplop Terbaru (Proyeksi)</span>
                    <span className="font-black">{formatRp(formValidation.projectedBalance)}</span>
                  </div>
                </div>

                {filledItems.length > 0 && (
                  <div className="rounded-xl bg-emerald-900/40 border border-emerald-800 p-3 space-y-1 text-xs">
                    {filledItems.map((it) => (
                      <div key={it.branch_id} className="flex items-center justify-between">
                        <span className="text-emerald-100">
                          {it.branch_name.replace('Laundry Pro 88 - ', '')}
                        </span>
                        <span className="font-extrabold">{formatRp(it.amount)}</span>
                      </div>
                    ))}
                  </div>
                )}

                {!formValidation.valid && formValidation.error && (
                  <div className="rounded-xl bg-rose-600/90 text-white p-3 text-xs font-bold flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{formValidation.error}</span>
                  </div>
                )}

                {formValidation.valid && formValidation.warning && (
                  <div className="rounded-xl bg-amber-400 text-amber-950 p-3 text-xs font-bold flex items-start gap-2">
                    <BellRing className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{formValidation.warning}</span>
                  </div>
                )}

                <Button
                  type="button"
                  disabled={submitting || uploadingReceipt || !formValidation.valid}
                  onClick={handleSubmitDeposit}
                  className="w-full h-13 py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-emerald-950 font-black text-base shadow-sm"
                >
                  <Send className="h-5 w-5 mr-2" />
                  {submitting ? 'Menyimpan Setoran...' : 'Kirim Setoran Bank'}
                </Button>
              </CardContent>
            </Card>

            <Card className="border-slate-200 rounded-2xl bg-slate-50">
              <CardContent className="p-4 text-xs text-slate-600 space-y-1.5">
                <div className="font-extrabold text-slate-800 flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                  Cara Kerja Buku Besar Amplop Otomatis
                </div>
                <p>
                  • <b>Tidak perlu menebak uang ditolak ATM milik cabang mana.</b> Isi rincian amplop tiap cabang apa adanya, lalu isi <b>Nominal Aktual Masuk BCA</b> sesuai struk transfer.
                </p>
                <p>
                  • Sisa receh/lecek otomatis masuk <b>Saldo Sisa Amplop</b>. Saat besok sisa kemarin ikut disetor ke ATM, cukup masukkan nominal struk BCA yang lebih besar → saldo amplop otomatis berkurang!
                </p>
                <p>
                  • Jika sisa amplop dipakai (mis. <b>Kasbon Karyawan</b>), centang opsi pemakaian agar Owner langsung mendapat <b>notifikasi peringatan</b>.
                </p>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: RIWAYAT & VERIFIKASI SETORAN                                 */}
      {/* =================================================================== */}
      {activeTab === 'deposit_history' && (
        <div className="space-y-4">
          <Card className="border-slate-200 rounded-2xl bg-white shadow-sm">
            <CardContent className="p-4 flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <Label className="text-xs font-extrabold uppercase text-slate-500">Bulan Pembukuan</Label>
                  <Select
                    value={String(historyMonth)}
                    onValueChange={(v) => setHistoryMonth(Number(v))}
                  >
                    <SelectTrigger className="h-11 w-[155px] rounded-xl font-bold">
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
                    value={String(historyYear)}
                    onValueChange={(v) => setHistoryYear(Number(v))}
                  >
                    <SelectTrigger className="h-11 w-[105px] rounded-xl font-bold">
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

                <div className="space-y-1">
                  <Label className="text-xs font-extrabold uppercase text-slate-500">Status</Label>
                  <Select
                    value={statusFilter}
                    onValueChange={(v) => setStatusFilter(v as 'ALL' | CustomDepositStatus)}
                  >
                    <SelectTrigger className="h-11 w-[180px] rounded-xl font-bold">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">Semua Status</SelectItem>
                      <SelectItem value="PENDING">Menunggu Verifikasi</SelectItem>
                      <SelectItem value="VERIFIED">Terverifikasi</SelectItem>
                      <SelectItem value="REJECTED">Ditolak</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                onClick={() => void refreshAll()}
                disabled={isRefetching}
                className="h-11 rounded-xl font-bold"
              >
                <RefreshCw className={`h-4 w-4 mr-1.5 ${isRefetching ? 'animate-spin' : ''}`} />
                Segarkan
              </Button>
            </CardContent>
          </Card>

          <Card className="border-slate-200 rounded-2xl overflow-hidden shadow-sm bg-white">
            <CardContent className="p-0">
              {loadingDeposits ? (
                <div className="p-10 text-center text-slate-500 text-sm">Memuat riwayat setoran...</div>
              ) : filteredDeposits.length === 0 ? (
                <div className="p-10 text-center text-slate-500 text-sm">
                  Belum ada data setoran bank pada bulan ini.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50">
                        <TableHead className="font-extrabold">Tanggal Setoran &amp; Waktu Unggah</TableHead>
                        <TableHead className="font-extrabold">Rincian Cabang</TableHead>
                        <TableHead className="text-right font-extrabold">Masuk BCA &amp; Sisa Amplop</TableHead>
                        <TableHead className="font-extrabold">Struk, Pemakaian &amp; Catatan</TableHead>
                        <TableHead className="text-center font-extrabold">Status</TableHead>
                        {isOwner && <TableHead className="text-right font-extrabold">Aksi Owner</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredDeposits.map((dep) => {
                        const backdated = isBackdatedDeposit(dep.deposit_date, dep.created_at);
                        const meta = CUSTOM_DEPOSIT_STATUS_META[dep.status];
                        const envDelta = computeDepositEnvelopeDelta({
                          branchSubtotal: dep.total_amount,
                          actualBankAmount: dep.actual_bank_amount,
                          envelopeUsedAmount: dep.envelope_used_amount,
                        });
                        const hasUsed = dep.envelope_used_amount > 0;
                        const isKasbonUsed = hasUsed && dep.envelope_usage_type === 'KASBON';

                        return (
                          <TableRow
                            key={dep.id}
                            className={`align-top ${
                              isKasbonUsed && dep.status === 'PENDING' ? 'bg-rose-50/50' : ''
                            }`}
                          >
                            <TableCell>
                              <div className="font-extrabold text-slate-900">
                                {formatDateIndoShort(dep.deposit_date)}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                Diunggah: {formatUploadTimeWib(dep.created_at)}
                              </div>
                              {backdated && (
                                <Badge
                                  variant="outline"
                                  className="mt-1 text-[10px] border-amber-300 bg-amber-50 text-amber-800 font-bold"
                                >
                                  Tanggal Mundur
                                </Badge>
                              )}
                              <div className="text-[11px] text-slate-400 mt-0.5">
                                Oleh: {dep.created_by_name}
                              </div>
                            </TableCell>

                            <TableCell>
                              {dep.deposit_kind === 'ENVELOPE_SETTLEMENT' || dep.items.length === 0 ? (
                                <Badge
                                  variant="outline"
                                  className="bg-amber-50 border-amber-300 text-amber-900 font-bold text-xs"
                                >
                                  Penyelesaian Sisa Amplop
                                </Badge>
                              ) : (
                                <div className="space-y-1">
                                  <div className="flex flex-wrap gap-1.5">
                                    {dep.items.map((it) => (
                                      <Badge
                                        key={it.id || it.branch_id}
                                        variant="outline"
                                        className="bg-slate-50 border-slate-200 text-slate-800 font-bold text-xs"
                                      >
                                        {it.branch_code || it.branch_name}: {formatRp(it.amount)}
                                      </Badge>
                                    ))}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    Subtotal Cabang: <b>{formatRp(dep.total_amount)}</b>
                                  </div>
                                </div>
                              )}
                            </TableCell>

                            <TableCell className="text-right space-y-1">
                              <div className="font-black text-emerald-900 text-base">
                                {formatRp(dep.actual_bank_amount)}
                              </div>
                              <div className="text-[10px] text-slate-500 font-semibold">
                                Aktual Masuk BCA
                              </div>
                              {envDelta > 0 && (
                                <Badge
                                  variant="outline"
                                  className="bg-amber-50 border-amber-300 text-amber-900 text-[11px] font-extrabold"
                                >
                                  Sisa Amplop +{formatRp(envDelta)}
                                </Badge>
                              )}
                              {envDelta < 0 && !hasUsed && (
                                <Badge
                                  variant="outline"
                                  className="bg-blue-50 border-blue-300 text-blue-900 text-[11px] font-extrabold"
                                >
                                  Setor Sisa Lama {formatRp(Math.abs(envDelta))}
                                </Badge>
                              )}
                            </TableCell>

                            <TableCell className="max-w-[290px]">
                              <div className="space-y-1.5">
                                {dep.receipt_image_url ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setPreviewPhotoUrl(dep.receipt_image_url)}
                                    className="h-7 px-2.5 text-xs rounded-lg font-bold text-blue-700 border-blue-200 hover:bg-blue-50"
                                  >
                                    <Eye className="h-3.5 w-3.5 mr-1" />
                                    Foto Struk
                                  </Button>
                                ) : (
                                  <span className="text-[11px] text-slate-400">Tanpa foto struk</span>
                                )}

                                {hasUsed && (
                                  <div
                                    className={`rounded-lg border px-2.5 py-1.5 text-xs ${
                                      isKasbonUsed
                                        ? 'border-rose-300 bg-rose-100/80 text-rose-950'
                                        : 'border-amber-300 bg-amber-50 text-amber-950'
                                    }`}
                                  >
                                    <div className="font-extrabold flex items-center gap-1">
                                      <BellRing className="h-3.5 w-3.5 shrink-0" />
                                      Dipakai{' '}
                                      {dep.envelope_usage_type
                                        ? ENVELOPE_USAGE_LABELS[dep.envelope_usage_type]
                                        : 'Amplop'}
                                      : {formatRp(dep.envelope_used_amount)}
                                    </div>
                                    {dep.envelope_usage_note && (
                                      <div className="text-[11px] mt-0.5">{dep.envelope_usage_note}</div>
                                    )}
                                    {isOwner && isKasbonUsed && dep.status === 'PENDING' && (
                                      <div className="text-[10px] font-bold text-rose-800 mt-1">
                                        Cek menu Kasbon Karyawan sebelum Verifikasi!
                                      </div>
                                    )}
                                  </div>
                                )}

                                {dep.notes && (
                                  <div className="text-xs text-slate-700">{dep.notes}</div>
                                )}
                                {dep.status === 'REJECTED' && dep.rejection_reason && (
                                  <div className="text-xs text-rose-700 font-bold">
                                    Alasan ditolak: {dep.rejection_reason}
                                  </div>
                                )}
                              </div>
                            </TableCell>

                            <TableCell className="text-center">
                              <Badge variant="outline" className={`font-extrabold ${meta.badgeClass}`}>
                                {meta.label}
                              </Badge>
                              {dep.verified_by_name && (
                                <div className="text-[10px] text-slate-500 mt-1">
                                  {dep.verified_by_name}
                                </div>
                              )}
                            </TableCell>

                            {isOwner && (
                              <TableCell className="text-right">
                                <div className="flex flex-wrap justify-end gap-1.5">
                                  {dep.status !== 'VERIFIED' && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      disabled={reviewingId === dep.id}
                                      onClick={() => handleVerifyDeposit(dep)}
                                      className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold"
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                                      Verifikasi
                                    </Button>
                                  )}
                                  {dep.status !== 'REJECTED' && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      disabled={reviewingId === dep.id}
                                      onClick={() => {
                                        setRejectTarget(dep);
                                        setRejectReason('');
                                      }}
                                      className="h-8 px-2.5 rounded-lg border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-extrabold"
                                    >
                                      <XCircle className="h-3.5 w-3.5 mr-1" />
                                      Tolak
                                    </Button>
                                  )}
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleOpenOwnerEdit(dep)}
                                    className="h-8 px-2.5 rounded-lg text-xs font-bold"
                                  >
                                    <Edit3 className="h-3.5 w-3.5 mr-1" />
                                    Edit
                                  </Button>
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
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: TUTUP BUKU & SELISIH BULANAN (KHUSUS OWNER)                  */}
      {/* =================================================================== */}
      {activeTab === 'monthly_closing' && isOwner && <MonthlyReconciliationTab />}

      {/* MODAL: TOLAK SETORAN (OWNER ONLY) */}
      <Dialog open={rejectTarget !== null} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="rounded-2xl max-w-md">
          <DialogHeader>
            <DialogTitle className="font-black text-rose-900">Tolak Setoran Bank</DialogTitle>
            <DialogDescription>
              Setoran sebesar{' '}
              <strong>
                {rejectTarget ? formatRp(rejectTarget.actual_bank_amount) : ''}
              </strong>{' '}
              akan ditandai Ditolak dan tidak dihitung ke saldo setoran verified maupun saldo amplop.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label className="text-xs font-extrabold">Alasan Penolakan (Wajib) *</Label>
            <Textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Contoh: nominal struk tidak sesuai mutasi rekening BCA"
              className="rounded-xl"
            />
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setRejectTarget(null)} className="rounded-xl">
              Batal
            </Button>
            <Button
              type="button"
              disabled={reviewingId !== null}
              onClick={handleConfirmReject}
              className="rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold"
            >
              Konfirmasi Tolak
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL: EDIT TANGGAL / NOMINAL / AKTUAL MASUK BCA (OWNER ONLY, BULAN OPEN) */}
      <Dialog open={editTarget !== null} onOpenChange={(o) => !o && setEditTarget(null)}>
        <DialogContent className="rounded-2xl max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-black">Edit Tanggal, Cabang &amp; Aktual Masuk BCA</DialogTitle>
            <DialogDescription>
              Waktu unggah asli server ({editTarget ? formatUploadTimeWib(editTarget.created_at) : ''}) tidak berubah. Ubah <b>Aktual Masuk BCA</b> sesuai struk agar sisa amplop tercatat otomatis.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            <div className="space-y-1">
              <Label className="text-xs font-extrabold">Tanggal Setoran (Pembukuan)</Label>
              <Input
                type="date"
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                className="h-10 rounded-xl font-bold"
              />
            </div>

            {editTarget?.deposit_kind !== 'ENVELOPE_SETTLEMENT' && (
              <div className="space-y-2">
                <Label className="text-xs font-extrabold">
                  Rincian Nominal Amplop Cabang (Subtotal: {formatRp(editBranchSubtotal)})
                </Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {activeBranches.map((b) => (
                    <div key={b.store_id} className="space-y-1">
                      <Label className="text-xs text-slate-600">
                        {b.store_name.replace('Laundry Pro 88 - ', '')}
                      </Label>
                      <Input
                        type="number"
                        min={0}
                        value={editAmounts[b.store_id] || ''}
                        onChange={(e) =>
                          setEditAmounts((prev) => ({
                            ...prev,
                            [b.store_id]: e.target.value,
                          }))
                        }
                        placeholder="0"
                        className="h-10 rounded-xl font-bold"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-xl border-2 border-emerald-200 bg-emerald-50/60 p-3 space-y-1.5">
              <Label className="text-xs font-extrabold text-emerald-950">
                Nominal Aktual Masuk Rekening BCA (Sesuai Struk ATM) *
              </Label>
              <Input
                type="number"
                min={0}
                value={editActualBank}
                onChange={(e) => setEditActualBank(e.target.value)}
                className="h-11 rounded-xl bg-white font-black text-base"
              />
              <div className="text-xs text-emerald-900">
                Perubahan Saldo Sisa Amplop:{' '}
                <b>
                  {editEnvelopeDelta > 0
                    ? `+${formatRp(editEnvelopeDelta)} (Mengendap di amplop)`
                    : editEnvelopeDelta < 0
                      ? `-${formatRp(Math.abs(editEnvelopeDelta))} (Potong saldo amplop)`
                      : 'Rp 0 (Pas)'}
                </b>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
              <label className="flex items-center gap-2 cursor-pointer text-xs font-extrabold text-slate-800">
                <Checkbox
                  checked={editHasUsage}
                  onCheckedChange={(c) => {
                    const next = Boolean(c);
                    setEditHasUsage(next);
                    if (!next) {
                      setEditUsedAmount('');
                      setEditUsageNote('');
                    }
                  }}
                />
                <span>Ada Pemakaian dari Sisa Amplop (Kasbon / Operasional / Tunai Owner)</span>
              </label>
              {editHasUsage && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Input
                    type="number"
                    min={0}
                    value={editUsedAmount}
                    onChange={(e) => setEditUsedAmount(e.target.value)}
                    placeholder="Nominal dipakai (Rp)"
                    className="h-10 rounded-xl bg-white font-bold"
                  />
                  <Select
                    value={editUsageType}
                    onValueChange={(v) => setEditUsageType(v as EnvelopeUsageType)}
                  >
                    <SelectTrigger className="h-10 rounded-xl bg-white font-bold text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(ENVELOPE_USAGE_LABELS) as EnvelopeUsageType[]).map((k) => (
                        <SelectItem key={k} value={k}>
                          {ENVELOPE_USAGE_LABELS[k]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    value={editUsageNote}
                    onChange={(e) => setEditUsageNote(e.target.value)}
                    placeholder="Keterangan pemakaian (wajib min. 3 karakter)"
                    className="sm:col-span-2 h-10 rounded-xl bg-white text-xs"
                  />
                </div>
              )}
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-extrabold">Catatan</Label>
              <Textarea
                rows={2}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="rounded-xl"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setEditTarget(null)} className="rounded-xl">
              Batal
            </Button>
            <Button
              type="button"
              disabled={savingEdit}
              onClick={handleSaveOwnerEdit}
              className="rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-extrabold"
            >
              {savingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
            </Button>
          </DialogFooter>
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
              alt="Foto Struk ATM"
              className="w-full max-h-[70vh] object-contain rounded-xl border"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
