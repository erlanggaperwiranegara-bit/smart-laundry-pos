import {
  COMPACT_RECEIPT_TERMS_3_POINTS,
  DEFAULT_RECEIPT_TERMS,
  SELF_SERVICE_TERMS_3_POINTS,
  formatDateTimeID,
  formatPaymentMethodLabel,
  formatRp,
  getLast4Phone,
  getOrderDisplayCode,
  getRemainingBalance,
  type LaundryOrder88,
  type ThermalPrintMode,
} from '@/types/laundryPro88';
import {
  computeEstimatedSessionWIB,
  formatDateTimeWIB,
  formatStoreHours,
} from '@/utils/estimatedSession';
import { buildProductionBags, type ProductionBag } from '@/utils/productionBags';

export type ThermalPaperWidth = 58 | 80;
export type ThermalPrintMethod = 'rawbt' | 'web_bluetooth' | 'browser';

export interface ThermalPrinterSettings {
  paperWidth: ThermalPaperWidth;
  printMethod: ThermalPrintMethod;
  lastBluetoothDeviceName?: string | null;
}

export const THERMAL_PRINTER_STORAGE_KEY = 'lp88_thermal_printer_settings_v1';

export const PRINT_METHOD_LABELS: Record<ThermalPrintMethod, string> = {
  rawbt: 'RawBT (Android Bluetooth Classic)',
  web_bluetooth: 'Web Bluetooth (BLE)',
  browser: 'Cetak Browser Standar',
};

export function detectDefaultPrintMethod(): ThermalPrintMethod {
  if (typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '')) {
    return 'rawbt';
  }
  return 'browser';
}

export function getDefaultPrinterSettings(): ThermalPrinterSettings {
  return {
    paperWidth: 58,
    printMethod: detectDefaultPrintMethod(),
    lastBluetoothDeviceName: null,
  };
}

export function loadPrinterSettings(): ThermalPrinterSettings {
  const defaults = getDefaultPrinterSettings();
  if (typeof localStorage === 'undefined') return defaults;
  try {
    const raw = localStorage.getItem(THERMAL_PRINTER_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<ThermalPrinterSettings>;
    const paperWidth: ThermalPaperWidth = parsed.paperWidth === 80 ? 80 : 58;
    const printMethod: ThermalPrintMethod =
      parsed.printMethod === 'rawbt' ||
      parsed.printMethod === 'web_bluetooth' ||
      parsed.printMethod === 'browser'
        ? parsed.printMethod
        : defaults.printMethod;
    return {
      paperWidth,
      printMethod,
      lastBluetoothDeviceName: parsed.lastBluetoothDeviceName ?? null,
    };
  } catch {
    return defaults;
  }
}

export function savePrinterSettings(settings: ThermalPrinterSettings): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(THERMAL_PRINTER_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function getColumnsForPaperWidth(paperWidth: ThermalPaperWidth): number {
  return paperWidth === 80 ? 48 : 32;
}

/**
 * Strips emojis and normalizes Unicode punctuation to clean printable ASCII
 * so thermal ESC/POS printers never output garbled bytes.
 */
export function sanitizeEscPosText(input: string): string {
  return String(input || '')
    .replace(/[•·]/g, '-')
    .replace(/[—–]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/→/g, '->')
    .replace(/×/g, 'x')
    .replace(/[^\x20-\x7E\n]/g, '')
    .replace(/[ \t]+/g, ' ');
}

export function wrapTextLines(text: string, cols: number): string[] {
  const cleaned = sanitizeEscPosText(text).trim();
  if (!cleaned) return [];
  const paragraphs = cleaned.split('\n');
  const out: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }
    const words = trimmed.split(' ');
    let line = '';
    for (const word of words) {
      if (!word) continue;
      if (!line) {
        if (word.length <= cols) {
          line = word;
        } else {
          for (let i = 0; i < word.length; i += cols) {
            out.push(word.slice(i, i + cols));
          }
        }
      } else if (line.length + 1 + word.length <= cols) {
        line += ` ${word}`;
      } else {
        out.push(line);
        if (word.length <= cols) {
          line = word;
        } else {
          for (let i = 0; i < word.length; i += cols) {
            const chunk = word.slice(i, i + cols);
            if (chunk.length === cols) {
              out.push(chunk);
              line = '';
            } else {
              line = chunk;
            }
          }
        }
      }
    }
    if (line) out.push(line);
  }

  return out;
}

export function formatTwoColumnLine(left: string, right: string, cols: number): string[] {
  const cleanLeft = sanitizeEscPosText(left).trim();
  const cleanRight = sanitizeEscPosText(right).trim();
  if (!cleanRight) return wrapTextLines(cleanLeft, cols);

  const minGap = 1;
  if (cleanLeft.length + minGap + cleanRight.length <= cols) {
    const spaces = cols - cleanLeft.length - cleanRight.length;
    return [`${cleanLeft}${' '.repeat(spaces)}${cleanRight}`];
  }

  // Wrap left text and right-align right value on the last line if it fits, else next line
  const leftLines = wrapTextLines(cleanLeft, cols);
  if (leftLines.length === 0) {
    const pad = Math.max(0, cols - cleanRight.length);
    return [`${' '.repeat(pad)}${cleanRight}`];
  }
  const lastIdx = leftLines.length - 1;
  if (leftLines[lastIdx].length + minGap + cleanRight.length <= cols) {
    const spaces = cols - leftLines[lastIdx].length - cleanRight.length;
    leftLines[lastIdx] = `${leftLines[lastIdx]}${' '.repeat(spaces)}${cleanRight}`;
    return leftLines;
  }
  const pad = Math.max(0, cols - cleanRight.length);
  leftLines.push(`${' '.repeat(pad)}${cleanRight}`);
  return leftLines;
}

const ESC = 0x1b;
const GS = 0x1d;

const CMD = {
  INIT: new Uint8Array([ESC, 0x40]),
  ALIGN_LEFT: new Uint8Array([ESC, 0x61, 0x00]),
  ALIGN_CENTER: new Uint8Array([ESC, 0x61, 0x01]),
  BOLD_ON: new Uint8Array([ESC, 0x45, 0x01]),
  BOLD_OFF: new Uint8Array([ESC, 0x45, 0x00]),
  SIZE_NORMAL: new Uint8Array([GS, 0x21, 0x00]),
  SIZE_DOUBLE_HEIGHT: new Uint8Array([GS, 0x21, 0x01]),
  SIZE_DOUBLE: new Uint8Array([GS, 0x21, 0x11]),
  FEED_3: new Uint8Array([ESC, 0x64, 0x03]),
  FEED_4: new Uint8Array([ESC, 0x64, 0x04]),
  CUT_PARTIAL: new Uint8Array([GS, 0x56, 0x42, 0x00]),
};

function encodeAscii(str: string): Uint8Array {
  const safe = sanitizeEscPosText(str);
  const out = new Uint8Array(safe.length);
  for (let i = 0; i < safe.length; i++) {
    out[i] = safe.charCodeAt(i) & 0x7f;
  }
  return out;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, arr) => sum + arr.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

export interface EscPosStoreInfo {
  name: string;
  address?: string | null;
  phone?: string | null;
  receipt_terms?: string | null;
  open_hour?: string | null;
  close_hour?: string | null;
  instagram_handle?: string | null;
}

export function buildProductionBagsEscPosBytes(
  bags: ProductionBag[],
  storeName: string,
  paperWidth: ThermalPaperWidth = 58
): Uint8Array {
  const cols = getColumnsForPaperWidth(paperWidth);
  const divider = '-'.repeat(cols);
  const thickDivider = '='.repeat(cols);
  const shortBranch =
    storeName.replace(/^Laundry Pro 88\s*[-–]\s*/i, '').trim().toUpperCase() || 'OUTLET';

  const chunks: Uint8Array[] = [CMD.INIT];
  const pushLine = (line = '') => chunks.push(encodeAscii(`${line}\n`));
  const pushLines = (lines: string[]) => {
    for (const l of lines) pushLine(l);
  };

  bags.forEach((bag, idx) => {
    chunks.push(CMD.ALIGN_CENTER, CMD.BOLD_ON);
    pushLine(thickDivider);
    pushLine(`LABEL PRODUKSI - ${shortBranch}`);
    chunks.push(CMD.SIZE_DOUBLE);
    pushLine(bag.codeWithBag);
    chunks.push(CMD.SIZE_NORMAL);
    pushLine(`[${bag.urgencyLabel}] | [${bag.paymentBannerLabel}]`);
    chunks.push(CMD.BOLD_OFF, CMD.ALIGN_LEFT);
    pushLine(divider);

    pushLines(formatTwoColumnLine('Masuk :', bag.entryDisplay, cols));
    chunks.push(CMD.BOLD_ON);
    pushLines(formatTwoColumnLine('Target:', bag.targetSessionDisplay, cols));
    pushLines(wrapTextLines(`${bag.customerName} [..${bag.phoneLast4}]`, cols));
    if (bag.totalQtyPcs != null) {
      pushLine(
        bag.totalBags > 1
          ? `Total Order (${bag.totalBags} bag): ${bag.totalQtyPcs} pcs`
          : `Total Order: ${bag.totalQtyPcs} pcs`
      );
    }
    chunks.push(CMD.BOLD_OFF);
    pushLine(divider);

    if (bag.routeBanner) {
      chunks.push(CMD.ALIGN_CENTER, CMD.BOLD_ON);
      pushLine(bag.routeBanner);
      if (bag.routeSubNote) pushLine(bag.routeSubNote);
      chunks.push(CMD.BOLD_OFF, CMD.ALIGN_LEFT);
    }

    for (const it of bag.items) {
      pushLines(wrapTextLines(`- ${it.serviceName} (${it.qtyLabel})`, cols));
    }
    if (bag.hasDeliveryAddon) {
      pushLine('(+ Delivery Pickup)');
    }

    pushLine(divider);
    pushLines(wrapTextLines(`Parfum: ${bag.perfume}`, cols));
    if (bag.conditionNotes) {
      pushLines(wrapTextLines(`Catatan: ${bag.conditionNotes}`, cols));
    }
    pushLine(divider);

    for (const stage of bag.checklistStages) {
      pushLines(formatTwoColumnLine(`[ ] ${stage}`, '(Jml: ___ pcs)', cols));
    }
    pushLines(formatTwoColumnLine('[ ] Packing / Rak:', '________', cols));
    pushLine(thickDivider);

    if (idx < bags.length - 1) {
      chunks.push(CMD.FEED_3, CMD.ALIGN_CENTER);
      pushLine('- - - POTONG DI SINI - - -');
      chunks.push(CMD.ALIGN_LEFT, CMD.CUT_PARTIAL);
    }
  });

  chunks.push(CMD.FEED_4, CMD.CUT_PARTIAL);
  return concatBytes(chunks);
}

export function buildOrderReceiptEscPosBytes(
  order: LaundryOrder88,
  store: EscPosStoreInfo,
  options: {
    paperWidth?: ThermalPaperWidth;
    mode?: ThermalPrintMode;
    cashierName?: string | null;
    includeFullTerms?: boolean;
  } = {}
): Uint8Array {
  const paperWidth: ThermalPaperWidth = options.paperWidth === 80 ? 80 : 58;
  const mode: ThermalPrintMode =
    options.mode || (order.is_instant_order ? 'receipt_only' : 'both');
  const cols = getColumnsForPaperWidth(paperWidth);
  const divider = '-'.repeat(cols);
  const thickDivider = '='.repeat(cols);

  const code = getOrderDisplayCode(order);
  const last4 = getLast4Phone(order.customer_phone);
  const remaining = getRemainingBalance(order);
  const shortBranch =
    (store.name || 'Laundry Pro 88').replace(/^Laundry Pro 88\s*[-–]\s*/i, '').trim().toUpperCase() || 'OUTLET';
  const hoursStr = formatStoreHours(store.open_hour, store.close_hour, '-');
  const igHandle = store.instagram_handle || '@laundrypro88';
  const entryStr = formatDateTimeWIB(order.order_date || order.created_at);
  const estSession = computeEstimatedSessionWIB({
    orderDate: order.order_date || order.created_at,
    estimatedCompletion: order.estimated_completion,
    closeHour: store.close_hour,
    isInstantOrder: Boolean(order.is_instant_order),
  });

  const paidAmount =
    order.payment_status === 'completed'
      ? Number(order.total_amount || 0)
      : order.payment_status === 'down_payment'
        ? Number(order.payment_amount || 0)
        : 0;
  const isCash = String(order.payment_method || '').toLowerCase() === 'cash';
  const rawCash = order.cash_received != null ? Number(order.cash_received) : null;
  const hasCashDetails = isCash && rawCash !== null && Number.isFinite(rawCash) && rawCash > 0;
  const cashChange = hasCashDetails
    ? order.change_amount != null && Number.isFinite(Number(order.change_amount))
      ? Math.max(0, Number(order.change_amount))
      : Math.max(0, rawCash - paidAmount)
    : 0;
  const paymentStatusText =
    order.payment_status === 'completed'
      ? `LUNAS (${formatPaymentMethodLabel(order.payment_method)})`
      : order.payment_status === 'down_payment'
        ? 'BELUM LUNAS (DP)'
        : 'BELUM LUNAS';

  const statusFinalLine = order.is_instant_order
    ? order.payment_status === 'completed'
      ? 'LUNAS / SELESAI'
      : 'BELUM LUNAS'
    : order.payment_status === 'completed'
      ? 'LUNAS'
      : 'BELUM LUNAS';

  const chunks: Uint8Array[] = [CMD.INIT];

  const pushLine = (line = '') => {
    chunks.push(encodeAscii(`${line}\n`));
  };

  const pushLines = (lines: string[]) => {
    for (const l of lines) pushLine(l);
  };

  const appendReceiptSection = () => {
    // Plain white header: LAUNDRY PRO 88 + CAB. [NAMA CABANG]
    chunks.push(CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.SIZE_DOUBLE_HEIGHT);
    pushLine('LAUNDRY PRO 88');
    chunks.push(CMD.SIZE_NORMAL);
    pushLines(wrapTextLines(`CAB. ${shortBranch}`, cols));
    chunks.push(CMD.BOLD_OFF);
    if (store.address) {
      pushLines(wrapTextLines(store.address, cols));
    }
    pushLine(`WA: ${sanitizeEscPosText(store.phone || '-')} | ${hoursStr}`);
    pushLine(thickDivider);

    // Order Code highlight
    chunks.push(CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.SIZE_DOUBLE);
    pushLine(code);
    chunks.push(CMD.SIZE_NORMAL, CMD.BOLD_OFF, CMD.ALIGN_LEFT);
    pushLine(divider);

    // Info Order
    pushLines(formatTwoColumnLine('Masuk :', entryStr, cols));
    if (options.cashierName) {
      pushLines(formatTwoColumnLine('Kasir :', options.cashierName, cols));
    }
    if (order.is_instant_order) {
      chunks.push(CMD.BOLD_ON);
      pushLines(formatTwoColumnLine('Tipe  :', 'SELF SERVICE (INSTAN)', cols));
      chunks.push(CMD.BOLD_OFF);
    } else {
      chunks.push(CMD.BOLD_ON);
      pushLines(formatTwoColumnLine('Est.  :', estSession.display, cols));
      chunks.push(CMD.BOLD_OFF);
    }
    pushLine(divider);

    chunks.push(CMD.BOLD_ON);
    pushLines(wrapTextLines(`${order.customer_name} (..${last4})`, cols));
    pushLines(wrapTextLines(`BAYAR: ${paymentStatusText}`, cols));
    chunks.push(CMD.BOLD_OFF);
    pushLine(divider);

    // Rincian Item
    for (const item of order.order_items || []) {
      const qtyStr =
        item.service_type === 'kilo' && item.weight_kg
          ? `${item.weight_kg} kg x @ ${formatRp(item.service_price)}`
          : `${item.quantity} x @ ${formatRp(item.service_price)}`;
      pushLines(wrapTextLines(item.service_name, cols));
      pushLines(formatTwoColumnLine(`  ${qtyStr}`, formatRp(item.line_total), cols));
    }

    pushLine(divider);
    if (
      !order.is_instant_order &&
      order.perfume &&
      order.perfume.trim().toLowerCase() !== 'tanpa parfum'
    ) {
      pushLines(formatTwoColumnLine('Parfum:', order.perfume, cols));
      pushLine(divider);
    }

    // Ringkasan Pembayaran
    pushLines(formatTwoColumnLine('Subtotal', formatRp(order.subtotal), cols));
    if (order.discount_amount && order.discount_amount > 0) {
      const discLabel =
        order.discount_type === 'percent' && order.discount_value
          ? `Diskon (${order.discount_value}%)`
          : 'Diskon';
      pushLines(formatTwoColumnLine(discLabel, `-${formatRp(order.discount_amount)}`, cols));
    }

    chunks.push(CMD.BOLD_ON);
    pushLines(formatTwoColumnLine('TOTAL', formatRp(order.total_amount), cols));
    chunks.push(CMD.BOLD_OFF);

    if (hasCashDetails && rawCash !== null) {
      pushLines(formatTwoColumnLine('Bayar (Cash)', formatRp(rawCash), cols));
      pushLines(formatTwoColumnLine('Kembalian', formatRp(cashChange), cols));
    }
    if (remaining > 0) {
      if (order.payment_status === 'down_payment' && paidAmount > 0) {
        pushLines(formatTwoColumnLine('DP Dibayar', formatRp(paidAmount), cols));
      }
      chunks.push(CMD.BOLD_ON);
      pushLines(formatTwoColumnLine('SISA TAGIHAN', formatRp(remaining), cols));
      chunks.push(CMD.BOLD_OFF);
    }
    chunks.push(CMD.BOLD_ON);
    pushLines(formatTwoColumnLine('Status', statusFinalLine, cols));
    chunks.push(CMD.BOLD_OFF);

    pushLine(divider);

    // S&K Hemat Kertas (3 poin) atau S&K Lengkap (8 poin) / Self Service (3 poin)
    const termsLines = order.is_instant_order
      ? SELF_SERVICE_TERMS_3_POINTS
      : options.includeFullTerms
        ? (store.receipt_terms || DEFAULT_RECEIPT_TERMS).trim().split('\n')
        : [...COMPACT_RECEIPT_TERMS_3_POINTS, '*S&K lengkap 8 poin ada di WA.'];
    for (const tLine of termsLines) {
      pushLines(wrapTextLines(tLine, cols));
    }
    pushLine(divider);
    chunks.push(CMD.ALIGN_CENTER, CMD.BOLD_ON);
    pushLines(wrapTextLines('Terima Kasih - Laundry Pro 88', cols));
    chunks.push(CMD.BOLD_OFF);
    pushLines(wrapTextLines(`IG: ${igHandle}`, cols));
    chunks.push(CMD.ALIGN_LEFT);
  };

  if (mode === 'receipt_only') {
    appendReceiptSection();
    chunks.push(CMD.FEED_4, CMD.CUT_PARTIAL);
    return concatBytes(chunks);
  }

  const bags = buildProductionBags(order, { closeHour: store.close_hour });
  if (mode === 'label_only') {
    if (bags.length === 0) {
      chunks.push(CMD.FEED_3);
      return concatBytes(chunks);
    }
    return buildProductionBagsEscPosBytes(bags, store.name || 'Laundry Pro 88', paperWidth);
  }

  // mode === 'both'
  appendReceiptSection();
  if (bags.length > 0) {
    chunks.push(CMD.FEED_3, CMD.ALIGN_CENTER);
    pushLine('- - - POTONG DI SINI - - -');
    chunks.push(CMD.ALIGN_LEFT, CMD.CUT_PARTIAL);
    const bagBytes = buildProductionBagsEscPosBytes(bags, store.name || 'Laundry Pro 88', paperWidth);
    return concatBytes([...chunks, bagBytes]);
  }

  chunks.push(CMD.FEED_4, CMD.CUT_PARTIAL);
  return concatBytes(chunks);
}

export function buildTestPrintEscPosBytes(
  storeName: string,
  paperWidth: ThermalPaperWidth,
  methodLabel: string
): Uint8Array {
  const cols = getColumnsForPaperWidth(paperWidth);
  const divider = '-'.repeat(cols);
  const nowStr = formatDateTimeID(new Date().toISOString());

  const chunks: Uint8Array[] = [CMD.INIT, CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.SIZE_DOUBLE_HEIGHT];
  const pushLine = (line = '') => chunks.push(encodeAscii(`${line}\n`));

  pushLine('LAUNDRY PRO 88');
  chunks.push(CMD.SIZE_NORMAL);
  pushLine('TEST PRINT THERMAL OK');
  chunks.push(CMD.BOLD_OFF, CMD.ALIGN_LEFT);
  pushLine(divider);
  for (const l of formatTwoColumnLine('Cabang:', storeName || 'Laundry Pro 88', cols)) pushLine(l);
  for (const l of formatTwoColumnLine('Ukuran Kertas:', `${paperWidth}mm (${cols} kar)`, cols)) pushLine(l);
  for (const l of formatTwoColumnLine('Metode:', methodLabel, cols)) pushLine(l);
  for (const l of formatTwoColumnLine('Jam Cetak:', nowStr, cols)) pushLine(l);
  pushLine(divider);
  chunks.push(CMD.ALIGN_CENTER);
  pushLine('Printer siap digunakan!');
  chunks.push(CMD.ALIGN_LEFT, CMD.FEED_4, CMD.CUT_PARTIAL);

  return concatBytes(chunks);
}

export function buildTestPrintHtml(storeName: string, paperWidth: ThermalPaperWidth): string {
  const contentWidthMm = paperWidth === 58 ? 52 : 72;
  const nowStr = formatDateTimeID(new Date().toISOString());
  const safeStore = String(storeName || 'Laundry Pro 88')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Test Print Thermal (${paperWidth}mm)</title>
<style>
  * { box-sizing: border-box; }
  @page { size: ${paperWidth}mm auto; margin: 2mm 0; }
  body {
    font-family: 'Courier New', Courier, monospace;
    width: ${contentWidthMm}mm;
    max-width: ${contentWidthMm}mm;
    margin: 0 auto;
    padding: 2mm 1.5mm;
    font-size: ${paperWidth === 58 ? '11px' : '12.5px'};
    line-height: 1.4;
    color: #000;
    background: #fff;
  }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  .divider { border-top: 1px dashed #000; margin: 6px 0; }
  .row { display: flex; justify-content: space-between; gap: 4px; }
</style>
</head>
<body>
  <div class="center bold" style="font-size:15px;">LAUNDRY PRO 88</div>
  <div class="center bold">TEST PRINT THERMAL OK</div>
  <div class="divider"></div>
  <div class="row"><span>Cabang</span><span class="bold">${safeStore}</span></div>
  <div class="row"><span>Kertas</span><span class="bold">${paperWidth}mm</span></div>
  <div class="row"><span>Metode</span><span>Browser Print</span></div>
  <div class="row"><span>Jam Cetak</span><span>${nowStr}</span></div>
  <div class="divider"></div>
  <div class="center">Printer siap digunakan!</div>
</body>
</html>`;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

export function buildRawBtUrl(bytes: Uint8Array): string {
  return `rawbt:base64,${uint8ArrayToBase64(bytes)}`;
}

export function sendEscPosToRawBt(bytes: Uint8Array): string {
  const url = buildRawBtUrl(bytes);
  if (typeof window !== 'undefined') {
    window.location.href = url;
  }
  return url;
}
