import React, { useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Droplets,
  Eye,
  Flame,
  Lock,
  MoreHorizontal,
  Receipt,
  Shield,
  ShoppingBag,
  Trash2,
  Upload,
  User,
  Users,
  Wallet,
  Wifi,
  Wrench,
  Zap,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { compressImageFile } from '@/utils/imageCompression';
import { OPEX_QUICK_CHIPS } from '@/types/warehouse';
import {
  EXPENSE_FUNDING_LABELS,
  formatRp,
  getExpenseCategoryDisplay,
  type ExpenseCategory88,
  type ExpenseFundingSource,
  type ExpenseRecord88,
} from '@/types/laundryPro88';

interface KasirExpenseModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  storeId: string;
  storeName: string;
  cashierId?: string;
  cashierName: string;
  onExpenseAdded?: () => void;
}

const renderChipIcon = (key: string) => {
  switch (key) {
    case 'zap':
      return <Zap className="h-4 w-4 shrink-0" />;
    case 'flame':
      return <Flame className="h-4 w-4 shrink-0" />;
    case 'droplets':
      return <Droplets className="h-4 w-4 shrink-0" />;
    case 'wifi':
      return <Wifi className="h-4 w-4 shrink-0" />;
    case 'shield':
      return <Shield className="h-4 w-4 shrink-0" />;
    case 'wrench':
      return <Wrench className="h-4 w-4 shrink-0" />;
    case 'users':
      return <Users className="h-4 w-4 shrink-0" />;
    case 'shopping':
      return <ShoppingBag className="h-4 w-4 shrink-0" />;
    case 'wallet':
      return <Wallet className="h-4 w-4 shrink-0" />;
    default:
      return <MoreHorizontal className="h-4 w-4 shrink-0" />;
  }
};

const getTodayDateStr = () => {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

export const KasirExpenseModal: React.FC<KasirExpenseModalProps> = ({
  open,
  onOpenChange,
  storeId,
  storeName,
  cashierId,
  cashierName,
  onExpenseAdded,
}) => {
  const { actionPermissions } = useAuth();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [expenseDate, setExpenseDate] = useState<string>(getTodayDateStr);
  const [selectedChipLabel, setSelectedChipLabel] = useState<string>('Token Listrik');
  const [category, setCategory] = useState<ExpenseCategory88>('electricity');
  const [customCategory, setCustomCategory] = useState<string>('');
  const [employeeName, setEmployeeName] = useState<string>('');
  const [amountInput, setAmountInput] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [fundingSource, setFundingSource] = useState<ExpenseFundingSource>('cash_drawer');
  const [receiptPhotoUrl, setReceiptPhotoUrl] = useState<string>('');
  const [photoCompressionInfo, setPhotoCompressionInfo] = useState<string>('');
  const [compressing, setCompressing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);

  const todayStr = getTodayDateStr();

  // Fetch active employees for quick-pick when recording Kasbon
  const { data: staffSuggestions = [] } = useQuery({
    queryKey: ['kasbon-staff-suggestions', storeId],
    enabled: open && category === 'kasbon',
    queryFn: async (): Promise<string[]> => {
      try {
        const { data } = await supabase
          .from('users')
          .select('full_name, store_id, is_active')
          .eq('is_active', true);
        const rows = (data || []) as Array<{ full_name?: string | null; store_id?: string | null }>;
        const branchFirst = rows
          .filter((r) => r.full_name && (!storeId || r.store_id === storeId))
          .map((r) => r.full_name!.trim());
        const fallbackAll = rows.filter((r) => r.full_name).map((r) => r.full_name!.trim());
        return Array.from(new Set(branchFirst.length > 0 ? branchFirst : fallbackAll));
      } catch {
        return [];
      }
    },
  });

  const { data: todayExpenses = [], refetch } = useQuery({
    queryKey: ['kasir-today-expenses', storeId, todayStr],
    enabled: open && !!storeId,
    queryFn: async (): Promise<ExpenseRecord88[]> => {
      const { data, error } = await (supabase as any)
        .from('expenses')
        .select('*')
        .eq('store_id', storeId)
        .eq('expense_date', todayStr)
        .neq('status', 'VOIDED')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as ExpenseRecord88[];
    },
  });

  const cashDrawerTotalToday = useMemo(
    () =>
      todayExpenses
        .filter((e) => (e.funding_source || 'cash_drawer') === 'cash_drawer')
        .reduce((sum, e) => sum + Number(e.amount || 0), 0),
    [todayExpenses]
  );

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Foto nota harus berupa gambar (JPG/PNG/WebP).');
      return;
    }

    setCompressing(true);
    try {
      const compressed = await compressImageFile(file, {
        maxSizeKB: 200,
        maxWidth: 1200,
        maxHeight: 1600,
        mimeType: 'image/jpeg',
      });
      setReceiptPhotoUrl(compressed.dataUrl);
      setPhotoCompressionInfo(
        `${compressed.originalSizeKB}KB → ${compressed.compressedSizeKB}KB (≤ 200KB)`
      );
      toast.success(`Foto nota dikompresi menjadi ${compressed.compressedSizeKB}KB.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memproses foto nota');
    } finally {
      setCompressing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const resetForm = () => {
    setExpenseDate(getTodayDateStr());
    setSelectedChipLabel('Token Listrik');
    setCategory('electricity');
    setCustomCategory('');
    setEmployeeName('');
    setAmountInput('');
    setDescription('');
    setFundingSource('cash_drawer');
    setReceiptPhotoUrl('');
    setPhotoCompressionInfo('');
  };

  const amount = Math.max(0, Number(amountInput) || 0);
  const needsCustomCat = selectedChipLabel === 'Lainnya';
  const needsEmployee = selectedChipLabel === 'Kasbon';
  const customCatValid = !needsCustomCat || customCategory.trim().length > 0;
  const employeeValid = !needsEmployee || employeeName.trim().length > 0;
  const maxExpenseNoPhoto = actionPermissions.max_expense_amount;
  const requiresReceiptPhoto =
    maxExpenseNoPhoto !== null && amount > maxExpenseNoPhoto && !receiptPhotoUrl;

  // Photo is optional unless amount exceeds max_expense_amount (Option 1)
  const canSubmit =
    !saving &&
    !compressing &&
    !!expenseDate &&
    amount > 0 &&
    description.trim().length > 0 &&
    customCatValid &&
    employeeValid &&
    !requiresReceiptPhoto;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) {
      if (!customCatValid) {
        toast.error('Ketik nama kategori custom untuk pilihan Lainnya.');
      } else if (!employeeValid) {
        toast.error('Isi nama karyawan yang melakukan Kasbon.');
      } else if (requiresReceiptPhoto && maxExpenseNoPhoto !== null) {
        toast.error(
          `Pengeluaran di atas ${formatRp(maxExpenseNoPhoto)} wajib melampirkan foto nota/struk.`
        );
      } else {
        toast.error('Lengkapi tanggal, nominal, dan catatan pengeluaran.');
      }
      return;
    }

    setSaving(true);
    try {
      const resolvedOpexCat = needsCustomCat ? customCategory.trim() : selectedChipLabel;
      const fundingChannel = fundingSource === 'cash_drawer' ? 'LACI_KASIR' : 'PUSAT_TRANSFER';
      const { error } = await (supabase as any).from('expenses').insert({
        store_id: storeId,
        expense_date: expenseDate,
        category,
        custom_category: category === 'other' ? resolvedOpexCat : null,
        employee_name: needsEmployee ? employeeName.trim() : null,
        amount,
        description: description.trim(),
        funding_source: fundingSource,
        funding_channel: fundingChannel,
        expense_group: 'OPEX',
        opex_category: resolvedOpexCat,
        period_month: expenseDate.slice(0, 7),
        status: 'ACTIVE',
        receipt_photo_url: receiptPhotoUrl || null,
        recorded_by_user_id: cashierId || null,
        recorded_by_name: cashierName,
      });

      if (error) throw error;

      const labelDisplay = needsEmployee
        ? `Kasbon (${employeeName.trim()})`
        : resolvedOpexCat ||
          getExpenseCategoryDisplay({
            category,
            custom_category: category === 'other' ? resolvedOpexCat : null,
            employee_name: needsEmployee ? employeeName.trim() : null,
          });

      toast.success(
        fundingSource === 'cash_drawer'
          ? `${labelDisplay} ${formatRp(amount)} (Laci Kasir) tersimpan & memotong Target Cash Tutup Shift!`
          : `${labelDisplay} ${formatRp(amount)} (Dana Owner) berhasil dicatat.`
      );

      resetForm();
      queryClient.invalidateQueries({ queryKey: ['kasir-today-expenses'] });
      queryClient.invalidateQueries({ queryKey: ['shift-cash-expenses'] });
      queryClient.invalidateQueries({ queryKey: ['financial-report'] });
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
      void refetch();
      onExpenseAdded?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan pengeluaran');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl">
              <Receipt className="h-6 w-6 text-rose-600" />
              Catat Pengeluaran Operasional
            </DialogTitle>
            <DialogDescription>
              {storeName} • Petugas: <b>{cashierName}</b>. Foto nota bersifat opsional (otomatis dikompresi ≤ 200KB jika dilampirkan).
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4 py-1">
            {/* Date & Amount */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="exp-date" className="font-bold text-sm">
                  Tanggal *
                </Label>
                <Input
                  id="exp-date"
                  type="date"
                  value={expenseDate}
                  onChange={(e) => setExpenseDate(e.target.value)}
                  className="h-12 text-base"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="exp-amount" className="font-bold text-sm">
                  Nominal (Rp) *
                </Label>
                <Input
                  id="exp-amount"
                  type="number"
                  min={500}
                  step={500}
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="Contoh: 45000"
                  className="h-12 text-lg font-extrabold"
                  required
                />
              </div>
            </div>

            {/* Category 1-Tap Icon Chips (OPEX Cabang & Kasbon) */}
            <div className="space-y-2">
              <Label className="font-bold text-sm">Kategori Pengeluaran (Ketuk Cepat) *</Label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {OPEX_QUICK_CHIPS.map((chip) => {
                  const active = selectedChipLabel === chip.label;
                  return (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => {
                        setSelectedChipLabel(chip.label);
                        setCategory(chip.dbCategory as ExpenseCategory88);
                      }}
                      className={`min-h-[48px] rounded-xl border-2 px-3 py-2 text-xs sm:text-sm font-extrabold flex items-center gap-2 text-left transition-all ${
                        active
                          ? chip.label === 'Kasbon'
                            ? 'bg-purple-600 text-white border-purple-700 shadow-sm'
                            : 'bg-rose-600 text-white border-rose-700 shadow-sm'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {renderChipIcon(chip.iconKey)}
                      <span className="leading-tight">{chip.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Conditional: Custom Category Input when "Lainnya" selected */}
              {needsCustomCat && (
                <div className="rounded-xl border-2 border-amber-300 bg-amber-50/70 p-3 space-y-1.5">
                  <Label htmlFor="exp-custom-cat" className="font-bold text-xs text-amber-950">
                    Nama Kategori Custom (Wajib untuk Lainnya) *
                  </Label>
                  <Input
                    id="exp-custom-cat"
                    value={customCategory}
                    onChange={(e) => setCustomCategory(e.target.value)}
                    placeholder="Contoh: Lakban, Hanger, Servis Mesin, Air Galon"
                    className="h-11 bg-white font-semibold"
                    required
                  />
                </div>
              )}

              {/* Conditional: Employee Name Input when "Kasbon" selected */}
              {needsEmployee && (
                <div className="rounded-xl border-2 border-purple-300 bg-purple-50/70 p-3 space-y-2">
                  <Label
                    htmlFor="exp-kasbon-emp"
                    className="font-bold text-xs text-purple-950 flex items-center gap-1.5"
                  >
                    <User className="h-4 w-4 text-purple-700" />
                    Nama Karyawan / Yang Kasbon *
                  </Label>
                  <Input
                    id="exp-kasbon-emp"
                    value={employeeName}
                    onChange={(e) => setEmployeeName(e.target.value)}
                    placeholder="Ketik nama karyawan atau pilih dari daftar di bawah..."
                    className="h-11 bg-white font-semibold"
                    required
                  />
                  {staffSuggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {staffSuggestions.map((name) => (
                        <button
                          key={name}
                          type="button"
                          onClick={() => setEmployeeName(name)}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition-colors ${
                            employeeName === name
                              ? 'bg-purple-600 text-white border-purple-700'
                              : 'bg-white text-purple-900 border-purple-200 hover:bg-purple-100'
                          }`}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Funding Source */}
            <div className="space-y-1.5">
              <Label className="font-bold text-sm flex items-center gap-1.5">
                <Wallet className="h-4 w-4 text-blue-600" />
                Sumber Dana *
              </Label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setFundingSource('cash_drawer')}
                  className={`min-h-[58px] rounded-xl border-2 p-3 text-left transition-all ${
                    fundingSource === 'cash_drawer'
                      ? 'border-amber-500 bg-amber-50 text-amber-950 shadow-sm'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <p className="font-extrabold text-sm">Laci Kasir (Uang Tunai Outlet)</p>
                  <p className="text-[11px] opacity-80">
                    Otomatis memotong Target Cash Fisik saat Tutup Shift
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setFundingSource('owner_transfer')}
                  className={`min-h-[58px] rounded-xl border-2 p-3 text-left transition-all ${
                    fundingSource === 'owner_transfer'
                      ? 'border-blue-600 bg-blue-50 text-blue-950 shadow-sm'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <p className="font-extrabold text-sm">Transfer / Dana Owner</p>
                  <p className="text-[11px] opacity-80">
                    Dibayar langsung oleh Owner (tidak memotong laci kasir)
                  </p>
                </button>
              </div>
            </div>

            {/* Description / Notes */}
            <div className="space-y-1.5">
              <Label htmlFor="exp-desc" className="font-bold text-sm">
                Catatan / Keterangan *
              </Label>
              <Textarea
                id="exp-desc"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  needsEmployee
                    ? 'Contoh: Kasbon kebutuhan mendesak, dipotong gaji akhir bulan'
                    : 'Contoh: Beli gas LPG 12kg untuk mesin dryer #1'
                }
                required
              />
            </div>

            {/* Receipt Photo Upload (Optional by default; REQUIRED if amount > max_expense_amount per Option 1) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-1.5">
                <Label className="font-bold text-sm flex items-center gap-1.5 text-slate-700">
                  <Camera className="h-4 w-4 text-slate-600" />
                  {maxExpenseNoPhoto !== null && amount > maxExpenseNoPhoto
                    ? 'Foto Nota / Struk Pembelian (WAJIB *)'
                    : 'Foto Nota / Struk Pembelian (Opsional)'}
                </Label>
                {photoCompressionInfo && (
                  <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-300 text-[11px]">
                    {photoCompressionInfo}
                  </Badge>
                )}
              </div>
              {requiresReceiptPhoto && maxExpenseNoPhoto !== null && (
                <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-2.5 text-xs font-bold text-amber-950">
                  Nominal di atas batas {formatRp(maxExpenseNoPhoto)} — wajib melampirkan foto nota/struk sebelum menyimpan.
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={handlePhotoSelect}
              />

              {receiptPhotoUrl ? (
                <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50/40 p-3 flex items-center gap-3">
                  <img
                    src={receiptPhotoUrl}
                    alt="Preview Nota"
                    className="h-20 w-20 rounded-lg object-cover border bg-white cursor-pointer"
                    onClick={() => setPreviewPhoto(receiptPhotoUrl)}
                  />
                  <div className="flex-1 space-y-1">
                    <p className="text-sm font-bold text-emerald-900 flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      Foto Nota Terlampir
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => fileInputRef.current?.click()}
                        className="h-9 text-xs font-bold"
                      >
                        <Upload className="h-3.5 w-3.5 mr-1" />
                        Ganti Foto
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setPreviewPhoto(receiptPhotoUrl)}
                        className="h-9 text-xs font-bold"
                      >
                        <Eye className="h-3.5 w-3.5 mr-1" />
                        Lihat Besar
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setReceiptPhotoUrl('');
                          setPhotoCompressionInfo('');
                        }}
                        className="h-9 text-xs text-rose-700 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5 mr-1" />
                        Hapus
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={compressing}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full min-h-[78px] rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 hover:bg-slate-100 p-3.5 flex flex-col items-center justify-center gap-1 text-slate-700 transition-colors"
                >
                  <Camera className="h-6 w-6 text-slate-500" />
                  <span className="text-sm font-bold">
                    {compressing ? 'Mengompresi foto nota...' : 'Lampirkan Foto Nota (Opsional)'}
                  </span>
                  <span className="text-xs text-slate-500">
                    Bisa langsung disimpan tanpa nota jika tidak ada struk (otomatis dikompresi ≤ 200KB)
                  </span>
                </button>
              )}
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
              <Lock className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
              <span>
                <b>Aturan Kontrol Kasir:</b> Pengeluaran yang sudah tersimpan terkunci bagi Kasir.
                Jika terjadi salah input, hubungi <b>Owner / Manager</b> untuk koreksi.
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="h-12 px-4 font-bold"
              >
                Tutup
              </Button>
              <Button
                type="submit"
                disabled={!canSubmit}
                className="h-12 px-6 bg-rose-600 hover:bg-rose-700 text-white font-extrabold rounded-xl"
              >
                {saving ? 'Menyimpan...' : 'Simpan Pengeluaran'}
              </Button>
            </div>
          </form>

          {/* Read-only List of Today's Branch Expenses */}
          <div className="border-t pt-4 mt-2 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-slate-900">
                Pengeluaran Tercatat Hari Ini ({todayExpenses.length})
              </h3>
              <Badge className="bg-amber-100 text-amber-900 border border-amber-300 font-bold text-xs">
                Total Potong Laci Kasir: {formatRp(cashDrawerTotalToday)}
              </Badge>
            </div>

            {todayExpenses.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-3">
                Belum ada pengeluaran tercatat hari ini di cabang ini.
              </p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {todayExpenses.map((exp) => (
                  <div
                    key={exp.id}
                    className="rounded-xl border bg-slate-50 p-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {exp.receipt_photo_url ? (
                        <img
                          src={exp.receipt_photo_url}
                          alt="Nota"
                          onClick={() => setPreviewPhoto(exp.receipt_photo_url || null)}
                          className="h-12 w-12 rounded-lg object-cover border bg-white cursor-pointer shrink-0"
                        />
                      ) : (
                        <div className="h-12 w-12 rounded-lg border border-dashed border-slate-300 bg-white flex items-center justify-center text-[10px] font-bold text-slate-400 text-center leading-tight px-1 shrink-0">
                          Tanpa Nota
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant="secondary"
                            className={`text-[11px] font-bold ${
                              exp.category === 'kasbon'
                                ? 'bg-purple-100 text-purple-900'
                                : ''
                            }`}
                          >
                            {getExpenseCategoryDisplay(exp)}
                          </Badge>
                          <Badge
                            className={
                              exp.funding_source === 'cash_drawer'
                                ? 'bg-amber-100 text-amber-900 text-[11px]'
                                : 'bg-blue-100 text-blue-900 text-[11px]'
                            }
                          >
                            {EXPENSE_FUNDING_LABELS[exp.funding_source || 'cash_drawer']}
                          </Badge>
                          {!exp.receipt_photo_url && (
                            <Badge variant="outline" className="text-[10px] text-slate-500">
                              Tanpa Nota
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs font-semibold text-slate-800 truncate mt-1">
                          {exp.description}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Dicatat oleh: {exp.recorded_by_name || cashierName} •{' '}
                          <span className="inline-flex items-center gap-0.5 text-slate-600 font-medium">
                            <Lock className="h-2.5 w-2.5" /> Terkunci
                          </span>
                        </p>
                      </div>
                    </div>
                    <p className="text-sm font-black text-rose-700 shrink-0">
                      -{formatRp(exp.amount)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Receipt Photo Lightbox */}
      <Dialog open={!!previewPhoto} onOpenChange={(v) => !v && setPreviewPhoto(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Foto Nota Pengeluaran</DialogTitle>
          </DialogHeader>
          {previewPhoto && (
            <div className="flex justify-center bg-slate-100 rounded-xl p-3">
              <img
                src={previewPhoto}
                alt="Nota Pengeluaran"
                className="max-h-[70vh] w-auto rounded-lg object-contain"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};
