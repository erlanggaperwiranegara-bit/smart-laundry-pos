import {
  DEFAULT_RECEIPT_TERMS,
  formatDateTimeID,
  formatPaymentMethodLabel,
  formatRp,
  getLast4Phone,
  getOrderDisplayCode,
  getOrderFinalPcs,
  getRemainingBalance,
  type LaundryOrder88,
  type ThermalPrintMode,
} from '@/types/laundryPro88';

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
}

export function buildOrderReceiptEscPosBytes(
  order: LaundryOrder88,
  store: EscPosStoreInfo,
  options: {
    paperWidth?: ThermalPaperWidth;
    mode?: ThermalPrintMode;
    cashierName?: string | null;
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
  const finalPcs = getOrderFinalPcs(order);
  const paidAmount =
    order.payment_status === 'completed'
      ? Number(order.total_amount || 0)
      : order.payment_status === 'down_payment'
        ? Number(order.payment_amount || 0)
        : 0;
  const cashChange =
    order.payment_method === 'cash' && order.cash_received
      ? Math.max(0, Number(order.cash_received) - paidAmount)
      : 0;
  const paymentStatusText =
    order.payment_status === 'completed'
      ? 'LUNAS'
      : order.payment_status === 'down_payment'
        ? 'DP (BELUM LUNAS)'
        : 'BELUM BAYAR';

  const chunks: Uint8Array[] = [CMD.INIT];

  const pushLine = (line = '') => {
    chunks.push(encodeAscii(`${line}\n`));
  };

  const pushLines = (lines: string[]) => {
    for (const l of lines) pushLine(l);
  };

  const appendReceiptSection = () => {
    // Header: LAUNDRY PRO 88 + Branch Info
    chunks.push(CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.SIZE_DOUBLE_HEIGHT);
    pushLine('LAUNDRY PRO 88');
    chunks.push(CMD.SIZE_NORMAL);
    pushLines(wrapTextLines(store.name || 'Laundry Pro 88', cols));
    chunks.push(CMD.BOLD_OFF);
    if (store.address) {
      pushLines(wrapTextLines(store.address, cols));
    }
    if (store.phone) {
      pushLine(`WA/Telp: ${sanitizeEscPosText(store.phone)}`);
    }
    pushLine(thickDivider);

    // Order Code highlight
    chunks.push(CMD.ALIGN_CENTER, CMD.BOLD_ON, CMD.SIZE_DOUBLE);
    pushLine(code);
    chunks.push(CMD.SIZE_NORMAL, CMD.BOLD_OFF, CMD.ALIGN_LEFT);
    pushLine(divider);

    // Info Order
    pushLines(formatTwoColumnLine('Tgl Masuk:', formatDateTimeID(order.order_date || order.created_at), cols));
    if (options.cashierName) {
      pushLines(formatTwoColumnLine('Kasir:', options.cashierName, cols));
    }
    pushLines(formatTwoColumnLine('Pelanggan:', `${order.customer_name} (${last4})`, cols));
    pushLines(formatTwoColumnLine('No. HP:', order.customer_phone || '-', cols));
    if (order.is_instant_order) {
      pushLines(formatTwoColumnLine('Status:', 'SELESAI (Instan)', cols));
    } else {
      pushLines(formatTwoColumnLine('Est. Selesai:', formatDateTimeID(order.estimated_completion), cols));
    }
    pushLine(divider);

    // Rincian Layanan
    chunks.push(CMD.BOLD_ON);
    pushLine(order.is_instant_order ? 'RINCIAN ITEM' : 'RINCIAN LAYANAN');
    chunks.push(CMD.BOLD_OFF);

    for (const item of order.order_items || []) {
      const qtyStr =
        item.service_type === 'kilo' && item.weight_kg
          ? `${item.weight_kg} kg x ${formatRp(item.service_price)}`
          : `${item.quantity}x ${formatRp(item.service_price)}`;
      pushLines(wrapTextLines(item.service_name, cols));
      pushLines(formatTwoColumnLine(`  ${qtyStr}`, formatRp(item.line_total), cols));
    }

    pushLine(divider);
    if (!order.is_instant_order) {
      pushLines(formatTwoColumnLine('Parfum:', order.perfume || 'Standar', cols));
      if (order.initial_condition_notes) {
        pushLines(wrapTextLines(`Catatan: ${order.initial_condition_notes}`, cols));
      }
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
    pushLines(formatTwoColumnLine('TOTAL TAGIHAN', formatRp(order.total_amount), cols));
    chunks.push(CMD.BOLD_OFF);

    pushLines(formatTwoColumnLine('Status Bayar', paymentStatusText, cols));
    if (order.payment_method) {
      pushLines(formatTwoColumnLine('Metode Bayar', formatPaymentMethodLabel(order.payment_method), cols));
    }
    if (paidAmount > 0) {
      pushLines(
        formatTwoColumnLine(
          order.payment_status === 'down_payment' ? 'Nominal DP' : 'Dibayar',
          formatRp(paidAmount),
          cols
        )
      );
    }
    if (order.payment_method === 'cash' && order.cash_received) {
      pushLines(formatTwoColumnLine('Uang Tunai', formatRp(order.cash_received), cols));
      pushLines(formatTwoColumnLine('Kembalian', formatRp(cashChange), cols));
    }
    if (remaining > 0) {
      chunks.push(CMD.BOLD_ON);
      pushLines(formatTwoColumnLine('SISA BAYAR', formatRp(remaining), cols));
      chunks.push(CMD.BOLD_OFF);
    }

    pushLine(divider);

    // Footer singkat + catatan pengambilan
    const termsText = (store.receipt_terms || DEFAULT_RECEIPT_TERMS).trim();
    pushLines(wrapTextLines(termsText, cols));
    pushLine('');
    chunks.push(CMD.ALIGN_CENTER, CMD.BOLD_ON);
    pushLines(wrapTextLines('Terima kasih telah mencuci di Laundry Pro 88', cols));
    chunks.push(CMD.BOLD_OFF, CMD.ALIGN_LEFT);
  };

  const appendLabelSection = () => {
    const servicesSummary = (order.order_items || [])
      .map((item) => {
        const qtyStr =
          item.service_type === 'kilo' && item.weight_kg
            ? `${item.weight_kg} kg`
            : `${item.quantity}x`;
        return `${item.service_name} (${qtyStr})`;
      })
      .join(', ');

    chunks.push(CMD.ALIGN_CENTER, CMD.BOLD_ON);
    pushLine(thickDivider);
    pushLine('LABEL PRODUKSI / KERANJANG');
    chunks.push(CMD.SIZE_DOUBLE);
    pushLine(code);
    chunks.push(CMD.SIZE_NORMAL);
    pushLines(wrapTextLines(`${order.customer_name} (..${last4})`, cols));
    chunks.push(CMD.BOLD_OFF, CMD.ALIGN_LEFT);
    pushLine(divider);
    chunks.push(CMD.BOLD_ON);
    pushLines(formatTwoColumnLine('JUMLAH PCS:', finalPcs !== null ? `${finalPcs} PCS` : '____ PCS', cols));
    chunks.push(CMD.BOLD_OFF);
    pushLines(wrapTextLines(`Layanan: ${servicesSummary || '-'}`, cols));
    pushLines(wrapTextLines(`Parfum: ${order.perfume || 'Standar'}`, cols));
    pushLines(formatTwoColumnLine('Est. Selesai:', formatDateTimeID(order.estimated_completion), cols));
    pushLine(thickDivider);
  };

  if (mode === 'receipt_only') {
    appendReceiptSection();
  } else if (mode === 'label_only') {
    appendLabelSection();
  } else {
    appendReceiptSection();
    chunks.push(CMD.FEED_3, CMD.ALIGN_CENTER);
    pushLine('- - - POTONG DI SINI - - -');
    chunks.push(CMD.ALIGN_LEFT);
    pushLine('');
    appendLabelSection();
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
