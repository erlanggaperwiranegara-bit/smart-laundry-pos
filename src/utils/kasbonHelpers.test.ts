import { describe, expect, it } from 'vitest';
import { DEFAULT_KASBON_SETTINGS, type KasbonRequestRow } from '@/types/kasbon';
import {
  checkDrawerReserveSufficiency,
  computeEmployeePeriodUsage,
  evaluateKasbonCutoffWindow,
  groupKasbonForPayroll,
  resolveEmployeeKasbonCap,
  suggestKasbonChannel,
} from './kasbonHelpers';

describe('kasbonHelpers', () => {
  it('evaluates Asia/Jakarta cutoff window dynamically including Feb 28 and day 31', () => {
    // 2026-12-14 23:00 WIB -> closed
    const dec14 = new Date('2026-12-14T16:00:00Z');
    expect(evaluateKasbonCutoffWindow(DEFAULT_KASBON_SETTINGS, dec14).isOpen).toBe(false);

    // 2026-12-15 00:30 WIB -> open
    const dec15 = new Date('2026-12-14T17:30:00Z');
    const win15 = evaluateKasbonCutoffWindow(DEFAULT_KASBON_SETTINGS, dec15);
    expect(win15.isOpen).toBe(true);
    expect(win15.effectiveEndDay).toBe(31);
    expect(win15.period).toBe('2026-12');

    // 2026-12-31 20:00 WIB -> open
    const dec31 = new Date('2026-12-31T13:00:00Z');
    expect(evaluateKasbonCutoffWindow(DEFAULT_KASBON_SETTINGS, dec31).isOpen).toBe(true);

    // Feb 2026 (28 days): effectiveEndDay clamps to 28 automatically
    const feb28 = new Date('2026-02-28T05:00:00Z');
    const winFeb = evaluateKasbonCutoffWindow(DEFAULT_KASBON_SETTINGS, feb28);
    expect(winFeb.isOpen).toBe(true);
    expect(winFeb.effectiveEndDay).toBe(28);
  });

  it('resolves role caps (500k staff, 750k manager) and per-employee override cap', () => {
    expect(resolveEmployeeKasbonCap({ app_role: 'kasir', kasbon_cap_override: null })).toBe(500000);
    expect(resolveEmployeeKasbonCap({ app_role: 'setrika', kasbon_cap_override: null })).toBe(500000);
    expect(resolveEmployeeKasbonCap({ app_role: 'manager', kasbon_cap_override: null })).toBe(750000);
    expect(resolveEmployeeKasbonCap({ app_role: 'kasir', kasbon_cap_override: 300000 })).toBe(300000);
  });

  it('accumulates cross-branch usage using requested_amount for PENDING and approved_amount for APPROVED/DISBURSED', () => {
    const reqs = [
      {
        employee_id: 'emp-1',
        request_period: '2026-12',
        status: 'DISBURSED' as const,
        requested_amount: 300000,
        approved_amount: 200000, // Owner adjusted down to 200k!
      },
      {
        employee_id: 'emp-1',
        request_period: '2026-12',
        status: 'PENDING' as const,
        requested_amount: 150000,
        approved_amount: null,
      },
      {
        employee_id: 'emp-1',
        request_period: '2026-12',
        status: 'CANCELLED' as const,
        requested_amount: 400000,
        approved_amount: null,
      },
      {
        employee_id: 'emp-1',
        request_period: '2026-12',
        status: 'VOIDED' as const,
        requested_amount: 100000,
        approved_amount: 100000,
      },
    ];

    expect(computeEmployeePeriodUsage(reqs, 'emp-1', '2026-12')).toBe(350000);
    expect(suggestKasbonChannel(150000)).toBe('CASH_DRAWER');
    expect(suggestKasbonChannel(150001)).toBe('HQ_TRANSFER');
  });

  it('enforces minimum cash drawer reserve (Rp 200.000) before CASH_DRAWER disbursement', () => {
    expect(
      checkDrawerReserveSufficiency({
        estimatedDrawerCash: 350000,
        disburseAmount: 150000,
        minDrawerReserve: 200000,
      })
    ).toEqual({ allowed: true, remainingAfter: 200000 });

    expect(
      checkDrawerReserveSufficiency({
        estimatedDrawerCash: 300000,
        disburseAmount: 150000,
        minDrawerReserve: 200000,
      })
    ).toEqual({ allowed: false, remainingAfter: 150000 });
  });

  it('groups DISBURSED and DEDUCTED records per employee for payroll deduction without including VOIDED', () => {
    const base: KasbonRequestRow = {
      id: 'k-1',
      employee_id: 'emp-1',
      employee_name: 'Sumi',
      employee_role: 'kasir',
      home_branch_id: 'store-pky',
      disburse_branch_id: 'store-pky',
      request_period: '2026-12',
      payroll_period: '2026-12',
      requested_amount: 300000,
      approved_amount: 200000,
      reason: 'Keperluan rumah',
      channel: 'HQ_TRANSFER',
      status: 'DISBURSED',
      is_emergency_override: false,
      override_reason: null,
      requested_by: 'emp-1',
      requested_by_name: 'Sumi',
      requested_at: '2026-12-20T05:00:00Z',
      created_at: '2026-12-20T05:00:00Z',
    };

    const groups = groupKasbonForPayroll(
      [
        base,
        { ...base, id: 'k-2', status: 'DEDUCTED', approved_amount: 100000 },
        { ...base, id: 'k-3', status: 'VOIDED', approved_amount: 500000 },
      ],
      '2026-12'
    );

    expect(groups).toHaveLength(1);
    expect(groups[0].totalDisbursed).toBe(200000);
    expect(groups[0].totalDeducted).toBe(100000);
    expect(groups[0].disbursedIds).toEqual(['k-1']);
  });
});
