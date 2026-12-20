import { describe, expect, it, beforeEach } from 'vitest';
import {
  THERMAL_PRINTER_STORAGE_KEY,
  buildOrderReceiptEscPosBytes,
  buildProductionBagsEscPosBytes,
  buildRawBtUrl,
  buildTestPrintEscPosBytes,
  formatTwoColumnLine,
  getColumnsForPaperWidth,
  loadPrinterSettings,
  savePrinterSettings,
  type ThermalPrinterSettings,
} from '@/utils/thermalEscPos';
import { buildProductionBags } from '@/utils/productionBags';
import type { LaundryOrder88 } from '@/types/laundryPro88';

function decodeBytes(bytes: Uint8Array): string {
  return Array.from(bytes)
    .filter((b) => b === 0x0a || (b >= 0x20 && b <= 0x7e))
    .map((b) => String.fromCharCode(b))
    .join('');
}

const sampleOrder: LaundryOrder88 = {
  id: 'ord-print-1',
  order_code: 'PKY-042',
  branch_code: 'PKY',
  store_id: '20000000-0000-4000-8000-000000000001',
  customer_name: 'Ibu Sari Dewi',
  customer_phone: '081234564821',
  subtotal: 55000,
  tax_amount: 0,
  discount_type: 'fixed',
  discount_value: 5000,
  discount_amount: 5000,
  total_amount: 50000,
  execution_status: 'in_queue',
  payment_status: 'down_payment',
  payment_method: 'cash',
  payment_amount: 20000,
  cash_received: 50000,
  change_amount: 30000,
  perfume: 'Sakura Blossom',
  total_qty_pcs: 14,
  washer_pcs: 14,
  estimated_completion: '2026-12-21T15:00:00+07:00',
  created_at: '2026-12-19T15:00:00+07:00',
  order_items: [
    {
      service_name: '7KG CUCI SETRIKA',
      service_price: 35000,
      quantity: 1,
      line_total: 35000,
      service_type: 'unit',
      package_weight_kg: 7,
      skip_washer: false,
      skip_iron: false,
    },
    {
      service_name: 'BEDCOVER SINGLE',
      service_price: 20000,
      quantity: 1,
      line_total: 20000,
      service_type: 'unit',
      skip_washer: false,
      skip_iron: true,
    },
  ],
};

describe('thermalEscPos utilities (58mm/80mm Plain Thermal + Opsi 2 Bags + RawBT)', () => {
  beforeEach(() => {
    localStorage.removeItem(THERMAL_PRINTER_STORAGE_KEY);
  });

  it('uses 32 cols for 58mm and 48 cols for 80mm', () => {
    expect(getColumnsForPaperWidth(58)).toBe(32);
    expect(getColumnsForPaperWidth(80)).toBe(48);
    const line58 = formatTwoColumnLine('TOTAL', 'Rp 50.000', 32);
    expect(line58[0].length).toBe(32);
    const line80 = formatTwoColumnLine('TOTAL', 'Rp 50.000', 48);
    expect(line80[0].length).toBe(48);
  });

  it('generates clean plain 58mm ESC/POS receipt with dynamic CAB, 2-session WIB, Cash/Kembalian, compact 3-pt S&K, & IG', () => {
    const bytes = buildOrderReceiptEscPosBytes(
      sampleOrder,
      {
        name: 'Laundry Pro 88 - Pekayon',
        address: 'Jl. Raya Pekayon No. 88, Bekasi Selatan',
        phone: '0852-8101-0388',
        open_hour: '07:00',
        close_hour: '21:00',
        instagram_handle: '@laundrypro88',
      },
      { paperWidth: 58, mode: 'receipt_only', cashierName: 'Sumi' }
    );
    // Starts with ESC @ init sequence
    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40);

    const text = decodeBytes(bytes);
    expect(text).toContain('LAUNDRY PRO 88');
    expect(text).toContain('CAB. PEKAYON');
    expect(text).toContain('PKY-042');
    expect(text).toContain('Sumi');
    expect(text).toContain('Ibu Sari Dewi');
    expect(text).toContain('..4821');
    expect(text).toContain('7KG CUCI SETRIKA');
    expect(text).toContain('BEDCOVER SINGLE');
    expect(text).toContain('TOTAL');
    expect(text).toContain('DP Dibayar');
    expect(text).toContain('BELUM LUNAS');
    expect(text).toContain('SISA TAGIHAN');
    expect(text).toContain('Rp 30.000');
    expect(text).toContain('Bayar (Cash)');
    expect(text).toContain('Kembalian');
    expect(text).toContain('Sesi 20.00');
    expect(text).toContain('Terima Kasih - Laundry Pro 88');
    expect(text).toContain('@laundrypro88');
    expect(text).toContain('07.00-21.00');
    expect(text).not.toContain('8.'); // Compact 3-point default
  });

  it('supports optional full 8-point S&K on receipt when includeFullTerms is true', () => {
    const bytes = buildOrderReceiptEscPosBytes(
      sampleOrder,
      { name: 'Laundry Pro 88 - Pekayon' },
      { paperWidth: 58, mode: 'receipt_only', cashierName: 'Sumi', includeFullTerms: true }
    );
    const text = decodeBytes(bytes);
    expect(text).toContain('1. Berat & rincian item');
    expect(text).toContain('8. Noda membandel');
  });

  it('includes Option 2 multi-bag stickers with cut lines when mode is both or via buildProductionBagsEscPosBytes', () => {
    const bytes = buildOrderReceiptEscPosBytes(
      sampleOrder,
      { name: 'Laundry Pro 88 - Pekayon' },
      { paperWidth: 80, mode: 'both', cashierName: 'Sumi' }
    );
    const text = decodeBytes(bytes);
    expect(text).toContain('POTONG DI SINI');
    expect(text).toContain('LABEL PRODUKSI - PEKAYON');
    expect(text).toContain('PKY-042 (1 / 2)');
    expect(text).toContain('PKY-042 (2 / 2)');
    expect(text).toContain('Total Order (2 bag): 14 pcs');
    expect(text).toContain('(Jml: ___ pcs)');

    // Single-bag reprint helper
    const bags = buildProductionBags(sampleOrder);
    const reprintBytes = buildProductionBagsEscPosBytes([bags[1]], 'Laundry Pro 88 - Pekayon', 58);
    const reprintText = decodeBytes(reprintBytes);
    expect(reprintText).toContain('PKY-042 (2 / 2)');
    expect(reprintText).not.toContain('PKY-042 (1 / 2)');
    expect(reprintText).toContain('>> KERJAKAN DI KASIR <<');
  });

  it('builds valid rawbt:base64,... URL from ESC/POS bytes', () => {
    const testBytes = buildTestPrintEscPosBytes('Laundry Pro 88 - Patriot', 58, 'RawBT');
    const url = buildRawBtUrl(testBytes);
    expect(url.startsWith('rawbt:base64,')).toBe(true);
    expect(url.length).toBeGreaterThan(40);
    const decodedText = decodeBytes(testBytes);
    expect(decodedText).toContain('LAUNDRY PRO 88');
    expect(decodedText).toContain('Laundry Pro 88 - Patriot');
    expect(decodedText).toContain('58mm');
  });

  it('persists and loads printer settings cleanly in localStorage', () => {
    const custom: ThermalPrinterSettings = {
      paperWidth: 80,
      printMethod: 'web_bluetooth',
      lastBluetoothDeviceName: 'RPP02N-Thermal',
    };
    savePrinterSettings(custom);
    expect(loadPrinterSettings()).toEqual(custom);
  });
});
