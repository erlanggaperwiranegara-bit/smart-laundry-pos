// Supabase Edge Function: manage-employees
// Allows an authenticated Owner to create employee accounts, update role/branch/active status,
// configure can_iron & home_permissions, and reset employee passwords using Supabase Auth Admin API
// WITHOUT logging out the Owner.
//
// Deploy with: supabase functions deploy manage-employees
// Requires standard Supabase Edge Function env vars:
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

type EmployeeAppRole = 'owner' | 'kepala_cabang' | 'manager' | 'kasir' | 'operator' | 'setrika' | 'delivery';

const ALLOWED_HOME_PERMISSION_KEYS = [
  'show_daily_revenue',
  'can_record_expense',
  'can_close_shift',
  'can_create_order',
  'can_pickup_order',
  'show_tab_washer_dryer',
  'show_tab_ironing_progress',
  'show_tab_ready_rack',
  'show_tab_hold',
] as const;

function sanitizeHomePermissions(raw: unknown): Record<string, boolean> | null {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const cleaned: Record<string, boolean> = {};
  for (const key of ALLOWED_HOME_PERMISSION_KEYS) {
    if (typeof input[key] === 'boolean') {
      cleaned[key] = input[key] as boolean;
    }
  }
  return Object.keys(cleaned).length > 0 ? cleaned : null;
}

function mapAppRoleToDbRole(appRole: EmployeeAppRole): 'laundry_owner' | 'staff' {
  return appRole === 'owner' ? 'laundry_owner' : 'staff';
}

function isPureIroningRole(appRole?: string | null): boolean {
  return appRole === 'setrika' || appRole === 'operator';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 1. Verify caller identity via their JWT
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user: caller },
      error: authErr,
    } = await userClient.auth.getUser();

    if (authErr || !caller) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 2. Use service_role client strictly server-side after checking caller is active Owner
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: callerProfile, error: profileErr } = await adminClient
      .from('users')
      .select('id, role, app_role, is_active')
      .eq('id', caller.id)
      .single();

    if (
      profileErr ||
      !callerProfile ||
      !callerProfile.is_active ||
      callerProfile.role !== 'laundry_owner' ||
      (callerProfile.app_role && callerProfile.app_role !== 'owner')
    ) {
      return new Response(JSON.stringify({ error: 'Hanya Owner yang dapat mengelola akun karyawan.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();
    const action = body?.action as string;

    if (action === 'create_employee') {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const fullName = String(body.full_name || '').trim();
      const phone = body.phone ? String(body.phone).trim() : null;
      const appRole = (body.app_role || 'kasir') as EmployeeAppRole;
      const storeId = appRole === 'owner' ? null : (body.store_id || null);
      const canIron = isPureIroningRole(appRole)
        ? true
        : typeof body.can_iron === 'boolean'
          ? body.can_iron
          : false;
      const homePermissions =
        'home_permissions' in body ? sanitizeHomePermissions(body.home_permissions) : null;

      if (!email || !fullName || password.length < 6) {
        return new Response(
          JSON.stringify({ error: 'Nama lengkap, email, dan password minimal 6 karakter wajib diisi.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      if (appRole !== 'owner' && !storeId) {
        return new Response(
          JSON.stringify({ error: 'Penempatan cabang wajib dipilih untuk peran non-Owner.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const dbRole = mapAppRoleToDbRole(appRole);
      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        app_metadata: { role: dbRole, app_role: appRole },
        user_metadata: { full_name: fullName, phone, role: dbRole },
      });

      if (createErr || !created.user) {
        return new Response(JSON.stringify({ error: createErr?.message || 'Gagal membuat akun auth' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const { data: profile, error: upsertErr } = await adminClient
        .from('users')
        .upsert(
          {
            id: created.user.id,
            email,
            full_name: fullName,
            phone,
            role: dbRole,
            app_role: appRole,
            store_id: storeId,
            can_iron: canIron,
            home_permissions: homePermissions,
            is_active: true,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'id' }
        )
        .select('*')
        .single();

      if (upsertErr) {
        return new Response(JSON.stringify({ error: upsertErr.message }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ user: profile }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'reset_password') {
      const targetUserId = String(body.user_id || '');
      const newPassword = String(body.new_password || '');
      if (!targetUserId || newPassword.length < 6) {
        return new Response(
          JSON.stringify({ error: 'ID karyawan dan password baru minimal 6 karakter wajib diisi.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const { error: resetErr } = await adminClient.auth.admin.updateUserById(targetUserId, {
        password: newPassword,
      });

      if (resetErr) {
        return new Response(JSON.stringify({ error: resetErr.message }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'update_employee') {
      const targetUserId = String(body.user_id || '');
      const { data: existingTarget } = await adminClient
        .from('users')
        .select('id, app_role, can_iron')
        .eq('id', targetUserId)
        .maybeSingle();

      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      const effectiveRole =
        typeof body.app_role === 'string'
          ? (body.app_role as EmployeeAppRole)
          : ((existingTarget?.app_role || 'kasir') as EmployeeAppRole);

      if (typeof body.is_active === 'boolean') patch.is_active = body.is_active;
      if (typeof body.full_name === 'string') patch.full_name = body.full_name.trim();
      if (typeof body.phone === 'string') patch.phone = body.phone.trim() || null;
      if (typeof body.app_role === 'string') {
        const appRole = body.app_role as EmployeeAppRole;
        patch.app_role = appRole;
        patch.role = mapAppRoleToDbRole(appRole);
        if (appRole === 'owner') patch.store_id = null;
      }
      if ('store_id' in body && patch.app_role !== 'owner') {
        patch.store_id = body.store_id || null;
      }

      // Single source of truth for can_iron (always locked true for pure setrika/operator role)
      if (isPureIroningRole(effectiveRole)) {
        patch.can_iron = true;
      } else if (typeof body.can_iron === 'boolean') {
        patch.can_iron = body.can_iron;
      }

      // Nullable JSONB home_permissions (null restores role defaults)
      if ('home_permissions' in body) {
        patch.home_permissions = sanitizeHomePermissions(body.home_permissions);
      }

      const { data: updated, error: updateErr } = await adminClient
        .from('users')
        .update(patch)
        .eq('id', targetUserId)
        .select('*')
        .single();

      if (updateErr) {
        return new Response(JSON.stringify({ error: updateErr.message }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ user: updated }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: `Unknown action: ${action}` }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Internal error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
