import type ExcelJS from 'exceljs';
import { getBranchCodeByStore } from '@/types/laundryPro88';

async function loadExcelJS(): Promise<typeof ExcelJS> {
  const mod = await import('exceljs');
  return (mod.default || mod) as typeof ExcelJS;
}

function downloadWorkbookBuffer(buffer: ExcelJS.Buffer, filename: string) {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function styleTemplateHeader(row: ExcelJS.Row, argb = 'FF1D4ED8') {
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });
  row.height = 24;
}

/* -------------------------------------------------------------------------- */
/* Normalizers & Strict Validators                                            */
/* -------------------------------------------------------------------------- */

/**
 * Normalizes Indonesian phone / WhatsApp numbers consistently for display & duplicate checks:
 * - Strips spaces, dashes, dots, parentheses, "+"
 * - Converts leading "62" -> "0" (e.g., "+62 812-3456.7890" -> "081234567890")
 * - Prepends "0" if starts with "8" (e.g., "81234567890" -> "081234567890")
 */
export function normalizeIndonesianPhone(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  // Reject values containing alphabetic letters (e.g. "0812abc")
  if (/[a-zA-Z]/.test(trimmed)) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('620')) return `0${digits.slice(3)}`;
  if (digits.startsWith('62')) return `0${digits.slice(2)}`;
  if (digits.startsWith('8')) return `0${digits}`;
  return digits;
}

/**
 * Validates an Indonesian phone number after normalization.
 * Returns null if valid, or a concise Indonesian error reason.
 */
export function validateIndonesianPhone(raw: string): { normalized: string; error?: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { normalized: '', error: 'No. HP / WhatsApp kosong' };
  }
  if (/[a-zA-Z]/.test(trimmed)) {
    return { normalized: '', error: 'No. HP mengandung huruf / tidak valid' };
  }
  const normalized = normalizeIndonesianPhone(trimmed);
  if (normalized.length < 9) {
    return { normalized, error: 'No. HP tidak valid (< 9 digit)' };
  }
  if (normalized.length > 15) {
    return { normalized, error: 'No. HP terlalu panjang (> 15 digit)' };
  }
  if (!normalized.startsWith('0')) {
    return { normalized, error: 'Format No. HP harus 08... / 628...' };
  }
  return { normalized };
}

/**
 * Strictly parses a price cell and reports clear validation errors for:
 * empty, non-numeric, negative, or zero values.
 */
export function parseStrictPrice(raw: unknown): { value: number; error?: string } {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { value: 0, error: 'Harga bukan angka valid' };
    if (raw < 0) return { value: raw, error: 'Harga tidak boleh negatif' };
    if (raw === 0) return { value: 0, error: 'Harga harus lebih dari 0' };
    return { value: Math.round(raw) };
  }

  const str = String(raw ?? '').trim();
  if (!str) return { value: 0, error: 'Harga kosong' };

  // Strip currency label ("Rp", "IDR") and spaces
  const withoutCurrency = str.replace(/^(rp\.?|idr)\s*/i, '').replace(/\s+/g, '');
  if (!withoutCurrency) return { value: 0, error: 'Harga kosong' };

  // Detect negative sign explicitly
  if (withoutCurrency.startsWith('-')) {
    return { value: -1, error: 'Harga tidak boleh negatif' };
  }

  // Reject any unexpected characters (letters or symbols other than digits, dots, commas)
  if (!/^[\d.,]+$/.test(withoutCurrency)) {
    return { value: 0, error: 'Harga bukan angka valid' };
  }

  // Normalize Indonesian thousand separators (e.g. 15.000 or 15,000) and decimals
  const normalized = withoutCurrency
    .replace(/\.(?=\d{3}(\D|$))/g, '')
    .replace(/,(?=\d{3}(\D|$))/g, '')
    .replace(',', '.');

  const n = Number(normalized);
  if (!Number.isFinite(n)) return { value: 0, error: 'Harga bukan angka valid' };
  if (n < 0) return { value: n, error: 'Harga tidak boleh negatif' };
  if (n === 0) return { value: 0, error: 'Harga harus lebih dari 0' };

  return { value: Math.round(n) };
}

export function parsePriceNumber(raw: unknown): number {
  const { value, error } = parseStrictPrice(raw);
  return error ? 0 : value;
}

export function parseDurationText(raw: string): { value: number; unit: 'hours' | 'days' } {
  const text = String(raw || '').trim().toLowerCase();
  const numMatch = text.match(/(\d+)/);
  const val = numMatch ? Math.max(1, parseInt(numMatch[1], 10)) : 2;
  if (text.includes('jam') || text.includes('hour') || /\d+\s*h\b/.test(text)) {
    return { value: val, unit: 'hours' };
  }
  return { value: val, unit: 'days' };
}

export interface StoreLookupItem {
  store_id: string;
  store_name: string;
}

export function resolveBranchesFromCellStrict(
  rawCell: string,
  stores: StoreLookupItem[]
): { stores: StoreLookupItem[]; error?: string; isAllBranches?: boolean } {
  const text = String(rawCell || '').trim();
  if (!text) {
    return {
      stores: [],
      error: 'Kolom Cabang kosong (isi Pekayon/Caman/Patriot/Setia Mekar atau Semua Cabang)',
    };
  }

  const lower = text.toLowerCase();
  if (
    lower === 'semua cabang' ||
    lower === 'semua' ||
    lower === 'all' ||
    lower === '4 cabang' ||
    lower === 'semua 4 cabang' ||
    lower === '*'
  ) {
    return { stores, isAllBranches: true };
  }

  const parts = text
    .split(/[,;/]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return { stores: [], error: 'Kolom Cabang kosong' };
  }

  const matched: StoreLookupItem[] = [];
  const unknownParts: string[] = [];

  for (const part of parts) {
    const pLower = part.toLowerCase();
    if (pLower === 'semua cabang' || pLower === 'semua' || pLower === 'all') {
      return { stores, isAllBranches: true };
    }

    const found = stores.find((s) => {
      const code = getBranchCodeByStore(s.store_id, s.store_name).toLowerCase();
      const shortName = s.store_name.replace(/^laundry\s*pro\s*88\s*-\s*/i, '').trim().toLowerCase();
      const fullName = s.store_name.trim().toLowerCase();
      return pLower === code || pLower === shortName || pLower === fullName;
    });

    if (found) {
      if (!matched.some((m) => m.store_id === found.store_id)) {
        matched.push(found);
      }
    } else {
      unknownParts.push(part);
    }
  }

  if (unknownParts.length > 0) {
    return {
      stores: [],
      error: `Cabang tidak dikenali: "${unknownParts.join(', ')}" (resmi: Pekayon, Caman, Patriot, Setia Mekar, atau Semua Cabang)`,
    };
  }

  return {
    stores: matched,
    isAllBranches: stores.length > 1 && matched.length === stores.length,
  };
}

export function resolveBranchesFromCell(
  rawCell: string,
  stores: StoreLookupItem[],
  fallbackStoreId: string
): StoreLookupItem[] {
  const text = String(rawCell || '').trim().toLowerCase();
  if (!text) {
    const fb = stores.find((s) => s.store_id === fallbackStoreId) || stores[0];
    return fb ? [fb] : [];
  }
  if (
    text.includes('semua') ||
    text === 'all' ||
    text === '*' ||
    text.includes('4 cabang')
  ) {
    return stores;
  }

  const parts = text
    .split(/[,;/]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const matched: StoreLookupItem[] = [];

  for (const part of parts) {
    const found = stores.find((s) => {
      const code = getBranchCodeByStore(s.store_id, s.store_name).toLowerCase();
      const nameLower = s.store_name.toLowerCase();
      return nameLower.includes(part) || code === part || part.includes(code);
    });
    if (found && !matched.some((m) => m.store_id === found.store_id)) {
      matched.push(found);
    }
  }

  if (matched.length > 0) return matched;
  const fb = stores.find((s) => s.store_id === fallbackStoreId) || stores[0];
  return fb ? [fb] : [];
}

function normalizeHeaderKey(header: string): string {
  return String(header || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function parseCsvText(text: string): Record<string, string>[] {
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = clean.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  // Auto-detect comma vs semicolon (Indonesian Excel CSV often uses semicolon)
  const firstLine = lines[0];
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const sep = semiCount > commaCount ? ';' : ',';

  const splitLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === sep && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitLine(lines[0]).map(normalizeHeaderKey);
  const rows: Record<string, string>[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cells = splitLine(lines[i]);
    if (cells.every((c) => !c.trim())) continue;
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cells[idx] ?? '';
    });
    rows.push(obj);
  }
  return rows;
}

function cellValueToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    const anyVal = val as Record<string, unknown>;
    if (typeof anyVal.text === 'string') return anyVal.text.trim();
    if (Array.isArray(anyVal.richText)) {
      return anyVal.richText.map((r: any) => r?.text || '').join('').trim();
    }
    if (anyVal.result !== undefined) return String(anyVal.result).trim();
  }
  return String(val).trim();
}

/**
 * Parses an uploaded .xlsx or .csv file into normalized header->value objects,
 * optionally preferring named sheets (e.g., ['Layanan_Siap_Import', 'Template_Upload_Minimal']).
 */
export async function parseSpreadsheetFileWithMeta(
  file: File,
  preferredSheetNames?: string[]
): Promise<{ rows: Record<string, string>[]; sheetName: string }> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv') || file.type === 'text/csv') {
    const text = await file.text();
    return { rows: parseCsvText(text), sheetName: 'CSV' };
  }

  const Excel = await loadExcelJS();
  const workbook = new Excel.Workbook();
  const arrayBuffer = await file.arrayBuffer();
  await workbook.xlsx.load(arrayBuffer);

  let sheet: ExcelJS.Worksheet | undefined;
  if (preferredSheetNames && preferredSheetNames.length > 0) {
    for (const wanted of preferredSheetNames) {
      const targetNorm = wanted.trim().toLowerCase();
      const found = workbook.worksheets.find(
        (ws) => ws.name.trim().toLowerCase() === targetNorm
      );
      if (found) {
        sheet = found;
        break;
      }
    }
  }
  if (!sheet) {
    sheet = workbook.worksheets[0];
  }
  if (!sheet) return { rows: [], sheetName: '' };

  const headers: string[] = [];
  const headerRow = sheet.getRow(1);
  headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    headers[colNumber] = normalizeHeaderKey(cellValueToString(cell.value));
  });

  const rows: Record<string, string>[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const obj: Record<string, string> = {};
    let hasAnyValue = false;
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const key = headers[colNumber];
      if (!key) return;
      const str = cellValueToString(cell.value);
      if (str) hasAnyValue = true;
      obj[key] = str;
    });
    if (hasAnyValue) rows.push(obj);
  });

  return { rows, sheetName: sheet.name };
}

/**
 * Parses an uploaded .xlsx or .csv file into an array of normalized header->value objects.
 */
export async function parseSpreadsheetFile(
  file: File,
  preferredSheetNames?: string[]
): Promise<Record<string, string>[]> {
  const { rows } = await parseSpreadsheetFileWithMeta(file, preferredSheetNames);
  return rows;
}

export function pickRowField(row: Record<string, string>, aliases: string[]): string {
  for (const alias of aliases) {
    const norm = normalizeHeaderKey(alias);
    if (row[norm] !== undefined && row[norm] !== '') return row[norm];
  }
  const keys = Object.keys(row);
  for (const alias of aliases) {
    const norm = normalizeHeaderKey(alias);
    const matchedKey = keys.find((k) => k.includes(norm) || norm.includes(k));
    if (matchedKey && row[matchedKey]) return row[matchedKey];
  }
  return '';
}

/* -------------------------------------------------------------------------- */
/* Downloadable Simplified Per-Branch Excel Templates (.xlsx — NO Cabang col) */
/* -------------------------------------------------------------------------- */

export async function downloadServicesImportTemplate(): Promise<void> {
  const Excel = await loadExcelJS();
  const wb = new Excel.Workbook();
  const ws = wb.addWorksheet('Template Layanan');

  ws.columns = [
    { header: 'Nama Layanan', key: 'name', width: 28 },
    { header: 'Kategori', key: 'category', width: 16 },
    { header: 'Harga', key: 'price', width: 14 },
    { header: 'Satuan', key: 'unit', width: 12 },
    { header: 'Estimasi Durasi', key: 'duration', width: 18 },
    { header: 'Deskripsi', key: 'description', width: 40 },
  ];
  styleTemplateHeader(ws.getRow(1));

  ws.addRow({
    name: 'Cuci Lipat Ekonomis',
    category: 'Kiloan',
    price: 6000,
    unit: 'kg',
    duration: '2 hari',
    description: 'Cuci bersih, pengeringan, lipat rapi tanpa setrika',
  });
  ws.addRow({
    name: 'Cuci Kilat 4 Jam',
    category: 'Kiloan',
    price: 16000,
    unit: 'kg',
    duration: '4 jam',
    description: 'Layanan super cepat selesai 4 jam',
  });
  ws.addRow({
    name: 'Satuan - Boneka Besar',
    category: 'Satuan',
    price: 30000,
    unit: 'pcs',
    duration: '3 hari',
    description: 'Deep clean boneka ukuran besar & anti tungau',
  });

  const buffer = await wb.xlsx.writeBuffer();
  downloadWorkbookBuffer(buffer, 'template-import-layanan-laundrypro88.xlsx');
}

export async function downloadCustomersImportTemplate(): Promise<void> {
  const Excel = await loadExcelJS();
  const wb = new Excel.Workbook();
  const ws = wb.addWorksheet('Template Pelanggan');

  ws.columns = [
    { header: 'Nama Pelanggan', key: 'name', width: 26 },
    { header: 'No. HP / WhatsApp', key: 'phone', width: 22 },
    { header: 'Alamat', key: 'address', width: 40 },
    { header: 'Catatan', key: 'notes', width: 30 },
    { header: 'Cabang', key: 'branch', width: 24 },
  ];
  styleTemplateHeader(ws.getRow(1));

  ws.addRow({
    name: 'Ibu Dewi Kartika',
    phone: '0812-3456-7890',
    address: 'Perum Taman Galaxy Blok A5 No. 12',
    notes: 'Suka parfum Sakura Blossom',
    branch: 'Pekayon',
  });
  ws.addRow({
    name: 'Pak Hendro Santoso',
    phone: '+62 813 9876 5432',
    address: 'Jl. Caman Raya No. 45',
    notes: 'Sering cuci di 2 cabang',
    branch: 'Pekayon, Caman',
  });
  ws.addRow({
    name: 'Ibu Ratna Member VIP',
    phone: '6285611119999',
    address: 'Bekasi Selatan & Tambun',
    notes: 'Member VIP seluruh cabang',
    branch: 'Semua Cabang',
  });

  const buffer = await wb.xlsx.writeBuffer();
  downloadWorkbookBuffer(buffer, 'template-import-pelanggan-laundrypro88.xlsx');
}

/* -------------------------------------------------------------------------- */
/* Export Failed Rows (.xlsx) for Easy Correction                             */
/* -------------------------------------------------------------------------- */

export async function downloadFailedCustomersExcel(
  rows: Array<{
    rowNum: number;
    name: string;
    rawPhone: string;
    address: string;
    notes: string;
    branchRaw?: string;
    error: string;
  }>,
  branchLabel: string
): Promise<void> {
  const Excel = await loadExcelJS();
  const wb = new Excel.Workbook();
  const ws = wb.addWorksheet('Baris Gagal Pelanggan');

  ws.columns = [
    { header: 'Baris Excel', key: 'rowNum', width: 12 },
    { header: 'Nama Pelanggan', key: 'name', width: 26 },
    { header: 'No. HP / WhatsApp', key: 'rawPhone', width: 22 },
    { header: 'Alamat', key: 'address', width: 34 },
    { header: 'Catatan', key: 'notes', width: 24 },
    { header: 'Cabang', key: 'branchRaw', width: 20 },
    { header: 'Alasan Error', key: 'error', width: 38 },
  ];
  styleTemplateHeader(ws.getRow(1), 'FFDC2626');

  rows.forEach((r) => {
    const added = ws.addRow({ ...r, branchRaw: r.branchRaw || '' });
    added.getCell('error').font = { bold: true, color: { argb: 'FFDC2626' } };
  });

  const slug = branchLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const buffer = await wb.xlsx.writeBuffer();
  downloadWorkbookBuffer(buffer, `baris-error-pelanggan-${slug}.xlsx`);
}

export async function downloadFailedServicesExcel(
  rows: Array<{
    rowNum: number;
    name: string;
    categoryLabel: string;
    rawPrice: string;
    unitLabel: string;
    durationText: string;
    description: string;
    error: string;
  }>,
  branchLabel: string
): Promise<void> {
  const Excel = await loadExcelJS();
  const wb = new Excel.Workbook();
  const ws = wb.addWorksheet('Baris Gagal Layanan');

  ws.columns = [
    { header: 'Baris Excel', key: 'rowNum', width: 12 },
    { header: 'Nama Layanan', key: 'name', width: 28 },
    { header: 'Kategori', key: 'categoryLabel', width: 14 },
    { header: 'Harga', key: 'rawPrice', width: 16 },
    { header: 'Satuan', key: 'unitLabel', width: 12 },
    { header: 'Estimasi Durasi', key: 'durationText', width: 16 },
    { header: 'Deskripsi', key: 'description', width: 34 },
    { header: 'Alasan Error', key: 'error', width: 34 },
  ];
  styleTemplateHeader(ws.getRow(1), 'FFDC2626');

  rows.forEach((r) => {
    const added = ws.addRow(r);
    added.getCell('error').font = { bold: true, color: { argb: 'FFDC2626' } };
  });

  const slug = branchLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const buffer = await wb.xlsx.writeBuffer();
  downloadWorkbookBuffer(buffer, `baris-error-layanan-${slug}.xlsx`);
}
