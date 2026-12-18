import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Building2,
  Check,
  CreditCard,
  Edit2,
  Plus,
  QrCode,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { authService } from '@/services/authService';
import { useOrderFormConfig } from '@/hooks/useOrderFormConfig';
import {
  DEFAULT_ORDER_FORM_CONFIG,
  getBranchCodeByStore,
  type OrderFormConfig88,
  type PaymentMethodOption88,
} from '@/types/laundryPro88';
import type { StoreWithOwnershipInfo } from '@/types/multi-tenant';

interface OrderFormSettingsCardProps {
  store: StoreWithOwnershipInfo;
}

const BUCKET_LABELS: Record<'cash' | 'qris' | 'edc' | 'transfer', string> = {
  cash: 'Cash (Tunai Laci)',
  qris: 'QRIS / E-Wallet',
  edc: 'EDC / Kartu Debit',
  transfer: 'Transfer Bank',
};

function slugifyId(label: string): string {
  return (
    label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || `method_${Date.now()}`
  );
}

export const OrderFormSettingsCard: React.FC<OrderFormSettingsCardProps> = ({ store }) => {
  const { config, invalidate } = useOrderFormConfig(store.store_id);
  const [draft, setDraft] = useState<OrderFormConfig88>(config);
  const [saving, setSaving] = useState(false);

  // Add inputs
  const [newPerfume, setNewPerfume] = useState('');
  const [newCondition, setNewCondition] = useState('');
  const [newPayLabel, setNewPayLabel] = useState('');
  const [newPayBucket, setNewPayBucket] = useState<'cash' | 'qris' | 'edc' | 'transfer'>('qris');

  // Inline edit state
  const [editingPerfumeIdx, setEditingPerfumeIdx] = useState<number | null>(null);
  const [editingPerfumeVal, setEditingPerfumeVal] = useState('');
  const [editingCondIdx, setEditingCondIdx] = useState<number | null>(null);
  const [editingCondVal, setEditingCondVal] = useState('');
  const [editingPayId, setEditingPayId] = useState<string | null>(null);
  const [editingPayLabel, setEditingPayLabel] = useState('');

  useEffect(() => {
    setDraft(config);
    setEditingPerfumeIdx(null);
    setEditingCondIdx(null);
    setEditingPayId(null);
  }, [config, store.store_id]);

  const branchCode = getBranchCodeByStore(store.store_id, store.store_name);

  // --- Perfumes ---
  const handleAddPerfume = () => {
    const val = newPerfume.trim();
    if (!val) return;
    if (draft.perfumes.some((p) => p.toLowerCase() === val.toLowerCase())) {
      toast.error('Parfum tersebut sudah ada dalam daftar.');
      return;
    }
    setDraft((prev) => ({ ...prev, perfumes: [...prev.perfumes, val] }));
    setNewPerfume('');
  };

  const handleSavePerfumeEdit = (idx: number) => {
    const val = editingPerfumeVal.trim();
    if (!val) return;
    setDraft((prev) => ({
      ...prev,
      perfumes: prev.perfumes.map((p, i) => (i === idx ? val : p)),
    }));
    setEditingPerfumeIdx(null);
  };

  const handleDeletePerfume = (idx: number) => {
    if (draft.perfumes.length <= 1) {
      toast.error('Minimal harus ada 1 pilihan parfum.');
      return;
    }
    setDraft((prev) => ({
      ...prev,
      perfumes: prev.perfumes.filter((_, i) => i !== idx),
    }));
  };

  // --- Condition Presets ---
  const handleAddCondition = () => {
    const val = newCondition.trim();
    if (!val) return;
    if (draft.condition_presets.some((c) => c.toLowerCase() === val.toLowerCase())) {
      toast.error('Preset tag catatan tersebut sudah ada.');
      return;
    }
    setDraft((prev) => ({ ...prev, condition_presets: [...prev.condition_presets, val] }));
    setNewCondition('');
  };

  const handleSaveCondEdit = (idx: number) => {
    const val = editingCondVal.trim();
    if (!val) return;
    setDraft((prev) => ({
      ...prev,
      condition_presets: prev.condition_presets.map((c, i) => (i === idx ? val : c)),
    }));
    setEditingCondIdx(null);
  };

  const handleDeleteCondition = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      condition_presets: prev.condition_presets.filter((_, i) => i !== idx),
    }));
  };

  // --- Payment Methods ---
  const handleAddPaymentMethod = () => {
    const label = newPayLabel.trim();
    if (!label) return;
    const id = slugifyId(label);
    if (
      draft.payment_methods.some(
        (m) => m.id === id || m.label.toLowerCase() === label.toLowerCase()
      )
    ) {
      toast.error('Metode pembayaran dengan nama tersebut sudah ada.');
      return;
    }
    const nextOption: PaymentMethodOption88 = {
      id,
      label,
      is_active: true,
      is_cash: newPayBucket === 'cash',
      ledger_bucket: newPayBucket,
    };
    setDraft((prev) => ({
      ...prev,
      payment_methods: [...prev.payment_methods, nextOption],
    }));
    setNewPayLabel('');
  };

  const handleTogglePaymentMethod = (id: string, checked: boolean) => {
    const activeCount = draft.payment_methods.filter((m) => m.is_active).length;
    if (!checked && activeCount <= 1) {
      toast.error('Minimal harus ada 1 metode pembayaran yang aktif di kasir.');
      return;
    }
    setDraft((prev) => ({
      ...prev,
      payment_methods: prev.payment_methods.map((m) =>
        m.id === id ? { ...m, is_active: checked } : m
      ),
    }));
  };

  const handleSavePayEdit = (id: string) => {
    const label = editingPayLabel.trim();
    if (!label) return;
    setDraft((prev) => ({
      ...prev,
      payment_methods: prev.payment_methods.map((m) => (m.id === id ? { ...m, label } : m)),
    }));
    setEditingPayId(null);
  };

  const handleDeletePaymentMethod = (id: string) => {
    const remaining = draft.payment_methods.filter((m) => m.id !== id);
    if (remaining.filter((m) => m.is_active).length === 0) {
      toast.error('Minimal harus ada 1 metode pembayaran aktif.');
      return;
    }
    setDraft((prev) => ({ ...prev, payment_methods: remaining }));
  };

  const handleSave = async (applyAll: boolean) => {
    if (draft.perfumes.length === 0) {
      toast.error('Daftar parfum tidak boleh kosong.');
      return;
    }
    if (draft.payment_methods.filter((m) => m.is_active).length === 0) {
      toast.error('Minimal 1 metode pembayaran harus aktif.');
      return;
    }

    setSaving(true);
    try {
      await authService.setStoreOrderFormConfig(store.store_id, draft, applyAll);
      invalidate();
      toast.success(
        applyAll
          ? 'Pengaturan Form Order diterapkan ke SEMUA cabang & langsung aktif di kasir!'
          : `Pengaturan Form Order cabang ${branchCode} tersimpan & langsung aktif di kasir!`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan form order');
    } finally {
      setSaving(false);
    }
  };

  const getPayIcon = (bucket: PaymentMethodOption88['ledger_bucket']) => {
    if (bucket === 'cash') return Banknote;
    if (bucket === 'qris') return QrCode;
    if (bucket === 'edc') return CreditCard;
    return Building2;
  };

  return (
    <div className="space-y-5">
      {/* Top Action Strip */}
      <Card className="border-blue-200 bg-blue-50/50 rounded-2xl">
        <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">
              Pengaturan Form Order Dinamis — {store.store_name} ({branchCode})
            </h2>
            <p className="text-xs text-slate-600">
              Kelola pilihan Parfum, Preset Catatan Kondisi Awal, dan Metode Pembayaran yang tampil
              di layar Kasir (/pos).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDraft(DEFAULT_ORDER_FORM_CONFIG);
                toast.info('Opsi dikembalikan ke default. Klik Simpan untuk menerapkan.');
              }}
              className="h-11 bg-white text-xs font-bold"
            >
              <RotateCcw className="h-4 w-4 mr-1.5" />
              Reset Default
            </Button>
            <Button
              type="button"
              disabled={saving}
              variant="outline"
              onClick={() => void handleSave(false)}
              className="h-11 bg-white border-blue-300 text-blue-800 font-bold text-xs"
            >
              <Save className="h-4 w-4 mr-1.5" />
              Simpan Cabang {branchCode}
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={() => void handleSave(true)}
              className="h-11 bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-xs rounded-xl"
            >
              <Save className="h-4 w-4 mr-1.5" />
              {saving ? 'Menyimpan...' : 'Simpan & Terapkan ke Semua Cabang'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 1. DAFTAR PARFUM */}
        <Card className="border-slate-200 rounded-2xl">
          <CardHeader className="pb-3 border-b bg-purple-50/40">
            <CardTitle className="text-base font-extrabold flex items-center gap-2 text-purple-950">
              <Sparkles className="h-5 w-5 text-purple-600" />
              Daftar Parfum ({draft.perfumes.length})
            </CardTitle>
            <CardDescription>
              Pilihan parfum yang bisa dipilih kasir saat input pesanan baru.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4 space-y-3">
            <div className="flex gap-2">
              <Input
                value={newPerfume}
                onChange={(e) => setNewPerfume(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddPerfume();
                  }
                }}
                placeholder="Tambah parfum baru (misal: Lily White)..."
                className="h-11"
              />
              <Button
                type="button"
                onClick={handleAddPerfume}
                className="h-11 px-4 bg-purple-600 hover:bg-purple-700 text-white font-bold shrink-0"
              >
                <Plus className="h-4 w-4 mr-1" />
                Tambah
              </Button>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {draft.perfumes.map((item, idx) => (
                <div
                  key={`${item}-${idx}`}
                  className="rounded-xl border bg-slate-50 px-3 py-2 flex items-center justify-between gap-2"
                >
                  {editingPerfumeIdx === idx ? (
                    <div className="flex-1 flex items-center gap-1.5">
                      <Input
                        value={editingPerfumeVal}
                        onChange={(e) => setEditingPerfumeVal(e.target.value)}
                        className="h-9 bg-white text-sm"
                        autoFocus
                      />
                      <Button
                        type="button"
                        size="icon"
                        className="h-9 w-9 bg-emerald-600 hover:bg-emerald-700 text-white"
                        onClick={() => handleSavePerfumeEdit(idx)}
                      >
                        <Check className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-9 w-9"
                        onClick={() => setEditingPerfumeIdx(null)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ) : (
                    <>
                      <span className="text-sm font-bold text-slate-800 truncate">{item}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-blue-700 hover:bg-blue-50"
                          onClick={() => {
                            setEditingPerfumeIdx(idx);
                            setEditingPerfumeVal(item);
                          }}
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-rose-600 hover:bg-rose-50"
                          onClick={() => handleDeletePerfume(idx)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* 2. PRESET TAG CATATAN KONDISI AWAL */}
        <Card className="border-slate-200 rounded-2xl">
          <CardHeader className="pb-3 border-b bg-amber-50/40">
            <CardTitle className="text-base font-extrabold flex items-center gap-2 text-amber-950">
              <AlertTriangle className="h-5 w-5 text-amber-600" />
              Preset Tag Catatan Kondisi Awal ({draft.condition_presets.length})
            </CardTitle>
            <CardDescription>
              Checklist cepat kondisi pakaian (noda, luntur, robek, dll.) di form kasir.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-4 space-y-3">
            <div className="flex gap-2">
              <Input
                value={newCondition}
                onChange={(e) => setNewCondition(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCondition();
                  }
                }}
                placeholder="Tambah preset kondisi (misal: Ada Bau Apek)..."
                className="h-11"
              />
              <Button
                type="button"
                onClick={handleAddCondition}
                className="h-11 px-4 bg-amber-600 hover:bg-amber-700 text-white font-bold shrink-0"
              >
                <Plus className="h-4 w-4 mr-1" />
                Tambah
              </Button>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {draft.condition_presets.map((item, idx) => (
                <div
                  key={`${item}-${idx}`}
                  className="rounded-xl border bg-slate-50 px-3 py-2 flex items-center justify-between gap-2"
                >
                  {editingCondIdx === idx ? (
                    <div className="flex-1 flex items-center gap-1.5">
                      <Input
                        value={editingCondVal}
                        onChange={(e) => setEditingCondVal(e.target.value)}
                        className="h-9 bg-white text-sm"
                        autoFocus
                      />
                      <Button
                        type="button"
                        size="icon"
                        className="h-9 w-9 bg-emerald-600 hover:bg-emerald-700 text-white"
                        onClick={() => handleSaveCondEdit(idx)}
                      >
                        <Check className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-9 w-9"
                        onClick={() => setEditingCondIdx(null)}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ) : (
                    <>
                      <span className="text-sm font-bold text-slate-800 truncate">{item}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-blue-700 hover:bg-blue-50"
                          onClick={() => {
                            setEditingCondIdx(idx);
                            setEditingCondVal(item);
                          }}
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-rose-600 hover:bg-rose-50"
                          onClick={() => handleDeleteCondition(idx)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 3. METODE PEMBAYARAN (AKTIF/NONAKTIF & TAMBAH BARU) */}
      <Card className="border-slate-200 rounded-2xl">
        <CardHeader className="pb-3 border-b bg-emerald-50/40">
          <CardTitle className="text-base font-extrabold flex items-center gap-2 text-emerald-950">
            <Wallet className="h-5 w-5 text-emerald-600" />
            Metode Pembayaran ({draft.payment_methods.filter((m) => m.is_active).length} Aktif)
          </CardTitle>
          <CardDescription>
            Aktifkan/nonaktifkan metode pembayaran yang tampil di kasir atau tambahkan metode baru
            (seperti E-Wallet, Debit BCA, GoPay, dll.).
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end rounded-xl border bg-slate-50 p-3">
            <div className="sm:col-span-5 space-y-1">
              <Label className="text-xs font-bold">Nama Metode Pembayaran Baru</Label>
              <Input
                value={newPayLabel}
                onChange={(e) => setNewPayLabel(e.target.value)}
                placeholder="Contoh: E-Wallet / Debit BCA"
                className="h-11 bg-white"
              />
            </div>
            <div className="sm:col-span-4 space-y-1">
              <Label className="text-xs font-bold">Masuk Rekap Pendapatan</Label>
              <Select
                value={newPayBucket}
                onValueChange={(v) => setNewPayBucket(v as typeof newPayBucket)}
              >
                <SelectTrigger className="h-11 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="qris">QRIS / E-Wallet</SelectItem>
                  <SelectItem value="edc">EDC / Kartu Debit</SelectItem>
                  <SelectItem value="transfer">Transfer Bank</SelectItem>
                  <SelectItem value="cash">Cash (Tunai Laci)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="sm:col-span-3">
              <Button
                type="button"
                onClick={handleAddPaymentMethod}
                className="w-full h-11 bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              >
                <Plus className="h-4 w-4 mr-1" />
                Tambah Metode
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {draft.payment_methods.map((method) => {
              const Icon = getPayIcon(method.ledger_bucket);
              const isCoreCash = method.id === 'cash';
              return (
                <div
                  key={method.id}
                  className={`rounded-xl border-2 p-3 flex items-center justify-between gap-3 transition-all ${
                    method.is_active
                      ? 'border-emerald-200 bg-white'
                      : 'border-slate-200 bg-slate-50 opacity-70'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="h-10 w-10 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                      <Icon className="h-5 w-5" />
                    </div>
                    {editingPayId === method.id ? (
                      <div className="flex items-center gap-1.5 flex-1">
                        <Input
                          value={editingPayLabel}
                          onChange={(e) => setEditingPayLabel(e.target.value)}
                          className="h-9 text-sm"
                          autoFocus
                        />
                        <Button
                          type="button"
                          size="icon"
                          className="h-9 w-9 bg-emerald-600 text-white"
                          onClick={() => handleSavePayEdit(method.id)}
                        >
                          <Check className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-9 w-9"
                          onClick={() => setEditingPayId(null)}
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    ) : (
                      <div className="min-w-0">
                        <p className="font-extrabold text-sm text-slate-900 truncate">
                          {method.label}
                        </p>
                        <Badge variant="outline" className="text-[10px] mt-0.5">
                          Rekap: {BUCKET_LABELS[method.ledger_bucket]}
                        </Badge>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Switch
                      checked={method.is_active}
                      onCheckedChange={(checked) => handleTogglePaymentMethod(method.id, checked)}
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-blue-700"
                      onClick={() => {
                        setEditingPayId(method.id);
                        setEditingPayLabel(method.label);
                      }}
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </Button>
                    {!isCoreCash && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 text-rose-600"
                        onClick={() => handleDeletePaymentMethod(method.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
