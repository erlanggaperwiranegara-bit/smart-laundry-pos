import { describe, expect, it } from 'vitest';
import {
  canUserIron,
  getAllowedKasirTabs,
  resolveHomePermissions,
  sanitizeHomePermissionsForSave,
} from '@/utils/homePermissions';

describe('homePermissions & canUserIron utilities', () => {
  it('falls back to full kasir defaults when home_permissions is null', () => {
    const perms = resolveHomePermissions('kasir', null);
    expect(perms.show_daily_revenue).toBe(true);
    expect(perms.can_record_expense).toBe(true);
    expect(perms.can_close_shift).toBe(true);
    expect(perms.can_create_order).toBe(true);
    expect(perms.can_pickup_order).toBe(true);
    expect(perms.show_tab_washer_dryer).toBe(true);
    expect(perms.show_tab_ironing_progress).toBe(true);
    expect(perms.show_tab_ready_rack).toBe(true);
    expect(perms.show_tab_hold).toBe(true);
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
});
