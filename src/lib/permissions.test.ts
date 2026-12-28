import { describe, expect, it } from 'vitest';
import {
  canAccessRoute,
  evaluateUserPermissions,
  getNavigationGroups,
  getNavigationItems,
  getRoleBadges,
  type PermissionProfileInput,
} from './permissions';

describe('src/lib/permissions.ts — Single Source of Truth Permission & Navigation Matrix', () => {
  it('Delivery + can_iron = true MUST have Setrika menu & access, and NEVER see Owner commission/payroll/reports', () => {
    const yuliDeliveryIron: PermissionProfileInput = {
      id: 'u-yuli',
      role: 'staff',
      app_role: 'delivery',
      store_id: '20000000-0000-4000-8000-000000000001',
      can_iron: true,
    };

    const p = evaluateUserPermissions(yuliDeliveryIron);
    expect(p.appRole).toBe('delivery');
    expect(p.isFieldRole).toBe(true);
    expect(p.canAccessDelivery).toBe(true);
    expect(p.canIron).toBe(true);
    expect(p.canAccessIroningQueue).toBe(true);
    expect(p.canConfirmBranchDistribution).toBe(true);
    expect(p.canAccessKasbon).toBe(true);

    // Strictly forbidden for Delivery + can_iron
    expect(p.canAccessPOS).toBe(false);
    expect(p.canAccessWarehouse).toBe(false);
    expect(p.canEditOrVoidWarehouse).toBe(false);
    expect(p.canSubmitCustomDeposit).toBe(false);
    expect(p.canVerifyCustomDeposit).toBe(false);
    expect(p.canAccessMonthlyClosing).toBe(false);
    expect(p.canAccessOwnerReports).toBe(false);
    expect(p.canAccessPayroll).toBe(false);
    expect(p.canViewProductionCommission).toBe(false);
    expect(p.canManageMasterData).toBe(false);

    // Navigation & badges automatically include Setrika & Rangkap Setrika
    const navPaths = getNavigationItems(yuliDeliveryIron).map((n) => n.path);
    expect(navPaths).toContain('/setrika');
    expect(navPaths).toContain('/kasbon');
    expect(navPaths).not.toContain('/revenue-report');
    expect(navPaths).not.toContain('/warehouse');
    expect(navPaths).not.toContain('/reconciliation');

    const badges = getRoleBadges(yuliDeliveryIron).map((b) => b.label);
    expect(badges).toEqual(['Peran: Delivery', 'Rangkap Setrika']);

    // Route sync check
    expect(canAccessRoute(yuliDeliveryIron, '/setrika')).toBe(true);
    expect(canAccessRoute(yuliDeliveryIron, '/revenue-report')).toBe(false);
    expect(canAccessRoute(yuliDeliveryIron, '/warehouse')).toBe(false);
    expect(canAccessRoute(yuliDeliveryIron, '/reconciliation')).toBe(false);
  });

  it('Delivery + can_iron = false MUST NOT have Setrika access or menu', () => {
    const pureDelivery: PermissionProfileInput = {
      id: 'u-del',
      role: 'staff',
      app_role: 'delivery',
      store_id: '20000000-0000-4000-8000-000000000001',
      can_iron: false,
    };

    const p = evaluateUserPermissions(pureDelivery);
    expect(p.canAccessDelivery).toBe(true);
    expect(p.canAccessIroningQueue).toBe(false);
    expect(getNavigationItems(pureDelivery).map((n) => n.path)).not.toContain('/setrika');
    expect(canAccessRoute(pureDelivery, '/setrika')).toBe(false);
  });

  it('Kasir + can_iron = true MUST have POS, Setrika, & Branch Distribution Confirm, and NEVER Edit/Void Warehouse or see Commission/Payroll', () => {
    const deanKasirIron: PermissionProfileInput = {
      id: 'u-dean',
      role: 'staff',
      app_role: 'kasir',
      store_id: '20000000-0000-4000-8000-000000000003',
      can_iron: true,
    };

    const p = evaluateUserPermissions(deanKasirIron);
    expect(p.canAccessPOS).toBe(true);
    expect(p.canAccessOrderHistory).toBe(true);
    expect(p.canAccessCustomers).toBe(true);
    expect(p.canAccessIroningQueue).toBe(true);
    expect(p.canConfirmBranchDistribution).toBe(true);
    expect(p.canAccessKasbon).toBe(true);

    // Forbidden
    expect(p.canAccessWarehouse).toBe(false);
    expect(p.canEditOrVoidWarehouse).toBe(false);
    expect(p.canSubmitCustomDeposit).toBe(false);
    expect(p.canVerifyCustomDeposit).toBe(false);
    expect(p.canAccessMonthlyClosing).toBe(false);
    expect(p.canAccessOwnerReports).toBe(false);
    expect(p.canAccessPayroll).toBe(false);
    expect(p.canViewProductionCommission).toBe(false);
    expect(p.canManageMasterData).toBe(false);

    const navPaths = getNavigationItems(deanKasirIron).map((n) => n.path);
    expect(navPaths).toContain('/setrika');
    expect(navPaths).toContain('/kasbon');
    expect(navPaths).not.toContain('/warehouse');
    expect(navPaths).not.toContain('/revenue-report');

    expect(getRoleBadges(deanKasirIron).map((b) => b.label)).toEqual([
      'Kasir',
      'Rangkap Setrika',
    ]);
    expect(canAccessRoute(deanKasirIron, '/pos')).toBe(true);
    expect(canAccessRoute(deanKasirIron, '/setrika')).toBe(true);
    expect(canAccessRoute(deanKasirIron, '/warehouse')).toBe(false);
    expect(canAccessRoute(deanKasirIron, '/revenue-report')).toBe(false);
  });

  it('Kasir with custom home_permissions & action_permissions respects granular overrides', () => {
    const restrictedKasir: PermissionProfileInput = {
      id: 'u-sumi',
      role: 'staff',
      app_role: 'kasir',
      store_id: '20000000-0000-4000-8000-000000000001',
      can_iron: false,
      home_permissions: { can_create_order: false, can_record_expense: false },
      action_permissions: { can_manage_service_availability: true },
    };

    const p = evaluateUserPermissions(restrictedKasir);
    expect(p.canAccessPOS).toBe(false);
    expect(p.canAccessExpenses).toBe(false);
    expect(p.canAccessServices).toBe(true);
    expect(p.canAccessIroningQueue).toBe(false);

    const navPaths = getNavigationItems(restrictedKasir).map((n) => n.path);
    expect(navPaths).toContain('/services');
    expect(navPaths).not.toContain('/setrika');
    expect(canAccessRoute(restrictedKasir, '/pos')).toBe(false);
    expect(canAccessRoute(restrictedKasir, '/services')).toBe(true);
  });

  it('Bagian Setrika (pure) only accesses Ironing Queue, Branch Distribution Confirm, & Kasbon (zero Rp/Owner access)', () => {
    const riskaSetrika: PermissionProfileInput = {
      id: 'u-riska',
      role: 'staff',
      app_role: 'setrika',
      store_id: '20000000-0000-4000-8000-000000000001',
      can_iron: false, // Even if flag is false, pure setrika always irons
    };

    const p = evaluateUserPermissions(riskaSetrika);
    expect(p.isPureSetrika).toBe(true);
    expect(p.canIron).toBe(true);
    expect(p.canAccessIroningQueue).toBe(true);
    expect(p.canConfirmBranchDistribution).toBe(true);
    expect(p.canAccessKasbon).toBe(true);

    // Strictly forbidden
    expect(p.canAccessPOS).toBe(false);
    expect(p.canAccessOrderHistory).toBe(false);
    expect(p.canAccessCustomers).toBe(false);
    expect(p.canAccessDelivery).toBe(false);
    expect(p.canAccessWarehouse).toBe(false);
    expect(p.canEditOrVoidWarehouse).toBe(false);
    expect(p.canSubmitCustomDeposit).toBe(false);
    expect(p.canAccessOwnerReports).toBe(false);
    expect(p.canAccessPayroll).toBe(false);
    expect(p.canViewProductionCommission).toBe(false);
    expect(p.canManageMasterData).toBe(false);

    // Pure setrika already lands on SetrikaHomeView at /home, so field header shows Kasbon only (no duplicate /setrika button)
    const fieldHeaderPaths = getNavigationItems(riskaSetrika)
      .filter((i) => i.showInFieldHeader)
      .map((i) => i.path);
    expect(fieldHeaderPaths).toEqual(['/kasbon']);
    expect(canAccessRoute(riskaSetrika, '/pos')).toBe(false);
    expect(canAccessRoute(riskaSetrika, '/revenue-report')).toBe(false);
  });

  it('Manager accesses operational modules & Custom Deposit, NEVER verifies deposit, closes month, or accesses Payroll/Commission/Owner Reports', () => {
    const fitriManager: PermissionProfileInput = {
      id: 'u-fitri',
      role: 'staff',
      app_role: 'manager',
      store_id: '20000000-0000-4000-8000-000000000003',
      can_iron: true,
      all_branches: true,
    };

    const p = evaluateUserPermissions(fitriManager);
    expect(p.isManager).toBe(true);
    expect(p.isOwner).toBe(false);
    expect(p.canAccessPOS).toBe(true);
    expect(p.canAccessWarehouse).toBe(true);
    expect(p.canConfirmBranchDistribution).toBe(true);
    expect(p.canSubmitCustomDeposit).toBe(true);
    expect(p.canAccessIroningQueue).toBe(true);
    expect(p.canAccessIroningPerformance).toBe(true);

    // Strictly Owner-only capabilities MUST remain false even with all_branches = true
    expect(p.canVerifyCustomDeposit).toBe(false);
    expect(p.canAccessMonthlyClosing).toBe(false);
    expect(p.canEditOrVoidWarehouse).toBe(false);
    expect(p.canAccessOwnerReports).toBe(false);
    expect(p.canAccessPayroll).toBe(false);
    expect(p.canViewProductionCommission).toBe(false);
    expect(p.canManageMasterData).toBe(false);

    const navPaths = getNavigationItems(fitriManager).map((i) => i.path);
    expect(navPaths).toContain('/reconciliation');
    expect(navPaths).toContain('/warehouse');
    expect(navPaths).toContain('/setrika');
    expect(navPaths).not.toContain('/revenue-report');
    expect(navPaths).not.toContain('/analytics');
    expect(navPaths).not.toContain('/employees');
    expect(navPaths).not.toContain('/stores');
    expect(navPaths).not.toContain('/audit-logs');

    expect(canAccessRoute(fitriManager, '/reconciliation')).toBe(true);
    expect(canAccessRoute(fitriManager, '/revenue-report')).toBe(false);
    expect(canAccessRoute(fitriManager, '/analytics')).toBe(false);
    expect(canAccessRoute(fitriManager, '/employees')).toBe(false);
    expect(canAccessRoute(fitriManager, '/stores')).toBe(false);
  });

  it('Owner has full access to all capabilities, navigation groups, Payroll, Commission, & Monthly Closing', () => {
    const owner: PermissionProfileInput = {
      id: 'u-owner',
      role: 'laundry_owner',
      app_role: 'owner',
      store_id: null,
      can_iron: false,
    };

    const p = evaluateUserPermissions(owner);
    expect(p.isOwner).toBe(true);
    expect(p.canAccessPOS).toBe(true);
    expect(p.canAccessIroningQueue).toBe(true);
    expect(p.canAccessDelivery).toBe(true);
    expect(p.canAccessWarehouse).toBe(true);
    expect(p.canEditOrVoidWarehouse).toBe(true);
    expect(p.canConfirmBranchDistribution).toBe(true);
    expect(p.canSubmitCustomDeposit).toBe(true);
    expect(p.canVerifyCustomDeposit).toBe(true);
    expect(p.canAccessMonthlyClosing).toBe(true);
    expect(p.canAccessOwnerReports).toBe(true);
    expect(p.canAccessPayroll).toBe(true);
    expect(p.canViewProductionCommission).toBe(true);
    expect(p.canManageMasterData).toBe(true);

    const groups = getNavigationGroups(owner);
    expect(groups.map((g) => g.groupLabel)).toEqual(['Operasional', 'Manajemen Owner']);
    expect(canAccessRoute(owner, '/revenue-report')).toBe(true);
    expect(canAccessRoute(owner, '/analytics')).toBe(true);
    expect(canAccessRoute(owner, '/employees')).toBe(true);
    expect(canAccessRoute(owner, '/stores')).toBe(true);
    expect(canAccessRoute(owner, '/audit-logs')).toBe(true);
  });
});
