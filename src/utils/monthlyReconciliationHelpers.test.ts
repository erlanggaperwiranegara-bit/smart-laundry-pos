import { describe, expect, it } from 'vitest';
import {
  computeCashVariance,
  computeDepositEnvelopeDelta,
  computeExpectedRemainingCash,
  computeQrisVariance,
  estimateQrisMdrFee,
  formatVarianceText,
  isBackdatedDeposit,
  summarizeMonthEnvelopeFlow,
  validateDepositEnvelopeAmounts,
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

  it('computes envelope ledger balance accurately across ATM remainder, next-day catchup, and optional Kasbon usage', () => {
    // Day 1 (31 Dec): Branch subtotal 4.760.600, ATM receipt 4.550.000 -> remainder +210.600
    const d1 = validateDepositEnvelopeAmounts({
      depositKind: 'BRANCH_DEPOSIT',
      branchSubtotal: 4760600,
      actualBankAmount: 4550000,
      envelopeUsedAmount: 0,
      availableEnvelopeBalance: 0,
      envelopeUsageType: null,
      envelopeUsageNote: '',
    });
    expect(d1.valid).toBe(true);
    expect(d1.envelopeDelta).toBe(210600);
    expect(d1.projectedBalance).toBe(210600);

    // Day 2 (2 Jan): New branch 3.300.000, brings prior remainder -> ATM 3.500.000 -> new balance 10.600
    const d2 = validateDepositEnvelopeAmounts({
      depositKind: 'BRANCH_DEPOSIT',
      branchSubtotal: 3300000,
      actualBankAmount: 3500000,
      envelopeUsedAmount: 0,
      availableEnvelopeBalance: 210600,
      envelopeUsageType: null,
      envelopeUsageNote: '',
    });
    expect(d2.valid).toBe(true);
    expect(d2.envelopeDelta).toBe(-200000);
    expect(d2.projectedBalance).toBe(10600);

    // Optional Kasbon usage from envelope triggers Owner warning and reduces balance
    const dKasbon = validateDepositEnvelopeAmounts({
      depositKind: 'ENVELOPE_SETTLEMENT',
      branchSubtotal: 0,
      actualBankAmount: 0,
      envelopeUsedAmount: 100000,
      availableEnvelopeBalance: 210600,
      envelopeUsageType: 'KASBON',
      envelopeUsageNote: 'Kasbon Mba Riska Rp 100.000',
    });
    expect(dKasbon.valid).toBe(true);
    expect(dKasbon.envelopeDelta).toBe(-100000);
    expect(dKasbon.projectedBalance).toBe(110600);
    expect(dKasbon.warning).toContain('Kasbon Karyawan');

    // Guard against over-reporting ATM amount beyond branch subtotal + available envelope
    const overReport = validateDepositEnvelopeAmounts({
      depositKind: 'BRANCH_DEPOSIT',
      branchSubtotal: 1000000,
      actualBankAmount: 1500000,
      envelopeUsedAmount: 0,
      availableEnvelopeBalance: 210600,
      envelopeUsageType: null,
      envelopeUsageNote: '',
    });
    expect(overReport.valid).toBe(false);
    expect(overReport.error).toContain('melebihi');

    // Verify monthly flow accounting identity: Branch == Bank + Used + NetDelta
    expect(
      computeDepositEnvelopeDelta({
        branchSubtotal: 4760600,
        actualBankAmount: 4450000,
        envelopeUsedAmount: 100000,
      })
    ).toBe(210600);

    const flow = summarizeMonthEnvelopeFlow([
      {
        id: '1',
        deposit_date: '2026-12-31',
        total_amount: 4760600,
        actual_bank_amount: 4550000,
        envelope_used_amount: 0,
        envelope_usage_type: null,
        envelope_usage_note: null,
        deposit_kind: 'BRANCH_DEPOSIT',
        receipt_image_url: null,
        notes: null,
        status: 'VERIFIED',
        rejection_reason: null,
        created_by: 'u1',
        created_by_name: 'Fitri',
        created_at: '2026-12-31T04:11:00Z',
        verified_by: 'o1',
        verified_by_name: 'Owner',
        verified_at: '2026-12-31T04:30:00Z',
        updated_at: '2026-12-31T04:30:00Z',
        items: [],
      },
      {
        id: '2',
        deposit_date: '2026-12-31',
        total_amount: 0,
        actual_bank_amount: 0,
        envelope_used_amount: 100000,
        envelope_usage_type: 'KASBON',
        envelope_usage_note: 'Kasbon Riska',
        deposit_kind: 'ENVELOPE_SETTLEMENT',
        receipt_image_url: null,
        notes: null,
        status: 'VERIFIED',
        rejection_reason: null,
        created_by: 'u1',
        created_by_name: 'Fitri',
        created_at: '2026-12-31T05:00:00Z',
        verified_by: 'o1',
        verified_by_name: 'Owner',
        verified_at: '2026-12-31T05:10:00Z',
        updated_at: '2026-12-31T05:10:00Z',
        items: [],
      },
    ]);
    expect(flow.totalBranchDeposited).toBe(4760600);
    expect(flow.totalActualBankIn).toBe(4550000);
    expect(flow.totalEnvelopeUsed).toBe(100000);
    expect(flow.totalKasbonUsed).toBe(100000);
    expect(flow.netMonthEnvelopeDelta).toBe(110600);
    expect(flow.totalActualBankIn + flow.totalEnvelopeUsed + flow.netMonthEnvelopeDelta).toBe(
      flow.totalBranchDeposited
    );
  });
});
