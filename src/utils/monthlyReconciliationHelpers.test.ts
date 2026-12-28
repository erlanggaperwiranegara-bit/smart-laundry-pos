import { describe, expect, it } from 'vitest';
import {
  computeCashVariance,
  computeExpectedRemainingCash,
  computeQrisVariance,
  estimateQrisMdrFee,
  formatVarianceText,
  isBackdatedDeposit,
} from './monthlyReconciliationHelpers';

describe('monthlyReconciliationHelpers', () => {
  it('computes expected remaining cash and variance accurately', () => {
    const expected = computeExpectedRemainingCash({
      openingCashBalance: 150000,
      posCashIn: 3000000,
      drawerExpenses: 400000,
      drawerKasbon: 250000,
      verifiedDeposits: 2350000,
    });
    // 150.000 + 3.000.000 - 400.000 - 250.000 - 2.350.000 = 150.000
    expect(expected).toBe(150000);
    expect(computeCashVariance(150000, expected)).toBe(0);
    expect(computeCashVariance(120000, expected)).toBe(-30000);
    expect(computeCashVariance(175000, expected)).toBe(25000);
    expect(computeCashVariance(null, expected)).toBeNull();
  });

  it('computes QRIS variance and 0.7% MDR estimation accurately', () => {
    const mdr = estimateQrisMdrFee(10000000, 0.7);
    expect(mdr).toBe(70000);

    // Exact match: 9.430.000 bank settled + 70.000 MDR + 500.000 pending = 10.000.000
    expect(
      computeQrisVariance({
        posQrisIn: 10000000,
        qrisBankSettled: 9430000,
        qrisMdrFee: 70000,
        qrisPendingSettlement: 500000,
      })
    ).toBe(0);

    // Shortage of Rp 25.000
    expect(
      computeQrisVariance({
        posQrisIn: 10000000,
        qrisBankSettled: 9405000,
        qrisMdrFee: 70000,
        qrisPendingSettlement: 500000,
      })
    ).toBe(-25000);
  });

  it('detects backdated deposits cleanly in WIB timezone (e.g. uploaded 1 Jan 09:15 WIB for 31 Dec)', () => {
    // 2027-01-01T02:15:00Z == 2027-01-01 09:15 WIB
    expect(isBackdatedDeposit('2026-12-31', '2027-01-01T02:15:00Z')).toBe(true);
    expect(isBackdatedDeposit('2027-01-01', '2027-01-01T02:15:00Z')).toBe(false);
  });

  it('formats variance labels and tones consistently', () => {
    expect(formatVarianceText(0)).toEqual({ label: 'Klop (Rp 0)', tone: 'match' });
    expect(formatVarianceText(-50000)).toEqual({ label: 'Kurang -Rp 50.000', tone: 'short' });
    expect(formatVarianceText(20000)).toEqual({ label: 'Lebih +Rp 20.000', tone: 'over' });
    expect(formatVarianceText(null)).toEqual({ label: 'Belum dihitung', tone: 'neutral' });
  });
});
