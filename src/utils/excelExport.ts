import type ExcelJS from 'exceljs';
import {
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_FUNDING_LABELS,
  getBranchNameById,
  getExpenseCategoryDisplay,
  type ExpenseRecord88,
  type IroningProductivityLog88,
  type WarehouseStockSummary88,
  type WarehouseTransaction88,
} from '@/types/laundryPro88';
import { resolveIroningLogBreakdown } from '@/utils/ironingProductivity';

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
  link.download = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function styleHeaderRow(row: ExcelJS.Row, fillArgb = 'FF1D4ED8') {
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: fillArgb },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });
  row.height = 24;
}

/* -------------------------------------------------------------------------- */
/* 1. Export Pelanggan (.xlsx)                                                */
/* -------------------------------------------------------------------------- */
export interface CustomerExcelRow {
  name: string;
  phone: string;
  branchName: string;
  totalOrders: number;
  totalSpent: number;
  lastOrderDate: string;
}

export async function exportCustomersToExcel(
  rows: CustomerExcelRow[],
  filename = `data-pelanggan-laundrypro88-${new Date().toISOString().slice(0, 10)}.xlsx`
): Promise<void> {
  const Excel = await loadExcelJS();
  const workbook = new Excel.Workbook();
  workbook.creator = 'Laundry Pro 88 POS';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Data Pelanggan');
  sheet.columns = [
    { header: 'Nama', key: 'name', width: 26 },
    { header: 'No. WA', key: 'phone', width: 18 },
    { header: 'Cabang', key: 'branchName', width: 28 },
    { header: 'Total Order', key: 'totalOrders', width: 14 },
    { header: 'Total Belanja', key: 'totalSpent', width: 20 },
    { header: 'Tanggal Order Terakhir', key: 'lastOrderDate', width: 24 },
  ];

  styleHeaderRow(sheet.getRow(1));

  rows.forEach((r) => {
    const added = sheet.addRow({
      name: r.name,
      phone: r.phone,
      branchName: r.branchName,
      totalOrders: r.totalOrders,
      totalSpent: r.totalSpent,
      lastOrderDate: r.lastOrderDate,
    });
    added.getCell('totalOrders').alignment = { horizontal: 'center' };
    added.getCell('totalSpent').numFmt = '"Rp "#,##0';
    added.getCell('totalSpent').alignment = { horizontal: 'right' };
  });

  const buffer = await workbook.xlsx.writeBuffer();
  downloadWorkbookBuffer(buffer, filename);
}

/* -------------------------------------------------------------------------- */
/* 2. Export Resume Bulanan Laporan & Keuangan (.xlsx — 2 Sheet)              */
/* -------------------------------------------------------------------------- */
export interface FinancialMonthlyBucket {
  monthKey: string;
  monthLabel: string;
  cashRevenue: number;
  edcRevenue: number;
  qrisRevenue: number;
  transferRevenue: number;
  totalRevenue: number;
  grossRevenue?: number;
  totalRefunds?: number;
  cashRefunds?: number;
  nonCashRefunds?: number;
  expDetergent: number;
  expPlastic: number;
  expGas: number;
  expElectricity: number;
  expKasbon: number;
  expOther: number;
  expCashDrawer: number;
  expOwnerTransfer: number;
  totalExpenses: number;
  netCashFlow: number;
}

export interface KasbonEmployeeSummaryRow {
  employeeName: string;
  count: number;
  totalAmount: number;
  datesLabel: string;
}

export interface FinancialExportPayload {
  periodLabel: string;
  branchLabel: string;
  totals: {
    cashRevenue: number;
    edcRevenue: number;
    qrisRevenue: number;
    transferRevenue: number;
    totalRevenue: number;
    grossRevenue?: number;
    totalRefunds?: number;
    cashRefunds?: number;
    nonCashRefunds?: number;
    expDetergent: number;
    expPlastic: number;
    expGas: number;
    expElectricity: number;
    expKasbon: number;
    expOther: number;
    expCashDrawer: number;
    expOwnerTransfer: number;
    totalExpenses: number;
    netCashFlow: number;
  };
  monthlyBuckets: FinancialMonthlyBucket[];
  expenses: ExpenseRecord88[];
  kasbonSummary?: KasbonEmployeeSummaryRow[];
  storeNameMap?: Record<string, string>;
  filename?: string;
}

export async function exportFinancialResumeToExcel(payload: FinancialExportPayload): Promise<void> {
  const Excel = await loadExcelJS();
  const workbook = new Excel.Workbook();
  workbook.creator = 'Laundry Pro 88 POS';
  workbook.created = new Date();

  // ======================== SHEET 1: RESUME BULANAN ========================
  const s1 = workbook.addWorksheet('Resume Bulanan');
  s1.columns = [
    { width: 26 },
    { width: 18 },
    { width: 18 },
    { width: 18 },
    { width: 18 },
    { width: 20 },
    { width: 20 },
    { width: 20 },
  ];

  const titleRow = s1.addRow(['LAPORAN & RESUME KEUANGAN — LAUNDRY PRO 88']);
  titleRow.font = { bold: true, size: 14, color: { argb: 'FF0F172A' } };
  s1.addRow([`Cabang: ${payload.branchLabel}`]);
  s1.addRow([`Periode: ${payload.periodLabel}`]);
  s1.addRow([`Tanggal Export: ${new Date().toLocaleString('id-ID')}`]);
  s1.addRow([]);

  // Block A: Ringkasan Pemasukan (per metode bayar — basis kas bersih setelah refund)
  const incHeader = s1.addRow(['RINGKASAN PEMASUKAN BERSIH (BASIS KAS)', 'NOMINAL (Rp)']);
  styleHeaderRow(incHeader, 'FF059669');
  const totalRefundVal = Number(payload.totals.totalRefunds || 0);
  const grossRevVal =
    payload.totals.grossRevenue !== undefined
      ? payload.totals.grossRevenue
      : payload.totals.totalRevenue + totalRefundVal;
  const incomeRows: Array<[string, number, boolean?]> = [
    ['Total Pembayaran Masuk (Kotor)', grossRevVal],
    ['Dikurangi Total Refund (Order Batal)', -totalRefundVal],
    ['Cash (Tunai Bersih)', payload.totals.cashRevenue],
    ['EDC (Bersih)', payload.totals.edcRevenue],
    ['QRIS (Bersih)', payload.totals.qrisRevenue],
    ['Transfer Bank (Bersih)', payload.totals.transferRevenue],
    ['PENDAPATAN DITERIMA BERSIH', payload.totals.totalRevenue, true],
  ];
  incomeRows.forEach(([label, val, isTotal]) => {
    const r = s1.addRow([label, val]);
    r.getCell(2).numFmt = '"Rp "#,##0;-"Rp "#,##0;"Rp "0';
    if (isTotal) {
      r.font = { bold: true };
      r.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } };
    }
  });

  s1.addRow([]);

  // Block B: Ringkasan Pengeluaran (per kategori)
  const expHeader = s1.addRow(['RINGKASAN PENGELUARAN (PER KATEGORI)', 'NOMINAL (Rp)']);
  styleHeaderRow(expHeader, 'FFDC2626');
  [
    ['Deterjen', payload.totals.expDetergent],
    ['Plastik', payload.totals.expPlastic],
    ['Gas', payload.totals.expGas],
    ['Listrik', payload.totals.expElectricity],
    ['Kasbon Karyawan', payload.totals.expKasbon],
    ['Lainnya (Custom)', payload.totals.expOther],
    ['TOTAL PENGELUARAN', payload.totals.totalExpenses],
    ['  - Sumber: Laci Kasir', payload.totals.expCashDrawer],
    ['  - Sumber: Transfer / Dana Owner', payload.totals.expOwnerTransfer],
  ].forEach(([label, val], idx) => {
    const r = s1.addRow([label, val]);
    r.getCell(2).numFmt = '"Rp "#,##0';
    if (idx === 6) {
      r.font = { bold: true };
      r.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
    }
  });

  s1.addRow([]);

  // Block C: Kas Bersih
  const netRow = s1.addRow(['SELISIH KAS BERSIH (OMZET - PENGELUARAN)', payload.totals.netCashFlow]);
  netRow.font = { bold: true, size: 12 };
  netRow.getCell(2).numFmt = '"Rp "#,##0';
  netRow.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  netRow.getCell(1).font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  netRow.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };

  s1.addRow([]);

  // Block D: Rekap Per Bulan
  const monthlyHeader = s1.addRow([
    'Bulan',
    'Cash',
    'EDC',
    'QRIS',
    'Transfer',
    'Total Pendapatan',
    'Total Pengeluaran',
    'Kas Bersih',
  ]);
  styleHeaderRow(monthlyHeader, 'FF1D4ED8');

  payload.monthlyBuckets.forEach((m) => {
    const row = s1.addRow([
      m.monthLabel,
      m.cashRevenue,
      m.edcRevenue,
      m.qrisRevenue,
      m.transferRevenue,
      m.totalRevenue,
      m.totalExpenses,
      m.netCashFlow,
    ]);
    for (let col = 2; col <= 8; col++) {
      row.getCell(col).numFmt = '"Rp "#,##0';
    }
  });

  // ======================== SHEET 2: RINCIAN PENGELUARAN ========================
  const s2 = workbook.addWorksheet('Rincian Pengeluaran');
  s2.columns = [
    { header: 'Tanggal', key: 'date', width: 15 },
    { header: 'Cabang', key: 'branch', width: 26 },
    { header: 'Kasir', key: 'cashier', width: 20 },
    { header: 'Kategori / Custom / Kasbon', key: 'category', width: 28 },
    { header: 'Karyawan Kasbon', key: 'employee', width: 22 },
    { header: 'Nominal', key: 'amount', width: 18 },
    { header: 'Sumber Dana', key: 'funding', width: 22 },
    { header: 'Lampiran Nota', key: 'receipt', width: 15 },
    { header: 'Catatan', key: 'notes', width: 42 },
  ];
  styleHeaderRow(s2.getRow(1), 'FF1E293B');

  payload.expenses.forEach((exp) => {
    const branchName =
      payload.storeNameMap?.[exp.store_id] || getBranchNameById(exp.store_id);
    const added = s2.addRow({
      date: exp.expense_date,
      branch: branchName,
      cashier: exp.recorded_by_name || '-',
      category: getExpenseCategoryDisplay(exp),
      employee: exp.employee_name || '-',
      amount: Number(exp.amount || 0),
      funding: EXPENSE_FUNDING_LABELS[exp.funding_source || 'cash_drawer'] || 'Laci Kasir',
      receipt: exp.receipt_photo_url ? 'Ada Nota' : 'Tanpa Nota',
      notes: exp.description || '-',
    });
    added.getCell('amount').numFmt = '"Rp "#,##0';
    added.getCell('amount').alignment = { horizontal: 'right' };
  });

  // ======================== SHEET 3: REKAP KASBON KARYAWAN ========================
  const s3 = workbook.addWorksheet('Rekap Kasbon Karyawan');
  s3.columns = [
    { header: 'Nama Karyawan', key: 'employeeName', width: 28 },
    { header: 'Jumlah Transaksi Kasbon', key: 'count', width: 24 },
    { header: 'Total Potongan Kasbon (Rp)', key: 'totalAmount', width: 26 },
    { header: 'Tanggal Pengambilan Kasbon', key: 'datesLabel', width: 42 },
  ];
  styleHeaderRow(s3.getRow(1), 'FF7E22CE');

  const computedKasbon: KasbonEmployeeSummaryRow[] =
    payload.kasbonSummary ??
    (() => {
      const map = new Map<
        string,
        { employeeName: string; count: number; totalAmount: number; dates: string[] }
      >();
      payload.expenses
        .filter((e) => e.category === 'kasbon')
        .forEach((e) => {
          const display = (e.employee_name || 'Tanpa Nama').trim();
          const key = display.toLowerCase();
          const cur = map.get(key) || {
            employeeName: display,
            count: 0,
            totalAmount: 0,
            dates: [],
          };
          cur.count += 1;
          cur.totalAmount += Number(e.amount || 0);
          if (e.expense_date) cur.dates.push(e.expense_date);
          map.set(key, cur);
        });
      return Array.from(map.values())
        .sort((a, b) => b.totalAmount - a.totalAmount)
        .map((item) => ({
          employeeName: item.employeeName,
          count: item.count,
          totalAmount: item.totalAmount,
          datesLabel: item.dates.join(', ') || '-',
        }));
    })();

  let grandKasbonCount = 0;
  let grandKasbonTotal = 0;
  computedKasbon.forEach((k) => {
    grandKasbonCount += k.count;
    grandKasbonTotal += k.totalAmount;
    const row = s3.addRow({
      employeeName: k.employeeName,
      count: k.count,
      totalAmount: k.totalAmount,
      datesLabel: k.datesLabel,
    });
    row.getCell('count').alignment = { horizontal: 'center' };
    row.getCell('totalAmount').numFmt = '"Rp "#,##0';
    row.getCell('totalAmount').alignment = { horizontal: 'right' };
  });

  if (computedKasbon.length > 0) {
    const totalRow = s3.addRow({
      employeeName: 'TOTAL POTONGAN KASBON',
      count: grandKasbonCount,
      totalAmount: grandKasbonTotal,
      datesLabel: payload.periodLabel,
    });
    totalRow.font = { bold: true };
    totalRow.getCell('count').alignment = { horizontal: 'center' };
    totalRow.getCell('totalAmount').numFmt = '"Rp "#,##0';
    totalRow.getCell('totalAmount').alignment = { horizontal: 'right' };
    totalRow.getCell('totalAmount').fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFF3E8FF' },
    };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  downloadWorkbookBuffer(
    buffer,
    payload.filename || `laporan-keuangan-laundrypro88-${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Export Gudang & Distribusi (.xlsx)                                      */
/* -------------------------------------------------------------------------- */
export async function exportWarehouseToExcel(params: {
  txType: 'in' | 'out';
  periodLabel: string;
  rows: WarehouseTransaction88[];
  stockSummary?: WarehouseStockSummary88[];
  storeNameMap?: Record<string, string>;
}): Promise<void> {
  const Excel = await loadExcelJS();
  const workbook = new Excel.Workbook();
  workbook.creator = 'Laundry Pro 88 POS';
  workbook.created = new Date();

  const sheetTitle = params.txType === 'in' ? 'Barang Masuk' : 'Barang Keluar Cabang';
  const s1 = workbook.addWorksheet(sheetTitle);

  if (params.txType === 'in') {
    s1.columns = [
      { header: 'Tanggal', key: 'date', width: 15 },
      { header: 'Nama Barang', key: 'item', width: 28 },
      { header: 'Kategori / Satuan', key: 'unit', width: 18 },
      { header: 'Qty', key: 'qty', width: 10 },
      { header: 'Supplier / Sumber', key: 'supplier', width: 26 },
      { header: 'Dicatat Oleh', key: 'actor', width: 22 },
      { header: 'Catatan', key: 'notes', width: 34 },
    ];
    styleHeaderRow(s1.getRow(1), 'FF059669');
    params.rows.forEach((r) => {
      const row = s1.addRow({
        date: r.tx_date,
        item: r.item_name,
        unit: r.category_unit,
        qty: Number(r.quantity),
        supplier: r.supplier_or_source || '-',
        actor: r.recorded_by_name,
        notes: r.notes || '-',
      });
      row.getCell('qty').alignment = { horizontal: 'center' };
    });
  } else {
    s1.columns = [
      { header: 'Tanggal Kirim', key: 'date', width: 15 },
      { header: 'Cabang Tujuan', key: 'branch', width: 26 },
      { header: 'Nama Barang', key: 'item', width: 28 },
      { header: 'Satuan', key: 'unit', width: 16 },
      { header: 'Qty', key: 'qty', width: 10 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Target Penerima', key: 'target', width: 26 },
      { header: 'Diterima Oleh', key: 'receivedBy', width: 24 },
      { header: 'Role Penerima', key: 'receivedRole', width: 16 },
      { header: 'Waktu Diterima', key: 'receivedAt', width: 20 },
      { header: 'Dicatat Oleh', key: 'actor', width: 20 },
      { header: 'Catatan Pengiriman', key: 'notes', width: 28 },
      { header: 'Catatan Penerimaan', key: 'receivedNote', width: 28 },
    ];
    styleHeaderRow(s1.getRow(1), 'FF1D4ED8');
    const targetRoleLabels: Record<string, string> = {
      ALL: 'Semua Staf Cabang',
      KASIR: 'Kasir',
      SETRIKA: 'Bagian Setrika',
    };
    const roleLabels: Record<string, string> = {
      kasir: 'Kasir',
      setrika: 'Bagian Setrika',
      operator: 'Bagian Setrika',
      manager: 'Manager',
      kepala_cabang: 'Manager',
      owner: 'Owner',
    };
    params.rows.forEach((r) => {
      const branch =
        (r.target_store_id && params.storeNameMap?.[r.target_store_id]) ||
        getBranchNameById(r.target_store_id);
      const tRoleKey = String(r.target_role || '').toUpperCase();
      const tRoleLabel = targetRoleLabels[tRoleKey] || 'Semua Staf Cabang';
      const targetText = r.target_user_name
        ? tRoleKey === 'ALL' || !tRoleKey
          ? `Semua Staf Cabang • ${r.target_user_name}`
          : `${tRoleLabel} • ${r.target_user_name}`
        : !r.target_role && r.status === 'SHIPPED' && r.receiver_name
          ? r.receiver_name
          : tRoleLabel;
      const isReceived = r.status === 'RECEIVED';
      const receivedByName = isReceived
        ? r.received_by_name || r.receiver_name || '-'
        : '-';
      const receivedRoleText =
        isReceived && r.received_by_role
          ? roleLabels[r.received_by_role.toLowerCase()] || r.received_by_role
          : '-';
      const receivedAtText =
        isReceived && r.received_at
          ? new Date(r.received_at).toLocaleString('id-ID', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })
          : '-';
      const row = s1.addRow({
        date: r.tx_date,
        branch,
        item: r.item_name,
        unit: r.category_unit,
        qty: Number(r.quantity),
        status: r.status || 'SHIPPED',
        target: targetText,
        receivedBy: receivedByName,
        receivedRole: receivedRoleText,
        receivedAt: receivedAtText,
        actor: r.recorded_by_name,
        notes: r.notes || '-',
        receivedNote: r.received_note || r.receive_notes || '-',
      });
      row.getCell('qty').alignment = { horizontal: 'center' };
      row.getCell('status').alignment = { horizontal: 'center' };
    });
  }

  if (params.stockSummary && params.stockSummary.length > 0) {
    const s2 = workbook.addWorksheet('Sisa Stok Gudang');
    s2.columns = [
      { header: 'Nama Barang', key: 'item', width: 28 },
      { header: 'Satuan', key: 'unit', width: 18 },
      { header: 'Total Masuk', key: 'inQty', width: 14 },
      { header: 'Total Keluar', key: 'outQty', width: 14 },
      { header: 'Sisa Stok', key: 'rem', width: 14 },
      { header: 'Status', key: 'status', width: 18 },
    ];
    styleHeaderRow(s2.getRow(1), 'FF0F172A');
    params.stockSummary.forEach((st) => {
      const r = s2.addRow({
        item: st.item_name,
        unit: st.category_unit,
        inQty: st.total_in,
        outQty: st.total_out,
        rem: st.remaining_stock,
        status: st.is_low_stock ? 'STOK MENIPIS (<5)' : 'Aman',
      });
      if (st.is_low_stock) {
        r.getCell('rem').font = { bold: true, color: { argb: 'FFDC2626' } };
        r.getCell('status').font = { bold: true, color: { argb: 'FFDC2626' } };
      }
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const slug = params.txType === 'in' ? 'gudang-barang-masuk' : 'gudang-barang-keluar';
  downloadWorkbookBuffer(buffer, `${slug}-laundrypro88-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

/* -------------------------------------------------------------------------- */
/* 4. Export Rekap Kinerja Penyetrika (.xlsx — Volume Only, 2 Sheets)         */
/* -------------------------------------------------------------------------- */
export interface IroningSummaryExportRow {
  staffName: string;
  branchName: string;
  orderCount: number;
  paket4KgCount: number;
  paket7KgCount: number;
  satuanPcsCount: number;
  nonClothingPcsCount?: number;
  kiloanLainKg: number;
  estimatedTotalKg: number;
  avgDurationMinutes: number;
  orderCodes: string[];
}

export async function exportIroningProductivityToExcel(params: {
  periodLabel: string;
  branchLabel: string;
  summaryRows: IroningSummaryExportRow[];
  detailLogs: IroningProductivityLog88[];
  storeNameMap: Record<string, string>;
  filename?: string;
}): Promise<void> {
  const ExcelJS = await loadExcelJS();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Laundry Pro 88 POS';
  workbook.created = new Date();

  const hasKiloanLain =
    params.summaryRows.some((r) => r.kiloanLainKg > 0) ||
    params.detailLogs.some((l) => resolveIroningLogBreakdown(l).kiloanLainKg > 0);
  const hasNonClothing =
    params.summaryRows.some((r) => (r.nonClothingPcsCount || 0) > 0) ||
    params.detailLogs.some((l) => resolveIroningLogBreakdown(l).nonClothingPcsCount > 0);

  // Sheet 1: Rekap per Penyetrika (Kolom Terpisah: Paket 4 kg, Paket 7 kg, Satuan Pakaian, Non-Pakaian, Est. Total kg)
  const s1 = workbook.addWorksheet('Rekap Kinerja Setrika');
  const s1Cols: Array<{ key: string; width: number }> = [
    { key: 'staffName', width: 26 },
    { key: 'branchName', width: 26 },
    { key: 'orderCount', width: 13 },
    { key: 'paket4', width: 14 },
    { key: 'paket7', width: 14 },
    { key: 'satuan', width: 18 },
    ...(hasNonClothing ? [{ key: 'nonClothing', width: 24 }] : []),
    ...(hasKiloanLain ? [{ key: 'kiloanLain', width: 17 }] : []),
    { key: 'estTotalKg', width: 17 },
    { key: 'avgDuration', width: 20 },
    { key: 'orderCodes', width: 36 },
  ];
  s1.columns = s1Cols;

  const colCount = s1Cols.length;
  const lastColLetter = String.fromCharCode(64 + colCount);
  s1.mergeCells(`A1:${lastColLetter}1`);
  s1.getCell('A1').value = 'LAUNDRY PRO 88 — REKAP KINERJA PENYETRIKA';
  s1.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF581C87' } };

  s1.mergeCells(`A2:${lastColLetter}2`);
  s1.getCell('A2').value = `Cabang: ${params.branchLabel}  |  Periode: ${params.periodLabel}`;
  s1.getCell('A2').font = { italic: true, size: 10, color: { argb: 'FF475569' } };

  s1.addRow([]);
  const headerLabels = [
    'Nama Penyetrika',
    'Cabang',
    'Jml Order',
    'Paket 4 kg',
    'Paket 7 kg',
    'Satuan Pakaian (pcs)',
    ...(hasNonClothing ? ['Non-Pakaian (Sepatu/Tas/Sandal)'] : []),
    ...(hasKiloanLain ? ['Kiloan Lain (kg)'] : []),
    'Est. Total (kg)',
    'Rata-rata Durasi (mnt)',
    'Daftar Kode Order',
  ];
  const headerRow = s1.addRow(headerLabels);
  styleHeaderRow(headerRow, 'FF7E22CE');

  let grandOrders = 0;
  let grandP4 = 0;
  let grandP7 = 0;
  let grandSatuan = 0;
  let grandNonClothing = 0;
  let grandLain = 0;
  let grandEstKg = 0;

  params.summaryRows.forEach((r) => {
    grandOrders += r.orderCount;
    grandP4 += r.paket4KgCount;
    grandP7 += r.paket7KgCount;
    grandSatuan += r.satuanPcsCount;
    grandNonClothing += Number(r.nonClothingPcsCount || 0);
    grandLain += r.kiloanLainKg;
    grandEstKg += r.estimatedTotalKg;

    const row = s1.addRow({
      staffName: r.staffName,
      branchName: r.branchName,
      orderCount: r.orderCount,
      paket4: Math.round(r.paket4KgCount * 100) / 100,
      paket7: Math.round(r.paket7KgCount * 100) / 100,
      satuan: Math.round(r.satuanPcsCount),
      ...(hasNonClothing ? { nonClothing: Math.round(Number(r.nonClothingPcsCount || 0)) } : {}),
      ...(hasKiloanLain ? { kiloanLain: Math.round(r.kiloanLainKg * 100) / 100 } : {}),
      estTotalKg: Math.round(r.estimatedTotalKg * 100) / 100,
      avgDuration: Math.round(r.avgDurationMinutes),
      orderCodes: r.orderCodes.join(', ') || '-',
    });
    row.getCell('orderCount').alignment = { horizontal: 'center' };
    row.getCell('paket4').alignment = { horizontal: 'center' };
    row.getCell('paket7').alignment = { horizontal: 'center' };
    row.getCell('satuan').alignment = { horizontal: 'center' };
    if (hasNonClothing) row.getCell('nonClothing').alignment = { horizontal: 'center' };
    if (hasKiloanLain) row.getCell('kiloanLain').alignment = { horizontal: 'right' };
    row.getCell('estTotalKg').alignment = { horizontal: 'right' };
    row.getCell('avgDuration').alignment = { horizontal: 'center' };
  });

  if (params.summaryRows.length > 0) {
    const totalRow = s1.addRow({
      staffName: 'TOTAL KESELURUHAN',
      branchName: params.branchLabel,
      orderCount: grandOrders,
      paket4: Math.round(grandP4 * 100) / 100,
      paket7: Math.round(grandP7 * 100) / 100,
      satuan: Math.round(grandSatuan),
      ...(hasNonClothing ? { nonClothing: Math.round(grandNonClothing) } : {}),
      ...(hasKiloanLain ? { kiloanLain: Math.round(grandLain * 100) / 100 } : {}),
      estTotalKg: Math.round(grandEstKg * 100) / 100,
      avgDuration: '',
      orderCodes: `${grandOrders} order selesai`,
    });
    totalRow.font = { bold: true };
    totalRow.getCell('orderCount').alignment = { horizontal: 'center' };
    totalRow.getCell('paket4').alignment = { horizontal: 'center' };
    totalRow.getCell('paket7').alignment = { horizontal: 'center' };
    totalRow.getCell('satuan').alignment = { horizontal: 'center' };
    if (hasNonClothing) totalRow.getCell('nonClothing').alignment = { horizontal: 'center' };
    if (hasKiloanLain) totalRow.getCell('kiloanLain').alignment = { horizontal: 'right' };
    totalRow.getCell('estTotalKg').alignment = { horizontal: 'right' };
    totalRow.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3E8FF' } };
    });
  }

  // Sheet 2: Rincian Order Setrika (Kolom Terpisah — Volume Permanen Tanpa Nominal Uang)
  const s2 = workbook.addWorksheet('Rincian Order Setrika');
  s2.columns = [
    { header: 'Tanggal Selesai', key: 'completedDate', width: 20 },
    { header: 'Cabang', key: 'branch', width: 26 },
    { header: 'Kode Order', key: 'orderCode', width: 14 },
    { header: 'Nama Penyetrika', key: 'staffName', width: 24 },
    { header: 'Nama Pelanggan', key: 'customerName', width: 24 },
    { header: 'Paket 4 kg', key: 'paket4', width: 13 },
    { header: 'Paket 7 kg', key: 'paket7', width: 13 },
    { header: 'Satuan Pakaian (pcs)', key: 'satuan', width: 18 },
    ...(hasNonClothing ? [{ header: 'Non-Pakaian (Sepatu/Tas/Sandal)', key: 'nonClothing', width: 24 }] : []),
    ...(hasKiloanLain ? [{ header: 'Kiloan Lain (kg)', key: 'kiloanLain', width: 16 }] : []),
    { header: 'Est. Total (kg)', key: 'estTotalKg', width: 15 },
    { header: 'Durasi (menit)', key: 'duration', width: 15 },
    { header: 'Rincian Item', key: 'items', width: 42 },
  ];
  styleHeaderRow(s2.getRow(1), 'FF0F172A');

  params.detailLogs.forEach((log) => {
    const b = resolveIroningLogBreakdown(log);
    const row = s2.addRow({
      completedDate: new Date(log.completed_at).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      branch: params.storeNameMap[log.store_id] || getBranchNameById(log.store_id),
      orderCode: log.order_code,
      staffName: log.staff_name,
      customerName: log.customer_name,
      paket4: b.paket4KgCount,
      paket7: b.paket7KgCount,
      satuan: b.satuanPcsCount,
      ...(hasNonClothing ? { nonClothing: b.nonClothingPcsCount } : {}),
      ...(hasKiloanLain ? { kiloanLain: b.kiloanLainKg } : {}),
      estTotalKg: b.estimatedTotalKg,
      duration: Math.round(Number(log.duration_minutes || 0)),
      items: log.items_summary || '-',
    });
    row.getCell('paket4').alignment = { horizontal: 'center' };
    row.getCell('paket7').alignment = { horizontal: 'center' };
    row.getCell('satuan').alignment = { horizontal: 'center' };
    if (hasNonClothing) row.getCell('nonClothing').alignment = { horizontal: 'center' };
    if (hasKiloanLain) row.getCell('kiloanLain').alignment = { horizontal: 'right' };
    row.getCell('estTotalKg').alignment = { horizontal: 'right' };
    row.getCell('duration').alignment = { horizontal: 'center' };
  });

  const buffer = await workbook.xlsx.writeBuffer();
  downloadWorkbookBuffer(
    buffer,
    params.filename || `rekap-kinerja-setrika-laundrypro88-${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}
