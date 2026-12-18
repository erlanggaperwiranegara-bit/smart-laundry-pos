-- ============================================================================
-- Migration 08: Multi-Branch Manager Assignments (1, Custom Multi, All Active)
-- Strictly additive & non-destructive (zero DROP / DELETE FROM statements).
-- ============================================================================

-- 1. Add all_branches column on public.users (default false)
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS all_branches BOOLEAN NOT NULL DEFAULT false;

-- 2. Create junction table public.manager_store_assignments
CREATE TABLE IF NOT EXISTS public.manager_store_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_manager_store_assignments_user_store UNIQUE (user_id, store_id)
);

CREATE INDEX IF NOT EXISTS idx_manager_store_assignments_user_id
  ON public.manager_store_assignments (user_id);

CREATE INDEX IF NOT EXISTS idx_manager_store_assignments_store_id
  ON public.manager_store_assignments (store_id);

ALTER TABLE public.manager_store_assignments ENABLE ROW LEVEL SECURITY;

-- 3. Safe initial backfill for existing active Managers (Fitri -> Patriot, Yuni -> Pekayon)
INSERT INTO public.manager_store_assignments (user_id, store_id)
SELECT u.id, u.store_id
FROM public.users u
WHERE u.app_role IN ('manager', 'kepala_cabang')
  AND u.store_id IS NOT NULL
ON CONFLICT (user_id, store_id) DO NOTHING;

-- 4. Centralized RLS store access helper: private.can_access_store(p_store_id UUID)
CREATE OR REPLACE FUNCTION private.can_access_store(p_store_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT CASE
    WHEN p_store_id IS NULL THEN false
    WHEN (SELECT private.is_laundry_owner()) THEN
      p_store_id = ANY ((SELECT private.owner_store_ids())::uuid[])
    ELSE EXISTS (
      SELECT 1
      FROM public.users u
      INNER JOIN public.stores s ON s.id = p_store_id AND s.is_active = true
      WHERE u.id = (SELECT auth.uid())
        AND u.is_active = true
        AND u.role = 'staff'
        AND (
          (
            u.app_role IN ('manager', 'kepala_cabang')
            AND (
              COALESCE(u.all_branches, false) = true
              OR EXISTS (
                SELECT 1
                FROM public.manager_store_assignments msa
                WHERE msa.user_id = u.id
                  AND msa.store_id = p_store_id
              )
              OR (
                NOT EXISTS (
                  SELECT 1 FROM public.manager_store_assignments msa2 WHERE msa2.user_id = u.id
                )
                AND u.store_id = p_store_id
              )
            )
          )
          OR (
            COALESCE(u.app_role, 'kasir') NOT IN ('manager', 'kepala_cabang')
            AND u.store_id = p_store_id
          )
        )
    )
  END;
$$;

CREATE OR REPLACE FUNCTION private.can_view_colleague_user(
  p_target_user_id UUID,
  p_target_store_id UUID,
  p_target_app_role TEXT,
  p_target_all_branches BOOLEAN,
  p_target_is_active BOOLEAN
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT
    p_target_user_id = (SELECT auth.uid())
    OR (
      (SELECT private.is_laundry_owner())
      AND (
        p_target_store_id IS NULL
        OR p_target_store_id = ANY ((SELECT private.owner_store_ids())::uuid[])
      )
    )
    OR (
      p_target_is_active = true
      AND (
        (p_target_store_id IS NOT NULL AND (SELECT private.can_access_store(p_target_store_id)))
        OR (
          p_target_app_role IN ('manager', 'kepala_cabang')
          AND COALESCE(p_target_all_branches, false) = true
        )
        OR EXISTS (
          SELECT 1
          FROM public.manager_store_assignments msa
          WHERE msa.user_id = p_target_user_id
            AND (SELECT private.can_access_store(msa.store_id))
        )
      )
    );
$$;

CREATE OR REPLACE FUNCTION private.is_kepala_cabang_for_store(target_store_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = (SELECT auth.uid())
      AND u.is_active = true
      AND u.app_role IN ('kepala_cabang', 'manager')
  )
  AND (SELECT private.can_access_store(target_store_id));
$$;

CREATE OR REPLACE FUNCTION private.store_can_be_hard_deleted(p_store_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_store_active BOOLEAN;
  v_owner_id UUID;
  v_other_active BIGINT;
BEGIN
  SELECT s.is_active, s.owner_id
  INTO v_store_active, v_owner_id
  FROM public.stores s
  WHERE s.id = p_store_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_store_active THEN
    SELECT count(*) INTO v_other_active
    FROM public.stores s
    WHERE s.owner_id = v_owner_id
      AND s.is_active = true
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
$$;

-- 5. RLS policies on public.manager_store_assignments (writes strictly Owner-only)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'manager_store_assignments'
      AND policyname = 'msa_select_scoped'
  ) THEN
    CREATE POLICY msa_select_scoped ON public.manager_store_assignments
      FOR SELECT TO authenticated
      USING (
        user_id = (SELECT auth.uid())
        OR (SELECT private.is_laundry_owner())
        OR (SELECT private.can_access_store(store_id))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'manager_store_assignments'
      AND policyname = 'msa_insert_owner_only'
  ) THEN
    CREATE POLICY msa_insert_owner_only ON public.manager_store_assignments
      FOR INSERT TO authenticated
      WITH CHECK (
        (SELECT private.is_laundry_owner())
        AND store_id = ANY ((SELECT private.owner_store_ids())::uuid[])
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'manager_store_assignments'
      AND policyname = 'msa_update_owner_only'
  ) THEN
    CREATE POLICY msa_update_owner_only ON public.manager_store_assignments
      FOR UPDATE TO authenticated
      USING (
        (SELECT private.is_laundry_owner())
        AND store_id = ANY ((SELECT private.owner_store_ids())::uuid[])
      )
      WITH CHECK (
        (SELECT private.is_laundry_owner())
        AND store_id = ANY ((SELECT private.owner_store_ids())::uuid[])
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'manager_store_assignments'
      AND policyname = 'msa_delete_owner_only'
  ) THEN
    CREATE POLICY msa_delete_owner_only ON public.manager_store_assignments
      FOR DELETE TO authenticated
      USING (
        (SELECT private.is_laundry_owner())
        AND store_id = ANY ((SELECT private.owner_store_ids())::uuid[])
      );
  END IF;
END $$;

-- 6. Update existing operational RLS policies via non-destructive ALTER POLICY
ALTER POLICY stores_select_branch_or_owner ON public.stores
  USING ((SELECT private.can_access_store(id)));

ALTER POLICY orders_select_branch_or_owner ON public.orders
  USING ((SELECT private.can_access_store(store_id)));

ALTER POLICY orders_insert_branch_or_owner ON public.orders
  WITH CHECK (
    store_id IS NOT NULL
    AND (SELECT private.can_access_store(store_id))
    AND (
      (SELECT private.is_laundry_owner())
      OR (SELECT private.has_home_permission('can_create_order', true))
    )
  );

ALTER POLICY orders_update_branch_or_owner ON public.orders
  USING ((SELECT private.can_access_store(store_id)))
  WITH CHECK (
    store_id IS NOT NULL
    AND (SELECT private.can_access_store(store_id))
  );

ALTER POLICY order_items_select_branch_or_owner ON public.order_items
  USING ((SELECT private.can_access_store(store_id)));

ALTER POLICY order_items_insert_branch_or_owner ON public.order_items
  WITH CHECK (
    store_id IS NOT NULL
    AND (SELECT private.can_access_store(store_id))
  );

ALTER POLICY order_items_update_branch_or_owner ON public.order_items
  USING ((SELECT private.can_access_store(store_id)))
  WITH CHECK (
    store_id IS NOT NULL
    AND (SELECT private.can_access_store(store_id))
  );

ALTER POLICY payment_events_select_branch_or_owner ON public.payment_events
  USING ((SELECT private.can_access_store(store_id)));

ALTER POLICY payment_events_insert_branch_or_owner ON public.payment_events
  WITH CHECK (
    store_id IS NOT NULL
    AND (SELECT private.can_access_store(store_id))
  );

ALTER POLICY order_refunds_select_branch_or_owner ON public.order_refunds
  USING ((SELECT private.can_access_store(store_id)));

ALTER POLICY order_refunds_insert_branch_or_owner ON public.order_refunds
  WITH CHECK (
    store_id IS NOT NULL
    AND (SELECT private.can_access_store(store_id))
  );

ALTER POLICY expenses_select_branch_or_owner ON public.expenses
  USING ((SELECT private.can_access_store(store_id)));

ALTER POLICY expenses_insert_branch_or_owner ON public.expenses
  WITH CHECK (
    store_id IS NOT NULL
    AND (SELECT private.can_access_store(store_id))
    AND (
      (SELECT private.is_laundry_owner())
      OR (SELECT private.has_home_permission('can_record_expense', true))
    )
  );

ALTER POLICY shift_closings_select_branch_or_owner ON public.shift_closings
  USING ((SELECT private.can_access_store(store_id)));

ALTER POLICY shift_closings_insert_branch_or_owner ON public.shift_closings
  WITH CHECK (
    store_id IS NOT NULL
    AND (SELECT private.can_access_store(store_id))
    AND (
      (SELECT private.is_laundry_owner())
      OR (SELECT private.has_home_permission('can_close_shift', true))
    )
  );

ALTER POLICY customers_select_branch_or_owner ON public.customers
  USING ((SELECT private.can_access_store(store_id)));

ALTER POLICY customers_insert_branch_or_owner ON public.customers
  WITH CHECK (
    store_id IS NOT NULL
    AND (SELECT private.can_access_store(store_id))
  );

ALTER POLICY customers_update_branch_or_owner ON public.customers
  USING ((SELECT private.can_access_store(store_id)))
  WITH CHECK (
    store_id IS NOT NULL
    AND (SELECT private.can_access_store(store_id))
  );

ALTER POLICY services_select_branch_or_owner ON public.services
  USING ((SELECT private.can_access_store(store_id)));

ALTER POLICY ironing_logs_select_branch_or_owner ON public.ironing_productivity_logs
  USING ((SELECT private.can_access_store(store_id)));

ALTER POLICY ironing_logs_insert_branch_or_owner ON public.ironing_productivity_logs
  WITH CHECK (
    store_id IS NOT NULL
    AND (SELECT private.can_access_store(store_id))
    AND (
      (SELECT private.is_laundry_owner())
      OR (SELECT private.can_current_user_iron())
    )
  );

ALTER POLICY points_select_branch_or_owner ON public.points
  USING ((SELECT private.can_access_store(store_id)));

ALTER POLICY points_insert_branch_or_owner ON public.points
  WITH CHECK (
    store_id IS NOT NULL
    AND (SELECT private.can_access_store(store_id))
  );

ALTER POLICY points_update_branch_or_owner ON public.points
  USING ((SELECT private.can_access_store(store_id)))
  WITH CHECK (
    store_id IS NOT NULL
    AND (SELECT private.can_access_store(store_id))
  );

ALTER POLICY point_tx_select_branch_or_owner ON public.point_transactions
  USING (
    EXISTS (
      SELECT 1 FROM public.points p
      WHERE p.point_id = point_transactions.point_id
        AND (SELECT private.can_access_store(p.store_id))
    )
  );

ALTER POLICY point_tx_insert_branch_or_owner ON public.point_transactions
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.points p
      WHERE p.point_id = point_transactions.point_id
        AND (SELECT private.can_access_store(p.store_id))
    )
  );

ALTER POLICY users_select_scoped ON public.users
  USING (
    (SELECT private.can_view_colleague_user(id, store_id, app_role, all_branches, is_active))
  );

-- 7. Update RPCs & add owner_set_manager_scope + get_eligible_ironing_staff_for_stores
CREATE OR REPLACE FUNCTION public.get_user_stores_by_userid(user_id UUID)
RETURNS TABLE(
  store_id UUID,
  store_name TEXT,
  store_description TEXT,
  store_address TEXT,
  store_phone TEXT,
  store_email TEXT,
  store_logo_url TEXT,
  store_receipt_terms TEXT,
  store_owner_whatsapp TEXT,
  is_owner BOOLEAN,
  is_active BOOLEAN,
  enable_qr BOOLEAN,
  enable_points BOOLEAN,
  enable_offline_mode BOOLEAN,
  wa_use_store_number BOOLEAN,
  wa_sender_id CHARACTER VARYING,
  wa_sender_last_verified TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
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
    WHERE s.owner_id = user_id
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
$$;

CREATE OR REPLACE FUNCTION public.get_store_archive_stats(p_store_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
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
  WHERE s.id = p_store_id AND s.owner_id = (SELECT auth.uid());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cabang tidak ditemukan atau bukan milik Anda.';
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
  SELECT count(*) INTO v_active_stores FROM public.stores s WHERE s.owner_id = (SELECT auth.uid()) AND s.is_active = true;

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
$$;

CREATE OR REPLACE FUNCTION public.get_my_assigned_store_status()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_store public.stores%ROWTYPE;
  v_active_count BIGINT := 0;
  v_archived_names TEXT;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RETURN jsonb_build_object('has_store', false);
  END IF;

  SELECT * INTO v_user
  FROM public.users u
  WHERE u.id = (SELECT auth.uid()) AND u.is_active = true;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('has_store', false);
  END IF;

  IF v_user.app_role IN ('manager', 'kepala_cabang') THEN
    IF COALESCE(v_user.all_branches, false) = true THEN
      SELECT count(*) INTO v_active_count FROM public.stores s WHERE s.is_active = true;
      IF v_active_count > 0 THEN
        RETURN jsonb_build_object('has_store', true, 'is_active', true);
      END IF;
      RETURN jsonb_build_object('has_store', true, 'store_name', 'Semua Cabang', 'is_active', false);
    END IF;

    SELECT count(*) INTO v_active_count
    FROM public.manager_store_assignments msa
    INNER JOIN public.stores s ON s.id = msa.store_id
    WHERE msa.user_id = v_user.id AND s.is_active = true;

    IF v_active_count > 0 THEN
      RETURN jsonb_build_object('has_store', true, 'is_active', true);
    END IF;

    SELECT string_agg(s.name, ', ') INTO v_archived_names
    FROM public.manager_store_assignments msa
    INNER JOIN public.stores s ON s.id = msa.store_id
    WHERE msa.user_id = v_user.id AND s.is_active = false;

    IF v_archived_names IS NOT NULL THEN
      RETURN jsonb_build_object(
        'has_store', true,
        'store_name', v_archived_names,
        'is_active', false
      );
    END IF;
  END IF;

  IF v_user.store_id IS NULL THEN
    RETURN jsonb_build_object('has_store', false);
  END IF;

  SELECT * INTO v_store
  FROM public.stores s
  WHERE s.id = v_user.store_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('has_store', false);
  END IF;

  RETURN jsonb_build_object(
    'has_store', true,
    'store_id', v_store.id,
    'store_name', v_store.name,
    'is_active', v_store.is_active,
    'archived_at', v_store.archived_at
  );
END;
$$;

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
  v_effective_all_branches BOOLEAN;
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

  IF v_effective_role IN ('manager', 'kepala_cabang') THEN
    v_effective_all_branches := COALESCE(v_target.all_branches, false);
  ELSE
    v_effective_all_branches := false;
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
      all_branches = v_effective_all_branches,
      home_permissions = v_cleaned_perms,
      updated_at = now()
  WHERE id = p_user_id;

  RETURN jsonb_build_object(
    'id', p_user_id,
    'role', v_effective_db_role,
    'app_role', v_effective_role,
    'store_id', v_effective_store_id,
    'can_iron', v_effective_can_iron,
    'all_branches', v_effective_all_branches,
    'home_permissions', v_cleaned_perms
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.owner_set_manager_scope(
  p_user_id UUID,
  p_all_branches BOOLEAN,
  p_primary_store_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_target public.users%ROWTYPE;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengatur penugasan cabang Manager.';
  END IF;

  SELECT * INTO v_target
  FROM public.users u
  WHERE u.id = p_user_id
    AND (
      u.store_id IS NULL
      OR u.store_id = ANY ((SELECT private.owner_store_ids())::uuid[])
    );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Karyawan tidak ditemukan.';
  END IF;

  IF p_primary_store_id IS NULL OR NOT (p_primary_store_id = ANY ((SELECT private.owner_store_ids())::uuid[])) THEN
    RAISE EXCEPTION 'Cabang utama tidak valid.';
  END IF;

  IF v_target.app_role NOT IN ('manager', 'kepala_cabang') THEN
    UPDATE public.users
    SET all_branches = false,
        store_id = p_primary_store_id,
        updated_at = now()
    WHERE id = p_user_id;
    RETURN jsonb_build_object('user_id', p_user_id, 'all_branches', false, 'store_id', p_primary_store_id);
  END IF;

  UPDATE public.users
  SET all_branches = COALESCE(p_all_branches, false),
      store_id = p_primary_store_id,
      updated_at = now()
  WHERE id = p_user_id;

  RETURN jsonb_build_object(
    'user_id', p_user_id,
    'all_branches', COALESCE(p_all_branches, false),
    'store_id', p_primary_store_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_eligible_ironing_staff_for_stores(p_store_ids UUID[])
RETURNS TABLE(
  id UUID,
  full_name TEXT,
  email TEXT,
  app_role TEXT,
  can_iron BOOLEAN,
  store_id UUID,
  is_active BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT DISTINCT
    u.id,
    u.full_name,
    u.email,
    u.app_role,
    COALESCE(u.can_iron, false) AS can_iron,
    s.id AS store_id,
    u.is_active
  FROM public.stores s
  INNER JOIN public.users u
    ON u.is_active = true
   AND (u.app_role IN ('setrika', 'operator') OR COALESCE(u.can_iron, false) = true)
   AND (
     u.store_id = s.id
     OR (
       u.app_role IN ('manager', 'kepala_cabang')
       AND (
         COALESCE(u.all_branches, false) = true
         OR EXISTS (
           SELECT 1
           FROM public.manager_store_assignments msa
           WHERE msa.user_id = u.id
             AND msa.store_id = s.id
         )
       )
     )
   )
  WHERE s.id = ANY(p_store_ids)
    AND (SELECT private.can_access_store(s.id))
  ORDER BY s.id, u.full_name NULLS LAST, u.email;
END;
$$;

GRANT EXECUTE ON FUNCTION public.owner_set_manager_scope(UUID, BOOLEAN, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_eligible_ironing_staff_for_stores(UUID[]) TO authenticated;
