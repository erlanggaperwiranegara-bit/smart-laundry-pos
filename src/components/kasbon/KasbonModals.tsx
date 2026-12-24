import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Ban,
  Building2,
  Camera,
  CheckCircle2,
  CreditCard,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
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
import type {
  KasbonChannel,
  KasbonEmployeeRow,
  KasbonRequestRow,
  KasbonSettingsRow,
} from '@/types/kasbon';
import {
  checkDrawerReserveSufficiency,
  getKasbonEffectiveAmount,
  suggestKasbonChannel,
  uploadKasbonProofImage,
} from '@/utils/kasbonHelpers';
import { formatRp, getBranchNameById } from '@/types/laundryPro88';

/* -------------------------------------------------------------------------- */
/* 1. Owner Review Modal (ACC + Editable approved_amount + Channel OR Reject) */
/* -------------------------------------------------------------------------- */
interface ReviewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: KasbonRequestRow | null;
  settings: KasbonSettingsRow;
  employeeCap: number;
  employeeUsed: number;
  onSuccess: () => void;
}

export const KasbonReviewModal: React.FC<ReviewModalProps> = ({
  open,
  onOpenChange,
  request,
  settings,
  employeeCap,
  employeeUsed,
  onSuccess,
}) => {
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED'>('APPROVED');
  const [approvedAmountInput, setApprovedAmountInput] = useState('');
  const [channel, setChannel] = useState<KasbonChannel>('CASH_DRAWER');
  const [note, setNote] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && request) {
      setDecision('APPROVED');
      setApprovedAmountInput(String(Math.round(request.requested_amount)));
      setChannel(suggestKasbonChannel(request.requested_amount, settings));
      setNote('');
      setProofUrl('');
    }
  }, [open, request, settings]);

  if (!request) return null;

  const approvedNum = Math.max(0, Number(approvedAmountInput) || 0);
  const isAdjusted = approvedNum !== Number(request.requested_amount);
  const suggestedChannel = suggestKasbonChannel(approvedNum, settings);

  const handleUploadProof = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setUploading(true);
    try {
      const { url, sizeKB } = await uploadKasbonProofImage(f, 'approval');
      setProofUrl(url);
      toast.success(`Bukti ACC diunggah (${sizeKB}KB).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal unggah bukti');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (decision === 'REJECTED' && note.trim().length < 3) {
      toast.error('Alasan penolakan wajib diisi minimal 3 karakter.');
      return;
    }
    if (decision === 'APPROVED' && approvedNum <= 0) {
      toast.error('Nominal disetujui harus lebih dari Rp 0.');
      return;
    }

    setSaving(true);
    try {
      const { error } = await (supabase as any).rpc('kasbon_review_request', {
        p_kasbon_id: request.id,
        p_decision: decision,
        p_approved_amount: decision === 'APPROVED' ? approvedNum : null,
        p_channel: decision === 'APPROVED' ? channel : null,
        p_note: note.trim() || null,
        p_approval_proof_url: decision === 'APPROVED' && proofUrl ? proofUrl : null,
      });
      if (error) throw error;

      toast.success(
        decision === 'APPROVED'
          ? `Kasbon ${request.employee_name} DISETUJUI sebesar ${formatRp(approvedNum)} (${channel === 'CASH_DRAWER' ? 'Laci Kasir' : 'Transfer Pusat'}).`
          : `Pengajuan kasbon ${request.employee_name} DITOLAK.`
      );
      onOpenChange(false);
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memproses ACC kasbon');
    } finally {
      setSaving(false);
    }
  };

  const remainingCap = Math.max(0, employeeCap - employeeUsed);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-blue-600" />
            ACC / Review Kasbon — {request.employee_name}
          </DialogTitle>
          <DialogDescription>
            Pengajuan: <b>{formatRp(request.requested_amount)}</b> • Periode{' '}
            <b>{request.request_period}</b> • Keperluan: &ldquo;{request.reason}&rdquo;
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 py-1">
          {/* Employee Cap Context */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-600">Plafon Karyawan ({request.employee_role})</span>
              <b>{formatRp(employeeCap)}</b>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Terpakai Lintas 4 Cabang Bulan Ini (termasuk ajuan ini)</span>
              <b>{formatRp(employeeUsed)}</b>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Sisa Plafon Setelah Ajuan</span>
              <b className="text-emerald-700">{formatRp(remainingCap)}</b>
            </div>
          </div>

          {/* Decision Toggle */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setDecision('APPROVED')}
              className={`h-11 rounded-xl border-2 font-extrabold text-xs flex items-center justify-center gap-1.5 ${
                decision === 'APPROVED'
                  ? 'bg-emerald-600 text-white border-emerald-700'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              <CheckCircle2 className="h-4 w-4" />
              Setujui (ACC)
            </button>
            <button
              type="button"
              onClick={() => setDecision('REJECTED')}
              className={`h-11 rounded-xl border-2 font-extrabold text-xs flex items-center justify-center gap-1.5 ${
                decision === 'REJECTED'
                  ? 'bg-rose-600 text-white border-rose-700'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              <XCircle className="h-4 w-4" />
              Tolak Pengajuan
            </button>
          </div>

          {decision === 'APPROVED' && (
            <>
              {/* Editable Approved Amount */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold flex items-center justify-between">
                  <span>Nominal Disetujui / Adjust (Rp) *</span>
                  <span className="text-[11px] font-semibold text-slate-500">
                    Ajuan awal: {formatRp(request.requested_amount)}
                  </span>
                </Label>
                <Input
                  type="number"
                  min={1000}
                  step={5000}
                  value={approvedAmountInput}
                  onChange={(e) => {
                    setApprovedAmountInput(e.target.value);
                    const n = Number(e.target.value) || 0;
                    setChannel(suggestKasbonChannel(n, settings));
                  }}
                  className="h-12 text-lg font-extrabold"
                  required
                />
                {isAdjusted && (
                  <p className="text-xs font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1.5">
                    Nominal diubah dari {formatRp(request.requested_amount)} &rarr;{' '}
                    {formatRp(approvedNum)} (akan tercatat otomatis di Audit Log Kasbon).
                  </p>
                )}
              </div>

              {/* Channel Selector */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold flex items-center justify-between">
                  <span>Jalur Pencairan Final *</span>
                  <Badge variant="outline" className="text-[10px]">
                    Saran: {suggestedChannel === 'CASH_DRAWER' ? 'Laci Kasir' : 'Transfer Pusat'}
                  </Badge>
                </Label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setChannel('CASH_DRAWER')}
                    className={`rounded-xl border-2 p-3 text-left transition-all ${
                      channel === 'CASH_DRAWER'
                        ? 'border-amber-600 bg-amber-50 ring-2 ring-amber-200'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <p className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
                      <Banknote className="h-4 w-4 text-amber-700" />
                      Laci Kasir Cabang
                    </p>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Ideal &le; {formatRp(settings.cash_drawer_max_amount)}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setChannel('HQ_TRANSFER')}
                    className={`rounded-xl border-2 p-3 text-left transition-all ${
                      channel === 'HQ_TRANSFER'
                        ? 'border-indigo-600 bg-indigo-50 ring-2 ring-indigo-200'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <p className="text-xs font-extrabold text-indigo-950 flex items-center gap-1.5">
                      <CreditCard className="h-4 w-4 text-indigo-700" />
                      Transfer Pusat
                    </p>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Tidak memotong laci kasir
                    </p>
                  </button>
                </div>
              </div>

              {/* Optional Approval Proof */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Bukti ACC (Opsional)</Label>
                <div className="flex items-center gap-2">
                  <Input
                    type="file"
                    accept="image/*"
                    onChange={handleUploadProof}
                    disabled={uploading}
                    className="h-10 text-xs"
                  />
                  {proofUrl && (
                    <Badge className="bg-emerald-100 text-emerald-900 shrink-0">Terlampir ✓</Badge>
                  )}
                </div>
              </div>
            </>
          )}

          <div className="space-y-1.5">
            <Label className="text-xs font-bold">
              {decision === 'REJECTED' ? 'Alasan Penolakan (Wajib) *' : 'Catatan ACC (Opsional)'}
            </Label>
            <Textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                decision === 'REJECTED'
                  ? 'Contoh: Plafon bulan ini sudah penuh / tunggu tanggal gajian...'
                  : 'Catatan singkat untuk karyawan atau kasir cabang...'
              }
              required={decision === 'REJECTED'}
            />
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Batal
            </Button>
            <Button
              type="submit"
              disabled={saving || uploading}
              className={
                decision === 'APPROVED'
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold'
                  : 'bg-rose-600 hover:bg-rose-700 text-white font-extrabold'
              }
            >
              {saving
                ? 'Memproses...'
                : decision === 'APPROVED'
                  ? `Setujui ${formatRp(approvedNum)}`
                  : 'Konfirmasi Tolak'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. Disbursement Modal (CASH_DRAWER reserve check & Kasir pemberi / HQ_TRANSFER) */
/* -------------------------------------------------------------------------- */
interface DisburseModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: KasbonRequestRow | null;
  settings: KasbonSettingsRow;
  activeStoreId: string;
  currentUserId: string;
  isOwner: boolean;
  branchStaffOptions: KasbonEmployeeRow[];
  estimatedDrawerCash: number;
  onSwitchToHqTransfer?: (req: KasbonRequestRow) => void;
  onSuccess: () => void;
}

export const KasbonDisburseModal: React.FC<DisburseModalProps> = ({
  open,
  onOpenChange,
  request,
  settings,
  activeStoreId,
  currentUserId,
  isOwner,
  branchStaffOptions,
  estimatedDrawerCash,
  onSwitchToHqTransfer,
  onSuccess,
}) => {
  const [disbursedById, setDisbursedById] = useState(currentUserId);
  const [drawerCashInput, setDrawerCashInput] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && request) {
      setDisbursedById(currentUserId);
      setDrawerCashInput(String(Math.max(0, Math.round(estimatedDrawerCash))));
      setProofUrl('');
    }
  }, [open, request, currentUserId, estimatedDrawerCash]);

  if (!request) return null;

  const finalAmt = getKasbonEffectiveAmount(request);
  const isCashDrawer = request.channel === 'CASH_DRAWER';
  const drawerCashNum = Math.max(0, Number(drawerCashInput) || 0);
  const reserveCheck = checkDrawerReserveSufficiency({
    estimatedDrawerCash: drawerCashNum,
    disburseAmount: finalAmt,
    minDrawerReserve: settings.min_drawer_reserve,
  });

  const handleUploadProof = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setUploading(true);
    try {
      const { url, sizeKB } = await uploadKasbonProofImage(f, 'handover');
      setProofUrl(url);
      toast.success(`Bukti pencairan diunggah (${sizeKB}KB).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal unggah foto bukti');
    } finally {
      setUploading(false);
    }
  };

  const handleDisburse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCashDrawer && !reserveCheck.allowed) {
      toast.error(
        `Sisa kas laci (${formatRp(reserveCheck.remainingAfter)}) di bawah cadangan minimal ${formatRp(settings.min_drawer_reserve)}.`
      );
      return;
    }

    setSaving(true);
    try {
      const targetBranch = request.disburse_branch_id || activeStoreId || request.home_branch_id;
      const { error } = await (supabase as any).rpc('kasbon_disburse_request', {
        p_kasbon_id: request.id,
        p_disburse_branch_id: targetBranch,
        p_disbursed_by_id: isCashDrawer ? disbursedById || currentUserId : currentUserId,
        p_estimated_drawer_cash: isCashDrawer ? drawerCashNum : null,
        p_handover_proof_url: proofUrl || null,
      });
      if (error) throw error;

      toast.success(
        isCashDrawer
          ? `Kasbon ${request.employee_name} (${formatRp(finalAmt)}) CAIR dari Laci Kasir & tercatat pada Tutup Shift aktif!`
          : `Kasbon ${request.employee_name} (${formatRp(finalAmt)}) ditandai CAIR via Transfer Pusat!`
      );
      onOpenChange(false);
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mencairkan kasbon');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-900">
            <Banknote className="h-5 w-5 text-emerald-600" />
            Konfirmasi Pencairan Kasbon — {request.employee_name}
          </DialogTitle>
          <DialogDescription>
            Nominal disetujui: <b>{formatRp(finalAmt)}</b> • Jalur:{' '}
            <b>{isCashDrawer ? 'Laci Kasir Cabang' : 'Transfer Pusat (Owner)'}</b>
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleDisburse} className="space-y-4 py-1">
          {isCashDrawer ? (
            <>
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-amber-950 flex items-center gap-1.5">
                    <Building2 className="h-4 w-4" />
                    Cabang Pencairan
                  </span>
                  <b>
                    {getBranchNameById(
                      request.disburse_branch_id || activeStoreId || request.home_branch_id || ''
                    )}
                  </b>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-700">Cadangan Minimal Laci Wajib Tersisa</span>
                  <b className="text-amber-900">{formatRp(settings.min_drawer_reserve)}</b>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold flex items-center gap-1.5">
                  <UserCheck className="h-4 w-4 text-blue-600" />
                  Kasir / Staf yang Menyerahkan Uang (disbursed_by) *
                </Label>
                <Select value={disbursedById} onValueChange={setDisbursedById}>
                  <SelectTrigger className="h-11 bg-white font-bold">
                    <SelectValue placeholder="Pilih kasir pemberi uang..." />
                  </SelectTrigger>
                  <SelectContent>
                    {branchStaffOptions.map((st) => (
                      <SelectItem key={st.id} value={st.id}>
                        {st.full_name || st.email} ({st.app_role || 'staff'})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">
                  Estimasi Kas Fisik Laci Shift Aktif Saat Ini (Rp) *
                </Label>
                <Input
                  type="number"
                  min={0}
                  step={5000}
                  value={drawerCashInput}
                  onChange={(e) => setDrawerCashInput(e.target.value)}
                  className="h-11 font-extrabold"
                  required
                />
                <p className="text-[11px] text-slate-600">
                  Sisa laci setelah pencairan:{' '}
                  <b className={reserveCheck.allowed ? 'text-emerald-700' : 'text-rose-700'}>
                    {formatRp(reserveCheck.remainingAfter)}
                  </b>
                </p>
              </div>

              {!reserveCheck.allowed && (
                <div className="rounded-xl border-2 border-rose-400 bg-rose-50 p-3 text-xs text-rose-950 space-y-2">
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>
                      <b>Pencairan Laci Diblokir:</b> sisa kas fisik laci (
                      {formatRp(reserveCheck.remainingAfter)}) turun di bawah batas minimal{' '}
                      <b>{formatRp(settings.min_drawer_reserve)}</b>. Minta Owner mengalihkan jalur
                      ke <b>Transfer Pusat</b>.
                    </span>
                  </div>
                  {isOwner && onSwitchToHqTransfer && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        onOpenChange(false);
                        onSwitchToHqTransfer(request);
                      }}
                      className="h-8 bg-white border-indigo-400 text-indigo-900 font-extrabold text-xs"
                    >
                      Alihkan ke Transfer Pusat (HQ_TRANSFER)
                    </Button>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 text-xs text-indigo-950">
              Pencairan via <b>Transfer Pusat (HQ_TRANSFER)</b> tidak menyentuh laci kasir cabang
              dan otomatis masuk ke <b>Rekap Potong Gaji</b> bulan berjalan (WIB).
            </div>
          )}

          {/* Optional Handover / Transfer Proof */}
          <div className="space-y-1.5">
            <Label className="text-xs font-bold flex items-center gap-1.5">
              <Camera className="h-4 w-4 text-slate-500" />
              {isCashDrawer
                ? 'Foto Tanda Terima (Opsional)'
                : 'Screenshot Bukti Transfer (Opsional)'}
            </Label>
            <div className="flex items-center gap-2">
              <Input
                type="file"
                accept="image/*"
                onChange={handleUploadProof}
                disabled={uploading}
                className="h-10 text-xs"
              />
              {proofUrl && (
                <Badge className="bg-emerald-100 text-emerald-900 shrink-0">Terlampir ✓</Badge>
              )}
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Batal
            </Button>
            <Button
              type="submit"
              disabled={saving || uploading || (isCashDrawer && !reserveCheck.allowed)}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold"
            >
              {saving ? 'Memproses...' : `Konfirmasi Cair ${formatRp(finalAmt)}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. Owner Void Kasbon Modal (Mandatory Reason, Safe Post-Close-Shift Return) */
/* -------------------------------------------------------------------------- */
interface VoidKasbonModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: KasbonRequestRow | null;
  onSuccess: () => void;
}

export const KasbonVoidModal: React.FC<VoidKasbonModalProps> = ({
  open,
  onOpenChange,
  request,
  onSuccess,
}) => {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setReason('');
  }, [open, request?.id]);

  if (!request) return null;

  const isClosedDrawerShift =
    request.status === 'DISBURSED' &&
    request.channel === 'CASH_DRAWER' &&
    Boolean(request.shift_id);

  const handleConfirm = async () => {
    if (reason.trim().length < 3) {
      toast.error('Alasan Void wajib diisi minimal 3 karakter.');
      return;
    }
    setSaving(true);
    try {
      const { data, error } = await (supabase as any).rpc('kasbon_void_request', {
        p_kasbon_id: request.id,
        p_reason: reason.trim(),
      });
      if (error) throw error;
      const res = (data || {}) as { created_void_return_entry?: boolean };
      toast.success(
        res.created_void_return_entry
          ? `Kasbon ${request.employee_name} di-VOID. Entri Pengembalian Kasbon Void otomatis ditambahkan ke shift laci aktif (arsip shift lama tetap utuh).`
          : `Kasbon ${request.employee_name} berhasil di-VOID & tercatat di Audit Log Kasbon.`
      );
      onOpenChange(false);
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal Void kasbon');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-rose-700">
            <Ban className="h-5 w-5" />
            Void Kasbon — {request.employee_name}
          </DialogTitle>
          <DialogDescription>
            Nominal: <b>{formatRp(getKasbonEffectiveAmount(request))}</b> • Status: {request.status}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-950 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            <span>
              {isClosedDrawerShift
                ? 'Shift pencairan kasbon ini sudah ditutup. Arsip tutup shift lama TIDAK akan diubah — sistem otomatis membuat baris "Pengembalian Kasbon Void" di shift laci aktif cabang (hanya menambah kas fisik, bukan omzet).'
                : 'Data tidak dihapus permanen melainkan ditandai VOIDED, otomatis dikeluarkan dari potongan gaji & laci shift aktif, serta dicatat ke Audit Log Kasbon.'}
            </span>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-bold">Alasan Void (Wajib) *</Label>
            <Textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Karyawan mengembalikan dana tunai / salah pilih akun..."
            />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={saving || reason.trim().length < 3}
            onClick={() => void handleConfirm()}
            className="font-bold"
          >
            {saving ? 'Memproses...' : 'Konfirmasi Void'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
