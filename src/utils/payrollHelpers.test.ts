import { describe, expect, it } from 'vitest';
import {
  buildPayrollWhatsAppText,
  computeSlipTotals,
  filterPrintableItems,
  formatPeriodMonthYear,
  getDefaultPeriodCutoff,
  roundUpToStep,
  summarizeSlipCategories,
} from './payrollHelpers';
import type { PayrollSlip, PayrollSlipItem } from '@/types/payroll';

const SAMPLE_ITEMS: PayrollSlipItem[] = [
  {
    section: 'EARNING',
    item_code: 'BASE_SALARY',
    item_label: 'Gaji Pokok',
    sort_order: 10,
    quantity: 1,
    unit_price: 1500000,
    subtotal: 1500000,
    source_type: 'PROFILE_DEFAULT',
    is_overridden_by_owner: false,
  },
  {
    section: 'EARNING',
    item_code: 'IRON_7KG',
    item_label: 'Setrika 7 kg',
    sort_order: 30,
    quantity: 5,
    unit_price: 10500,
    subtotal: 52500,
    source_type: 'AUTO_PRODUCTION',
    is_overridden_by_owner: false,
  },
  {
    section: 'EARNING',
    item_code: 'OVERTIME_DAY',
    item_label: 'Lembur /hari',
    sort_order: 50,
    quantity: 0,
    unit_price: 50000,
    subtotal: 0,
    source_type: 'PROFILE_DEFAULT',
    is_overridden_by_owner: false,
  },
  {
    section: 'EARNING',
    item_code: 'BONUS_ATTENDANCE',
    item_label: 'Bonus Kerajinan',
    sort_order: 75,
    quantity: 1,
    unit_price: 100000,
    subtotal: 100000,
    source_type: 'PROFILE_DEFAULT',
    is_overridden_by_owner: false,
  },
  {
    section: 'DEDUCTION',
    item_code: 'DEDUCTION_KASBON',
    item_label: 'Potongan Kasbon',
    sort_order: 10,
    quantity: 1,
    unit_price: 159000,
    subtotal: 159000,
    source_type: 'AUTO_KASBON',
    is_overridden_by_owner: false,
  },
  {
    section: 'DEDUCTION',
    item_code: 'DEDUCTION_KASBON_CUCI',
    item_label: 'Kasbon Cuci',
    sort_order: 20,
    quantity: 0,
    unit_price: 0,
    subtotal: 0,
    source_type: 'MANUAL',
    is_overridden_by_owner: false,
  },
];

describe('payrollHelpers', () => {
  it('computes gross, deductions, net, and rounding diff accurately', () => {
    // Gross = 1.500.000 + 52.500 + 100.000 = 1.652.500
    // Deductions = 159.000
    // Net = 1.493.500
    const unrounded = computeSlipTotals(SAMPLE_ITEMS);
    expect(unrounded.grossSalary).toBe(1652500);
    expect(unrounded.totalDeductions).toBe(159000);
    expect(unrounded.netSalaryCalculated).toBe(1493500);
    expect(unrounded.roundedTakeHomePay).toBe(1493500);
    expect(unrounded.roundingDiff).toBe(0);

    // Round up to nearest Rp10.000 => Rp1.500.000 (diff +Rp6.500)
    const rounded10k = roundUpToStep(unrounded.netSalaryCalculated, 10000);
    expect(rounded10k).toBe(1500000);
    const withRounding = computeSlipTotals(SAMPLE_ITEMS, rounded10k);
    expect(withRounding.roundedTakeHomePay).toBe(1500000);
    expect(withRounding.roundingDiff).toBe(6500);

    // Round up to nearest Rp50.000 => Rp1.500.000
    expect(roundUpToStep(1493500, 50000)).toBe(1500000);
    expect(roundUpToStep(1500001, 50000)).toBe(1550000);
  });

  it('preserves exact AUTO_PRODUCTION subtotal when not overridden by owner', () => {
    const adjustedAutoItem: PayrollSlipItem = {
      section: 'EARNING',
      item_code: 'IRON_7KG',
      item_label: 'Setrika 7 kg',
      sort_order: 30,
      quantity: 3,
      unit_price: 10333.33,
      subtotal: 31000,
      source_type: 'AUTO_PRODUCTION',
      is_overridden_by_owner: false,
    };
    const totals = computeSlipTotals([adjustedAutoItem]);
    expect(totals.grossSalary).toBe(31000);
  });

  it('filters Rp0 rows cleanly when hideZeroRows is true', () => {
    const visible = filterPrintableItems(SAMPLE_ITEMS, true);
    expect(visible.map((i) => i.item_code)).toEqual([
      'BASE_SALARY',
      'DEDUCTION_KASBON',
      'IRON_7KG',
      'BONUS_ATTENDANCE',
    ]);
    expect(filterPrintableItems(SAMPLE_ITEMS, false)).toHaveLength(6);
  });

  it('summarizes category breakdown for period overview table', () => {
    const summary = summarizeSlipCategories(SAMPLE_ITEMS);
    expect(summary).toEqual({
      baseSalary: 1500000,
      productionCommission: 52500,
      bonusAndOvertime: 100000,
      kasbonDeduction: 159000,
      otherDeductions: 0,
    });
  });

  it('formats period cut-off and builds clean WhatsApp summary without Rp0 rows', () => {
    expect(formatPeriodMonthYear(12, 2026)).toBe('Desember 2026');
    expect(getDefaultPeriodCutoff(2, 2026)).toEqual({
      startDate: '2026-02-01',
      endDate: '2026-02-28',
    });

    const slip: PayrollSlip = {
      id: 'slip-1',
      payroll_period_id: 'period-1',
      user_id: 'user-1',
      employee_name_snapshot: 'Fitri',
      position_label_snapshot: 'Manager',
      branch_name_snapshot: 'Laundry Pro 88 - Patriot',
      gross_salary: 1652500,
      total_deductions: 159000,
      net_salary_calculated: 1493500,
      rounded_take_home_pay: 1500000,
      rounding_diff: 6500,
      status: 'FINALIZED',
      owner_notes: 'Transfer BCA',
      paid_at: null,
      recorded_expense_id: null,
      created_at: '2026-12-26T00:00:00Z',
      updated_at: '2026-12-26T00:00:00Z',
    };

    const msg = buildPayrollWhatsAppText({
      slip,
      period: {
        period_month: 12,
        period_year: 2026,
        start_date: '2026-12-01',
        end_date: '2026-12-31',
      },
      items: SAMPLE_ITEMS,
      hideZeroRows: true,
    });

    expect(msg).toContain('SLIP GAJI — LAUNDRY PRO 88');
    expect(msg).toContain('GAJI BULAN: *DESEMBER 2026*');
    expect(msg).toContain('Pegawai: *Fitri*');
    expect(msg).toContain('Setrika 7 kg');
    expect(msg).toContain('Potongan Kasbon');
    expect(msg).not.toContain('Lembur /hari');
    expect(msg).not.toContain('Kasbon Cuci');
    expect(msg).toContain('Pembulatan: +Rp 6.500');
    expect(msg).toContain('JUMLAH DITERIMA (DIGENAPIN): Rp 1.500.000');
  });
});
