import { describe, expect, it } from 'vitest';
import type { ShiftClosingReport88 } from '@/types/laundryPro88';
import {
  buildBackdatedShiftTimestamps,
  filterShiftClosings,
  formatShiftDateIndoWIB,
  formatShiftTimeWIB,
  getShiftWibDateStr,
  isBackdatedShiftClosing,
  shiftWibDateStr,
  summarizeShiftClosings,
} from './shiftClosingHelpers';

const mkShift = (overrides: Partial<ShiftClosingReport88>): ShiftClosingReport88 => ({
  id: 'sh-1',
  store_id: '20000000-0000-4000-8000-000000000001',
  branch_code: 'PKY',
  branch_name: 'Laundry Pro 88 - Pekayon',
  cashier_name: 'Sumi',
  clock_in_at: '2026-12-30T01:00:00.000Z', // 08:00 WIB
  closed_at: '2026-12-30T14:15:00.000Z', // 21:15 WIB
  opening_cash: 200000,
  cash_sales: 500000,
  cash_drawer_expenses: 50000,
  kasbon_cash_drawer: 0,
  cash_refunds: 0,
  cash_expected: 650000,
  cash_counted: 650000,
  cash_diff: 0,
  edc_total: 100000,
  qris_total: 250000,
  transfer_total: 150000,
  grand_total: 1000000,
  unpaid_receivables: 0,
  notes: 'Cocok',
  envelope_photo_url: 'https://example.supabase.co/storage/v1/object/public/shift-proofs/envelopes/a.jpg',
  ...overrides,
});

describe('shiftClosingHelpers', () => {
  it('converts UTC timestamps accurately to Asia/Jakarta (WIB) date and time', () => {
    // 2026-12-30T17:30:00Z is 2026-12-31 00:30 WIB (next day!)
    expect(getShiftWibDateStr('2026-12-30T17:30:00.000Z')).toBe('2026-12-31');
    expect(formatShiftTimeWIB('2026-12-30T14:15:00.000Z')).toBe('21.15');
    expect(formatShiftDateIndoWIB('2026-12-30T14:15:00.000Z')).toBe('Rab, 30 Des 2026');
  });

  it('filters shift closings by single WIB date, date range, branch, and mismatch flag', () => {
    const s1 = mkShift({
      id: 'sh-1',
      store_id: 'store-pky',
      closed_at: '2026-12-30T14:00:00.000Z', // 30 Des 21:00 WIB
      cash_diff: 0,
    });
    const s2 = mkShift({
      id: 'sh-2',
      store_id: 'store-cmn',
      branch_code: 'CMN',
      closed_at: '2026-12-30T13:30:00.000Z', // 30 Des 20:30 WIB
      cash_diff: -20000,
      envelope_photo_url: null,
    });
    const s3 = mkShift({
      id: 'sh-3',
      store_id: 'store-pky',
      closed_at: '2026-12-29T14:00:00.000Z', // 29 Des 21:00 WIB
      cash_diff: 0,
    });

    const list = [s1, s2, s3];
    expect(
      filterShiftClosings(list, { storeId: 'ALL', startDate: '2026-12-30', endDate: '2026-12-30' }).map(
        (x) => x.id
      )
    ).toEqual(['sh-1', 'sh-2']);

    expect(
      filterShiftClosings(list, {
        storeId: 'store-pky',
        startDate: '2026-12-30',
        endDate: '2026-12-30',
      }).map((x) => x.id)
    ).toEqual(['sh-1']);

    expect(
      filterShiftClosings(list, {
        storeId: 'ALL',
        startDate: '2026-12-29',
        endDate: '2026-12-30',
        onlyWithDiff: true,
      }).map((x) => x.id)
    ).toEqual(['sh-2']);
  });

  it('summarizes daily shift totals, net envelope cash, mismatch count, and photo count accurately', () => {
    const s1 = mkShift({
      opening_cash: 200000,
      cash_counted: 650000,
      cash_expected: 650000,
      cash_diff: 0,
      envelope_photo_url: 'https://example.com/photo1.jpg',
    });
    const s2 = mkShift({
      id: 'sh-2',
      opening_cash: 200000,
      cash_sales: 300000,
      cash_drawer_expenses: 20000,
      kasbon_cash_drawer: 50000,
      cash_expected: 430000,
      cash_counted: 410000,
      cash_diff: -20000,
      edc_total: 0,
      qris_total: 100000,
      transfer_total: 0,
      grand_total: 400000,
      envelope_photo_url: null,
    });

    const summary = summarizeShiftClosings([s1, s2]);
    expect(summary.shiftCount).toBe(2);
    expect(summary.withPhotoCount).toBe(1);
    expect(summary.mismatchCount).toBe(1);
    expect(summary.totalCashCounted).toBe(1060000);
    expect(summary.totalCashExpected).toBe(1080000);
    expect(summary.totalCashDiff).toBe(-20000);
    // Net envelope cash = (650k - 200k) + (410k - 200k) = 450k + 210k = 660k
    expect(summary.totalNetEnvelopeCash).toBe(660000);
    expect(summary.totalKasbonCashDrawer).toBe(50000);
    expect(summary.totalGrandRevenue).toBe(1400000);
  });

  it('detects backdated shift closings and builds canonical WIB timestamps for retroactive dates', () => {
    const ts = buildBackdatedShiftTimestamps('2026-12-31');
    expect(getShiftWibDateStr(ts.clockInAt)).toBe('2026-12-31');
    expect(getShiftWibDateStr(ts.closedAt)).toBe('2026-12-31');
    expect(formatShiftTimeWIB(ts.clockInAt)).toBe('08.00');
    expect(formatShiftTimeWIB(ts.closedAt)).toBe('21.00');

    // Closed for 31 Dec, submitted on 1 Jan 18:30 WIB -> backdated!
    expect(isBackdatedShiftClosing(ts.closedAt, '2027-01-01T11:30:00.000Z')).toBe(true);
    // Closed for 31 Dec, submitted on 31 Dec 21:05 WIB -> normal same-day closing!
    expect(isBackdatedShiftClosing(ts.closedAt, '2026-12-31T14:05:00.000Z')).toBe(false);
    expect(shiftWibDateStr('2027-01-01', -1)).toBe('2026-12-31');
  });
});
