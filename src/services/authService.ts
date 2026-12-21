import { createClient, type AuthChangeEvent, type Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';
import type { AppRole } from '@/types/laundryPro88';
import type {
  ActionPermissions88,
  HomePermissions88,
  PartialActionPermissions88,
  PartialHomePermissions88,
} from '@/utils/homePermissions';

export interface StoreArchiveStats88 {
  store_id: string;
  store_name: string;
  is_active: boolean;
  archived_at: string | null;
  orders_count: number;
  active_orders_count: number;
  payment_events_count: number;
  refunds_count: number;
  shifts_count: number;
  expenses_count: number;
  services_count: number;
  customers_count: number;
  users_count: number;
  active_users_count: number;
  manager_assignments_count?: number;
  ironing_logs_count: number;
  warehouse_tx_count: number;
  points_count: number;
  active_stores_total: number;
  can_archive: boolean;
  can_hard_delete: boolean;
}

export interface AssignedStoreStatus88 {
  has_store: boolean;
  store_id?: string;
  store_name?: string;
  is_active?: boolean;
  archived_at?: string | null;
}

export interface User {
  id: string;
  email: string;
  full_name?: string;
  phone?: string;
  role: 'staff' | 'laundry_owner';
  app_role?: AppRole;
  store_id?: string;
  can_iron?: boolean;
  all_branches?: boolean;
  home_permissions?: PartialHomePermissions88;
  action_permissions?: PartialActionPermissions88;
  is_active: boolean;
}

const LEGACY_SESSION_STORAGE_KEY = 'auth_session';

type SupabaseClientInternals = {
  supabaseUrl?: string;
  supabaseKey?: string;
};

class AuthService {
  private static instance: AuthService;
  private supabaseSession: Session | null = null;
  private currentUser: User | null = null;

  private constructor() {
    // Purge any leftover custom-auth session from older app versions.
    this.purgeLegacyStorage();
  }

  static getInstance(): AuthService {
    if (!AuthService.instance) {
      AuthService.instance = new AuthService();
    }
    return AuthService.instance;
  }

  purgeLegacyStorage(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(LEGACY_SESSION_STORAGE_KEY);
      }
    } catch {
      // Ignore storage access errors in restricted/private environments.
    }
  }

  /**
   * Synchronizes the in-memory Supabase Auth session and resolved public.users profile.
   * Never persists custom session payloads or credentials to localStorage.
   */
  setSessionState(session: Session | null, user: User | null): void {
    this.supabaseSession = session;
    this.currentUser = user;
  }

  /**
   * Creates a non-persisted Supabase client so an owner can register a staff
   * account without overwriting the owner's active Supabase Auth session.
   */
  private createEphemeralAuthClient() {
    const internals = supabase as unknown as SupabaseClientInternals;
    const url = internals.supabaseUrl || (import.meta.env.VITE_SUPABASE_URL as string | undefined);
    const key =
      internals.supabaseKey ||
      (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ||
      (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined);

    if (!url || !key) {
      throw new Error('Supabase configuration is unavailable');
    }

    return createClient<Database>(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }

  private mapProfileRow(row: {
    id: string;
    email: string;
    full_name?: string | null;
    phone?: string | null;
    role: string;
    app_role?: AppRole | null;
    store_id?: string | null;
    can_iron?: boolean | null;
    all_branches?: boolean | null;
    home_permissions?: PartialHomePermissions88;
    action_permissions?: PartialActionPermissions88;
    is_active: boolean;
  }): User {
    const mapped: User = {
      id: row.id,
      email: row.email,
      full_name: row.full_name ?? undefined,
      phone: row.phone ?? undefined,
      role: row.role as 'staff' | 'laundry_owner',
      store_id: row.store_id ?? undefined,
      can_iron: Boolean(row.can_iron),
      all_branches: Boolean(row.all_branches),
      home_permissions: row.home_permissions ?? null,
      action_permissions: row.action_permissions ?? null,
      is_active: row.is_active,
    };
    if (row.app_role) {
      mapped.app_role = row.app_role;
    }
    return mapped;
  }

  async fetchUserProfile(authUserId: string): Promise<User | null> {
    const { data, error } = await supabase
      .from('users')
      .select('id, email, full_name, phone, role, app_role, store_id, can_iron, all_branches, home_permissions, action_permissions, is_active')
      .eq('id', authUserId)
      .maybeSingle();

    if (error) {
      throw new Error(error.message);
    }

    if (!data) {
      return null;
    }

    const user = this.mapProfileRow(data as Parameters<AuthService['mapProfileRow']>[0]);

    if (!user.is_active) {
      await supabase.auth.signOut();
      this.setSessionState(null, null);
      throw new Error('Account is inactive');
    }

    return user;
  }

  async getSupabaseSession(): Promise<Session | null> {
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      console.error('Error getting Supabase session:', error);
      return null;
    }
    return data.session;
  }

  async hydrateSession(session: Session | null): Promise<User | null> {
    if (!session?.user) {
      this.setSessionState(null, null);
      return null;
    }

    const profile = await this.fetchUserProfile(session.user.id);
    if (!profile) {
      await supabase.auth.signOut();
      this.setSessionState(null, null);
      return null;
    }

    this.setSessionState(session, profile);
    return profile;
  }

  onAuthStateChange(
    callback: (event: AuthChangeEvent, session: Session | null) => void
  ) {
    return supabase.auth.onAuthStateChange(callback);
  }

  private async requireAuthenticatedSession(): Promise<Session> {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session?.user) {
      this.setSessionState(null, null);
      throw new Error('User not authenticated');
    }
    this.supabaseSession = data.session;
    return data.session;
  }

  private async requireAuthenticatedUserId(): Promise<string> {
    const session = await this.requireAuthenticatedSession();
    return session.user.id;
  }

  async signUp(
    email: string,
    password: string,
    fullName?: string,
    phone?: string,
    role: 'staff' | 'laundry_owner' = 'staff',
    storeData?: { name: string; address?: string; phone?: string },
    setSession: boolean = true
  ): Promise<User> {
    try {
      const normalizedEmail = email.trim();
      const metadata = {
        full_name: fullName || null,
        phone: phone || null,
        role,
      };

      // Owner creating a staff account: use a non-persisted client so the
      // owner's active Supabase Auth session is not replaced.
      if (!setSession) {
        const demoRegisterStaff = (
          supabase as unknown as {
            _demoRegisterStaff?: (args: {
              email: string;
              password: string;
              options?: { data?: Record<string, unknown> };
            }) => Promise<{ data: { user: { id: string; email?: string } | null }; error: { message: string } | null }>;
          }
        )._demoRegisterStaff;

        const { data, error } = demoRegisterStaff
          ? await demoRegisterStaff({
              email: normalizedEmail,
              password,
              options: { data: metadata },
            })
          : await this.createEphemeralAuthClient().auth.signUp({
              email: normalizedEmail,
              password,
              options: { data: metadata },
            });

        if (error) {
          throw new Error(error.message);
        }

        const createdAuthUser = data.user;
        if (!createdAuthUser) {
          throw new Error('Failed to create user account');
        }

        // The on_auth_user_created trigger creates public.users with id = auth.users.id.
        const { data: profileData } = await supabase
          .from('users')
          .select('id, email, full_name, phone, role, store_id, is_active')
          .eq('id', createdAuthUser.id)
          .maybeSingle();

        if (profileData) {
          return this.mapProfileRow(profileData);
        }

        return {
          id: createdAuthUser.id,
          email: createdAuthUser.email || normalizedEmail,
          full_name: fullName,
          phone,
          role,
          store_id: undefined,
          is_active: true,
        };
      }

      // Self-signup flow (owner registration)
      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: { data: metadata },
      });

      if (error) {
        throw new Error(error.message);
      }

      if (!data.user) {
        throw new Error('Failed to create user account');
      }

      if (!data.session) {
        throw new Error(
          'Pendaftaran berhasil. Silakan verifikasi email Anda sebelum masuk.'
        );
      }

      const user = await this.fetchUserProfile(data.user.id);
      if (!user) {
        await supabase.auth.signOut();
        this.setSessionState(null, null);
        throw new Error('User profile was not initialized');
      }

      this.setSessionState(data.session, user);

      // If owner signup and store data provided, create store (owner_id = auth.uid())
      if (role === 'laundry_owner' && storeData && storeData.name) {
        await this.createStoreForUser(user.id, storeData);
      }

      return user;
    } catch (error) {
      console.error('Sign up error:', error);
      throw error;
    }
  }

  async signIn(email: string, password: string): Promise<User> {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        throw new Error(error.message);
      }

      if (!data.session || !data.user) {
        throw new Error('Invalid email or password');
      }

      const user = await this.fetchUserProfile(data.user.id);
      if (!user) {
        await supabase.auth.signOut();
        this.setSessionState(null, null);
        throw new Error('User profile not found');
      }

      this.purgeLegacyStorage();
      this.setSessionState(data.session, user);
      return user;
    } catch (error) {
      console.error('Sign in error:', error);
      throw error;
    }
  }

  async signInWithGoogle(credential: string): Promise<User> {
    try {
      const { data, error } = await supabase.auth.signInWithIdToken({
        provider: 'google',
        token: credential,
      });

      if (error) {
        throw new Error(error.message);
      }

      if (!data.session || !data.user) {
        throw new Error('Google sign-in failed');
      }

      const user = await this.fetchUserProfile(data.user.id);
      if (!user) {
        await supabase.auth.signOut();
        this.setSessionState(null, null);
        throw new Error('User profile not found');
      }

      this.purgeLegacyStorage();
      this.setSessionState(data.session, user);

      // Preserve starter-store onboarding for brand-new Google owners
      if (user.role === 'laundry_owner') {
        const existingStores = await this.getUserStores();
        if (!existingStores || existingStores.length === 0) {
          const fallbackName =
            user.full_name?.trim() || user.email.split('@')[0] || 'Laundry';
          await this.createStoreForUser(user.id, {
            name: `Toko ${fallbackName}`,
          });
        }
      }

      return user;
    } catch (error) {
      console.error('Google sign in error:', error);
      throw error;
    }
  }

  private purgeSupabaseAuthStorage(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('sb-') && key.endsWith('-auth-token')) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    } catch {
      // Ignore storage access errors
    }
  }

  async signOut(): Promise<void> {
    let signOutError: { message?: string } | null = null;
    try {
      // Use local scope so signing out on one device never revokes sessions on other branch devices,
      // and never fails with "Auth session missing!" if the server session was already expired/revoked.
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      signOutError = error;
    } catch (err) {
      signOutError = { message: err instanceof Error ? err.message : String(err) };
    } finally {
      this.setSessionState(null, null);
      this.purgeLegacyStorage();
      this.purgeSupabaseAuthStorage();
    }

    if (signOutError) {
      const msg = String(signOutError.message || '').toLowerCase();
      // Treat already-expired/missing session as a successful local sign-out
      if (
        msg.includes('auth session missing') ||
        msg.includes('session_not_found') ||
        msg.includes('session from session_id claim')
      ) {
        return;
      }
      console.warn('Supabase signOut returned non-fatal warning:', signOutError.message);
    }
  }

  async switchDemoRole(
    appRole: AppRole,
    storeId?: string,
    staffName?: string
  ): Promise<User> {
    const demoSwitch = (
      supabase as unknown as {
        _demoSwitchRole?: (
          role: AppRole,
          storeId?: string,
          staffName?: string
        ) => Promise<{ user: any; session: Session }>;
      }
    )._demoSwitchRole;

    if (!demoSwitch) {
      throw new Error('Mode demo tidak aktif');
    }

    const { user: rawUser, session } = await demoSwitch(appRole, storeId, staffName);
    const mapped = this.mapProfileRow(rawUser);
    this.setSessionState(session, mapped);
    return mapped;
  }

  resetDemoData(): void {
    const fn = (supabase as unknown as { _demoResetData?: () => void })._demoResetData;
    fn?.();
  }

  getCurrentUser(): User | null {
    return this.currentUser;
  }

  getSession(): Session | null {
    return this.supabaseSession;
  }

  isAuthenticated(): boolean {
    if (!this.supabaseSession || !this.currentUser) {
      return false;
    }
    if (
      typeof this.supabaseSession.expires_at === 'number' &&
      this.supabaseSession.expires_at * 1000 <= Date.now()
    ) {
      return false;
    }
    return true;
  }

  // Store management methods
  private async createStoreForUser(
    userId: string,
    storeData: { name: string; address?: string; phone?: string }
  ): Promise<string> {
    const { data, error } = await supabase.rpc('create_store', {
      user_id: userId,
      store_name: storeData.name,
      store_description: 'Store owned by user',
      store_address: storeData.address ?? null,
      store_phone: storeData.phone ?? null,
      store_email: null,
    });

    if (error) {
      console.error('createStoreForUser: RPC error:', error);
      throw new Error(error.message);
    }

    return data as string;
  }

  async createStore(storeData: {
    name: string;
    description?: string;
    address?: string;
    phone?: string;
    email?: string;
  }): Promise<string> {
    const userId = await this.requireAuthenticatedUserId();

    const { data, error } = await supabase.rpc('create_store', {
      user_id: userId,
      store_name: storeData.name,
      store_description: storeData.description,
      store_address: storeData.address,
      store_phone: storeData.phone,
      store_email: storeData.email,
    });

    if (error) {
      throw new Error(error.message);
    }

    return data;
  }

  async updateStore(
    storeId: string,
    storeData: { name: string; address?: string | null; phone?: string | null }
  ): Promise<void> {
    const userId = await this.requireAuthenticatedUserId();

    const { error } = await supabase.rpc('update_store', {
      user_id: userId,
      target_store_id: storeId,
      store_name: storeData.name,
      store_address: storeData.address ?? null,
      store_phone: storeData.phone ?? null,
    });

    if (error) {
      throw new Error(error.message);
    }
  }

  async updateStoreSettingsFull(
    storeId: string,
    storeData: {
      name: string;
      address?: string | null;
      phone?: string | null;
      logo_url?: string | null;
      receipt_terms?: string | null;
      owner_whatsapp?: string | null;
      open_hour?: string | null;
      close_hour?: string | null;
      instagram_handle?: string | null;
      google_review_url?: string | null;
    }
  ): Promise<void> {
    const userId = await this.requireAuthenticatedUserId();

    const { error } = await (supabase as any).rpc('update_store_settings_v2', {
      user_id: userId,
      target_store_id: storeId,
      store_name: storeData.name,
      store_address: storeData.address ?? null,
      store_phone: storeData.phone ?? null,
      store_logo_url: storeData.logo_url ?? null,
      store_receipt_terms: storeData.receipt_terms ?? null,
      store_owner_whatsapp: storeData.owner_whatsapp ?? null,
      store_open_hour: storeData.open_hour ?? '07:00',
      store_close_hour: storeData.close_hour ?? '21:00',
      store_instagram_handle: storeData.instagram_handle ?? '@laundrypro88',
      store_google_review_url: storeData.google_review_url ?? null,
    });

    if (error) {
      throw new Error(error.message);
    }
  }

  async setStoreOrderFormConfig(
    storeId: string,
    config: unknown,
    applyAll = false
  ): Promise<void> {
    const userId = await this.requireAuthenticatedUserId();

    const { error } = await (supabase as any).rpc('set_store_order_form_config', {
      user_id: userId,
      target_store_id: storeId,
      p_config: config,
      p_apply_all: applyAll,
    });

    if (error) {
      throw new Error(error.message);
    }
  }

  async manageEmployees<T = any>(payload: Record<string, unknown>): Promise<T> {
    const { data, error } = await (supabase as any).functions.invoke('manage-employees', {
      body: payload,
    });

    if (error) {
      throw new Error(error.message || 'Gagal memproses data karyawan');
    }
    if (data?.error) {
      throw new Error(data.error);
    }
    return data as T;
  }

  async ownerUpdateEmployeeAccess(params: {
    userId: string;
    appRole?: AppRole;
    storeId?: string | null;
    updateStore?: boolean;
    canIron?: boolean;
    homePermissions?: HomePermissions88 | null;
    updatePermissions?: boolean;
    actionPermissions?: Record<string, boolean | number> | ActionPermissions88 | null;
    updateActionPermissions?: boolean;
  }): Promise<void> {
    await this.requireAuthenticatedUserId();
    const { error } = await (supabase as any).rpc('owner_update_employee_access_v2', {
      p_user_id: params.userId,
      p_app_role: params.appRole ?? null,
      p_store_id: params.storeId ?? null,
      p_update_store: Boolean(params.updateStore),
      p_can_iron: typeof params.canIron === 'boolean' ? params.canIron : null,
      p_home_permissions: params.homePermissions ?? null,
      p_update_permissions: Boolean(params.updatePermissions),
      p_action_permissions: params.actionPermissions ?? null,
      p_update_action_permissions: Boolean(params.updateActionPermissions),
    });
    if (error) {
      throw new Error(error.message || 'Gagal memperbarui otoritas karyawan');
    }
  }

  async ownerSyncManagerBranches(params: {
    userId: string;
    isManager: boolean;
    allBranches: boolean;
    assignedStoreIds: string[];
    primaryStoreId: string | null;
  }): Promise<void> {
    await this.requireAuthenticatedUserId();

    if (!params.isManager) {
      // Non-manager: clear all manager_store_assignments rows (owner_update_employee_access already forces all_branches = false)
      const { error: clearErr } = await (supabase as any)
        .from('manager_store_assignments')
        .delete()
        .eq('user_id', params.userId);
      if (clearErr) {
        throw new Error(clearErr.message || 'Gagal membersihkan penugasan multi-cabang lama');
      }
      return;
    }

    if (!params.primaryStoreId) {
      throw new Error('Cabang utama Manager wajib dipilih.');
    }

    const { error: scopeErr } = await (supabase as any).rpc('owner_set_manager_scope', {
      p_user_id: params.userId,
      p_all_branches: params.allBranches,
      p_primary_store_id: params.primaryStoreId,
    });
    if (scopeErr) {
      throw new Error(scopeErr.message || 'Gagal menyimpan cakupan cabang Manager');
    }

    if (params.allBranches) {
      // Clear custom rows so empty test stores are not blocked by stale explicit assignments
      const { error: clearErr } = await (supabase as any)
        .from('manager_store_assignments')
        .delete()
        .eq('user_id', params.userId);
      if (clearErr) {
        throw new Error(clearErr.message || 'Gagal menyelaraskan penugasan semua cabang');
      }
      return;
    }

    const uniqueIds = Array.from(new Set(params.assignedStoreIds.filter(Boolean)));
    if (uniqueIds.length === 0) {
      throw new Error('Pilih minimal 1 cabang penempatan untuk Manager.');
    }

    // Fetch existing assignments so we only delete removed ones and upsert added ones
    const { data: existingRows, error: fetchErr } = await (supabase as any)
      .from('manager_store_assignments')
      .select('store_id')
      .eq('user_id', params.userId);
    if (fetchErr) {
      throw new Error(fetchErr.message || 'Gagal membaca penugasan cabang Manager');
    }

    const existingIds = new Set<string>(
      ((existingRows || []) as Array<{ store_id: string }>).map((r) => r.store_id)
    );
    const toRemove = Array.from(existingIds).filter((id) => !uniqueIds.includes(id));
    const toInsert = uniqueIds
      .filter((id) => !existingIds.has(id))
      .map((store_id) => ({ user_id: params.userId, store_id }));

    if (toRemove.length > 0) {
      const { error: delErr } = await (supabase as any)
        .from('manager_store_assignments')
        .delete()
        .eq('user_id', params.userId)
        .in('store_id', toRemove);
      if (delErr) {
        throw new Error(delErr.message || 'Gagal menghapus cabang lama Manager');
      }
    }

    if (toInsert.length > 0) {
      const { error: insErr } = await (supabase as any)
        .from('manager_store_assignments')
        .upsert(toInsert, { onConflict: 'user_id,store_id' });
      if (insErr) {
        throw new Error(insErr.message || 'Gagal menyimpan penugasan cabang Manager');
      }
    }
  }

  async getStoreArchiveStats(storeId: string): Promise<StoreArchiveStats88> {
    await this.requireAuthenticatedUserId();
    const { data, error } = await (supabase as any).rpc('get_store_archive_stats', {
      p_store_id: storeId,
    });
    if (error) {
      throw new Error(error.message || 'Gagal memeriksa status arsip cabang');
    }
    return data as StoreArchiveStats88;
  }

  async archiveStore(storeId: string): Promise<void> {
    await this.requireAuthenticatedUserId();
    const { error } = await (supabase as any).rpc('archive_store', {
      p_store_id: storeId,
    });
    if (error) {
      throw new Error(error.message || 'Gagal menonaktifkan cabang');
    }
  }

  async reactivateStore(storeId: string): Promise<void> {
    await this.requireAuthenticatedUserId();
    const { error } = await (supabase as any).rpc('reactivate_store', {
      p_store_id: storeId,
    });
    if (error) {
      throw new Error(error.message || 'Gagal mengaktifkan kembali cabang');
    }
  }

  async hardDeleteStoreSafe(storeId: string, confirmStoreName: string): Promise<void> {
    await this.requireAuthenticatedUserId();
    const stats = await this.getStoreArchiveStats(storeId);
    if (confirmStoreName.trim() !== (stats.store_name || '').trim()) {
      throw new Error('Nama konfirmasi cabang tidak persis sama.');
    }
    if (!stats.can_hard_delete) {
      throw new Error('Gunakan Nonaktifkan Cabang karena cabang memiliki data riwayat.');
    }
    const { error } = await supabase.from('stores').delete().eq('id', storeId);
    if (error) {
      throw new Error(error.message || 'Gagal menghapus cabang secara permanen');
    }
  }

  async getMyAssignedStoreStatus(): Promise<AssignedStoreStatus88 | null> {
    try {
      const { data, error } = await (supabase as any).rpc('get_my_assigned_store_status');
      if (error || !data) return null;
      return data as AssignedStoreStatus88;
    } catch {
      return null;
    }
  }

  async setStoreWaSender(
    storeId: string,
    senderId: string | null
  ): Promise<void> {
    const userId = await this.requireAuthenticatedUserId();

    const { error } = await supabase.rpc('set_store_wa_sender', {
      user_id: userId,
      target_store_id: storeId,
      p_wa_sender_id: senderId,
    });

    if (error) {
      throw new Error(error.message);
    }
  }

  async setStoreWaUseStoreNumber(
    storeId: string,
    enabled: boolean
  ): Promise<void> {
    const userId = await this.requireAuthenticatedUserId();

    const { error } = await supabase.rpc('set_store_wa_use_store_number', {
      user_id: userId,
      target_store_id: storeId,
      p_enabled: enabled,
    });

    if (error) {
      throw new Error(error.message);
    }
  }

  async setStoreFeatureFlags(
    storeId: string,
    flags: { enableQr: boolean; enablePoints: boolean; enableOfflineMode: boolean }
  ): Promise<void> {
    const userId = await this.requireAuthenticatedUserId();

    const { error } = await supabase.rpc('set_store_feature_flags', {
      user_id: userId,
      target_store_id: storeId,
      p_enable_qr: flags.enableQr,
      p_enable_points: flags.enablePoints,
      p_enable_offline_mode: flags.enableOfflineMode,
    });

    if (error) {
      throw new Error(error.message);
    }
  }

  async assignStaffToStore(
    staffUserId: string,
    storeId: string
  ): Promise<boolean> {
    const ownerUserId = await this.requireAuthenticatedUserId();

    const { data: ownerData, error: ownerError } = await supabase
      .from('users')
      .select('id, role')
      .eq('id', ownerUserId)
      .single();

    if (ownerError) {
      console.error(
        'assignStaffToStore: error fetching owner from users table',
        ownerError
      );
      throw new Error(ownerError.message);
    }

    if (!ownerData || ownerData.role !== 'laundry_owner') {
      throw new Error('Current user is not a laundry owner');
    }

    const { data, error } = await supabase.rpc('assign_staff_to_store', {
      user_id: ownerUserId,
      staff_user_id: staffUserId,
      target_store_id: storeId,
    });

    if (error) {
      throw new Error(error.message);
    }

    return data;
  }

  async getUserStores() {
    const userId = await this.requireAuthenticatedUserId();

    const { data, error } = await (supabase as any).rpc('get_user_stores_v2', {
      user_id: userId,
    });

    if (!error && Array.isArray(data)) {
      return data;
    }

    // Fallback to legacy RPC if needed
    const { data: legacyData, error: legacyError } = await supabase.rpc('get_user_stores_by_userid', {
      user_id: userId,
    });

    if (legacyError) {
      console.error('getUserStores: RPC error:', legacyError);
      throw new Error(legacyError.message);
    }

    return legacyData;
  }

  isOwner(): boolean {
    return this.currentUser?.role === 'laundry_owner';
  }

  isStaff(): boolean {
    return this.currentUser?.role === 'staff';
  }

  hasStoreAccess(storeId: string): boolean {
    if (!this.isAuthenticated() || !this.currentUser) return false;

    if (this.currentUser.role === 'laundry_owner') return true;

    return this.currentUser.store_id === storeId;
  }

  async changePassword(
    currentPassword: string,
    newPassword: string
  ): Promise<void> {
    const session = await this.requireAuthenticatedSession();
    const email = session.user.email || this.currentUser?.email;

    if (!email) {
      throw new Error('Pengguna tidak terautentikasi');
    }

    // Re-authenticate with current password before updating credentials.
    const { error: verifyError } = await supabase.auth.signInWithPassword({
      email,
      password: currentPassword,
    });

    if (verifyError) {
      throw new Error('Password saat ini tidak sesuai');
    }

    const { error: updateError } = await supabase.auth.updateUser({
      password: newPassword,
    });

    if (updateError) {
      throw new Error(updateError.message);
    }
  }
}

export const authService = AuthService.getInstance();
