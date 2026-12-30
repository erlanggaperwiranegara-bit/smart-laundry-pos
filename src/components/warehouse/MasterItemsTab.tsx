import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  Edit2,
  FileSpreadsheet,
  Package,
  Plus,
  Search,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  WAREHOUSE_ITEM_CATEGORIES,
  type WarehouseImportPreviewRow,
  type WarehouseMasterItem,
} from '@/types/warehouse';
import { formatRp } from '@/types/laundryPro88';
import {
  downloadMasterItemsTemplate,
  extractWarehouseErrorMessage,
  formatQtyNumber,
  isMasterItemLowStock,
  parseMasterItemsFile,
  parsePastedMasterItemsText,
} from '@/utils/warehouseHelpers';

interface MasterItemsTabProps {
  items: WarehouseMasterItem[];
  isLoading: boolean;
  isOwner: boolean;
  onChanged: () => void;
  externalAddOpen?: boolean;
  onExternalAddOpenChange?: (open: boolean) => void;
}

const UNIT_SUGGESTIONS = ['pcs', 'kg', 'liter', 'jerigen 5L', 'pack', 'roll', 'botol 1L', 'dus'];

export const MasterItemsTab: React.FC<MasterItemsTabProps> = ({
  items,
  isLoading,
  isOwner,
  onChanged,
  externalAddOpen,
  onExternalAddOpenChange,
}) => {
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(true);

  // Add item modal state
  const [internalAddOpen, setInternalAddOpen] = useState(false);
  const addOpen = externalAddOpen !== undefined ? externalAddOpen : internalAddOpen;
  const setAddOpen = (open: boolean) => {
    setInternalAddOpen(open);
    onExternalAddOpenChange?.(open);
  };

  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<string>('Bahan Kimia');
  const [newUnit, setNewUnit] = useState('');
  const [newUnitPrice, setNewUnitPrice] = useState('0');
  const [newMinStock, setNewMinStock] = useState('0');
  const [newInitialStock, setNewInitialStock] = useState('0');
  const [savingAdd, setSavingAdd] = useState(false);

  // Edit item modal state
  const [editTarget, setEditTarget] = useState<WarehouseMasterItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState<string>('Bahan Kimia');
  const [editUnit, setEditUnit] = useState('');
  const [editUnitPrice, setEditUnitPrice] = useState('0');
  const [editMinStock, setEditMinStock] = useState('0');
  const [editIsActive, setEditIsActive] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  // Bulk import modal state
  const [importOpen, setImportOpen] = useState(false);
  const [importMode, setImportMode] = useState<'file' | 'paste'>('file');
  const [pasteText, setPasteText] = useState('');
  const [previewRows, setPreviewRows] = useState<WarehouseImportPreviewRow[]>([]);
  const [updateExistingMeta, setUpdateExistingMeta] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (!showInactive && !item.is_active) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.unit.toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q)
      );
    });
  }, [items, search, showInactive]);

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const unitPrice = Number(newUnitPrice === '' ? 0 : newUnitPrice);
    const minStock = Number(newMinStock === '' ? 0 : newMinStock);
    const initialStock = Number(newInitialStock === '' ? 0 : newInitialStock);

    if (!newName.trim() || !newUnit.trim()) {
      toast.error('Nama barang dan satuan wajib diisi.');
      return;
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      toast.error('Harga acuan harus angka >= 0.');
      return;
    }
    if (!Number.isFinite(minStock) || minStock < 0) {
      toast.error('Stok minimal harus angka >= 0.');
      return;
    }
    if (!Number.isFinite(initialStock) || initialStock < 0) {
      toast.error('Stok awal gudang harus angka >= 0.');
      return;
    }

    setSavingAdd(true);
    try {
      const { error } = await (supabase as any).rpc('warehouse_create_master_item_v2', {
        p_name: newName.trim(),
        p_unit: newUnit.trim(),
        p_category: newCategory,
        p_unit_price: unitPrice,
        p_min_stock: minStock,
        p_initial_stock: initialStock,
      });
      if (error) throw error;

      toast.success(
        initialStock > 0
          ? `Barang "${newName.trim()}" ditambahkan dengan stok awal ${formatQtyNumber(initialStock)} ${newUnit.trim()} (otomatis tercatat di jurnal ADJUST).`
          : `Barang "${newName.trim()}" berhasil ditambahkan ke Master Barang.`
      );
      setNewName('');
      setNewCategory('Bahan Kimia');
      setNewUnit('');
      setNewUnitPrice('0');
      setNewMinStock('0');
      setNewInitialStock('0');
      setAddOpen(false);
      onChanged();
    } catch (err) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal menambah master barang'));
    } finally {
      setSavingAdd(false);
    }
  };

  const openEditModal = (item: WarehouseMasterItem) => {
    setEditTarget(item);
    setEditName(item.name);
    setEditCategory(item.category || 'Bahan Kimia');
    setEditUnit(item.unit === '-' ? '' : item.unit);
    setEditUnitPrice(String(item.unit_price ?? 0));
    setEditMinStock(String(item.min_stock ?? 0));
    setEditIsActive(item.is_active);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    const unitPrice = Number(editUnitPrice === '' ? 0 : editUnitPrice);
    const minStock = Number(editMinStock === '' ? 0 : editMinStock);
    if (!editName.trim() || !editUnit.trim()) {
      toast.error('Nama barang dan satuan wajib diisi.');
      return;
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      toast.error('Harga acuan harus angka >= 0.');
      return;
    }
    if (!Number.isFinite(minStock) || minStock < 0) {
      toast.error('Stok minimal harus angka >= 0.');
      return;
    }

    setSavingEdit(true);
    try {
      const { error } = await (supabase as any).rpc('warehouse_update_master_item_v2', {
        p_item_id: editTarget.id,
        p_name: editName.trim(),
        p_unit: editUnit.trim(),
        p_category: editCategory,
        p_unit_price: unitPrice,
        p_min_stock: minStock,
        p_is_active: editIsActive,
      });
      if (error) throw error;

      toast.success(`Master barang "${editName.trim()}" berhasil diperbarui (histori lama tetap aman).`);
      setEditTarget(null);
      onChanged();
    } catch (err) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal memperbarui master barang'));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseMasterItemsFile(file, items);
      setPreviewRows(parsed);
      if (parsed.length === 0) {
        toast.error('File kosong atau tidak ada baris data yang terbaca.');
      }
    } catch (err) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal membaca file Excel/CSV'));
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleParsePaste = (text: string) => {
    setPasteText(text);
    setPreviewRows(parsePastedMasterItemsText(text, items));
  };

  const previewStats = useMemo(() => {
    let validNew = 0;
    let duplicateDb = 0;
    let duplicateFile = 0;
    let invalid = 0;
    for (const r of previewRows) {
      if (r.status === 'valid_new') validNew += 1;
      else if (r.status === 'duplicate_db') duplicateDb += 1;
      else if (r.status === 'duplicate_file') duplicateFile += 1;
      else invalid += 1;
    }
    return { validNew, duplicateDb, duplicateFile, invalid };
  }, [previewRows]);

  const rowsReadyToSubmit = useMemo(
    () =>
      previewRows.filter(
        (r) => r.status === 'valid_new' || (updateExistingMeta && r.status === 'duplicate_db')
      ),
    [previewRows, updateExistingMeta]
  );

  const handleConfirmImport = async () => {
    if (rowsReadyToSubmit.length === 0) {
      toast.error('Tidak ada baris valid untuk diimpor.');
      return;
    }
    setImporting(true);
    try {
      const payload = rowsReadyToSubmit.map((r) => ({
        name: r.name,
        category: r.category,
        unit: r.unit,
        unit_price: r.unitPrice,
        min_stock: r.minStock,
        initial_stock: r.initialStock,
      }));
      const { data, error } = await (supabase as any).rpc('warehouse_import_master_items', {
        p_items: payload,
        p_update_existing_meta: updateExistingMeta,
      });
      if (error) throw error;

      const summary = (data || {}) as {
        inserted?: number;
        updated?: number;
        skipped?: number;
        adjusted?: number;
      };
      toast.success(
        `Import selesai: ${summary.inserted || 0} barang baru (${summary.adjusted || 0} stok awal ADJUST), ${summary.updated || 0} metadata diperbarui, ${summary.skipped || 0} dilewati.`
      );
      setImportOpen(false);
      setPasteText('');
      setPreviewRows([]);
      setUpdateExistingMeta(false);
      onChanged();
    } catch (err) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal mengimpor Master Barang'));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="border-slate-200 rounded-2xl bg-white">
        <CardHeader className="pb-3 border-b bg-slate-50/70">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Package className="h-5 w-5 text-blue-600" />
                Master Barang Gudang ({items.length})
              </CardTitle>
              <CardDescription>
                Daftar standar barang gudang pusat (nama unik, satuan baku, batas stok minimal, &amp; stok berjalan).
              </CardDescription>
            </div>

            {isOwner && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void downloadMasterItemsTemplate('xlsx')}
                  className="h-10 font-bold text-xs border-slate-300 bg-white"
                >
                  <Download className="h-4 w-4 mr-1.5 text-emerald-600" />
                  Template (.xlsx)
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setPreviewRows([]);
                    setPasteText('');
                    setUpdateExistingMeta(false);
                    setImportOpen(true);
                  }}
                  className="h-10 font-bold text-xs border-blue-300 text-blue-800 bg-blue-50/70 hover:bg-blue-100"
                >
                  <Upload className="h-4 w-4 mr-1.5" />
                  Import Barang
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setAddOpen(true)}
                  className="h-10 px-4 font-extrabold text-xs bg-blue-600 hover:bg-blue-700 text-white rounded-xl"
                >
                  <Plus className="h-4 w-4 mr-1.5" />
                  + Tambah Barang Baru
                </Button>
              </div>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama barang atau satuan..."
                className="pl-9 h-10 bg-white"
              />
            </div>
            <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
              <Switch checked={showInactive} onCheckedChange={setShowInactive} />
              Tampilkan barang nonaktif
            </label>
          </div>

          {isLoading ? (
            <p className="py-8 text-center text-sm text-slate-500">Memuat Master Barang...</p>
          ) : filteredItems.length === 0 ? (
            <div className="rounded-xl border border-dashed py-10 text-center text-sm text-slate-500">
              Belum ada data Master Barang yang cocok.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50">
                    <TableHead className="font-bold">Nama Barang</TableHead>
                    <TableHead className="font-bold">Kategori</TableHead>
                    <TableHead className="font-bold">Satuan</TableHead>
                    <TableHead className="font-bold text-right">Harga Acuan</TableHead>
                    <TableHead className="font-bold text-center">Stok Minimal</TableHead>
                    <TableHead className="font-bold text-center">Stok Berjalan</TableHead>
                    <TableHead className="font-bold text-center">Status</TableHead>
                    {isOwner && <TableHead className="font-bold text-right">Aksi</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredItems.map((item) => {
                    const low = isMasterItemLowStock(item);
                    const needsUnit = !item.unit || item.unit === '-';
                    return (
                      <TableRow
                        key={item.id}
                        className={!item.is_active ? 'opacity-60 bg-slate-50' : low ? 'bg-red-50/40' : ''}
                      >
                        <TableCell className="font-bold text-slate-900">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{item.name}</span>
                            {needsUnit && (
                              <Badge className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px]">
                                Lengkapi Satuan
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <Badge variant="outline" className="bg-slate-50 text-slate-700 font-semibold text-[11px]">
                            {item.category || 'Bahan Kimia'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs font-semibold text-slate-700">
                          {item.unit}
                        </TableCell>
                        <TableCell className="text-right text-xs font-extrabold text-slate-900 whitespace-nowrap">
                          {formatRp(item.unit_price ?? 0)}
                        </TableCell>
                        <TableCell className="text-center text-xs font-bold text-slate-700">
                          {formatQtyNumber(item.min_stock)}
                        </TableCell>
                        <TableCell className="text-center">
                          <span
                            className={`text-base font-black ${
                              item.current_stock < 0
                                ? 'text-rose-700'
                                : low
                                  ? 'text-red-700'
                                  : 'text-slate-900'
                            }`}
                          >
                            {formatQtyNumber(item.current_stock)}
                          </span>
                        </TableCell>
                        <TableCell className="text-center">
                          {!item.is_active ? (
                            <Badge variant="outline" className="text-xs font-bold text-slate-500">
                              Nonaktif
                            </Badge>
                          ) : low ? (
                            <Badge variant="destructive" className="text-xs font-bold gap-1">
                              <AlertTriangle className="h-3 w-3" />
                              Menipis (&le; {formatQtyNumber(item.min_stock)})
                            </Badge>
                          ) : (
                            <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold">
                              Aktif • Aman
                            </Badge>
                          )}
                        </TableCell>
                        {isOwner && (
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openEditModal(item)}
                              className="h-8 text-xs font-bold"
                            >
                              <Edit2 className="h-3.5 w-3.5 mr-1" />
                              Edit
                            </Button>
                          </TableCell>
                        )}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Modal: + Tambah Barang Baru (+ optional Stok Awal -> ADJUST) */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Plus className="h-5 w-5 text-blue-600" />
              Tambah Barang Baru (Master Barang)
            </DialogTitle>
            <DialogDescription>
              Barang baru akan langsung tersedia di dropdown Barang Masuk &amp; Barang Keluar.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateItem} className="space-y-3.5 py-1">
            <div className="space-y-1">
              <Label className="text-xs font-bold">Nama Barang *</Label>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Contoh: Deterjen Cair Konsentrat"
                className="h-11 font-semibold"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Kategori *</Label>
                <Select value={newCategory} onValueChange={setNewCategory}>
                  <SelectTrigger className="h-11 bg-white">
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
              <div className="space-y-1">
                <Label className="text-xs font-bold">Harga Acuan (Rp)</Label>
                <Input
                  type="number"
                  min={0}
                  step="500"
                  value={newUnitPrice}
                  onChange={(e) => setNewUnitPrice(e.target.value)}
                  placeholder="0"
                  className="h-11 font-bold"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Satuan Baku *</Label>
              <Input
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value)}
                placeholder="Contoh: Jerigen 5L / Pack / Roll / Kg"
                className="h-11"
                required
              />
              <div className="flex flex-wrap gap-1">
                {UNIT_SUGGESTIONS.map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setNewUnit(u)}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-blue-50 hover:border-blue-300"
                  >
                    {u}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Stok Minimal (&ge; 0)</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.5"
                  value={newMinStock}
                  onChange={(e) => setNewMinStock(e.target.value)}
                  className="h-11 font-bold"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Stok Awal Gudang (Opsional)</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.5"
                  value={newInitialStock}
                  onChange={(e) => setNewInitialStock(e.target.value)}
                  placeholder="0"
                  className="h-11 font-bold"
                />
              </div>
            </div>

            {Number(newInitialStock) > 0 && (
              <div className="rounded-xl border border-purple-200 bg-purple-50/70 p-2.5 text-xs text-purple-900">
                Stok awal <b>{newInitialStock}</b> otomatis dicatat sebagai 1 jurnal{' '}
                <b>ADJUST (&ldquo;Saldo awal barang baru&rdquo;)</b> agar histori stok tetap terlacak.
              </div>
            )}

            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Batal
              </Button>
              <Button
                type="submit"
                disabled={savingAdd}
                className="bg-blue-600 hover:bg-blue-700 text-white font-bold"
              >
                {savingAdd ? 'Menyimpan...' : 'Simpan Barang'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal: Edit Master Barang Metadata (NEVER alters current_stock) */}
      <Dialog open={!!editTarget} onOpenChange={(o) => !o && setEditTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Master Barang</DialogTitle>
            <DialogDescription>
              Perubahan <b>Harga Acuan</b> hanya berlaku untuk transaksi baru (histori nilai keluar bulan sebelumnya tetap memakai snapshot lama). Stok berjalan tidak berubah di sini.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="space-y-3.5 py-1">
            <div className="space-y-1">
              <Label className="text-xs font-bold">Nama Barang *</Label>
              <Input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="h-11 font-semibold"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Kategori *</Label>
                <Select value={editCategory} onValueChange={setEditCategory}>
                  <SelectTrigger className="h-11 bg-white">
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
              <div className="space-y-1">
                <Label className="text-xs font-bold">Harga Acuan (Rp)</Label>
                <Input
                  type="number"
                  min={0}
                  step="500"
                  value={editUnitPrice}
                  onChange={(e) => setEditUnitPrice(e.target.value)}
                  className="h-11 font-bold"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Satuan Baku *</Label>
                <Input
                  value={editUnit}
                  onChange={(e) => setEditUnit(e.target.value)}
                  placeholder="Pack / Pcs / Kg..."
                  className="h-11"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Stok Minimal (&ge; 0)</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.5"
                  value={editMinStock}
                  onChange={(e) => setEditMinStock(e.target.value)}
                  className="h-11 font-bold"
                />
              </div>
            </div>
            <div className="rounded-xl border bg-slate-50 px-3 py-2.5 flex items-center justify-between">
              <div className="text-xs">
                <p className="font-bold text-slate-900">Barang Aktif di Form Transaksi</p>
                <p className="text-[11px] text-slate-500">
                  Jika nonaktif, tidak muncul di dropdown Barang Masuk/Keluar.
                </p>
              </div>
              <Switch checked={editIsActive} onCheckedChange={setEditIsActive} />
            </div>
            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setEditTarget(null)}>
                Batal
              </Button>
              <Button
                type="submit"
                disabled={savingEdit}
                className="bg-blue-600 hover:bg-blue-700 text-white font-bold"
              >
                {savingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal: Import Massal (.xlsx / .csv & Copy-Paste) with Preview */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <FileSpreadsheet className="h-5 w-5 text-blue-600" />
              Import Massal Master Barang &amp; Stok Awal
            </DialogTitle>
            <DialogDescription>
              Unggah file Excel/CSV atau tempel daftar langsung per baris. Barang yang sudah ada <b>tidak akan ditimpa stok berjalannya</b>.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-1">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void downloadMasterItemsTemplate('xlsx')}
                className="h-9 text-xs font-bold"
              >
                <Download className="h-3.5 w-3.5 mr-1.5 text-emerald-600" />
                Download Template (.xlsx)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void downloadMasterItemsTemplate('csv')}
                className="h-9 text-xs font-bold"
              >
                <Download className="h-3.5 w-3.5 mr-1.5 text-blue-600" />
                Download Template (.csv)
              </Button>
            </div>

            <Tabs value={importMode} onValueChange={(v) => setImportMode(v as 'file' | 'paste')}>
              <TabsList className="grid grid-cols-2 w-full">
                <TabsTrigger value="file" className="font-bold text-xs gap-1.5">
                  <Upload className="h-4 w-4" />
                  Upload File (.xlsx / .csv)
                </TabsTrigger>
                <TabsTrigger value="paste" className="font-bold text-xs gap-1.5">
                  <ClipboardPaste className="h-4 w-4" />
                  Tempel Daftar Barang (Copy-Paste)
                </TabsTrigger>
              </TabsList>

              <TabsContent value="file" className="pt-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.csv,.txt"
                  className="hidden"
                  onChange={handleFileUpload}
                />
                <div className="rounded-xl border-2 border-dashed border-blue-300 bg-blue-50/40 p-6 text-center space-y-2">
                  <p className="text-xs font-semibold text-slate-700">
                    Kolom: <b>Nama Barang</b> (wajib), <b>Kategori</b> (opsional), <b>Satuan</b> (wajib), <b>Harga Acuan</b> (opsional), <b>Stok Minimal</b> (opsional), <b>Stok Awal</b> (opsional)
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-10 font-bold bg-white border-blue-400 text-blue-800"
                  >
                    <Upload className="h-4 w-4 mr-2" />
                    Pilih File Excel / CSV
                  </Button>
                </div>
              </TabsContent>

              <TabsContent value="paste" className="pt-3 space-y-2">
                <Label className="text-xs font-bold text-slate-700">
                  Tempel daftar dari Excel atau WA (1 baris = 1 barang, pisahkan dengan Tab atau koma)
                </Label>
                <Textarea
                  rows={6}
                  value={pasteText}
                  onChange={(e) => handleParsePaste(e.target.value)}
                  placeholder={
                    'Contoh:\nDeterjen Cair, Jerigen 5L, 5, 20\nParfum Sakura, Botol 1L, 4, 10\nPlastik Laundry 40, Pack, 10'
                  }
                  className="font-mono text-xs bg-white"
                />
              </TabsContent>
            </Tabs>

            {/* Preview Table */}
            {previewRows.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-slate-50 p-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                    <Badge className="bg-emerald-600 text-white">
                      {previewStats.validNew} Baru Siap Masuk
                    </Badge>
                    {previewStats.duplicateDb > 0 && (
                      <Badge className="bg-amber-100 text-amber-950 border border-amber-300">
                        {previewStats.duplicateDb} Sudah Ada di DB
                      </Badge>
                    )}
                    {previewStats.duplicateFile > 0 && (
                      <Badge className="bg-orange-100 text-orange-950 border border-orange-300">
                        {previewStats.duplicateFile} Duplikat File
                      </Badge>
                    )}
                    {previewStats.invalid > 0 && (
                      <Badge variant="destructive">
                        {previewStats.invalid} Tidak Lengkap / Error
                      </Badge>
                    )}
                  </div>

                  {previewStats.duplicateDb > 0 && (
                    <label className="flex items-center gap-2 text-xs font-bold text-amber-950 cursor-pointer">
                      <Switch
                        checked={updateExistingMeta}
                        onCheckedChange={setUpdateExistingMeta}
                      />
                      Perbarui satuan &amp; stok min barang lama (stok berjalan tetap aman)
                    </label>
                  )}
                </div>

                <div className="max-h-64 overflow-y-auto rounded-xl border">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50">
                        <TableHead className="text-xs font-bold w-12">#</TableHead>
                        <TableHead className="text-xs font-bold">Nama Barang</TableHead>
                        <TableHead className="text-xs font-bold">Kategori</TableHead>
                        <TableHead className="text-xs font-bold">Satuan</TableHead>
                        <TableHead className="text-xs font-bold text-right">Harga Acuan</TableHead>
                        <TableHead className="text-xs font-bold text-center">Stok Min</TableHead>
                        <TableHead className="text-xs font-bold text-center">Stok Awal</TableHead>
                        <TableHead className="text-xs font-bold">Status Validasi</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {previewRows.map((row) => (
                        <TableRow
                          key={`${row.rowNumber}-${row.nameNormalized}`}
                          className={
                            row.status === 'invalid'
                              ? 'bg-red-50'
                              : row.status === 'duplicate_db' || row.status === 'duplicate_file'
                                ? 'bg-amber-50/70'
                                : ''
                          }
                        >
                          <TableCell className="text-xs font-mono">{row.rowNumber}</TableCell>
                          <TableCell className="text-xs font-bold">{row.name || '-'}</TableCell>
                          <TableCell className="text-xs">{row.category}</TableCell>
                          <TableCell className="text-xs">{row.unit || '-'}</TableCell>
                          <TableCell className="text-xs text-right font-semibold">{formatRp(row.unitPrice)}</TableCell>
                          <TableCell className="text-xs text-center">{row.minStock}</TableCell>
                          <TableCell className="text-xs text-center font-bold">
                            {row.initialStock > 0 ? `+${row.initialStock} (ADJUST)` : '0'}
                          </TableCell>
                          <TableCell className="text-xs">
                            {row.status === 'valid_new' ? (
                              <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                                <CheckCircle2 className="h-3.5 w-3.5" /> Siap masuk
                              </span>
                            ) : row.status === 'duplicate_db' ? (
                              <span className="font-semibold text-amber-900">
                                {updateExistingMeta
                                  ? 'Update satuan/min (stok berjalan tetap)'
                                  : `Lewati — ${row.errorReason}`}
                              </span>
                            ) : (
                              <span className="font-bold text-rose-700">{row.errorReason}</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setImportOpen(false)}>
              Batal
            </Button>
            <Button
              type="button"
              disabled={importing || rowsReadyToSubmit.length === 0}
              onClick={() => void handleConfirmImport()}
              className="bg-blue-600 hover:bg-blue-700 text-white font-extrabold"
            >
              {importing
                ? 'Mengimpor...'
                : `Konfirmasi Import (${rowsReadyToSubmit.length} Baris)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
