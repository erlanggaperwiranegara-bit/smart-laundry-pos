import { describe, expect, it } from 'vitest';
import QRCode from 'qrcode';
import { buildOwnerSignatureQrPayload } from './payrollPdfExport';
import type { PayrollPeriod, PayrollSlip } from '@/types/payroll';

const period: PayrollPeriod = {
  id: 'per-1',
  period_month: 1,
  period_year: 2027,
  start_date: '2027-01-01',
  end_date: '2027-01-31',
  status: 'FINALIZED',
  total_payroll_amount: 1700000,
  created_by: 'owner-1',
  finalized_at: '2027-01-31T10:00:00Z',
  paid_at: null,
  created_at: '2027-01-01T00:00:00Z',
  updated_at: '2027-01-31T10:00:00Z',
};

const slip: PayrollSlip = {
  id: 'abc12345-6789-4000-8000-000000000001',
  payroll_period_id: period.id,
  user_id: 'emp-1',
  employee_name_snapshot: 'Angga Kasir',
  position_label_snapshot: 'Kasir',
  branch_name_snapshot: 'Laundry Pro 88 - Patriot',
  gross_salary: 1700000,
  total_deductions: 0,
  net_salary_calculated: 1700000,
  rounded_take_home_pay: 1700000,
  rounding_diff: 0,
  status: 'FINALIZED',
  owner_notes: null,
  paid_at: null,
  recorded_expense_id: null,
  created_at: '2027-01-01T00:00:00Z',
  updated_at: '2027-01-31T10:00:00Z',
};

describe('payrollPdfExport', () => {
  it('builds a valid scannable Owner digital signature QR payload', () => {
    const payload = buildOwnerSignatureQrPayload({
      slip,
      period,
      roundedTakeHomePay: 1700000,
    });

    expect(payload).toContain('TTD SAH - LAUNDRY PRO 88');
    expect(payload).toContain('Owner Laundry Pro 88');
    expect(payload).toContain('Angga Kasir (Kasir)');
    expect(payload).toContain('Laundry Pro 88 - Patriot');
    expect(payload).toContain('Januari 2027');
    expect(payload).toContain('Rp 1.700.000');
    expect(payload).toContain('ID Slip: ABC12345');

    const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
    expect(qr.modules.size).toBeGreaterThan(20);
  });
});
