import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ClipboardList,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Unlock,
  UserCheck,
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  RACK_LOCATION_OPTIONS,
  formatRp,
  getLast4Phone,
  getOrderDisplayCode,
  type LaundryOrder88,
  type ProductionStatus,
} from '@/types/laundryPro88';
import {
  REFUND_METHOD_LABELS,
  fetchOrderPaidInfo,
  getRefundMethodShortLabel,
  resolveDefaultRefundMethod,
  resolveOrderPaidAmount,
  type RefundMethodOption,
} from '@/utils/orderCancellationRefund';

/* -------------------------------------------------------------------------- */
/* 1. Direct Adjust & Unlock Held Mismatch Order (Manager / Owner)            */
/* -------------------------------------------------------------------------- */
interface ResolveMismatchModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: LaundryOrder88 | null;
  onConfirm: (
    order: LaundryOrder88,
    payload: {
      adjustedPcs: number;
      nextStatus: ProductionStatus;
      rackLocation?: string;
      reason: string;
    }
  ) => Promise<void>;
}

export const ManagerResolveMismatchModal: React.FC<ResolveMismatchModalProps> = ({
  open,
  onOpenChange,
  order,
  onConfirm,
}) => {
  const [pcsInput, setPcsInput] = useState('');
  const [nextStatus, setNextStatus] = useState<ProductionStatus>('dryer_done');
  const [rackLocation, setRackLocation] = useState<string>(RACK_LOCATION_OPTIONS[0]);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && order) {
      const initialPcs = order.ironing_pcs ?? order.dryer_pcs ?? order.washer_pcs ?? 0;
      setPcsInput(initialPcs ? String(initialPcs) : '');
      setNextStatus(order.mismatch_stage === 'ironing' ? 'ready_for_pickup' : 'dryer_done');
      setRackLocation(order.rack_location || RACK_LOCATION_OPTIONS[0]);
      setReason('');
    }
  }, [open, order]);

  if (!order) return null;
  const pcs = parseInt(pcsInput, 10);
  const validPcs = Number.isInteger(pcs) && pcs > 0;
  const canSubmit = validPcs && reason.trim().length >= 5 && !saving;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-red-800">
            <Unlock className="h-5 w-5" />
            Adjust Jumlah Pcs & Buka Kunci Order Tertahan
          </DialogTitle>
          <DialogDescription>
            Order <b>{getOrderDisplayCode(order)}</b> • {order.customer_name} (••
            {getLast4Phone(order.customer_phone)}). Aksi ini langsung membuka kunci proses dan
            tercatat di Jejak Audit untuk pantauan Owner.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {order.mismatch_note && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-900">
              <b>Catatan Selisih:</b> {order.mismatch_note}
            </div>
          )}

          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded-lg border bg-slate-50 p-2">
              <span className="text-slate-500 block">Washer</span>
              <b className="text-base">{order.washer_pcs ?? '-'} pcs</b>
            </div>
            <div className="rounded-lg border bg-slate-50 p-2">
              <span className="text-slate-500 block">Dryer</span>
              <b className="text-base">{order.dryer_pcs ?? '-'} pcs</b>
            </div>
            <div className="rounded-lg border bg-slate-50 p-2">
              <span className="text-slate-500 block">Setrika</span>
              <b className="text-base">{order.ironing_pcs ?? '-'} pcs</b>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="adjust-pcs" className="font-bold text-sm">
              Jumlah Potong Hasil Cek Ulang (pcs) *
            </Label>
            <Input
              id="adjust-pcs"
              type="number"
              min={1}
              value={pcsInput}
              onChange={(e) => setPcsInput(e.target.value)}
              className="h-12 text-lg font-extrabold"
              placeholder="Contoh: 13"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="font-bold text-sm">Lanjutkan Status Order ke Tahap:</Label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  { value: 'dryer_done', label: 'Keranjang Bersih (Siap Setrika)' },
                  { value: 'ironing', label: 'Proses Setrika' },
                  { value: 'ready_for_pickup', label: 'Selesai (Di Rak)' },
                ] as Array<{ value: ProductionStatus; label: string }>
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setNextStatus(opt.value)}
                  className={`rounded-xl border-2 px-3 py-2.5 text-xs font-extrabold text-left transition-all ${
                    nextStatus === opt.value
                      ? 'border-blue-600 bg-blue-50 text-blue-950'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {nextStatus === 'ready_for_pickup' && (
            <div className="space-y-1.5 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
              <Label className="font-bold text-xs text-emerald-900">Pilih Lokasi Rak Bawah *</Label>
              <div className="grid grid-cols-3 gap-1.5">
                {RACK_LOCATION_OPTIONS.map((rack) => (
                  <button
                    key={rack}
                    type="button"
                    onClick={() => setRackLocation(rack)}
                    className={`rounded-lg border px-2 py-1.5 text-xs font-bold ${
                      rackLocation === rack
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-200'
                    }`}
                  >
                    {rack}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="adjust-reason" className="font-bold text-sm">
              Alasan / Catatan Audit Manager (Wajib, min. 5 karakter) *
            </Label>
            <Textarea
              id="adjust-reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Salah hitung awal kasir (kaos kaki 1 pasang dihitung 2 pcs), sudah dicek fisik ulang."
              required
            />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="h-11" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            type="button"
            disabled={!canSubmit}
            className="h-11 bg-blue-600 hover:bg-blue-700 text-white font-extrabold"
            onClick={async () => {
              if (!canSubmit) return;
              setSaving(true);
              try {
                await onConfirm(order, {
                  adjustedPcs: pcs,
                  nextStatus,
                  rackLocation: nextStatus === 'ready_for_pickup' ? rackLocation : undefined,
                  reason: reason.trim(),
                });
                onOpenChange(false);
              } finally {
                setSaving(false);
              }
            }}
          >
            <CheckCircle2 className="h-4 w-4 mr-1.5" />
            {saving ? 'Menyimpan...' : 'Simpan Adjust & Buka Kunci'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. Approve / Reject Revision Request with Mandatory Audit Reason           */
/* -------------------------------------------------------------------------- */
interface ReviewApprovalModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: LaundryOrder88 | null;
  decision: 'approve' | 'reject';
  onConfirm: (
    order: LaundryOrder88,
    approve: boolean,
    reason: string,
    refundMethod?: RefundMethodOption
  ) => Promise<void>;
}

export const ManagerReviewApprovalModal: React.FC<ReviewApprovalModalProps> = ({
  open,
  onOpenChange,
  order,
  decision,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');
  const [paidAmount, setPaidAmount] = useState(0);
  const [originalMethod, setOriginalMethod] = useState<string | null>(null);
  const [refundMethod, setRefundMethod] = useState<RefundMethodOption>('cash');
  const [saving, setSaving] = useState(false);

  const isCancelApproval = decision === 'approve' && order?.revision_request?.type === 'cancel';

  useEffect(() => {
    if (!open || !order) return;
    setReason('');
    const initialPaid = resolveOrderPaidAmount(order);
    setPaidAmount(initialPaid);
    setOriginalMethod(order.payment_method || null);
    setRefundMethod(resolveDefaultRefundMethod(order.payment_method));

    if (decision === 'approve' && order.revision_request?.type === 'cancel') {
      void fetchOrderPaidInfo(order).then((info) => {
        setPaidAmount(info.paidAmount);
        setOriginalMethod(info.originalMethod);
        setRefundMethod(resolveDefaultRefundMethod(info.originalMethod));
      });
    }
  }, [open, order, decision]);

  if (!order) return null;
  const approve = decision === 'approve';
  const canSubmit = reason.trim().length >= 5 && !saving;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className={`flex items-center gap-2 ${approve ? 'text-emerald-800' : 'text-rose-800'}`}>
            {approve ? <ThumbsUp className="h-5 w-5" /> : <ThumbsDown className="h-5 w-5" />}
            {approve ? 'Setujui Pengajuan Kasir' : 'Tolak Pengajuan Kasir'}
          </DialogTitle>
          <DialogDescription>
            Order <b>{getOrderDisplayCode(order)}</b> • {order.customer_name}. Catatan alasan akan
            tersimpan otomatis di Jejak Audit untuk pantauan Owner.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="rounded-xl border bg-amber-50/70 border-amber-200 p-3 text-xs space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-bold text-amber-950">Jenis Pengajuan:</span>
              <Badge variant="outline" className="font-bold">
                {order.revision_request?.type === 'cancel' ? 'Pembatalan Order' : 'Revisi Berat / Harga'}
              </Badge>
            </div>
            <p className="text-slate-700">
              <b>Alasan Kasir:</b> {order.revision_request?.reason || '-'}
            </p>
            {order.revision_request?.proposed_total ? (
              <p className="text-slate-700">
                <b>Usulan Total Baru:</b> {formatRp(order.revision_request.proposed_total)}
              </p>
            ) : null}
          </div>

          {isCancelApproval && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-3 text-xs space-y-2">
              <p className="font-extrabold uppercase tracking-wide text-blue-900">
                Ringkasan Pengembalian Dana (Refund Otomatis)
              </p>
              <div className="flex justify-between text-slate-700">
                <span>Total Tagihan Order</span>
                <span className="font-bold">{formatRp(order.total_amount)}</span>
              </div>
              <div className="flex justify-between text-slate-800">
                <span>Uang Sudah Dibayar ({originalMethod ? getRefundMethodShortLabel(originalMethod) : 'Belum Bayar'})</span>
                <span className="font-extrabold">{formatRp(paidAmount)}</span>
              </div>
              <div className="border-t border-blue-200 pt-1.5 flex justify-between text-sm font-black text-rose-700">
                <span>Nominal Refund Otomatis</span>
                <span>{formatRp(paidAmount)}</span>
              </div>
              {paidAmount === 0 ? (
                <p className="text-[11px] text-slate-600">
                  Pesanan belum dibayar — refund otomatis <b>Rp 0</b> (tidak memotong laci maupun saldo).
                </p>
              ) : (
                <div className="space-y-1 pt-1">
                  <Label htmlFor="review-refund-method" className="text-xs font-bold text-slate-800">
                    Metode Pengembalian Dana (Default mengikuti bayar asli)
                  </Label>
                  <Select
                    value={refundMethod}
                    onValueChange={(v) => setRefundMethod(v as RefundMethodOption)}
                  >
                    <SelectTrigger id="review-refund-method" className="h-10 bg-white text-xs font-bold">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(REFUND_METHOD_LABELS) as RefundMethodOption[]).map((m) => (
                        <SelectItem key={m} value={m}>
                          {REFUND_METHOD_LABELS[m]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-slate-600">
                    {refundMethod === 'cash'
                      ? 'Refund Tunai otomatis mengurangi target uang tunai di Laci Kasir shift hari ini.'
                      : 'Refund Non-Tunai mengurangi pendapatan bersih tanpa memotong uang fisik laci kasir.'}
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="review-audit-reason" className="font-bold text-sm">
              Alasan / Catatan Eksekusi (Wajib, min. 5 karakter) *
            </Label>
            <Textarea
              id="review-audit-reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                approve
                  ? 'Contoh: Timbangan ulang terverifikasi, disetujui untuk penyesuaian.'
                  : 'Contoh: Order sudah diproses di mesin cuci, tidak dapat dibatalkan.'
              }
              autoFocus
              required
            />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="h-11" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            type="button"
            disabled={!canSubmit}
            className={`h-11 font-extrabold text-white ${
              approve ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
            }`}
            onClick={async () => {
              if (!canSubmit) return;
              setSaving(true);
              try {
                await onConfirm(
                  order,
                  approve,
                  reason.trim(),
                  isCancelApproval && paidAmount > 0 ? refundMethod : undefined
                );
                onOpenChange(false);
              } finally {
                setSaving(false);
              }
            }}
          >
            {saving ? 'Menyimpan...' : approve ? 'Konfirmasi Setujui' : 'Konfirmasi Tolak'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. Direct Cancel Order (Manager / Owner) with Mandatory Audit Reason       */
/* -------------------------------------------------------------------------- */
interface DirectCancelModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: LaundryOrder88 | null;
  onConfirm: (
    order: LaundryOrder88,
    reason: string,
    refundMethod?: RefundMethodOption
  ) => Promise<void>;
}

export const ManagerDirectCancelModal: React.FC<DirectCancelModalProps> = ({
  open,
  onOpenChange,
  order,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');
  const [paidAmount, setPaidAmount] = useState(0);
  const [originalMethod, setOriginalMethod] = useState<string | null>(null);
  const [refundMethod, setRefundMethod] = useState<RefundMethodOption>('cash');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !order) return;
    setReason('');
    const initialPaid = resolveOrderPaidAmount(order);
    setPaidAmount(initialPaid);
    setOriginalMethod(order.payment_method || null);
    setRefundMethod(resolveDefaultRefundMethod(order.payment_method));

    void fetchOrderPaidInfo(order).then((info) => {
      setPaidAmount(info.paidAmount);
      setOriginalMethod(info.originalMethod);
      setRefundMethod(resolveDefaultRefundMethod(info.originalMethod));
    });
  }, [open, order]);

  if (!order) return null;
  const canSubmit = reason.trim().length >= 5 && !saving;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-rose-700">
            <Ban className="h-5 w-5" />
            Batalkan Order &amp; Proses Refund
          </DialogTitle>
          <DialogDescription>
            Order <b>{getOrderDisplayCode(order)}</b> • {order.customer_name} ({formatRp(order.total_amount)}).
            Pembatalan langsung dieksekusi, dana masuk direfund otomatis, dan dicatat ke Jejak Audit.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-3 text-xs space-y-2">
            <p className="font-extrabold uppercase tracking-wide text-blue-900">
              Rincian Refund Otomatis (Berdasarkan Uang Masuk)
            </p>
            <div className="flex justify-between text-slate-700">
              <span>Total Tagihan Order</span>
              <span className="font-bold">{formatRp(order.total_amount)}</span>
            </div>
            <div className="flex justify-between text-slate-800">
              <span>
                Sudah Dibayar ({originalMethod ? getRefundMethodShortLabel(originalMethod) : 'Belum Bayar'})
              </span>
              <span className="font-extrabold">{formatRp(paidAmount)}</span>
            </div>
            <div className="border-t border-blue-200 pt-1.5 flex justify-between text-sm font-black text-rose-700">
              <span>Nominal Refund Otomatis</span>
              <span>{formatRp(paidAmount)}</span>
            </div>
            {paidAmount === 0 ? (
              <p className="text-[11px] text-slate-600">
                Belum ada pembayaran masuk — refund otomatis <b>Rp 0</b> (tidak memotong laci kasir maupun saldo transfer/QRIS).
              </p>
            ) : (
              <div className="space-y-1 pt-1">
                <Label htmlFor="direct-refund-method" className="text-xs font-bold text-slate-800">
                  Metode Pengembalian Dana (Bisa diubah jika berbeda)
                </Label>
                <Select
                  value={refundMethod}
                  onValueChange={(v) => setRefundMethod(v as RefundMethodOption)}
                >
                  <SelectTrigger id="direct-refund-method" className="h-10 bg-white text-xs font-bold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(REFUND_METHOD_LABELS) as RefundMethodOption[]).map((m) => (
                      <SelectItem key={m} value={m}>
                        {REFUND_METHOD_LABELS[m]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-slate-600">
                  {refundMethod === 'cash'
                    ? 'Refund Tunai otomatis memotong Target Cash Fisik Laci Kasir shift berjalan.'
                    : 'Refund Non-Tunai mengurangi pendapatan bersih tanpa memotong uang fisik laci kasir.'}
                </p>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-900 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
            <span>
              Status order akan diubah menjadi <b>Dibatalkan</b> dan tidak dapat direfund ulang (anti dobel refund).
            </span>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cancel-audit-reason" className="font-bold text-sm">
              Alasan Pembatalan (Wajib, min. 5 karakter) *
            </Label>
            <Textarea
              id="cancel-audit-reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Pelanggan membatalkan cuci sebelum masuk mesin, input dobel oleh kasir."
              autoFocus
              required
            />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="h-11" onClick={() => onOpenChange(false)}>
            Tutup
          </Button>
          <Button
            type="button"
            disabled={!canSubmit}
            className="h-11 bg-rose-600 hover:bg-rose-700 text-white font-extrabold"
            onClick={async () => {
              if (!canSubmit) return;
              setSaving(true);
              try {
                await onConfirm(
                  order,
                  reason.trim(),
                  paidAmount > 0 ? refundMethod : undefined
                );
                onOpenChange(false);
              } finally {
                setSaving(false);
              }
            }}
          >
            {saving
              ? 'Memproses...'
              : paidAmount > 0
                ? `Batalkan & Refund ${formatRp(paidAmount)}`
                : 'Konfirmasi Batalkan Order'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. Reassign Penyetrika (Manager / Owner Only + Mandatory Audit Reason)     */
/* -------------------------------------------------------------------------- */
interface ReassignIroningModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: LaundryOrder88 | null;
  onConfirm: (
    order: LaundryOrder88,
    payload: { staffId: string; staffName: string; reason: string }
  ) => Promise<void>;
}

interface IroningStaffOption {
  id: string;
  full_name: string | null;
  email: string;
  app_role?: string | null;
  can_iron?: boolean | null;
  store_id: string | null;
  is_active: boolean;
}

export const ManagerReassignIroningModal: React.FC<ReassignIroningModalProps> = ({
  open,
  onOpenChange,
  order,
  onConfirm,
}) => {
  const [staffList, setStaffList] = useState<IroningStaffOption[]>([]);
  const [loadingStaff, setLoadingStaff] = useState(false);
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !order) return;
    setReason('');
    setSelectedStaffId('');
    setLoadingStaff(true);

    void (async () => {
      try {
        let eligible: IroningStaffOption[] = [];
        const { data: rpcData, error: rpcErr } = await (supabase as any).rpc(
          'get_eligible_ironing_staff_for_stores',
          { p_store_ids: [order.store_id] }
        );

        if (!rpcErr && Array.isArray(rpcData)) {
          eligible = (rpcData as IroningStaffOption[]).filter(
            (u) => u.is_active !== false
          );
        } else {
          const { data } = await supabase
            .from('users')
            .select('id, full_name, email, app_role, can_iron, store_id, is_active')
            .eq('store_id', order.store_id)
            .eq('is_active', true);

          eligible = ((data || []) as unknown as IroningStaffOption[]).filter(
            (u) => u.app_role === 'setrika' || u.app_role === 'operator' || Boolean(u.can_iron)
          );
        }

        setStaffList(eligible);
        const defaultTarget =
          eligible.find((u) => u.id !== order.ironing_staff_id) || eligible[0];
        if (defaultTarget) {
          setSelectedStaffId(defaultTarget.id);
        }
      } finally {
        setLoadingStaff(false);
      }
    })();
  }, [open, order]);

  if (!order) return null;

  const chosenStaff = staffList.find((s) => s.id === selectedStaffId);
  const canSubmit = !!chosenStaff && reason.trim().length >= 5 && !saving;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-purple-800">
            <UserCheck className="h-5 w-5" />
            Ganti Penyetrika (Pengalihan Tugas)
          </DialogTitle>
          <DialogDescription>
            Order <b>{getOrderDisplayCode(order)}</b> • {order.customer_name}. Hanya Manager /
            Owner yang dapat mengalihkan order setrika yang sudah dikunci. Wajib isi alasan singkat
            untuk Jejak Audit.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3.5 py-1">
          <div className="rounded-xl border border-purple-200 bg-purple-50/70 p-3 text-xs text-purple-950 flex items-center justify-between gap-2">
            <span>Penyetrika Saat Ini:</span>
            <Badge className="bg-purple-700 text-white font-bold">
              {order.ironing_staff_name || 'Belum diklaim'}
            </Badge>
          </div>

          <div className="space-y-1.5">
            <Label className="font-bold text-sm flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-purple-600" />
              Pilih Penyetrika Pengganti (Cabang Ini) *
            </Label>
            {loadingStaff ? (
              <p className="text-xs text-slate-500">Memuat daftar penyetrika...</p>
            ) : staffList.length === 0 ? (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                Belum ada akun aktif dengan role <b>Setrika</b> di cabang ini. Tambahkan di menu{' '}
                <b>Karyawan & Akses</b>.
              </div>
            ) : (
              <Select value={selectedStaffId} onValueChange={setSelectedStaffId}>
                <SelectTrigger className="h-11 font-semibold">
                  <SelectValue placeholder="Pilih penyetrika..." />
                </SelectTrigger>
                <SelectContent>
                  {staffList.map((s) => {
                    const roleTag =
                      s.app_role === 'setrika' || s.app_role === 'operator'
                        ? ''
                        : s.app_role === 'manager' || s.app_role === 'kepala_cabang'
                          ? ' • Manager (Rangkap Setrika)'
                          : ' • Kasir (Rangkap Setrika)';
                    return (
                      <SelectItem key={s.id} value={s.id}>
                        {s.full_name || s.email}
                        {roleTag}
                        {s.id === order.ironing_staff_id ? ' (Saat ini)' : ''}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="reassign-ironing-reason" className="font-bold text-sm">
              Alasan Pengalihan (Wajib — Tercatat di Jejak Audit) *
            </Label>
            <Textarea
              id="reassign-ironing-reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Salah pencet Mulai Setrika / Yanti izin pulang lebih awal, dialihkan ke Rina."
              required
            />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="h-11" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            type="button"
            disabled={!canSubmit}
            className="h-11 bg-purple-600 hover:bg-purple-700 text-white font-extrabold"
            onClick={async () => {
              if (!canSubmit || !chosenStaff) return;
              setSaving(true);
              try {
                await onConfirm(order, {
                  staffId: chosenStaff.id,
                  staffName: chosenStaff.full_name || chosenStaff.email,
                  reason: reason.trim(),
                });
                onOpenChange(false);
              } finally {
                setSaving(false);
              }
            }}
          >
            {saving ? 'Mengalihkan...' : 'Simpan & Alihkan Penyetrika'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/* -------------------------------------------------------------------------- */
/* Compact Audit Trail Display Widget (for Owner & Order History)             */
/* -------------------------------------------------------------------------- */
export const OrderAuditLogBadgeList: React.FC<{
  logs?: LaundryOrder88['manager_audit_logs'];
}> = ({ logs }) => {
  if (!logs || logs.length === 0) return null;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-2.5 space-y-1.5 text-xs">
      <p className="font-extrabold text-slate-700 flex items-center gap-1.5">
        <ClipboardList className="h-3.5 w-3.5 text-blue-600" />
        Jejak Audit Aksi Manager / Owner ({logs.length})
      </p>
      <div className="space-y-1">
        {logs.map((entry) => (
          <div key={entry.id} className="rounded-lg bg-white border px-2.5 py-1.5 space-y-0.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-bold text-slate-900 flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                {entry.action_label} — {entry.actor_name} ({entry.actor_role})
              </span>
              <span className="text-[11px] text-slate-500 font-mono">
                {new Date(entry.created_at).toLocaleString('id-ID', {
                  day: '2-digit',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>
            {entry.detail && <p className="text-[11px] text-blue-800 font-medium">{entry.detail}</p>}
            <p className="text-[11px] text-slate-700">
              <b>Alasan:</b> {entry.reason}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
};
