-- ============================================================================
-- Link Supabase Auth (auth.users.id) directly to public.users.id
-- ============================================================================
-- Migrates user identity & authentication from legacy custom password RPCs to
-- Supabase Auth so auth.uid() matches public.users.id and enforces the
-- multi-branch RLS policies in 20261217000000_enable_multi_branch_rls.sql.
--
-- What this migration does:
--   1. Drops NOT NULL on public.users.password_hash (passwords are now managed
--      exclusively by Supabase Auth in auth.users).
--   2. Links public.users.id -> auth.users.id (ON DELETE CASCADE, NOT VALID so
--      pre-existing legacy rows can be backfilled without blocking deployment,
--      while all new inserts/updates are strictly validated).
--   3. Adds AFTER INSERT / AFTER UPDATE triggers on auth.users in the
--      non-exposed `private` schema to automatically mirror new Supabase Auth
--      users into public.users with identical UUIDs.
--   4. Hardens SECURITY DEFINER store/staff RPCs to verify auth.uid() = user_id
--      and restricts EXECUTE to `authenticated` only.
--   5. Revokes public/anon/authenticated execution of legacy custom-auth RPCs.
-- ============================================================================

-- 1. Passwords belong solely to auth.users, never public.users
ALTER TABLE public.users
  ALTER COLUMN password_hash DROP NOT NULL;

COMMENT ON COLUMN public.users.password_hash IS
  'Deprecated legacy column kept nullable for migration compatibility. Passwords are stored exclusively in auth.users.';

-- 2. Enforce public.users.id -> auth.users.id foreign key for all new/updated rows
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_id_auth_users_fkey'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_id_auth_users_fkey
      FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE
      NOT VALID;
  END IF;
END $$;

-- 3. Trigger functions in non-exposed `private` schema to mirror auth.users -> public.users
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE OR REPLACE FUNCTION private.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_app_role TEXT;
  v_user_role TEXT;
  v_resolved_role TEXT;
  v_full_name TEXT;
  v_phone TEXT;
  v_google_sub TEXT;
BEGIN
  -- Prefer server-controlled raw_app_meta_data->>'role'.
  -- For self-signup (raw_user_meta_data), allow explicit 'staff' (unassigned,
  -- store_id = NULL -> zero branch access until assigned by an owner) or
  -- default to 'laundry_owner' (owns 0 stores initially; RLS restricts owners
  -- strictly to stores where owner_id = auth.uid()).
  v_app_role := NEW.raw_app_meta_data ->> 'role';
  v_user_role := NEW.raw_user_meta_data ->> 'role';

  IF v_app_role IN ('staff', 'laundry_owner') THEN
    v_resolved_role := v_app_role;
  ELSIF v_user_role = 'staff' THEN
    v_resolved_role := 'staff';
  ELSE
    v_resolved_role := 'laundry_owner';
  END IF;

  v_full_name := NULLIF(
    trim(COALESCE(
      NEW.raw_user_meta_data ->> 'full_name',
      NEW.raw_user_meta_data ->> 'name',
      ''
    )),
    ''
  );
  v_phone := NULLIF(trim(COALESCE(NEW.raw_user_meta_data ->> 'phone', NEW.phone, '')), '');
  v_google_sub := NULLIF(trim(COALESCE(NEW.raw_user_meta_data ->> 'sub', '')), '');

  INSERT INTO public.users (
    id,
    email,
    password_hash,
    full_name,
    phone,
    role,
    google_sub,
    is_active
  )
  VALUES (
    NEW.id,
    NEW.email,
    NULL,
    v_full_name,
    v_phone,
    v_resolved_role,
    v_google_sub,
    true
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = COALESCE(public.users.full_name, EXCLUDED.full_name),
    phone = COALESCE(public.users.phone, EXCLUDED.phone),
    google_sub = COALESCE(public.users.google_sub, EXCLUDED.google_sub),
    updated_at = now();

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.handle_auth_user_email_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE public.users
    SET email = NEW.email,
        updated_at = now()
    WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.handle_auth_user_email_sync() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION private.handle_new_auth_user();

DROP TRIGGER IF EXISTS on_auth_user_email_updated ON auth.users;
CREATE TRIGGER on_auth_user_email_updated
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION private.handle_auth_user_email_sync();

-- 4. Harden SECURITY DEFINER store/staff RPCs with auth.uid() verification
CREATE OR REPLACE FUNCTION public.get_user_stores_by_userid(user_id UUID)
RETURNS TABLE(
  store_id UUID,
  store_name TEXT,
  store_description TEXT,
  store_address TEXT,
  store_phone TEXT,
  store_email TEXT,
  is_owner BOOLEAN,
  is_active BOOLEAN,
  enable_qr BOOLEAN,
  enable_points BOOLEAN,
  enable_offline_mode BOOLEAN,
  wa_use_store_number BOOLEAN,
  wa_sender_id VARCHAR(50),
  wa_sender_last_verified TIMESTAMP WITH TIME ZONE
) AS $$
DECLARE
  current_user_role TEXT;
  current_user_store_id UUID;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT u.role, u.store_id INTO current_user_role, current_user_store_id
  FROM public.users u
  WHERE u.id = user_id
    AND u.is_active = true;

  IF current_user_role IS NULL THEN
    RETURN;
  END IF;

  IF current_user_role = 'laundry_owner' THEN
    RETURN QUERY
    SELECT
      s.id AS store_id,
      s.name,
      s.description,
      s.address,
      s.phone,
      s.email,
      true AS is_owner,
      s.is_active,
      COALESCE(s.enable_qr, false) AS enable_qr,
      COALESCE(s.enable_points, false) AS enable_points,
      COALESCE(s.enable_offline_mode, false) AS enable_offline_mode,
      COALESCE(s.wa_use_store_number, false) AS wa_use_store_number,
      s.wa_sender_id,
      s.wa_sender_last_verified
    FROM public.stores s
    WHERE s.owner_id = user_id
    ORDER BY s.created_at DESC;
  ELSE
    RETURN QUERY
    SELECT
      s.id AS store_id,
      s.name,
      s.description,
      s.address,
      s.phone,
      s.email,
      false AS is_owner,
      s.is_active,
      COALESCE(s.enable_qr, false) AS enable_qr,
      COALESCE(s.enable_points, false) AS enable_points,
      COALESCE(s.enable_offline_mode, false) AS enable_offline_mode,
      COALESCE(s.wa_use_store_number, false) AS wa_use_store_number,
      s.wa_sender_id,
      s.wa_sender_last_verified
    FROM public.stores s
    WHERE s.id = current_user_store_id
      AND s.is_active = true;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION public.create_store(
  user_id UUID,
  store_name TEXT,
  store_description TEXT DEFAULT NULL,
  store_address TEXT DEFAULT NULL,
  store_phone TEXT DEFAULT NULL,
  store_email TEXT DEFAULT NULL
)
RETURNS UUID AS $$
DECLARE
  new_store_id UUID;
  current_user_role TEXT;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT role INTO current_user_role
  FROM public.users
  WHERE id = user_id
    AND is_active = true;

  IF current_user_role IS DISTINCT FROM 'laundry_owner' THEN
    RAISE EXCEPTION 'Only laundry owners can create stores';
  END IF;

  INSERT INTO public.stores (name, description, address, phone, email, owner_id)
  VALUES (
    store_name,
    store_description,
    store_address,
    store_phone,
    store_email,
    user_id
  )
  RETURNING id INTO new_store_id;

  INSERT INTO public.services
    (store_id, name, description, category, unit_price, kilo_price, supports_unit, supports_kilo, duration_value, duration_unit, is_active)
  VALUES
    (new_store_id, 'Cuci Setrika Regular', 'Cuci - Pengeringan - Setrika - Packing', 'wash', 18000, 6000, true, true, 2, 'days', true),
    (new_store_id, 'Express Wash', 'Pencucian cepat dalam 24 jam', 'wash', 25000, 8000, true, true, 1, 'days', true),
    (new_store_id, 'Setrika Saja', 'Layanan setrika dan pressing saja', 'ironing', 5000, 3000, true, true, 4, 'hours', true);

  RETURN new_store_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION public.update_store(
  user_id UUID,
  target_store_id UUID,
  store_name TEXT,
  store_address TEXT DEFAULT NULL,
  store_phone TEXT DEFAULT NULL
)
RETURNS BOOLEAN AS $$
DECLARE
  store_owner_id UUID;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF store_name IS NULL OR length(trim(store_name)) = 0 THEN
    RAISE EXCEPTION 'Store name is required';
  END IF;

  SELECT owner_id INTO store_owner_id
  FROM public.stores
  WHERE id = target_store_id;

  IF store_owner_id IS NULL THEN
    RAISE EXCEPTION 'Store not found';
  END IF;

  IF store_owner_id <> user_id THEN
    RAISE EXCEPTION 'Only the store owner can update this store';
  END IF;

  UPDATE public.stores
  SET name = trim(store_name),
      address = NULLIF(trim(COALESCE(store_address, '')), ''),
      phone = NULLIF(trim(COALESCE(store_phone, '')), ''),
      updated_at = now()
  WHERE id = target_store_id;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION public.assign_staff_to_store(
  user_id UUID,
  staff_user_id UUID,
  target_store_id UUID
)
RETURNS BOOLEAN AS $$
DECLARE
  current_user_role TEXT;
  store_owner_id UUID;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT role INTO current_user_role
  FROM public.users
  WHERE id = user_id
    AND is_active = true;

  IF current_user_role IS DISTINCT FROM 'laundry_owner' THEN
    RAISE EXCEPTION 'Only laundry owners can assign staff to stores';
  END IF;

  SELECT owner_id INTO store_owner_id
  FROM public.stores
  WHERE id = target_store_id;

  IF store_owner_id IS DISTINCT FROM user_id THEN
    RAISE EXCEPTION 'You can only assign staff to your own stores';
  END IF;

  UPDATE public.users
  SET store_id = target_store_id, updated_at = now()
  WHERE id = staff_user_id
    AND role = 'staff';

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION public.set_store_wa_sender(
  user_id UUID,
  target_store_id UUID,
  p_wa_sender_id VARCHAR(50)
)
RETURNS BOOLEAN AS $$
DECLARE
  store_owner_id UUID;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT owner_id INTO store_owner_id
  FROM public.stores
  WHERE id = target_store_id;

  IF store_owner_id IS NULL THEN
    RAISE EXCEPTION 'Store not found';
  END IF;

  IF store_owner_id <> user_id THEN
    RAISE EXCEPTION 'Only the store owner can update this store';
  END IF;

  UPDATE public.stores
  SET wa_sender_id = p_wa_sender_id,
      wa_sender_last_verified = now(),
      updated_at = now()
  WHERE id = target_store_id;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION public.set_store_wa_use_store_number(
  user_id UUID,
  target_store_id UUID,
  p_enabled BOOLEAN
)
RETURNS BOOLEAN AS $$
DECLARE
  store_owner_id UUID;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT owner_id INTO store_owner_id
  FROM public.stores
  WHERE id = target_store_id;

  IF store_owner_id IS NULL THEN
    RAISE EXCEPTION 'Store not found';
  END IF;

  IF store_owner_id <> user_id THEN
    RAISE EXCEPTION 'Only the store owner can update this store';
  END IF;

  UPDATE public.stores
  SET wa_use_store_number = p_enabled,
      updated_at = now()
  WHERE id = target_store_id;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION public.set_store_feature_flags(
  user_id UUID,
  target_store_id UUID,
  p_enable_qr BOOLEAN,
  p_enable_points BOOLEAN,
  p_enable_offline_mode BOOLEAN
)
RETURNS BOOLEAN AS $$
DECLARE
  store_owner_id UUID;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT owner_id INTO store_owner_id
  FROM public.stores
  WHERE id = target_store_id;

  IF store_owner_id IS NULL THEN
    RAISE EXCEPTION 'Store not found';
  END IF;

  IF store_owner_id <> user_id THEN
    RAISE EXCEPTION 'Only the store owner can update this store';
  END IF;

  UPDATE public.stores
  SET enable_qr = p_enable_qr,
      enable_points = p_enable_points,
      enable_offline_mode = p_enable_offline_mode,
      updated_at = now()
  WHERE id = target_store_id;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Restrict RPC execution to authenticated Supabase Auth sessions only
REVOKE ALL ON FUNCTION public.get_user_stores_by_userid(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_store(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_store(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.assign_staff_to_store(UUID, UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_store_wa_sender(UUID, UUID, VARCHAR) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_store_wa_use_store_number(UUID, UUID, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_store_feature_flags(UUID, UUID, BOOLEAN, BOOLEAN, BOOLEAN) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_user_stores_by_userid(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_store(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_store(UUID, UUID, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.assign_staff_to_store(UUID, UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_store_wa_sender(UUID, UUID, VARCHAR) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_store_wa_use_store_number(UUID, UUID, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_store_feature_flags(UUID, UUID, BOOLEAN, BOOLEAN, BOOLEAN) TO authenticated;

-- 5. Lock down legacy custom-auth RPCs so they cannot bypass Supabase Auth
DO $$
BEGIN
  IF to_regprocedure('public.verify_user_credentials(text,text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.verify_user_credentials(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
  END IF;
  IF to_regprocedure('public.create_user(text,text,text,text,text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.create_user(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
  END IF;
  IF to_regprocedure('public.signin_with_google(text,text,text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.signin_with_google(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
  END IF;
  IF to_regprocedure('public.change_user_password(uuid,text,text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.change_user_password(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
  END IF;
END $$;
