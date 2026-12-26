import { jsPDF } from 'jspdf';
import type { PayrollPeriod, PayrollSlip, PayrollSlipItem } from '@/types/payroll';
import { PAYROLL_STATUS_LABELS } from '@/types/payroll';
import {
  computeItemSubtotal,
  computeSlipTotals,
  filterPrintableItems,
  formatDateIdShort,
  formatPayrollRp,
  formatPeriodMonthYear,
  formatSignedRp,
} from './payrollHelpers';

export interface PayrollPdfOptions {
  slip: PayrollSlip;
  period: PayrollPeriod;
  items: PayrollSlipItem[];
  paperSize?: 'a5' | 'a4';
  hideZeroRows?: boolean;
  mode?: 'download' | 'print';
}

export function exportPayrollSlipToPdf(options: PayrollPdfOptions): void {
  const {
    slip,
    period,
    items,
    paperSize = 'a5',
    hideZeroRows = true,
    mode = 'download',
  } = options;

  const isA5 = paperSize === 'a5';
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: paperSize,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = isA5 ? 10 : 16;
  const contentWidth = pageWidth - marginX * 2;
  const periodTitle = formatPeriodMonthYear(period.period_month, period.period_year).toUpperCase();

  let y = isA5 ? 10 : 14;

  // Header Banner
  doc.setFillColor(15, 23, 42); // slate-900
  doc.roundedRect(marginX, y, contentWidth, isA5 ? 18 : 22, 2.5, 2.5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA5 ? 12 : 15);
  doc.text('LAUNDRY PRO 88', marginX + 4, y + (isA5 ? 7 : 9));

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isA5 ? 8 : 9.5);
  doc.text(`GAJI BULAN ${periodTitle}`, marginX + 4, y + (isA5 ? 13 : 15.5));

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA5 ? 8 : 9.5);
  doc.text(
    `Status: ${PAYROLL_STATUS_LABELS[slip.status]}`,
    pageWidth - marginX - 4,
    y + (isA5 ? 7 : 9),
    { align: 'right' }
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isA5 ? 7 : 8.5);
  doc.text(
    `Cut-off: ${formatDateIdShort(period.start_date)} - ${formatDateIdShort(period.end_date)}`,
    pageWidth - marginX - 4,
    y + (isA5 ? 13 : 15.5),
    { align: 'right' }
  );

  y += isA5 ? 22 : 27;

  // Employee Identity Card
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(marginX, y, contentWidth, isA5 ? 14 : 16, 2, 2, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA5 ? 9 : 10.5);
  doc.text(
    `PEGAWAI: ${slip.employee_name_snapshot.toUpperCase()}`,
    marginX + 3.5,
    y + (isA5 ? 5.5 : 6.5)
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isA5 ? 7.8 : 9);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Jabatan: ${slip.position_label_snapshot}${slip.branch_name_snapshot ? `  |  Cabang: ${slip.branch_name_snapshot}` : ''}`,
    marginX + 3.5,
    y + (isA5 ? 10.8 : 12.2)
  );

  y += isA5 ? 18 : 21;

  // Column widths
  const colNo = isA5 ? 8 : 10;
  const colQty = isA5 ? 16 : 20;
  const colPrice = isA5 ? 26 : 34;
  const colTotal = isA5 ? 28 : 36;
  const colItem = contentWidth - colNo - colQty - colPrice - colTotal;

  const xNo = marginX;
  const xItem = xNo + colNo;
  const xQty = xItem + colItem;
  const xPrice = xQty + colQty;
  const xTotal = xPrice + colPrice;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 12) {
      doc.addPage();
      y = 14;
    }
  };

  const drawTableHeader = (sectionTitle: string, headerRgb: [number, number, number]) => {
    ensureSpace(14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isA5 ? 8.2 : 9.5);
    doc.setTextColor(headerRgb[0], headerRgb[1], headerRgb[2]);
    doc.text(sectionTitle, marginX, y);
    y += 2;

    const rowH = isA5 ? 6.2 : 7.2;
    doc.setFillColor(headerRgb[0], headerRgb[1], headerRgb[2]);
    doc.rect(marginX, y, contentWidth, rowH, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(isA5 ? 7.3 : 8.5);
    const textY = y + rowH - (isA5 ? 2 : 2.3);
    doc.text('No', xNo + 2, textY);
    doc.text('Item', xItem + 2, textY);
    doc.text('Jumlah', xQty + colQty - 2, textY, { align: 'right' });
    doc.text('Satuan Harga', xPrice + colPrice - 2, textY, { align: 'right' });
    doc.text('Total', xTotal + colTotal - 2, textY, { align: 'right' });
    y += rowH;
  };

  const earnings = filterPrintableItems(
    items.filter((i) => i.section === 'EARNING'),
    hideZeroRows
  );
  const deductions = filterPrintableItems(
    items.filter((i) => i.section === 'DEDUCTION'),
    hideZeroRows
  );
  const totals = computeSlipTotals(items, slip.rounded_take_home_pay);

  // A. PENDAPATAN
  drawTableHeader('A. PENDAPATAN', [29, 78, 216]);
  const rowH = isA5 ? 5.8 : 6.8;

  if (earnings.length === 0) {
    doc.setDrawColor(226, 232, 240);
    doc.rect(marginX, y, contentWidth, rowH);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(isA5 ? 7.3 : 8.5);
    doc.setTextColor(100, 116, 139);
    doc.text('Tidak ada item pendapatan', xItem + 2, y + rowH - 2);
    y += rowH;
  } else {
    earnings.forEach((it, idx) => {
      ensureSpace(rowH + 2);
      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, y, contentWidth, rowH, 'F');
      }
      doc.setDrawColor(226, 232, 240);
      doc.rect(marginX, y, contentWidth, rowH);

      const sub = computeItemSubtotal(it);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(isA5 ? 7.3 : 8.5);
      doc.setTextColor(15, 23, 42);
      const textY = y + rowH - (isA5 ? 1.8 : 2.1);

      const labelTruncated =
        it.item_label.length > (isA5 ? 30 : 40)
          ? `${it.item_label.slice(0, isA5 ? 28 : 38)}...`
          : it.item_label;

      doc.text(String(idx + 1), xNo + 2, textY);
      doc.text(labelTruncated, xItem + 2, textY);
      doc.text(Number(it.quantity).toLocaleString('id-ID'), xQty + colQty - 2, textY, { align: 'right' });
      doc.text(formatPayrollRp(it.unit_price), xPrice + colPrice - 2, textY, { align: 'right' });
      doc.setFont('helvetica', 'bold');
      doc.text(formatPayrollRp(sub), xTotal + colTotal - 2, textY, { align: 'right' });
      y += rowH;
    });
  }

  // Total Gaji Row
  ensureSpace(rowH + 4);
  doc.setFillColor(239, 246, 255);
  doc.setDrawColor(147, 197, 253);
  doc.rect(marginX, y, contentWidth, rowH + 0.6, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA5 ? 7.8 : 9);
  doc.setTextColor(30, 58, 138);
  doc.text('Total Gaji', xItem + 2, y + rowH - 1.6);
  doc.text(formatPayrollRp(totals.grossSalary), xTotal + colTotal - 2, y + rowH - 1.6, { align: 'right' });
  y += rowH + 5;

  // B. POTONGAN
  drawTableHeader('B. POTONGAN', [190, 18, 60]);
  if (deductions.length === 0) {
    doc.setDrawColor(226, 232, 240);
    doc.rect(marginX, y, contentWidth, rowH);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(isA5 ? 7.3 : 8.5);
    doc.setTextColor(100, 116, 139);
    doc.text('Tidak ada potongan', xItem + 2, y + rowH - 2);
    y += rowH;
  } else {
    deductions.forEach((it, idx) => {
      ensureSpace(rowH + 2);
      if (idx % 2 === 1) {
        doc.setFillColor(255, 241, 242);
        doc.rect(marginX, y, contentWidth, rowH, 'F');
      }
      doc.setDrawColor(226, 232, 240);
      doc.rect(marginX, y, contentWidth, rowH);

      const sub = computeItemSubtotal(it);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(isA5 ? 7.3 : 8.5);
      doc.setTextColor(15, 23, 42);
      const textY = y + rowH - (isA5 ? 1.8 : 2.1);

      doc.text(String(idx + 1), xNo + 2, textY);
      doc.text(it.item_label, xItem + 2, textY);
      doc.text(Number(it.quantity).toLocaleString('id-ID'), xQty + colQty - 2, textY, { align: 'right' });
      doc.text(formatPayrollRp(it.unit_price), xPrice + colPrice - 2, textY, { align: 'right' });
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(190, 18, 60);
      doc.text(`-${formatPayrollRp(sub)}`, xTotal + colTotal - 2, textY, { align: 'right' });
      y += rowH;
    });
  }

  // Total Potongan Row
  ensureSpace(rowH + 4);
  doc.setFillColor(255, 241, 242);
  doc.setDrawColor(253, 164, 175);
  doc.rect(marginX, y, contentWidth, rowH + 0.6, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA5 ? 7.8 : 9);
  doc.setTextColor(159, 18, 57);
  doc.text('Total Potongan', xItem + 2, y + rowH - 1.6);
  doc.text(`-${formatPayrollRp(totals.totalDeductions)}`, xTotal + colTotal - 2, y + rowH - 1.6, { align: 'right' });
  y += rowH + 6;

  // Final Summary Box (JUMLAH / DIGENAPIN)
  const summaryBoxH = totals.roundingDiff !== 0 ? (isA5 ? 22 : 26) : (isA5 ? 14 : 17);
  ensureSpace(summaryBoxH + 22);

  doc.setFillColor(6, 78, 59); // emerald-900
  doc.roundedRect(marginX, y, contentWidth, summaryBoxH, 2.5, 2.5, 'F');
  doc.setTextColor(255, 255, 255);

  if (totals.roundingDiff !== 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(isA5 ? 7.5 : 8.8);
    doc.text(
      `Gaji Bersih Terhitung: ${formatPayrollRp(totals.netSalaryCalculated)}   |   Selisih Pembulatan: ${formatSignedRp(totals.roundingDiff)}`,
      marginX + 4,
      y + (isA5 ? 6.5 : 8)
    );
    doc.setDrawColor(16, 185, 129);
    doc.line(marginX + 4, y + (isA5 ? 9.5 : 11.5), pageWidth - marginX - 4, y + (isA5 ? 9.5 : 11.5));

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isA5 ? 10 : 12.5);
    doc.text('JUMLAH / DIGENAPIN', marginX + 4, y + (isA5 ? 17 : 20.5));
    doc.text(formatPayrollRp(totals.roundedTakeHomePay), pageWidth - marginX - 4, y + (isA5 ? 17 : 20.5), {
      align: 'right',
    });
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isA5 ? 10 : 12.5);
    doc.text('JUMLAH / DIGENAPIN', marginX + 4, y + (isA5 ? 9 : 11));
    doc.text(formatPayrollRp(totals.roundedTakeHomePay), pageWidth - marginX - 4, y + (isA5 ? 9 : 11), {
      align: 'right',
    });
  }
  y += summaryBoxH + 5;

  if (slip.owner_notes) {
    ensureSpace(10);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(isA5 ? 7.5 : 8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Catatan Owner: ${slip.owner_notes}`, marginX, y);
    y += 6;
  }

  // Signature Footer
  ensureSpace(20);
  const sigY = Math.max(y + 4, pageHeight - 24);
  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isA5 ? 7.2 : 8.5);
  doc.text('Disiapkan oleh,', marginX + 8, sigY);
  doc.text('Diterima oleh,', pageWidth - marginX - 32, sigY);

  doc.setDrawColor(148, 163, 184);
  doc.line(marginX + 4, sigY + 12, marginX + 40, sigY + 12);
  doc.line(pageWidth - marginX - 40, sigY + 12, pageWidth - marginX - 4, sigY + 12);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('Owner Laundry Pro 88', marginX + 6, sigY + 16);
  doc.text(slip.employee_name_snapshot, pageWidth - marginX - 38, sigY + 16);

  const safeEmp = slip.employee_name_snapshot.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const ym = `${period.period_year}-${String(period.period_month).padStart(2, '0')}`;
  const filename = `Slip_Gaji_${safeEmp}_${ym}.pdf`;

  if (mode === 'print') {
    doc.autoPrint();
    const blobUrl = doc.output('bloburl');
    window.open(String(blobUrl), '_blank', 'noopener,noreferrer');
  } else {
    doc.save(filename);
  }
}
