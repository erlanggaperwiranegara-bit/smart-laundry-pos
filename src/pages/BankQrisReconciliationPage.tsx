import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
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
  type CustomBankDeposit,
  type CustomDepositStatus,
} from '@/types/monthlyReconciliation';
import {
  MONTH_LABELS_ID,
  formatUploadTimeWib,
  getWibTodayStr,
  isBackdatedDeposit,
} from '@/utils/monthlyReconciliationHelpers';
import { uploadDepositProofImage } from '@/utils/reconciliationHelpers';
import { formatDateIndoShort } from '@/utils/warehouseHelpers';
import { MonthlyReconciliationTab } from '@/components/reconciliation/MonthlyReconciliationTab';

type PageTab = 'submit_deposit' | 'deposit_history' | 'monthly_closing';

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

  // --- Tab 1: Input Setoran Custom (<30 detik) ---
  const [depositDate, setDepositDate] = useState<string>(todayWib);
  const [branchAmounts, setBranchAmounts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<string>('');
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const totalReceiptAmount = useMemo(() => {
    let sum = 0;
    for (const b of activeBranches) {
      const val = Number(branchAmounts[b.store_id] || 0);
      if (Number.isFinite(val) && val > 0) sum += val;
    }
    return Math.round(sum);
  }, [activeBranches, branchAmounts]);

  const filledItems = useMemo(
    () =>
      activeBranches
        .map((b) => ({
          branch_id: b.store_id,
          branch_name: b.store_name,
          amount: Math.round(Number(branchAmounts[b.store_id] || 0)),
        }))
        .filter((x) => Number.isFinite(x.amount) && x.amount > 0),
    [activeBranches, branchAmounts]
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

  // Handlers
  const handleReceiptFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingReceipt(true);
    try {
      const uploaded = await uploadDepositProofImage(file);
      setReceiptUrl(uploaded.url);
      toast.success(`Foto struk ATM terunggah (${uploaded.sizeKB} KB).`);
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengunggah foto struk ATM.');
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
    if (filledItems.length === 0 || totalReceiptAmount <= 0) {
      toast.error('Isi minimal 1 nominal cabang lebih dari Rp 0.');
      return;
    }

    setSubmitting(true);
    try {
      const { error } = await (supabase as any).rpc('custom_deposit_submit', {
        p_deposit_date: depositDate,
        p_items: filledItems.map((x) => ({
          branch_id: x.branch_id,
          amount: x.amount,
        })),
        p_receipt_image_url: receiptUrl,
        p_notes: notes.trim() || null,
      });
      if (error) throw error;

      // Switch history month to match submitted depositDate so user immediately sees it
      const [yStr, mStr] = depositDate.split('-');
      if (Number(yStr) && Number(mStr)) {
        setHistoryYear(Number(yStr));
        setHistoryMonth(Number(mStr));
      }

      setBranchAmounts({});
      setNotes('');
      setReceiptUrl(null);
      setDepositDate(todayWib);

      await Promise.all([
        refetchDeposits(),
        queryClient.invalidateQueries({ queryKey: ['monthly-reconciliation'] }),
      ]);

      toast.success(
        `Setoran ${formatRp(totalReceiptAmount)} berhasil dikirim (${filledItems.length} cabang). Menunggu verifikasi Owner.`
      );
      setActiveTab('deposit_history');
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengirim setoran bank.');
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
      await Promise.all([
        refetchDeposits(),
        queryClient.invalidateQueries({ queryKey: ['monthly-reconciliation'] }),
      ]);
      toast.success(`Setoran ${formatRp(dep.total_amount)} berhasil DIVERIFIKASI.`);
    } catch (err: any) {
      toast.error(err?.message || 'Gagal memverifikasi setoran.');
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
      await Promise.all([
        refetchDeposits(),
        queryClient.invalidateQueries({ queryKey: ['monthly-reconciliation'] }),
      ]);
      toast.success('Setoran ditolak dengan alasan tercatat.');
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menolak setoran.');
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
    setEditNotes(dep.notes || '');
  };

  const handleSaveOwnerEdit = async () => {
    if (!editTarget) return;
    const items = activeBranches
      .map((b) => ({
        branch_id: b.store_id,
        amount: Math.round(Number(editAmounts[b.store_id] || 0)),
      }))
      .filter((x) => Number.isFinite(x.amount) && x.amount > 0);

    if (items.length === 0) {
      toast.error('Minimal 1 cabang harus memiliki nominal > Rp 0.');
      return;
    }
    setSavingEdit(true);
    try {
      const { error } = await (supabase as any).rpc('custom_deposit_owner_edit', {
        p_deposit_id: editTarget.id,
        p_deposit_date: editDate,
        p_items: items,
        p_notes: editNotes.trim() || null,
        p_receipt_image_url: null,
      });
      if (error) throw error;
      setEditTarget(null);
      await Promise.all([
        refetchDeposits(),
        queryClient.invalidateQueries({ queryKey: ['monthly-reconciliation'] }),
      ]);
      toast.success('Tanggal & nominal setoran berhasil diperbarui.');
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengedit setoran.');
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
              ? 'Input setoran bank custom, verifikasi mutasi m-Banking, dan Tutup Buku Bulanan Tunai & QRIS per cabang.'
              : 'Input cepat setoran tunai ATM per cabang (bebas pilih tanggal mundur untuk setoran tgl 1 pagi).'}
          </p>
        </div>
      </div>

      {/* Top Tabs (Manager strictly sees Input + Riwayat only; Owner also sees Tutup Buku Bulanan) */}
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
      {/* TAB 1: INPUT SETORAN CUSTOM (<30 DETIK, TANPA CENTANG SHIFT)        */}
      {/* =================================================================== */}
      {activeTab === 'submit_deposit' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-7 border-slate-200 rounded-2xl shadow-sm bg-white">
            <CardHeader className="pb-3 border-b bg-slate-50/70">
              <CardTitle className="text-base font-black text-slate-900">
                Form Setoran Tunai Bank (Cepat &amp; Fleksibel)
              </CardTitle>
              <CardDescription>
                Tanpa centang shift &amp; tanpa blokir selisih uang lecek/kasbon. Isi 1 cabang atau gabung beberapa cabang dalam 1 struk ATM.
              </CardDescription>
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

              {/* 2. Nominal Setor per Cabang */}
              <div className="space-y-2.5">
                <Label className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                  <Building2 className="h-4 w-4 text-blue-600" />
                  Nominal Setor per Cabang (Bebas Ketik)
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
                          step={1000}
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

              {/* 3. Upload Foto Struk ATM */}
              <div className="space-y-2">
                <Label className="text-sm font-extrabold text-slate-900">
                  Foto Struk ATM (Opsional — Rekomendasi)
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

              {/* 4. Catatan Opsional */}
              <div className="space-y-1.5">
                <Label className="text-sm font-extrabold text-slate-900">
                  Catatan (Opsional)
                </Label>
                <Textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Contoh: sisa uang lecek/receh 150rb di amplop PKY"
                  className="rounded-xl"
                />
              </div>
            </CardContent>
          </Card>

          {/* Right Column: Live Total Struk ATM & Submit */}
          <div className="lg:col-span-5 space-y-4">
            <Card className="border-2 border-emerald-300 bg-emerald-950 text-white rounded-2xl shadow-md">
              <CardContent className="p-5 space-y-4">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                    TOTAL STRUK ATM (OTOMATIS)
                  </div>
                  <div className="text-3xl sm:text-4xl font-black mt-1">
                    {formatRp(totalReceiptAmount)}
                  </div>
                  <div className="text-xs text-emerald-200 mt-1">
                    Tanggal Pembukuan: <strong>{formatDateIndoShort(depositDate)}</strong> • {filledItems.length} cabang diisi
                  </div>
                </div>

                {filledItems.length > 0 && (
                  <div className="rounded-xl bg-emerald-900/70 border border-emerald-700 p-3 space-y-1.5 text-sm">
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

                <Button
                  type="button"
                  disabled={submitting || uploadingReceipt || totalReceiptAmount <= 0}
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
                  Aturan Pengaman Pembukuan
                </div>
                <p>
                  • Jika bulan yang dipilih sudah <strong>Tutup Buku (CLOSED)</strong> oleh Owner, sistem akan otomatis menolak pengiriman setoran mundur ke bulan tersebut.
                </p>
                <p>
                  • Saldo sisa amplop bulan ini akan otomatis dihitung ulang di layar <strong>Tutup Buku Bulanan</strong> begitu setoran diverifikasi Owner.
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
                onClick={() => void refetchDeposits()}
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
                        <TableHead className="text-right font-extrabold">Total Struk</TableHead>
                        <TableHead className="font-extrabold">Struk &amp; Catatan</TableHead>
                        <TableHead className="text-center font-extrabold">Status</TableHead>
                        {isOwner && <TableHead className="text-right font-extrabold">Aksi Owner</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredDeposits.map((dep) => {
                        const backdated = isBackdatedDeposit(dep.deposit_date, dep.created_at);
                        const meta = CUSTOM_DEPOSIT_STATUS_META[dep.status];
                        return (
                          <TableRow key={dep.id} className="align-top">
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
                            </TableCell>

                            <TableCell className="text-right font-black text-slate-900">
                              {formatRp(dep.total_amount)}
                            </TableCell>

                            <TableCell className="max-w-[260px]">
                              <div className="space-y-1">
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
              Setoran sebesar <strong>{rejectTarget ? formatRp(rejectTarget.total_amount) : ''}</strong> akan ditandai Ditolak dan tidak dihitung ke saldo setoran verified.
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

      {/* MODAL: EDIT TANGGAL / NOMINAL SETORAN (OWNER ONLY, BULAN OPEN) */}
      <Dialog open={editTarget !== null} onOpenChange={(o) => !o && setEditTarget(null)}>
        <DialogContent className="rounded-2xl max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-black">Edit Tanggal &amp; Nominal Setoran</DialogTitle>
            <DialogDescription>
              Hanya diizinkan selama bulan asal &amp; bulan tujuan masih <strong>OPEN</strong>. Waktu unggah asli server ({editTarget ? formatUploadTimeWib(editTarget.created_at) : ''}) tidak akan berubah.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs font-extrabold">Tanggal Setoran (Pembukuan)</Label>
              <Input
                type="date"
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                className="h-10 rounded-xl font-bold"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-extrabold">Nominal per Cabang</Label>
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
