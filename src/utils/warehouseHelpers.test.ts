import { describe, expect, it } from 'vitest';
import type { WarehouseMasterItem, WarehouseTransactionRow } from '@/types/warehouse';
import {
  buildMasterItemImportPreview,
  canOwnerEditWarehouseTx,
  computeWarehouseKpiMetrics,
  extractWarehouseErrorMessage,
  formatDateIndoShort,
  isMasterItemLowStock,
  normalizeWarehouseItemName,
  parsePastedMasterItemsText,
} from './warehouseHelpers';

const plastik50: WarehouseMasterItem = {
  id: 'item-plastik-50',
  name: 'Plastik 50',
  name_normalized: 'plastik 50',
  unit: '-',
  min_stock: 0,
  current_stock: -5,
  is_active: true,
  created_at: '2026-12-22T08:00:00Z',
  updated_at: '2026-12-22T08:00:00Z',
};

const deterjen: WarehouseMasterItem = {
  id: 'item-deterjen',
  name: 'Deterjen Cair',
  name_normalized: 'deterjen cair',
  unit: 'Jerigen 5L',
  min_stock: 5,
  current_stock: 10,
  is_active: true,
  created_at: '2026-12-22T08:00:00Z',
  updated_at: '2026-12-22T08:00:00Z',
};

describe('warehouseHelpers', () => {
  it('normalizes item names by trimming, collapsing spaces, and lowercasing', () => {
    expect(normalizeWarehouseItemName('  Plastik   50  ')).toBe('plastik 50');
    expect(normalizeWarehouseItemName('DETERJEN\tCair\n  5L')).toBe('deterjen cair 5l');
    expect(normalizeWarehouseItemName('')).toBe('');
  });

  it('formats ISO/YYYY-MM-DD dates into consistent Indonesian display format', () => {
    expect(formatDateIndoShort('2026-12-22')).toBe('22 Des 2026');
    expect(formatDateIndoShort('2026-01-05')).toBe('05 Jan 2026');
    expect(formatDateIndoShort('2026-05-17T03:00:00Z')).toBe('17 Mei 2026');
    expect(formatDateIndoShort(null)).toBe('-');
  });

  it('evaluates low-stock status based on per-item min_stock', () => {
    expect(isMasterItemLowStock({ current_stock: -5, min_stock: 0 })).toBe(true);
    expect(isMasterItemLowStock({ current_stock: 5, min_stock: 5 })).toBe(true);
    expect(isMasterItemLowStock({ current_stock: 6, min_stock: 5 })).toBe(false);
    expect(isMasterItemLowStock({ current_stock: 0, min_stock: 0 })).toBe(true);
  });

  it('enforces Owner-only 7-day window and non-voided status for Edit Terbatas', () => {
    const now = new Date('2026-12-23T10:00:00Z');
    const recentTx = {
      status: 'SHIPPED' as const,
      journal_type: 'OUT' as const,
      created_at: '2026-12-20T10:00:00Z',
    };
    const oldTx = {
      status: 'ACTIVE' as const,
      journal_type: 'IN' as const,
      created_at: '2026-12-10T10:00:00Z',
    };
    const voidedTx = {
      status: 'VOIDED' as const,
      journal_type: 'OUT' as const,
      created_at: '2026-12-23T09:00:00Z',
    };
    const reversalTx = {
      status: 'ACTIVE' as const,
      journal_type: 'VOID_REVERSAL' as const,
      created_at: '2026-12-23T09:00:00Z',
    };

    expect(canOwnerEditWarehouseTx(recentTx, true, 7, now)).toBe(true);
    expect(canOwnerEditWarehouseTx(recentTx, false, 7, now)).toBe(false);
    expect(canOwnerEditWarehouseTx(oldTx, true, 7, now)).toBe(false);
    expect(canOwnerEditWarehouseTx(voidedTx, true, 7, now)).toBe(false);
    expect(canOwnerEditWarehouseTx(reversalTx, true, 7, now)).toBe(false);
  });

  it('excludes VOIDED, VOID_REVERSAL, and ADJUST from supplier/branch KPI totals', () => {
    const txs: WarehouseTransactionRow[] = [
      {
        id: 'tx-1',
        tx_type: 'in',
        journal_type: 'IN',
        status: 'ACTIVE',
        tx_date: '2026-12-22',
        master_item_id: deterjen.id,
        item_name: deterjen.name,
        category_unit: deterjen.unit,
        unit_snapshot: deterjen.unit,
        quantity: 20,
        created_at: '2026-12-22T09:00:00Z',
      },
      {
        id: 'tx-2',
        tx_type: 'out',
        journal_type: 'OUT',
        status: 'SHIPPED',
        tx_date: '2026-12-22',
        master_item_id: deterjen.id,
        item_name: deterjen.name,
        category_unit: deterjen.unit,
        unit_snapshot: deterjen.unit,
        quantity: 4,
        created_at: '2026-12-22T10:00:00Z',
      },
      {
        id: 'tx-3',
        tx_type: 'out',
        journal_type: 'OUT',
        status: 'VOIDED',
        tx_date: '2026-12-22',
        master_item_id: deterjen.id,
        item_name: deterjen.name,
        category_unit: deterjen.unit,
        unit_snapshot: deterjen.unit,
        quantity: 5,
        created_at: '2026-12-22T11:00:00Z',
      },
      {
        id: 'tx-4',
        tx_type: 'in',
        journal_type: 'VOID_REVERSAL',
        status: 'ACTIVE',
        tx_date: '2026-12-22',
        master_item_id: deterjen.id,
        item_name: deterjen.name,
        category_unit: deterjen.unit,
        unit_snapshot: deterjen.unit,
        quantity: 5,
        ref_tx_id: 'tx-3',
        created_at: '2026-12-22T11:05:00Z',
      },
      {
        id: 'tx-5',
        tx_type: 'in',
        journal_type: 'ADJUST',
        status: 'ACTIVE',
        tx_date: '2026-12-22',
        master_item_id: deterjen.id,
        item_name: deterjen.name,
        category_unit: deterjen.unit,
        unit_snapshot: deterjen.unit,
        quantity: 10,
        created_at: '2026-12-22T08:00:00Z',
      },
    ];

    const kpi = computeWarehouseKpiMetrics({
      masterItems: [plastik50, deterjen],
      transactions: txs,
      matchesPeriod: () => true,
    });

    expect(kpi.activeItemsCount).toBe(2);
    expect(kpi.lowStockCount).toBe(1); // plastik50 (-5 <= 0)
    expect(kpi.supplierInCount).toBe(1);
    expect(kpi.supplierInTotalQty).toBe(20);
    expect(kpi.branchOutCount).toBe(1);
    expect(kpi.branchOutTotalQty).toBe(4);
    expect(kpi.pendingReceiptCount).toBe(1);
    expect(kpi.adjustCount).toBe(1);
  });

  it('parses pasted master item lines and classifies valid_new, duplicate_db, duplicate_file, and invalid rows', () => {
    const pasted = [
      'Nama Barang,Satuan,Stok Minimal,Stok Awal',
      '  plastik   50  ,Pack,10,50',
      'Lakban Bening,Roll,5,12',
      'lakban   bening,Roll,2,3',
      'Hanger Kawat,Pack,,',
      ',Pcs,1,2',
      'Parfum Sakura,Botol,-1,5',
    ].join('\n');

    const rows = parsePastedMasterItemsText(pasted, [plastik50, deterjen]);
    expect(rows).toHaveLength(6);

    expect(rows[0].status).toBe('duplicate_db');
    expect(rows[0].existingItem?.id).toBe(plastik50.id);

    expect(rows[1].status).toBe('valid_new');
    expect(rows[1].name).toBe('Lakban Bening');
    expect(rows[1].minStock).toBe(5);
    expect(rows[1].initialStock).toBe(12);

    expect(rows[2].status).toBe('duplicate_file');

    expect(rows[3].status).toBe('valid_new');
    expect(rows[3].minStock).toBe(0);
    expect(rows[3].initialStock).toBe(0);

    expect(rows[4].status).toBe('invalid');
    expect(rows[4].errorReason).toContain('Nama barang kosong');

    expect(rows[5].status).toBe('invalid');
    expect(rows[5].errorReason).toContain('Stok minimal harus angka >= 0');
  });

  it('builds import preview flagging negative initial stock or unit price as invalid and parses 6-col format', () => {
    const preview = buildMasterItemImportPreview(
      [
        { rowNumber: 2, name: 'Softener', unit: 'Jerigen 5L', minStockRaw: 3, initialStockRaw: -2 },
        { rowNumber: 3, name: 'Parfum', category: 'Bahan Kimia', unit: 'Liter', unitPriceRaw: -100, minStockRaw: 1, initialStockRaw: 2 },
      ],
      [plastik50]
    );
    expect(preview[0].status).toBe('invalid');
    expect(preview[0].errorReason).toContain('Stok awal harus angka >= 0');
    expect(preview[1].status).toBe('invalid');
    expect(preview[1].errorReason).toContain('Harga acuan harus angka >= 0');

    const sixCol = parsePastedMasterItemsText(
      [
        'Nama Barang,Kategori,Satuan,Harga Acuan,Stok Minimal,Stok Awal',
        'Deterjen Pro,Bahan Kimia,Jerigen 5L,85000,5,10',
      ].join('\n'),
      [plastik50]
    );
    expect(sixCol).toHaveLength(1);
    expect(sixCol[0].status).toBe('valid_new');
    expect(sixCol[0].category).toBe('Bahan Kimia');
    expect(sixCol[0].unitPrice).toBe(85000);
    expect(sixCol[0].minStock).toBe(5);
    expect(sixCol[0].initialStock).toBe(10);
  });

  it('extracts detailed messages from Supabase PostgREST plain error objects as well as Error instances', () => {
    const postgrestErr = {
      code: 'P0001',
      message:
        'Void ditolak: sebagian stok "Shoes Cleaner" dari transaksi masuk ini sudah terpakai (stok tersedia: 0.00 Pcs).',
      details: null,
      hint: null,
    };
    expect(extractWarehouseErrorMessage(postgrestErr, 'Gagal melakukan Void transaksi')).toContain(
      'Void ditolak: sebagian stok "Shoes Cleaner"'
    );
    expect(extractWarehouseErrorMessage(new Error('Network error'), 'Fallback')).toBe(
      'Network error'
    );
    expect(extractWarehouseErrorMessage(null, 'Fallback')).toBe('Fallback');
  });
});
