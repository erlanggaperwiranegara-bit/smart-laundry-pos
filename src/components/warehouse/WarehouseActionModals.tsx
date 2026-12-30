import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Edit2,
  History,
  ShieldCheck,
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
import {
  WAREHOUSE_AUDIT_ACTION_META,
  WAREHOUSE_EDIT_WINDOW_DAYS,
  WAREHOUSE_TARGET_ROLE_OPTIONS,
  type WarehouseAuditLogRow,
  type WarehouseBranchStaffOption,
  type WarehouseTargetRole,
  type WarehouseTransactionRow,
} from '@/types/warehouse';
import {
  extractWarehouseErrorMessage,
  filterBranchStaffByTargetRole,
  formatDateIndoShort,
  formatDateTimeIndoShort,
  formatQtyNumber,
  formatWarehouseTargetSummary,
  normalizeWarehouseTargetRole,
} from '@/utils/warehouseHelpers';

/* -------------------------------------------------------------------------- */
/* 1. Void Transaction Modal (Mandatory Reason -> VOIDED + VOID_REVERSAL)     */
/* -------------------------------------------------------------------------- */
interface VoidModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tx: WarehouseTransactionRow | null;
  onSuccess: () => void;
}

export const WarehouseVoidModal: React.FC<VoidModalProps> = ({
  open,
  onOpenChange,
  tx,
  onSuccess,
}) => {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setReason('');
  }, [open, tx?.id]);

  if (!tx) return null;

  const handleConfirmVoid = async () => {
    if (reason.trim().length < 3) {
      toast.error('Alasan Void wajib diisi minimal 3 karakter.');
      return;
    }
    setSaving(true);
    try {
      const { error } = await (supabase as any).rpc('warehouse_void_transaction', {
        p_tx_id: tx.id,
        p_reason: reason.trim(),
      });
      if (error) throw error;
      toast.success(
        `Transaksi "${tx.item_name}" (${formatQtyNumber(tx.quantity)} ${tx.unit_snapshot || tx.category_unit}) berhasil di-VOID & stok dikembalikan lewat jurnal balik.`
      );
      onOpenChange(false);
      onSuccess();
    } catch (err) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal melakukan Void transaksi'));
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
            Void Transaksi Gudang
          </DialogTitle>
          <DialogDescription>
            {tx.item_name} • {formatQtyNumber(tx.quantity)} {tx.unit_snapshot || tx.category_unit} •{' '}
            {formatDateIndoShort(tx.tx_date)}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-950 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            <span>
              Baris transaksi lama <b>tidak dihapus permanen</b>, melainkan ditandai <b>VOIDED</b>{' '}
              dan sistem otomatis membuat jurnal balik (<b>VOID_REVERSAL</b>) untuk mengembalikan
              stok gudang secara atomik.
            </span>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-bold">Alasan Void (Wajib) *</Label>
            <Textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Salah input jumlah / pengiriman batal berangkat ke cabang..."
              className="text-sm"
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
            onClick={() => void handleConfirmVoid()}
            className="font-bold"
          >
            {saving ? 'Memproses...' : 'Konfirmasi Void'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. Limited Edit Modal — strictly OWNER only, within 7 days, mandatory reason */
/* -------------------------------------------------------------------------- */
interface LimitedEditModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tx: WarehouseTransactionRow | null;
  branchOptions: Array<{ id: string; label: string }>;
  branchStaff?: WarehouseBranchStaffOption[];
  onSuccess: () => void;
}

const ALL_STAFF_SELECT_VALUE = '__ALL_STAFF__';

export const WarehouseLimitedEditModal: React.FC<LimitedEditModalProps> = ({
  open,
  onOpenChange,
  tx,
  branchOptions,
  branchStaff = [],
  onSuccess,
}) => {
  const [txDate, setTxDate] = useState('');
  const [qty, setQty] = useState('');
  const [targetStoreId, setTargetStoreId] = useState('');
  const [supplier, setSupplier] = useState('');
  const [targetRole, setTargetRole] = useState<WarehouseTargetRole>('ALL');
  const [targetUserId, setTargetUserId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && tx) {
      setTxDate(tx.tx_date || '');
      setQty(String(tx.quantity ?? ''));
      setTargetStoreId(tx.target_store_id || '');
      setSupplier(tx.supplier_or_source || '');
      setTargetRole(normalizeWarehouseTargetRole(tx.target_role));
      setTargetUserId(tx.target_user_id || '');
      setNotes(tx.notes || '');
      setReason('');
    }
  }, [open, tx]);

  if (!tx) return null;

  const isOut = tx.journal_type === 'OUT';
  const isShippedOut = isOut && tx.status === 'SHIPPED';
  const isIn = tx.journal_type === 'IN';

  const eligibleStaff = filterBranchStaffByTargetRole(branchStaff, targetStoreId, targetRole);

  const handleBranchChange = (nextStoreId: string) => {
    setTargetStoreId(nextStoreId);
    setTargetUserId('');
  };

  const handleTargetRoleChange = (nextRole: WarehouseTargetRole) => {
    setTargetRole(nextRole);
    setTargetUserId('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numQty = Number(qty);
    if (!Number.isFinite(numQty) || numQty <= 0) {
      toast.error('Jumlah (Qty) wajib lebih dari 0.');
      return;
    }
    if (reason.trim().length < 3) {
      toast.error('Alasan koreksi wajib diisi minimal 3 karakter.');
      return;
    }

    setSaving(true);
    try {
      const { error } = await (supabase as any).rpc('warehouse_edit_transaction_owner_v2', {
        p_tx_id: tx.id,
        p_tx_date: txDate,
        p_quantity: numQty,
        p_target_store_id: isOut ? targetStoreId || null : null,
        p_supplier: isIn ? supplier.trim() || null : null,
        p_target_role: isShippedOut ? targetRole : null,
        p_target_user_id: isShippedOut ? targetUserId || null : null,
        p_notes: notes.trim() || null,
        p_reason: reason.trim(),
        p_edit_window_days: WAREHOUSE_EDIT_WINDOW_DAYS,
      });
      if (error) throw error;

      toast.success(
        `Edit terbatas "${tx.item_name}" berhasil disimpan & tercatat di Audit Log Gudang.`
      );
      onOpenChange(false);
      onSuccess();
    } catch (err) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal menyimpan edit terbatas'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-amber-900">
            <Edit2 className="h-5 w-5 text-amber-600" />
            Edit Terbatas Transaksi (Khusus Owner • Maks. {WAREHOUSE_EDIT_WINDOW_DAYS} Hari)
          </DialogTitle>
          <DialogDescription>
            {tx.item_name} ({tx.unit_snapshot || tx.category_unit}) • Selisih jumlah otomatis
            disinkronkan ke stok berjalan &amp; before/after disimpan di Audit Log Gudang.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3.5 py-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs font-bold">Tanggal *</Label>
              <Input
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className="h-11"
                required
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-bold">
                Qty Baru ({tx.unit_snapshot || tx.category_unit}) *
              </Label>
              <Input
                type="number"
                min={0.5}
                step="0.5"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className="h-11 font-bold"
                required
              />
            </div>
          </div>

          {isOut && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Cabang Tujuan</Label>
                <Select value={targetStoreId} onValueChange={handleBranchChange}>
                  <SelectTrigger className="h-11">
                    <SelectValue placeholder="Pilih cabang tujuan..." />
                  </SelectTrigger>
                  <SelectContent>
                    {branchOptions.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {isShippedOut && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Target Penerima / Divisi</Label>
                    <Select
                      value={targetRole}
                      onValueChange={(v) => handleTargetRoleChange(v as WarehouseTargetRole)}
                    >
                      <SelectTrigger className="h-11">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {WAREHOUSE_TARGET_ROLE_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Ditujukan ke Staf (Opsional)</Label>
                    <Select
                      disabled={!targetStoreId}
                      value={targetUserId || ALL_STAFF_SELECT_VALUE}
                      onValueChange={(v) =>
                        setTargetUserId(v === ALL_STAFF_SELECT_VALUE ? '' : v)
                      }
                    >
                      <SelectTrigger className="h-11">
                        <SelectValue
                          placeholder={
                            targetStoreId
                              ? 'Semua staf sesuai divisi'
                              : 'Pilih cabang tujuan dulu'
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL_STAFF_SELECT_VALUE}>
                          Semua staf sesuai divisi
                        </SelectItem>
                        {eligibleStaff.map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.full_name} ({s.app_role === 'kasir' && s.can_iron ? 'Kasir • Setrika' : s.app_role === 'kasir' ? 'Kasir' : 'Bagian Setrika'})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}
            </div>
          )}

          {isIn && (
            <div className="space-y-1">
              <Label className="text-xs font-bold">Supplier / Sumber</Label>
              <Input
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                className="h-11"
              />
            </div>
          )}

          <div className="space-y-1">
            <Label className="text-xs font-bold">Catatan Transaksi</Label>
            <Textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="text-sm"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-bold text-amber-950">
              Alasan Koreksi / Edit Terbatas (Wajib) *
            </Label>
            <Textarea
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Koreksi salah ketik qty dari 5 menjadi 4 sesuai surat jalan"
              className="text-sm border-amber-300"
              required
            />
          </div>

          <DialogFooter className="gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Batal
            </Button>
            <Button
              type="submit"
              disabled={saving || reason.trim().length < 3}
              className="bg-amber-600 hover:bg-amber-700 text-white font-bold"
            >
              {saving ? 'Menyimpan...' : 'Simpan Koreksi Owner'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. Two-Way Receipt Confirmation Modal (SHIPPED -> RECEIVED)                */
/* -------------------------------------------------------------------------- */
interface ConfirmReceiptModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tx: WarehouseTransactionRow | null;
  branchLabel: string;
  onSuccess: () => void;
}

export const WarehouseConfirmReceiptModal: React.FC<ConfirmReceiptModalProps> = ({
  open,
  onOpenChange,
  tx,
  branchLabel,
  onSuccess,
}) => {
  const [receiveNotes, setReceiveNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setReceiveNotes('');
  }, [open, tx?.id]);

  if (!tx) return null;

  const handleConfirm = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const { error } = await (supabase as any).rpc('confirm_warehouse_distribution', {
        p_tx_id: tx.id,
        p_received_note: receiveNotes.trim() || null,
      });
      if (error) throw error;
      toast.success(
        `Penerimaan "${tx.item_name}" (${formatQtyNumber(Math.abs(Number(tx.quantity || 0)))} ${tx.unit_snapshot || tx.category_unit}) di ${branchLabel} berhasil dikonfirmasi!`
      );
      onOpenChange(false);
      onSuccess();
    } catch (err) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal mengonfirmasi penerimaan'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-800">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            Konfirmasi Barang Diterima di Cabang
          </DialogTitle>
          <DialogDescription>
            Cabang Tujuan: <b>{branchLabel}</b> • Tanggal Kirim: {formatDateIndoShort(tx.tx_date)}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-sm space-y-1">
            <p className="font-extrabold text-emerald-950">{tx.item_name}</p>
            <p className="text-xs text-emerald-900">
              Jumlah Dikirim:{' '}
              <b>
                {formatQtyNumber(Math.abs(Number(tx.quantity || 0)))}{' '}
                {tx.unit_snapshot || tx.category_unit}
              </b>
            </p>
            <p className="text-xs text-emerald-900">
              Target Penerima: <b>{formatWarehouseTargetSummary(tx)}</b>
            </p>
            <p className="text-[11px] text-emerald-800 pt-1">
              Pastikan jumlah &amp; kondisi fisik barang sudah sesuai. Nama, role, dan waktu terima akan tercatat otomatis dari akun Anda &amp; waktu server.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-bold">Catatan Penerimaan (Opsional)</Label>
            <Textarea
              rows={2}
              value={receiveNotes}
              onChange={(e) => setReceiveNotes(e.target.value)}
              placeholder="Contoh: Dus lengkap sesuai / 1 botol sedikit bocor..."
              className="text-sm"
              disabled={saving}
            />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            type="button"
            disabled={saving}
            onClick={() => void handleConfirm()}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
          >
            {saving ? 'Menyimpan Konfirmasi...' : 'Accept / Konfirmasi Diterima'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. Warehouse Audit Trail Dialog (warehouse_audit_logs)                     */
/* -------------------------------------------------------------------------- */
interface AuditDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  logs: WarehouseAuditLogRow[];
  isLoading: boolean;
}

export const WarehouseAuditLogModal: React.FC<AuditDrawerProps> = ({
  open,
  onOpenChange,
  logs,
  isLoading,
}) => {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <History className="h-5 w-5 text-blue-600" />
            Audit Log Gudang &amp; Distribusi ({logs.length})
          </DialogTitle>
          <DialogDescription>
            Rekaman permanen seluruh penambahan master barang, transaksi stok, penyesuaian, void, edit terbatas Owner, &amp; konfirmasi terima cabang.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <p className="py-10 text-center text-sm text-slate-500">Memuat audit log gudang...</p>
        ) : logs.length === 0 ? (
          <div className="rounded-xl border border-dashed py-10 text-center text-sm text-slate-500">
            Belum ada catatan audit gudang.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {logs.map((log) => {
              const meta = WAREHOUSE_AUDIT_ACTION_META[log.action] || {
                label: log.action,
                colorClass: 'bg-slate-100 text-slate-800 border-slate-300',
              };
              return (
                <div key={log.id} className="py-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className={`border text-[11px] font-bold ${meta.colorClass}`}>
                        {meta.label}
                      </Badge>
                      <span className="text-xs font-extrabold text-slate-900 inline-flex items-center gap-1">
                        <ShieldCheck className="h-3.5 w-3.5 text-slate-500" />
                        {log.actor_name} ({log.role})
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-500">
                      {formatDateTimeIndoShort(log.timestamp)} WIB
                    </span>
                  </div>
                  {log.reason && (
                    <p className="text-xs text-slate-800 font-medium">
                      Alasan/Catatan: &ldquo;{log.reason}&rdquo;
                    </p>
                  )}
                  {(log.before_value || log.after_value) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono">
                      {log.before_value && (
                        <div className="rounded-lg bg-slate-50 border p-2 text-slate-600 break-all">
                          <span className="font-bold text-slate-800 block mb-0.5">Sebelum:</span>
                          {JSON.stringify(log.before_value)}
                        </div>
                      )}
                      {log.after_value && (
                        <div className="rounded-lg bg-emerald-50/50 border border-emerald-200 p-2 text-emerald-950 break-all">
                          <span className="font-bold text-emerald-800 block mb-0.5">Sesudah:</span>
                          {JSON.stringify(log.after_value)}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
