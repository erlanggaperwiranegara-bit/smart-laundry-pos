import { describe, expect, it } from 'vitest';
import {
  evaluateShipmentTargetHighlight,
  filterBranchStaffByTargetRole,
  formatWarehouseTargetSummary,
  resolveWarehouseActualReceiver,
} from './warehouseHelpers';
import { buildWarehouseRecapWAMessage } from '@/types/laundryPro88';
import type { WarehouseBranchStaffOption } from '@/types/warehouse';

const PKY = '20000000-0000-4000-8000-000000000001';
const PTR = '20000000-0000-4000-8000-000000000003';

const MOCK_STAFF: WarehouseBranchStaffOption[] = [
  { id: 'u-fenti', full_name: 'Fenti', app_role: 'kasir', can_iron: false, store_id: PKY, is_active: true },
  { id: 'u-riska', full_name: 'Riska', app_role: 'setrika', can_iron: true, store_id: PKY, is_active: true },
  { id: 'u-dean', full_name: 'Dean', app_role: 'kasir', can_iron: true, store_id: PTR, is_active: true },
  { id: 'u-indah', full_name: 'Indah', app_role: 'setrika', can_iron: true, store_id: PTR, is_active: true },
  { id: 'u-nonaktif', full_name: 'Mantan Staf', app_role: 'kasir', can_iron: false, store_id: PKY, is_active: false },
];

describe('warehouse distribution targeting & branch confirmation helpers', () => {
  it('filters active branch staff cleanly by branch, role, and can_iron flag', () => {
    expect(filterBranchStaffByTargetRole(MOCK_STAFF, '', 'ALL')).toHaveLength(0);

    const pkyAll = filterBranchStaffByTargetRole(MOCK_STAFF, PKY, 'ALL');
    expect(pkyAll.map((s) => s.full_name)).toEqual(['Fenti', 'Riska']);

    const pkyKasir = filterBranchStaffByTargetRole(MOCK_STAFF, PKY, 'KASIR');
    expect(pkyKasir.map((s) => s.full_name)).toEqual(['Fenti']);

    const pkySetrika = filterBranchStaffByTargetRole(MOCK_STAFF, PKY, 'SETRIKA');
    expect(pkySetrika.map((s) => s.full_name)).toEqual(['Riska']);

    // Patriot: Dean is kasir with can_iron=true so Dean appears in BOTH KASIR & SETRIKA!
    const ptrSetrika = filterBranchStaffByTargetRole(MOCK_STAFF, PTR, 'SETRIKA');
    expect(ptrSetrika.map((s) => s.full_name)).toEqual(['Dean', 'Indah']);
  });

  it('evaluates highlight badges accurately for target user & division (including can_iron)', () => {
    expect(
      evaluateShipmentTargetHighlight(
        { target_role: 'KASIR', target_user_id: 'u-fenti' },
        { id: 'u-fenti', appRole: 'kasir', canIron: false }
      )
    ).toBe('user');

    expect(
      evaluateShipmentTargetHighlight(
        { target_role: 'SETRIKA', target_user_id: null },
        { id: 'u-dean', appRole: 'kasir', canIron: true }
      )
    ).toBe('division');

    expect(
      evaluateShipmentTargetHighlight(
        { target_role: 'SETRIKA', target_user_id: 'u-riska' },
        { id: 'u-fenti', appRole: 'kasir', canIron: false }
      )
    ).toBeNull();
  });

  it('formats legacy and new target/actual receiver rows with null-safe fallbacks', () => {
    // Legacy RECEIVED row without target_role or received_by_name
    const legacyReceived = {
      status: 'RECEIVED' as const,
      target_role: null,
      target_user_id: null,
      target_user_name: null,
      received_by_user_id: null,
      received_by: null,
      received_by_name: null,
      received_by_role: null,
      receiver_name: 'Owner Laundry Pro 88',
      received_note: null,
      receive_notes: 'Lengkap',
    };
    expect(formatWarehouseTargetSummary(legacyReceived)).toBe('Semua Staf Cabang');
    expect(resolveWarehouseActualReceiver(legacyReceived)).toEqual({
      receiverName: 'Owner Laundry Pro 88',
      receiverRoleLabel: null,
      receivedNote: 'Lengkap',
      isDifferentFromTarget: false,
    });

    // New RECEIVED row where Kasir accepted shipment targeted to Bagian Setrika
    const crossDivision = {
      status: 'RECEIVED' as const,
      target_role: 'SETRIKA',
      target_user_id: 'u-riska',
      target_user_name: 'Riska',
      received_by_user_id: 'u-fenti',
      received_by: 'u-fenti',
      received_by_name: 'Fenti',
      received_by_role: 'kasir',
      receiver_name: 'Riska',
      received_note: 'Diterima kasir dulu, Riska sedang istirahat',
      receive_notes: null,
    };
    expect(formatWarehouseTargetSummary(crossDivision)).toBe('Bagian Setrika • Riska');
    expect(resolveWarehouseActualReceiver(crossDivision)).toEqual({
      receiverName: 'Fenti',
      receiverRoleLabel: 'Kasir',
      receivedNote: 'Diterima kasir dulu, Riska sedang istirahat',
      isDifferentFromTarget: true,
    });
  });

  it('includes target, status, actual receiver, role, and notes in WA recap message', () => {
    const msg = buildWarehouseRecapWAMessage({
      txType: 'out',
      periodLabel: 'Desember 2026',
      storeNameMap: { [PKY]: 'Pekayon' },
      rows: [
        {
          id: 'tx-1',
          tx_type: 'out',
          tx_date: '2026-12-25',
          item_name: 'Parfum Downy',
          category_unit: 'Jerigen 5L',
          quantity: 2,
          target_store_id: PKY,
          target_role: 'SETRIKA',
          target_user_name: 'Riska',
          status: 'RECEIVED',
          received_by_name: 'Fenti',
          received_by_role: 'kasir',
          received_note: 'Dus aman',
          notes: 'Kirim pagi',
          recorded_by_name: 'Owner',
          created_at: '2026-12-25T08:00:00Z',
        },
      ],
    });
    expect(msg).toContain('Target: Bagian Setrika • Riska');
    expect(msg).toContain('Diterima: Fenti (Kasir)');
    expect(msg).toContain('Kirim: Kirim pagi');
    expect(msg).toContain('Terima: Dus aman');
  });
});
