import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Boxes,
  Calendar,
  FileSpreadsheet,
  MessageCircle,
  Package,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
import { exportWarehouseToExcel } from '@/utils/excelExport';
import {
  BRANCH_DEFINITIONS,
  buildWarehouseRecapWAMessage,
  buildWhatsAppUrl,
  getBranchCodeByStore,
  getBranchShortNameById,
  type WarehouseStockSummary88,
  type WarehouseTransaction88,
} from '@/types/laundryPro88';

type FilterMode = 'daily' | 'monthly' | 'custom';

const LOW_STOCK_THRESHOLD = 5;

const toLocalDateStr = (d = new Date()) => {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const toMonthStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

export const WarehousePage: React.FC = () => {
  usePageTitle('Gudang & Distribusi — Laundry Pro 88');
  const { user, actionPermissions } = useAuth();
  const { currentStore, userStores } = useStore();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<'in' | 'out' | 'stock'>('in');

  // Filter state (shared across Masuk & Keluar views)
  const [filterMode, setFilterMode] = useState<FilterMode>('monthly');
  const [filterDay, setFilterDay] = useState<string>(() => toLocalDateStr());
  const [filterMonth, setFilterMonth] = useState<string>(() => toMonthStr());
  const [customStart, setCustomStart] = useState<string>(() => {
    const d = new Date();
    d.setDate(1);
    return toLocalDateStr(d);
  });
  const [customEnd, setCustomEnd] = useState<string>(() => toLocalDateStr());

  // Form 1: Barang Masuk
  const [inDate, setInDate] = useState<string>(() => toLocalDateStr());
  const [inItemName, setInItemName] = useState('');
  const [inUnit, setInUnit] = useState('Jerigen 5L');
  const [inQty, setInQty] = useState('');
  const [inSupplier, setInSupplier] = useState('');
  const [inNotes, setInNotes] = useState('');
  const [savingIn, setSavingIn] = useState(false);

  // Form 2: Barang Keluar ke Cabang
  const [outDate, setOutDate] = useState<string>(() => toLocalDateStr());
  const [outBranchId, setOutBranchId] = useState<string>(BRANCH_DEFINITIONS[0].id);
  const [outItemName, setOutItemName] = useState('');
  const [outUnit, setOutUnit] = useState('Jerigen 5L');
  const [outQty, setOutQty] = useState('');
  const [outReceiver, setOutReceiver] = useState('');
  const [outNotes, setOutNotes] = useState('');
  const [savingOut, setSavingOut] = useState(false);

  const [exporting, setExporting] = useState(false);

  const storeNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    BRANCH_DEFINITIONS.forEach((b) => {
      map[b.id] = b.name;
    });
    userStores.forEach((s) => {
      map[s.store_id] = s.store_name;
    });
    return map;
  }, [userStores]);

  // Dynamic Owner WA number from store settings
  const ownerWaNumber = useMemo(() => {
    const fromCurrent = currentStore?.store_owner_whatsapp?.trim();
    if (fromCurrent) return fromCurrent;
    const fromAny = userStores.find((s) => s.store_owner_whatsapp?.trim())?.store_owner_whatsapp?.trim();
    return fromAny || '';
  }, [currentStore, userStores]);

  const {
    data: transactions = [],
    isLoading,
    refetch,
    isRefetching,
  } = useQuery({
    queryKey: ['warehouse-transactions'],
    queryFn: async (): Promise<WarehouseTransaction88[]> => {
      const { data, error } = await (supabase as any)
        .from('warehouse_transactions')
        .select('*')
        .order('tx_date', { ascending: false })
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as WarehouseTransaction88[];
    },
  });

  // Compute live automatic stock summary (Total Masuk - Total Keluar)
  const stockSummary: WarehouseStockSummary88[] = useMemo(() => {
    const map = new Map<string, WarehouseStockSummary88>();
    for (const tx of transactions) {
      const key = `${tx.item_name.trim().toLowerCase()}__${tx.category_unit.trim().toLowerCase()}`;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          item_name: tx.item_name.trim(),
          category_unit: tx.category_unit.trim(),
          total_in: 0,
          total_out: 0,
          remaining_stock: 0,
          is_low_stock: false,
        };
        map.set(key, entry);
      }
      const q = Number(tx.quantity || 0);
      if (tx.tx_type === 'in') entry.total_in += q;
      else entry.total_out += q;
      entry.remaining_stock = entry.total_in - entry.total_out;
      entry.is_low_stock = entry.remaining_stock < LOW_STOCK_THRESHOLD;
    }
    return Array.from(map.values()).sort((a, b) => a.remaining_stock - b.remaining_stock);
  }, [transactions]);

  const lowStockCount = stockSummary.filter((s) => s.is_low_stock).length;

  const filterLabel = useMemo(() => {
    if (filterMode === 'daily') return `Harian (${filterDay})`;
    if (filterMode === 'monthly') return `Bulanan (${filterMonth})`;
    return `Custom (${customStart} s/d ${customEnd})`;
  }, [filterMode, filterDay, filterMonth, customStart, customEnd]);

  const matchesDateFilter = (txDate: string) => {
    if (filterMode === 'daily') return txDate === filterDay;
    if (filterMode === 'monthly') return txDate.startsWith(filterMonth);
    return txDate >= customStart && txDate <= customEnd;
  };

  const filteredIn = useMemo(
    () => transactions.filter((t) => t.tx_type === 'in' && matchesDateFilter(t.tx_date)),
    [transactions, filterMode, filterDay, filterMonth, customStart, customEnd]
  );

  const filteredOut = useMemo(
    () => transactions.filter((t) => t.tx_type === 'out' && matchesDateFilter(t.tx_date)),
    [transactions, filterMode, filterDay, filterMonth, customStart, customEnd]
  );

  const actorName = user?.full_name || user?.email || 'Manager';

  const handleAddStockIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(inQty);
    if (!inItemName.trim() || !inUnit.trim() || !Number.isFinite(qty) || qty <= 0) {
      toast.error('Nama barang, satuan, dan jumlah (Qty > 0) wajib diisi.');
      return;
    }

    setSavingIn(true);
    try {
      const { error } = await (supabase as any).from('warehouse_transactions').insert({
        tx_type: 'in',
        tx_date: inDate,
        item_name: inItemName.trim(),
        category_unit: inUnit.trim(),
        quantity: qty,
        supplier_or_source: inSupplier.trim() || null,
        target_store_id: null,
        receiver_name: null,
        notes: inNotes.trim() || null,
        recorded_by_name: actorName,
      });
      if (error) throw error;

      toast.success(`Barang masuk "${inItemName.trim()}" (${qty} ${inUnit.trim()}) berhasil dicatat!`);
      setInItemName('');
      setInQty('');
      setInSupplier('');
      setInNotes('');
      queryClient.invalidateQueries({ queryKey: ['warehouse-transactions'] });
      void refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mencatat barang masuk');
    } finally {
      setSavingIn(false);
    }
  };

  const handleAddStockOut = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(outQty);
    if (!outItemName.trim() || !outUnit.trim() || !Number.isFinite(qty) || qty <= 0 || !outBranchId) {
      toast.error('Cabang tujuan, nama barang, satuan, dan Qty (> 0) wajib diisi.');
      return;
    }

    setSavingOut(true);
    try {
      const { error } = await (supabase as any).from('warehouse_transactions').insert({
        tx_type: 'out',
        tx_date: outDate,
        item_name: outItemName.trim(),
        category_unit: outUnit.trim(),
        quantity: qty,
        supplier_or_source: null,
        target_store_id: outBranchId,
        receiver_name: outReceiver.trim() || null,
        notes: outNotes.trim() || null,
        recorded_by_name: actorName,
      });
      if (error) throw error;

      toast.success(
        `Distribusi "${outItemName.trim()}" (${qty} ${outUnit.trim()}) ke Cabang ${getBranchShortNameById(outBranchId)} berhasil dicatat!`
      );
      setOutItemName('');
      setOutQty('');
      setOutReceiver('');
      setOutNotes('');
      queryClient.invalidateQueries({ queryKey: ['warehouse-transactions'] });
      void refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mencatat barang keluar');
    } finally {
      setSavingOut(false);
    }
  };

  const handleSendRecapWA = (txType: 'in' | 'out') => {
    if (!ownerWaNumber) {
      toast.error(
        'Nomor WA Owner belum diatur! Owner dapat mengisinya di menu Cabang → Pengaturan Toko.'
      );
      return;
    }
    const rows = txType === 'in' ? filteredIn : filteredOut;
    const msg = buildWarehouseRecapWAMessage({
      txType,
      periodLabel: filterLabel,
      rows,
      storeNameMap,
    });
    window.open(buildWhatsAppUrl(ownerWaNumber, msg), '_blank', 'noopener,noreferrer');
    toast.success(`Membuka WhatsApp Owner (${ownerWaNumber}) dengan rekap Gudang!`);
  };

  const handleExportExcel = async (txType: 'in' | 'out') => {
    setExporting(true);
    try {
      await exportWarehouseToExcel({
        txType,
        periodLabel: filterLabel,
        rows: txType === 'in' ? filteredIn : filteredOut,
        stockSummary,
        storeNameMap,
      });
      toast.success('File Excel rekap Gudang (.xlsx) berhasil diunduh!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal export Excel gudang');
    } finally {
      setExporting(false);
    }
  };

  const renderFilterAndActionsBar = (txType: 'in' | 'out') => (
    <div className="rounded-xl border bg-slate-50/80 p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-extrabold uppercase text-slate-500 flex items-center gap-1">
          <Calendar className="h-4 w-4 text-blue-600" />
          Filter:
        </span>
        {(
          [
            { id: 'daily', label: 'Harian' },
            { id: 'monthly', label: 'Bulanan' },
            { id: 'custom', label: 'Custom Tanggal' },
          ] as Array<{ id: FilterMode; label: string }>
        ).map((m) => (
          <Button
            key={m.id}
            type="button"
            size="sm"
            variant={filterMode === m.id ? 'default' : 'outline'}
            onClick={() => setFilterMode(m.id)}
            className="h-9 font-bold text-xs"
          >
            {m.label}
          </Button>
        ))}

        {filterMode === 'daily' && (
          <Input
            type="date"
            value={filterDay}
            onChange={(e) => setFilterDay(e.target.value)}
            className="h-9 w-40 bg-white text-xs"
          />
        )}
        {filterMode === 'monthly' && (
          <Input
            type="month"
            value={filterMonth}
            onChange={(e) => setFilterMonth(e.target.value)}
            className="h-9 w-40 bg-white text-xs"
          />
        )}
        {filterMode === 'custom' && (
          <div className="flex items-center gap-1.5">
            <Input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="h-9 w-36 bg-white text-xs"
            />
            <span className="text-xs font-bold text-slate-500">s/d</span>
            <Input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="h-9 w-36 bg-white text-xs"
            />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          onClick={() => handleSendRecapWA(txType)}
          className="h-10 px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl"
        >
          <MessageCircle className="h-4 w-4 mr-1.5" />
          Kirim Rekap ke WA
        </Button>
        {actionPermissions.can_export_excel && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={exporting}
            onClick={() => void handleExportExcel(txType)}
            className="h-10 px-3.5 border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50 font-bold text-xs rounded-xl"
          >
            <FileSpreadsheet className="h-4 w-4 mr-1.5" />
            Export Excel (.xlsx)
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-5 pb-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <Boxes className="h-6 w-6 text-blue-600" />
            Gudang & Distribusi Cabang
          </h1>
          <p className="text-sm text-slate-600">
            Kelola barang masuk dari supplier, distribusi ke 4 cabang, dan pantau sisa stok otomatis.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={isRefetching}
          onClick={() => void refetch()}
          className="h-11 px-4 font-bold rounded-xl"
        >
          <RefreshCw className={`h-4 w-4 mr-1.5 ${isRefetching ? 'animate-spin' : ''}`} />
          Segarkan
        </Button>
      </div>

      {/* Quick KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <Card className="border-slate-200 rounded-2xl">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase text-slate-500">Jenis Barang Aktif</p>
              <p className="text-2xl font-black text-slate-900 mt-0.5">{stockSummary.length}</p>
            </div>
            <div className="h-11 w-11 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <Package className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>
        <Card className="border-emerald-200 bg-emerald-50/40 rounded-2xl">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase text-emerald-700">Transaksi Periode Ini</p>
              <p className="text-2xl font-black text-emerald-900 mt-0.5">
                {filteredIn.length + filteredOut.length}
              </p>
              <p className="text-[11px] text-emerald-800">
                Masuk: {filteredIn.length} • Keluar: {filteredOut.length}
              </p>
            </div>
            <div className="h-11 w-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <Boxes className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>
        <Card
          className={`rounded-2xl ${
            lowStockCount > 0 ? 'border-red-300 bg-red-50/60' : 'border-slate-200'
          }`}
        >
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase text-red-700">Stok Menipis (&lt; 5 Unit)</p>
              <p className="text-2xl font-black text-red-700 mt-0.5">{lowStockCount}</p>
              <p className="text-[11px] text-red-800">
                {lowStockCount > 0 ? 'Segera lakukan pemesanan ulang' : 'Semua stok aman'}
              </p>
            </div>
            <div className="h-11 w-11 rounded-xl bg-red-100 text-red-600 flex items-center justify-center">
              <AlertTriangle className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 3 Main Tabs */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)} className="space-y-4">
        <TabsList className="h-12 p-1 bg-white border rounded-xl flex w-full sm:w-fit">
          <TabsTrigger value="in" className="h-10 px-4 font-bold rounded-lg gap-2">
            <ArrowDownToLine className="h-4 w-4 text-emerald-600" />
            Barang Masuk
          </TabsTrigger>
          <TabsTrigger value="out" className="h-10 px-4 font-bold rounded-lg gap-2">
            <ArrowUpFromLine className="h-4 w-4 text-blue-600" />
            Barang Keluar ke Cabang
          </TabsTrigger>
          <TabsTrigger value="stock" className="h-10 px-4 font-bold rounded-lg gap-2">
            <Boxes className="h-4 w-4 text-purple-600" />
            Sisa Stok Otomatis
            {lowStockCount > 0 && (
              <Badge variant="destructive" className="ml-1 text-[10px] px-1.5">
                {lowStockCount}
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>

        {/* ================= TAB 1: BARANG MASUK ================= */}
        <TabsContent value="in" className="space-y-4">
          <Card className="border-emerald-200 rounded-2xl bg-white">
            <CardHeader className="pb-3 border-b bg-emerald-50/40">
              <CardTitle className="text-base font-extrabold text-emerald-950 flex items-center gap-2">
                <Plus className="h-5 w-5 text-emerald-600" />
                Input Barang Masuk Gudang
              </CardTitle>
              <CardDescription>Catat penerimaan stok bahan laundry dari supplier.</CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              <form onSubmit={handleAddStockIn} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Tanggal *</Label>
                  <Input
                    type="date"
                    value={inDate}
                    onChange={(e) => setInDate(e.target.value)}
                    className="h-11"
                    required
                  />
                </div>
                <div className="sm:col-span-4 space-y-1">
                  <Label className="text-xs font-bold">Nama Barang *</Label>
                  <Input
                    value={inItemName}
                    onChange={(e) => setInItemName(e.target.value)}
                    placeholder="Contoh: Deterjen Cair Konsentrat"
                    list="warehouse-item-list"
                    className="h-11"
                    required
                  />
                </div>
                <div className="sm:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Kategori / Satuan *</Label>
                  <Input
                    value={inUnit}
                    onChange={(e) => setInUnit(e.target.value)}
                    placeholder="Jerigen 5L / Pack / Botol 1L"
                    className="h-11"
                    required
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <Label className="text-xs font-bold">Qty *</Label>
                  <Input
                    type="number"
                    min={1}
                    step="0.5"
                    value={inQty}
                    onChange={(e) => setInQty(e.target.value)}
                    placeholder="10"
                    className="h-11 font-bold"
                    required
                  />
                </div>
                <div className="sm:col-span-5 space-y-1">
                  <Label className="text-xs font-bold">Supplier / Sumber</Label>
                  <Input
                    value={inSupplier}
                    onChange={(e) => setInSupplier(e.target.value)}
                    placeholder="Contoh: CV Bersih Makmur Supplier"
                    className="h-11"
                  />
                </div>
                <div className="sm:col-span-5 space-y-1">
                  <Label className="text-xs font-bold">Catatan</Label>
                  <Input
                    value={inNotes}
                    onChange={(e) => setInNotes(e.target.value)}
                    placeholder="Catatan batch / kondisi barang (opsional)"
                    className="h-11"
                  />
                </div>
                <div className="sm:col-span-2 flex items-end">
                  <Button
                    type="submit"
                    disabled={savingIn}
                    className="w-full h-11 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-xl"
                  >
                    {savingIn ? 'Menyimpan...' : 'Simpan Masuk'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card className="border-slate-200 rounded-2xl bg-white">
            <CardHeader className="pb-3 space-y-3">
              <CardTitle className="text-base font-extrabold text-slate-900">
                Riwayat Barang Masuk ({filteredIn.length})
              </CardTitle>
              {renderFilterAndActionsBar('in')}
            </CardHeader>
            <CardContent className="p-0">
              {isLoading ? (
                <p className="py-8 text-center text-sm text-slate-500">Memuat data gudang...</p>
              ) : filteredIn.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  Belum ada catatan barang masuk pada periode {filterLabel}.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50">
                        <TableHead className="font-bold">Tanggal</TableHead>
                        <TableHead className="font-bold">Nama Barang</TableHead>
                        <TableHead className="font-bold">Satuan</TableHead>
                        <TableHead className="font-bold text-center">Qty</TableHead>
                        <TableHead className="font-bold">Supplier / Sumber</TableHead>
                        <TableHead className="font-bold">Petugas</TableHead>
                        <TableHead className="font-bold">Catatan</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredIn.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell className="font-mono text-xs whitespace-nowrap">
                            {row.tx_date}
                          </TableCell>
                          <TableCell className="font-bold text-slate-900">{row.item_name}</TableCell>
                          <TableCell className="text-xs">{row.category_unit}</TableCell>
                          <TableCell className="text-center">
                            <Badge className="bg-emerald-100 text-emerald-900 font-extrabold">
                              +{row.quantity}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs">{row.supplier_or_source || '-'}</TableCell>
                          <TableCell className="text-xs text-slate-600">{row.recorded_by_name}</TableCell>
                          <TableCell className="text-xs text-slate-600">{row.notes || '-'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ================= TAB 2: BARANG KELUAR KE CABANG ================= */}
        <TabsContent value="out" className="space-y-4">
          <Card className="border-blue-200 rounded-2xl bg-white">
            <CardHeader className="pb-3 border-b bg-blue-50/40">
              <CardTitle className="text-base font-extrabold text-blue-950 flex items-center gap-2">
                <ArrowUpFromLine className="h-5 w-5 text-blue-600" />
                Input Distribusi Barang Keluar ke Cabang
              </CardTitle>
              <CardDescription>
                Catat pengiriman stok dari Gudang ke cabang Pekayon, Caman, Patriot, atau Setia Mekar.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              <form onSubmit={handleAddStockOut} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Tanggal *</Label>
                  <Input
                    type="date"
                    value={outDate}
                    onChange={(e) => setOutDate(e.target.value)}
                    className="h-11"
                    required
                  />
                </div>
                <div className="sm:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Cabang Tujuan *</Label>
                  <Select value={outBranchId} onValueChange={setOutBranchId}>
                    <SelectTrigger className="h-11 font-bold">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {BRANCH_DEFINITIONS.map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.shortName} ({b.code})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="sm:col-span-4 space-y-1">
                  <Label className="text-xs font-bold">Nama Barang *</Label>
                  <Input
                    value={outItemName}
                    onChange={(e) => {
                      setOutItemName(e.target.value);
                      const matched = stockSummary.find(
                        (s) => s.item_name.toLowerCase() === e.target.value.trim().toLowerCase()
                      );
                      if (matched) setOutUnit(matched.category_unit);
                    }}
                    placeholder="Pilih atau ketik nama barang..."
                    list="warehouse-item-list"
                    className="h-11"
                    required
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <Label className="text-xs font-bold">Qty *</Label>
                  <Input
                    type="number"
                    min={1}
                    step="0.5"
                    value={outQty}
                    onChange={(e) => setOutQty(e.target.value)}
                    placeholder="2"
                    className="h-11 font-bold"
                    required
                  />
                </div>
                <div className="sm:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Satuan *</Label>
                  <Input
                    value={outUnit}
                    onChange={(e) => setOutUnit(e.target.value)}
                    placeholder="Jerigen 5L / Pack"
                    className="h-11"
                    required
                  />
                </div>
                <div className="sm:col-span-3 space-y-1">
                  <Label className="text-xs font-bold">Penerima / Petugas Cabang</Label>
                  <Input
                    value={outReceiver}
                    onChange={(e) => setOutReceiver(e.target.value)}
                    placeholder="Contoh: Siti Rahma"
                    className="h-11"
                  />
                </div>
                <div className="sm:col-span-4 space-y-1">
                  <Label className="text-xs font-bold">Catatan</Label>
                  <Textarea
                    rows={1}
                    value={outNotes}
                    onChange={(e) => setOutNotes(e.target.value)}
                    placeholder="Catatan pengiriman (opsional)"
                    className="min-h-[44px]"
                  />
                </div>
                <div className="sm:col-span-2 flex items-end">
                  <Button
                    type="submit"
                    disabled={savingOut}
                    className="w-full h-11 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl"
                  >
                    {savingOut ? 'Menyimpan...' : 'Kirim ke Cabang'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card className="border-slate-200 rounded-2xl bg-white">
            <CardHeader className="pb-3 space-y-3">
              <CardTitle className="text-base font-extrabold text-slate-900">
                Riwayat Barang Keluar ke Cabang ({filteredOut.length})
              </CardTitle>
              {renderFilterAndActionsBar('out')}
            </CardHeader>
            <CardContent className="p-0">
              {isLoading ? (
                <p className="py-8 text-center text-sm text-slate-500">Memuat data distribusi...</p>
              ) : filteredOut.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  Belum ada catatan distribusi cabang pada periode {filterLabel}.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50">
                        <TableHead className="font-bold">Tanggal</TableHead>
                        <TableHead className="font-bold">Cabang Tujuan</TableHead>
                        <TableHead className="font-bold">Nama Barang</TableHead>
                        <TableHead className="font-bold">Satuan</TableHead>
                        <TableHead className="font-bold text-center">Qty</TableHead>
                        <TableHead className="font-bold">Penerima</TableHead>
                        <TableHead className="font-bold">Catatan</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredOut.map((row) => {
                        const code = getBranchCodeByStore(row.target_store_id);
                        return (
                          <TableRow key={row.id}>
                            <TableCell className="font-mono text-xs whitespace-nowrap">
                              {row.tx_date}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              <Badge className="bg-blue-100 text-blue-900 font-bold text-xs">
                                {getBranchShortNameById(row.target_store_id)} ({code})
                              </Badge>
                            </TableCell>
                            <TableCell className="font-bold text-slate-900">
                              {row.item_name}
                            </TableCell>
                            <TableCell className="text-xs">{row.category_unit}</TableCell>
                            <TableCell className="text-center">
                              <Badge className="bg-blue-600 text-white font-extrabold">
                                -{row.quantity}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs font-semibold">
                              {row.receiver_name || '-'}
                            </TableCell>
                            <TableCell className="text-xs text-slate-600">
                              {row.notes || '-'}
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
        </TabsContent>

        {/* ================= TAB 3: SISA STOK OTOMATIS ================= */}
        <TabsContent value="stock">
          <Card className="border-slate-200 rounded-2xl bg-white">
            <CardHeader className="pb-3 border-b bg-slate-50/70">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base font-extrabold text-slate-900">
                    Sisa Stok Gudang Otomatis (Total Masuk − Total Keluar)
                  </CardTitle>
                  <CardDescription>
                    Barang dengan sisa stok di bawah {LOW_STOCK_THRESHOLD} unit otomatis ditandai
                    merah agar segera di-restok.
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={exporting}
                  onClick={() => void handleExportExcel('out')}
                  className="h-10 border-emerald-300 text-emerald-800 font-bold"
                >
                  <FileSpreadsheet className="h-4 w-4 mr-1.5" />
                  Export Stok + Distribusi (.xlsx)
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {stockSummary.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  Belum ada data stok barang. Mulai dari tab Barang Masuk.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50">
                        <TableHead className="font-bold">Nama Barang</TableHead>
                        <TableHead className="font-bold">Satuan</TableHead>
                        <TableHead className="font-bold text-center">Total Masuk</TableHead>
                        <TableHead className="font-bold text-center">Total Keluar</TableHead>
                        <TableHead className="font-bold text-center">Sisa Stok</TableHead>
                        <TableHead className="font-bold text-center">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {stockSummary.map((st) => (
                        <TableRow
                          key={`${st.item_name}-${st.category_unit}`}
                          className={st.is_low_stock ? 'bg-red-50/70' : ''}
                        >
                          <TableCell className="font-extrabold text-slate-900">
                            {st.item_name}
                          </TableCell>
                          <TableCell className="text-xs text-slate-600">{st.category_unit}</TableCell>
                          <TableCell className="text-center font-bold text-emerald-700">
                            +{st.total_in}
                          </TableCell>
                          <TableCell className="text-center font-bold text-blue-700">
                            -{st.total_out}
                          </TableCell>
                          <TableCell className="text-center">
                            <span
                              className={`text-lg font-black ${
                                st.is_low_stock ? 'text-red-700' : 'text-slate-900'
                              }`}
                            >
                              {st.remaining_stock}
                            </span>
                          </TableCell>
                          <TableCell className="text-center">
                            {st.is_low_stock ? (
                              <Badge variant="destructive" className="font-bold text-xs">
                                <AlertTriangle className="h-3.5 w-3.5 mr-1" />
                                Stok Menipis (&lt; {LOW_STOCK_THRESHOLD})
                              </Badge>
                            ) : (
                              <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-xs">
                                Stok Aman
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Autocomplete list of known warehouse items */}
      <datalist id="warehouse-item-list">
        {stockSummary.map((s) => (
          <option key={s.item_name} value={s.item_name} />
        ))}
      </datalist>
    </div>
  );
};

export default WarehousePage;
