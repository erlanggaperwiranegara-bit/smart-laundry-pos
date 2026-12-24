import React, { useMemo, useRef, useState } from 'react';
import {
  Ban,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  Droplets,
  Edit2,
  Eye,
  FileSpreadsheet,
  Flame,
  MoreHorizontal,
  Package,
  Plus,
  RefreshCw,
  Repeat,
  Shield,
  ShoppingBag,
  ShoppingCart,
  TrendingUp,
  Upload,
  Users,
  Wallet,
  Wifi,
  Wrench,
  Zap,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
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
import { compressImageFile } from '@/utils/imageCompression';
import {
  OPEX_QUICK_CHIPS,
  WAREHOUSE_ITEM_CATEGORIES,
  WAREHOUSE_PURCHASE_VENDORS,
  type FixedExpenseTemplateRow,
  type FundingChannel,
  type UnifiedExpenseRow,
  type WarehouseMasterItem,
  type WarehouseTransactionRow,
} from '@/types/warehouse';
import {
  computeUnifiedExpenseMetrics,
  exportUnifiedExpensesToExcel,
  resolveCanonicalOpexCategory,
  resolveExpenseFundingChannel,
} from '@/utils/pnlCalculations';
import { formatDateIndoShort } from '@/utils/warehouseHelpers';
import { formatRp, getBranchCodeByStore, getBranchNameById } from '@/types/laundryPro88';

const getCurrentMonthStr = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
};

const getTodayDateStr = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const MONTH_LABELS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function formatMonthTitle(ym: string): string {
  const [y, m] = ym.split('-');
  const idx = Math.max(0, Math.min(11, Number(m) - 1));
  return `${MONTH_LABELS[idx]} ${y}`;
}

function getMonthDateBounds(ym: string): { start: string; end: string } {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr) || new Date().getFullYear();
  const m = Number(mStr) || new Date().getMonth() + 1;
  const lastDay = new Date(y, m, 0).getDate();
  return {
    start: `${y}-${String(m).padStart(2, '0')}-01`,
    end: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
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

export const UnifiedExpensesTab: React.FC = () => {
  const { user } = useAuth();
  const { userStores, currentStore } = useStore();
  const queryClient = useQueryClient();

  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonthStr);
  const [selectedStoreId, setSelectedStoreId] = useState<string>('ALL');
  const [activeInputTab, setActiveInputTab] = useState<'opex' | 'shopee' | 'fixed'>('opex');

  // OPEX Quick Form State (Owner/Buna can toggle Laci Kasir vs Transfer Pusat)
  const [opexDate, setOpexDate] = useState<string>(getTodayDateStr);
  const [opexStoreId, setOpexStoreId] = useState<string>(
    currentStore?.store_id || userStores[0]?.store_id || ''
  );
  const [opexChip, setOpexChip] = useState<string>('Token Listrik');
  const [opexDbCat, setOpexDbCat] = useState<string>('electricity');
  const [opexCustomCat, setOpexCustomCat] = useState<string>('');
  const [opexEmployeeName, setOpexEmployeeName] = useState<string>('');
  const [opexAmount, setOpexAmount] = useState<string>('');
  const [opexFunding, setOpexFunding] = useState<'LACI_KASIR' | 'PUSAT_TRANSFER'>('PUSAT_TRANSFER');
  const [opexNotes, setOpexNotes] = useState<string>('');
  const [opexPhotoUrl, setOpexPhotoUrl] = useState<string>('');
  const [savingOpex, setSavingOpex] = useState(false);
  const opexFileRef = useRef<HTMLInputElement>(null);

  // Shopee / Belanja Gudang Form State (always PUSAT_TRANSFER / SHOPEE, never cuts cash drawer)
  const [shopDate, setShopDate] = useState<string>(getTodayDateStr);
  const [shopVendor, setShopVendor] = useState<string>('Shopee');
  const [shopChannel, setShopChannel] = useState<'SHOPEE' | 'PUSAT_TRANSFER'>('SHOPEE');
  const [shopCategory, setShopCategory] = useState<string>('Bahan Kimia');
  const [shopAmount, setShopAmount] = useState<string>('');
  const [shopNotes, setShopNotes] = useState<string>('');
  const [shopPhotoUrl, setShopPhotoUrl] = useState<string>('');
  const [shopLinkMasterItemId, setShopLinkMasterItemId] = useState<string>('NONE');
  const [shopLinkQty, setShopLinkQty] = useState<string>('');
  const [savingShop, setSavingShop] = useState(false);
  const shopFileRef = useRef<HTMLInputElement>(null);

  // Fixed Cost Template Edit Modal
  const [editingTpl, setEditingTpl] = useState<FixedExpenseTemplateRow | null>(null);
  const [tplAmount, setTplAmount] = useState<string>('');
  const [tplNotes, setTplNotes] = useState<string>('');
  const [savingTpl, setSavingTpl] = useState(false);
  const [generatingFixed, setGeneratingFixed] = useState(false);

  // Void Expense Modal (ZERO hard delete!)
  const [voidTarget, setVoidTarget] = useState<UnifiedExpenseRow | null>(null);
  const [voidReason, setVoidReason] = useState<string>('');
  const [savingVoid, setSavingVoid] = useState(false);

  // Photo Preview
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);

  const bounds = useMemo(() => getMonthDateBounds(selectedMonth), [selectedMonth]);

  const primaryStoreId = currentStore?.store_id || userStores[0]?.store_id || '';

  const {
    data: expenses = [],
    isLoading: loadingExpenses,
    refetch: refetchExpenses,
  } = useQuery({
    queryKey: ['unified-expenses', selectedMonth],
    queryFn: async (): Promise<UnifiedExpenseRow[]> => {
      const { data, error } = await (supabase as any)
        .from('expenses')
        .select('*')
        .gte('expense_date', bounds.start)
        .lte('expense_date', bounds.end)
        .order('expense_date', { ascending: false })
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as UnifiedExpenseRow[];
    },
  });

  const { data: warehouseOuts = [], refetch: refetchWarehouseOuts } = useQuery({
    queryKey: ['unified-warehouse-out', selectedMonth],
    queryFn: async (): Promise<WarehouseTransactionRow[]> => {
      const { data, error } = await (supabase as any)
        .from('warehouse_transactions')
        .select('*')
        .eq('journal_type', 'OUT')
        .gte('tx_date', bounds.start)
        .lte('tx_date', bounds.end)
        .order('tx_date', { ascending: false });
      if (error) throw error;
      return (data || []) as WarehouseTransactionRow[];
    },
  });

  const { data: masterItems = [] } = useQuery({
    queryKey: ['warehouse-master-items'],
    queryFn: async (): Promise<WarehouseMasterItem[]> => {
      const { data, error } = await (supabase as any)
        .from('master_items')
        .select('*')
        .eq('is_active', true)
        .order('name', { ascending: true });
      if (error) return [];
      return (data || []) as WarehouseMasterItem[];
    },
  });

  const { data: fixedTemplates = [], refetch: refetchTemplates } = useQuery({
    queryKey: ['fixed-expense-templates'],
    queryFn: async (): Promise<FixedExpenseTemplateRow[]> => {
      const { data, error } = await (supabase as any)
        .from('fixed_expense_templates')
        .select('*')
        .order('store_id', { ascending: true });
      if (error) throw error;
      return (data || []) as FixedExpenseTemplateRow[];
    },
  });

  const summary = useMemo(
    () =>
      computeUnifiedExpenseMetrics({
        expenses,
        warehouseOutTransactions: warehouseOuts,
        selectedStoreId,
      }),
    [expenses, warehouseOuts, selectedStoreId]
  );

  const visibleExpenses = useMemo(() => {
    if (selectedStoreId === 'ALL') return expenses;
    return expenses.filter(
      (e) =>
        !(e.expense_group === 'WAREHOUSE_PURCHASE' && e.is_central_warehouse) &&
        e.store_id === selectedStoreId
    );
  }, [expenses, selectedStoreId]);

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['unified-expenses'] });
    queryClient.invalidateQueries({ queryKey: ['unified-warehouse-out'] });
    queryClient.invalidateQueries({ queryKey: ['financial-report'] });
    queryClient.invalidateQueries({ queryKey: ['pnl-data'] });
    queryClient.invalidateQueries({ queryKey: ['warehouse-master-items'] });
    queryClient.invalidateQueries({ queryKey: ['warehouse-transactions'] });
    queryClient.invalidateQueries({ queryKey: ['shift-cash-expenses'] });
    void refetchExpenses();
    void refetchWarehouseOuts();
    void refetchTemplates();
  };

  const handleCompressUpload = async (
    file: File,
    setter: (url: string) => void
  ) => {
    if (!file.type.startsWith('image/')) {
      toast.error('Bukti harus berupa gambar (JPG/PNG/WebP).');
      return;
    }
    try {
      const res = await compressImageFile(file, {
        maxSizeKB: 200,
        maxWidth: 1200,
        maxHeight: 1600,
        mimeType: 'image/jpeg',
      });
      setter(res.dataUrl);
      toast.success(`Bukti dikompresi (${res.compressedSizeKB}KB).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memproses gambar');
    }
  };

  const handleSaveOpex = async (e: React.FormEvent) => {
    e.preventDefault();
    const numAmt = Math.max(0, Number(opexAmount) || 0);
    const targetStore = opexStoreId || primaryStoreId;
    if (!targetStore) {
      toast.error('Pilih cabang terlebih dahulu.');
      return;
    }
    if (numAmt <= 0) {
      toast.error('Nominal pengeluaran wajib lebih dari 0.');
      return;
    }
    if (opexChip === 'Lainnya' && !opexCustomCat.trim()) {
      toast.error('Ketik nama kategori custom untuk Lainnya.');
      return;
    }
    if (opexChip === 'Kasbon' && !opexEmployeeName.trim()) {
      toast.error('Isi nama karyawan yang kasbon.');
      return;
    }

    setSavingOpex(true);
    try {
      const resolvedOpex = opexChip === 'Lainnya' ? opexCustomCat.trim() : opexChip;
      const fundingSourceDb = opexFunding === 'LACI_KASIR' ? 'cash_drawer' : 'owner_transfer';

      const { error } = await (supabase as any).from('expenses').insert({
        store_id: targetStore,
        expense_date: opexDate,
        category: opexDbCat,
        custom_category: opexDbCat === 'other' ? resolvedOpex : null,
        employee_name: opexChip === 'Kasbon' ? opexEmployeeName.trim() : null,
        amount: numAmt,
        description: opexNotes.trim() || resolvedOpex,
        funding_source: fundingSourceDb,
        funding_channel: opexFunding,
        expense_group: 'OPEX',
        opex_category: resolvedOpex,
        period_month: opexDate.slice(0, 7),
        status: 'ACTIVE',
        receipt_photo_url: opexPhotoUrl || null,
        recorded_by_user_id: user?.id || null,
        recorded_by_name: user?.full_name || user?.email || 'Owner',
      });

      if (error) throw error;

      toast.success(
        opexFunding === 'LACI_KASIR'
          ? `${resolvedOpex} ${formatRp(numAmt)} tersimpan (Laci Kasir — memotong Tutup Shift).`
          : `${resolvedOpex} ${formatRp(numAmt)} tersimpan (Transfer Pusat — TIDAK memotong Laci Kasir).`
      );
      setOpexAmount('');
      setOpexNotes('');
      setOpexCustomCat('');
      setOpexEmployeeName('');
      setOpexPhotoUrl('');
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan OPEX');
    } finally {
      setSavingOpex(false);
    }
  };

  const handleSaveShopeePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const numAmt = Math.max(0, Number(shopAmount) || 0);
    if (!primaryStoreId) {
      toast.error('Cabang utama belum terdeteksi.');
      return;
    }
    if (numAmt <= 0) {
      toast.error('Total bayar (termasuk ongkir) wajib lebih dari 0.');
      return;
    }

    const linkMaster = shopLinkMasterItemId !== 'NONE';
    const linkQtyNum = Number(shopLinkQty);
    if (linkMaster && (!Number.isFinite(linkQtyNum) || linkQtyNum <= 0)) {
      toast.error('Isi Qty barang masuk gudang (> 0) atau pilih Tanpa Tambah Stok.');
      return;
    }

    setSavingShop(true);
    try {
      let linkedTxId: string | null = null;
      if (linkMaster) {
        const { data: txData, error: txErr } = await (supabase as any).rpc(
          'warehouse_record_stock_in',
          {
            p_master_item_id: shopLinkMasterItemId,
            p_tx_date: shopDate,
            p_quantity: linkQtyNum,
            p_supplier: shopVendor,
            p_notes: shopNotes.trim() || `Belanja ${shopVendor} (${formatRp(numAmt)})`,
          }
        );
        if (txErr) throw txErr;
        linkedTxId = (txData as { id?: string } | null)?.id || null;
      }

      const { error } = await (supabase as any).from('expenses').insert({
        store_id: primaryStoreId,
        expense_date: shopDate,
        category: 'other',
        custom_category: `Belanja Gudang (${shopCategory})`,
        amount: numAmt,
        description: shopNotes.trim() || `Belanja ${shopVendor} — ${shopCategory}`,
        funding_source: 'owner_transfer',
        funding_channel: shopChannel,
        expense_group: 'WAREHOUSE_PURCHASE',
        opex_category: shopCategory,
        vendor_name: shopVendor,
        is_central_warehouse: true,
        warehouse_tx_id: linkedTxId,
        period_month: shopDate.slice(0, 7),
        status: 'ACTIVE',
        receipt_photo_url: shopPhotoUrl || null,
        recorded_by_user_id: user?.id || null,
        recorded_by_name: user?.full_name || user?.email || 'Owner',
      });

      if (error) throw error;

      toast.success(
        linkMaster
          ? `Belanja ${shopVendor} ${formatRp(numAmt)} tercatat + stok Gudang Pusat bertambah (tidak memotong laci kasir).`
          : `Belanja ${shopVendor} ${formatRp(numAmt)} tercatat sebagai Cash Out Gudang Pusat (tidak memotong laci kasir).`
      );
      setShopAmount('');
      setShopNotes('');
      setShopPhotoUrl('');
      setShopLinkMasterItemId('NONE');
      setShopLinkQty('');
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan belanja gudang');
    } finally {
      setSavingShop(false);
    }
  };

  const handleGenerateFixedCosts = async () => {
    setGeneratingFixed(true);
    try {
      const { data, error } = await (supabase as any).rpc('generate_monthly_fixed_expenses', {
        p_period_month: selectedMonth,
      });
      if (error) throw error;
      const res = (data || {}) as { created?: number; skipped?: number };
      if ((res.created || 0) === 0) {
        toast.info(
          `Biaya tetap bulan ${formatMonthTitle(selectedMonth)} sudah ter-generate semua (${res.skipped || 0} cabang sudah ada — anti-duplikat).`
        );
      } else {
        toast.success(
          `Berhasil generate ${res.created} Biaya Tetap bulan ${formatMonthTitle(selectedMonth)} (Sumber: Transfer Pusat • ${res.skipped || 0} dilewati karena sudah ada).`
        );
      }
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal generate biaya tetap');
    } finally {
      setGeneratingFixed(false);
    }
  };

  const handleSaveTemplateEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTpl) return;
    const numAmt = Math.max(0, Number(tplAmount) || 0);
    setSavingTpl(true);
    try {
      const { error } = await (supabase as any)
        .from('fixed_expense_templates')
        .update({
          amount: numAmt,
          notes: tplNotes.trim() || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', editingTpl.id);
      if (error) throw error;
      toast.success('Template biaya tetap bulanan diperbarui.');
      setEditingTpl(null);
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan template');
    } finally {
      setSavingTpl(false);
    }
  };

  const handleConfirmVoidExpense = async () => {
    if (!voidTarget) return;
    if (voidReason.trim().length < 3) {
      toast.error('Alasan Void wajib diisi minimal 3 karakter.');
      return;
    }
    setSavingVoid(true);
    try {
      const { error } = await (supabase as any).rpc('expense_void_transaction', {
        p_expense_id: voidTarget.id,
        p_reason: voidReason.trim(),
      });
      if (error) throw error;
      toast.success('Pengeluaran ditandai VOIDED & tercatat di Audit Log Gudang.');
      setVoidTarget(null);
      setVoidReason('');
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal Void pengeluaran');
    } finally {
      setSavingVoid(false);
    }
  };

  const branchFilterLabel =
    selectedStoreId === 'ALL'
      ? 'Semua Cabang'
      : getBranchNameById(selectedStoreId);

  const handleExportExcel = async () => {
    try {
      await exportUnifiedExpensesToExcel({
        periodLabel: formatMonthTitle(selectedMonth),
        branchLabel: branchFilterLabel,
        summary,
        expenses: visibleExpenses,
        resolveStoreLabel: (sid) => getBranchNameById(sid),
      });
      toast.success('Laporan Pengeluaran Terpadu (.xlsx) berhasil diunduh.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal export Excel');
    }
  };

  return (
    <div className="space-y-4">
      {/* Filter Bar: Month/Year + Branch + Export */}
      <Card className="border-slate-200 rounded-2xl bg-white">
        <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-700">
              <Calendar className="h-4 w-4 text-blue-600" />
              Bulan:
            </span>
            <Input
              type="month"
              value={selectedMonth}
              onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
              className="h-9 w-44 font-bold bg-white"
            />
            <div className="flex flex-wrap items-center gap-1.5 ml-1">
              <button
                type="button"
                onClick={() => setSelectedStoreId('ALL')}
                className={`h-9 px-3 rounded-xl text-xs font-extrabold border transition-all ${
                  selectedStoreId === 'ALL'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Semua Cabang
              </button>
              {userStores.map((st) => (
                <button
                  key={st.store_id}
                  type="button"
                  onClick={() => setSelectedStoreId(st.store_id)}
                  className={`h-9 px-3 rounded-xl text-xs font-bold border transition-all ${
                    selectedStoreId === st.store_id
                      ? 'bg-blue-600 text-white border-blue-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {getBranchCodeByStore(st.store_id)}
                  {st.is_active === false ? ' (Arsip)' : ''}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={refreshAll} className="h-9 font-bold">
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Segarkan
            </Button>
            <Button
              size="sm"
              onClick={() => void handleExportExcel()}
              className="h-9 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold"
            >
              <FileSpreadsheet className="h-4 w-4 mr-1.5" />
              Export Excel (.xlsx)
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 2 Anti-Double-Count Headline Cards + Central Warehouse Stock Delta */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        <Card className="border-rose-200 bg-rose-50/40 rounded-2xl">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wide text-rose-900">
                1. Total Uang Keluar Riil (Cash Out)
              </span>
              <Badge className="bg-rose-600 text-white text-[10px]">Cocokkan Mutasi Rekening</Badge>
            </div>
            <p className="text-2xl sm:text-3xl font-black text-rose-700">
              {formatRp(summary.totalCashOut)}
            </p>
            <p className="text-xs text-slate-700">
              OPEX (Laci: <b>{formatRp(summary.opexLaciKasir)}</b> + Pusat:{' '}
              <b>{formatRp(summary.opexPusatTransfer)}</b>) + Belanja Shopee/Supplier:{' '}
              <b>{formatRp(summary.warehousePurchaseTotal)}</b> + Biaya Tetap:{' '}
              <b>{formatRp(summary.fixedCostTotal)}</b>
            </p>
          </CardContent>
        </Card>

        <Card className="border-blue-200 bg-blue-50/40 rounded-2xl">
          <CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wide text-blue-950">
                2. Total Biaya Operasional ({branchFilterLabel})
              </span>
              <Badge className="bg-blue-700 text-white text-[10px]">Bebas Dobel Hitung</Badge>
            </div>
            <p className="text-2xl sm:text-3xl font-black text-blue-800">
              {formatRp(summary.totalBranchOperationalCost)}
            </p>
            <p className="text-xs text-slate-700">
              COGS Barang Keluar Gudang (snapshot): <b>{formatRp(summary.warehouseOutCogsTotal)}</b> +
              OPEX Cabang: <b>{formatRp(summary.opexTotal)}</b> + Biaya Tetap:{' '}
              <b>{formatRp(summary.fixedCostTotal)}</b>
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Legacy [KASBON] Archive Info (strictly excluded from OPEX & P&L) */}
      {summary.legacyKasbonArchiveTotal > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-950">
          <b>Info Arsip Kasbon Lama (di luar OPEX):</b> ditemukan catatan lama bertag{' '}
          <code>[KASBON]</code> sebesar <b>{formatRp(summary.legacyKasbonArchiveTotal)}</b> —
          otomatis dikecualikan dari Total OPEX &amp; Laba Rugi. Seluruh kasbon aktif dikelola di
          menu <b>Kasbon Karyawan</b>.
        </div>
      )}

      {/* Central Warehouse Stock Value Delta Info Banner */}
      {selectedStoreId === 'ALL' && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-950">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-indigo-700 shrink-0" />
            <span>
              <b>Perubahan Nilai Stok Gudang Pusat ({formatMonthTitle(selectedMonth)}):</b> Belanja
              Shopee/Supplier ({formatRp(summary.warehousePurchaseTotal)}) &minus; Barang Keluar ke
              Cabang ({formatRp(summary.warehouseOutCogsTotal)}) ={' '}
              <b
                className={
                  summary.centralWarehouseInventoryDelta >= 0
                    ? 'text-emerald-800'
                    : 'text-amber-900'
                }
              >
                {summary.centralWarehouseInventoryDelta >= 0 ? '+' : ''}
                {formatRp(summary.centralWarehouseInventoryDelta)}
              </b>{' '}
              (selisih tersimpan sebagai persediaan stok, bukan dobel biaya).
            </span>
          </div>
        </div>
      )}

      {/* Unified Quick Input Panels (OPEX Owner / Belanja Shopee / Biaya Tetap Bulanan) */}
      <Card className="border-slate-200 rounded-2xl bg-white">
        <CardHeader className="pb-3 border-b bg-slate-50/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-extrabold text-slate-900">
                Input Pengeluaran Terpadu (Khusus Owner / Buna)
              </CardTitle>
              <CardDescription>
                Hanya sumber dana <b>Laci Kasir</b> yang memotong Tutup Shift. <b>Transfer Pusat</b>,{' '}
                <b>Shopee</b>, &amp; <b>Biaya Tetap</b> tidak menyentuh laci kasir.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant={activeInputTab === 'opex' ? 'default' : 'outline'}
                onClick={() => setActiveInputTab('opex')}
                className="h-9 font-bold text-xs"
              >
                <Zap className="h-3.5 w-3.5 mr-1" />
                OPEX Cabang &amp; Gaji
              </Button>
              <Button
                type="button"
                size="sm"
                variant={activeInputTab === 'shopee' ? 'default' : 'outline'}
                onClick={() => setActiveInputTab('shopee')}
                className="h-9 font-bold text-xs"
              >
                <ShoppingCart className="h-3.5 w-3.5 mr-1" />
                Belanja Gudang / Shopee
              </Button>
              <Button
                type="button"
                size="sm"
                variant={activeInputTab === 'fixed' ? 'default' : 'outline'}
                onClick={() => setActiveInputTab('fixed')}
                className="h-9 font-bold text-xs"
              >
                <Repeat className="h-3.5 w-3.5 mr-1" />
                Biaya Tetap (Sewa)
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-4">
          {activeInputTab === 'opex' && (
            <form onSubmit={handleSaveOpex} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Tanggal *</Label>
                  <Input
                    type="date"
                    value={opexDate}
                    onChange={(e) => setOpexDate(e.target.value)}
                    className="h-11"
                    required
                  />
                </div>
                <div className="md:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Cabang *</Label>
                  <Select value={opexStoreId} onValueChange={setOpexStoreId}>
                    <SelectTrigger className="h-11 bg-white font-bold">
                      <SelectValue placeholder="Pilih cabang..." />
                    </SelectTrigger>
                    <SelectContent>
                      {userStores
                        .filter((s) => s.is_active !== false)
                        .map((s) => (
                          <SelectItem key={s.store_id} value={s.store_id}>
                            {s.store_name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="md:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Nominal (Rp) *</Label>
                  <Input
                    type="number"
                    min={500}
                    step={500}
                    value={opexAmount}
                    onChange={(e) => setOpexAmount(e.target.value)}
                    placeholder="Contoh: 250000"
                    className="h-11 font-extrabold"
                    required
                  />
                </div>
                <div className="md:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Sumber Dana *</Label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setOpexFunding('PUSAT_TRANSFER')}
                      className={`h-11 rounded-lg border-2 text-xs font-extrabold transition-all ${
                        opexFunding === 'PUSAT_TRANSFER'
                          ? 'bg-blue-600 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      Transfer Pusat
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpexFunding('LACI_KASIR')}
                      className={`h-11 rounded-lg border-2 text-xs font-extrabold transition-all ${
                        opexFunding === 'LACI_KASIR'
                          ? 'bg-rose-600 text-white border-rose-700'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      Laci Kasir
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Kategori OPEX (Ketuk Cepat) *</Label>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {OPEX_QUICK_CHIPS.map((chip) => {
                    const active = opexChip === chip.label;
                    return (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => {
                          setOpexChip(chip.label);
                          setOpexDbCat(chip.dbCategory);
                        }}
                        className={`min-h-[44px] rounded-xl border-2 px-2.5 py-1.5 text-xs font-extrabold flex items-center gap-1.5 text-left transition-all ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {renderChipIcon(chip.iconKey)}
                        <span className="leading-tight">{chip.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {opexChip === 'Lainnya' && (
                <Input
                  value={opexCustomCat}
                  onChange={(e) => setOpexCustomCat(e.target.value)}
                  placeholder="Ketik nama kategori custom..."
                  className="h-11 bg-amber-50/50 border-amber-300 font-semibold"
                  required
                />
              )}
              {opexChip === 'Kasbon' && (
                <Input
                  value={opexEmployeeName}
                  onChange={(e) => setOpexEmployeeName(e.target.value)}
                  placeholder="Nama karyawan yang melakukan kasbon..."
                  className="h-11 bg-purple-50/50 border-purple-300 font-semibold"
                  required
                />
              )}

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-8 space-y-1">
                  <Label className="text-xs font-bold">Catatan (Opsional)</Label>
                  <Input
                    value={opexNotes}
                    onChange={(e) => setOpexNotes(e.target.value)}
                    placeholder="Contoh: Gaji karyawan Desember / Token PLN 200rb..."
                    className="h-11"
                  />
                </div>
                <div className="md:col-span-4 flex items-center gap-2">
                  <input
                    ref={opexFileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleCompressUpload(f, setOpexPhotoUrl);
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => opexFileRef.current?.click()}
                    className="h-11 text-xs font-bold"
                  >
                    <Camera className="h-4 w-4 mr-1.5" />
                    {opexPhotoUrl ? 'Nota Terlampir ✓' : 'Foto Nota (Opsional)'}
                  </Button>
                  <Button
                    type="submit"
                    disabled={savingOpex}
                    className="h-11 flex-1 bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs whitespace-nowrap"
                  >
                    {savingOpex ? 'Menyimpan...' : 'Simpan OPEX'}
                  </Button>
                </div>
              </div>
            </form>
          )}

          {activeInputTab === 'shopee' && (
            <form onSubmit={handleSaveShopeePurchase} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Tanggal Belanja *</Label>
                  <Input
                    type="date"
                    value={shopDate}
                    onChange={(e) => setShopDate(e.target.value)}
                    className="h-11"
                    required
                  />
                </div>
                <div className="md:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Toko / Platform *</Label>
                  <Select
                    value={shopVendor}
                    onValueChange={(v) => {
                      setShopVendor(v);
                      setShopChannel(v === 'Shopee' ? 'SHOPEE' : 'PUSAT_TRANSFER');
                    }}
                  >
                    <SelectTrigger className="h-11 bg-white font-bold">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {WAREHOUSE_PURCHASE_VENDORS.map((v) => (
                        <SelectItem key={v} value={v}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="md:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Kategori Gudang *</Label>
                  <Select value={shopCategory} onValueChange={setShopCategory}>
                    <SelectTrigger className="h-11 bg-white font-bold">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {WAREHOUSE_ITEM_CATEGORIES.map((c) => (
                        <SelectItem key={c} value={c}>
                          {c}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="md:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Total Bayar (+ Ongkir) *</Label>
                  <Input
                    type="number"
                    min={500}
                    step={500}
                    value={shopAmount}
                    onChange={(e) => setShopAmount(e.target.value)}
                    placeholder="Contoh: 485000"
                    className="h-11 font-extrabold"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3">
                <div className="md:col-span-7 space-y-1">
                  <Label className="text-xs font-bold text-indigo-950">
                    Sekaligus Tambah Stok Gudang Pusat? (Opsional — anti dobel biaya)
                  </Label>
                  <Select value={shopLinkMasterItemId} onValueChange={setShopLinkMasterItemId}>
                    <SelectTrigger className="h-10 bg-white text-xs font-semibold">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="NONE">
                        Hanya catat total belanja global (stok masuk diinput terpisah di Gudang)
                      </SelectItem>
                      {masterItems.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          + Tambah Stok: {m.name} ({m.unit})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {shopLinkMasterItemId !== 'NONE' && (
                  <div className="md:col-span-5 space-y-1">
                    <Label className="text-xs font-bold text-indigo-950">Qty Masuk Gudang *</Label>
                    <Input
                      type="number"
                      min={0.5}
                      step="0.5"
                      value={shopLinkQty}
                      onChange={(e) => setShopLinkQty(e.target.value)}
                      placeholder="Contoh: 10"
                      className="h-10 bg-white font-bold"
                      required
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-7 space-y-1">
                  <Label className="text-xs font-bold">Catatan / Link Pesanan (Opsional)</Label>
                  <Input
                    value={shopNotes}
                    onChange={(e) => setShopNotes(e.target.value)}
                    placeholder="Contoh: Order Shopee #2412... Deterjen 5 jerigen + plastik"
                    className="h-11"
                  />
                </div>
                <div className="md:col-span-5 flex items-center gap-2">
                  <input
                    ref={shopFileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleCompressUpload(f, setShopPhotoUrl);
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => shopFileRef.current?.click()}
                    className="h-11 text-xs font-bold"
                  >
                    <Upload className="h-4 w-4 mr-1.5" />
                    {shopPhotoUrl ? 'Bukti Terlampir ✓' : 'Bukti Bayar (Opsional)'}
                  </Button>
                  <Button
                    type="submit"
                    disabled={savingShop}
                    className="h-11 flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs whitespace-nowrap"
                  >
                    {savingShop ? 'Menyimpan...' : 'Simpan Belanja Gudang'}
                  </Button>
                </div>
              </div>
            </form>
          )}

          {activeInputTab === 'fixed' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50/60 p-3.5">
                <div className="text-xs text-violet-950">
                  <p className="font-extrabold text-sm">
                    Generate Biaya Tetap Bulan {formatMonthTitle(selectedMonth)}
                  </p>
                  <p className="text-violet-900">
                    Otomatis membuat catatan <b>Sewa Ruko</b> seluruh cabang aktif bersumber{' '}
                    <b>Transfer Pusat</b> (anti-duplikat per bulan &amp; cabang, tidak memotong laci
                    kasir).
                  </p>
                </div>
                <Button
                  type="button"
                  disabled={generatingFixed}
                  onClick={() => void handleGenerateFixedCosts()}
                  className="h-11 px-5 bg-violet-700 hover:bg-violet-800 text-white font-extrabold text-xs whitespace-nowrap"
                >
                  <Repeat className="h-4 w-4 mr-1.5" />
                  {generatingFixed
                    ? 'Memproses...'
                    : `Generate Biaya Tetap (${formatMonthTitle(selectedMonth)})`}
                </Button>
              </div>

              <div className="overflow-x-auto rounded-xl border">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-slate-50">
                      <TableHead className="font-bold">Cabang</TableHead>
                      <TableHead className="font-bold">Nama Biaya Tetap</TableHead>
                      <TableHead className="font-bold text-right">Nominal / Bulan</TableHead>
                      <TableHead className="font-bold">Catatan</TableHead>
                      <TableHead className="font-bold text-right">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {fixedTemplates.map((tpl) => (
                      <TableRow key={tpl.id}>
                        <TableCell className="font-bold text-xs">
                          {getBranchNameById(tpl.store_id)} ({getBranchCodeByStore(tpl.store_id)})
                        </TableCell>
                        <TableCell className="text-xs font-semibold">{tpl.name}</TableCell>
                        <TableCell className="text-right font-extrabold text-slate-900">
                          {formatRp(tpl.amount)}
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">{tpl.notes || '-'}</TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditingTpl(tpl);
                              setTplAmount(String(tpl.amount));
                              setTplNotes(tpl.notes || '');
                            }}
                            className="h-8 text-xs font-bold"
                          >
                            <Edit2 className="h-3.5 w-3.5 mr-1" />
                            Edit Nominal
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Category Breakdown Table (Laci Kasir vs Pusat / Shopee) */}
      <Card className="border-slate-200 rounded-2xl bg-white">
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-blue-600" />
            Rincian Pengeluaran per Kategori — {formatMonthTitle(selectedMonth)} ({branchFilterLabel})
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {summary.byCategory.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              Belum ada transaksi pengeluaran aktif pada bulan {formatMonthTitle(selectedMonth)}.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50">
                    <TableHead className="font-bold">Kategori</TableHead>
                    <TableHead className="font-bold text-center">Jml</TableHead>
                    <TableHead className="font-bold text-right">Laci Kasir</TableHead>
                    <TableHead className="font-bold text-right">Pusat / Shopee</TableHead>
                    <TableHead className="font-bold text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {summary.byCategory.map((row) => (
                    <TableRow key={row.category}>
                      <TableCell className="font-bold text-slate-900">{row.category}</TableCell>
                      <TableCell className="text-center text-xs">{row.count}x</TableCell>
                      <TableCell className="text-right text-xs font-semibold text-rose-700">
                        {formatRp(row.laciKasir)}
                      </TableCell>
                      <TableCell className="text-right text-xs font-semibold text-blue-700">
                        {formatRp(row.pusatShopee)}
                      </TableCell>
                      <TableCell className="text-right font-extrabold text-slate-900">
                        {formatRp(row.total)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Transaction History List (ZERO hard delete -> Void with audit log) */}
      <Card className="border-slate-200 rounded-2xl bg-white">
        <CardHeader className="pb-2">
          <CardTitle className="text-base font-extrabold text-slate-900">
            Riwayat Transaksi Pengeluaran ({visibleExpenses.length})
          </CardTitle>
          <CardDescription>
            Tidak ada hapus permanen. Gunakan tombol <b>Void</b> untuk membatalkan catatan salah
            input agar tercatat rapi di Audit Log Gudang.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loadingExpenses ? (
            <p className="py-8 text-center text-sm text-slate-500">Memuat pengeluaran...</p>
          ) : visibleExpenses.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              Tidak ada transaksi pengeluaran untuk filter ini.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50">
                    <TableHead className="font-bold">Tanggal</TableHead>
                    <TableHead className="font-bold">Cabang / Unit</TableHead>
                    <TableHead className="font-bold">Kategori</TableHead>
                    <TableHead className="font-bold">Sumber Dana</TableHead>
                    <TableHead className="font-bold text-right">Nominal</TableHead>
                    <TableHead className="font-bold">Catatan &amp; Bukti</TableHead>
                    <TableHead className="font-bold text-right">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleExpenses.map((exp) => {
                    const isVoided = exp.status === 'VOIDED';
                    const channel = resolveExpenseFundingChannel(exp);
                    const catLabel = resolveCanonicalOpexCategory(exp);
                    return (
                      <TableRow key={exp.id} className={isVoided ? 'opacity-60 bg-rose-50/30' : ''}>
                        <TableCell className="text-xs font-semibold whitespace-nowrap">
                          {formatDateIndoShort(exp.expense_date)}
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {exp.is_central_warehouse ? (
                            <Badge className="bg-indigo-100 text-indigo-900 border border-indigo-300 font-bold">
                              Gudang Pusat
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="font-bold">
                              {getBranchCodeByStore(exp.store_id)}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-xs">
                          <p className={`font-bold ${isVoided ? 'line-through' : 'text-slate-900'}`}>
                            {catLabel}
                          </p>
                          <p className="text-[10px] text-slate-500">
                            {exp.expense_group === 'WAREHOUSE_PURCHASE'
                              ? `Belanja ${exp.vendor_name || 'Gudang'}`
                              : exp.expense_group === 'FIXED_COST'
                                ? 'Biaya Tetap'
                                : 'OPEX'}
                            {exp.employee_name ? ` • ${exp.employee_name}` : ''}
                          </p>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Badge
                            className={
                              channel === 'LACI_KASIR'
                                ? 'bg-rose-100 text-rose-900 border border-rose-300 text-[11px] font-bold'
                                : channel === 'SHOPEE'
                                  ? 'bg-orange-100 text-orange-950 border border-orange-300 text-[11px] font-bold'
                                  : 'bg-blue-100 text-blue-900 border border-blue-300 text-[11px] font-bold'
                            }
                          >
                            {channel === 'LACI_KASIR'
                              ? 'Laci Kasir'
                              : channel === 'SHOPEE'
                                ? 'Shopee (Pusat)'
                                : 'Transfer Pusat'}
                          </Badge>
                        </TableCell>
                        <TableCell
                          className={`text-right font-extrabold whitespace-nowrap ${
                            isVoided ? 'line-through text-slate-400' : 'text-slate-900'
                          }`}
                        >
                          {formatRp(exp.amount)}
                        </TableCell>
                        <TableCell className="text-xs text-slate-700 max-w-[260px]">
                          <p>{exp.description || '-'}</p>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            {exp.receipt_photo_url ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-6 px-1.5 text-[11px] text-blue-700"
                                onClick={() => setPreviewPhoto(exp.receipt_photo_url || null)}
                              >
                                <Eye className="h-3 w-3 mr-1" />
                                Lihat Nota
                              </Button>
                            ) : (
                              <Badge variant="outline" className="text-[10px] text-slate-500">
                                Tanpa Nota
                              </Badge>
                            )}
                            {isVoided && (
                              <Badge variant="destructive" className="text-[10px]">
                                VOIDED: {exp.void_reason}
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {!isVoided && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setVoidTarget(exp);
                                setVoidReason('');
                              }}
                              className="h-8 px-2.5 text-xs font-bold border-rose-300 text-rose-700 hover:bg-rose-50"
                            >
                              <Ban className="h-3.5 w-3.5 mr-1" />
                              Void
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Edit Fixed Cost Template Modal */}
      <Dialog open={!!editingTpl} onOpenChange={(o) => !o && setEditingTpl(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Biaya Tetap — {editingTpl?.name}</DialogTitle>
            <DialogDescription>
              {editingTpl ? getBranchNameById(editingTpl.store_id) : ''}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveTemplateEdit} className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs font-bold">Nominal per Bulan (Rp) *</Label>
              <Input
                type="number"
                min={0}
                value={tplAmount}
                onChange={(e) => setTplAmount(e.target.value)}
                className="h-11 font-extrabold"
                required
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-bold">Catatan</Label>
              <Input
                value={tplNotes}
                onChange={(e) => setTplNotes(e.target.value)}
                className="h-11"
              />
            </div>
            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setEditingTpl(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={savingTpl} className="bg-blue-600 text-white font-bold">
                {savingTpl ? 'Menyimpan...' : 'Simpan Template'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Void Expense Modal */}
      <Dialog open={!!voidTarget} onOpenChange={(o) => !o && setVoidTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-rose-700">
              <Ban className="h-5 w-5" />
              Void Catatan Pengeluaran
            </DialogTitle>
            <DialogDescription>
              {voidTarget
                ? `${resolveCanonicalOpexCategory(voidTarget)} • ${formatRp(voidTarget.amount)}`
                : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-1">
            <Label className="text-xs font-bold">Alasan Void (Wajib) *</Label>
            <Textarea
              rows={3}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="Contoh: Salah nominal / input ganda..."
              className="text-sm"
            />
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setVoidTarget(null)}>
              Batal
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={savingVoid || voidReason.trim().length < 3}
              onClick={() => void handleConfirmVoidExpense()}
              className="font-bold"
            >
              {savingVoid ? 'Memproses...' : 'Konfirmasi Void'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Receipt Photo Lightbox */}
      <Dialog open={!!previewPhoto} onOpenChange={(o) => !o && setPreviewPhoto(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Foto Nota / Bukti Bayar</DialogTitle>
          </DialogHeader>
          {previewPhoto && (
            <img
              src={previewPhoto}
              alt="Bukti nota"
              className="w-full max-h-[70vh] object-contain rounded-xl border"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
