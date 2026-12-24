import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CreditCard,
  FileWarning,
  QrCode,
  ShieldAlert,
} from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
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
  formatRp,
  getOrderDisplayCode,
  getRemainingBalance,
  type LaundryOrder88,
} from '@/types/laundryPro88';

const QUICK_REASONS = [
  'Sudah diambil pelanggan',
  'Transaksi self-service / koin',
  'Salah input',
  'Lainnya',
] as const;

type QuickReasonOption = (typeof QUICK_REASONS)[number];
type UnpaidResolutionMode = 'paid_on_pickup' | 'write_off';
type SettlementMethod = 'cash' | 'qris' | 'edc' | 'transfer';

const PAYMENT_METHODS: Array<{ id: SettlementMethod; label: string }> = [
  { id: 'cash', label: 'Cash' },
  { id: 'qris', label: 'QRIS' },
  { id: 'edc', label: 'EDC' },
  { id: 'transfer', label: 'Transfer' },
];

interface ForceCompleteOrderModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pass 1 order for single mode, or multiple orders for Owner bulk cleanup mode */
  orders: LaundryOrder88[];
  isBulkMode?: boolean;
  onSuccess: () => void;
}

export const ForceCompleteOrderModal: React.FC<ForceCompleteOrderModalProps> = ({
  open,
  onOpenChange,
  orders,
  isBulkMode = false,
  onSuccess,
}) => {
  const [selectedPreset, setSelectedPreset] = useState<QuickReasonOption>('Sudah diambil pelanggan');
  const [customReason, setCustomReason] = useState('');
  const [unpaidMode, setUnpaidMode] = useState<UnpaidResolutionMode | ''>('');
  const [paymentMethod, setPaymentMethod] = useState<SettlementMethod>('cash');
  const [submitting, setSubmitting] = useState(false);

  const unpaidSummary = useMemo(() => {
    const unpaidOrders = orders.filter((o) => getRemainingBalance(o) > 0);
    const totalRemaining = unpaidOrders.reduce((sum, o) => sum + getRemainingBalance(o), 0);
    return {
      count: unpaidOrders.length,
      totalRemaining,
      orders: unpaidOrders,
    };
  }, [orders]);

  const hasUnpaid = unpaidSummary.count > 0;
  const isMultiple = isBulkMode || orders.length > 1;

  useEffect(() => {
    if (open) {
      // Auto-suggest self-service reason if all orders look like coin/self-service
      const allCoinLike =
        orders.length > 0 &&
        orders.every((o) =>
          (o.order_items || []).every((i) =>
            /koin|sabun|pewangi|plastik|minuman/i.test(i.service_name || '')
          )
        );
      setSelectedPreset(allCoinLike ? 'Transaksi self-service / koin' : 'Sudah diambil pelanggan');
      setCustomReason('');
      setUnpaidMode('');
      setPaymentMethod('cash');
    }
  }, [open, orders]);

  if (orders.length === 0) return null;

  const finalReason =
    selectedPreset === 'Lainnya' ? customReason.trim() : selectedPreset;

  const canSubmit =
    !submitting &&
    finalReason.length >= 3 &&
    (!hasUnpaid || unpaidMode === 'paid_on_pickup' || unpaidMode === 'write_off');

  const handleConfirm = async () => {
    if (finalReason.length < 3) {
      toast.error('Alasan wajib diisi minimal 3 karakter.');
      return;
    }
    if (hasUnpaid && !unpaidMode) {
      toast.error(
        'Order masih memiliki sisa tagihan! Pilih "Lunas saat diambil" atau "Tandai sebagai Piutang / Write-off".'
      );
      return;
    }

    setSubmitting(true);
    try {
      if (isMultiple) {
        const { data, error } = await (supabase as any).rpc('bulk_force_complete_orders', {
          p_order_ids: orders.map((o) => o.id),
          p_reason: finalReason,
          p_unpaid_mode: hasUnpaid ? unpaidMode : null,
          p_payment_method: hasUnpaid && unpaidMode === 'paid_on_pickup' ? paymentMethod : null,
        });
        if (error) throw error;
        const res = (data || {}) as {
          completed_count?: number;
          settled_count?: number;
          settled_total?: number;
          write_off_count?: number;
        };
        toast.success(
          `${res.completed_count || orders.length} order berhasil diselesaikan & tercatat di Audit Log` +
            (res.settled_count
              ? ` (${res.settled_count} dilunasi ${formatRp(res.settled_total || 0)})`
              : '') +
            (res.write_off_count
              ? ` (${res.write_off_count} ditandai Piutang / Write-off)`
              : '') +
            '.'
        );
      } else {
        const target = orders[0];
        const { error } = await (supabase as any).rpc('force_complete_order', {
          p_order_id: target.id,
          p_reason: finalReason,
          p_unpaid_mode: hasUnpaid ? unpaidMode : null,
          p_payment_method: hasUnpaid && unpaidMode === 'paid_on_pickup' ? paymentMethod : null,
        });
        if (error) throw error;
        toast.success(
          `Order ${getOrderDisplayCode(target)} selesai penuh & tercatat di Audit Log` +
            (hasUnpaid && unpaidMode === 'paid_on_pickup'
              ? ` (Pelunasan ${formatRp(unpaidSummary.totalRemaining)} via ${paymentMethod.toUpperCase()}).`
              : hasUnpaid && unpaidMode === 'write_off'
                ? ` (Ditandai Piutang / Write-off tanpa menambah kas).`
                : '.')
        );
      }

      onOpenChange(false);
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyelesaikan order');
    } finally {
      setSubmitting(false);
    }
  };

  const singleOrder = orders[0];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-slate-900">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            {isMultiple
              ? `Selesaikan ${orders.length} Order Terpilih (Bulk Action Owner)`
              : `Selesaikan Order ${getOrderDisplayCode(singleOrder)}`}
          </DialogTitle>
          <DialogDescription>
            {isMultiple
              ? 'Semua order terpilih akan diubah ke status Diambil / Selesai Penuh dengan 1 alasan audit bersama di Log Aktivitas.'
              : `${singleOrder.customer_name} • Status akan diubah ke Diambil / Selesai Penuh & dicatat ke Log Aktivitas (Audit Log).`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* Preview selected orders in bulk mode */}
          {isMultiple && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5">
              <p className="text-xs font-bold text-slate-700">
                Daftar Order Terpilih ({orders.length}):
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                {orders.map((o) => {
                  const rem = getRemainingBalance(o);
                  return (
                    <Badge
                      key={o.id}
                      variant="outline"
                      className={
                        rem > 0
                          ? 'bg-red-50 text-red-900 border-red-300 font-mono text-[11px]'
                          : 'bg-white text-slate-800 border-slate-300 font-mono text-[11px]'
                      }
                    >
                      {getOrderDisplayCode(o)}
                      {rem > 0 ? ` (Sisa ${formatRp(rem)})` : ''}
                    </Badge>
                  );
                })}
              </div>
            </div>
          )}

          {/* Mandatory Red Warning if any order has unpaid balance */}
          {hasUnpaid && (
            <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3.5 space-y-3">
              <div className="flex items-start gap-2.5 text-red-950">
                <ShieldAlert className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="text-sm font-extrabold text-red-800">
                    PERHATIAN: Masih Ada Sisa Tagihan {formatRp(unpaidSummary.totalRemaining)}
                    {isMultiple ? ` (${unpaidSummary.count} order belum lunas)` : ''}!
                  </p>
                  <p className="text-xs text-red-900">
                    Pilih perlakuan pembayaran sebelum menutup order agar arus kas harian dan laci
                    kasir tetap akurat.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setUnpaidMode('paid_on_pickup')}
                  className={`rounded-xl border-2 p-3 text-left transition-all ${
                    unpaidMode === 'paid_on_pickup'
                      ? 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-200'
                      : 'border-red-200 bg-white hover:border-emerald-400'
                  }`}
                >
                  <p className="text-xs font-extrabold text-emerald-900 flex items-center gap-1.5">
                    <Banknote className="h-4 w-4 text-emerald-600" />
                    Lunas saat diambil
                  </p>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Catat pelunasan {formatRp(unpaidSummary.totalRemaining)} ke arus kas hari ini.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setUnpaidMode('write_off')}
                  className={`rounded-xl border-2 p-3 text-left transition-all ${
                    unpaidMode === 'write_off'
                      ? 'border-amber-600 bg-amber-50 ring-2 ring-amber-200'
                      : 'border-red-200 bg-white hover:border-amber-400'
                  }`}
                >
                  <p className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
                    <FileWarning className="h-4 w-4 text-amber-600" />
                    Tandai Piutang / Write-off
                  </p>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Tutup order tanpa menambah kas fisik laci / arus kas.
                  </p>
                </button>
              </div>

              {unpaidMode === 'paid_on_pickup' && (
                <div className="space-y-1.5 pt-1 border-t border-red-200">
                  <Label className="text-xs font-bold text-red-950">
                    Metode Pembayaran Pelunasan (Wajib) *
                  </Label>
                  <div className="grid grid-cols-4 gap-2">
                    {PAYMENT_METHODS.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPaymentMethod(m.id)}
                        className={`h-10 rounded-lg border text-xs font-extrabold flex items-center justify-center gap-1 transition-all ${
                          paymentMethod === m.id
                            ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                            : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {m.id === 'qris' && <QrCode className="h-3.5 w-3.5" />}
                        {m.id === 'edc' && <CreditCard className="h-3.5 w-3.5" />}
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {unpaidMode === 'write_off' && (
                <div className="rounded-lg bg-amber-100/80 border border-amber-300 px-3 py-2 text-[11px] text-amber-950 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    Status pembayaran tetap tercatat belum lunas dengan penanda{' '}
                    <b>Piutang / Write-off</b>. Tidak ada nominal uang masuk yang ditambahkan ke
                    laporan kas maupun laci kasir.
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Mandatory Reason Selection */}
          <div className="space-y-2">
            <Label className="text-xs font-bold text-slate-800">
              Alasan Penyelesaian Order (Wajib untuk Audit Log) *
            </Label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {QUICK_REASONS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setSelectedPreset(preset)}
                  className={`h-10 px-3 rounded-xl border text-xs font-bold text-left transition-all ${
                    selectedPreset === preset
                      ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            {selectedPreset === 'Lainnya' && (
              <Textarea
                rows={3}
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                placeholder="Ketik alasan jelas (minimal 3 karakter)..."
                className="text-sm mt-2"
              />
            )}
          </div>
        </div>

        <DialogFooter className="gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            type="button"
            disabled={!canSubmit}
            onClick={() => void handleConfirm()}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold"
          >
            {submitting
              ? 'Memproses...'
              : isMultiple
                ? `Selesaikan ${orders.length} Order`
                : 'Konfirmasi Selesaikan Order'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
