import { describe, expect, it } from 'vitest';
import type { QrisSettlementRow } from '@/types/waveA';
import {
  computeMonthlyVerifiedMdrTotal,
  computeQrisMdrFee,
  computeShiftDepositAmounts,
  summarizeSelectedShiftsByBranch,
} from './reconciliationHelpers';

describe('reconciliationHelpers', () => {
  it('computes net shift deposit amount (cash_counted - opening_cash) accurately including negative day netting', () => {
    // PKY 22 Des (OPEX 95k > cash sales 52k -> -43,000) + PKY 23 Des (+222,500) -> net +179,500!
    const pky22 = computeShiftDepositAmounts({
      opening_cash: 350000,
      cash_expected: 307000,
      cash_counted: 307000,
      cash_diff: 0,
    });
    expect(pky22.physicalDepositAmount).toBe(-43000);
    expect(pky22.systemExpectedDepositAmount).toBe(-43000);

    const summary = summarizeSelectedShiftsByBranch([
      {
        id: 's1',
        store_id: 'pky',
        branch_code: 'PKY',
        branch_name: 'Pekayon',
        opening_cash: 350000,
        cash_expected: 307000,
        cash_counted: 307000,
        cash_diff: 0,
      },
      {
        id: 's2',
        store_id: 'pky',
        branch_code: 'PKY',
        branch_name: 'Pekayon',
        opening_cash: 350000,
        cash_expected: 572500,
        cash_counted: 572500,
        cash_diff: 0,
      },
      {
        id: 's3',
        store_id: 'cmn',
        branch_code: 'CMN',
        branch_name: 'Caman',
        opening_cash: 200000,
        cash_expected: 594000,
        cash_counted: 590000, // Kasir kurang 4rb
        cash_diff: -4000,
      },
      {
        id: 's4',
        store_id: 'ptr',
        branch_code: 'PTR',
        branch_name: 'Patriot',
        opening_cash: 200000,
        cash_expected: 469000,
        cash_counted: 469000,
        cash_diff: 0,
      },
    ]);

    expect(summary.subtotals).toHaveLength(3);
    const pkySub = summary.subtotals.find((b) => b.branch_code === 'PKY')!;
    const cmnSub = summary.subtotals.find((b) => b.branch_code === 'CMN')!;
    const ptrSub = summary.subtotals.find((b) => b.branch_code === 'PTR')!;

    expect(pkySub.expected_amount).toBe(179500);
    expect(cmnSub.expected_amount).toBe(390000);
    expect(cmnSub.system_expected_amount).toBe(394000);
    expect(cmnSub.total_cash_diff).toBe(-4000);
    expect(ptrSub.expected_amount).toBe(269000);

    expect(summary.grandExpectedTotal).toBe(838500);
    expect(summary.grandSystemExpectedTotal).toBe(842500);
    expect(summary.grandCashDiff).toBe(-4000);
  });

  it('computes QRIS MDR fee and monthly verified total idempotently', () => {
    expect(computeQrisMdrFee(1000000, 993000)).toBe(7000);
    expect(computeQrisMdrFee(500000, 510000)).toBe(0);

    const settlements: QrisSettlementRow[] = [
      {
        id: 'q1',
        period_start: '2026-12-01',
        period_end: '2026-12-15',
        store_id: null,
        payment_channel: 'QRIS',
        pos_gross_amount: 5000000,
        bank_settled_amount: 4965000,
        mdr_fee_amount: 35000,
        status: 'VERIFIED',
        notes: null,
        verified_at: '2026-12-16T05:00:00Z',
        created_at: '2026-12-16T05:00:00Z',
      },
      {
        id: 'q2',
        period_start: '2026-12-16',
        period_end: '2026-12-24',
        store_id: null,
        payment_channel: 'QRIS',
        pos_gross_amount: 4000000,
        bank_settled_amount: 3972000,
        mdr_fee_amount: 28000,
        status: 'VERIFIED',
        notes: null,
        verified_at: '2026-12-25T05:00:00Z',
        created_at: '2026-12-25T05:00:00Z',
      },
    ];

    expect(computeMonthlyVerifiedMdrTotal(settlements, '2026-12', null)).toBe(63000);
  });
});
