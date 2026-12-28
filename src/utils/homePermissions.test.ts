import { describe, expect, it } from 'vitest';
import {
  canCancelOrderByWindow,
  canUserIron,
  countCustomOverrides,
  formatPhoneForUser,
  getAllowedKasirTabs,
  maskPhoneNumber,
  resolveActionPermissions,
  resolveHomePermissions,
  sanitizeActionPermissionsForSave,
  sanitizeHomePermissionsForSave,
  validateDiscountByPermissions,
} from '@/utils/homePermissions';

describe('homePermissions, actionPermissions & canUserIron utilities', () => {
  it('falls back to full kasir defaults (including show_tab_ironing_queue) when home_permissions is null', () => {
    const perms = resolveHomePermissions('kasir', null);
    expect(perms.show_daily_revenue).toBe(true);
    expect(perms.can_record_expense).toBe(true);
    expect(perms.can_close_shift).toBe(true);
    expect(perms.can_create_order).toBe(true);
    expect(perms.can_pickup_order).toBe(true);
    expect(perms.show_tab_washer_dryer).toBe(true);
    expect(perms.show_tab_ironing_queue).toBe(true);
    expect(perms.show_tab_ironing_progress).toBe(true);
    expect(perms.show_tab_ready_rack).toBe(true);
    expect(perms.show_tab_hold).toBe(true);
    expect(getAllowedKasirTabs(perms)).toEqual([
      'washer_dryer',
      'ironing_queue',
      'ironing_progress',
      'ready_rack',
      'attention',
    ]);
  });

  it('hides daily revenue for one cashier when show_daily_revenue is false while keeping other defaults', () => {
    const restricted = resolveHomePermissions('kasir', { show_daily_revenue: false });
    const normal = resolveHomePermissions('kasir', null);

    expect(restricted.show_daily_revenue).toBe(false);
    expect(restricted.can_create_order).toBe(true);
    expect(normal.show_daily_revenue).toBe(true);
  });

  it('automatically picks the first remaining allowed tab when earlier tabs are disabled', () => {
    const perms = resolveHomePermissions('kasir', {
      show_tab_washer_dryer: false,
      show_tab_ironing_queue: false,
      show_tab_ironing_progress: true,
      show_tab_ready_rack: false,
      show_tab_hold: true,
    });
    expect(getAllowedKasirTabs(perms)).toEqual(['ironing_progress', 'attention']);
  });

  it('resolves canUserIron strictly from setrika role or boolean can_iron flag', () => {
    expect(canUserIron({ app_role: 'setrika', can_iron: false })).toBe(true);
    expect(canUserIron({ app_role: 'kasir', can_iron: true })).toBe(true); // Dean / Via
    expect(canUserIron({ app_role: 'manager', can_iron: true })).toBe(true); // Fitri / Yuni
    expect(canUserIron({ app_role: 'delivery', can_iron: true })).toBe(true); // Yuli (Delivery + Rangkap Setrika)
    expect(canUserIron({ app_role: 'delivery', can_iron: false })).toBe(false);
    expect(canUserIron({ app_role: 'kasir', can_iron: false })).toBe(false); // Sumi / Fenti / Nisa / Nike
    expect(canUserIron({ app_role: 'kasir', can_iron: null })).toBe(false);
  });

  it('never duplicates can_iron inside sanitized home_permissions JSONB', () => {
    const dirty = {
      ...resolveHomePermissions('kasir', null),
      can_iron: true,
    } as any;
    const cleaned = sanitizeHomePermissionsForSave(dirty);
    expect(cleaned).not.toBeNull();
    expect('can_iron' in (cleaned as Record<string, unknown>)).toBe(false);
  });

  it('provides safe role defaults for actionPermissions (including can_request_refund & discount rules)', () => {
    const kasir = resolveActionPermissions('kasir', null);
    expect(kasir.can_give_discount).toBe(false);
    expect(kasir.can_edit_price).toBe(false);
    expect(kasir.can_request_refund).toBe(true);
    expect(kasir.can_cancel_order).toBe(false);
    expect(kasir.can_refund_order).toBe(false);
    expect(kasir.can_view_full_phone).toBe(true);
    expect(kasir.can_reprint_receipt).toBe(true);
    expect(kasir.can_manage_service_availability).toBe(false);

    const manager = resolveActionPermissions('manager', null);
    expect(manager.can_give_discount).toBe(true);
    expect(manager.can_edit_price).toBe(false);
    expect(manager.can_cancel_order).toBe(true);
    expect(manager.can_refund_order).toBe(true);

    const owner = resolveActionPermissions('owner', { can_give_discount: false });
    expect(owner.can_give_discount).toBe(true);
    expect(owner.can_edit_price).toBe(true);
  });

  it('validates manual discount against can_give_discount, max_discount_amount & max_discount_percent', () => {
    const noDisc = resolveActionPermissions('kasir', { can_give_discount: false });
    expect(validateDiscountByPermissions(50000, 0, noDisc).allowed).toBe(true);
    expect(validateDiscountByPermissions(50000, 5000, noDisc).allowed).toBe(false);

    const capped = resolveActionPermissions('kasir', {
      can_give_discount: true,
      max_discount_amount: 10000,
      max_discount_percent: 15,
    });
    expect(validateDiscountByPermissions(100000, 10000, capped).allowed).toBe(true);
    expect(validateDiscountByPermissions(100000, 12000, capped).allowed).toBe(false); // > max_discount_amount
    expect(validateDiscountByPermissions(50000, 10000, capped).allowed).toBe(false); // 20% > 15%
  });

  it('enforces cancel_window_hours for non-owners while allowing Owner unlimited access', () => {
    const now = new Date('2026-12-21T15:00:00+07:00');
    const perms1Hr = resolveActionPermissions('manager', {
      can_cancel_order: true,
      cancel_window_hours: 1,
    });
    expect(
      canCancelOrderByWindow('2026-12-21T14:30:00+07:00', perms1Hr, false, now).allowed
    ).toBe(true);
    expect(
      canCancelOrderByWindow('2026-12-21T12:00:00+07:00', perms1Hr, false, now).allowed
    ).toBe(false);
    expect(
      canCancelOrderByWindow('2026-12-01T12:00:00+07:00', perms1Hr, true, now).allowed
    ).toBe(true);

    const permsSameDay = resolveActionPermissions('manager', {
      can_cancel_order: true,
      cancel_window_hours: 0,
    });
    expect(
      canCancelOrderByWindow('2026-12-21T08:00:00+07:00', permsSameDay, false, now).allowed
    ).toBe(true);
    expect(
      canCancelOrderByWindow('2026-12-20T22:00:00+07:00', permsSameDay, false, now).allowed
    ).toBe(false);
  });

  it('masks phone numbers when can_view_full_phone is false while preserving full value when true', () => {
    expect(maskPhoneNumber('085281010388')).toBe('0852-****-0388');
    expect(maskPhoneNumber('+62 852-8101-0388')).toBe('0852-****-0388');
    expect(formatPhoneForUser('0852-8101-0388', false)).toBe('0852-****-0388');
    expect(formatPhoneForUser('0852-8101-0388', true)).toBe('0852-8101-0388');
  });

  it('counts overrides across both home_permissions and action_permissions and sanitizes cleanly', () => {
    const customAction = resolveActionPermissions('kasir', {
      can_give_discount: true,
      max_discount_amount: 15000,
      can_request_refund: false,
    });
    const sanitized = sanitizeActionPermissionsForSave(customAction);
    expect(sanitized?.can_give_discount).toBe(true);
    expect(sanitized?.max_discount_amount).toBe(15000);
    expect(sanitized?.can_request_refund).toBe(false);
    expect('order_history_days' in (sanitized || {})).toBe(false);

    expect(
      countCustomOverrides('kasir', { show_daily_revenue: false }, sanitized)
    ).toBe(4); // 1 home + 3 action overrides
  });
});
