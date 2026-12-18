import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  CheckSquare,
  Download,
  FileSpreadsheet,
  Globe2,
  ShieldAlert,
  TableProperties,
  Upload,
} from 'lucide-react';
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
  downloadCustomersImportTemplate,
  downloadFailedCustomersExcel,
  normalizeIndonesianPhone,
  parseSpreadsheetFile,
  pickRowField,
  resolveBranchesFromCellStrict,
  validateIndonesianPhone,
} from '@/utils/excelImport';
import { BRANCH_DEFINITIONS, getBranchCodeByStore } from '@/types/laundryPro88';

type ImportTargetMode = 'single' | 'multi' | 'from_excel';

interface ImportCustomersExcelModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported?: (targetBranchId?: string) => void;
}

interface ParsedCustomerPreviewRow {
  key: string;
  rowNum: number;
  name: string;
  rawPhone: string;
  normalizedPhone: string;
  address: string;
  notes: string;
  branchRaw: string;
  storeId: string;
  storeName: string;
  storeShortName: string;
  storeCode: string;
  existingId?: string;
  error?: string;
  fromAllBranchesCell?: boolean;
}

export const ImportCustomersExcelModal: React.FC<ImportCustomersExcelModalProps> = ({
  open,
  onOpenChange,
  onImported,
}) => {
  const { userStores, currentStore } = useStore();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 3 Target Import Modes
  const [targetMode, setTargetMode] = useState<ImportTargetMode>('single');
  const [singleBranchId, setSingleBranchId] = useState<string>('');
  const [multiBranchIds, setMultiBranchIds] = useState<string[]>([]);

  const [rawRowsCache, setRawRowsCache] = useState<Record<string, string>[]>([]);
  const [fileName, setFileName] = useState('');
  const [duplicatePolicy, setDuplicatePolicy] = useState<'skip' | 'update'>('skip');
  const [previewFilter, setPreviewFilter] = useState<'all' | 'errors'>('all');
  const [previewRows, setPreviewRows] = useState<ParsedCustomerPreviewRow[]>([]);
  // Track deselected preview row keys so Owner can uncheck specific contacts before importing
  const [deselectedKeys, setDeselectedKeys] = useState<Set<string>>(new Set());
  // Mandatory extra confirmation checkbox when copying to all 4 branches
  const [confirmAllBranchesCopy, setConfirmAllBranchesCopy] = useState(false);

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

  const branchLookupMap = useMemo(() => {
    const map = new Map<
      string,
      { store_id: string; store_name: string; shortName: string; code: string }
    >();
    availableBranches.forEach((b) => map.set(b.store_id, b));
    return map;
  }, [availableBranches]);

  const selectedSingleBranch = useMemo(
    () => availableBranches.find((b) => b.store_id === singleBranchId) || null,
    [availableBranches, singleBranchId]
  );

  const selectedMultiBranches = useMemo(
    () => availableBranches.filter((b) => multiBranchIds.includes(b.store_id)),
    [availableBranches, multiBranchIds]
  );

  const isAllMultiSelected =
    availableBranches.length > 0 && multiBranchIds.length === availableBranches.length;

  const isTargetReady =
    targetMode === 'single'
      ? Boolean(selectedSingleBranch)
      : targetMode === 'multi'
        ? selectedMultiBranches.length > 0
        : availableBranches.length > 0;

  const uploadButtonLabel = useMemo(() => {
    if (parsing) return 'Membaca & memvalidasi...';
    if (!isTargetReady) {
      return targetMode === 'single'
        ? 'Pilih 1 Cabang Dulu untuk Upload'
        : 'Centang Minimal 1 Cabang untuk Upload';
    }
    if (fileName) return `Ganti File (${fileName})`;
    if (targetMode === 'single' && selectedSingleBranch) {
      return `Upload ke Cabang ${selectedSingleBranch.shortName}`;
    }
    if (targetMode === 'multi') {
      return isAllMultiSelected
        ? `Upload ke Semua ${availableBranches.length} Cabang`
        : `Upload ke ${selectedMultiBranches.length} Cabang Terpilih`;
    }
    return 'Upload File (Baca Kolom Cabang)';
  }, [
    parsing,
    isTargetReady,
    targetMode,
    fileName,
    selectedSingleBranch,
    isAllMultiSelected,
    availableBranches.length,
    selectedMultiBranches.length,
  ]);

  const resetState = () => {
    setTargetMode('single');
    setSingleBranchId('');
    setMultiBranchIds([]);
    setRawRowsCache([]);
    setFileName('');
    setPreviewRows([]);
    setDeselectedKeys(new Set());
    setConfirmAllBranchesCopy(false);
    setDuplicatePolicy('skip');
    setPreviewFilter('all');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const evaluateRows = async (
    rawRows: Record<string, string>[],
    mode: ImportTargetMode,
    singleId: string,
    multiIds: string[]
  ) => {
    const fixedTargets =
      mode === 'single'
        ? availableBranches.filter((b) => b.store_id === singleId)
        : mode === 'multi'
          ? availableBranches.filter((b) => multiIds.includes(b.store_id))
          : availableBranches;

    if (rawRows.length === 0 || (mode !== 'from_excel' && fixedTargets.length === 0)) {
      setPreviewRows([]);
      return;
    }

    setParsing(true);
    try {
      const storeIdsToQuery =
        mode === 'from_excel'
          ? availableBranches.map((b) => b.store_id)
          : fixedTargets.map((b) => b.store_id);

      const { data: existingCustomers, error: fetchErr } = await supabase
        .from('customers')
        .select('id, store_id, phone')
        .in('store_id', storeIdsToQuery);

      if (fetchErr) throw fetchErr;

      // Duplicate map strictly scoped per (store_id + normalizedPhone)
      const existingMap = new Map<string, string>();
      (existingCustomers || []).forEach((c: any) => {
        const norm = normalizeIndonesianPhone(c.phone || '');
        if (norm) existingMap.set(`${c.store_id}__${norm}`, c.id);
      });

      const parsed: ParsedCustomerPreviewRow[] = [];
      const seenInFile = new Set<string>();

      rawRows.forEach((row, idx) => {
        const rowNum = idx + 2;
        const name = pickRowField(row, ['nama pelanggan', 'nama', 'customer', 'name']).trim();
        const rawPhone = pickRowField(row, [
          'no hp whatsapp',
          'no hp',
          'no wa',
          'whatsapp',
          'phone',
          'hp',
        ]);
        const address = pickRowField(row, ['alamat', 'address']).trim();
        const notes = pickRowField(row, ['catatan', 'notes', 'keterangan']).trim();
        const branchRaw = pickRowField(row, ['cabang', 'cabang terdaftar', 'outlet', 'branch']).trim();

        const phoneCheck = validateIndonesianPhone(rawPhone);

        // Determine row targets based on chosen mode
        let rowTargets = fixedTargets;
        let branchError: string | undefined;
        let fromAllBranchesCell = false;

        if (mode === 'from_excel') {
          const strictRes = resolveBranchesFromCellStrict(
            branchRaw,
            availableBranches.map((b) => ({ store_id: b.store_id, store_name: b.store_name }))
          );
          if (strictRes.error || strictRes.stores.length === 0) {
            branchError = strictRes.error || 'Cabang pada file tidak valid';
            rowTargets = [];
          } else {
            rowTargets = strictRes.stores
              .map((s) => branchLookupMap.get(s.store_id))
              .filter(Boolean) as typeof availableBranches;
            fromAllBranchesCell = Boolean(strictRes.isAllBranches);
          }
        }

        // If branch cell failed in `from_excel` mode, emit 1 red error row
        if (branchError) {
          parsed.push({
            key: `${rowNum}-branch-error`,
            rowNum,
            name,
            rawPhone,
            normalizedPhone: phoneCheck.normalized,
            address,
            notes,
            branchRaw,
            storeId: '',
            storeName: '-',
            storeShortName: '-',
            storeCode: 'ERR',
            error: branchError,
          });
          return;
        }

        // Base validation error (name / phone)
        const baseFieldError = !name ? 'Nama pelanggan kosong' : phoneCheck.error;
        if (baseFieldError) {
          // Show 1 red error row (don't spam 4x if multi-branch)
          const firstSt = rowTargets[0];
          parsed.push({
            key: `${rowNum}-field-error`,
            rowNum,
            name,
            rawPhone,
            normalizedPhone: phoneCheck.normalized,
            address,
            notes,
            branchRaw,
            storeId: firstSt?.store_id || '',
            storeName: firstSt?.store_name || '-',
            storeShortName:
              rowTargets.length > 1
                ? `${rowTargets.length} Cabang`
                : firstSt?.shortName || '-',
            storeCode: rowTargets.length > 1 ? 'MULTI' : firstSt?.code || '-',
            error: baseFieldError,
          });
          return;
        }

        // Expand across each target branch, checking duplicate strictly per (store_id + normalizedPhone)
        rowTargets.forEach((st) => {
          const dupKey = `${st.store_id}__${phoneCheck.normalized}`;
          let error: string | undefined;
          if (seenInFile.has(dupKey)) {
            error = `No. HP duplikat di dalam file untuk ${st.shortName}`;
          } else {
            seenInFile.add(dupKey);
          }

          parsed.push({
            key: `${rowNum}-${st.store_id}`,
            rowNum,
            name,
            rawPhone,
            normalizedPhone: phoneCheck.normalized,
            address,
            notes,
            branchRaw,
            storeId: st.store_id,
            storeName: st.store_name,
            storeShortName: st.shortName,
            storeCode: st.code,
            existingId: error ? undefined : existingMap.get(dupKey),
            error,
            fromAllBranchesCell,
          });
        });
      });

      setPreviewRows(parsed);
      setDeselectedKeys(new Set());
      setConfirmAllBranchesCopy(false);
      setPreviewFilter('all');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memeriksa duplikat cabang');
      setPreviewRows([]);
    } finally {
      setParsing(false);
    }
  };

  // Re-evaluate automatically whenever Owner changes mode or branch selection after uploading a file
  useEffect(() => {
    setConfirmAllBranchesCopy(false);
    if (rawRowsCache.length > 0) {
      void evaluateRows(rawRowsCache, targetMode, singleBranchId, multiBranchIds);
    }
  }, [targetMode, singleBranchId, multiBranchIds]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!isTargetReady) {
      toast.error('Pilih target cabang terlebih dahulu sebelum mengunggah file.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setFileName(file.name);
    setParsing(true);
    try {
      const rawRows = await parseSpreadsheetFile(file);
      if (rawRows.length === 0) {
        toast.error('File kosong atau header kolom tidak ditemukan.');
        setRawRowsCache([]);
        setPreviewRows([]);
        return;
      }
      setRawRowsCache(rawRows);
      await evaluateRows(rawRows, targetMode, singleBranchId, multiBranchIds);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal membaca file Excel/CSV');
      setRawRowsCache([]);
      setPreviewRows([]);
    } finally {
      setParsing(false);
    }
  };

  const toggleMultiBranch = (storeId: string) => {
    setMultiBranchIds((prev) =>
      prev.includes(storeId) ? prev.filter((id) => id !== storeId) : [...prev, storeId]
    );
  };

  const toggleSelectAllMultiBranches = () => {
    if (isAllMultiSelected) {
      setMultiBranchIds([]);
    } else {
      setMultiBranchIds(availableBranches.map((b) => b.store_id));
    }
  };

  const toggleRowSelection = (key: string) => {
    setDeselectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectableRows = useMemo(() => previewRows.filter((r) => !r.error), [previewRows]);
  const allSelectableChecked =
    selectableRows.length > 0 && selectableRows.every((r) => !deselectedKeys.has(r.key));

  const toggleAllSelectableRows = () => {
    if (allSelectableChecked) {
      setDeselectedKeys(new Set(selectableRows.map((r) => r.key)));
    } else {
      setDeselectedKeys(new Set());
    }
  };

  // Compute live stats and Per-Branch Target Summary (reflecting checked rows!)
  const { stats, branchSummaryList, targetsAllFourBranches } = useMemo(() => {
    const invalid = previewRows.filter((r) => Boolean(r.error)).length;
    const checkedValidRows = previewRows.filter((r) => !r.error && !deselectedKeys.has(r.key));
    const fresh = checkedValidRows.filter((r) => !r.existingId).length;
    const duplicates = checkedValidRows.filter((r) => Boolean(r.existingId)).length;
    const unchecked = selectableRows.length - checkedValidRows.length;

    const perBranchMap = new Map<
      string,
      { storeId: string; shortName: string; code: string; valid: number; duplicates: number }
    >();

    checkedValidRows.forEach((r) => {
      if (!r.storeId) return;
      const cur = perBranchMap.get(r.storeId) || {
        storeId: r.storeId,
        shortName: r.storeShortName,
        code: r.storeCode,
        valid: 0,
        duplicates: 0,
      };
      if (r.existingId) cur.duplicates += 1;
      else cur.valid += 1;
      perBranchMap.set(r.storeId, cur);
    });

    // Order strictly by availableBranches order (Pekayon, Caman, Patriot, Setia Mekar)
    const orderedSummary = availableBranches
      .map((b) => perBranchMap.get(b.store_id))
      .filter(Boolean) as Array<{
      storeId: string;
      shortName: string;
      code: string;
      valid: number;
      duplicates: number;
    }>;

    // Require extra confirmation when copying to ALL branches
    const isAllFourTargeted =
      availableBranches.length > 1 &&
      ((targetMode === 'multi' && isAllMultiSelected) ||
        orderedSummary.length === availableBranches.length ||
        checkedValidRows.some((r) => r.fromAllBranchesCell));

    return {
      stats: { total: previewRows.length, fresh, duplicates, invalid, unchecked },
      branchSummaryList: orderedSummary,
      targetsAllFourBranches: isAllFourTargeted,
    };
  }, [
    previewRows,
    deselectedKeys,
    selectableRows.length,
    availableBranches,
    targetMode,
    isAllMultiSelected,
  ]);

  const failedRows = useMemo(() => previewRows.filter((r) => Boolean(r.error)), [previewRows]);
  const displayedRows = useMemo(
    () => (previewFilter === 'errors' ? failedRows : previewRows),
    [previewFilter, failedRows, previewRows]
  );

  const actionableCount =
    duplicatePolicy === 'update' ? stats.fresh + stats.duplicates : stats.fresh;

  const canConfirmImport =
    !importing &&
    isTargetReady &&
    actionableCount > 0 &&
    (!targetsAllFourBranches || confirmAllBranchesCopy);

  const handleDownloadFailedRows = async () => {
    if (failedRows.length === 0) return;
    const label =
      targetMode === 'single' && selectedSingleBranch
        ? selectedSingleBranch.shortName
        : targetMode === 'multi'
          ? 'multi-cabang'
          : 'kolom-cabang';
    await downloadFailedCustomersExcel(
      failedRows.map((r) => ({
        rowNum: r.rowNum,
        name: r.name,
        rawPhone: r.rawPhone,
        address: r.address,
        notes: r.notes,
        branchRaw: r.branchRaw,
        error: r.error || 'Error',
      })),
      label
    );
    toast.success(`Daftar ${failedRows.length} baris error berhasil diunduh (.xlsx).`);
  };

  const handleConfirmImport = async () => {
    if (!canConfirmImport) {
      if (targetsAllFourBranches && !confirmAllBranchesCopy) {
        toast.error('Centang kotak konfirmasi penyalinan ke seluruh 4 cabang terlebih dahulu.');
      } else {
        toast.error('Tidak ada baris valid terpilih untuk diimpor.');
      }
      return;
    }

    setImporting(true);
    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    try {
      for (const row of previewRows) {
        if (row.error || deselectedKeys.has(row.key) || !row.storeId) {
          skipped++;
          continue;
        }

        if (row.existingId) {
          if (duplicatePolicy === 'update') {
            const { error } = await (supabase as any)
              .from('customers')
              .update({
                name: row.name,
                phone: row.normalizedPhone,
                address: row.address || null,
                notes: row.notes || null,
              })
              .eq('id', row.existingId)
              .eq('store_id', row.storeId);
            if (error) throw error;
            updated++;
          } else {
            skipped++;
          }
        } else {
          const { error } = await (supabase as any).from('customers').insert({
            store_id: row.storeId,
            name: row.name,
            phone: row.normalizedPhone,
            address: row.address || null,
            notes: row.notes || null,
          });
          if (error) throw error;
          inserted++;
        }
      }

      const branchCount = branchSummaryList.length;
      toast.success(
        `Import Pelanggan selesai (${branchCount} cabang): ${inserted} kontak baru, ${updated} diperbarui, ${skipped} dilewati.`
      );
      const focusBranch = targetMode === 'single' ? singleBranchId : undefined;
      resetState();
      onOpenChange(false);
      onImported?.(focusBranch);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengimpor data pelanggan');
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
            <FileSpreadsheet className="h-6 w-6 text-blue-600" />
            Import Kontak Pelanggan (Khusus Owner)
          </DialogTitle>
          <DialogDescription>
            Pilih mode tujuan cabang sebelum mengunggah file. Cek duplikat tetap per cabang (
            <code>No. HP + Cabang</code>) sehingga satu nomor bisa terdaftar terpisah di beberapa
            cabang tanpa saling menimpa.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* STEP 1: 3 TARGET IMPORT MODES */}
          <div className="rounded-xl border-2 border-blue-200 bg-blue-50/50 p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-extrabold uppercase tracking-wide text-blue-950 flex items-center gap-1.5">
                <Building2 className="h-4 w-4 text-blue-600" />
                1. Pilih Mode Target Cabang *
              </p>
              {isTargetReady ? (
                <Badge className="bg-blue-700 text-white font-bold">
                  {targetMode === 'single' && selectedSingleBranch
                    ? `Satu Cabang: ${selectedSingleBranch.shortName} (${selectedSingleBranch.code})`
                    : targetMode === 'multi'
                      ? isAllMultiSelected
                        ? `Semua ${availableBranches.length} Cabang`
                        : `${selectedMultiBranches.length} Cabang Terpilih`
                      : 'Baca dari Kolom Cabang di Excel'}
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="border-amber-400 bg-amber-50 text-amber-900 font-bold"
                >
                  Pilih cabang dulu — tombol upload dikunci
                </Badge>
              )}
            </div>

            {/* 3 Mode Switcher Tabs */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setTargetMode('single')}
                className={`min-h-[48px] rounded-xl border-2 px-3 py-2 text-left transition-all flex items-center gap-2 ${
                  targetMode === 'single'
                    ? 'border-blue-600 bg-blue-600 text-white shadow-sm'
                    : 'border-slate-200 bg-white text-slate-800 hover:border-blue-300'
                }`}
              >
                <Building2 className="h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <p className="font-extrabold text-xs sm:text-sm">Satu Cabang</p>
                  <p
                    className={`text-[10px] ${
                      targetMode === 'single' ? 'text-blue-100' : 'text-slate-500'
                    }`}
                  >
                    Pilihan utama (1 cabang spesifik)
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTargetMode('multi')}
                className={`min-h-[48px] rounded-xl border-2 px-3 py-2 text-left transition-all flex items-center gap-2 ${
                  targetMode === 'multi'
                    ? 'border-blue-600 bg-blue-600 text-white shadow-sm'
                    : 'border-slate-200 bg-white text-slate-800 hover:border-blue-300'
                }`}
              >
                <Globe2 className="h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <p className="font-extrabold text-xs sm:text-sm">Beberapa / Semua Cabang</p>
                  <p
                    className={`text-[10px] ${
                      targetMode === 'multi' ? 'text-blue-100' : 'text-slate-500'
                    }`}
                  >
                    Centang beberapa atau semua 4 cabang
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTargetMode('from_excel')}
                className={`min-h-[48px] rounded-xl border-2 px-3 py-2 text-left transition-all flex items-center gap-2 ${
                  targetMode === 'from_excel'
                    ? 'border-blue-600 bg-blue-600 text-white shadow-sm'
                    : 'border-slate-200 bg-white text-slate-800 hover:border-blue-300'
                }`}
              >
                <TableProperties className="h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <p className="font-extrabold text-xs sm:text-sm">Baca Kolom Cabang Excel</p>
                  <p
                    className={`text-[10px] ${
                      targetMode === 'from_excel' ? 'text-blue-100' : 'text-slate-500'
                    }`}
                  >
                    Otomatis per baris (contoh: Pekayon, Caman)
                  </p>
                </div>
              </button>
            </div>

            {/* Mode A: Satu Cabang */}
            {targetMode === 'single' && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                {availableBranches.map((branch) => {
                  const active = singleBranchId === branch.store_id;
                  return (
                    <button
                      key={branch.store_id}
                      type="button"
                      onClick={() => setSingleBranchId(branch.store_id)}
                      className={`min-h-[46px] rounded-xl border-2 px-3 py-2 text-left transition-all ${
                        active
                          ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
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
            )}

            {/* Mode B: Beberapa / Semua Cabang */}
            {targetMode === 'multi' && (
              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700">
                    Centang cabang tujuan penyalinan kontak:
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant={isAllMultiSelected ? 'default' : 'outline'}
                    onClick={toggleSelectAllMultiBranches}
                    className="h-8 text-xs font-extrabold"
                  >
                    <CheckSquare className="h-3.5 w-3.5 mr-1.5" />
                    {isAllMultiSelected ? 'Semua Cabang Dipilih ✓' : 'Pilih Semua Cabang'}
                  </Button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {availableBranches.map((branch) => {
                    const checked = multiBranchIds.includes(branch.store_id);
                    return (
                      <label
                        key={branch.store_id}
                        htmlFor={`multi-cust-branch-${branch.store_id}`}
                        className={`min-h-[46px] rounded-xl border-2 px-3 py-2 flex items-center justify-between gap-2 cursor-pointer transition-all ${
                          checked
                            ? 'border-blue-600 bg-blue-100/80 text-blue-950'
                            : 'border-slate-200 bg-white text-slate-800 hover:border-blue-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Checkbox
                            id={`multi-cust-branch-${branch.store_id}`}
                            checked={checked}
                            onCheckedChange={() => toggleMultiBranch(branch.store_id)}
                          />
                          <span className="font-extrabold text-sm truncate">
                            {branch.shortName}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] font-bold text-slate-600 bg-white/80 px-1.5 py-0.5 rounded">
                          {branch.code}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Mode C: Baca dari Kolom Cabang di Excel */}
            {targetMode === 'from_excel' && (
              <div className="rounded-xl border border-blue-200 bg-white p-3 text-xs text-slate-700 space-y-1">
                <p className="font-bold text-blue-950">
                  Mode Baca Kolom <code>Cabang</code> per Baris Aktif:
                </p>
                <p>
                  Setiap baris pada Excel akan otomatis diarahkan sesuai isi kolom <b>Cabang</b>.
                  Mendukung 1 cabang (<code>Pekayon</code>), beberapa cabang dipisah koma (
                  <code>Pekayon, Caman</code>), atau <code>Semua Cabang</code>. Nama cabang di luar
                  4 cabang resmi akan ditandai <b>error</b>.
                </p>
              </div>
            )}
          </div>

          {/* STEP 2: DOWNLOAD TEMPLATE (5 KOLOM) & UPLOAD FILE */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2">
              <p className="text-xs font-extrabold uppercase text-slate-800">
                2. Download Template Pelanggan (.xlsx)
              </p>
              <p className="text-xs text-slate-600">
                Kolom: <b>Nama Pelanggan</b>, <b>No. HP / WhatsApp</b>, <b>Alamat</b>,{' '}
                <b>Catatan</b> (opsional), dan <b>Cabang</b> (opsional — untuk mode baca per baris).
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => void downloadCustomersImportTemplate()}
                className="h-10 bg-white border-blue-300 text-blue-800 font-bold text-xs"
              >
                <Download className="h-4 w-4 mr-1.5" />
                Download Template Pelanggan (.xlsx)
              </Button>
            </div>

            <div
              className={`rounded-xl border p-3.5 space-y-2 transition-all ${
                isTargetReady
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
                disabled={!isTargetReady || parsing}
                onClick={() => fileInputRef.current?.click()}
                className="h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs disabled:opacity-50"
              >
                <Upload className="h-4 w-4 mr-1.5" />
                {uploadButtonLabel}
              </Button>
              <p className="text-[11px] text-slate-600">
                Normalisasi otomatis: <code>+62 812-3456.7890</code> → <code>081234567890</code>.
                Duplikat dicek ketat per <code>No. HP + Cabang</code>.
              </p>
            </div>
          </div>

          {/* PREVIEW SECTION WITH PER-BRANCH SUMMARY BANNER & PER-ROW CHECKBOXES */}
          {previewRows.length > 0 && (
            <>
              {/* Prominent Per-Branch Target Summary Banner */}
              <div className="rounded-xl border-2 border-blue-600 bg-slate-900 text-white px-4 py-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="h-5 w-5 text-amber-300 shrink-0" />
                    <span className="text-xs font-extrabold uppercase tracking-wide text-blue-200">
                      Ringkasan Target Import Per Cabang (Baris Tercentang)
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {stats.unchecked > 0 && (
                      <Badge className="bg-slate-700 text-slate-200 text-[11px]">
                        {stats.unchecked} tidak dicentang
                      </Badge>
                    )}
                    {stats.invalid > 0 && (
                      <Badge className="bg-rose-600 text-white text-[11px]">
                        {stats.invalid} error
                      </Badge>
                    )}
                  </div>
                </div>

                {branchSummaryList.length > 0 ? (
                  <p className="text-sm font-extrabold leading-relaxed">
                    {branchSummaryList.map((b, i) => (
                      <span key={b.storeId}>
                        {i > 0 && <span className="text-slate-400 mx-1.5">•</span>}
                        <span className="text-white">{b.shortName}:</span>{' '}
                        <span className="text-emerald-300">{b.valid} valid</span>
                        {b.duplicates > 0 && (
                          <span className="text-amber-300"> / {b.duplicates} duplikat</span>
                        )}
                      </span>
                    ))}
                  </p>
                ) : (
                  <p className="text-sm font-bold text-amber-300">
                    Belum ada baris valid yang dicentang untuk diimpor.
                  </p>
                )}
              </div>

              {/* Duplicate Policy & Error Filter Controls */}
              <div className="rounded-xl border bg-slate-50 p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-bold text-slate-700">Duplikat di cabang terkait:</span>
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
                    Perbarui Data (Update)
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
                        : `Lihat Baris Error (${stats.invalid})`}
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

              {/* Preview Table with Per-Row Checkboxes */}
              <div className="rounded-xl border overflow-hidden max-h-72 overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-slate-50">
                      <TableHead className="w-10 text-center">
                        <Checkbox
                          aria-label="Pilih semua baris valid"
                          checked={allSelectableChecked}
                          disabled={selectableRows.length === 0}
                          onCheckedChange={toggleAllSelectableRows}
                        />
                      </TableHead>
                      <TableHead className="text-xs w-14">Baris</TableHead>
                      <TableHead className="text-xs">Nama Pelanggan</TableHead>
                      <TableHead className="text-xs">No. HP (Normalisasi)</TableHead>
                      <TableHead className="text-xs">Cabang Tujuan</TableHead>
                      <TableHead className="text-xs">Status Validasi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {displayedRows.map((row) => {
                      const isChecked = !row.error && !deselectedKeys.has(row.key);
                      return (
                        <TableRow
                          key={row.key}
                          className={
                            row.error
                              ? 'bg-rose-100/80 hover:bg-rose-100'
                              : !isChecked
                                ? 'bg-slate-100/70 opacity-60'
                                : row.existingId
                                  ? 'bg-amber-50/70'
                                  : ''
                          }
                        >
                          <TableCell className="text-center">
                            {row.error ? (
                              <span className="text-rose-600 font-bold text-xs">✕</span>
                            ) : (
                              <Checkbox
                                aria-label={`Pilih baris ${row.rowNum} ${row.storeCode}`}
                                checked={isChecked}
                                onCheckedChange={() => toggleRowSelection(row.key)}
                              />
                            )}
                          </TableCell>
                          <TableCell className="text-xs font-mono text-slate-600">
                            #{row.rowNum}
                          </TableCell>
                          <TableCell className="text-xs font-semibold">
                            {row.name || <span className="text-rose-700 italic">(Kosong)</span>}
                            {row.address && (
                              <span className="block text-[10px] text-slate-500 max-w-[180px] truncate">
                                {row.address}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs font-mono">
                            {row.normalizedPhone || (
                              <span className="text-rose-700">{row.rawPhone || '-'}</span>
                            )}
                            {row.rawPhone &&
                              row.normalizedPhone &&
                              row.rawPhone !== row.normalizedPhone && (
                                <span className="block text-[10px] text-slate-400">
                                  asal: {row.rawPhone}
                                </span>
                              )}
                          </TableCell>
                          <TableCell className="text-xs">
                            {row.storeId ? (
                              <Badge variant="outline" className="font-bold text-[10px]">
                                {row.storeCode} — {row.storeShortName}
                              </Badge>
                            ) : (
                              <span className="text-rose-700 font-mono text-[11px]">
                                {row.branchRaw || '(Kosong)'}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            {row.error ? (
                              <span className="inline-flex items-center gap-1 text-rose-700 font-extrabold">
                                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                                {row.error}
                              </span>
                            ) : !isChecked ? (
                              <Badge variant="outline" className="text-[10px] text-slate-500">
                                Tidak Dicentang (Dilewati)
                              </Badge>
                            ) : row.existingId ? (
                              <Badge className="bg-amber-100 text-amber-900 border border-amber-300 text-[10px]">
                                Duplikat di {row.storeCode} (
                                {duplicatePolicy === 'update' ? 'Akan Update' : 'Akan Skip'})
                              </Badge>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Valid Baru
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              {/* EXTRA CONFIRMATION CHECKBOX WHEN COPYING TO ALL 4 BRANCHES */}
              {targetsAllFourBranches && actionableCount > 0 && (
                <label
                  htmlFor="confirm-all-4-branches-copy"
                  className={`flex items-start gap-3 rounded-xl border-2 p-3.5 cursor-pointer transition-all ${
                    confirmAllBranchesCopy
                      ? 'border-emerald-500 bg-emerald-50/70 text-emerald-950'
                      : 'border-amber-400 bg-amber-50 text-amber-950'
                  }`}
                >
                  <Checkbox
                    id="confirm-all-4-branches-copy"
                    checked={confirmAllBranchesCopy}
                    onCheckedChange={(v) => setConfirmAllBranchesCopy(Boolean(v))}
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <p className="text-xs sm:text-sm font-extrabold">
                      Saya yakin ingin menyalin data kontak terpilih ke seluruh{' '}
                      {availableBranches.length} cabang
                    </p>
                    <p className="text-[11px] opacity-85">
                      Pengaman anti salah salin: Anda juga bisa membatalkan centang baris tertentu
                      di tabel Preview di atas jika hanya sebagian kontak yang ingin disalin.
                    </p>
                  </div>
                </label>
              )}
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
            disabled={!canConfirmImport}
            onClick={() => void handleConfirmImport()}
            className="h-11 bg-blue-600 hover:bg-blue-700 text-white font-extrabold"
          >
            {importing
              ? 'Mengimpor...'
              : `Konfirmasi Import (${actionableCount} Entri Terpilih)`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
