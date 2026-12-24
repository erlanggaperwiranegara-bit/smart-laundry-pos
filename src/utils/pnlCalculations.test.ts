import { describe, expect, it } from 'vitest';
import type {
  MonthlyPnlOverrideRow,
  UnifiedExpenseRow,
  WarehouseTransactionRow,
} from '@/types/warehouse';
import {
  computeIncomeStatement,
  computeUnifiedExpenseMetrics,
  formatAccountingRp,
  formatMarginLabel,
} from './pnlCalculations';

const STORE_PKY = '20000000-0000-4000-8000-000000000001';
const STORE_CMN = '20000000-0000-4000-8000-000000000002';

describe('pnlCalculations', () => {
  it('separates Cash Out vs Branch Operational Cost without double-counting Shopee purchases and COGS', () => {
    const expenses: UnifiedExpenseRow[] = [
      {
        id: 'e-1',
        store_id: STORE_PKY,
        expense_date: '2026-12-20',
        category: 'gas',
        opex_category: 'Gas LPG',
        expense_group: 'OPEX',
        funding_source: 'cash_drawer',
        funding_channel: 'LACI_KASIR',
        amount: 150000,
        description: 'Gas LPG',
        status: 'ACTIVE',
      },
      {
        id: 'e-2',
        store_id: STORE_PKY,
        expense_date: '2026-12-01',
        category: 'other',
        opex_category: 'Sewa Ruko',
        expense_group: 'FIXED_COST',
        funding_source: 'owner_transfer',
        funding_channel: 'PUSAT_TRANSFER',
        amount: 4583333,
        description: 'Sewa Ruko Pekayon',
        status: 'ACTIVE',
      },
      {
        id: 'e-3',
        store_id: STORE_PKY,
        expense_date: '2026-12-10',
        category: 'other',
        opex_category: 'Bahan Kimia',
        expense_group: 'WAREHOUSE_PURCHASE',
        funding_source: 'owner_transfer',
        funding_channel: 'SHOPEE',
        vendor_name: 'Shopee',
        is_central_warehouse: true,
        amount: 1200000,
        description: 'Belanja Deterjen Shopee',
        status: 'ACTIVE',
      },
      {
        id: 'e-4',
        store_id: STORE_PKY,
        expense_date: '2026-12-12',
        category: 'gas',
        opex_category: 'Gas LPG',
        expense_group: 'OPEX',
        funding_source: 'cash_drawer',
        funding_channel: 'LACI_KASIR',
        amount: 99000,
        description: 'Salah input - VOIDED',
        status: 'VOIDED',
      },
      {
        id: 'e-5',
        store_id: STORE_PKY,
        expense_date: '2026-12-18',
        category: 'other',
        opex_category: 'Lainnya',
        expense_group: 'OPEX',
        funding_source: 'cash_drawer',
        funding_channel: 'LACI_KASIR',
        amount: 150000,
        description: '[KASBON] Uji arsip kasbon lama tidak boleh masuk OPEX',
        status: 'ACTIVE',
      },
    ];

    const warehouseOuts: WarehouseTransactionRow[] = [
      {
        id: 'w-1',
        tx_type: 'out',
        journal_type: 'OUT',
        status: 'RECEIVED',
        tx_date: '2026-12-15',
        item_name: 'Deterjen Cair',
        category_unit: 'Jerigen 5L',
        unit_snapshot: 'Jerigen 5L',
        unit_price_snapshot: 100000,
        quantity: 4,
        target_store_id: STORE_PKY,
        created_at: '2026-12-15T08:00:00Z',
      },
      {
        id: 'w-2',
        tx_type: 'out',
        journal_type: 'OUT',
        status: 'VOIDED',
        tx_date: '2026-12-16',
        item_name: 'Deterjen Cair',
        category_unit: 'Jerigen 5L',
        unit_snapshot: 'Jerigen 5L',
        unit_price_snapshot: 100000,
        quantity: 10,
        target_store_id: STORE_PKY,
        created_at: '2026-12-16T08:00:00Z',
      },
    ];

    const allSummary = computeUnifiedExpenseMetrics({
      expenses,
      warehouseOutTransactions: warehouseOuts,
      selectedStoreId: 'ALL',
    });

    // Cash Out = 150,000 (OPEX) + 1,200,000 (Shopee) + 4,583,333 (Rent) = 5,933,333 (VOIDED excluded!)
    expect(allSummary.totalCashOut).toBe(5933333);
    // Warehouse COGS = 4 * 100,000 = 400,000 (VOIDED excluded!)
    expect(allSummary.warehouseOutCogsTotal).toBe(400000);
    // Branch Operational Cost = 400,000 (COGS) + 150,000 (OPEX) + 4,583,333 (Rent) = 5,133,333
    expect(allSummary.totalBranchOperationalCost).toBe(5133333);
    // Central Warehouse Stock Value Delta = 1,200,000 - 400,000 = +800,000
    expect(allSummary.centralWarehouseInventoryDelta).toBe(800000);
    // Legacy [KASBON] archive excluded from OPEX & tracked separately
    expect(allSummary.legacyKasbonArchiveTotal).toBe(150000);
  });

  it('computes full Income Statement with overrides, tax modes, and safe margin percentages (including revenue = 0)', () => {
    const expenses: UnifiedExpenseRow[] = [
      {
        id: 'e-sal',
        store_id: STORE_PKY,
        expense_date: '2026-12-25',
        category: 'other',
        opex_category: 'Total Gaji Cabang',
        expense_group: 'OPEX',
        funding_source: 'owner_transfer',
        funding_channel: 'PUSAT_TRANSFER',
        amount: 3000000,
        description: 'Gaji Pekayon',
        status: 'ACTIVE',
      },
      {
        id: 'e-rent',
        store_id: STORE_PKY,
        expense_date: '2026-12-01',
        category: 'other',
        opex_category: 'Sewa Ruko',
        expense_group: 'FIXED_COST',
        funding_source: 'owner_transfer',
        funding_channel: 'PUSAT_TRANSFER',
        amount: 4000000,
        description: 'Sewa Ruko',
        status: 'ACTIVE',
      },
      {
        id: 'e-util',
        store_id: STORE_PKY,
        expense_date: '2026-12-10',
        category: 'electricity',
        opex_category: 'Token Listrik',
        expense_group: 'OPEX',
        funding_source: 'cash_drawer',
        funding_channel: 'LACI_KASIR',
        amount: 500000,
        description: 'Token',
        status: 'ACTIVE',
      },
      {
        id: 'e-shopee',
        store_id: STORE_PKY,
        expense_date: '2026-12-10',
        category: 'other',
        opex_category: 'Bahan Kimia',
        expense_group: 'WAREHOUSE_PURCHASE',
        funding_source: 'owner_transfer',
        funding_channel: 'SHOPEE',
        amount: 9999999,
        description: 'Must NOT enter P&L OPEX',
        status: 'ACTIVE',
      },
    ];

    const warehouseOuts: WarehouseTransactionRow[] = [
      {
        id: 'w-out',
        tx_type: 'out',
        journal_type: 'OUT',
        status: 'SHIPPED',
        tx_date: '2026-12-12',
        item_name: 'Parfum',
        category_unit: 'Liter',
        unit_snapshot: 'Liter',
        unit_price_snapshot: 250000,
        quantity: 4,
        target_store_id: STORE_PKY,
        created_at: '2026-12-12T08:00:00Z',
      },
    ];

    const overrides: MonthlyPnlOverrideRow[] = [
      {
        id: 'ov-dep',
        store_id: STORE_PKY,
        scope_key: STORE_PKY,
        period_month: '2026-12',
        line_key: 'opex_depreciation',
        override_amount: 500000,
        note: 'Penyusutan 4 mesin',
        is_active: true,
      },
      {
        id: 'ov-tax',
        store_id: STORE_PKY,
        scope_key: STORE_PKY,
        period_month: '2026-12',
        line_key: 'tax',
        override_amount: null,
        tax_mode: 'pct_revenue',
        tax_rate: 0.5, // UMKM 0.5% dari Omzet
        note: 'PPh Final UMKM 0,5%',
        is_active: true,
      },
    ];

    const pnl = computeIncomeStatement({
      salesRevenueAuto: 20000000,
      warehouseOutTransactions: warehouseOuts,
      expenses,
      overrides,
      selectedStoreId: STORE_PKY,
    });

    expect(pnl.revenue).toBe(20000000);
    expect(pnl.cogs).toBe(1000000); // 4 * 250,000 (Shopee 9,999,999 excluded!)
    expect(pnl.grossProfit).toBe(19000000);
    expect(pnl.grossMarginPct).toBeCloseTo(95, 1);
    expect(pnl.totalOpex).toBe(8000000); // 3M + 4M + 500k + 0 + 500k
    expect(pnl.ebit).toBe(11000000);
    expect(pnl.operatingMarginPct).toBeCloseTo(55, 1);
    expect(pnl.taxAmount).toBe(100000); // 0.5% * 20,000,000
    expect(pnl.netProfit).toBe(10900000);
    expect(pnl.netMarginPct).toBeCloseTo(54.5, 1);

    // Zero-revenue safety: margins must be null & formatted as '-' (never NaN / Infinity)
    const zeroPnl = computeIncomeStatement({
      salesRevenueAuto: 0,
      warehouseOutTransactions: [],
      expenses: [],
      overrides: [],
      selectedStoreId: STORE_CMN,
    });
    expect(zeroPnl.grossMarginPct).toBeNull();
    expect(formatMarginLabel('Gross Margin', zeroPnl.grossMarginPct)).toBe('Gross Margin: -');
    expect(formatAccountingRp(80000, true)).toBe('(80.000)');
    expect(formatAccountingRp(-50000, false)).toBe('(50.000)');
  });
});
