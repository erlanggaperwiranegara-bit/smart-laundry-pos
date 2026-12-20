import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FolderPlus,
  Globe2,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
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
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { supabase } from '@/integrations/supabase/client';
import { useStore } from '@/contexts/StoreContext';
import {
  SERVICE_CATEGORIES_QUERY_KEY,
  useCreateServiceCategory,
  useServiceCategories,
} from '@/hooks/useServiceCategories';
import {
  downloadFailedServicesExcel,
  downloadServicesImportTemplate,
  parseDurationText,
  parseSpreadsheetFileWithMeta,
  parseStrictPrice,
  pickRowField,
} from '@/utils/excelImport';
import {
  BRANCH_DEFINITIONS,
  formatRp,
  getBranchCodeByStore,
  type IroningGroup88,
} from '@/types/laundryPro88';
import {
  isExcludedFromIroning,
  parseCountIroningFlag,
  parseIroningGroupLabel,
  parsePackageWeightKgFromName,
} from '@/utils/ironingProductivity';
import {
  findCategoryByName,
  mapCategoryNameToLegacyEnum,
  normalizeCategoryKey,
  resolveDynamicServiceCategoryName,
} from '@/utils/serviceCategories';

interface ImportServicesExcelModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported?: (targetBranchId?: string) => void;
}

interface ParsedServicePreviewRow {
  key: string;
  rowNum: number;
  name: string;
  categoryName: string;
  isNewCategory: boolean;
  isProductCategory: boolean;
  isKilo: boolean;
  category:
    | 'wash'
    | 'special'
    | 'ironing'
    | 'dry'
    | 'folding'
    | 'detergent'
    | 'perfume'
    | 'softener'
    | 'other_goods';
  itemType: 'service' | 'product';
  countIroning: boolean;
  ironingGroup: IroningGroup88;
  packageWeightKg: number | null;
  rawPrice: string;
  price: number;
  unitLabel: 'kg' | 'pcs';
  durationText: string;
  durationValue: number;
  durationUnit: 'hours' | 'days';
  description: string;
  storeId: string;
  storeName: string;
  storeCode: string;
  existingId?: string;
  baseError?: string;
}

const PREFERRED_SERVICE_SHEETS = ['Layanan_Siap_Import', 'Template_Upload_Minimal'];

function formatIroningBadgeLabel(countIroning: boolean, group: IroningGroup88): string {
  if (!countIroning || group === 'none') return 'Tidak Dihitung';
  if (group === 'paket_4kg') return 'Setrika: 4 kg';
  if (group === 'paket_7kg') return 'Setrika: 7 kg';
  if (group === 'kiloan_lain') return 'Setrika: Kiloan';
  return 'Setrika: Satuan';
}

export const ImportServicesExcelModal: React.FC<ImportServicesExcelModalProps> = ({
  open,
  onOpenChange,
  onImported,
}) => {
  const { userStores, currentStore } = useStore();
  const { categories: masterCategories } = useServiceCategories();
  const createCategoryMutation = useCreateServiceCategory();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [targetBranchId, setTargetBranchId] = useState<string>('');
  const [applyAllBranches, setApplyAllBranches] = useState<boolean>(false);
  const [autoCreateNewCategories, setAutoCreateNewCategories] = useState<boolean>(true);
  const [rawRowsCache, setRawRowsCache] = useState<Record<string, string>[]>([]);
  const [fileName, setFileName] = useState('');
  const [detectedSheetName, setDetectedSheetName] = useState('');
  const [duplicatePolicy, setDuplicatePolicy] = useState<'skip' | 'update'>('skip');
  const [previewFilter, setPreviewFilter] = useState<'all' | 'errors'>('all');
  const [previewRows, setPreviewRows] = useState<ParsedServicePreviewRow[]>([]);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);

  const availableBranches = useMemo(() => {
    if (userStores.length > 0) {
      return userStores.map((s) => ({
        store_id: s.store_id,
        store_name: s.store_name,
        shortName: s.store_name.replace('Laundry Pro 88 - ', ''),
        code: getBranchCodeByStore(s.store_id, s.store_name),
      }));
    }
    if (currentStore) {
      return [
        {
          store_id: currentStore.store_id,
          store_name: currentStore.store_name,
          shortName: currentStore.store_name.replace('Laundry Pro 88 - ', ''),
          code: getBranchCodeByStore(currentStore.store_id, currentStore.store_name),
        },
      ];
    }
    return BRANCH_DEFINITIONS.map((b) => ({
      store_id: b.id,
      store_name: b.name,
      shortName: b.shortName,
      code: b.code,
    }));
  }, [userStores, currentStore]);

  const targetStores = useMemo(() => {
    if (applyAllBranches) return availableBranches;
    const one = availableBranches.find((b) => b.store_id === targetBranchId);
    return one ? [one] : [];
  }, [applyAllBranches, availableBranches, targetBranchId]);

  const hasTargetSelected = targetStores.length > 0;
  const targetLabel = applyAllBranches
    ? `Semua ${availableBranches.length} Cabang`
    : targetStores[0]
      ? `Cabang ${targetStores[0].shortName} (${targetStores[0].code})`
      : '';

  const resetState = () => {
    setTargetBranchId('');
    setApplyAllBranches(false);
    setAutoCreateNewCategories(true);
    setRawRowsCache([]);
    setFileName('');
    setDetectedSheetName('');
    setPreviewRows([]);
    setDuplicatePolicy('skip');
    setPreviewFilter('all');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const evaluateRowsForTargets = async (
    rawRows: Record<string, string>[],
    targets: Array<{ store_id: string; store_name: string; shortName: string; code: string }>
  ) => {
    if (targets.length === 0) {
      setPreviewRows([]);
      return;
    }

    setParsing(true);
    try {
      const storeIds = targets.map((s) => s.store_id);
      const { data: existingServices, error: fetchErr } = await supabase
        .from('services')
        .select('id, store_id, name')
        .in('store_id', storeIds);

      if (fetchErr) throw fetchErr;

      const existingMap = new Map<string, string>();
      (existingServices || []).forEach((s: any) => {
        existingMap.set(`${s.store_id}__${String(s.name || '').trim().toLowerCase()}`, s.id);
      });

      const expanded: ParsedServicePreviewRow[] = [];
      const seenInFile = new Set<string>();

      rawRows.forEach((row, idx) => {
        const rowNum = idx + 2;
        const name = pickRowField(row, ['nama layanan', 'nama', 'layanan', 'service name']).trim();
        const catRaw = pickRowField(row, ['kategori', 'jenis', 'category', 'jasa produk'])
          .trim()
          .replace(/\s+/g, ' ');
        const unitRaw = pickRowField(row, ['satuan', 'unit']).trim();
        const unitLower = unitRaw.toLowerCase();
        const rawPrice = pickRowField(row, ['harga', 'price', 'tarif']);
        const priceCheck = parseStrictPrice(rawPrice);
        const durationText =
          pickRowField(row, ['estimasi durasi', 'durasi', 'estimasi', 'duration']).trim() ||
          '2 hari';
        const dur = parseDurationText(durationText);
        const description = pickRowField(row, ['deskripsi', 'keterangan', 'description']).trim();

        const rawCountIroning = pickRowField(row, ['hitung setrika', 'count ironing']);
        const rawIroningGroup = pickRowField(row, ['kelompok setrika', 'ironing group']);
        const rawPackageWeight = pickRowField(row, [
          'berat paket kg',
          'berat paket',
          'package weight kg',
        ]);

        const parsedWeightVal = Number(String(rawPackageWeight || '').replace(',', '.'));
        const packageWeightKg =
          Number.isFinite(parsedWeightVal) && parsedWeightVal > 0
            ? parsedWeightVal
            : parsePackageWeightKgFromName(name);

        // Match against dynamic master `service_categories` (case-insensitive)
        const matchedCat = catRaw ? findCategoryByName(masterCategories, catRaw) : undefined;
        const resolvedCategoryName = matchedCat
          ? matchedCat.name
          : catRaw ||
            resolveDynamicServiceCategoryName(
              { name, supports_kilo: unitLower.includes('kg') },
              masterCategories
            );

        const isNewCategory =
          Boolean(catRaw) && !findCategoryByName(masterCategories, resolvedCategoryName);

        const catKey = normalizeCategoryKey(resolvedCategoryName);
        const isProductCategory = matchedCat
          ? Boolean(matchedCat.is_product)
          : /\b(minuman|ritel|retail|produk|sabun|plastik|pewangi|deterjen)\b/.test(catKey);

        const itemType: 'service' | 'product' = isProductCategory ? 'product' : 'service';

        // Fixed 4kg/7kg packages stay safe as 1 paket (unit-priced), NOT multiplied by weight
        const isNamedFixedPackage = packageWeightKg != null && packageWeightKg >= 2;
        const isKilo =
          !isProductCategory &&
          !isNamedFixedPackage &&
          (unitLower.includes('kg') ||
            unitLower.includes('kilo') ||
            (catKey === 'kiloan' && !unitLower.includes('pcs') && !unitLower.includes('paket')));

        const legacyEnum = mapCategoryNameToLegacyEnum(resolvedCategoryName, isProductCategory);

        // Ironing rules are NEVER weakened by custom category names
        const explicitCountFlag = parseCountIroningFlag(rawCountIroning);
        const explicitGroup = parseIroningGroupLabel(rawIroningGroup);

        const autoExcluded = isExcludedFromIroning({
          service_name: name,
          category: legacyEnum,
          item_type: itemType,
          service_category_group: resolvedCategoryName,
          count_ironing: explicitCountFlag,
          ironing_group: explicitGroup,
        });

        const countIroning = explicitCountFlag !== null ? explicitCountFlag : !autoExcluded;
        const ironingGroup: IroningGroup88 = !countIroning
          ? 'none'
          : explicitGroup && explicitGroup !== 'none'
            ? explicitGroup
            : packageWeightKg === 4
              ? 'paket_4kg'
              : packageWeightKg === 7
                ? 'paket_7kg'
                : isKilo
                  ? 'kiloan_lain'
                  : 'satuan';

        targets.forEach((st) => {
          const dupKey = `${st.store_id}__${name.toLowerCase()}`;
          let baseError: string | undefined;
          if (!name) {
            baseError = 'Nama layanan kosong';
          } else if (priceCheck.error) {
            baseError = priceCheck.error;
          } else if (seenInFile.has(dupKey)) {
            baseError = 'Nama layanan duplikat di dalam file Excel';
          }

          if (!baseError) seenInFile.add(dupKey);

          expanded.push({
            key: `${rowNum}-${st.store_id}`,
            rowNum,
            name,
            categoryName: resolvedCategoryName,
            isNewCategory,
            isProductCategory,
            isKilo,
            category: legacyEnum,
            itemType,
            countIroning,
            ironingGroup,
            packageWeightKg,
            rawPrice,
            price: priceCheck.error ? 0 : priceCheck.value,
            unitLabel: isKilo ? 'kg' : 'pcs',
            durationText,
            durationValue: dur.value,
            durationUnit: dur.unit,
            description,
            storeId: st.store_id,
            storeName: st.store_name,
            storeCode: st.code,
            existingId: baseError ? undefined : existingMap.get(dupKey),
            baseError,
          });
        });
      });

      setPreviewRows(expanded);
      setPreviewFilter('all');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memeriksa duplikat layanan');
      setPreviewRows([]);
    } finally {
      setParsing(false);
    }
  };

  useEffect(() => {
    if (rawRowsCache.length > 0 && targetStores.length > 0) {
      void evaluateRowsForTargets(rawRowsCache, targetStores);
    }
  }, [targetBranchId, applyAllBranches, masterCategories]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!hasTargetSelected) {
      toast.error('Pilih cabang tujuan (atau centang Terapkan ke Semua Cabang) terlebih dahulu.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setFileName(file.name);
    setParsing(true);
    try {
      const { rows: rawRows, sheetName } = await parseSpreadsheetFileWithMeta(
        file,
        PREFERRED_SERVICE_SHEETS
      );
      setDetectedSheetName(sheetName);
      if (rawRows.length === 0) {
        toast.error('File kosong atau header kolom tidak ditemukan.');
        setRawRowsCache([]);
        setPreviewRows([]);
        return;
      }
      setRawRowsCache(rawRows);
      await evaluateRowsForTargets(rawRows, targetStores);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal membaca file Excel/CSV');
      setRawRowsCache([]);
      setPreviewRows([]);
    } finally {
      setParsing(false);
    }
  };

  // Unique new categories found in valid rows of the uploaded file
  const detectedNewCategories = useMemo(() => {
    const map = new Map<string, { name: string; isProduct: boolean }>();
    previewRows.forEach((r) => {
      if (!r.baseError && r.isNewCategory) {
        const key = normalizeCategoryKey(r.categoryName);
        if (!map.has(key)) {
          map.set(key, { name: r.categoryName, isProduct: r.isProductCategory });
        }
      }
    });
    return Array.from(map.values());
  }, [previewRows]);

  const rowsWithEffectiveError = useMemo(() => {
    return previewRows.map((row) => {
      let error = row.baseError;
      if (!error && row.isNewCategory && !autoCreateNewCategories) {
        error = `Kategori "${row.categoryName}" belum terdaftar (aktifkan buat otomatis)`;
      }
      return { ...row, error };
    });
  }, [previewRows, autoCreateNewCategories]);

  const stats = useMemo(() => {
    const invalid = rowsWithEffectiveError.filter((r) => Boolean(r.error)).length;
    const duplicates = rowsWithEffectiveError.filter((r) => !r.error && Boolean(r.existingId)).length;
    const fresh = rowsWithEffectiveError.filter((r) => !r.error && !r.existingId).length;
    return { total: rowsWithEffectiveError.length, fresh, duplicates, invalid };
  }, [rowsWithEffectiveError]);

  const failedRows = useMemo(() => {
    const seenRow = new Set<number>();
    return rowsWithEffectiveError.filter((r) => {
      if (!r.error) return false;
      if (seenRow.has(r.rowNum)) return false;
      seenRow.add(r.rowNum);
      return true;
    });
  }, [rowsWithEffectiveError]);

  const displayedRows = useMemo(
    () =>
      previewFilter === 'errors'
        ? rowsWithEffectiveError.filter((r) => Boolean(r.error))
        : rowsWithEffectiveError,
    [previewFilter, rowsWithEffectiveError]
  );

  const actionableCount =
    duplicatePolicy === 'update' ? stats.fresh + stats.duplicates : stats.fresh;

  const handleDownloadFailedRows = async () => {
    if (failedRows.length === 0) return;
    await downloadFailedServicesExcel(
      failedRows.map((r) => ({
        rowNum: r.rowNum,
        name: r.name,
        categoryLabel: r.categoryName,
        rawPrice: r.rawPrice,
        unitLabel: r.unitLabel,
        durationText: r.durationText,
        description: r.description,
        error: r.error || 'Error',
      })),
      applyAllBranches ? 'semua-cabang' : targetStores[0]?.shortName || 'cabang'
    );
    toast.success(`Daftar ${failedRows.length} baris error layanan berhasil diunduh (.xlsx).`);
  };

  const handleConfirmImport = async () => {
    if (!hasTargetSelected) {
      toast.error('Pilih cabang tujuan terlebih dahulu.');
      return;
    }
    if (actionableCount === 0) {
      toast.error('Tidak ada baris layanan valid yang bisa diimpor.');
      return;
    }

    setImporting(true);
    let createdCatCount = 0;
    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    try {
      // Step A: Auto-create any missing categories in master `service_categories` if enabled
      if (autoCreateNewCategories && detectedNewCategories.length > 0) {
        const currentList = [...masterCategories];
        for (const catItem of detectedNewCategories) {
          if (!findCategoryByName(currentList, catItem.name)) {
            const created = await createCategoryMutation.mutateAsync({
              name: catItem.name,
              is_product: catItem.isProduct,
              existingCategories: currentList,
            });
            currentList.push(created);
            createdCatCount++;
          }
        }
      }

      // Step B: Insert / update valid service rows
      for (const row of rowsWithEffectiveError) {
        if (row.error) {
          skipped++;
          continue;
        }

        // Preserve existing routing flags (skip_washer, skip_iron, is_addon, kasir_does_ironing, skip_production)
        // on 6-column Excel UPDATE so price/detail imports NEVER reset Owner's routing configuration!
        const basePayload = {
          store_id: row.storeId,
          name: row.name,
          description: row.description || null,
          category: row.category,
          category_name: row.categoryName,
          service_category_group: row.categoryName,
          item_type: row.itemType,
          count_ironing: row.countIroning,
          ironing_group: row.ironingGroup,
          package_weight_kg: row.packageWeightKg,
          supports_kilo: row.isKilo,
          supports_unit: !row.isKilo,
          kilo_price: row.isKilo ? row.price : null,
          unit_price: row.price,
          duration_value: row.durationValue,
          duration_unit: row.durationUnit,
          is_active: true,
        };

        if (row.existingId) {
          if (duplicatePolicy === 'update') {
            const { error } = await supabase
              .from('services')
              .update(basePayload as any)
              .eq('id', row.existingId)
              .eq('store_id', row.storeId);
            if (error) throw error;
            updated++;
          } else {
            skipped++;
          }
        } else {
          const { error } = await supabase.from('services').insert(basePayload as any);
          if (error) throw error;
          inserted++;
        }
      }

      queryClient.invalidateQueries({ queryKey: ['services'] });
      queryClient.invalidateQueries({ queryKey: ['branch-service-counts'] });
      queryClient.invalidateQueries({ queryKey: SERVICE_CATEGORIES_QUERY_KEY });

      toast.success(
        `Import Layanan ke ${targetLabel} selesai: ${inserted} baru, ${updated} diperbarui, ${skipped} dilewati${
          createdCatCount > 0 ? ` (+${createdCatCount} kategori baru otomatis dibuat)` : ''
        }.`
      );
      const importedBranch = applyAllBranches ? undefined : targetBranchId;
      resetState();
      onOpenChange(false);
      onImported?.(importedBranch);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengimpor data layanan');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resetState();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <FileSpreadsheet className="h-6 w-6 text-emerald-600" />
            Import Data Layanan Per Cabang (Khusus Owner)
          </DialogTitle>
          <DialogDescription>
            Mendukung sheet <b>Layanan_Siap_Import</b>, <b>Template_Upload_Minimal</b> (6 kolom),
            dan kategori dinamis. Jika ada kategori baru di file Excel, Owner bisa membuatnya otomatis
            saat import.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* STEP 1: CHOOSE TARGET BRANCH OR EXPLICIT "TERAPKAN KE SEMUA CABANG" */}
          <div className="rounded-xl border-2 border-emerald-200 bg-emerald-50/50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-extrabold uppercase tracking-wide text-emerald-950 flex items-center gap-1.5">
                <Building2 className="h-4 w-4 text-emerald-600" />
                1. Pilih Cabang Tujuan Import Layanan *
              </p>
              {hasTargetSelected ? (
                <Badge className="bg-emerald-700 text-white font-bold">
                  Target: {targetLabel}
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="border-amber-400 bg-amber-50 text-amber-900 font-bold"
                >
                  Belum dipilih — tombol upload masih dikunci
                </Badge>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {availableBranches.map((branch) => {
                const active = !applyAllBranches && targetBranchId === branch.store_id;
                return (
                  <button
                    key={branch.store_id}
                    type="button"
                    onClick={() => {
                      setApplyAllBranches(false);
                      setTargetBranchId(branch.store_id);
                    }}
                    className={`min-h-[48px] rounded-xl border-2 px-3 py-2 text-left transition-all ${
                      active
                        ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                        : applyAllBranches
                          ? 'border-emerald-300 bg-emerald-100/70 text-emerald-950'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-emerald-300 hover:bg-emerald-50/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-extrabold text-sm">{branch.shortName}</span>
                      <span
                        className={`font-mono text-[11px] font-bold px-1.5 py-0.5 rounded ${
                          active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {branch.code}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            <label
              htmlFor="apply-all-branches-services"
              className={`flex items-center gap-2.5 rounded-xl border-2 px-3 py-2.5 cursor-pointer transition-all ${
                applyAllBranches
                  ? 'border-blue-600 bg-blue-50 text-blue-950'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Checkbox
                id="apply-all-branches-services"
                checked={applyAllBranches}
                onCheckedChange={(checked) => setApplyAllBranches(Boolean(checked))}
              />
              <Globe2 className="h-4 w-4 text-blue-600 shrink-0" />
              <span className="text-xs sm:text-sm font-bold">
                Terapkan ke Semua Cabang ({availableBranches.length} cabang sekaligus)
              </span>
              <span className="text-[11px] text-slate-500 hidden sm:inline">
                — khusus jika menu & harga sama persis di 4 cabang
              </span>
            </label>
          </div>

          {/* STEP 2: DOWNLOAD TEMPLATE & UPLOAD FILE */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2">
              <p className="text-xs font-extrabold uppercase text-slate-800">
                2. Download Template Layanan (6 Kolom)
              </p>
              <p className="text-xs text-slate-600">
                Kolom: <b>Nama Layanan</b>, <b>Kategori</b>, <b>Harga</b>, <b>Satuan</b>,{' '}
                <b>Estimasi Durasi</b>, <b>Deskripsi</b>.
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => void downloadServicesImportTemplate()}
                className="h-10 bg-white border-blue-300 text-blue-800 font-bold text-xs"
              >
                <Download className="h-4 w-4 mr-1.5" />
                Download Template Layanan (.xlsx)
              </Button>
            </div>

            <div
              className={`rounded-xl border p-3.5 space-y-2 transition-all ${
                hasTargetSelected
                  ? 'border-emerald-200 bg-emerald-50/50'
                  : 'border-slate-200 bg-slate-100/80 opacity-80'
              }`}
            >
              <p className="text-xs font-extrabold uppercase text-emerald-900">
                3. Upload File (.xlsx / .csv)
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.csv"
                className="hidden"
                onChange={handleFileChange}
              />
              <Button
                type="button"
                disabled={!hasTargetSelected || parsing}
                onClick={() => fileInputRef.current?.click()}
                className="h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs disabled:opacity-50"
              >
                <Upload className="h-4 w-4 mr-1.5" />
                {!hasTargetSelected
                  ? 'Pilih Cabang Dulu untuk Upload'
                  : parsing
                    ? 'Membaca & memvalidasi...'
                    : fileName
                      ? `Ganti File (${fileName})`
                      : `Upload ke ${targetLabel}`}
              </Button>
              <p className="text-[11px] text-slate-600">
                Otomatis membaca sheet <b>Layanan_Siap_Import</b> atau <b>Template_Upload_Minimal</b>{' '}
                bila tersedia di file Excel.
              </p>
            </div>
          </div>

          {/* PREVIEW SECTION */}
          {rowsWithEffectiveError.length > 0 && hasTargetSelected && (
            <>
              <div className="rounded-xl border-2 border-emerald-600 bg-slate-900 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <ShieldAlert className="h-5 w-5 text-amber-300 shrink-0" />
                  <p className="text-sm font-extrabold">
                    Target Import: {targetLabel} —{' '}
                    <span className="text-emerald-300">{stats.fresh} baris valid</span>,{' '}
                    <span className="text-amber-300">{stats.duplicates} duplikat</span>,{' '}
                    <span className="text-rose-300">{stats.invalid} error</span>
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {detectedSheetName && (
                    <Badge className="bg-blue-600 text-white font-mono text-[11px]">
                      Sheet: {detectedSheetName}
                    </Badge>
                  )}
                  <Badge className="bg-white/15 text-white border border-white/30 font-mono text-xs">
                    Total {stats.total} entri
                  </Badge>
                </div>
              </div>

              {/* NEW CATEGORIES DETECTED BANNER + AUTO-CREATE CHECKBOX */}
              {detectedNewCategories.length > 0 && (
                <div className="rounded-xl border-2 border-purple-300 bg-purple-50/80 p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold text-purple-950">
                    <FolderPlus className="h-4 w-4 text-purple-700 shrink-0" />
                    <span>
                      Terdeteksi {detectedNewCategories.length} kategori baru yang belum ada di
                      daftar kategori:
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {detectedNewCategories.map((nc) => (
                        <Badge
                          key={nc.name}
                          className="bg-purple-700 text-white font-bold text-[11px]"
                        >
                          + {nc.name}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <label
                    htmlFor="auto-create-new-categories"
                    className="flex items-center gap-2 text-xs font-bold text-purple-900 cursor-pointer"
                  >
                    <Checkbox
                      id="auto-create-new-categories"
                      checked={autoCreateNewCategories}
                      onCheckedChange={(v) => setAutoCreateNewCategories(Boolean(v))}
                    />
                    <span>Buat kategori baru otomatis saat import (disarankan agar tidak gagal)</span>
                  </label>
                </div>
              )}

              <div className="rounded-xl border bg-slate-50 p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-bold text-slate-700">Jika nama layanan sudah ada:</span>
                  <Button
                    type="button"
                    size="sm"
                    variant={duplicatePolicy === 'skip' ? 'default' : 'outline'}
                    onClick={() => setDuplicatePolicy('skip')}
                    className="h-8 text-xs font-bold"
                  >
                    Lewati (Skip)
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={duplicatePolicy === 'update' ? 'default' : 'outline'}
                    onClick={() => setDuplicatePolicy('update')}
                    className="h-8 text-xs font-bold"
                  >
                    Perbarui Harga/Detail (Update)
                  </Button>
                </div>

                {stats.invalid > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={previewFilter === 'errors' ? 'destructive' : 'outline'}
                      onClick={() =>
                        setPreviewFilter((prev) => (prev === 'errors' ? 'all' : 'errors'))
                      }
                      className="h-8 text-xs font-bold"
                    >
                      <AlertTriangle className="h-3.5 w-3.5 mr-1" />
                      {previewFilter === 'errors'
                        ? 'Tampilkan Semua Baris'
                        : `Lihat Baris Error (${failedRows.length})`}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleDownloadFailedRows()}
                      className="h-8 text-xs font-bold border-rose-300 text-rose-700 hover:bg-rose-50"
                    >
                      <Download className="h-3.5 w-3.5 mr-1" />
                      Download Baris Error (.xlsx)
                    </Button>
                  </div>
                )}
              </div>

              <div className="rounded-xl border overflow-hidden max-h-72 overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-slate-50">
                      <TableHead className="text-xs w-14">Baris</TableHead>
                      <TableHead className="text-xs">Nama Layanan</TableHead>
                      <TableHead className="text-xs">Kategori</TableHead>
                      <TableHead className="text-xs">Kinerja Setrika</TableHead>
                      <TableHead className="text-xs text-right">Harga</TableHead>
                      {applyAllBranches && <TableHead className="text-xs">Cabang</TableHead>}
                      <TableHead className="text-xs">Status Validasi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {displayedRows.map((row) => (
                      <TableRow
                        key={row.key}
                        className={
                          row.error
                            ? 'bg-rose-100/80 hover:bg-rose-100'
                            : row.existingId
                              ? 'bg-amber-50/70'
                              : ''
                        }
                      >
                        <TableCell className="text-xs font-mono text-slate-600">
                          #{row.rowNum}
                        </TableCell>
                        <TableCell className="text-xs font-semibold">
                          {row.name || <span className="text-rose-700 italic">(Kosong)</span>}
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1 flex-wrap">
                            <Badge variant="outline" className="text-[10px] font-bold">
                              {row.categoryName}
                            </Badge>
                            {row.isNewCategory && (
                              <Badge className="bg-purple-100 text-purple-900 border border-purple-300 text-[9px]">
                                Baru
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <Badge
                            variant="secondary"
                            className={`text-[10px] font-bold ${
                              row.countIroning
                                ? 'bg-purple-100 text-purple-900'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {formatIroningBadgeLabel(row.countIroning, row.ironingGroup)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-right font-bold">
                          {row.baseError && row.price <= 0 ? (
                            <span className="text-rose-700 font-mono">{row.rawPrice || '-'}</span>
                          ) : (
                            `${formatRp(row.price)}/${row.unitLabel}`
                          )}
                        </TableCell>
                        {applyAllBranches && (
                          <TableCell className="text-xs">
                            <Badge variant="secondary" className="font-mono text-[10px]">
                              {row.storeCode}
                            </Badge>
                          </TableCell>
                        )}
                        <TableCell className="text-xs">
                          {row.error ? (
                            <span className="inline-flex items-center gap-1 text-rose-700 font-extrabold">
                              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                              {row.error}
                            </span>
                          ) : row.existingId ? (
                            <Badge className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px]">
                              Duplikat ({duplicatePolicy === 'update' ? 'Akan Update' : 'Akan Skip'})
                            </Badge>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Valid Baru
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </div>

        <DialogFooter className="gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              resetState();
              onOpenChange(false);
            }}
            className="h-11"
          >
            Batal
          </Button>
          <Button
            type="button"
            disabled={importing || !hasTargetSelected || actionableCount === 0}
            onClick={() => void handleConfirmImport()}
            className="h-11 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold"
          >
            {importing
              ? 'Mengimpor...'
              : hasTargetSelected
                ? `Konfirmasi Import ke ${targetLabel} (${actionableCount} Valid)`
                : 'Konfirmasi Import'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
