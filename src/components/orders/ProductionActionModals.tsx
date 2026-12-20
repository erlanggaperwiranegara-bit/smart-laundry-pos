import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  CreditCard,
  Lock,
  MessageCircle,
  QrCode,
  ShieldAlert,
  Sparkles,
  Waves,
} from 'lucide-react';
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
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import {
  RACK_LOCATION_OPTIONS,
  formatPaymentStatusLabel,
  formatRp,
  getLast4Phone,
  getOrderDisplayCode,
  getRemainingBalance,
  type LaundryOrder88,
  type PaymentMethod88,
} from '@/types/laundryPro88';
import { isOrderKasirDoesIroning, isOrderKasirOnly } from '@/utils/orderRouting';

/* -------------------------------------------------------------------------- */
/* 1. Tahap 1: Input Jumlah Baju Masuk Washer                                 */
/* -------------------------------------------------------------------------- */
interface WasherModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: LaundryOrder88 | null;
  onConfirm: (order: LaundryOrder88, washerPcs: number) => Promise<void>;
}

export const StartWasherModal: React.FC<WasherModalProps> = ({
  open,
  onOpenChange,
  order,
  onConfirm,
}) => {
  const [pcsInput, setPcsInput] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      const prefill = order?.washer_pcs ?? order?.total_qty_pcs ?? null;
      setPcsInput(prefill && prefill > 0 ? String(prefill) : '');
    }
  }, [open, order]);

  if (!order) return null;
  const pcs = parseInt(pcsInput, 10);
  const valid = Number.isInteger(pcs) && pcs > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Waves className="h-5 w-5 text-blue-600" />
            Tahap 1: Masuk Mesin Washer
          </DialogTitle>
          <DialogDescription>
            Order <b>{getOrderDisplayCode(order)}</b> • {order.customer_name} (••
            {getLast4Phone(order.customer_phone)})
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900">
            SOP Wajib: Hitung seluruh potong pakaian sebelum dimasukkan ke mesin Washer. Angka ini
            menjadi acuan validasi anti-hilang di tahap Dryer & Setrika.
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="washer-pcs" className="font-semibold">
              Jumlah Baju Masuk Washer (pcs) *
            </Label>
            <Input
              id="washer-pcs"
              type="number"
              min={1}
              required
              value={pcsInput}
              onChange={(e) => setPcsInput(e.target.value)}
              placeholder="Wajib diisi (contoh: 12)"
              className="h-11 text-lg font-bold"
              autoFocus
            />
            {!valid && (
              <p className="text-xs font-semibold text-rose-600">
                Wajib diisi: masukkan jumlah potong pakaian/item (minimal 1 pcs) sebelum melanjutkan proses.
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            type="button"
            disabled={!valid || saving}
            className="bg-blue-600 hover:bg-blue-700"
            onClick={async () => {
              if (!valid) return;
              setSaving(true);
              try {
                await onConfirm(order, pcs);
                onOpenChange(false);
              } finally {
                setSaving(false);
              }
            }}
          >
            {saving ? 'Menyimpan...' : 'Mulai Proses Washer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. Tahap 2: Input Jumlah Baju Keluar Dryer (Validasi vs Washer)            */
/* -------------------------------------------------------------------------- */
interface DryerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: LaundryOrder88 | null;
  onConfirm: (order: LaundryOrder88, dryerPcs: number, rackLocation?: string) => Promise<void>;
}

export const FinishDryerModal: React.FC<DryerModalProps> = ({
  open,
  onOpenChange,
  order,
  onConfirm,
}) => {
  const [pcsInput, setPcsInput] = useState('');
  const [rackLocation, setRackLocation] = useState<string>(RACK_LOCATION_OPTIONS[0]);
  const [customRack, setCustomRack] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setPcsInput('');
      setRackLocation(order?.rack_location || RACK_LOCATION_OPTIONS[0]);
      setCustomRack('');
    }
  }, [open, order]);

  if (!order) return null;
  const kasirOnly = isOrderKasirOnly(order);
  const kasirDoesIroning = isOrderKasirDoesIroning(order);
  const washerPcs = Number(order.washer_pcs || 0);
  const dryerPcs = parseInt(pcsInput, 10);
  const hasInput = pcsInput.trim() !== '' && Number.isInteger(dryerPcs) && dryerPcs >= 0;
  const isMismatch = hasInput && dryerPcs !== washerPcs;
  const finalRack = (customRack.trim() || rackLocation).trim();
  const canSubmit = hasInput && (isMismatch || !kasirOnly || Boolean(finalRack));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-cyan-600" />
            {kasirOnly ? 'Selesai Proses Kasir & Taruh di Rak' : 'Tahap 2: Keluar Dryer → Keranjang Bersih'}
          </DialogTitle>
          <DialogDescription>
            Order <b>{getOrderDisplayCode(order)}</b> • {order.customer_name} (••
            {getLast4Phone(order.customer_phone)})
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          {kasirDoesIroning && (
            <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
              <p className="font-extrabold">Kasir: Cuci &amp; Setrika</p>
              <p>
                Pastikan item (mis. <b>HORDENG + SETRIKA</b>) sudah selesai dicuci dan disetrika
                oleh Kasir sebelum ditaruh di rak. Order ini langsung masuk <b>Siap Diambil di Rak</b>.
              </p>
            </div>
          )}
          <div className="rounded-lg border bg-slate-50 p-3 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-600">
              Jumlah Masuk Washer (Acuan):
            </span>
            <Badge className="bg-blue-600 text-white text-sm font-bold px-3">
              {washerPcs} pcs
            </Badge>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dryer-pcs" className="font-semibold">
              {kasirOnly ? 'Jumlah Potong Selesai Diproses (pcs) *' : 'Jumlah Baju Keluar Dryer (pcs) *'}
            </Label>
            <Input
              id="dryer-pcs"
              type="number"
              min={0}
              required
              value={pcsInput}
              onChange={(e) => setPcsInput(e.target.value)}
              placeholder={`Wajib cocok dengan ${washerPcs} pcs`}
              className="h-11 text-lg font-bold"
              autoFocus
            />
            {!hasInput && (
              <p className="text-xs font-semibold text-rose-600">
                Wajib diisi: masukkan jumlah potong pakaian/item sebelum melanjutkan proses.
              </p>
            )}
          </div>

          {isMismatch && (
            <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3 text-xs text-red-900 space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-red-700">
                <AlertTriangle className="h-4 w-4" />
                SELISIH POTONG TERDETEKSI! ({Math.abs(washerPcs - dryerPcs)} pcs)
              </div>
              <p>
                Jumlah keluar Dryer (<b>{dryerPcs} pcs</b>) TIDAK SAMA dengan masuk Washer (
                <b>{washerPcs} pcs</b>). Jika disimpan, sistem akan <b>MENGUNCI proses</b> dan
                mengubah status ke <b>Tertahan (Selisih Potong)</b> agar dicek ulang di mesin
                sebelum lanjut.
              </p>
            </div>
          )}

          {hasInput && !isMismatch && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900 font-semibold flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              {kasirOnly
                ? `Jumlah cocok (${dryerPcs} pcs). Langsung taruh di Rak (tidak masuk antrean Setrika)!`
                : `Jumlah cocok (${dryerPcs} pcs). Siap diserahkan ke bagian Setrika!`}
            </div>
          )}

          {kasirOnly && hasInput && !isMismatch && (
            <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
              <Label className="text-xs font-extrabold text-emerald-950">
                Pilih Lokasi Rak Bawah *
              </Label>
              <div className="grid grid-cols-3 gap-1.5">
                {RACK_LOCATION_OPTIONS.map((loc) => (
                  <button
                    key={loc}
                    type="button"
                    onClick={() => {
                      setRackLocation(loc);
                      setCustomRack('');
                    }}
                    className={`rounded-lg border px-2 py-2 text-xs font-bold transition-all ${
                      !customRack.trim() && rackLocation === loc
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50'
                    }`}
                  >
                    {loc}
                  </button>
                ))}
              </div>
              <Input
                value={customRack}
                onChange={(e) => setCustomRack(e.target.value)}
                placeholder="Atau ketik lokasi rak custom (mis: Rak Khusus Hordeng)..."
                className="h-9 bg-white text-xs"
              />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            type="button"
            disabled={!canSubmit || saving}
            variant={isMismatch ? 'destructive' : 'default'}
            className={!isMismatch ? (kasirOnly ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-cyan-600 hover:bg-cyan-700') : ''}
            onClick={async () => {
              if (!canSubmit) return;
              setSaving(true);
              try {
                await onConfirm(order, dryerPcs, kasirOnly && !isMismatch ? finalRack : undefined);
                onOpenChange(false);
              } finally {
                setSaving(false);
              }
            }}
          >
            {saving
              ? 'Memproses...'
              : isMismatch
                ? 'Kunci Order (Tertahan Selisih)'
                : kasirOnly
                  ? 'Selesai & Taruh di Rak'
                  : 'Lolos → Keranjang Bersih'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. Tahap 3: Selesai Setrika & Packing (Validasi vs Dryer + Rak Bawah)      */
/* -------------------------------------------------------------------------- */
interface IroningFinishModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: LaundryOrder88 | null;
  onConfirmMatch: (order: LaundryOrder88, ironingPcs: number, rackLocation: string) => Promise<void>;
  onFlagMismatch: (order: LaundryOrder88, ironingPcs: number) => Promise<void>;
  onSendIroningWA: (order: LaundryOrder88) => Promise<void>;
}

export const FinishIroningModal: React.FC<IroningFinishModalProps> = ({
  open,
  onOpenChange,
  order,
  onConfirmMatch,
  onFlagMismatch,
  onSendIroningWA,
}) => {
  const [pcsInput, setPcsInput] = useState('');
  const [rackLocation, setRackLocation] = useState<string>(RACK_LOCATION_OPTIONS[0]);
  const [customRack, setCustomRack] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      const prefill =
        order?.ironing_pcs ??
        (order?.dryer_pcs == null && order?.washer_pcs == null ? order?.total_qty_pcs : null) ??
        null;
      setPcsInput(prefill && prefill > 0 ? String(prefill) : '');
      setRackLocation(order?.rack_location || RACK_LOCATION_OPTIONS[0]);
      setCustomRack('');
    }
  }, [open, order]);

  if (!order) return null;
  const rawRefPcs = order.dryer_pcs ?? order.washer_pcs ?? order.total_qty_pcs ?? null;
  const hasRefPcs = rawRefPcs !== null && Number(rawRefPcs) > 0;
  const dryerPcs = hasRefPcs ? Number(rawRefPcs) : 0;
  const ironingPcs = parseInt(pcsInput, 10);
  const hasInput = pcsInput.trim() !== '' && Number.isInteger(ironingPcs) && ironingPcs >= 1;
  const isMismatch = hasRefPcs && hasInput && ironingPcs !== dryerPcs;
  const finalRack = customRack.trim() || rackLocation;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-purple-600" />
            Tahap 3: Selesai Setrika & Packing ke Rak Bawah
          </DialogTitle>
          <DialogDescription>
            Order <b>{getOrderDisplayCode(order)}</b> • {order.customer_name} (••
            {getLast4Phone(order.customer_phone)})
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Reminder if WA Sedang Disetrika hasn't been sent yet */}
          {!order.wa_ironing_sent && (
            <div className="rounded-xl border border-purple-300 bg-purple-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-xs text-purple-900 font-medium">
                Belum mengirim WA progres setrika ke pelanggan.
              </p>
              <Button
                type="button"
                size="sm"
                className="bg-purple-600 hover:bg-purple-700 text-white"
                onClick={() => void onSendIroningWA(order)}
              >
                <MessageCircle className="h-3.5 w-3.5 mr-1.5" />
                Kirim WA: Sedang Disetrika
              </Button>
            </div>
          )}

          {hasRefPcs && (
            <div className="rounded-lg border bg-slate-50 p-3 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600">
                {order.dryer_pcs != null || order.washer_pcs != null
                  ? 'Jumlah Keluar Dryer (Acuan):'
                  : 'Jumlah Potong Awal dari Kasir (Acuan):'}
              </span>
              <Badge className="bg-cyan-600 text-white text-sm font-bold px-3">{dryerPcs} pcs</Badge>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="ironing-pcs" className="font-semibold">
              Jumlah Baju Selesai Setrika (pcs) *
            </Label>
            <Input
              id="ironing-pcs"
              type="number"
              min={1}
              required
              value={pcsInput}
              onChange={(e) => setPcsInput(e.target.value)}
              placeholder={hasRefPcs ? `Wajib cocok dengan ${dryerPcs} pcs` : 'Wajib diisi (contoh: 12)'}
              className="h-11 text-lg font-bold"
              autoFocus
            />
            {!hasInput && (
              <p className="text-xs font-semibold text-rose-600">
                Wajib diisi: masukkan jumlah potong pakaian/item (minimal 1 pcs) sebelum menyelesaikan proses.
              </p>
            )}
          </div>

          {isMismatch && (
            <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3.5 text-xs text-red-900 space-y-2">
              <div className="flex items-center gap-1.5 font-bold text-red-700">
                <Lock className="h-4 w-4" />
                TOMBOL SELESAI DIKUNCI — SELISIH POTONG ({Math.abs(dryerPcs - ironingPcs)} pcs)!
              </div>
              <p>
                Jumlah selesai Setrika (<b>{ironingPcs} pcs</b>) TIDAK SAMA dengan keluar Dryer (
                <b>{dryerPcs} pcs</b>). Tidak bisa lanjut packing/rak. Tandai sebagai{' '}
                <b>Tertahan (Selisih Potong)</b> untuk investigasi.
              </p>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await onFlagMismatch(order, ironingPcs);
                    onOpenChange(false);
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                Ubah Status → Tertahan (Selisih Potong)
              </Button>
            </div>
          )}

          {hasInput && !isMismatch && (
            <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5">
              <div className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Jumlah cocok ({ironingPcs} pcs)! Lanjut Packing & Pilih Lokasi Rak Bawah:
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {RACK_LOCATION_OPTIONS.map((rack) => (
                  <button
                    key={rack}
                    type="button"
                    onClick={() => {
                      setRackLocation(rack);
                      setCustomRack('');
                    }}
                    className={`rounded-lg border px-2 py-2 text-xs font-semibold transition-all ${
                      rackLocation === rack && !customRack
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {rack}
                  </button>
                ))}
              </div>
              <Input
                value={customRack}
                onChange={(e) => setCustomRack(e.target.value)}
                placeholder="Atau ketik kode rak lain (misal: Rak Bawah D1)"
                className="bg-white h-9 text-xs"
              />
            </div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            type="button"
            disabled={!hasInput || isMismatch || !finalRack || saving}
            className="bg-emerald-600 hover:bg-emerald-700 text-white"
            onClick={async () => {
              if (!hasInput || isMismatch || !finalRack) return;
              setSaving(true);
              try {
                await onConfirmMatch(order, ironingPcs, finalRack);
                onOpenChange(false);
              } finally {
                setSaving(false);
              }
            }}
          >
            {isMismatch ? (
              <>
                <Lock className="h-4 w-4 mr-1.5" />
                Terkunci (Selisih)
              </>
            ) : saving ? (
              'Menyimpan...'
            ) : (
              `Simpan di ${finalRack} → Selesai (Di Rak)`
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. Popup Verifikasi Serah Terima & Pelunasan Wajib (Anti-Tertukar)         */
/* -------------------------------------------------------------------------- */
interface HandoverModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: LaundryOrder88 | null;
  onConfirmHandover: (
    order: LaundryOrder88,
    settlement?: {
      paymentMethod: PaymentMethod88;
      cashReceived?: number;
    }
  ) => Promise<void>;
}

export const HandoverVerificationModal: React.FC<HandoverModalProps> = ({
  open,
  onOpenChange,
  order,
  onConfirmHandover,
}) => {
  const [identityChecked, setIdentityChecked] = useState(false);
  const [settleMethod, setSettleMethod] = useState<PaymentMethod88>('cash');
  const [cashInput, setCashInput] = useState('');
  const [settlementConfirmed, setSettlementConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setIdentityChecked(false);
      setSettleMethod('cash');
      setCashInput('');
      setSettlementConfirmed(false);
    }
  }, [open, order]);

  if (!order) return null;
  const code = getOrderDisplayCode(order);
  const last4 = getLast4Phone(order.customer_phone);
  const remaining = getRemainingBalance(order);
  const needsSettlement = remaining > 0;
  const finalPcs = order.ironing_pcs ?? order.dryer_pcs ?? order.washer_pcs ?? '-';
  const cashNum = Math.max(0, Number(cashInput) || 0);
  const cashChange = Math.max(0, cashNum - remaining);
  const cashReady = settleMethod !== 'cash' || cashNum >= remaining;

  const canCompleteHandover =
    identityChecked && (!needsSettlement || (settlementConfirmed && cashReady));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-slate-900">
            <ShieldAlert className="h-5 w-5 text-blue-600" />
            Verifikasi Serah Terima (Anti-Tertukar)
          </DialogTitle>
          <DialogDescription>
            Cocokkan 3 poin wajib berikut sebelum menyerahkan paket ke pelanggan atau Delivery.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Verification Item 1: Order Code & Last 4 Digits */}
          <div className="rounded-xl border-2 border-slate-900 bg-slate-50 p-3.5 space-y-2">
            <p className="text-[11px] font-bold uppercase text-slate-500">
              1. Identitas Anti-Tertukar
            </p>
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-2xl font-black tracking-wider text-blue-700">{code}</p>
                <p className="text-sm font-bold text-slate-900">{order.customer_name}</p>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-slate-500">4 Digit Akhir No. HP</p>
                <span className="inline-block bg-slate-900 text-white font-mono text-xl font-black px-3 py-1 rounded-lg">
                  ••{last4}
                </span>
              </div>
            </div>
          </div>

          {/* Verification Item 2: Rack Location & Final Piece Count */}
          <div className="rounded-xl border bg-emerald-50/70 border-emerald-200 p-3.5 grid grid-cols-2 gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase text-emerald-800">
                2. Lokasi Rak Bawah
              </p>
              <p className="text-lg font-extrabold text-emerald-950">
                {order.rack_location || 'Belum di Rak'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase text-emerald-800">
                Jumlah Potong Final
              </p>
              <p className="text-lg font-extrabold text-emerald-950">{finalPcs} pcs</p>
            </div>
          </div>

          {/* Verification Item 3: Payment Status & Mandatory Settlement */}
          <div
            className={`rounded-xl border-2 p-3.5 space-y-3 ${
              needsSettlement
                ? 'border-amber-400 bg-amber-50'
                : 'border-emerald-300 bg-emerald-50'
            }`}
          >
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold uppercase text-slate-700">
                3. Status Pembayaran
              </p>
              <Badge variant={needsSettlement ? 'destructive' : 'default'}>
                {formatPaymentStatusLabel(order.payment_status)}
              </Badge>
            </div>

            {!needsSettlement ? (
              <p className="text-xs font-semibold text-emerald-800 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Order sudah LUNAS ({formatRp(order.total_amount)}). Aman untuk diserahkan.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="rounded-lg bg-white border border-amber-300 p-2.5 flex justify-between items-center">
                  <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                    <Lock className="h-4 w-4 text-amber-700" />
                    Wajib Pelunasan Sebelum Serah Terima:
                  </span>
                  <span className="text-lg font-black text-rose-700">{formatRp(remaining)}</span>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { id: 'cash', label: 'Cash', icon: Banknote },
                    { id: 'qris', label: 'QRIS', icon: QrCode },
                    { id: 'edc', label: 'EDC', icon: CreditCard },
                    { id: 'transfer', label: 'Transfer', icon: Building2 },
                  ].map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setSettleMethod(id as PaymentMethod88);
                        setSettlementConfirmed(false);
                      }}
                      className={`rounded-lg border py-2 flex flex-col items-center gap-1 text-xs font-semibold ${
                        settleMethod === id
                          ? 'bg-blue-600 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                {settleMethod === 'cash' && (
                  <div className="space-y-2 rounded-lg bg-white border p-2.5">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-bold">Uang Diberikan (Cash)</Label>
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
                        onClick={() => setCashInput(String(remaining))}
                      >
                        Uang Pas ({formatRp(remaining)})
                      </Button>
                    </div>
                    <Input
                      type="number"
                      min={0}
                      value={cashInput}
                      onChange={(e) => setCashInput(e.target.value)}
                      placeholder="Masukkan nominal uang diterima..."
                    />
                    <div className="flex justify-between text-xs font-bold">
                      <span>Kembalian:</span>
                      {cashNum < remaining ? (
                        <span className="text-rose-600">
                          Kurang {formatRp(remaining - cashNum)}
                        </span>
                      ) : (
                        <span className="text-emerald-700">{formatRp(cashChange)}</span>
                      )}
                    </div>
                  </div>
                )}

                <Button
                  type="button"
                  size="sm"
                  disabled={!cashReady}
                  variant={settlementConfirmed ? 'default' : 'outline'}
                  className={
                    settlementConfirmed
                      ? 'w-full bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'w-full border-amber-500 text-amber-900 bg-white'
                  }
                  onClick={() => setSettlementConfirmed(true)}
                >
                  {settlementConfirmed ? (
                    <>
                      <CheckCircle2 className="h-4 w-4 mr-1.5" />
                      Pelunasan {formatRp(remaining)} ({settleMethod.toUpperCase()}) Diterima
                    </>
                  ) : (
                    `Konfirmasi Pelunasan ${formatRp(remaining)} (${settleMethod.toUpperCase()})`
                  )}
                </Button>
              </div>
            )}
          </div>

          {/* Mandatory Verification Checkbox */}
          <label className="flex items-start gap-2.5 rounded-xl border bg-white p-3 cursor-pointer">
            <Checkbox
              checked={identityChecked}
              onCheckedChange={(v) => setIdentityChecked(Boolean(v))}
              className="mt-0.5"
            />
            <span className="text-xs font-semibold text-slate-800 leading-relaxed">
              Saya sudah mencocokkan Kode Order <b>{code}</b>, 4 digit akhir HP (<b>••{last4}</b>),
              lokasi <b>{order.rack_location || 'Rak Bawah'}</b>, dan jumlah <b>{finalPcs} pcs</b>.
            </span>
          </label>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            type="button"
            disabled={!canCompleteHandover || saving}
            className="bg-green-600 hover:bg-green-700 text-white"
            onClick={async () => {
              if (!canCompleteHandover) return;
              setSaving(true);
              try {
                await onConfirmHandover(
                  order,
                  needsSettlement
                    ? {
                        paymentMethod: settleMethod,
                        cashReceived: settleMethod === 'cash' ? cashNum : undefined,
                      }
                    : undefined
                );
                onOpenChange(false);
              } finally {
                setSaving(false);
              }
            }}
          >
            {!canCompleteHandover ? (
              <>
                <Lock className="h-4 w-4 mr-1.5" />
                {needsSettlement && !settlementConfirmed
                  ? 'Selesaikan Pelunasan Dulu'
                  : 'Centang Verifikasi Dulu'}
              </>
            ) : saving ? (
              'Memproses...'
            ) : (
              'Konfirmasi Diambil / Selesai Penuh'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/* -------------------------------------------------------------------------- */
/* 5. Modal Ajukan Batal / Revisi Berat (Pengganti DELETE untuk Kasir)        */
/* -------------------------------------------------------------------------- */
interface RevisionRequestModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: LaundryOrder88 | null;
  onSubmit: (
    order: LaundryOrder88,
    payload: {
      type: 'cancel' | 'weight_revision';
      reason: string;
      proposedWeightKg?: number;
      proposedTotal?: number;
    }
  ) => Promise<void>;
}

export const RevisionRequestModal: React.FC<RevisionRequestModalProps> = ({
  open,
  onOpenChange,
  order,
  onSubmit,
}) => {
  const [reqType, setReqType] = useState<'cancel' | 'weight_revision'>('cancel');
  const [reason, setReason] = useState('');
  const [proposedWeight, setProposedWeight] = useState('');
  const [proposedTotal, setProposedTotal] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setReqType('cancel');
      setReason('');
      setProposedWeight('');
      setProposedTotal('');
    }
  }, [open, order]);

  if (!order) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-amber-800">
            <AlertTriangle className="h-5 w-5" />
            Ajukan Batal / Revisi Order
          </DialogTitle>
          <DialogDescription>
            Order <b>{getOrderDisplayCode(order)}</b> • {order.customer_name}. Kasir tidak dapat
            menghapus transaksi langsung; pengajuan ini akan menunggu persetujuan{' '}
            <b>Manager / Owner</b>.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setReqType('cancel')}
              className={`rounded-lg border py-2 text-xs font-bold ${
                reqType === 'cancel'
                  ? 'bg-rose-600 text-white border-rose-700'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              Ajukan Pembatalan
            </button>
            <button
              type="button"
              onClick={() => setReqType('weight_revision')}
              className={`rounded-lg border py-2 text-xs font-bold ${
                reqType === 'weight_revision'
                  ? 'bg-amber-600 text-white border-amber-700'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              Ajukan Revisi Berat
            </button>
          </div>

          {reqType === 'weight_revision' && (
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">Berat Baru (kg)</Label>
                <Input
                  type="number"
                  step="0.5"
                  value={proposedWeight}
                  onChange={(e) => setProposedWeight(e.target.value)}
                  placeholder="Contoh: 6.5"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Usulan Total Baru (Rp)</Label>
                <Input
                  type="number"
                  value={proposedTotal}
                  onChange={(e) => setProposedTotal(e.target.value)}
                  placeholder={String(order.total_amount)}
                />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="revision-reason" className="text-xs font-bold">
              Alasan Wajib *
            </Label>
            <Textarea
              id="revision-reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Jelaskan alasan pembatalan atau revisi berat secara jelas..."
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            type="button"
            disabled={!reason.trim() || saving}
            className="bg-amber-600 hover:bg-amber-700 text-white"
            onClick={async () => {
              if (!reason.trim()) return;
              setSaving(true);
              try {
                await onSubmit(order, {
                  type: reqType,
                  reason: reason.trim(),
                  proposedWeightKg: proposedWeight ? Number(proposedWeight) : undefined,
                  proposedTotal: proposedTotal ? Number(proposedTotal) : undefined,
                });
                onOpenChange(false);
              } finally {
                setSaving(false);
              }
            }}
          >
            {saving ? 'Mengirim...' : 'Kirim Pengajuan ke Manager/Owner'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
