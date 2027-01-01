import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ImagePlus,
  Loader2,
  MessageCircle,
  MinusCircle,
  PlusCircle,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { supabase } from '@/integrations/supabase/client';
import { useStore } from '@/contexts/StoreContext';
import { useAuth } from '@/contexts/AuthContext';
import {
  useDailyRevenueLedger,
  type DailyRevenueSummary88,
} from '@/hooks/useDailyRevenueLedger';
import { computeShiftTargetCash } from '@/utils/orderCancellationRefund';
import type { KasbonRequestRow, KasbonVoidReturnRow } from '@/types/kasbon';
import { getKasbonEffectiveAmount } from '@/utils/kasbonHelpers';
import {
  buildBackdatedShiftTimestamps,
  formatShiftDateIndoWIB,
  getShiftWibDateStr,
  getTodayWibDateStr,
  shiftWibDateStr,
  uploadShiftEnvelopePhoto,
} from '@/utils/shiftClosingHelpers';
import {
  buildShiftClosingWAMessage,
  buildWhatsAppUrl,
  formatRp,
  formatTimeID,
  formatTodayDateID,
  getBranchCodeByStore,
  getExpenseCategoryDisplay,
  isAdminOrManagerRole,
  isOwnerRole,
  type ExpenseRecord88,
} from '@/types/laundryPro88';

const EMPTY_REVENUE_SUMMARY: DailyRevenueSummary88 = {
  cash: 0,
  edc: 0,
  qris: 0,
  transfer: 0,
  total: 0,
  grossCash: 0,
  grossEdc: 0,
  grossQris: 0,
  grossTransfer: 0,
  grossTotal: 0,
  cashRefunds: 0,
  edcRefunds: 0,
  qrisRefunds: 0,
  transferRefunds: 0,
  nonCashRefunds: 0,
  totalRefunds: 0,
  refundCount: 0,
  paymentCount: 0,
  todayOrderTurnover: 0,
  todayOrderCount: 0,
  cancelledTodayTurnover: 0,
  cancelledTodayCount: 0,
  previousOrdersSettledToday: 0,
  unpaidReceivablesToday: 0,
  unpaidCountToday: 0,
  events: [],
  refunds: [],
};

interface CloseShiftModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  storeId: string;
  storeName: string;
  cashierName: string;
  clockInAt: string | null;
  revenue?: DailyRevenueSummary88;
  ownerWhatsapp?: string | null;
  allowBranchSwitch?: boolean;
  initialShiftDate?: string;
  onShiftClosed?: () => void;
}

export const CloseShiftModal: React.FC<CloseShiftModalProps> = ({
  open,
  onOpenChange,
  storeId,
  storeName,
  cashierName,
  clockInAt,
  revenue: passedRevenue,
  ownerWhatsapp,
  allowBranchSwitch = false,
  initialShiftDate,
  onShiftClosed,
}) => {
  const { currentStore, userStores } = useStore();
  const { appRole } = useAuth();
  const isOwner = isOwnerRole(appRole);
  const canBackdateShift = isAdminOrManagerRole(appRole); // Strictly Owner & Manager only; Kasir locked to today!

  const todayWib = useMemo(() => getTodayWibDateStr(), [open]);
  const minAllowedDate = useMemo(
    () => shiftWibDateStr(todayWib, isOwner ? -30 : -7),
    [todayWib, isOwner]
  );

  const activeBranches = useMemo(
    () => userStores.filter((s) => s.is_active !== false),
    [userStores]
  );

  const [selectedStoreId, setSelectedStoreId] = useState(storeId);
  const [selectedDateStr, setSelectedDateStr] = useState(todayWib);
  const [shiftCashierName, setShiftCashierName] = useState(cashierName);
  const [openingCashInput, setOpeningCashInput] = useState('200000');
  const [cashCountedInput, setCashCountedInput] = useState('');
  const [notes, setNotes] = useState('');
  const [envelopePhotoUrl, setEnvelopePhotoUrl] = useState<string | null>(null);
  const [envelopePhotoSizeKB, setEnvelopePhotoSizeKB] = useState<number | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (open) {
      const defaultStore =
        storeId || activeBranches[0]?.store_id || currentStore?.store_id || '';
      setSelectedStoreId(defaultStore);
      const nextDate =
        canBackdateShift && initialShiftDate && initialShiftDate <= todayWib
          ? initialShiftDate
          : todayWib;
      setSelectedDateStr(nextDate);
      setShiftCashierName(cashierName);
      setEnvelopePhotoUrl(null);
      setEnvelopePhotoSizeKB(null);
    }
  }, [open, storeId, initialShiftDate, todayWib, canBackdateShift, cashierName, activeBranches, currentStore?.store_id]);

  const effectiveStoreId =
    canBackdateShift && allowBranchSwitch ? selectedStoreId || storeId : storeId;
  const effectiveStoreObj = useMemo(
    () =>
      activeBranches.find((s) => s.store_id === effectiveStoreId) ||
      userStores.find((s) => s.store_id === effectiveStoreId) ||
      currentStore,
    [activeBranches, userStores, effectiveStoreId, currentStore]
  );
  const effectiveStoreName =
    effectiveStoreObj?.store_name || storeName || 'Laundry Pro 88';
  const effectiveDateStr = canBackdateShift ? selectedDateStr || todayWib : todayWib;
  const isBackdated = canBackdateShift && effectiveDateStr !== todayWib;
  const resolvedOwnerWa =
    ownerWhatsapp ??
    effectiveStoreObj?.store_owner_whatsapp ??
    currentStore?.store_owner_whatsapp ??
    '';

  // Fetch exact ledger for the chosen store & date whenever backdated, switched branch, or no preloaded revenue passed
  const shouldFetchLedger =
    open &&
    Boolean(effectiveStoreId) &&
    (isBackdated || !passedRevenue || effectiveStoreId !== storeId);

  const { data: fetchedRevenue, isFetching: loadingLedger } = useDailyRevenueLedger(
    effectiveStoreId ? [effectiveStoreId] : [],
    effectiveDateStr,
    shouldFetchLedger
  );

  const revenue: DailyRevenueSummary88 = shouldFetchLedger
    ? fetchedRevenue || EMPTY_REVENUE_SUMMARY
    : passedRevenue || EMPTY_REVENUE_SUMMARY;

  const { data: todayExpenses = [] } = useQuery({
    queryKey: ['shift-cash-expenses', effectiveStoreId, effectiveDateStr],
    enabled: open && !!effectiveStoreId,
    queryFn: async (): Promise<ExpenseRecord88[]> => {
      const { data, error } = await (supabase as any)
        .from('expenses')
        .select('*')
        .eq('store_id', effectiveStoreId)
        .eq('expense_date', effectiveDateStr)
        .neq('status', 'VOIDED')
        .order('created_at', { ascending: true });
      if (error) return [];
      return (data || []) as ExpenseRecord88[];
    },
  });

  // Check if a shift closing already exists for this branch & date (warns against accidental duplicates)
  const { data: existingShiftsForDate = [] } = useQuery({
    queryKey: ['shift-closings', 'check-date', effectiveStoreId, effectiveDateStr],
    enabled: open && !!effectiveStoreId && canBackdateShift,
    queryFn: async (): Promise<Array<{ id: string; cashier_name: string; closed_at: string }>> => {
      const { data, error } = await (supabase as any)
        .from('shift_closings')
        .select('id, cashier_name, closed_at')
        .eq('store_id', effectiveStoreId)
        .order('closed_at', { ascending: false })
        .limit(60);
      if (error) return [];
      return ((data || []) as Array<{ id: string; cashier_name: string; closed_at: string }>).filter(
        (row) => getShiftWibDateStr(row.closed_at) === effectiveDateStr
      );
    },
  });

  // CASH_DRAWER Kasbon disbursements:
  // - Same-day closing: open-shift (shift_id IS NULL) as before
  // - Backdated closing: strictly disbursed on effectiveDateStr (WIB), never touches today's open shift
  const { data: openShiftKasbons = [] } = useQuery({
    queryKey: ['shift-kasbon', 'disbursed', effectiveStoreId, isBackdated ? effectiveDateStr : 'open'],
    enabled: open && !!effectiveStoreId,
    queryFn: async (): Promise<KasbonRequestRow[]> => {
      let query = (supabase as any)
        .from('kasbon_requests')
        .select('*')
        .eq('disburse_branch_id', effectiveStoreId)
        .eq('channel', 'CASH_DRAWER')
        .in('status', ['DISBURSED', 'DEDUCTED'])
        .order('disbursed_at', { ascending: true });
      if (!isBackdated) {
        query = query.eq('status', 'DISBURSED').is('shift_id', null);
      }
      const { data, error } = await query;
      if (error) return [];
      const rows = (data || []) as KasbonRequestRow[];
      if (!isBackdated) return rows;
      return rows.filter(
        (k) => getShiftWibDateStr(k.disbursed_at || k.approved_at || k.requested_at) === effectiveDateStr
      );
    },
  });

  // Kasbon Void Returns (only adds back physical cash drawer, NEVER sales revenue)
  const { data: openShiftKasbonReturns = [] } = useQuery({
    queryKey: ['shift-kasbon', 'void-returns', effectiveStoreId, isBackdated ? effectiveDateStr : 'open'],
    enabled: open && !!effectiveStoreId,
    queryFn: async (): Promise<KasbonVoidReturnRow[]> => {
      let query = (supabase as any)
        .from('kasbon_void_returns')
        .select('*')
        .eq('store_id', effectiveStoreId)
        .order('created_at', { ascending: true });
      if (!isBackdated) {
        query = query.is('shift_id', null);
      }
      const { data, error } = await query;
      if (error) return [];
      const rows = (data || []) as KasbonVoidReturnRow[];
      if (!isBackdated) return rows;
      return rows.filter((r) => getShiftWibDateStr(r.created_at) === effectiveDateStr);
    },
  });

  const kasbonCashDrawerTotal = useMemo(
    () => openShiftKasbons.reduce((sum, k) => sum + getKasbonEffectiveAmount(k), 0),
    [openShiftKasbons]
  );

  const kasbonVoidReturnsTotal = useMemo(
    () => openShiftKasbonReturns.reduce((sum, r) => sum + Number(r.amount || 0), 0),
    [openShiftKasbonReturns]
  );

  const totalExpensesToday = useMemo(
    () => todayExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0),
    [todayExpenses]
  );

  const cashDrawerExpenses = useMemo(
    () =>
      todayExpenses
        .filter((e) => (e.funding_source || 'cash_drawer') === 'cash_drawer')
        .reduce((sum, e) => sum + Number(e.amount || 0), 0),
    [todayExpenses]
  );

  const ownerTransferExpenses = useMemo(
    () =>
      todayExpenses
        .filter((e) => e.funding_source === 'owner_transfer')
        .reduce((sum, e) => sum + Number(e.amount || 0), 0),
    [todayExpenses]
  );

  const openingCash = Math.max(0, Number(openingCashInput) || 0);
  const grossCashSales = revenue.grossCash ?? revenue.cash + (revenue.cashRefunds || 0);
  const cashRefunds = Number(revenue.cashRefunds || 0);
  const nonCashRefunds = Number(revenue.nonCashRefunds || 0);
  const totalRefunds = Number(revenue.totalRefunds || 0);
  const baseTargetCash = computeShiftTargetCash({
    openingCash,
    grossCashSales,
    cashDrawerExpenses,
    cashRefunds,
  });
  const targetCashFisik = Math.max(
    0,
    Math.round(baseTargetCash - kasbonCashDrawerTotal + kasbonVoidReturnsTotal)
  );

  useEffect(() => {
    if (open) {
      setCashCountedInput(String(targetCashFisik));
      setNotes('');
    }
  }, [open, targetCashFisik]);

  const handleEnvelopeFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('File harus berupa gambar/foto (JPG, PNG, atau WEBP).');
      return;
    }
    setUploadingPhoto(true);
    try {
      const uploaded = await uploadShiftEnvelopePhoto(file, effectiveStoreId);
      setEnvelopePhotoUrl(uploaded.url);
      setEnvelopePhotoSizeKB(uploaded.sizeKB);
      toast.success(`Foto amplop tutup kasir siap (${uploaded.sizeKB} KB).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memproses foto amplop');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const cashCounted = Math.max(0, Number(cashCountedInput) || 0);
  const cashDiff = cashCounted - targetCashFisik;
  const effectiveCashierName = shiftCashierName.trim() || cashierName;
  const shiftDateDisplayLabel = isBackdated
    ? `${formatShiftDateIndoWIB(`${effectiveDateStr}T12:00:00+07:00`)} (Susulan)`
    : formatTodayDateID();

  const openShiftWhatsApp = () => {
    if (!resolvedOwnerWa.trim()) {
      toast.error(
        'Nomor WhatsApp Owner belum diatur! Minta Owner mengisinya di menu Cabang → Pengaturan Toko.'
      );
      return;
    }
    const msg = buildShiftClosingWAMessage({
      storeName: effectiveStoreName,
      dateLabel: shiftDateDisplayLabel,
      cashierName: effectiveCashierName,
      todayOrderTurnover: revenue.todayOrderTurnover,
      unpaidReceivablesToday: revenue.unpaidReceivablesToday,
      previousOrdersSettledToday: revenue.previousOrdersSettledToday,
      cashSales: revenue.cash,
      grossCashSales,
      cashRefunds,
      nonCashRefunds,
      totalRefunds,
      edcTotal: revenue.edc,
      qrisTotal: revenue.qris,
      transferTotal: revenue.transfer,
      grandTotal: revenue.total,
      grossGrandTotal: revenue.grossTotal,
      expenses: todayExpenses,
      totalExpenses: totalExpensesToday,
      cashDrawerExpenses,
      openingCash,
      targetCashFisik,
      cashCounted,
      cashDiff,
      notes:
        notes.trim() ||
        (cashDiff === 0
          ? isBackdated
            ? `Tutup shift susulan tanggal ${effectiveDateStr} (laci cocok 100%).`
            : 'Laci kasir cocok 100%, tidak ada selisih.'
          : '-'),
    });
    window.open(buildWhatsAppUrl(resolvedOwnerWa, msg), '_blank', 'noopener,noreferrer');
    toast.success(`Membuka WhatsApp Owner (${resolvedOwnerWa}) dengan ringkasan Tutup Shift!`);
  };

  const handleSaveShift = async (alsoSendWA = false) => {
    if (!effectiveStoreId) {
      toast.error('Pilih cabang terlebih dahulu.');
      return;
    }
    if (canBackdateShift && effectiveDateStr > todayWib) {
      toast.error('Tanggal tutup shift tidak boleh melebihi hari ini.');
      return;
    }
    if (canBackdateShift && effectiveDateStr < minAllowedDate) {
      toast.error(
        isOwner
          ? 'Batas tutup shift susulan Owner maksimal 30 hari ke belakang.'
          : 'Batas tutup shift susulan Manager maksimal 7 hari ke belakang.'
      );
      return;
    }
    if (!envelopePhotoUrl) {
      toast.error('Wajib upload foto amplop tutup kasir terlebih dahulu sebelum menyimpan shift.');
      return;
    }
    if (cashDiff !== 0 && !notes.trim()) {
      toast.error('Catatan shift wajib diisi karena terdapat selisih laci.');
      return;
    }
    setSaving(true);
    try {
      const branchCode = getBranchCodeByStore(effectiveStoreId, effectiveStoreName);
      const timestamps = isBackdated
        ? buildBackdatedShiftTimestamps(effectiveDateStr)
        : {
            clockInAt: clockInAt || new Date().toISOString(),
            closedAt: new Date().toISOString(),
          };
      const defaultMatchNote = `Laci kasir cocok 100% (Modal ${formatRp(openingCash)} + Cash Masuk ${formatRp(grossCashSales)} - Pengeluaran Laci ${formatRp(cashDrawerExpenses)}${cashRefunds > 0 ? ` - Refund Tunai ${formatRp(cashRefunds)}` : ''}${kasbonCashDrawerTotal > 0 ? ` - Kasbon Laci ${formatRp(kasbonCashDrawerTotal)}` : ''}${kasbonVoidReturnsTotal > 0 ? ` + Pengembalian Kasbon Void ${formatRp(kasbonVoidReturnsTotal)}` : ''}).`;
      const finalNotes = isBackdated
        ? `[Tutup Shift Susulan • diinput oleh ${cashierName}] ${notes.trim() || defaultMatchNote}`
        : notes.trim() || (cashDiff === 0 ? defaultMatchNote : undefined);

      const { data: insertedShift, error: shiftErr } = await (supabase as any)
        .from('shift_closings')
        .insert({
          store_id: effectiveStoreId,
          branch_code: branchCode,
          branch_name: effectiveStoreName,
          cashier_name: effectiveCashierName,
          clock_in_at: timestamps.clockInAt,
          closed_at: timestamps.closedAt,
          opening_cash: openingCash,
          cash_sales: revenue.cash,
          cash_drawer_expenses: cashDrawerExpenses,
          kasbon_cash_drawer: kasbonCashDrawerTotal,
          kasbon_void_returns: kasbonVoidReturnsTotal,
          cash_refunds: cashRefunds,
          non_cash_refunds: nonCashRefunds,
          cash_expected: targetCashFisik,
          cash_counted: cashCounted,
          cash_diff: cashDiff,
          edc_total: revenue.edc,
          qris_total: revenue.qris,
          transfer_total: revenue.transfer,
          grand_total: revenue.total,
          unpaid_receivables: revenue.unpaidReceivablesToday,
          envelope_photo_url: envelopePhotoUrl,
          notes: finalNotes,
        })
        .select('id')
        .single();
      if (shiftErr) throw shiftErr;

      // Only auto-link open-shift kasbon rows for same-day closing so today's kasbons are never swallowed by a backdated shift
      if (
        !isBackdated &&
        insertedShift?.id &&
        (openShiftKasbons.length > 0 || openShiftKasbonReturns.length > 0)
      ) {
        await (supabase as any).rpc('kasbon_link_closed_shift', {
          p_store_id: effectiveStoreId,
          p_shift_id: insertedShift.id,
        });
      }

      queryClient.invalidateQueries({ queryKey: ['shift-closings'] });
      queryClient.invalidateQueries({ queryKey: ['shift-kasbon'] });
      queryClient.invalidateQueries({ queryKey: ['kasbon-requests'] });
      toast.success(
        isBackdated
          ? `Tutup Shift Susulan ${effectiveStoreName} (${formatShiftDateIndoWIB(timestamps.closedAt)}) & Foto Amplop berhasil disimpan!`
          : 'Rekap Tutup Shift & Foto Amplop berhasil disimpan ke Dashboard Owner!'
      );
      if (alsoSendWA) {
        openShiftWhatsApp();
      }
      onOpenChange(false);
      onShiftClosed?.();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err && 'message' in err
            ? String((err as { message?: unknown }).message || 'Gagal menyimpan tutup shift')
            : 'Gagal menyimpan tutup shift';
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <ClipboardCheck className="h-6 w-6 text-blue-600" />
            {isBackdated ? 'Tutup Shift Susulan & Cek Laci' : 'Tutup Shift & Cek Laci Kasir'}
          </DialogTitle>
          <DialogDescription>
            {effectiveStoreName} • Petugas: <b>{effectiveCashierName}</b> •{' '}
            {isBackdated
              ? `Tanggal Shift: ${formatShiftDateIndoWIB(`${effectiveDateStr}T12:00:00+07:00`)}`
              : `Masuk: ${formatTimeID(clockInAt)}`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Owner & Manager Only: Branch Switcher (all accessible branches) + Retroactive Date Picker */}
          {canBackdateShift && (
            <div className="rounded-xl border-2 border-indigo-200 bg-indigo-50/60 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase text-indigo-900 flex items-center gap-1.5">
                  <Calendar className="h-4 w-4 text-indigo-700" />
                  Pilih Cabang &amp; Tanggal Shift (Khusus Owner / Manager)
                </span>
                {isBackdated && (
                  <Badge className="bg-amber-600 text-white text-[10px] font-extrabold gap-1">
                    <Clock className="h-3 w-3" />
                    Mode Susulan
                  </Badge>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {allowBranchSwitch && activeBranches.length > 0 && (
                  <div className="space-y-1">
                    <Label className="text-xs font-bold text-slate-700 flex items-center gap-1">
                      <Building2 className="h-3.5 w-3.5 text-indigo-700" />
                      Cabang *
                    </Label>
                    <Select value={effectiveStoreId} onValueChange={setSelectedStoreId}>
                      <SelectTrigger className="h-10 bg-white rounded-xl font-bold text-xs">
                        <SelectValue placeholder="Pilih cabang..." />
                      </SelectTrigger>
                      <SelectContent>
                        {activeBranches.map((s) => (
                          <SelectItem key={s.store_id} value={s.store_id}>
                            {s.store_name.replace(/^Laundry Pro 88\s*-\s*/i, '')} (
                            {getBranchCodeByStore(s.store_id, s.store_name)})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div className="space-y-1">
                  <Label className="text-xs font-bold text-slate-700">Tanggal Tutup Shift *</Label>
                  <Input
                    type="date"
                    min={minAllowedDate}
                    max={todayWib}
                    value={effectiveDateStr}
                    onChange={(e) => setSelectedDateStr(e.target.value)}
                    className="h-10 bg-white rounded-xl font-bold text-sm"
                  />
                </div>
              </div>

              {isBackdated && (
                <div className="space-y-1">
                  <Label className="text-xs font-bold text-slate-700">
                    Nama Kasir / Petugas Shift Tanggal Tersebut
                  </Label>
                  <Input
                    value={shiftCashierName}
                    onChange={(e) => setShiftCashierName(e.target.value)}
                    placeholder="Mis. Nisa / Sumi / Dean"
                    className="h-10 bg-white rounded-xl text-sm font-semibold"
                  />
                </div>
              )}

              {loadingLedger && (
                <p className="text-xs font-bold text-indigo-700 flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Menghitung ulang transaksi tanggal {effectiveDateStr}...
                </p>
              )}

              {existingShiftsForDate.length > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    <b>Perhatian:</b> Cabang ini sudah memiliki{' '}
                    <b>{existingShiftsForDate.length} rekap tutup shift</b> pada tanggal{' '}
                    <b>{effectiveDateStr}</b> (oleh{' '}
                    {existingShiftsForDate.map((s) => s.cashier_name).join(', ')}). Pastikan tidak
                    menginput dobel kecuali memang ada 2 shift di hari tersebut.
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Omzet Order vs Uang Masuk Hari Ini (Cash-Basis Clarity) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-xs">
            <p className="font-extrabold uppercase tracking-wide text-slate-600">
              Perbandingan Omzet Order vs Uang Masuk {isBackdated ? `(${effectiveDateStr})` : 'Hari Ini'}
            </p>
            <div className="flex justify-between text-slate-700">
              <span>Omzet Order Dibuat Hari Ini ({revenue.todayOrderCount} order)</span>
              <span className="font-bold">{formatRp(revenue.todayOrderTurnover)}</span>
            </div>
            <div className="flex justify-between text-amber-800">
              <span>Belum Bayar / Sisa Piutang Hari Ini (tidak masuk kas)</span>
              <span className="font-bold">{formatRp(revenue.unpaidReceivablesToday)}</span>
            </div>
            <div className="flex justify-between text-cyan-800">
              <span>Pelunasan Order Hari Sebelumnya (dibayar hari ini)</span>
              <span className="font-bold">+{formatRp(revenue.previousOrdersSettledToday)}</span>
            </div>
            {totalRefunds > 0 && (
              <div className="flex justify-between text-rose-700">
                <span>Total Refund Pembatalan Hari Ini ({revenue.refundCount} order)</span>
                <span className="font-bold">-{formatRp(totalRefunds)}</span>
              </div>
            )}
            <div className="border-t pt-1.5 flex justify-between text-sm font-black text-emerald-800">
              <span>PENDAPATAN DITERIMA BERSIH HARI INI</span>
              <span>{formatRp(revenue.total)}</span>
            </div>
          </div>

          {/* Non-Cash & Cash Uang Masuk Breakdown */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
              <p className="text-xs font-semibold text-emerald-800">Uang Masuk Cash Hari Ini</p>
              <p className="text-lg font-black text-slate-900">{formatRp(revenue.cash)}</p>
            </div>
            <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3">
              <p className="text-xs font-semibold text-indigo-800">Uang Masuk EDC</p>
              <p className="text-lg font-black text-slate-900">{formatRp(revenue.edc)}</p>
            </div>
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-3">
              <p className="text-xs font-semibold text-blue-800">Uang Masuk QRIS</p>
              <p className="text-lg font-black text-slate-900">{formatRp(revenue.qris)}</p>
            </div>
            <div className="rounded-xl border border-cyan-200 bg-cyan-50 p-3">
              <p className="text-xs font-semibold text-cyan-800">Uang Masuk Transfer</p>
              <p className="text-lg font-black text-slate-900">{formatRp(revenue.transfer)}</p>
            </div>
          </div>

          {/* Transparent Cash Drawer Target Formula */}
          <div className="rounded-2xl border-2 border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="opening-cash" className="text-xs font-extrabold uppercase text-slate-700">
                Modal Awal Laci Kasir (Rp)
              </Label>
              <Badge variant="outline" className="text-[11px] font-semibold">
                Rumus Laci Otomatis
              </Badge>
            </div>
            <Input
              id="opening-cash"
              type="number"
              min={0}
              step={10000}
              value={openingCashInput}
              onChange={(e) => setOpeningCashInput(e.target.value)}
              className="h-11 text-base font-bold bg-white"
            />

            <div className="space-y-1.5 text-sm border-t pt-2.5">
              <div className="flex justify-between text-slate-700">
                <span className="flex items-center gap-1.5">
                  <PlusCircle className="h-3.5 w-3.5 text-slate-500" />
                  Modal Awal Laci
                </span>
                <span className="font-bold">{formatRp(openingCash)}</span>
              </div>
              <div className="flex justify-between text-emerald-800">
                <span className="flex items-center gap-1.5">
                  <PlusCircle className="h-3.5 w-3.5 text-emerald-600" />
                  Pembayaran Tunai Masuk Hari Ini
                </span>
                <span className="font-bold">+{formatRp(grossCashSales)}</span>
              </div>
              <div className="flex justify-between text-rose-700">
                <span className="flex items-center gap-1.5">
                  <MinusCircle className="h-3.5 w-3.5 text-rose-600" />
                  Pengeluaran Sumber Laci Kasir
                </span>
                <span className="font-bold">-{formatRp(cashDrawerExpenses)}</span>
              </div>
              <div className="flex justify-between text-rose-800">
                <span className="flex items-center gap-1.5">
                  <MinusCircle className="h-3.5 w-3.5 text-rose-600" />
                  Refund Tunai (Batal Order)
                </span>
                <span className="font-bold">-{formatRp(cashRefunds)}</span>
              </div>
              <div className="flex justify-between text-amber-900">
                <span className="flex items-center gap-1.5">
                  <MinusCircle className="h-3.5 w-3.5 text-amber-600" />
                  Kasbon Cash Laci ({openShiftKasbons.length} cair)
                </span>
                <span className="font-bold">-{formatRp(kasbonCashDrawerTotal)}</span>
              </div>
              {kasbonVoidReturnsTotal > 0 && (
                <div className="flex justify-between text-teal-800">
                  <span className="flex items-center gap-1.5">
                    <PlusCircle className="h-3.5 w-3.5 text-teal-600" />
                    Pengembalian Kasbon Void Laci ({openShiftKasbonReturns.length})
                  </span>
                  <span className="font-bold">+{formatRp(kasbonVoidReturnsTotal)}</span>
                </div>
              )}
              {openShiftKasbons.length > 0 && (
                <div className="rounded-lg bg-amber-50/70 border border-amber-200 p-2 space-y-1 text-[11px] text-amber-950">
                  <p className="font-bold">
                    Rincian Kasbon Cash Laci Shift Ini (tidak memotong Omzet/OPEX):
                  </p>
                  {openShiftKasbons.map((k) => (
                    <div key={k.id} className="flex justify-between gap-2">
                      <span className="truncate">
                        • Penerima: <b>{k.employee_name}</b> (Kasir: {k.disbursed_by_name || '-'})
                      </span>
                      <span className="font-bold text-amber-900 shrink-0">
                        -{formatRp(getKasbonEffectiveAmount(k))}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {nonCashRefunds > 0 && (
                <p className="text-[11px] text-slate-500 pl-5">
                  * Info: Refund Non-Tunai / Transfer ({formatRp(nonCashRefunds)}) mengurangi pendapatan
                  bersih tetapi tidak memotong uang fisik laci kasir.
                </p>
              )}
              {todayExpenses.length > 0 && (
                <div className="rounded-lg bg-white border p-2 space-y-1 text-[11px] text-slate-600">
                  <p className="font-bold text-slate-700">
                    Rincian Pengeluaran Hari Ini ({todayExpenses.length} item):
                  </p>
                  {todayExpenses.map((e) => (
                    <div key={e.id} className="flex justify-between gap-2">
                      <span className="truncate">
                        • {getExpenseCategoryDisplay(e)} (
                        {e.funding_source === 'owner_transfer' ? 'Dana Owner' : 'Laci'})
                      </span>
                      <span className="font-bold text-rose-700 shrink-0">
                        {formatRp(e.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {ownerTransferExpenses > 0 && (
                <p className="text-[11px] text-slate-500 pl-5">
                  * Info: Pengeluaran Dana/Transfer Owner ({formatRp(ownerTransferExpenses)}) tidak
                  memotong laci kasir.
                </p>
              )}
              <div className="border-t pt-2 flex justify-between items-center text-base font-black text-slate-900">
                <span>Target Cash Fisik di Laci</span>
                <span className="text-blue-700 text-lg">{formatRp(targetCashFisik)}</span>
              </div>
            </div>
          </div>

          {/* Physical Cash Drawer Count */}
          <div className="rounded-xl border-2 border-blue-200 bg-blue-50/50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <Label
                htmlFor="cash-counted"
                className="text-sm font-bold text-slate-800 flex items-center gap-1.5"
              >
                <Banknote className="h-4 w-4 text-emerald-600" />
                Uang Tunai Fisik Dihitung (Rp)
              </Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 bg-white text-xs font-bold"
                onClick={() => setCashCountedInput(String(targetCashFisik))}
              >
                Sesuai Target ({formatRp(targetCashFisik)})
              </Button>
            </div>
            <Input
              id="cash-counted"
              type="number"
              min={0}
              value={cashCountedInput}
              onChange={(e) => setCashCountedInput(e.target.value)}
              className="h-12 text-lg font-bold bg-white"
            />
            {cashDiff === 0 ? (
              <p className="text-sm font-bold text-emerald-700 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" />
                Laci kasir cocok 100% (Selisih Rp 0)
              </p>
            ) : (
              <p className="text-sm font-bold text-red-700 flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4" />
                Selisih Laci:{' '}
                {cashDiff > 0
                  ? `+${formatRp(cashDiff)} (Lebih)`
                  : `-${formatRp(Math.abs(cashDiff))} (Kurang)`}
              </p>
            )}
          </div>

          {/* Mandatory Envelope Photo Upload */}
          <div
            className={`rounded-xl border-2 p-4 space-y-3 ${
              envelopePhotoUrl
                ? 'border-emerald-300 bg-emerald-50/50'
                : 'border-amber-300 bg-amber-50/60'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <Camera className="h-4 w-4 text-blue-700" />
                Foto Amplop Tutup Kasir <span className="text-red-600">* (WAJIB)</span>
              </Label>
              {envelopePhotoUrl ? (
                <Badge className="bg-emerald-600 text-white text-[11px] font-bold">
                  Terunggah{envelopePhotoSizeKB ? ` (${envelopePhotoSizeKB} KB)` : ''}
                </Badge>
              ) : (
                <Badge variant="outline" className="bg-white text-amber-900 border-amber-400 text-[11px] font-bold">
                  Belum ada foto
                </Badge>
              )}
            </div>

            <p className="text-xs text-slate-700">
              Foto amplop berisi uang tunai setoran &amp; catatan tanggal/cabang agar tercatat rapi
              di Laporan Tutup Kasir Harian Owner.
            </p>

            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handleEnvelopeFileSelected(e)}
              className="hidden"
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleEnvelopeFileSelected(e)}
              className="hidden"
            />

            {envelopePhotoUrl ? (
              <div className="space-y-2.5">
                <div className="rounded-xl overflow-hidden border-2 border-emerald-300 bg-white max-h-56 flex items-center justify-center">
                  <img
                    src={envelopePhotoUrl}
                    alt="Preview Foto Amplop Tutup Kasir"
                    className="max-h-56 w-auto object-contain"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={uploadingPhoto}
                    onClick={() => cameraInputRef.current?.click()}
                    className="h-10 bg-white font-bold text-xs gap-1.5"
                  >
                    <Camera className="h-4 w-4" />
                    Foto Ulang
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={uploadingPhoto}
                    onClick={() => galleryInputRef.current?.click()}
                    className="h-10 bg-white font-bold text-xs gap-1.5"
                  >
                    <ImagePlus className="h-4 w-4" />
                    Ganti dari Galeri
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={uploadingPhoto}
                    onClick={() => {
                      setEnvelopePhotoUrl(null);
                      setEnvelopePhotoSizeKB(null);
                    }}
                    className="h-10 bg-white border-rose-300 text-rose-700 hover:bg-rose-50 font-bold text-xs gap-1.5 ml-auto"
                  >
                    <Trash2 className="h-4 w-4" />
                    Hapus
                  </Button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <Button
                  type="button"
                  disabled={uploadingPhoto}
                  onClick={() => cameraInputRef.current?.click()}
                  className="h-12 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl gap-2"
                >
                  {uploadingPhoto ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Camera className="h-5 w-5" />
                  )}
                  {uploadingPhoto ? 'Mengompres...' : 'Ambil Foto Amplop'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={uploadingPhoto}
                  onClick={() => galleryInputRef.current?.click()}
                  className="h-12 bg-white border-slate-300 text-slate-800 hover:bg-slate-50 font-bold rounded-xl gap-2"
                >
                  <ImagePlus className="h-5 w-5" />
                  Pilih dari Galeri
                </Button>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="shift-notes" className="text-xs font-bold text-slate-700">
              Catatan Shift (opsional — wajib diisi jika ada selisih)
            </Label>
            <Textarea
              id="shift-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Contoh: Semua nota pengeluaran dan uang tunai sudah diserahkan ke brankas."
            />
          </div>

          {/* Direct WA Owner Recap Preview Action */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-emerald-950">
              <p className="font-bold">Kirim Ringkasan Tutup Shift ke WA Owner</p>
              <p className="text-emerald-800">
                Tujuan: <b>{resolvedOwnerWa || 'Belum diatur di Pengaturan Toko'}</b>
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={openShiftWhatsApp}
              className="h-10 bg-white border-emerald-400 text-emerald-800 hover:bg-emerald-100 font-bold text-xs"
            >
              <MessageCircle className="h-4 w-4 mr-1.5" />
              Kirim ke WA Owner
            </Button>
          </div>
        </div>

        {!envelopePhotoUrl && (
          <p className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-center gap-1.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            Upload foto amplop tutup kasir terlebih dahulu untuk mengaktifkan tombol Simpan.
          </p>
        )}

        <DialogFooter className="flex-col sm:flex-row gap-2">
          <Button type="button" variant="outline" className="h-12" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button
            type="button"
            disabled={saving || uploadingPhoto || !envelopePhotoUrl || (cashDiff !== 0 && !notes.trim())}
            onClick={() => void handleSaveShift(false)}
            variant="outline"
            className="h-12 px-4 border-blue-300 text-blue-800 font-bold"
          >
            Simpan Saja
          </Button>
          <Button
            type="button"
            disabled={saving || uploadingPhoto || !envelopePhotoUrl || (cashDiff !== 0 && !notes.trim())}
            onClick={() => void handleSaveShift(true)}
            className="h-12 px-5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold"
          >
            <MessageCircle className="h-4 w-4 mr-1.5" />
            {saving ? 'Menyimpan...' : 'Simpan & Kirim WA Owner'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
