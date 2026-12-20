-- Allow all active Owner accounts (role = 'laundry_owner', app_role = 'owner')
-- to access and manage all stores in Laundry Pro 88 (multi-owner / co-owner support).
-- Zero DROP / DELETE statements; 100% additive & safe.

CREATE OR REPLACE FUNCTION private.owner_store_ids()
RETURNS uuid[]
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN (SELECT private.is_laundry_owner()) THEN
      COALESCE(ARRAY(SELECT s.id FROM public.stores s), ARRAY[]::UUID[])
    ELSE
      ARRAY[]::UUID[]
  END;
$function$;

CREATE OR REPLACE FUNCTION private.store_can_be_hard_deleted(p_store_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_store_active BOOLEAN;
  v_other_active BIGINT;
BEGIN
  SELECT s.is_active
  INTO v_store_active
  FROM public.stores s
  WHERE s.id = p_store_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_store_active THEN
    SELECT count(*) INTO v_other_active
    FROM public.stores s
    WHERE s.is_active = true
      AND s.id <> p_store_id;
    IF v_other_active < 1 THEN
      RETURN false;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.orders o WHERE o.store_id = p_store_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.payment_events pe WHERE pe.store_id = p_store_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.order_refunds r WHERE r.store_id = p_store_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.shift_closings sc WHERE sc.store_id = p_store_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.expenses e WHERE e.store_id = p_store_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.services sv WHERE sv.store_id = p_store_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.customers c WHERE c.store_id = p_store_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.store_id = p_store_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.manager_store_assignments msa WHERE msa.store_id = p_store_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.ironing_productivity_logs il WHERE il.store_id = p_store_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.warehouse_transactions wt WHERE wt.target_store_id = p_store_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.points pt WHERE pt.store_id = p_store_id) THEN RETURN false; END IF;

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_user_stores_by_userid(user_id uuid)
RETURNS TABLE(
  store_id uuid,
  store_name text,
  store_description text,
  store_address text,
  store_phone text,
  store_email text,
  store_logo_url text,
  store_receipt_terms text,
  store_owner_whatsapp text,
  is_owner boolean,
  is_active boolean,
  enable_qr boolean,
  enable_points boolean,
  enable_offline_mode boolean,
  wa_use_store_number boolean,
  wa_sender_id character varying,
  wa_sender_last_verified timestamp with time zone
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_role TEXT;
  v_app_role TEXT;
  v_store_id UUID;
  v_all_branches BOOLEAN;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT u.role, u.app_role, u.store_id, COALESCE(u.all_branches, false)
  INTO v_role, v_app_role, v_store_id, v_all_branches
  FROM public.users u
  WHERE u.id = user_id AND u.is_active = true;

  IF v_role IS NULL THEN
    RETURN;
  END IF;

  IF v_role = 'laundry_owner' AND COALESCE(v_app_role, 'owner') = 'owner' THEN
    RETURN QUERY
    SELECT
      s.id AS store_id,
      s.name,
      s.description,
      s.address,
      s.phone,
      s.email,
      s.logo_url,
      s.receipt_terms,
      s.owner_whatsapp,
      true AS is_owner,
      s.is_active,
      COALESCE(s.enable_qr, false) AS enable_qr,
      COALESCE(s.enable_points, false) AS enable_points,
      COALESCE(s.enable_offline_mode, false) AS enable_offline_mode,
      COALESCE(s.wa_use_store_number, false) AS wa_use_store_number,
      s.wa_sender_id,
      s.wa_sender_last_verified
    FROM public.stores s
    ORDER BY s.created_at ASC;

  ELSIF v_app_role IN ('manager', 'kepala_cabang') THEN
    RETURN QUERY
    SELECT
      s.id AS store_id,
      s.name,
      s.description,
      s.address,
      s.phone,
      s.email,
      s.logo_url,
      s.receipt_terms,
      s.owner_whatsapp,
      false AS is_owner,
      s.is_active,
      COALESCE(s.enable_qr, false) AS enable_qr,
      COALESCE(s.enable_points, false) AS enable_points,
      COALESCE(s.enable_offline_mode, false) AS enable_offline_mode,
      COALESCE(s.wa_use_store_number, false) AS wa_use_store_number,
      s.wa_sender_id,
      s.wa_sender_last_verified
    FROM public.stores s
    WHERE s.is_active = true
      AND (
        v_all_branches = true
        OR EXISTS (
          SELECT 1
          FROM public.manager_store_assignments msa
          WHERE msa.user_id = get_user_stores_by_userid.user_id
            AND msa.store_id = s.id
        )
        OR (
          NOT EXISTS (
            SELECT 1
            FROM public.manager_store_assignments msa2
            WHERE msa2.user_id = get_user_stores_by_userid.user_id
          )
          AND s.id = v_store_id
        )
      )
    ORDER BY (CASE WHEN s.id = v_store_id THEN 0 ELSE 1 END), s.created_at ASC;

  ELSE
    RETURN QUERY
    SELECT
      s.id AS store_id,
      s.name,
      s.description,
      s.address,
      s.phone,
      s.email,
      s.logo_url,
      s.receipt_terms,
      s.owner_whatsapp,
      false AS is_owner,
      s.is_active,
      COALESCE(s.enable_qr, false) AS enable_qr,
      COALESCE(s.enable_points, false) AS enable_points,
      COALESCE(s.enable_offline_mode, false) AS enable_offline_mode,
      COALESCE(s.wa_use_store_number, false) AS wa_use_store_number,
      s.wa_sender_id,
      s.wa_sender_last_verified
    FROM public.stores s
    WHERE s.id = v_store_id
      AND s.is_active = true;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_store(
  user_id uuid,
  target_store_id uuid,
  store_name text,
  store_address text DEFAULT NULL::text,
  store_phone text DEFAULT NULL::text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF NOT (SELECT private.is_laundry_owner()) THEN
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
$function$;

CREATE OR REPLACE FUNCTION public.update_store_settings_full(
  user_id uuid,
  target_store_id uuid,
  store_name text,
  store_address text DEFAULT NULL::text,
  store_phone text DEFAULT NULL::text,
  store_logo_url text DEFAULT NULL::text,
  store_receipt_terms text DEFAULT NULL::text,
  store_owner_whatsapp text DEFAULT NULL::text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Only the store owner can update store settings';
  END IF;
  IF store_name IS NULL OR length(trim(store_name)) = 0 THEN
    RAISE EXCEPTION 'Store name is required';
  END IF;

  UPDATE public.stores
  SET name = trim(store_name),
      address = NULLIF(trim(COALESCE(store_address, '')), ''),
      phone = NULLIF(trim(COALESCE(store_phone, '')), ''),
      logo_url = NULLIF(trim(COALESCE(store_logo_url, '')), ''),
      receipt_terms = NULLIF(trim(COALESCE(store_receipt_terms, '')), ''),
      owner_whatsapp = NULLIF(trim(COALESCE(store_owner_whatsapp, '')), ''),
      updated_at = now()
  WHERE id = target_store_id;

  RETURN TRUE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_store_order_form_config(
  user_id uuid,
  target_store_id uuid,
  p_config jsonb,
  p_apply_all boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Only laundry owners can update order form configuration';
  END IF;

  IF p_apply_all THEN
    UPDATE public.stores SET order_form_config = p_config, updated_at = now();
  ELSE
    UPDATE public.stores SET order_form_config = p_config, updated_at = now() WHERE id = target_store_id;
  END IF;

  RETURN TRUE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_store_feature_flags(
  user_id uuid,
  target_store_id uuid,
  p_enable_qr boolean,
  p_enable_points boolean,
  p_enable_offline_mode boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Only laundry owners can update feature flags';
  END IF;
  UPDATE public.stores
  SET enable_qr = p_enable_qr,
      enable_points = p_enable_points,
      enable_offline_mode = p_enable_offline_mode,
      updated_at = now()
  WHERE id = target_store_id;
  RETURN TRUE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_store_wa_sender(
  user_id uuid,
  target_store_id uuid,
  p_wa_sender_id text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Only laundry owners can update WA sender';
  END IF;
  UPDATE public.stores
  SET wa_sender_id = p_wa_sender_id,
      wa_sender_last_verified = CASE WHEN p_wa_sender_id IS NOT NULL THEN now() ELSE NULL END,
      updated_at = now()
  WHERE id = target_store_id;
  RETURN TRUE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_store_wa_use_store_number(
  user_id uuid,
  target_store_id uuid,
  p_enabled boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Only laundry owners can update WA settings';
  END IF;
  UPDATE public.stores
  SET wa_use_store_number = p_enabled, updated_at = now()
  WHERE id = target_store_id;
  RETURN TRUE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_store_archive_stats(p_store_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_store public.stores%ROWTYPE;
  v_orders BIGINT;
  v_active_orders BIGINT;
  v_payments BIGINT;
  v_refunds BIGINT;
  v_shifts BIGINT;
  v_expenses BIGINT;
  v_services BIGINT;
  v_customers BIGINT;
  v_users BIGINT;
  v_active_users BIGINT;
  v_manager_assignments BIGINT;
  v_ironing_logs BIGINT;
  v_warehouse_tx BIGINT;
  v_points BIGINT;
  v_active_stores BIGINT;
  v_can_hard_delete BOOLEAN;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat memeriksa status arsip/hapus cabang.';
  END IF;

  SELECT * INTO v_store
  FROM public.stores s
  WHERE s.id = p_store_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cabang tidak ditemukan.';
  END IF;

  SELECT count(*) INTO v_orders FROM public.orders o WHERE o.store_id = p_store_id;
  SELECT count(*) INTO v_active_orders FROM public.orders o WHERE o.store_id = p_store_id AND o.execution_status NOT IN ('completed', 'cancelled');
  SELECT count(*) INTO v_payments FROM public.payment_events pe WHERE pe.store_id = p_store_id;
  SELECT count(*) INTO v_refunds FROM public.order_refunds r WHERE r.store_id = p_store_id;
  SELECT count(*) INTO v_shifts FROM public.shift_closings sc WHERE sc.store_id = p_store_id;
  SELECT count(*) INTO v_expenses FROM public.expenses e WHERE e.store_id = p_store_id;
  SELECT count(*) INTO v_services FROM public.services sv WHERE sv.store_id = p_store_id;
  SELECT count(*) INTO v_customers FROM public.customers c WHERE c.store_id = p_store_id;
  SELECT count(*) INTO v_users FROM public.users u WHERE u.store_id = p_store_id;
  SELECT count(*) INTO v_active_users FROM public.users u WHERE u.store_id = p_store_id AND u.is_active = true;
  SELECT count(*) INTO v_manager_assignments FROM public.manager_store_assignments msa WHERE msa.store_id = p_store_id;
  SELECT count(*) INTO v_ironing_logs FROM public.ironing_productivity_logs il WHERE il.store_id = p_store_id;
  SELECT count(*) INTO v_warehouse_tx FROM public.warehouse_transactions wt WHERE wt.target_store_id = p_store_id;
  SELECT count(*) INTO v_points FROM public.points pt WHERE pt.store_id = p_store_id;
  SELECT count(*) INTO v_active_stores FROM public.stores s WHERE s.is_active = true;

  v_can_hard_delete := (SELECT private.store_can_be_hard_deleted(p_store_id));

  RETURN jsonb_build_object(
    'store_id', v_store.id,
    'store_name', v_store.name,
    'is_active', v_store.is_active,
    'archived_at', v_store.archived_at,
    'orders_count', v_orders,
    'active_orders_count', v_active_orders,
    'payment_events_count', v_payments,
    'refunds_count', v_refunds,
    'shifts_count', v_shifts,
    'expenses_count', v_expenses,
    'services_count', v_services,
    'customers_count', v_customers,
    'users_count', v_users,
    'active_users_count', v_active_users,
    'manager_assignments_count', v_manager_assignments,
    'ironing_logs_count', v_ironing_logs,
    'warehouse_tx_count', v_warehouse_tx,
    'points_count', v_points,
    'active_stores_total', v_active_stores,
    'can_archive', (v_store.is_active AND v_active_stores > 1),
    'can_hard_delete', v_can_hard_delete
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.archive_store(p_store_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_store public.stores%ROWTYPE;
  v_other_active BIGINT;
  v_now TIMESTAMPTZ := now();
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat menonaktifkan atau mengarsipkan cabang.';
  END IF;

  SELECT * INTO v_store
  FROM public.stores s
  WHERE s.id = p_store_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cabang tidak ditemukan.';
  END IF;

  IF NOT v_store.is_active THEN
    RETURN jsonb_build_object('success', true, 'store_id', v_store.id, 'is_active', false, 'archived_at', v_store.archived_at);
  END IF;

  SELECT count(*) INTO v_other_active
  FROM public.stores s
  WHERE s.is_active = true
    AND s.id <> p_store_id;

  IF v_other_active < 1 THEN
    RAISE EXCEPTION 'Tidak dapat menonaktifkan cabang terakhir yang masih aktif. Minimal 1 cabang harus tetap aktif.';
  END IF;

  UPDATE public.stores
  SET is_active = false,
      archived_at = v_now,
      updated_at = v_now
  WHERE id = p_store_id;

  RETURN jsonb_build_object('success', true, 'store_id', p_store_id, 'is_active', false, 'archived_at', v_now);
END;
$function$;

CREATE OR REPLACE FUNCTION public.reactivate_store(p_store_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_now TIMESTAMPTZ := now();
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengaktifkan kembali cabang.';
  END IF;

  UPDATE public.stores
  SET is_active = true,
      archived_at = NULL,
      updated_at = v_now
  WHERE id = p_store_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cabang tidak ditemukan.';
  END IF;

  RETURN jsonb_build_object('success', true, 'store_id', p_store_id, 'is_active', true, 'archived_at', NULL);
END;
$function$;

ALTER POLICY stores_update_owner_only ON public.stores
  USING ((SELECT private.is_laundry_owner()))
  WITH CHECK ((SELECT private.is_laundry_owner()));
