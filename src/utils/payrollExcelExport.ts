import type ExcelJS from 'exceljs';
import type { PayrollPeriod, PayrollSlip, PayrollSlipItem } from '@/types/payroll';
import { PAYROLL_SOURCE_LABELS, PAYROLL_STATUS_LABELS } from '@/types/payroll';
import {
  computeItemSubtotal,
  formatDateIdShort,
  formatPeriodMonthYear,
  summarizeSlipCategories,
} from './payrollHelpers';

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

function styleHeaderRow(row: ExcelJS.Row, fillArgb = 'FF0F172A') {
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10.5 };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: fillArgb },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });
  row.height = 24;
}

export async function exportPayrollPeriodToExcel(params: {
  period: PayrollPeriod;
  slips: Array<PayrollSlip & { items: PayrollSlipItem[] }>;
}): Promise<void> {
  const { period, slips } = params;
  const Excel = await loadExcelJS();
  const workbook = new Excel.Workbook();
  workbook.creator = 'Laundry Pro 88 POS — Owner Payroll';
  workbook.created = new Date();

  const periodTitle = formatPeriodMonthYear(period.period_month, period.period_year);
  const ym = `${period.period_year}-${String(period.period_month).padStart(2, '0')}`;

  // =========================================================================
  // SHEET 1: REKAP TRANSFER GAJI
  // =========================================================================
  const s1 = workbook.addWorksheet('Rekap Transfer Gaji');
  s1.mergeCells('A1:N1');
  s1.getCell('A1').value = `REKAP TRANSFER GAJI BULANAN — LAUNDRY PRO 88 (${periodTitle.toUpperCase()})`;
  s1.getCell('A1').font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
  s1.getRow(1).height = 24;

  s1.mergeCells('A2:N2');
  s1.getCell('A2').value = `Cut-off: ${formatDateIdShort(period.start_date)} s/d ${formatDateIdShort(period.end_date)} • Total Pegawai: ${slips.length}`;
  s1.getCell('A2').font = { italic: true, size: 10, color: { argb: 'FF475569' } };
  s1.getRow(2).height = 18;

  const s1Headers = [
    'No',
    'Nama Pegawai',
    'Jabatan',
    'Cabang',
    'Gaji Pokok',
    'Jasa Setrika & Satuan',
    'Bonus & Lembur',
    'Total Gaji',
    'Potongan Kasbon',
    'Potongan Lainnya',
    'Gaji Bersih',
    'Pembulatan',
    'Total Dibayarkan (DIGENAPIN)',
    'Status',
  ];
  const headerRow1 = s1.addRow(s1Headers);
  styleHeaderRow(headerRow1, 'FF1E3A8A');

  const rpFormat = '#,##0;-#,##0;0';
  let sumBase = 0;
  let sumProd = 0;
  let sumBonus = 0;
  let sumGross = 0;
  let sumKasbon = 0;
  let sumOtherDed = 0;
  let sumNet = 0;
  let sumRoundDiff = 0;
  let sumPayable = 0;

  slips.forEach((slip, idx) => {
    const cat = summarizeSlipCategories(slip.items || []);
    const gross = Number(slip.gross_salary || 0);
    const net = Number(slip.net_salary_calculated || 0);
    const diff = Number(slip.rounding_diff || 0);
    const payable = Number(slip.rounded_take_home_pay || 0);

    sumBase += cat.baseSalary;
    sumProd += cat.productionCommission;
    sumBonus += cat.bonusAndOvertime;
    sumGross += gross;
    sumKasbon += cat.kasbonDeduction;
    sumOtherDed += cat.otherDeductions;
    sumNet += net;
    sumRoundDiff += diff;
    sumPayable += payable;

    const row = s1.addRow([
      idx + 1,
      slip.employee_name_snapshot,
      slip.position_label_snapshot,
      slip.branch_name_snapshot || '-',
      cat.baseSalary,
      cat.productionCommission,
      cat.bonusAndOvertime,
      gross,
      cat.kasbonDeduction,
      cat.otherDeductions,
      net,
      diff,
      payable,
      PAYROLL_STATUS_LABELS[slip.status],
    ]);

    for (let col = 5; col <= 13; col++) {
      row.getCell(col).numFmt = rpFormat;
      row.getCell(col).alignment = { horizontal: 'right' };
    }
    row.getCell(13).font = { bold: true, color: { argb: 'FF065F46' } };
    row.getCell(1).alignment = { horizontal: 'center' };
    row.getCell(14).alignment = { horizontal: 'center' };
  });

  const totalRow = s1.addRow([
    '',
    'TOTAL KESELURUHAN',
    '',
    '',
    sumBase,
    sumProd,
    sumBonus,
    sumGross,
    sumKasbon,
    sumOtherDed,
    sumNet,
    sumRoundDiff,
    sumPayable,
    '',
  ]);
  totalRow.eachCell((cell, colNumber) => {
    cell.font = { bold: true, size: 10.5, color: { argb: 'FF0F172A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    if (colNumber >= 5 && colNumber <= 13) {
      cell.numFmt = rpFormat;
      cell.alignment = { horizontal: 'right' };
    }
  });
  totalRow.height = 24;

  s1.columns = [
    { width: 6 },
    { width: 22 },
    { width: 18 },
    { width: 24 },
    { width: 15 },
    { width: 18 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 14 },
    { width: 22 },
    { width: 16 },
  ];

  // =========================================================================
  // SHEET 2: RINCIAN SELURUH KOMPONEN GAJI
  // =========================================================================
  const s2 = workbook.addWorksheet('Rincian Komponen Gaji');
  const headerRow2 = s2.addRow([
    'Nama Pegawai',
    'Jabatan',
    'Cabang',
    'Status Slip',
    'Bagian',
    'Kode Item',
    'Item',
    'Jumlah',
    'Satuan Harga',
    'Subtotal',
    'Sumber Data',
    'Edit Manual Owner',
  ]);
  styleHeaderRow(headerRow2, 'FF0F766E');

  for (const slip of slips) {
    const sortedItems = [...(slip.items || [])].sort((a, b) => {
      if (a.section !== b.section) return a.section === 'EARNING' ? -1 : 1;
      return (a.sort_order ?? 0) - (b.sort_order ?? 0);
    });

    for (const item of sortedItems) {
      const sub = computeItemSubtotal(item);
      const row = s2.addRow([
        slip.employee_name_snapshot,
        slip.position_label_snapshot,
        slip.branch_name_snapshot || '-',
        PAYROLL_STATUS_LABELS[slip.status],
        item.section === 'EARNING' ? 'PENDAPATAN' : 'POTONGAN',
        item.item_code,
        item.item_label,
        Number(item.quantity || 0),
        Number(item.unit_price || 0),
        item.section === 'DEDUCTION' ? -sub : sub,
        PAYROLL_SOURCE_LABELS[item.source_type],
        item.is_overridden_by_owner ? 'Ya' : 'Tidak',
      ]);

      row.getCell(8).numFmt = '#,##0.##';
      row.getCell(8).alignment = { horizontal: 'right' };
      row.getCell(9).numFmt = rpFormat;
      row.getCell(9).alignment = { horizontal: 'right' };
      row.getCell(10).numFmt = rpFormat;
      row.getCell(10).alignment = { horizontal: 'right' };
      if (item.section === 'DEDUCTION') {
        row.getCell(10).font = { color: { argb: 'FFBE123C' } };
      }
    }
  }

  s2.columns = [
    { width: 22 },
    { width: 16 },
    { width: 24 },
    { width: 15 },
    { width: 14 },
    { width: 20 },
    { width: 32 },
    { width: 11 },
    { width: 15 },
    { width: 16 },
    { width: 18 },
    { width: 16 },
  ];

  const buffer = await workbook.xlsx.writeBuffer();
  downloadWorkbookBuffer(buffer, `Rekap_Gaji_LaundryPro88_${ym}.xlsx`);
}
