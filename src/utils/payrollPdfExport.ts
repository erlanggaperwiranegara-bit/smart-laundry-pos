import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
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

/**
 * Builds a deterministic, scannable digital signature verification text for the Owner QR code.
 */
export function buildOwnerSignatureQrPayload(params: {
  slip: PayrollSlip;
  period: PayrollPeriod;
  roundedTakeHomePay: number;
}): string {
  const { slip, period, roundedTakeHomePay } = params;
  const periodLabel = formatPeriodMonthYear(period.period_month, period.period_year);
  const shortId = String(slip.id || 'SLIP').slice(0, 8).toUpperCase();
  const signedDate = formatDateIdShort(slip.paid_at || period.finalized_at || slip.updated_at || period.end_date);
  return [
    'TTD SAH - LAUNDRY PRO 88',
    'Disahkan: Owner Laundry Pro 88',
    `Pegawai: ${slip.employee_name_snapshot} (${slip.position_label_snapshot})`,
    ...(slip.branch_name_snapshot ? [`Cabang: ${slip.branch_name_snapshot}`] : []),
    `Periode: ${periodLabel}`,
    `Total Diterima: ${formatPayrollRp(roundedTakeHomePay)}`,
    `Status: ${PAYROLL_STATUS_LABELS[slip.status]}`,
    `Tgl: ${signedDate}`,
    `ID Slip: ${shortId}`,
  ].join('\n');
}

/**
 * Draws a crisp vector QR code directly into jsPDF (no raster blur at any print DPI).
 */
function drawVectorQrCode(
  doc: jsPDF,
  payload: string,
  x: number,
  y: number,
  sizeMm: number
): void {
  const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
  const moduleCount = qr.modules.size;
  const quietModules = 2;
  const totalModules = moduleCount + quietModules * 2;
  const cellSize = sizeMm / totalModules;

  // White quiet-zone background + subtle border for reliable camera scanning
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(x, y, sizeMm, sizeMm, 1.2, 1.2, 'FD');

  doc.setFillColor(15, 23, 42); // slate-900 (high contrast)
  const data = qr.modules.data;
  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (data[row * moduleCount + col]) {
        doc.rect(
          x + (col + quietModules) * cellSize,
          y + (row + quietModules) * cellSize,
          cellSize + 0.02,
          cellSize + 0.02,
          'F'
        );
      }
    }
  }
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

  // Clean 3-column layout: No | Item | Total (Jumlah & Satuan Harga excluded per Owner instruction)
  const colNo = isA5 ? 10 : 12;
  const colTotal = isA5 ? 32 : 42;
  const colItem = contentWidth - colNo - colTotal;

  const xNo = marginX;
  const xItem = xNo + colNo;
  const xTotal = xItem + colItem;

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

    const rowH = isA5 ? 6.4 : 7.4;
    doc.setFillColor(headerRgb[0], headerRgb[1], headerRgb[2]);
    doc.rect(marginX, y, contentWidth, rowH, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(isA5 ? 7.5 : 8.8);
    const textY = y + rowH - (isA5 ? 2 : 2.3);
    doc.text('No', xNo + 2.5, textY);
    doc.text('Item', xItem + 2.5, textY);
    doc.text('Total', xTotal + colTotal - 2.5, textY, { align: 'right' });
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
  const rowH = isA5 ? 6 : 7;

  if (earnings.length === 0) {
    doc.setDrawColor(226, 232, 240);
    doc.rect(marginX, y, contentWidth, rowH);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(isA5 ? 7.5 : 8.8);
    doc.setTextColor(100, 116, 139);
    doc.text('Tidak ada item pendapatan', xItem + 2.5, y + rowH - 2);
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
      doc.setFontSize(isA5 ? 7.8 : 9);
      doc.setTextColor(15, 23, 42);
      const textY = y + rowH - (isA5 ? 1.9 : 2.2);

      const maxChars = isA5 ? 48 : 66;
      const labelTruncated =
        it.item_label.length > maxChars
          ? `${it.item_label.slice(0, maxChars - 2)}...`
          : it.item_label;

      doc.text(String(idx + 1), xNo + 2.5, textY);
      doc.text(labelTruncated, xItem + 2.5, textY);
      doc.setFont('helvetica', 'bold');
      doc.text(formatPayrollRp(sub), xTotal + colTotal - 2.5, textY, { align: 'right' });
      y += rowH;
    });
  }

  // Total Gaji Row
  ensureSpace(rowH + 4);
  doc.setFillColor(239, 246, 255);
  doc.setDrawColor(147, 197, 253);
  doc.rect(marginX, y, contentWidth, rowH + 0.6, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA5 ? 8 : 9.2);
  doc.setTextColor(30, 58, 138);
  doc.text('Total Gaji', xItem + 2.5, y + rowH - 1.7);
  doc.text(formatPayrollRp(totals.grossSalary), xTotal + colTotal - 2.5, y + rowH - 1.7, {
    align: 'right',
  });
  y += rowH + 5;

  // B. POTONGAN
  drawTableHeader('B. POTONGAN', [190, 18, 60]);
  if (deductions.length === 0) {
    doc.setDrawColor(226, 232, 240);
    doc.rect(marginX, y, contentWidth, rowH);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(isA5 ? 7.5 : 8.8);
    doc.setTextColor(100, 116, 139);
    doc.text('Tidak ada potongan', xItem + 2.5, y + rowH - 2);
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
      doc.setFontSize(isA5 ? 7.8 : 9);
      doc.setTextColor(15, 23, 42);
      const textY = y + rowH - (isA5 ? 1.9 : 2.2);

      const maxChars = isA5 ? 48 : 66;
      const labelTruncated =
        it.item_label.length > maxChars
          ? `${it.item_label.slice(0, maxChars - 2)}...`
          : it.item_label;

      doc.text(String(idx + 1), xNo + 2.5, textY);
      doc.text(labelTruncated, xItem + 2.5, textY);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(190, 18, 60);
      doc.text(`-${formatPayrollRp(sub)}`, xTotal + colTotal - 2.5, textY, { align: 'right' });
      y += rowH;
    });
  }

  // Total Potongan Row
  ensureSpace(rowH + 4);
  doc.setFillColor(255, 241, 242);
  doc.setDrawColor(253, 164, 175);
  doc.rect(marginX, y, contentWidth, rowH + 0.6, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA5 ? 8 : 9.2);
  doc.setTextColor(159, 18, 57);
  doc.text('Total Potongan', xItem + 2.5, y + rowH - 1.7);
  doc.text(`-${formatPayrollRp(totals.totalDeductions)}`, xTotal + colTotal - 2.5, y + rowH - 1.7, {
    align: 'right',
  });
  y += rowH + 6;

  // Final Summary Box (JUMLAH / DIGENAPIN)
  const summaryBoxH = totals.roundingDiff !== 0 ? (isA5 ? 22 : 26) : (isA5 ? 14 : 17);
  const sigBlockHeight = isA5 ? 38 : 46;
  ensureSpace(summaryBoxH + sigBlockHeight);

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
    doc.text(
      formatPayrollRp(totals.roundedTakeHomePay),
      pageWidth - marginX - 4,
      y + (isA5 ? 17 : 20.5),
      { align: 'right' }
    );
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isA5 ? 10 : 12.5);
    doc.text('JUMLAH / DIGENAPIN', marginX + 4, y + (isA5 ? 9 : 11));
    doc.text(
      formatPayrollRp(totals.roundedTakeHomePay),
      pageWidth - marginX - 4,
      y + (isA5 ? 9 : 11),
      { align: 'right' }
    );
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

  // Signature Footer with Vector Owner Digital-Signature QR Code ("Barcode TTD Owner")
  ensureSpace(sigBlockHeight);
  const qrSize = isA5 ? 20 : 25;
  const sigTopY = Math.max(y + 4, pageHeight - sigBlockHeight - 2);
  const leftCenterX = marginX + (isA5 ? 23 : 28);
  const rightCenterX = pageWidth - marginX - (isA5 ? 23 : 28);
  const lineHalfW = isA5 ? 19 : 23;
  const lineY = sigTopY + 5 + qrSize + 2;

  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isA5 ? 7.5 : 8.8);
  doc.text('Disiapkan & disahkan oleh,', leftCenterX, sigTopY, { align: 'center' });
  doc.text('Diterima oleh,', rightCenterX, sigTopY, { align: 'center' });

  // Owner QR Code Signature
  const qrPayload = buildOwnerSignatureQrPayload({
    slip,
    period,
    roundedTakeHomePay: totals.roundedTakeHomePay,
  });
  drawVectorQrCode(doc, qrPayload, leftCenterX - qrSize / 2, sigTopY + 3.5, qrSize);

  // Signature lines
  doc.setDrawColor(148, 163, 184);
  doc.line(leftCenterX - lineHalfW, lineY, leftCenterX + lineHalfW, lineY);
  doc.line(rightCenterX - lineHalfW, lineY, rightCenterX + lineHalfW, lineY);

  // Names
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA5 ? 7.8 : 9);
  doc.setTextColor(15, 23, 42);
  doc.text('Owner Laundry Pro 88', leftCenterX, lineY + 4.2, { align: 'center' });
  doc.text(slip.employee_name_snapshot, rightCenterX, lineY + 4.2, { align: 'center' });

  // Tiny digital verification caption under Owner name
  const shortId = String(slip.id || 'SLIP').slice(0, 8).toUpperCase();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isA5 ? 6 : 6.8);
  doc.setTextColor(100, 116, 139);
  doc.text(`TTD Digital QR • ID: ${shortId}`, leftCenterX, lineY + 7.6, { align: 'center' });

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
