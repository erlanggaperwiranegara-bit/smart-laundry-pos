import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Session } from '@supabase/supabase-js';

const { mockAuth, mockFrom, mockRpc } = vi.hoisted(() => ({
  mockAuth: {
    signInWithPassword: vi.fn(),
    signInWithIdToken: vi.fn(),
    signUp: vi.fn(),
    signOut: vi.fn(),
    getSession: vi.fn(),
    onAuthStateChange: vi.fn(),
    updateUser: vi.fn(),
  },
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: mockAuth,
    from: mockFrom,
    rpc: mockRpc,
  },
}));

import { authService } from './authService';

const makeSession = (userId: string, email: string): Session =>
  ({
    access_token: 'jwt-access-token',
    refresh_token: 'jwt-refresh-token',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: {
      id: userId,
      email,
    },
  }) as unknown as Session;

const mockProfileLookup = (profile: Record<string, unknown> | null, error: { message: string } | null = null) => {
  const maybeSingle = vi.fn().mockResolvedValue({ data: profile, error });
  const eq = vi.fn().mockReturnValue({ maybeSingle });
  const select = vi.fn().mockReturnValue({ eq });
  mockFrom.mockReturnValue({ select });
  return { select, eq, maybeSingle };
};

describe('authService (Supabase Auth)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    authService.setSessionState(null, null);
  });

  it('signs in with supabase.auth.signInWithPassword, loads public.users by auth.users.id, and never writes auth_session to localStorage', async () => {
    const authUserId = '11111111-1111-1111-1111-111111111111';
    const session = makeSession(authUserId, 'kasir@example.com');
    localStorage.setItem('auth_session', '{"legacy":true}');

    mockAuth.signInWithPassword.mockResolvedValue({
      data: { user: session.user, session },
      error: null,
    });

    const { eq } = mockProfileLookup({
      id: authUserId,
      email: 'kasir@example.com',
      full_name: 'Kasir Cabang A',
      phone: '08123456789',
      role: 'staff',
      store_id: '22222222-2222-2222-2222-222222222222',
      is_active: true,
    });

    const user = await authService.signIn('  kasir@example.com  ', 'SecretPass123');

    expect(mockAuth.signInWithPassword).toHaveBeenCalledWith({
      email: 'kasir@example.com',
      password: 'SecretPass123',
    });
    expect(mockFrom).toHaveBeenCalledWith('users');
    expect(eq).toHaveBeenCalledWith('id', authUserId);
    expect(user).toEqual({
      id: authUserId,
      email: 'kasir@example.com',
      full_name: 'Kasir Cabang A',
      phone: '08123456789',
      role: 'staff',
      store_id: '22222222-2222-2222-2222-222222222222',
      can_iron: false,
      all_branches: false,
      home_permissions: null,
      action_permissions: null,
      is_active: true,
    });
    expect(authService.isAuthenticated()).toBe(true);
    expect(authService.getCurrentUser()?.id).toBe(authUserId);
    // Legacy auth_session is purged and no custom session/password is stored in localStorage.
    expect(localStorage.getItem('auth_session')).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('signs out immediately and rejects login if public.users.is_active is false', async () => {
    const authUserId = '33333333-3333-3333-3333-333333333333';
    const session = makeSession(authUserId, 'inactive@example.com');

    mockAuth.signInWithPassword.mockResolvedValue({
      data: { user: session.user, session },
      error: null,
    });
    mockAuth.signOut.mockResolvedValue({ error: null });
    mockProfileLookup({
      id: authUserId,
      email: 'inactive@example.com',
      role: 'staff',
      store_id: '22222222-2222-2222-2222-222222222222',
      is_active: false,
    });

    await expect(authService.signIn('inactive@example.com', 'SecretPass123')).rejects.toThrow(
      'Account is inactive'
    );
    expect(mockAuth.signOut).toHaveBeenCalledTimes(1);
    expect(authService.isAuthenticated()).toBe(false);
    expect(authService.getCurrentUser()).toBeNull();
  });

  it('signs out via supabase.auth.signOut, clears memory state, and removes legacy auth_session', async () => {
    const authUserId = '11111111-1111-1111-1111-111111111111';
    const session = makeSession(authUserId, 'owner@example.com');
    authService.setSessionState(session, {
      id: authUserId,
      email: 'owner@example.com',
      role: 'laundry_owner',
      is_active: true,
    });
    localStorage.setItem('auth_session', 'stale-token');
    mockAuth.signOut.mockResolvedValue({ error: null });

    await authService.signOut();

    expect(mockAuth.signOut).toHaveBeenCalledTimes(1);
    expect(authService.isAuthenticated()).toBe(false);
    expect(authService.getCurrentUser()).toBeNull();
    expect(authService.getSession()).toBeNull();
    expect(localStorage.getItem('auth_session')).toBeNull();
  });

  it('still completes signOut cleanly when Supabase returns Auth session missing!', async () => {
    const authUserId = '55555555-5555-5555-5555-555555555555';
    const session = makeSession(authUserId, 'owner@example.com');
    authService.setSessionState(session, {
      id: authUserId,
      email: 'owner@example.com',
      role: 'laundry_owner',
      is_active: true,
    });
    localStorage.setItem('sb-test-auth-token', '{"access_token":"expired"}');
    mockAuth.signOut.mockResolvedValue({ error: { message: 'Auth session missing!' } });

    await expect(authService.signOut()).resolves.toBeUndefined();

    expect(authService.isAuthenticated()).toBe(false);
    expect(authService.getCurrentUser()).toBeNull();
    expect(localStorage.getItem('sb-test-auth-token')).toBeNull();
  });

  it('delegates onAuthStateChange directly to supabase.auth.onAuthStateChange', () => {
    const unsubscribe = vi.fn();
    mockAuth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe } } });
    const handler = vi.fn();

    const result = authService.onAuthStateChange(handler);

    expect(mockAuth.onAuthStateChange).toHaveBeenCalledWith(handler);
    expect(result.data.subscription.unsubscribe).toBe(unsubscribe);
  });

  it('re-authenticates with currentPassword and updates password via supabase.auth.updateUser', async () => {
    const authUserId = '44444444-4444-4444-4444-444444444444';
    const session = makeSession(authUserId, 'owner@example.com');
    mockAuth.getSession.mockResolvedValue({ data: { session }, error: null });
    mockAuth.signInWithPassword.mockResolvedValue({ data: { user: session.user, session }, error: null });
    mockAuth.updateUser.mockResolvedValue({ data: { user: session.user }, error: null });

    await authService.changePassword('OldPass123', 'NewPass456');

    expect(mockAuth.signInWithPassword).toHaveBeenCalledWith({
      email: 'owner@example.com',
      password: 'OldPass123',
    });
    expect(mockAuth.updateUser).toHaveBeenCalledWith({ password: 'NewPass456' });
  });
});
