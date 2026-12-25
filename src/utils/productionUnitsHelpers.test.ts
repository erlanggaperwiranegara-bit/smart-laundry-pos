import { describe, expect, it } from 'vitest';
import {
  buildOwnerStaffCommissionSummary,
  computePersonalProductionSummary,
  computeUnitCommissionAmount,
  countOtherOrderActiveUnits,
  getEffectiveUnitCommission,
  resolveOrderParentRack,
} from './productionUnitsHelpers';
import type { BranchProductionUnit, OwnerProductionUnitRow } from '@/types/productionUnits';

const PKY = '20000000-0000-4000-8000-000000000001';

const makeUnit = (overrides: Partial<OwnerProductionUnitRow> = {}): OwnerProductionUnitRow => ({
  id: 'u-1',
  order_id: 'ord-1',
  order_item_id: 'oi-1',
  store_id: PKY,
  service_id: 'svc-1',
  service_name_snapshot: '7KG CUCI SETRIKA',
  service_category_snapshot: 'Kiloan',
  unit_index: 1,
  unit_total_in_item: 1,
  normal_unit_price_snapshot: 45000,
  commission_type_snapshot: 'FIXED',
  commission_value_snapshot: 10500,
  commission_amount_snapshot: 10500,
  adjusted_commission_type: null,
  adjusted_commission_value: null,
  adjusted_commission_amount: null,
  adjustment_note: null,
  adjusted_by: null,
  adjusted_at: null,
  status: 'COMPLETED',
  assigned_staff_id: 'staff-riska',
  assigned_staff_name: 'Riska',
  started_at: '2026-12-25T08:00:00+07:00',
  completed_at: '2026-12-25T09:00:00+07:00',
  completed_by_user_id: 'staff-riska',
  completed_by_name: 'Riska',
  completed_by_role: 'setrika',
  is_assisted_close: false,
  pcs_count: 14,
  rack_location: 'Rak B2',
  created_at: '2026-12-25T07:00:00+07:00',
  updated_at: '2026-12-25T09:00:00+07:00',
  order_code: 'PKY-101',
  customer_name: 'Budi',
  order_execution_status: 'ready_for_pickup',
  ...overrides,
});

describe('production work units & Owner commission helpers', () => {
  it('computes FIXED and PERCENTAGE commission from catalog normal price BEFORE order discounts', () => {
    expect(computeUnitCommissionAmount('FIXED', 10500, 45000)).toBe(10500);
    expect(computeUnitCommissionAmount('FIXED', 6000, 28000)).toBe(6000);
    expect(computeUnitCommissionAmount('PERCENTAGE', 10, 24000)).toBe(2400);
    expect(computeUnitCommissionAmount('PERCENTAGE', 20, 45000)).toBe(9000);
    expect(computeUnitCommissionAmount('NONE', 20, 45000)).toBe(0);
  });

  it('prefers Owner adjusted_commission_amount over default commission_amount_snapshot', () => {
    const base = makeUnit({ commission_amount_snapshot: 9000, adjusted_commission_amount: null });
    expect(getEffectiveUnitCommission(base)).toBe(9000);

    const adjusted = makeUnit({
      commission_amount_snapshot: 9000,
      adjusted_commission_type: 'FIXED',
      adjusted_commission_value: 12000,
      adjusted_commission_amount: 12000,
      adjustment_note: 'Sepatu sangat kotor',
    });
    expect(getEffectiveUnitCommission(adjusted)).toBe(12000);
  });

  it('enforces anti-hoarding count strictly on OTHER orders (same-order claim allowed)', () => {
    const units: BranchProductionUnit[] = [
      makeUnit({ id: 'a1', order_id: 'ord-A', status: 'IN_PROGRESS', assigned_staff_id: 'staff-1' }),
      makeUnit({ id: 'b1', order_id: 'ord-B', status: 'IN_PROGRESS', assigned_staff_id: 'staff-1' }),
      makeUnit({ id: 'b2', order_id: 'ord-B', status: 'PENDING', assigned_staff_id: null }),
    ];

    // Claiming from a NEW order C -> already holds 2 active units on other orders (A & B) -> blocked
    expect(countOtherOrderActiveUnits(units, 'staff-1', 'ord-C')).toBe(2);
    // Claiming another unit in SAME order B -> only 1 active unit on other orders (A) -> allowed!
    expect(countOtherOrderActiveUnits(units, 'staff-1', 'ord-B')).toBe(1);
    expect(resolveOrderParentRack([makeUnit({ rack_location: 'Rak B2' })], null)).toBe('Rak B2');
  });

  it('computes personal non-financial achievements strictly for the logged-in staff', () => {
    const now = new Date('2026-12-25T14:00:00+07:00');
    const units: BranchProductionUnit[] = [
      makeUnit({ id: '1', service_name_snapshot: '7KG CUCI SETRIKA', assigned_staff_id: 'staff-riska', completed_at: '2026-12-25T10:00:00+07:00' }),
      makeUnit({ id: '2', service_name_snapshot: '4KG SETRIKA', assigned_staff_id: 'staff-riska', completed_at: '2026-12-25T11:00:00+07:00' }),
      makeUnit({ id: '3', service_name_snapshot: 'SHOES DEEP CLEANING REGULER', service_category_snapshot: 'Sepatu & Tas', assigned_staff_id: 'staff-riska', completed_at: '2026-12-20T11:00:00+07:00' }),
      makeUnit({ id: '4', service_name_snapshot: '7KG CUCI SETRIKA', assigned_staff_id: 'staff-other', completed_at: '2026-12-25T10:00:00+07:00' }),
    ];

    const today = computePersonalProductionSummary({ units, staffId: 'staff-riska', period: 'today', now });
    expect(today).toEqual({ paket7KgCount: 1, paket4KgCount: 1, satuanUnitCount: 0, totalCompletedUnits: 2 });

    const month = computePersonalProductionSummary({ units, staffId: 'staff-riska', period: 'month', now });
    expect(month).toEqual({ paket7KgCount: 1, paket4KgCount: 1, satuanUnitCount: 1, totalCompletedUnits: 3 });
  });

  it('merges production_work_units and pre-slot legacy logs without double counting', () => {
    const units: OwnerProductionUnitRow[] = [
      makeUnit({
        id: 'u-1',
        order_id: 'ord-new',
        service_name_snapshot: '7KG CUCI SETRIKA',
        commission_amount_snapshot: 10500,
      }),
      makeUnit({
        id: 'u-2',
        order_id: 'ord-new',
        service_name_snapshot: 'SPREI 1 SET REGULER',
        service_category_snapshot: 'Satuan',
        commission_type_snapshot: 'PERCENTAGE',
        commission_value_snapshot: 10,
        normal_unit_price_snapshot: 24000,
        commission_amount_snapshot: 2400,
      }),
      makeUnit({
        id: 'u-void',
        order_id: 'ord-cancel',
        order_execution_status: 'cancelled',
        commission_amount_snapshot: 10500,
      }),
    ];

    const summary = buildOwnerStaffCommissionSummary({
      units,
      legacyLogs: [
        // Duplicate order_id -> MUST NOT double count
        {
          id: 'log-dup',
          order_id: 'ord-new',
          order_code: 'PKY-101',
          store_id: PKY,
          customer_name: 'Budi',
          staff_id: 'staff-riska',
          staff_name: 'Riska',
          started_at: '2026-12-25T08:00:00Z',
          completed_at: '2026-12-25T09:00:00Z',
          duration_minutes: 30,
          paket_4kg_count: 0,
          paket_7kg_count: 1,
          satuan_pcs_count: 1,
          kiloan_lain_kg: 0,
          total_kg: 7,
          total_pcs: 1,
          created_at: '2026-12-25T09:00:00Z',
        },
        // Pre-slot legacy order -> included in hybrid report!
        {
          id: 'log-old',
          order_id: 'ord-old',
          order_code: 'PKY-010',
          store_id: PKY,
          customer_name: 'Siti',
          staff_id: 'staff-riska',
          staff_name: 'Riska',
          started_at: '2026-12-19T08:00:00Z',
          completed_at: '2026-12-19T09:00:00Z',
          duration_minutes: 25,
          paket_4kg_count: 2,
          paket_7kg_count: 0,
          satuan_pcs_count: 0,
          kiloan_lain_kg: 0,
          total_kg: 8,
          total_pcs: 0,
          created_at: '2026-12-19T09:00:00Z',
        },
      ],
      defaultRate7Kg: 10500,
      defaultRate4Kg: 6000,
      storeNameMap: { [PKY]: 'Laundry Pro 88 - Pekayon' },
    });

    expect(summary).toHaveLength(1);
    expect(summary[0].paket7KgCount).toBe(1);
    expect(summary[0].paket7KgCommission).toBe(10500);
    expect(summary[0].paket4KgCount).toBe(2);
    expect(summary[0].paket4KgCommission).toBe(12000);
    expect(summary[0].satuanUnitCount).toBe(1);
    expect(summary[0].satuanCommission).toBe(2400);
    expect(summary[0].totalCommission).toBe(24900);
  });
});
