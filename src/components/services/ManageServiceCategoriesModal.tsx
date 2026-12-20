import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Edit2,
  FolderCog,
  Plus,
  ShoppingBag,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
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
import { Switch } from '@/components/ui/switch';
import { supabase } from '@/integrations/supabase/client';
import {
  useCreateServiceCategory,
  useDeleteServiceCategory,
  useReorderServiceCategories,
  useServiceCategories,
  useUpdateServiceCategory,
} from '@/hooks/useServiceCategories';
import {
  isDuplicateCategoryName,
  normalizeCategoryKey,
  resolveDynamicServiceCategoryName,
} from '@/utils/serviceCategories';
import type { ServiceCategory88 } from '@/types/laundryPro88';

interface ManageServiceCategoriesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const ManageServiceCategoriesModal: React.FC<ManageServiceCategoriesModalProps> = ({
  open,
  onOpenChange,
}) => {
  const { categories } = useServiceCategories();
  const createMutation = useCreateServiceCategory();
  const updateMutation = useUpdateServiceCategory();
  const reorderMutation = useReorderServiceCategories();
  const deleteMutation = useDeleteServiceCategory();

  const [newName, setNewName] = useState('');
  const [newIsProduct, setNewIsProduct] = useState(false);
  const [newSkipProduction, setNewSkipProduction] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editIsProduct, setEditIsProduct] = useState(false);
  const [editSkipProduction, setEditSkipProduction] = useState(false);
  const [deleteWarning, setDeleteWarning] = useState<string | null>(null);

  // Fetch all active services across branches to compute live usage counts per category
  const { data: allServices = [], refetch: refetchUsage } = useQuery({
    queryKey: ['services', 'all-category-usage', open],
    enabled: open,
    queryFn: async () => {
      const { data } = await supabase
        .from('services')
        .select(
          'id, store_id, name, category, category_name, service_category_group, item_type, supports_kilo, is_active'
        );
      return (data || []).filter((s: any) => s.is_active !== false);
    },
  });

  const usageCountMap = useMemo(() => {
    const map: Record<string, number> = {};
    allServices.forEach((svc: any) => {
      const resolved = resolveDynamicServiceCategoryName(svc, categories);
      const key = normalizeCategoryKey(resolved);
      map[key] = (map[key] || 0) + 1;
    });
    return map;
  }, [allServices, categories]);

  const sortedCategories = useMemo(
    () =>
      [...categories].sort(
        (a, b) => Number(a.sort_order ?? 999) - Number(b.sort_order ?? 999)
      ),
    [categories]
  );

  const isDuplicateNew =
    newName.trim().length > 0 && isDuplicateCategoryName(categories, newName);

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteWarning(null);
    if (!newName.trim()) {
      toast.error('Nama kategori wajib diisi.');
      return;
    }
    try {
      const created = await createMutation.mutateAsync({
        name: newName,
        is_product: newIsProduct,
        skip_production: newSkipProduction,
        existingCategories: categories,
      });
      toast.success(`Kategori "${created.name}" berhasil ditambahkan dan aktif di 4 cabang!`);
      setNewName('');
      setNewIsProduct(false);
      setNewSkipProduction(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menambah kategori');
    }
  };

  const startEdit = (cat: ServiceCategory88) => {
    setDeleteWarning(null);
    setEditingId(cat.id);
    setEditName(cat.name);
    setEditIsProduct(Boolean(cat.is_product));
    setEditSkipProduction(Boolean(cat.skip_production));
  };

  const handleSaveEdit = async (cat: ServiceCategory88) => {
    try {
      const updated = await updateMutation.mutateAsync({
        category: cat,
        nextName: editName,
        is_product: editIsProduct,
        skip_production: editSkipProduction,
        existingCategories: categories,
      });
      toast.success(`Kategori diperbarui menjadi "${updated.name}".`);
      setEditingId(null);
      void refetchUsage();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengubah kategori');
    }
  };

  const handleToggleActive = async (cat: ServiceCategory88, nextActive: boolean) => {
    setDeleteWarning(null);
    try {
      await updateMutation.mutateAsync({
        category: cat,
        is_active: nextActive,
        existingCategories: categories,
      });
      toast.success(
        nextActive
          ? `Kategori "${cat.name}" diaktifkan kembali.`
          : `Kategori "${cat.name}" dinonaktifkan (disembunyikan dari tab baru).`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengubah status kategori');
    }
  };

  const handleMove = async (index: number, direction: 'up' | 'down') => {
    const swapIdx = direction === 'up' ? index - 1 : index + 1;
    if (swapIdx < 0 || swapIdx >= sortedCategories.length) return;
    try {
      await reorderMutation.mutateAsync({
        first: sortedCategories[index],
        second: sortedCategories[swapIdx],
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengubah urutan kategori');
    }
  };

  const handleDelete = async (cat: ServiceCategory88) => {
    setDeleteWarning(null);
    const count = usageCountMap[normalizeCategoryKey(cat.name)] || 0;
    if (count > 0) {
      const msg = `Kategori "${cat.name}" masih dipakai oleh ${count} layanan di cabang. Pindahkan layanan tersebut ke kategori lain terlebih dahulu, atau cukup nonaktifkan kategorinya.`;
      setDeleteWarning(msg);
      toast.error(msg);
      return;
    }

    try {
      await deleteMutation.mutateAsync({
        category: cat,
        existingCategories: categories,
      });
      toast.success(`Kategori "${cat.name}" berhasil dihapus.`);
      void refetchUsage();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghapus kategori';
      setDeleteWarning(msg);
      toast.error(msg);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setEditingId(null);
          setDeleteWarning(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <FolderCog className="h-6 w-6 text-blue-600" />
            Kelola Kategori Layanan (Dinamis — 4 Cabang)
          </DialogTitle>
          <DialogDescription>
            Tambah, ubah nama, atur urutan, nonaktifkan, atau hapus kategori. Perubahan otomatis
            sinkron ke form Layanan dan tab filter di halaman <b>Layanan</b> & <b>Kasir</b> di
            seluruh 4 cabang.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* Add New Category Form */}
          <form
            onSubmit={handleAddCategory}
            className="rounded-xl border-2 border-blue-200 bg-blue-50/50 p-3.5 space-y-3"
          >
            <p className="text-xs font-extrabold uppercase tracking-wide text-blue-950">
              + Tambah Kategori Baru
            </p>
            <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-end">
              <div className="flex-1 space-y-1">
                <Label htmlFor="new-cat-name" className="text-xs font-bold text-slate-700">
                  Nama Kategori *
                </Label>
                <Input
                  id="new-cat-name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Contoh: Karpet, Boneka, Stroller, Delivery..."
                  className="h-10 bg-white"
                />
              </div>

              <label
                htmlFor="new-cat-is-product"
                className="flex items-center gap-2 h-10 px-3 rounded-lg border bg-white cursor-pointer text-xs font-bold text-slate-700 shrink-0"
              >
                <Checkbox
                  id="new-cat-is-product"
                  checked={newIsProduct}
                  onCheckedChange={(v) => setNewIsProduct(Boolean(v))}
                />
                <span>Barang Ritel (Sabun/Minuman)</span>
              </label>

              <Button
                type="submit"
                disabled={createMutation.isPending || !newName.trim() || isDuplicateNew}
                className="h-10 px-4 bg-blue-600 hover:bg-blue-700 text-white font-bold shrink-0"
              >
                <Plus className="h-4 w-4 mr-1.5" />
                Tambah
              </Button>
            </div>
            <label
              htmlFor="new-cat-skip-production"
              className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5">
                  <Zap className="h-3.5 w-3.5 text-emerald-700" />
                  Transaksi Instan (Langsung Selesai Tanpa Produksi &amp; Setrika)
                </p>
                <p className="text-[11px] text-emerald-800">
                  Aktifkan untuk kategori Self Service, Minuman, atau item ritel langsung selesai.
                </p>
              </div>
              <Switch
                id="new-cat-skip-production"
                checked={newSkipProduction}
                onCheckedChange={(v) => setNewSkipProduction(Boolean(v))}
              />
            </label>
            {isDuplicateNew && (
              <p className="text-xs font-bold text-rose-700 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" />
                Nama kategori &ldquo;{newName.trim()}&rdquo; sudah terdaftar (duplikat tidak
                diizinkan).
              </p>
            )}
          </form>

          {/* Delete Safeguard Alert */}
          {deleteWarning && (
            <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3 text-xs font-bold text-amber-950 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
              <span>{deleteWarning}</span>
            </div>
          )}

          {/* Category List */}
          <div className="rounded-xl border divide-y bg-white">
            {sortedCategories.map((cat, idx) => {
              const isEditing = editingId === cat.id;
              const usageCount = usageCountMap[normalizeCategoryKey(cat.name)] || 0;
              const isDupEdit =
                isEditing &&
                editName.trim().length > 0 &&
                isDuplicateCategoryName(categories, editName, cat.id);

              return (
                <div
                  key={cat.id}
                  className={`p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                    !cat.is_active ? 'bg-slate-50/90 opacity-75' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    {/* Up / Down Reorder Controls */}
                    <div className="flex flex-col gap-0.5 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={idx === 0 || reorderMutation.isPending}
                        onClick={() => void handleMove(idx, 'up')}
                        className="h-6 w-6 text-slate-500 hover:text-slate-900"
                        title="Naikkan urutan"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={
                          idx === sortedCategories.length - 1 || reorderMutation.isPending
                        }
                        onClick={() => void handleMove(idx, 'down')}
                        className="h-6 w-6 text-slate-500 hover:text-slate-900"
                        title="Turunkan urutan"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                    </div>

                    <span className="font-mono text-xs font-bold text-slate-400 w-6 text-center shrink-0">
                      #{idx + 1}
                    </span>

                    {isEditing ? (
                      <div className="flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Input
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="h-9 max-w-[220px] text-sm font-semibold"
                            autoFocus
                          />
                          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                            <Checkbox
                              checked={editIsProduct}
                              onCheckedChange={(v) => setEditIsProduct(Boolean(v))}
                            />
                            Barang Ritel
                          </label>
                          <label className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 cursor-pointer">
                            <Checkbox
                              checked={editSkipProduction}
                              onCheckedChange={(v) => setEditSkipProduction(Boolean(v))}
                            />
                            Transaksi Instan (Tanpa Produksi &amp; Setrika)
                          </label>
                        </div>
                        {isDupEdit && (
                          <p className="text-[11px] font-bold text-rose-700">
                            Nama kategori sudah digunakan kategori lain.
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-extrabold text-sm text-slate-900">{cat.name}</span>
                          {cat.is_product ? (
                            <Badge className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px]">
                              <ShoppingBag className="h-3 w-3 mr-1" />
                              Barang Ritel
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] text-blue-800 border-blue-200 bg-blue-50">
                              <Sparkles className="h-3 w-3 mr-1" />
                              Layanan Cuci
                            </Badge>
                          )}
                          {cat.skip_production && (
                            <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-bold">
                              <Zap className="h-3 w-3 mr-0.5" />
                              Instan
                            </Badge>
                          )}
                          <Badge variant="secondary" className="text-[10px] font-bold">
                            {usageCount} layanan
                          </Badge>
                          {!cat.is_active && (
                            <Badge variant="outline" className="text-[10px] text-slate-500">
                              Nonaktif
                            </Badge>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center gap-2 justify-end shrink-0">
                    {isEditing ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          disabled={updateMutation.isPending || !editName.trim() || isDupEdit}
                          onClick={() => void handleSaveEdit(cat)}
                          className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs"
                        >
                          <Check className="h-3.5 w-3.5 mr-1" />
                          Simpan
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setEditingId(null)}
                          className="h-8 text-xs"
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center gap-1.5 pr-1">
                          <span className="text-[11px] font-semibold text-slate-500">Aktif</span>
                          <Switch
                            checked={cat.is_active !== false}
                            onCheckedChange={(checked) => void handleToggleActive(cat, checked)}
                          />
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => startEdit(cat)}
                          className="h-8 px-2.5 text-xs font-bold"
                        >
                          <Edit2 className="h-3.5 w-3.5 mr-1" />
                          Ubah
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={deleteMutation.isPending}
                          onClick={() => void handleDelete(cat)}
                          className="h-8 px-2.5 text-xs font-bold border-rose-200 text-rose-700 hover:bg-rose-50"
                          title={
                            usageCount > 0
                              ? `Masih dipakai ${usageCount} layanan`
                              : 'Hapus kategori'
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)} className="h-10 font-bold">
            Selesai
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
