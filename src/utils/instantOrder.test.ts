import { describe, expect, it } from 'vitest';
import {
  classifyCartInstantMode,
  isServiceInstant,
  validateCustomerPhonePOS,
} from '@/utils/instantOrder';
import { extractOrderIroningVolume } from '@/utils/ironingProductivity';
import {
  buildOrderCreatedWAMessage,
  type LaundryOrder88,
  type ServiceCategory88,
} from '@/types/laundryPro88';
import { buildOrderReceiptEscPosBytes } from '@/utils/thermalEscPos';
import {
  computeShiftTargetCash,
  resolveDefaultRefundMethod,
  resolveOrderPaidAmount,
} from '@/utils/orderCancellationRefund';

const TEST_CATEGORIES: ServiceCategory88[] = [
  { id: 'c1', name: 'Kiloan', is_product: false, skip_production: false, sort_order: 1, is_active: true },
  { id: 'c2', name: 'Self Service', is_product: false, skip_production: true, sort_order: 10, is_active: true },
  { id: 'c3', name: 'Minuman', is_product: true, skip_production: true, sort_order: 11, is_active: true },
  { id: 'c4', name: 'Snack Kustom', is_product: true, skip_production: true, sort_order: 12, is_active: true },
];

describe('Instant Transaction Path (Self Service & Minuman)', () => {
  describe('Scenario 1 & 2: Mandatory Customer Phone Validation (Anti-Junk)', () => {
    it('rejects "-", empty, too short (<10 digits), alphabetic, and repeated-digit junk like 08111111111', () => {
      const invalidCases = [
        '',
        '   ',
        '-',
        '---',
        '0812345',
        '081234567', // 9 digits
        '08111111111',
        '08000000000',
        '088888888888',
        '0000000000',
        '01111111111',
        '0812abc67890',
        '12345678901',
      ];
      for (const raw of invalidCases) {
        const res = validateCustomerPhonePOS(raw);
        expect(res.valid, `Expected "${raw}" to be rejected`).toBe(false);
        expect(res.error).toBeTruthy();
      }
    });

    it('accepts & normalizes valid Indonesian WhatsApp numbers consistently', () => {
      const r1 = validateCustomerPhonePOS('0812-3456-7890');
      expect(r1.valid).toBe(true);
      expect(r1.normalized).toBe('081234567890');
      expect(r1.waDigits).toBe('6281234567890');

      const r2 = validateCustomerPhonePOS('+62 895.3272.88580');
      expect(r2.valid).toBe(true);
      expect(r2.normalized).toBe('0895327288580');
      expect(r2.waDigits).toBe('62895327288580');
    });
  });

  describe('Scenario 1: Pure Instant Cart (KOIN CUCI + SABUN) & Dynamic Category Flag', () => {
    it('classifies pure Self Service / Minuman cart as pure_instant without hardcoding service names', () => {
      const koinCuci = { name: 'KOIN CUCI', category_name: 'Self Service', skip_production: true };
      const sabun = { name: 'SABUN', category_name: 'Self Service', skip_production: true };
      expect(isServiceInstant(koinCuci, TEST_CATEGORIES)).toBe(true);
      expect(classifyCartInstantMode([koinCuci, sabun], TEST_CATEGORIES)).toBe('pure_instant');

      // Custom Owner category toggled skip_production = true (no hardcoded name!)
      const customSnack = { name: 'KOPI BOTOL BARU', category_name: 'Snack Kustom' };
      expect(isServiceInstant(customSnack, TEST_CATEGORIES)).toBe(true);
      expect(classifyCartInstantMode([customSnack], TEST_CATEGORIES)).toBe('pure_instant');
    });

    it('formats instant order WA receipt & ESC/POS receipt without laundry estimate, perfume, or piece count', () => {
      const instantOrder: LaundryOrder88 = {
        id: 'ord-instant-1',
        order_code: 'PKY-901',
        store_id: '20000000-0000-4000-8000-000000000001',
        customer_name: 'Budi Santoso',
        customer_phone: '081234567890',
        subtotal: 25000,
        tax_amount: 0,
        total_amount: 25000,
        execution_status: 'completed',
        is_instant_order: true,
        completed_at: '2026-12-20T08:00:00.000Z',
        estimated_completion: null,
        payment_status: 'completed',
        payment_method: 'cash',
        payment_amount: 25000,
        cash_received: 50000,
        perfume: null,
        washer_pcs: null,
        dryer_pcs: null,
        ironing_pcs: null,
        created_at: '2026-12-20T08:00:00.000Z',
        order_items: [
          {
            service_name: 'KOIN CUCI',
            service_price: 20000,
            quantity: 1,
            line_total: 20000,
            service_type: 'unit',
            skip_production: true,
            count_ironing: false,
            ironing_group: 'none',
          },
          {
            service_name: 'SABUN',
            service_price: 5000,
            quantity: 1,
            line_total: 5000,
            service_type: 'unit',
            skip_production: true,
            count_ironing: false,
            ironing_group: 'none',
          },
        ],
      };

      const waMsg = buildOrderCreatedWAMessage(instantOrder, 'Laundry Pro 88 - Pekayon');
      expect(waMsg).toContain('PKY-901');
      expect(waMsg).toContain('KOIN CUCI');
      expect(waMsg).toContain('SABUN');
      expect(waMsg).toContain('SELESAI');
      expect(waMsg).not.toMatch(/Estimasi Selesai/i);
      expect(waMsg).not.toMatch(/Parfum:/i);
      expect(waMsg).not.toMatch(/\b\d+\s*(pcs|potong)\b/i);

      const escPosBytes = buildOrderReceiptEscPosBytes(instantOrder, {
        name: 'Laundry Pro 88 - Pekayon',
        address: 'Jl. Raya Pekayon No. 88',
        phone: '081288010001',
      });
      const text = new TextDecoder().decode(escPosBytes);
      expect(text).toContain('SELF SERVICE (INSTAN)');
      expect(text).toContain('LUNAS / SELESAI');
      expect(text).not.toContain('LABEL PRODUKSI');
      expect(text).not.toContain('Parfum:');
      expect(text).not.toContain('Est. Selesai:');
    });
  });

  describe('Scenario 3: Mixed Cart (4KG CUCI SETRIKA + MINUMAN)', () => {
    it('keeps mixed cart in normal laundry flow while excluding MINUMAN & skip_production items from ironing productivity', () => {
      const laundrySvc = {
        name: '4KG CUCI SETRIKA',
        category_name: 'Kiloan',
        skip_production: false,
      };
      const minumanSvc = {
        name: 'MINUMAN',
        category_name: 'Minuman',
        skip_production: true,
      };
      expect(classifyCartInstantMode([laundrySvc, minumanSvc], TEST_CATEGORIES)).toBe('mixed');

      const vol = extractOrderIroningVolume([
        {
          service_name: '4KG CUCI SETRIKA',
          service_price: 28000,
          quantity: 1,
          line_total: 28000,
          service_type: 'unit',
          service_category_group: 'Kiloan',
          count_ironing: true,
          ironing_group: 'paket_4kg',
          package_weight_kg: 4,
          skip_production: false,
        },
        {
          service_name: 'MINUMAN',
          service_price: 5000,
          quantity: 2,
          line_total: 10000,
          service_type: 'unit',
          item_type: 'product',
          service_category_group: 'Minuman',
          count_ironing: false,
          ironing_group: 'none',
          skip_production: true,
        },
        {
          // Even a custom-named instant item with skip_production=true must be ignored!
          service_name: 'PAKET KUSTOM INSTAN',
          service_price: 15000,
          quantity: 1,
          line_total: 15000,
          service_type: 'unit',
          skip_production: true,
        },
      ]);

      expect(vol.paket4KgCount).toBe(1);
      expect(vol.paket7KgCount).toBe(0);
      expect(vol.satuanPcsCount).toBe(0);
      expect(vol.estimatedTotalKg).toBe(4);
    });
  });

  describe('Scenario 4: Refund Batal on Paid Instant (Self Service) Order', () => {
    it('computes exact single refund for paid Self Service order without double-deduction', () => {
      const paidInstantOrder: LaundryOrder88 = {
        id: 'ord-instant-cancel-1',
        order_code: 'PKY-902',
        store_id: '20000000-0000-4000-8000-000000000001',
        customer_name: 'Siti Aminah',
        customer_phone: '081398765432',
        subtotal: 25000,
        tax_amount: 0,
        total_amount: 25000,
        execution_status: 'completed',
        is_instant_order: true,
        completed_at: '2026-12-20T08:15:00.000Z',
        payment_status: 'completed',
        payment_method: 'cash',
        payment_amount: 25000,
        created_at: '2026-12-20T08:15:00.000Z',
        order_items: [
          {
            service_name: 'KOIN CUCI',
            service_price: 20000,
            quantity: 1,
            line_total: 20000,
            service_type: 'unit',
            skip_production: true,
          },
          {
            service_name: 'SABUN',
            service_price: 5000,
            quantity: 1,
            line_total: 5000,
            service_type: 'unit',
            skip_production: true,
          },
        ],
      };

      const paidAmount = resolveOrderPaidAmount(paidInstantOrder);
      expect(paidAmount).toBe(25000);
      expect(resolveDefaultRefundMethod(paidInstantOrder.payment_method)).toBe('cash');

      // Shift cash drawer: opening 100,000 + gross cash in 25,000 - expenses 0 - refund 25,000 = 100,000 (not 75,000!)
      const targetCash = computeShiftTargetCash({
        openingCash: 100000,
        grossCashSales: 25000,
        cashDrawerExpenses: 0,
        cashRefunds: paidAmount,
      });
      expect(targetCash).toBe(100000);

      // Net cash revenue after cancelling = gross payment (25,000) - refund (25,000) = 0 (no double deduction)
      expect(25000 - paidAmount).toBe(0);
    });
  });
});
