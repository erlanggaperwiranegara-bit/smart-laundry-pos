import ExcelJS from 'exceljs';
import type {
  WarehouseImportPreviewRow,
  WarehouseMasterItem,
  WarehouseTransactionRow,
} from '@/types/warehouse';
import { WAREHOUSE_EDIT_WINDOW_DAYS } from '@/types/warehouse';

const ID_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

/**
 * Normalizes a warehouse item name for uniqueness matching:
 * lowercase + trim + collapse internal whitespace.
 */
export function normalizeWarehouseItemName(name: string): string {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Formats a YYYY-MM-DD or ISO date string into consistent Indonesian display format: "22 Des 2026".
 */
export function formatDateIndoShort(dateStr?: string | null): string {
  if (!dateStr) return '-';
  const match = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const yyyy = Number(match[1]);
    const mm = Number(match[2]) - 1;
    const dd = String(Number(match[3])).padStart(2, '0');
    const mon = ID_MONTHS_SHORT[mm] || 'Jan';
    return `${dd} ${mon} ${yyyy}`;
  }
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  const shifted = new Date(d.getTime() + 7 * 3600 * 1000);
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  const mon = ID_MONTHS_SHORT[shifted.getUTCMonth()] || 'Jan';
  return `${dd} ${mon} ${shifted.getUTCFullYear()}`;
}

export function formatDateTimeIndoShort(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  const shifted = new Date(d.getTime() + 7 * 3600 * 1000);
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  const mon = ID_MONTHS_SHORT[shifted.getUTCMonth()] || 'Jan';
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mi = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${dd} ${mon} ${shifted.getUTCFullYear()}, ${hh}.${mi}`;
}

export function formatQtyNumber(n: number | string | null | undefined): string {
  const num = Number(n ?? 0);
  if (!Number.isFinite(num)) return '0';
  return Number.isInteger(num) ? String(num) : num.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

export function isMasterItemLowStock(item: Pick<WarehouseMasterItem, 'current_stock' | 'min_stock'>): boolean {
  return Number(item.current_stock ?? 0) <= Number(item.min_stock ?? 0);
}

/**
 * Checks whether an Owner may perform "Edit Terbatas" on a transaction (not VOIDED/VOID_REVERSAL & within N days).
 */
export function canOwnerEditWarehouseTx(
  tx: Pick<WarehouseTransactionRow, 'status' | 'journal_type' | 'created_at'>,
  isOwner: boolean,
  windowDays: number = WAREHOUSE_EDIT_WINDOW_DAYS,
  now: Date = new Date()
): boolean {
  if (!isOwner) return false;
  if (tx.status === 'VOIDED' || tx.journal_type === 'VOID_REVERSAL') return false;
  const created = new Date(tx.created_at);
  if (Number.isNaN(created.getTime())) return false;
  const diffMs = now.getTime() - created.getTime();
  return diffMs <= Math.max(1, windowDays) * 24 * 3600 * 1000;
}

/**
 * Computes clean KPI metrics excluding VOIDED, VOID_REVERSAL, and ADJUST from supplier/distribution counts.
 */
export function computeWarehouseKpiMetrics(params: {
  masterItems: WarehouseMasterItem[];
  transactions: WarehouseTransactionRow[];
  matchesPeriod: (txDate: string) => boolean;
}): {
  activeItemsCount: number;
  lowStockCount: number;
  supplierInCount: number;
  supplierInTotalQty: number;
  branchOutCount: number;
  branchOutTotalQty: number;
  pendingReceiptCount: number;
  adjustCount: number;
} {
  const activeItems = params.masterItems.filter((m) => m.is_active);
  const lowStockCount = activeItems.filter((m) => isMasterItemLowStock(m)).length;

  let supplierInCount = 0;
  let supplierInTotalQty = 0;
  let branchOutCount = 0;
  let branchOutTotalQty = 0;
  let pendingReceiptCount = 0;
  let adjustCount = 0;

  for (const tx of params.transactions) {
    if (tx.status === 'VOIDED') continue;
    if (tx.journal_type === 'VOID_REVERSAL') continue;

    if (tx.journal_type === 'OUT' && tx.status === 'SHIPPED') {
      pendingReceiptCount += 1;
    }

    if (!params.matchesPeriod(tx.tx_date)) continue;

    const qty = Number(tx.quantity || 0);
    if (tx.journal_type === 'IN') {
      supplierInCount += 1;
      supplierInTotalQty += qty;
    } else if (tx.journal_type === 'OUT') {
      branchOutCount += 1;
      branchOutTotalQty += qty;
    } else if (tx.journal_type === 'ADJUST') {
      adjustCount += 1;
    }
  }

  return {
    activeItemsCount: activeItems.length,
    lowStockCount,
    supplierInCount,
    supplierInTotalQty,
    branchOutCount,
    branchOutTotalQty,
    pendingReceiptCount,
    adjustCount,
  };
}

/**
 * Parses raw numeric cell strings safely (handles blank -> defaultVal, commas, invalid text -> NaN).
 */
function parseOptionalNonNegativeNumber(raw: unknown, defaultVal = 0): number {
  if (raw === null || raw === undefined) return defaultVal;
  const s = String(raw).trim();
  if (s === '') return defaultVal;
  const cleaned = s.replace(/,/g, '.');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : Number.NaN;
}

/**
 * Validates raw rows (from Excel, CSV, or Copy-Paste) into a preview list with duplicate & error flags.
 */
export function buildMasterItemImportPreview(
  rawRows: Array<{
    rowNumber: number;
    name: string;
    unit: string;
    minStockRaw?: unknown;
    initialStockRaw?: unknown;
  }>,
  existingItems: WarehouseMasterItem[]
): WarehouseImportPreviewRow[] {
  const existingMap = new Map<string, WarehouseMasterItem>();
  for (const item of existingItems) {
    existingMap.set(item.name_normalized || normalizeWarehouseItemName(item.name), item);
  }

  const seenInFile = new Set<string>();
  const preview: WarehouseImportPreviewRow[] = [];

  for (const row of rawRows) {
    const cleanName = String(row.name || '')
      .trim()
      .replace(/\s+/g, ' ');
    const normName = normalizeWarehouseItemName(cleanName);
    const cleanUnit = String(row.unit || '').trim();
    const minStock = parseOptionalNonNegativeNumber(row.minStockRaw, 0);
    const initialStock = parseOptionalNonNegativeNumber(row.initialStockRaw, 0);

    const errors: string[] = [];
    if (!cleanName) errors.push('Nama barang kosong');
    if (!cleanUnit) errors.push('Satuan kosong');
    if (!Number.isFinite(minStock) || minStock < 0) errors.push('Stok minimal harus angka >= 0');
    if (!Number.isFinite(initialStock) || initialStock < 0) errors.push('Stok awal harus angka >= 0');

    if (errors.length > 0) {
      preview.push({
        rowNumber: row.rowNumber,
        name: cleanName,
        nameNormalized: normName,
        unit: cleanUnit,
        minStock: Number.isFinite(minStock) ? minStock : 0,
        initialStock: Number.isFinite(initialStock) ? initialStock : 0,
        status: 'invalid',
        errorReason: errors.join('; '),
      });
      continue;
    }

    if (seenInFile.has(normName)) {
      preview.push({
        rowNumber: row.rowNumber,
        name: cleanName,
        nameNormalized: normName,
        unit: cleanUnit,
        minStock,
        initialStock,
        status: 'duplicate_file',
        errorReason: 'Duplikat di dalam file / daftar tempel ini',
      });
      continue;
    }
    seenInFile.add(normName);

    const existing = existingMap.get(normName);
    if (existing) {
      preview.push({
        rowNumber: row.rowNumber,
        name: cleanName,
        nameNormalized: normName,
        unit: cleanUnit,
        minStock,
        initialStock,
        status: 'duplicate_db',
        existingItem: existing,
        errorReason: `Sudah terdaftar (stok berjalan: ${formatQtyNumber(existing.current_stock)} ${existing.unit} — tidak akan ditimpa)`,
      });
      continue;
    }

    preview.push({
      rowNumber: row.rowNumber,
      name: cleanName,
      nameNormalized: normName,
      unit: cleanUnit,
      minStock,
      initialStock,
      status: 'valid_new',
    });
  }

  return preview;
}

/**
 * Parses pasted text lines from Excel (tab-separated) or WA/CSV (comma/semicolon/pipe-separated).
 * Format per line: Nama Barang | Satuan | Stok Minimal (opsional) | Stok Awal (opsional)
 */
export function parsePastedMasterItemsText(
  rawText: string,
  existingItems: WarehouseMasterItem[]
): WarehouseImportPreviewRow[] {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) return [];

  const rawRows: Array<{
    rowNumber: number;
    name: string;
    unit: string;
    minStockRaw?: unknown;
    initialStockRaw?: unknown;
  }> = [];

  lines.forEach((line, idx) => {
    const delimiter = line.includes('\t')
      ? '\t'
      : line.includes(';')
        ? ';'
        : line.includes('|')
          ? '|'
          : ',';
    const cols = line.split(delimiter).map((c) => c.trim().replace(/^"|"$/g, ''));

    // Skip header row automatically if pasted from spreadsheet
    if (
      idx === 0 &&
      /^nama\s*barang$/i.test(cols[0] || '') &&
      /^satuan$/i.test(cols[1] || '')
    ) {
      return;
    }

    rawRows.push({
      rowNumber: idx + 1,
      name: cols[0] || '',
      unit: cols[1] || '',
      minStockRaw: cols[2] ?? '',
      initialStockRaw: cols[3] ?? '',
    });
  });

  return buildMasterItemImportPreview(rawRows, existingItems);
}

/**
 * Parses an uploaded .xlsx or .csv file into Master Item import preview rows.
 */
export async function parseMasterItemsFile(
  file: File,
  existingItems: WarehouseMasterItem[]
): Promise<WarehouseImportPreviewRow[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = await file.text();
    return parsePastedMasterItemsText(text, existingItems);
  }

  const buffer = await file.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];

  const rawRows: Array<{
    rowNumber: number;
    name: string;
    unit: string;
    minStockRaw?: unknown;
    initialStockRaw?: unknown;
  }> = [];

  let colName = 1;
  let colUnit = 2;
  let colMin = 3;
  let colInit = 4;
  let startRow = 1;

  // Detect header row
  const headerRow = sheet.getRow(1);
  const h1 = String(headerRow.getCell(1).text || headerRow.getCell(1).value || '').trim().toLowerCase();
  if (h1.includes('nama')) {
    startRow = 2;
    headerRow.eachCell((cell, colIdx) => {
      const label = String(cell.text || cell.value || '').trim().toLowerCase();
      if (label.includes('nama')) colName = colIdx;
      else if (label.includes('satuan') || label.includes('unit')) colUnit = colIdx;
      else if (label.includes('minimal') || label.includes('min')) colMin = colIdx;
      else if (label.includes('awal') || label.includes('stok')) colInit = colIdx;
    });
  }

  for (let r = startRow; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const getCellStr = (col: number) => {
      const val = row.getCell(col).value;
      if (val === null || val === undefined) return '';
      if (typeof val === 'object' && 'text' in (val as any)) return String((val as any).text || '');
      if (typeof val === 'object' && 'result' in (val as any)) return String((val as any).result ?? '');
      return String(val);
    };

    const name = getCellStr(colName).trim();
    const unit = getCellStr(colUnit).trim();
    const minStockRaw = getCellStr(colMin).trim();
    const initialStockRaw = getCellStr(colInit).trim();

    if (!name && !unit && !minStockRaw && !initialStockRaw) continue;
    rawRows.push({
      rowNumber: r,
      name,
      unit,
      minStockRaw,
      initialStockRaw,
    });
  }

  return buildMasterItemImportPreview(rawRows, existingItems);
}

/**
 * Generates and downloads the Master Barang template as .xlsx or .csv.
 */
export async function downloadMasterItemsTemplate(format: 'xlsx' | 'csv' = 'xlsx'): Promise<void> {
  const sampleRows = [
    ['Deterjen Cair Konsentrat', 'Jerigen 5L', 5, 20],
    ['Parfum Sakura Blossom', 'Botol 1L', 4, 10],
    ['Plastik Laundry 50', 'Pack', 10, 0],
    ['Lakban Bening', 'Roll', 6, 12],
  ];

  if (format === 'csv') {
    const header = 'Nama Barang,Satuan,Stok Minimal,Stok Awal';
    const lines = [
      header,
      ...sampleRows.map((r) => `${r[0]},${r[1]},${r[2]},${r[3]}`),
    ].join('\n');
    const blob = new Blob(['\uFEFF' + lines], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Template_Master_Barang_Gudang_LP88.csv';
    a.click();
    URL.revokeObjectURL(url);
    return;
  }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Master_Barang');
  ws.columns = [
    { header: 'Nama Barang', key: 'name', width: 32 },
    { header: 'Satuan', key: 'unit', width: 16 },
    { header: 'Stok Minimal', key: 'min_stock', width: 15 },
    { header: 'Stok Awal', key: 'initial_stock', width: 14 },
  ];
  ws.getRow(1).font = { bold: true };
  sampleRows.forEach((r) => {
    ws.addRow({ name: r[0], unit: r[1], min_stock: r[2], initial_stock: r[3] });
  });

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Template_Master_Barang_Gudang_LP88.xlsx';
  a.click();
  URL.revokeObjectURL(url);
}
