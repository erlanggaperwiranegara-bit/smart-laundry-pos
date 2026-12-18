-- ============================================================================
-- Migration 07: Owner-only RPC for updating employee can_iron & home_permissions
-- ============================================================================

CREATE OR REPLACE FUNCTION public.owner_update_employee_access(
  p_user_id UUID,
  p_app_role TEXT DEFAULT NULL,
  p_store_id UUID DEFAULT NULL,
  p_update_store BOOLEAN DEFAULT false,
  p_can_iron BOOLEAN DEFAULT NULL,
  p_home_permissions JSONB DEFAULT NULL,
  p_update_permissions BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_target public.users%ROWTYPE;
  v_effective_role TEXT;
  v_effective_db_role TEXT;
  v_effective_store_id UUID;
  v_effective_can_iron BOOLEAN;
  v_cleaned_perms JSONB := NULL;
  v_key TEXT;
  v_allowed_keys TEXT[] := ARRAY[
    'show_daily_revenue',
    'can_record_expense',
    'can_close_shift',
    'can_create_order',
    'can_pickup_order',
    'show_tab_washer_dryer',
    'show_tab_ironing_progress',
    'show_tab_ready_rack',
    'show_tab_hold'
  ];
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengatur otoritas dan akses karyawan.';
  END IF;

  SELECT * INTO v_target
  FROM public.users u
  WHERE u.id = p_user_id
    AND (
      u.store_id IS NULL
      OR u.store_id = ANY ((SELECT private.owner_store_ids())::uuid[])
    );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Karyawan tidak ditemukan atau tidak berada di cabang milik Anda.';
  END IF;

  v_effective_role := COALESCE(NULLIF(trim(p_app_role), ''), v_target.app_role, CASE WHEN v_target.role = 'laundry_owner' THEN 'owner' ELSE 'kasir' END);
  v_effective_db_role := CASE WHEN v_effective_role = 'owner' THEN 'laundry_owner' ELSE 'staff' END;

  IF v_effective_role = 'owner' THEN
    v_effective_store_id := NULL;
  ELSIF p_update_store THEN
    IF p_store_id IS NULL OR NOT (p_store_id = ANY ((SELECT private.owner_store_ids())::uuid[])) THEN
      RAISE EXCEPTION 'Cabang penempatan tidak valid.';
    END IF;
    v_effective_store_id := p_store_id;
  ELSE
    v_effective_store_id := v_target.store_id;
  END IF;

  IF v_effective_role IN ('setrika', 'operator') THEN
    v_effective_can_iron := true;
  ELSIF p_can_iron IS NOT NULL THEN
    v_effective_can_iron := p_can_iron;
  ELSE
    v_effective_can_iron := COALESCE(v_target.can_iron, false);
  END IF;

  IF p_update_permissions THEN
    IF p_home_permissions IS NULL OR jsonb_typeof(p_home_permissions) <> 'object' THEN
      v_cleaned_perms := NULL;
    ELSE
      v_cleaned_perms := '{}'::jsonb;
      FOREACH v_key IN ARRAY v_allowed_keys LOOP
        IF p_home_permissions ? v_key AND jsonb_typeof(p_home_permissions -> v_key) = 'boolean' THEN
          v_cleaned_perms := v_cleaned_perms || jsonb_build_object(v_key, (p_home_permissions -> v_key));
        END IF;
      END LOOP;
      IF v_cleaned_perms = '{}'::jsonb THEN
        v_cleaned_perms := NULL;
      END IF;
    END IF;
  ELSE
    v_cleaned_perms := v_target.home_permissions;
  END IF;

  UPDATE public.users
  SET role = v_effective_db_role,
      app_role = v_effective_role,
      store_id = v_effective_store_id,
      can_iron = v_effective_can_iron,
      home_permissions = v_cleaned_perms,
      updated_at = now()
  WHERE id = p_user_id;

  RETURN jsonb_build_object(
    'id', p_user_id,
    'role', v_effective_db_role,
    'app_role', v_effective_role,
    'store_id', v_effective_store_id,
    'can_iron', v_effective_can_iron,
    'home_permissions', v_cleaned_perms
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.owner_update_employee_access(UUID, TEXT, UUID, BOOLEAN, BOOLEAN, JSONB, BOOLEAN) TO authenticated;
