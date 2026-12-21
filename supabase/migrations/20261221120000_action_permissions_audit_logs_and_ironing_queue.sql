-- Additive migration: Granular employee action permissions, receipt reprint tracking,
-- Owner-only immutable audit logs, service availability toggle RPC, and Antrean Setrika home tab.
-- Safe for live production: ZERO DROP, ZERO DELETE, backward-compatible NULL defaults.

-- 1. Columns & audit_logs table
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS action_permissions JSONB NULL;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS reprint_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NULL REFERENCES public.stores(id) ON DELETE SET NULL,
  actor_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL DEFAULT 'System',
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT 'system',
  target_id TEXT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
  ON public.audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_store_created
  ON public.audit_logs (store_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created
  ON public.audit_logs (action, created_at DESC);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- 2. Private permission helper functions (role defaults when action_permissions IS NULL)
CREATE OR REPLACE FUNCTION private.has_action_permission(p_perm_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT COALESCE(
    (
      SELECT CASE
        WHEN u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner' THEN true
        WHEN u.action_permissions IS NOT NULL
          AND u.action_permissions ? p_perm_key
          AND jsonb_typeof(u.action_permissions -> p_perm_key) = 'boolean'
        THEN (u.action_permissions ->> p_perm_key)::boolean
        ELSE CASE p_perm_key
          WHEN 'can_give_discount' THEN COALESCE(u.app_role, 'kasir') IN ('manager', 'kepala_cabang')
          WHEN 'can_edit_price' THEN false
          WHEN 'can_request_refund' THEN COALESCE(u.app_role, 'kasir') IN ('kasir', 'manager', 'kepala_cabang')
          WHEN 'can_cancel_order' THEN COALESCE(u.app_role, 'kasir') IN ('manager', 'kepala_cabang')
          WHEN 'can_refund_order' THEN COALESCE(u.app_role, 'kasir') IN ('manager', 'kepala_cabang')
          WHEN 'can_view_full_phone' THEN COALESCE(u.app_role, 'kasir') NOT IN ('setrika', 'operator')
          WHEN 'can_export_excel' THEN COALESCE(u.app_role, 'kasir') IN ('manager', 'kepala_cabang')
          WHEN 'can_reprint_receipt' THEN COALESCE(u.app_role, 'kasir') IN ('kasir', 'manager', 'kepala_cabang')
          WHEN 'can_change_rack' THEN COALESCE(u.app_role, 'kasir') IN ('kasir', 'manager', 'kepala_cabang')
          WHEN 'can_manage_service_availability' THEN COALESCE(u.app_role, 'kasir') IN ('manager', 'kepala_cabang')
          ELSE false
        END
      END
      FROM public.users u
      WHERE u.id = (SELECT auth.uid())
        AND u.is_active = true
      LIMIT 1
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION private.get_action_limit(p_limit_key TEXT)
RETURNS NUMERIC
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT
    CASE
      WHEN u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner' THEN NULL
      WHEN u.action_permissions IS NOT NULL
        AND u.action_permissions ? p_limit_key
        AND jsonb_typeof(u.action_permissions -> p_limit_key) = 'number'
      THEN (u.action_permissions ->> p_limit_key)::numeric
      ELSE NULL
    END
  FROM public.users u
  WHERE u.id = (SELECT auth.uid())
    AND u.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.is_discount_allowed(p_subtotal NUMERIC, p_discount_amount NUMERIC)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_max_amt NUMERIC;
  v_max_pct NUMERIC;
BEGIN
  IF COALESCE(p_discount_amount, 0) <= 0 THEN
    RETURN true;
  END IF;
  IF (SELECT private.is_laundry_owner()) THEN
    RETURN true;
  END IF;
  IF NOT (SELECT private.has_action_permission('can_give_discount')) THEN
    RETURN false;
  END IF;

  v_max_amt := (SELECT private.get_action_limit('max_discount_amount'));
  IF v_max_amt IS NOT NULL AND p_discount_amount > v_max_amt THEN
    RETURN false;
  END IF;

  v_max_pct := (SELECT private.get_action_limit('max_discount_percent'));
  IF v_max_pct IS NOT NULL AND COALESCE(p_subtotal, 0) > 0 THEN
    IF (p_discount_amount * 100.0 / p_subtotal) > (v_max_pct + 0.01) THEN
      RETURN false;
    END IF;
  END IF;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION private.is_order_within_history_window(p_execution_status TEXT, p_created_at TIMESTAMPTZ)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_days NUMERIC;
BEGIN
  IF (SELECT private.is_laundry_owner()) THEN
    RETURN true;
  END IF;
  -- Active production orders always remain visible so operations are never blocked
  IF COALESCE(p_execution_status, 'in_queue') NOT IN ('completed', 'cancelled') THEN
    RETURN true;
  END IF;

  v_days := (SELECT private.get_action_limit('order_history_days'));
  IF v_days IS NULL OR v_days <= 0 THEN
    RETURN true;
  END IF;

  RETURN COALESCE(p_created_at, now()) >= (now() - make_interval(days => GREATEST(1, floor(v_days)::int)));
END;
$$;

CREATE OR REPLACE FUNCTION private.is_expense_within_limit(p_amount NUMERIC, p_receipt_photo_url TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_max_amt NUMERIC;
BEGIN
  IF (SELECT private.is_laundry_owner()) THEN
    RETURN true;
  END IF;

  v_max_amt := (SELECT private.get_action_limit('max_expense_amount'));
  IF v_max_amt IS NULL THEN
    RETURN true;
  END IF;

  IF COALESCE(p_amount, 0) <= v_max_amt THEN
    RETURN true;
  END IF;

  -- Option 1: Above max_expense_amount requires a non-empty receipt photo attachment
  RETURN NULLIF(trim(COALESCE(p_receipt_photo_url, '')), '') IS NOT NULL;
END;
$$;

-- 3. Trigger enforcing OLD vs NEW order action permissions (anti-bypass server guard)
CREATE OR REPLACE FUNCTION private.enforce_order_action_permissions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_cancel_hrs NUMERIC;
  v_old_req_status TEXT;
  v_new_req_status TEXT;
BEGIN
  -- Bypass for service_role / migrations (no auth.uid()) and active Owners
  IF (SELECT auth.uid()) IS NULL OR (SELECT private.is_laundry_owner()) THEN
    RETURN NEW;
  END IF;

  -- A. Direct cancellation permission + cancel_window_hours check
  IF NEW.execution_status = 'cancelled' AND OLD.execution_status IS DISTINCT FROM 'cancelled' THEN
    IF NOT (SELECT private.has_action_permission('can_cancel_order')) THEN
      RAISE EXCEPTION 'Otoritas ditolak: Anda tidak memiliki izin untuk membatalkan order secara langsung.';
    END IF;

    v_cancel_hrs := (SELECT private.get_action_limit('cancel_window_hours'));
    IF v_cancel_hrs IS NOT NULL THEN
      IF v_cancel_hrs <= 0 THEN
        IF (OLD.created_at AT TIME ZONE 'Asia/Jakarta')::date <> (now() AT TIME ZONE 'Asia/Jakarta')::date THEN
          RAISE EXCEPTION 'Otoritas ditolak: Pembatalan order hanya diizinkan pada shift/hari yang sama.';
        END IF;
      ELSE
        IF now() > OLD.created_at + make_interval(mins => GREATEST(1, round(v_cancel_hrs * 60)::int)) THEN
          RAISE EXCEPTION 'Otoritas ditolak: Batas waktu pembatalan (% jam setelah input) telah terlewati.', v_cancel_hrs;
        END IF;
      END IF;
    END IF;
  END IF;

  -- B. Submitting a new cancel / revision / refund request
  v_old_req_status := COALESCE(OLD.revision_request ->> 'status', '');
  v_new_req_status := COALESCE(NEW.revision_request ->> 'status', '');
  IF NEW.revision_request IS DISTINCT FROM OLD.revision_request
     AND v_new_req_status = 'pending'
     AND v_old_req_status <> 'pending' THEN
    IF NOT (SELECT private.has_action_permission('can_request_refund')) THEN
      RAISE EXCEPTION 'Otoritas ditolak: Anda tidak memiliki izin untuk mengajukan batal / revisi / refund.';
    END IF;
  END IF;

  -- C. Changing rack location after a rack has already been assigned
  IF OLD.rack_location IS NOT NULL
     AND trim(OLD.rack_location) <> ''
     AND NEW.rack_location IS DISTINCT FROM OLD.rack_location THEN
    IF NOT (SELECT private.has_action_permission('can_change_rack')) THEN
      RAISE EXCEPTION 'Otoritas ditolak: Anda tidak memiliki izin untuk memindahkan lokasi rak.';
    END IF;
  END IF;

  -- D. Increasing discount on an existing order
  IF COALESCE(NEW.discount_amount, 0) > COALESCE(OLD.discount_amount, 0) THEN
    IF NOT (SELECT private.is_discount_allowed(COALESCE(NEW.subtotal, 0), COALESCE(NEW.discount_amount, 0))) THEN
      RAISE EXCEPTION 'Otoritas ditolak: Diskon tidak diizinkan atau melebihi batas maksimal akun Anda.';
    END IF;
  END IF;

  -- E. Reprinting receipt beyond initial print (reprint_count > 1)
  IF COALESCE(NEW.reprint_count, 0) > GREATEST(1, COALESCE(OLD.reprint_count, 0)) THEN
    IF NOT (SELECT private.has_action_permission('can_reprint_receipt')) THEN
      RAISE EXCEPTION 'Otoritas ditolak: Anda tidak memiliki izin untuk mencetak ulang struk.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'trg_enforce_order_action_permissions'
      AND tgrelid = 'public.orders'::regclass
  ) THEN
    CREATE TRIGGER trg_enforce_order_action_permissions
      BEFORE UPDATE ON public.orders
      FOR EACH ROW
      EXECUTE FUNCTION private.enforce_order_action_permissions();
  END IF;
END $$;

-- 4. Strengthen existing RLS policies cleanly using ALTER POLICY (zero DROP!)
ALTER POLICY orders_insert_branch_or_owner ON public.orders
  WITH CHECK (
    (store_id IS NOT NULL)
    AND (SELECT private.can_access_store(orders.store_id))
    AND (
      (SELECT private.is_laundry_owner())
      OR (SELECT private.has_home_permission('can_create_order'::text, true))
    )
    AND (SELECT private.is_discount_allowed(orders.subtotal, orders.discount_amount))
  );

ALTER POLICY orders_select_branch_or_owner ON public.orders
  USING (
    (SELECT private.can_access_store(orders.store_id))
    AND (SELECT private.is_order_within_history_window(orders.execution_status, orders.created_at))
  );

ALTER POLICY order_refunds_insert_branch_or_owner ON public.order_refunds
  WITH CHECK (
    (store_id IS NOT NULL)
    AND (SELECT private.can_access_store(order_refunds.store_id))
    AND (
      (SELECT private.is_laundry_owner())
      OR (SELECT private.has_action_permission('can_refund_order'))
    )
  );

ALTER POLICY expenses_insert_branch_or_owner ON public.expenses
  WITH CHECK (
    (store_id IS NOT NULL)
    AND (SELECT private.can_access_store(expenses.store_id))
    AND (
      (SELECT private.is_laundry_owner())
      OR (SELECT private.has_home_permission('can_record_expense'::text, true))
    )
    AND (SELECT private.is_expense_within_limit(expenses.amount, expenses.receipt_photo_url))
  );

-- 5. Audit logs RLS (SELECT Owner-only, INSERT authenticated scoped, NO UPDATE/DELETE)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'audit_logs' AND policyname = 'audit_logs_select_owner_only'
  ) THEN
    CREATE POLICY audit_logs_select_owner_only
      ON public.audit_logs
      FOR SELECT
      TO authenticated
      USING ((SELECT private.is_laundry_owner()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'audit_logs' AND policyname = 'audit_logs_insert_authenticated'
  ) THEN
    CREATE POLICY audit_logs_insert_authenticated
      ON public.audit_logs
      FOR INSERT
      TO authenticated
      WITH CHECK (
        actor_id = (SELECT auth.uid())
        AND (
          (SELECT private.is_laundry_owner())
          OR (store_id IS NOT NULL AND (SELECT private.can_access_store(audit_logs.store_id)))
        )
      );
  END IF;
END $$;

-- 6. Secure RPCs for audit logging, receipt reprint tracking, service availability toggle, and employee permissions
CREATE OR REPLACE FUNCTION public.log_audit_event(
  p_store_id UUID DEFAULT NULL,
  p_action TEXT DEFAULT '',
  p_target_type TEXT DEFAULT 'system',
  p_target_id TEXT DEFAULT NULL,
  p_details JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_actor_name TEXT;
  v_log_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF p_store_id IS NOT NULL AND NOT (SELECT private.can_access_store(p_store_id)) THEN
    RAISE EXCEPTION 'Tidak memiliki akses ke cabang ini.';
  END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), email, 'Staf')
  INTO v_actor_name
  FROM public.users
  WHERE id = v_uid
  LIMIT 1;

  INSERT INTO public.audit_logs (
    store_id, actor_id, actor_name, action, target_type, target_id, details
  ) VALUES (
    p_store_id,
    v_uid,
    COALESCE(v_actor_name, 'Staf'),
    COALESCE(NULLIF(trim(p_action), ''), 'unknown'),
    COALESCE(NULLIF(trim(p_target_type), ''), 'system'),
    p_target_id,
    COALESCE(p_details, '{}'::jsonb)
  )
  RETURNING id INTO v_log_id;

  RETURN v_log_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.log_audit_event(UUID, TEXT, TEXT, TEXT, JSONB) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_receipt_reprint(
  p_order_id UUID,
  p_print_mode TEXT DEFAULT 'receipt'
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_order public.orders%ROWTYPE;
  v_next_count INTEGER;
  v_actor_name TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order tidak ditemukan.';
  END IF;

  IF NOT (SELECT private.can_access_store(v_order.store_id)) THEN
    RAISE EXCEPTION 'Tidak memiliki akses ke cabang order ini.';
  END IF;

  v_next_count := COALESCE(v_order.reprint_count, 0) + 1;

  IF v_next_count > 1 AND NOT (SELECT private.has_action_permission('can_reprint_receipt')) THEN
    RAISE EXCEPTION 'Otoritas ditolak: Anda tidak memiliki izin untuk mencetak ulang struk.';
  END IF;

  UPDATE public.orders
  SET reprint_count = v_next_count,
      updated_at = now()
  WHERE id = p_order_id;

  IF v_next_count > 1 THEN
    SELECT COALESCE(NULLIF(trim(full_name), ''), email, 'Staf')
    INTO v_actor_name
    FROM public.users
    WHERE id = v_uid
    LIMIT 1;

    INSERT INTO public.audit_logs (
      store_id, actor_id, actor_name, action, target_type, target_id, details
    ) VALUES (
      v_order.store_id,
      v_uid,
      COALESCE(v_actor_name, 'Staf'),
      'receipt_reprint',
      'order',
      v_order.id::text,
      jsonb_build_object(
        'order_code', COALESCE(v_order.order_code, v_order.id::text),
        'customer_name', v_order.customer_name,
        'reprint_count', v_next_count,
        'print_mode', COALESCE(p_print_mode, 'receipt')
      )
    );
  END IF;

  RETURN v_next_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_receipt_reprint(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.toggle_service_availability(
  p_service_id UUID,
  p_is_active BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_svc public.services%ROWTYPE;
  v_actor_name TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_svc
  FROM public.services
  WHERE id = p_service_id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Layanan tidak ditemukan.';
  END IF;

  IF NOT (SELECT private.can_access_store(v_svc.store_id)) THEN
    RAISE EXCEPTION 'Tidak memiliki akses ke cabang layanan ini.';
  END IF;

  IF NOT (
    (SELECT private.is_laundry_owner())
    OR (SELECT private.is_kepala_cabang_for_store(v_svc.store_id))
    OR (SELECT private.has_action_permission('can_manage_service_availability'))
  ) THEN
    RAISE EXCEPTION 'Otoritas ditolak: Anda tidak memiliki izin untuk mengaktifkan/menonaktifkan layanan.';
  END IF;

  UPDATE public.services
  SET is_active = p_is_active,
      updated_at = now()
  WHERE id = p_service_id;

  SELECT COALESCE(NULLIF(trim(full_name), ''), email, 'Staf')
  INTO v_actor_name
  FROM public.users
  WHERE id = v_uid
  LIMIT 1;

  INSERT INTO public.audit_logs (
    store_id, actor_id, actor_name, action, target_type, target_id, details
  ) VALUES (
    v_svc.store_id,
    v_uid,
    COALESCE(v_actor_name, 'Staf'),
    'service_availability_changed',
    'service',
    v_svc.id::text,
    jsonb_build_object(
      'service_name', v_svc.name,
      'previous_is_active', v_svc.is_active,
      'new_is_active', p_is_active
    )
  );

  RETURN jsonb_build_object(
    'id', v_svc.id,
    'name', v_svc.name,
    'is_active', p_is_active
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.toggle_service_availability(UUID, BOOLEAN) TO authenticated;

-- 7. Update owner_update_employee_access (same signature) to recognize show_tab_ironing_queue
--    AND add owner_update_employee_access_v2 supporting action_permissions + audit logging.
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
BEGIN
  RETURN public.owner_update_employee_access_v2(
    p_user_id => p_user_id,
    p_app_role => p_app_role,
    p_store_id => p_store_id,
    p_update_store => p_update_store,
    p_can_iron => p_can_iron,
    p_home_permissions => p_home_permissions,
    p_update_permissions => p_update_permissions,
    p_action_permissions => NULL,
    p_update_action_permissions => false
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.owner_update_employee_access_v2(
  p_user_id UUID,
  p_app_role TEXT DEFAULT NULL,
  p_store_id UUID DEFAULT NULL,
  p_update_store BOOLEAN DEFAULT false,
  p_can_iron BOOLEAN DEFAULT NULL,
  p_home_permissions JSONB DEFAULT NULL,
  p_update_permissions BOOLEAN DEFAULT false,
  p_action_permissions JSONB DEFAULT NULL,
  p_update_action_permissions BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_actor_name TEXT;
  v_target public.users%ROWTYPE;
  v_effective_role TEXT;
  v_effective_db_role TEXT;
  v_effective_store_id UUID;
  v_effective_can_iron BOOLEAN;
  v_effective_all_branches BOOLEAN;
  v_cleaned_home JSONB := NULL;
  v_cleaned_action JSONB := NULL;
  v_key TEXT;
  v_allowed_home_keys TEXT[] := ARRAY[
    'show_daily_revenue',
    'can_record_expense',
    'can_close_shift',
    'can_create_order',
    'can_pickup_order',
    'show_tab_washer_dryer',
    'show_tab_ironing_queue',
    'show_tab_ironing_progress',
    'show_tab_ready_rack',
    'show_tab_hold'
  ];
  v_allowed_action_bool_keys TEXT[] := ARRAY[
    'can_give_discount',
    'can_edit_price',
    'can_request_refund',
    'can_cancel_order',
    'can_refund_order',
    'can_view_full_phone',
    'can_export_excel',
    'can_reprint_receipt',
    'can_change_rack',
    'can_manage_service_availability'
  ];
  v_allowed_action_num_keys TEXT[] := ARRAY[
    'max_discount_amount',
    'max_discount_percent',
    'cancel_window_hours',
    'max_expense_amount',
    'order_history_days'
  ];
  v_num_val NUMERIC;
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

  v_effective_role := COALESCE(
    NULLIF(trim(p_app_role), ''),
    v_target.app_role,
    CASE WHEN v_target.role = 'laundry_owner' THEN 'owner' ELSE 'kasir' END
  );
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

  IF v_effective_role IN ('manager', 'kepala_cabang') THEN
    v_effective_all_branches := COALESCE(v_target.all_branches, false);
  ELSE
    v_effective_all_branches := false;
  END IF;

  IF p_update_permissions THEN
    IF p_home_permissions IS NULL OR jsonb_typeof(p_home_permissions) <> 'object' THEN
      v_cleaned_home := NULL;
    ELSE
      v_cleaned_home := '{}'::jsonb;
      FOREACH v_key IN ARRAY v_allowed_home_keys LOOP
        IF p_home_permissions ? v_key AND jsonb_typeof(p_home_permissions -> v_key) = 'boolean' THEN
          v_cleaned_home := v_cleaned_home || jsonb_build_object(v_key, (p_home_permissions -> v_key));
        END IF;
      END LOOP;
      IF v_cleaned_home = '{}'::jsonb THEN
        v_cleaned_home := NULL;
      END IF;
    END IF;
  ELSE
    v_cleaned_home := v_target.home_permissions;
  END IF;

  IF p_update_action_permissions THEN
    IF p_action_permissions IS NULL OR jsonb_typeof(p_action_permissions) <> 'object' THEN
      v_cleaned_action := NULL;
    ELSE
      v_cleaned_action := '{}'::jsonb;
      FOREACH v_key IN ARRAY v_allowed_action_bool_keys LOOP
        IF p_action_permissions ? v_key AND jsonb_typeof(p_action_permissions -> v_key) = 'boolean' THEN
          v_cleaned_action := v_cleaned_action || jsonb_build_object(v_key, (p_action_permissions -> v_key));
        END IF;
      END LOOP;
      FOREACH v_key IN ARRAY v_allowed_action_num_keys LOOP
        IF p_action_permissions ? v_key AND jsonb_typeof(p_action_permissions -> v_key) = 'number' THEN
          v_num_val := (p_action_permissions ->> v_key)::numeric;
          IF v_num_val >= 0 THEN
            v_cleaned_action := v_cleaned_action || jsonb_build_object(v_key, v_num_val);
          END IF;
        END IF;
      END LOOP;
      IF v_cleaned_action = '{}'::jsonb THEN
        v_cleaned_action := NULL;
      END IF;
    END IF;
  ELSE
    v_cleaned_action := v_target.action_permissions;
  END IF;

  UPDATE public.users
  SET role = v_effective_db_role,
      app_role = v_effective_role,
      store_id = v_effective_store_id,
      can_iron = v_effective_can_iron,
      all_branches = v_effective_all_branches,
      home_permissions = v_cleaned_home,
      action_permissions = v_cleaned_action,
      updated_at = now()
  WHERE id = p_user_id;

  SELECT COALESCE(NULLIF(trim(full_name), ''), email, 'Owner')
  INTO v_actor_name
  FROM public.users
  WHERE id = v_uid
  LIMIT 1;

  INSERT INTO public.audit_logs (
    store_id, actor_id, actor_name, action, target_type, target_id, details
  ) VALUES (
    v_effective_store_id,
    v_uid,
    COALESCE(v_actor_name, 'Owner'),
    'employee_permissions_updated',
    'employee',
    p_user_id::text,
    jsonb_build_object(
      'employee_name', COALESCE(v_target.full_name, v_target.email),
      'employee_email', v_target.email,
      'app_role', v_effective_role,
      'can_iron', v_effective_can_iron,
      'home_permissions', v_cleaned_home,
      'action_permissions', v_cleaned_action
    )
  );

  RETURN jsonb_build_object(
    'id', p_user_id,
    'role', v_effective_db_role,
    'app_role', v_effective_role,
    'store_id', v_effective_store_id,
    'can_iron', v_effective_can_iron,
    'all_branches', v_effective_all_branches,
    'home_permissions', v_cleaned_home,
    'action_permissions', v_cleaned_action
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.owner_update_employee_access_v2(UUID, TEXT, UUID, BOOLEAN, BOOLEAN, JSONB, BOOLEAN, JSONB, BOOLEAN) TO authenticated;
