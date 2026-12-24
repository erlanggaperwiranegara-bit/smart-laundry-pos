import type {
  FixedExpenseTemplateRow,
  MonthlyPnlOverrideRow,
  PnlLineKey,
  PnlTaxMode,
  UnifiedExpenseRow,
  WarehouseTransactionRow,
} from '@/types/warehouse';

export interface UnifiedExpenseSummary {
  /** Total Uang Keluar Riil (Cash Out) = OPEX (Laci + Pusat) + Belanja Shopee/Supplier + Biaya Tetap */
  totalCashOut: number;
  opexTotal: number;
  opexLaciKasir: number;
  opexPusatTransfer: number;
  warehousePurchaseTotal: number;
  fixedCostTotal: number;
  /** Nilai Barang Keluar Gudang (COGS) = sum(qty * unit_price_snapshot) for non-VOIDED OUT */
  warehouseOutCogsTotal: number;
  /** Total Biaya Operasional per Cabang = COGS Gudang + OPEX Cabang + Biaya Tetap Cabang (no double-count with Shopee) */
  totalBranchOperationalCost: number;
  /** Selisih Belanja Gudang/Shopee vs Barang Keluar Gudang = Perubahan Nilai Stok Gudang Pusat */
  centralWarehouseInventoryDelta: number;
  /** Info arsip terpisah bila ada catatan pengeluaran lama bertag [KASBON] / category=kasbon (TIDAK masuk OPEX) */
  legacyKasbonArchiveTotal: number;
  byCategory: Array<{
    category: string;
    laciKasir: number;
    pusatShopee: number;
    total: number;
    count: number;
  }>;
}

export function resolveExpenseFundingChannel(exp: Pick<UnifiedExpenseRow, 'funding_channel' | 'funding_source'>): 'LACI_KASIR' | 'PUSAT_TRANSFER' | 'SHOPEE' {
  if (exp.funding_channel === 'SHOPEE') return 'SHOPEE';
  if (exp.funding_channel === 'PUSAT_TRANSFER') return 'PUSAT_TRANSFER';
  if (exp.funding_channel === 'LACI_KASIR') return 'LACI_KASIR';
  return exp.funding_source === 'owner_transfer' ? 'PUSAT_TRANSFER' : 'LACI_KASIR';
}

export function resolveCanonicalOpexCategory(exp: Pick<UnifiedExpenseRow, 'opex_category' | 'category' | 'custom_category' | 'description'>): string {
  const explicit = (exp.opex_category || '').trim();
  if (explicit) return explicit;
  switch (exp.category) {
    case 'gas':
      return 'Gas LPG';
    case 'electricity':
      return 'Token Listrik';
    case 'maintenance':
      return 'Servis / Perawatan';
    case 'kasbon':
      return 'Kasbon';
    case 'detergent':
      return 'Bahan Kimia';
    case 'plastic':
      return 'Kemasan';
    default: {
      const text = `${exp.custom_category || ''} ${exp.description || ''}`.toLowerCase();
      if (text.includes('galon') || text.includes('air')) return 'Air / Galon';
      if (text.includes('wifi') || text.includes('internet')) return 'WiFi / Internet';
      if (text.includes('gaji')) return 'Total Gaji Cabang';
      if (text.includes('sewa')) return 'Sewa Ruko';
      if (text.includes('sampah') || text.includes('keamanan') || text.includes('iuran')) {
        return 'Iuran Sampah / Keamanan';
      }
      return (exp.custom_category || '').trim() || 'Lainnya';
    }
  }
}

export function isLegacyKasbonExpense(
  exp: Pick<UnifiedExpenseRow, 'category' | 'opex_category' | 'custom_category' | 'description'>
): boolean {
  if (exp.category === 'kasbon') return true;
  if ((exp.opex_category || '').trim().toLowerCase() === 'kasbon') return true;
  if (/^\s*\[kasbon\]/i.test(exp.description || '')) return true;
  if (/^\s*\[kasbon\]/i.test(exp.custom_category || '')) return true;
  return false;
}

/**
 * Computes Unified Expense metrics strictly free of double counting:
 * - Cash Out = OPEX + Warehouse Purchases (Shopee/Supplier) + Fixed Costs
 * - Branch Operational Cost = Warehouse OUT COGS (unit_price_snapshot) + OPEX + Fixed Costs
 * - Central Warehouse Stock Value Delta = Warehouse Purchases - Warehouse OUT COGS
 * - Strictly excludes legacy [KASBON] / category='kasbon' entries from OPEX (tracked separately as archive info).
 */
export function computeUnifiedExpenseMetrics(params: {
  expenses: UnifiedExpenseRow[];
  warehouseOutTransactions: WarehouseTransactionRow[];
  selectedStoreId: string; // 'ALL' or store UUID
}): UnifiedExpenseSummary {
  const isAll = params.selectedStoreId === 'ALL';

  const activeExpenses = params.expenses.filter((e) => e.status !== 'VOIDED');

  let opexLaciKasir = 0;
  let opexPusatTransfer = 0;
  let warehousePurchaseTotal = 0;
  let fixedCostTotal = 0;
  let legacyKasbonArchiveTotal = 0;

  const categoryMap = new Map<
    string,
    { category: string; laciKasir: number; pusatShopee: number; total: number; count: number }
  >();

  for (const exp of activeExpenses) {
    const group = exp.expense_group || 'OPEX';
    const amt = Number(exp.amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) continue;

    // For branch-specific view, exclude central warehouse Shopee purchases from branch OPEX,
    // while in 'ALL' view include them in Total Cash Out & Inventory Delta.
    if (!isAll) {
      if (group === 'WAREHOUSE_PURCHASE' && exp.is_central_warehouse) continue;
      if (exp.store_id !== params.selectedStoreId) continue;
    }

    // Kasbon is employee receivable, NEVER OPEX
    if (isLegacyKasbonExpense(exp)) {
      legacyKasbonArchiveTotal += amt;
      continue;
    }

    const channel = resolveExpenseFundingChannel(exp);
    const catLabel = resolveCanonicalOpexCategory(exp);

    if (group === 'WAREHOUSE_PURCHASE') {
      warehousePurchaseTotal += amt;
    } else if (group === 'FIXED_COST') {
      fixedCostTotal += amt;
    } else {
      if (channel === 'LACI_KASIR') {
        opexLaciKasir += amt;
      } else {
        opexPusatTransfer += amt;
      }
    }

    const existing = categoryMap.get(catLabel) || {
      category: catLabel,
      laciKasir: 0,
      pusatShopee: 0,
      total: 0,
      count: 0,
    };
    if (channel === 'LACI_KASIR') {
      existing.laciKasir += amt;
    } else {
      existing.pusatShopee += amt;
    }
    existing.total += amt;
    existing.count += 1;
    categoryMap.set(catLabel, existing);
  }

  let warehouseOutCogsTotal = 0;
  for (const tx of params.warehouseOutTransactions) {
    if (tx.status === 'VOIDED') continue;
    if (tx.journal_type !== 'OUT') continue;
    if (!isAll && tx.target_store_id !== params.selectedStoreId) continue;
    const qty = Number(tx.quantity || 0);
    const price = Number(tx.unit_price_snapshot ?? 0);
    if (Number.isFinite(qty) && Number.isFinite(price)) {
      warehouseOutCogsTotal += qty * price;
    }
  }

  const opexTotal = opexLaciKasir + opexPusatTransfer;
  const totalCashOut = opexTotal + warehousePurchaseTotal + fixedCostTotal;
  const totalBranchOperationalCost = warehouseOutCogsTotal + opexTotal + fixedCostTotal;
  const centralWarehouseInventoryDelta = warehousePurchaseTotal - warehouseOutCogsTotal;

  const byCategory = Array.from(categoryMap.values()).sort((a, b) => b.total - a.total);

  return {
    totalCashOut,
    opexTotal,
    opexLaciKasir,
    opexPusatTransfer,
    warehousePurchaseTotal,
    fixedCostTotal,
    warehouseOutCogsTotal,
    totalBranchOperationalCost,
    centralWarehouseInventoryDelta,
    legacyKasbonArchiveTotal,
    byCategory,
  };
}

export interface PnlRowComputed {
  key: PnlLineKey | 'gross_profit' | 'total_opex' | 'ebit' | 'ebt' | 'net_profit';
  label: string;
  isDeduction?: boolean;
  isSubtotal?: boolean;
  isFinalNet?: boolean;
  isIndented?: boolean;
  editable: boolean;
  autoAmount: number;
  effectiveAmount: number;
  isManual: boolean;
  note: string;
  defaultNote: string;
  marginPct?: number | null;
  taxMode?: PnlTaxMode;
  taxRate?: number;
}

export interface ComputedIncomeStatement {
  rows: PnlRowComputed[];
  revenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPct: number | null;
  totalOpex: number;
  ebit: number;
  operatingMarginPct: number | null;
  bankInterest: number;
  ebt: number;
  taxAmount: number;
  netProfit: number;
  netMarginPct: number | null;
}

export function formatMarginLabel(label: string, pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return `${label}: -`;
  return `${label}: ${pct.toFixed(1).replace('.', ',')}%`;
}

export function formatAccountingRp(amount: number, showAsDeduction = false): string {
  const num = Math.round(Number(amount || 0));
  if (num === 0) return '0';
  const absFormatted = Math.abs(num).toLocaleString('id-ID');
  if (num < 0 || (showAsDeduction && num > 0)) {
    return `(${absFormatted})`;
  }
  return absFormatted;
}

const UTILITY_CATEGORIES = new Set([
  'Token Listrik',
  'Gas LPG',
  'Air / Galon',
  'WiFi / Internet',
  'Iuran Sampah / Keamanan',
]);

/**
 * Automatically aggregates POS revenue, Warehouse COGS (unit_price_snapshot),
 * OPEX buckets, and Fixed Costs, then overlays non-destructive monthly_pnl_overrides.
 */
export function computeIncomeStatement(params: {
  salesRevenueAuto: number;
  warehouseOutTransactions: WarehouseTransactionRow[];
  expenses: UnifiedExpenseRow[];
  overrides: MonthlyPnlOverrideRow[];
  selectedStoreId: string; // 'ALL' or store UUID
}): ComputedIncomeStatement {
  const isAll = params.selectedStoreId === 'ALL';

  // 1. Auto COGS from Warehouse OUT (unit_price_snapshot, non-VOIDED)
  let autoCogs = 0;
  for (const tx of params.warehouseOutTransactions) {
    if (tx.status === 'VOIDED' || tx.journal_type !== 'OUT') continue;
    if (!isAll && tx.target_store_id !== params.selectedStoreId) continue;
    autoCogs += Number(tx.quantity || 0) * Number(tx.unit_price_snapshot ?? 0);
  }

  // 2. Auto OPEX & Fixed Costs (strictly excludes WAREHOUSE_PURCHASE so no double-counting with COGS!)
  let autoSalary = 0;
  let autoRent = 0;
  let autoUtilities = 0;
  let autoMaintenanceOther = 0;

  for (const exp of params.expenses) {
    if (exp.status === 'VOIDED') continue;
    if (isLegacyKasbonExpense(exp)) continue;
    const group = exp.expense_group || 'OPEX';
    if (group === 'WAREHOUSE_PURCHASE') continue;
    if (!isAll && exp.store_id !== params.selectedStoreId) continue;

    const amt = Number(exp.amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) continue;

    const cat = resolveCanonicalOpexCategory(exp);
    if (group === 'FIXED_COST' || cat === 'Sewa Ruko') {
      autoRent += amt;
    } else if (cat === 'Total Gaji Cabang') {
      autoSalary += amt;
    } else if (UTILITY_CATEGORIES.has(cat)) {
      autoUtilities += amt;
    } else {
      autoMaintenanceOther += amt;
    }
  }

  const overrideMap = new Map<string, MonthlyPnlOverrideRow>();
  for (const ov of params.overrides) {
    if (ov.is_active === false) continue;
    overrideMap.set(ov.line_key, ov);
  }

  const resolveLine = (key: PnlLineKey, autoVal: number, defaultNote: string) => {
    const ov = overrideMap.get(key);
    const hasManualAmount = ov !== undefined && ov.override_amount !== null && ov.override_amount !== undefined;
    const effective = hasManualAmount ? Number(ov!.override_amount) : autoVal;
    const note = ov?.note ? ov.note : defaultNote;
    const isManual = Boolean(ov && (hasManualAmount || (ov.note && ov.note.trim().length > 0)));
    return { effective, note, isManual, ov };
  };

  const rev = resolveLine('revenue', params.salesRevenueAuto, 'Otomatis dari total penjualan POS (non-batal)');
  const cogs = resolveLine('cogs', autoCogs, 'Otomatis dari nilai Barang Keluar Gudang (unit_price_snapshot)');
  const grossProfit = rev.effective - cogs.effective;
  const grossMarginPct = rev.effective > 0 ? (grossProfit / rev.effective) * 100 : null;

  const salary = resolveLine('opex_salary', autoSalary, 'Otomatis dari OPEX kategori Total Gaji Cabang');
  const rent = resolveLine('opex_rent', autoRent, 'Otomatis dari Biaya Tetap Bulanan (Sewa Ruko)');
  const utilities = resolveLine('opex_utilities', autoUtilities, 'Otomatis dari Listrik, Gas LPG, Air, WiFi, & Iuran');
  const maintOther = resolveLine('opex_maintenance_other', autoMaintenanceOther, 'Otomatis dari Servis/Perawatan, Belanja Darurat, Kasbon & Lainnya');
  const depreciation = resolveLine('opex_depreciation', 0, 'Input manual bulanan (penyusutan mesin & peralatan)');

  const totalOpex =
    salary.effective +
    rent.effective +
    utilities.effective +
    maintOther.effective +
    depreciation.effective;

  const ebit = grossProfit - totalOpex;
  const operatingMarginPct = rev.effective > 0 ? (ebit / rev.effective) * 100 : null;

  const bankInterest = resolveLine('bank_interest', 0, 'Input manual (biaya admin bank / bunga)');
  const ebt = ebit - bankInterest.effective;

  // Tax supports: none | pct_revenue | pct_ebt | manual
  const taxOv = overrideMap.get('tax');
  const taxMode: PnlTaxMode = (taxOv?.tax_mode as PnlTaxMode) || (taxOv?.override_amount ? 'manual' : 'none');
  const taxRate = Number(taxOv?.tax_rate ?? 0);
  let taxEffective = 0;
  let taxDefaultNote = 'Default 0 (klik untuk atur % Omzet, % EBT, atau Rp manual)';

  if (taxMode === 'pct_revenue') {
    taxEffective = Math.max(0, Math.round((rev.effective * taxRate) / 100));
    taxDefaultNote = `${taxRate}% × Pendapatan Usaha`;
  } else if (taxMode === 'pct_ebt') {
    taxEffective = ebt > 0 ? Math.round((ebt * taxRate) / 100) : 0;
    taxDefaultNote = `${taxRate}% × EBT`;
  } else if (taxMode === 'manual') {
    taxEffective = Math.max(0, Number(taxOv?.override_amount ?? 0));
    taxDefaultNote = 'Nominal pajak manual';
  }

  const taxIsManual = Boolean(taxOv && taxOv.is_active !== false);
  const taxNote = taxOv?.note ? taxOv.note : taxDefaultNote;

  const netProfit = ebt - taxEffective;
  const netMarginPct = rev.effective > 0 ? (netProfit / rev.effective) * 100 : null;

  const rows: PnlRowComputed[] = [
    {
      key: 'revenue',
      label: 'Pendapatan Usaha (Sales Revenue)',
      editable: true,
      autoAmount: params.salesRevenueAuto,
      effectiveAmount: rev.effective,
      isManual: rev.isManual,
      note: rev.note,
      defaultNote: 'Otomatis dari total penjualan POS (non-batal)',
    },
    {
      key: 'cogs',
      label: 'Dikurangi: Biaya Bahan Terpakai (COGS)',
      isDeduction: true,
      editable: true,
      autoAmount: autoCogs,
      effectiveAmount: cogs.effective,
      isManual: cogs.isManual,
      note: cogs.note,
      defaultNote: 'Otomatis dari nilai Barang Keluar Gudang (unit_price_snapshot)',
    },
    {
      key: 'gross_profit',
      label: 'Laba Kotor (Gross Profit)',
      isSubtotal: true,
      editable: false,
      autoAmount: grossProfit,
      effectiveAmount: grossProfit,
      isManual: false,
      note: formatMarginLabel('Gross Margin', grossMarginPct),
      defaultNote: formatMarginLabel('Gross Margin', grossMarginPct),
      marginPct: grossMarginPct,
    },
    {
      key: 'opex_salary',
      label: 'Beban Gaji',
      isIndented: true,
      isDeduction: true,
      editable: true,
      autoAmount: autoSalary,
      effectiveAmount: salary.effective,
      isManual: salary.isManual,
      note: salary.note,
      defaultNote: 'Otomatis dari OPEX kategori Total Gaji Cabang',
    },
    {
      key: 'opex_rent',
      label: 'Beban Sewa Ruko',
      isIndented: true,
      isDeduction: true,
      editable: true,
      autoAmount: autoRent,
      effectiveAmount: rent.effective,
      isManual: rent.isManual,
      note: rent.note,
      defaultNote: 'Otomatis dari Biaya Tetap Bulanan (Sewa Ruko)',
    },
    {
      key: 'opex_utilities',
      label: 'Utilitas & Iuran (Listrik, Gas, Air, WiFi, Iuran)',
      isIndented: true,
      isDeduction: true,
      editable: true,
      autoAmount: autoUtilities,
      effectiveAmount: utilities.effective,
      isManual: utilities.isManual,
      note: utilities.note,
      defaultNote: 'Otomatis dari Listrik, Gas LPG, Air, WiFi, & Iuran',
    },
    {
      key: 'opex_maintenance_other',
      label: 'Perawatan & Lain-lain',
      isIndented: true,
      isDeduction: true,
      editable: true,
      autoAmount: autoMaintenanceOther,
      effectiveAmount: maintOther.effective,
      isManual: maintOther.isManual,
      note: maintOther.note,
      defaultNote: 'Otomatis dari Servis/Perawatan, Belanja Darurat, Kasbon & Lainnya',
    },
    {
      key: 'opex_depreciation',
      label: 'Penyusutan (Depreciation)',
      isIndented: true,
      isDeduction: true,
      editable: true,
      autoAmount: 0,
      effectiveAmount: depreciation.effective,
      isManual: depreciation.isManual,
      note: depreciation.note,
      defaultNote: 'Input manual bulanan (penyusutan mesin & peralatan)',
    },
    {
      key: 'total_opex',
      label: 'Total Beban Operasional (OPEX)',
      isSubtotal: true,
      isDeduction: true,
      editable: false,
      autoAmount: totalOpex,
      effectiveAmount: totalOpex,
      isManual: false,
      note: 'Jumlah seluruh beban operasional',
      defaultNote: 'Jumlah seluruh beban operasional',
    },
    {
      key: 'ebit',
      label: 'Laba Operasional (EBIT)',
      isSubtotal: true,
      editable: false,
      autoAmount: ebit,
      effectiveAmount: ebit,
      isManual: false,
      note: formatMarginLabel('Operating Margin', operatingMarginPct),
      defaultNote: formatMarginLabel('Operating Margin', operatingMarginPct),
      marginPct: operatingMarginPct,
    },
    {
      key: 'bank_interest',
      label: 'Dikurangi: Biaya Bank / Admin / Bunga',
      isDeduction: true,
      editable: true,
      autoAmount: 0,
      effectiveAmount: bankInterest.effective,
      isManual: bankInterest.isManual,
      note: bankInterest.note,
      defaultNote: 'Input manual (biaya admin bank / bunga)',
    },
    {
      key: 'ebt',
      label: 'Laba Sebelum Pajak (EBT)',
      isSubtotal: true,
      editable: false,
      autoAmount: ebt,
      effectiveAmount: ebt,
      isManual: false,
      note: 'EBIT dikurangi biaya bank / bunga',
      defaultNote: 'EBIT dikurangi biaya bank / bunga',
    },
    {
      key: 'tax',
      label: 'Dikurangi: Pajak',
      isDeduction: true,
      editable: true,
      autoAmount: 0,
      effectiveAmount: taxEffective,
      isManual: taxIsManual,
      note: taxNote,
      defaultNote: taxDefaultNote,
      taxMode,
      taxRate,
    },
    {
      key: 'net_profit',
      label: 'Laba Bersih Setelah Pajak (Net Profit)',
      isSubtotal: true,
      isFinalNet: true,
      editable: false,
      autoAmount: netProfit,
      effectiveAmount: netProfit,
      isManual: false,
      note: formatMarginLabel('Net Margin', netMarginPct),
      defaultNote: formatMarginLabel('Net Margin', netMarginPct),
      marginPct: netMarginPct,
    },
  ];

  return {
    rows,
    revenue: rev.effective,
    cogs: cogs.effective,
    grossProfit,
    grossMarginPct,
    totalOpex,
    ebit,
    operatingMarginPct,
    bankInterest: bankInterest.effective,
    ebt,
    taxAmount: taxEffective,
    netProfit,
    netMarginPct,
  };
}

export async function exportIncomeStatementToExcel(params: {
  periodLabel: string;
  branchLabel: string;
  statement: ComputedIncomeStatement;
}): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Laba_Rugi');

  ws.columns = [
    { header: 'Keterangan', key: 'label', width: 44 },
    { header: 'Nominal (Rp)', key: 'amount', width: 22 },
    { header: 'Perhitungan / Catatan', key: 'note', width: 46 },
  ];

  ws.insertRow(1, [`LAPORAN LABA RUGI (INCOME STATEMENT) — LAUNDRY PRO 88`]);
  ws.insertRow(2, [`Periode: ${params.periodLabel} | Cabang: ${params.branchLabel}`]);
  ws.insertRow(3, []);
  ws.getRow(1).font = { bold: true, size: 13 };
  ws.getRow(2).font = { italic: true, size: 10 };
  ws.getRow(4).font = { bold: true };

  for (const row of params.statement.rows) {
    const prefix = row.isIndented ? '    ' : '';
    const excelRow = ws.addRow({
      label: `${prefix}${row.label}${row.isManual ? ' [Manual]' : ''}`,
      amount: formatAccountingRp(row.effectiveAmount, Boolean(row.isDeduction)),
      note: row.note,
    });
    if (row.isSubtotal || row.isFinalNet) {
      excelRow.font = { bold: true };
    }
    if (row.isFinalNet) {
      excelRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFD1FAE5' },
      };
    }
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Laporan_Laba_Rugi_${params.periodLabel.replace(/\s+/g, '_')}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function exportUnifiedExpensesToExcel(params: {
  periodLabel: string;
  branchLabel: string;
  summary: UnifiedExpenseSummary;
  expenses: UnifiedExpenseRow[];
  resolveStoreLabel: (storeId: string) => string;
}): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();

  const wsSum = wb.addWorksheet('Ringkasan_Pengeluaran');
  wsSum.columns = [
    { header: 'Kategori', key: 'category', width: 30 },
    { header: 'Jml Transaksi', key: 'count', width: 14 },
    { header: 'Laci Kasir (Rp)', key: 'laci', width: 20 },
    { header: 'Pusat / Shopee (Rp)', key: 'pusat', width: 22 },
    { header: 'Total (Rp)', key: 'total', width: 20 },
  ];
  wsSum.insertRow(1, [`LAPORAN PENGELUARAN TERPADU — LAUNDRY PRO 88 (${params.periodLabel} • ${params.branchLabel})`]);
  wsSum.insertRow(2, [
    `Total Uang Keluar Riil (Cash Out): Rp ${Math.round(params.summary.totalCashOut).toLocaleString('id-ID')} | Biaya Operasional Cabang: Rp ${Math.round(params.summary.totalBranchOperationalCost).toLocaleString('id-ID')} | Perubahan Nilai Stok Gudang: Rp ${Math.round(params.summary.centralWarehouseInventoryDelta).toLocaleString('id-ID')}`,
  ]);
  wsSum.insertRow(3, []);
  wsSum.getRow(1).font = { bold: true, size: 12 };
  wsSum.getRow(4).font = { bold: true };

  for (const cat of params.summary.byCategory) {
    wsSum.addRow({
      category: cat.category,
      count: cat.count,
      laci: cat.laciKasir,
      pusat: cat.pusatShopee,
      total: cat.total,
    });
  }

  const wsDetail = wb.addWorksheet('Rincian_Transaksi');
  wsDetail.columns = [
    { header: 'Tanggal', key: 'date', width: 14 },
    { header: 'Cabang', key: 'branch', width: 20 },
    { header: 'Kelompok', key: 'group', width: 20 },
    { header: 'Kategori', key: 'category', width: 24 },
    { header: 'Sumber Dana', key: 'channel', width: 18 },
    { header: 'Toko / Vendor', key: 'vendor', width: 18 },
    { header: 'Nominal (Rp)', key: 'amount', width: 16 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Catatan', key: 'notes', width: 36 },
  ];
  wsDetail.getRow(1).font = { bold: true };

  for (const e of params.expenses) {
    wsDetail.addRow({
      date: e.expense_date,
      branch: e.is_central_warehouse ? 'Gudang Pusat' : params.resolveStoreLabel(e.store_id),
      group: e.expense_group || 'OPEX',
      category: resolveCanonicalOpexCategory(e),
      channel: resolveExpenseFundingChannel(e),
      vendor: e.vendor_name || '-',
      amount: Number(e.amount || 0),
      status: e.status || 'ACTIVE',
      notes: e.description || '-',
    });
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Laporan_Pengeluaran_Terpadu_${params.periodLabel.replace(/\s+/g, '_')}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

export type { FixedExpenseTemplateRow };
