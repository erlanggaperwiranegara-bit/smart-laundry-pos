import type {
  WarehouseBranchStaffOption,
  WarehouseImportPreviewRow,
  WarehouseMasterItem,
  WarehouseTargetRole,
  WarehouseTransactionRow,
} from '@/types/warehouse';
import {
  WAREHOUSE_EDIT_WINDOW_DAYS,
  WAREHOUSE_ITEM_CATEGORIES,
  WAREHOUSE_TARGET_ROLE_LABELS,
} from '@/types/warehouse';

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

function resolveWarehouseItemCategory(raw?: unknown): string {
  const clean = String(raw || '').trim();
  if (!clean) return 'Bahan Kimia';
  const match = WAREHOUSE_ITEM_CATEGORIES.find(
    (c) => c.toLowerCase() === clean.toLowerCase()
  );
  return match || clean;
}

/**
 * Validates raw rows (from Excel, CSV, or Copy-Paste) into a preview list with duplicate & error flags.
 * Supports optional category (default "Bahan Kimia") and unitPrice (default 0).
 */
export function buildMasterItemImportPreview(
  rawRows: Array<{
    rowNumber: number;
    name: string;
    category?: string;
    unit: string;
    unitPriceRaw?: unknown;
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
    const cleanCategory = resolveWarehouseItemCategory(row.category);
    const cleanUnit = String(row.unit || '').trim();
    const unitPrice = parseOptionalNonNegativeNumber(row.unitPriceRaw, 0);
    const minStock = parseOptionalNonNegativeNumber(row.minStockRaw, 0);
    const initialStock = parseOptionalNonNegativeNumber(row.initialStockRaw, 0);

    const errors: string[] = [];
    if (!cleanName) errors.push('Nama barang kosong');
    if (!cleanUnit) errors.push('Satuan kosong');
    if (!Number.isFinite(unitPrice) || unitPrice < 0) errors.push('Harga acuan harus angka >= 0');
    if (!Number.isFinite(minStock) || minStock < 0) errors.push('Stok minimal harus angka >= 0');
    if (!Number.isFinite(initialStock) || initialStock < 0) errors.push('Stok awal harus angka >= 0');

    if (errors.length > 0) {
      preview.push({
        rowNumber: row.rowNumber,
        name: cleanName,
        nameNormalized: normName,
        category: cleanCategory,
        unit: cleanUnit,
        unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0,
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
        category: cleanCategory,
        unit: cleanUnit,
        unitPrice,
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
        category: cleanCategory,
        unit: cleanUnit,
        unitPrice,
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
      category: cleanCategory,
      unit: cleanUnit,
      unitPrice,
      minStock,
      initialStock,
      status: 'valid_new',
    });
  }

  return preview;
}

/**
 * Parses pasted text lines from Excel (tab-separated) or WA/CSV (comma/semicolon/pipe-separated).
 * Supports BOTH:
 * - 6 columns: Nama Barang | Kategori | Satuan | Harga Acuan | Stok Minimal | Stok Awal
 * - 4 columns: Nama Barang | Satuan | Stok Minimal | Stok Awal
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

  const splitCols = (line: string) => {
    const delimiter = line.includes('\t')
      ? '\t'
      : line.includes(';')
        ? ';'
        : line.includes('|')
          ? '|'
          : ',';
    return line.split(delimiter).map((c) => c.trim().replace(/^"|"$/g, ''));
  };

  const firstCols = splitCols(lines[0]);
  const hasHeader = /^nama\s*barang$/i.test(firstCols[0] || '');
  const isSixColFormat = hasHeader
    ? /kategori/i.test(firstCols[1] || '')
    : lines.some((l) => splitCols(l).length >= 5);

  const rawRows: Array<{
    rowNumber: number;
    name: string;
    category?: string;
    unit: string;
    unitPriceRaw?: unknown;
    minStockRaw?: unknown;
    initialStockRaw?: unknown;
  }> = [];

  lines.forEach((line, idx) => {
    if (idx === 0 && hasHeader) return;
    const cols = splitCols(line);
    if (isSixColFormat) {
      rawRows.push({
        rowNumber: idx + 1,
        name: cols[0] || '',
        category: cols[1] || '',
        unit: cols[2] || '',
        unitPriceRaw: cols[3] ?? '',
        minStockRaw: cols[4] ?? '',
        initialStockRaw: cols[5] ?? '',
      });
    } else {
      rawRows.push({
        rowNumber: idx + 1,
        name: cols[0] || '',
        unit: cols[1] || '',
        minStockRaw: cols[2] ?? '',
        initialStockRaw: cols[3] ?? '',
      });
    }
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

  const ExcelJS = (await import('exceljs')).default;
  const buffer = await file.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];

  const rawRows: Array<{
    rowNumber: number;
    name: string;
    category?: string;
    unit: string;
    unitPriceRaw?: unknown;
    minStockRaw?: unknown;
    initialStockRaw?: unknown;
  }> = [];

  let colName = 1;
  let colCategory: number | null = 2;
  let colUnit = 3;
  let colPrice: number | null = 4;
  let colMin = 5;
  let colInit = 6;
  let startRow = 1;

  // Detect header row
  const headerRow = sheet.getRow(1);
  const h1 = String(headerRow.getCell(1).text || headerRow.getCell(1).value || '').trim().toLowerCase();
  if (h1.includes('nama')) {
    startRow = 2;
    colCategory = null;
    colPrice = null;
    headerRow.eachCell((cell, colIdx) => {
      const label = String(cell.text || cell.value || '').trim().toLowerCase();
      if (label.includes('nama')) colName = colIdx;
      else if (label.includes('kategori')) colCategory = colIdx;
      else if (label.includes('satuan') || label.includes('unit')) colUnit = colIdx;
      else if (label.includes('harga') || label.includes('price')) colPrice = colIdx;
      else if (label.includes('minimal') || label.includes('min')) colMin = colIdx;
      else if (label.includes('awal') || label.includes('stok')) colInit = colIdx;
    });
  }

  for (let r = startRow; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const getCellStr = (col: number | null) => {
      if (!col) return '';
      const val = row.getCell(col).value;
      if (val === null || val === undefined) return '';
      if (typeof val === 'object' && 'text' in (val as any)) return String((val as any).text || '');
      if (typeof val === 'object' && 'result' in (val as any)) return String((val as any).result ?? '');
      return String(val);
    };

    const name = getCellStr(colName).trim();
    const category = getCellStr(colCategory).trim();
    const unit = getCellStr(colUnit).trim();
    const unitPriceRaw = getCellStr(colPrice).trim();
    const minStockRaw = getCellStr(colMin).trim();
    const initialStockRaw = getCellStr(colInit).trim();

    if (!name && !unit && !minStockRaw && !initialStockRaw) continue;
    rawRows.push({
      rowNumber: r,
      name,
      category,
      unit,
      unitPriceRaw,
      minStockRaw,
      initialStockRaw,
    });
  }

  return buildMasterItemImportPreview(rawRows, existingItems);
}

/**
 * Generates and downloads the 6-column Master Barang template as .xlsx or .csv.
 */
export async function downloadMasterItemsTemplate(format: 'xlsx' | 'csv' = 'xlsx'): Promise<void> {
  const sampleRows = [
    ['Deterjen Cair Konsentrat', 'Bahan Kimia', 'Jerigen 5L', 85000, 5, 20],
    ['Parfum Sakura Blossom', 'Bahan Kimia', 'Botol 1L', 45000, 4, 10],
    ['Plastik Laundry 50', 'Kemasan', 'Pack', 25000, 10, 0],
    ['Lakban Bening', 'ATK & Admin', 'Roll', 12000, 6, 12],
  ];

  if (format === 'csv') {
    const header = 'Nama Barang,Kategori,Satuan,Harga Acuan,Stok Minimal,Stok Awal';
    const lines = [
      header,
      ...sampleRows.map((r) => `${r[0]},${r[1]},${r[2]},${r[3]},${r[4]},${r[5]}`),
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

  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Master_Barang');
  ws.columns = [
    { header: 'Nama Barang', key: 'name', width: 30 },
    { header: 'Kategori', key: 'category', width: 16 },
    { header: 'Satuan', key: 'unit', width: 14 },
    { header: 'Harga Acuan', key: 'unit_price', width: 15 },
    { header: 'Stok Minimal', key: 'min_stock', width: 14 },
    { header: 'Stok Awal', key: 'initial_stock', width: 13 },
  ];
  ws.getRow(1).font = { bold: true };
  sampleRows.forEach((r) => {
    ws.addRow({
      name: r[0],
      category: r[1],
      unit: r[2],
      unit_price: r[3],
      min_stock: r[4],
      initial_stock: r[5],
    });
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

/* -------------------------------------------------------------------------- */
/* Distribution Target & Branch Receipt Helpers (Null-Safe Backward Compat)   */
/* -------------------------------------------------------------------------- */

export function normalizeWarehouseTargetRole(raw?: string | null): WarehouseTargetRole {
  const upper = String(raw || '')
    .trim()
    .toUpperCase();
  if (upper === 'KASIR' || upper === 'SETRIKA' || upper === 'ALL') {
    return upper;
  }
  return 'ALL';
}

export function formatWarehouseRoleLabel(role?: string | null): string {
  const r = String(role || '')
    .trim()
    .toLowerCase();
  if (r === 'kasir') return 'Kasir';
  if (r === 'setrika' || r === 'operator') return 'Bagian Setrika';
  if (r === 'manager' || r === 'kepala_cabang') return 'Manager';
  if (r === 'owner' || r === 'laundry_owner') return 'Owner';
  if (r === 'delivery') return 'Delivery';
  return r ? r.charAt(0).toUpperCase() + r.slice(1) : '-';
}

/**
 * Filters active branch staff bound to targetStoreId according to existing app_role & can_iron flags:
 * - KASIR: app_role === 'kasir'
 * - SETRIKA: app_role in ('setrika', 'operator') OR (app_role === 'kasir' && can_iron === true)
 * - ALL: all active Kasir & Setrika/Operator staff in targetStoreId
 */
export function filterBranchStaffByTargetRole(
  staffList: WarehouseBranchStaffOption[],
  targetStoreId: string | null | undefined,
  targetRole: WarehouseTargetRole
): WarehouseBranchStaffOption[] {
  if (!targetStoreId) return [];
  return staffList
    .filter((u) => {
      if (u.is_active === false) return false;
      if (u.store_id !== targetStoreId) return false;
      const role = String(u.app_role || '').toLowerCase();
      const isKasir = role === 'kasir';
      const isSetrika = role === 'setrika' || role === 'operator' || (isKasir && Boolean(u.can_iron));
      if (targetRole === 'KASIR') return isKasir;
      if (targetRole === 'SETRIKA') return isSetrika;
      return isKasir || isSetrika;
    })
    .sort((a, b) => (a.full_name || '').localeCompare(b.full_name || ''));
}

/**
 * Formats distribution target label cleanly for both new and legacy rows.
 * Examples:
 * - "Kasir • Fenti"
 * - "Bagian Setrika"
 * - "Semua Staf Cabang"
 */
export function formatWarehouseTargetSummary(
  tx: Pick<
    WarehouseTransactionRow,
    'target_role' | 'target_user_name' | 'receiver_name' | 'status' | 'received_by_name'
  >
): string {
  const roleKey = normalizeWarehouseTargetRole(tx.target_role);
  const roleLabel = WAREHOUSE_TARGET_ROLE_LABELS[roleKey];
  const explicitTargetName = (tx.target_user_name || '').trim();

  if (explicitTargetName) {
    return roleKey === 'ALL'
      ? `Semua Staf Cabang • ${explicitTargetName}`
      : `${roleLabel} • ${explicitTargetName}`;
  }

  // Legacy SHIPPED rows that used old free-text receiver_name as intended recipient
  const legacyReceiver = (tx.receiver_name || '').trim();
  if (
    !tx.target_role &&
    legacyReceiver &&
    tx.status === 'SHIPPED'
  ) {
    return legacyReceiver;
  }

  return roleLabel;
}

/**
 * Resolves actual receiver details for RECEIVED rows with full legacy fallback
 * (falls back to old receiver_name if received_by_name is NULL).
 */
export function resolveWarehouseActualReceiver(
  tx: Pick<
    WarehouseTransactionRow,
    | 'status'
    | 'target_role'
    | 'target_user_id'
    | 'target_user_name'
    | 'received_by_user_id'
    | 'received_by'
    | 'received_by_name'
    | 'received_by_role'
    | 'receiver_name'
    | 'received_note'
    | 'receive_notes'
  >
): {
  receiverName: string | null;
  receiverRoleLabel: string | null;
  receivedNote: string | null;
  isDifferentFromTarget: boolean;
} {
  const note = (tx.received_note || tx.receive_notes || '').trim() || null;
  if (tx.status !== 'RECEIVED') {
    return {
      receiverName: null,
      receiverRoleLabel: null,
      receivedNote: note,
      isDifferentFromTarget: false,
    };
  }

  const receiverName =
    (tx.received_by_name || '').trim() || (tx.receiver_name || '').trim() || null;
  const receiverRoleRaw = (tx.received_by_role || '').trim().toLowerCase();
  const receiverRoleLabel = receiverRoleRaw ? formatWarehouseRoleLabel(receiverRoleRaw) : null;

  let isDifferentFromTarget = false;
  const actualUserId = tx.received_by_user_id || tx.received_by || null;

  if (tx.target_user_id && actualUserId && tx.target_user_id !== actualUserId) {
    isDifferentFromTarget = true;
  } else if (tx.target_role === 'KASIR' && receiverRoleRaw && receiverRoleRaw !== 'kasir') {
    isDifferentFromTarget = true;
  } else if (
    tx.target_role === 'SETRIKA' &&
    receiverRoleRaw &&
    receiverRoleRaw !== 'setrika' &&
    receiverRoleRaw !== 'operator'
  ) {
    isDifferentFromTarget = true;
  }

  return {
    receiverName,
    receiverRoleLabel,
    receivedNote: note,
    isDifferentFromTarget,
  };
}

/**
 * Evaluates whether a SHIPPED distribution should display a visual highlight badge
 * for the currently logged-in branch staff member.
 */
export function evaluateShipmentTargetHighlight(
  tx: Pick<WarehouseTransactionRow, 'target_role' | 'target_user_id'>,
  currentUser: { id?: string | null; appRole?: string | null; canIron?: boolean | null }
): 'user' | 'division' | null {
  if (tx.target_user_id && currentUser.id && tx.target_user_id === currentUser.id) {
    return 'user';
  }
  const role = String(currentUser.appRole || '').toLowerCase();
  const targetRole = normalizeWarehouseTargetRole(tx.target_role);
  if (targetRole === 'KASIR' && role === 'kasir') {
    return 'division';
  }
  if (
    targetRole === 'SETRIKA' &&
    (role === 'setrika' || role === 'operator' || Boolean(currentUser.canIron))
  ) {
    return 'division';
  }
  return null;
}

/**
 * Extracts a human-readable error message from both native `Error` instances
 * and Supabase PostgREST error objects (`{ message, details, hint }`), which are
 * plain objects and therefore fail `err instanceof Error`.
 */
export function extractWarehouseErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (typeof rec.message === 'string' && rec.message.trim()) {
      return rec.message.trim();
    }
    if (typeof rec.details === 'string' && rec.details.trim()) {
      return rec.details.trim();
    }
  }
  if (typeof err === 'string' && err.trim()) {
    return err.trim();
  }
  return fallback;
}
