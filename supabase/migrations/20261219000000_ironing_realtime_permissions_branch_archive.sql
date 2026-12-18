-- ============================================================================
-- Migration 06: Realtime Sedang Disetrika, Rangkap Setrika (can_iron),
-- Otoritas Beranda (home_permissions), & Arsip/Hapus Cabang Aman (Owner-only)
-- Strictly additive & non-destructive (zero DROP/DELETE statements).
-- ============================================================================

-- 1. Additive columns
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS ironing_wa_sent_at TIMESTAMPTZ;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS can_iron BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS home_permissions JSONB;

ALTER TABLE public.stores
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_orders_store_ironing_active
  ON public.orders (store_id, ironing_started_at DESC)
  WHERE execution_status = 'ironing';

-- 2. Activate can_iron = true ONLY for:
--    a) All setrika/operator accounts (Riska, Yuli, Dede, Hotmah, Marwiyah, Indah)
--    b) All manager/kepala_cabang accounts (Fitri, Yuni)
--    c) All kasir accounts in Patriot branch (Dean, Via)
--    Pekayon & Caman kasir (Sumi, Fenti, Nisa, Nike) & Owner remain can_iron = false.
UPDATE public.users
SET can_iron = true, updated_at = now()
WHERE app_role IN ('setrika', 'operator', 'manager', 'kepala_cabang')
   OR (app_role = 'kasir' AND store_id = '20000000-0000-4000-8000-000000000003'::uuid);

-- 3. Enable Supabase Realtime on public.orders for live Kasir "Sedang Disetrika"
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'orders'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
  END IF;
END $$;

-- 4. Private RLS security helper functions
CREATE OR REPLACE FUNCTION private.current_staff_store_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT u.store_id
  FROM public.users u
  INNER JOIN public.stores s ON s.id = u.store_id
  WHERE u.id = (SELECT auth.uid())
    AND u.is_active = true
    AND u.role = 'staff'
    AND s.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.can_current_user_iron()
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
      AND (
        (u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner')
        OR u.app_role IN ('setrika', 'operator')
        OR COALESCE(u.can_iron, false) = true
      )
  );
$$;

CREATE OR REPLACE FUNCTION private.has_home_permission(
  p_perm_key TEXT,
  p_default_val BOOLEAN DEFAULT true
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT COALESCE(
    (
      SELECT CASE
        WHEN u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner' THEN true
        WHEN u.home_permissions IS NULL THEN p_default_val
        WHEN u.home_permissions ? p_perm_key THEN COALESCE((u.home_permissions ->> p_perm_key)::boolean, p_default_val)
        ELSE p_default_val
      END
      FROM public.users u
      WHERE u.id = (SELECT auth.uid())
        AND u.is_active = true
      LIMIT 1
    ),
    false
  );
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
  IF EXISTS (SELECT 1 FROM public.ironing_productivity_logs il WHERE il.store_id = p_store_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.warehouse_transactions wt WHERE wt.target_store_id = p_store_id) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.points pt WHERE pt.store_id = p_store_id) THEN RETURN false; END IF;

  RETURN true;
END;
$$;

-- 5. Tighten RLS policies cleanly via non-destructive ALTER POLICY
ALTER POLICY ironing_logs_insert_branch_or_owner
  ON public.ironing_productivity_logs
  WITH CHECK (
    (store_id IS NOT NULL)
    AND (
      (
        store_id = (SELECT private.current_staff_store_id())
        AND (SELECT private.can_current_user_iron())
      )
      OR (store_id = ANY ((SELECT private.owner_store_ids())::uuid[]))
    )
  );

ALTER POLICY expenses_insert_branch_or_owner
  ON public.expenses
  WITH CHECK (
    (store_id IS NOT NULL)
    AND (
      (
        store_id = (SELECT private.current_staff_store_id())
        AND (SELECT private.has_home_permission('can_record_expense', true))
      )
      OR (store_id = ANY ((SELECT private.owner_store_ids())::uuid[]))
    )
  );

ALTER POLICY shift_closings_insert_branch_or_owner
  ON public.shift_closings
  WITH CHECK (
    (store_id IS NOT NULL)
    AND (
      (
        store_id = (SELECT private.current_staff_store_id())
        AND (SELECT private.has_home_permission('can_close_shift', true))
      )
      OR (store_id = ANY ((SELECT private.owner_store_ids())::uuid[]))
    )
  );

ALTER POLICY orders_insert_branch_or_owner
  ON public.orders
  WITH CHECK (
    (store_id IS NOT NULL)
    AND (
      (
        store_id = (SELECT private.current_staff_store_id())
        AND (SELECT private.has_home_permission('can_create_order', true))
      )
      OR (store_id = ANY ((SELECT private.owner_store_ids())::uuid[]))
    )
  );

ALTER POLICY stores_delete_owner_only
  ON public.stores
  USING (
    (id = ANY ((SELECT private.owner_store_ids())::uuid[]))
    AND (SELECT private.store_can_be_hard_deleted(id))
  );

-- 6. Owner-only Branch Archive / Reactivate / Stats RPCs + Staff Assigned Store Status RPC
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
    'ironing_logs_count', v_ironing_logs,
    'warehouse_tx_count', v_warehouse_tx,
    'points_count', v_points,
    'active_stores_total', v_active_stores,
    'can_archive', (v_store.is_active AND v_active_stores > 1),
    'can_hard_delete', v_can_hard_delete
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.archive_store(p_store_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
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
  WHERE s.id = p_store_id AND s.owner_id = (SELECT auth.uid());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cabang tidak ditemukan atau bukan milik Anda.';
  END IF;

  IF NOT v_store.is_active THEN
    RETURN jsonb_build_object('success', true, 'store_id', v_store.id, 'is_active', false, 'archived_at', v_store.archived_at);
  END IF;

  SELECT count(*) INTO v_other_active
  FROM public.stores s
  WHERE s.owner_id = (SELECT auth.uid())
    AND s.is_active = true
    AND s.id <> p_store_id;

  IF v_other_active < 1 THEN
    RAISE EXCEPTION 'Tidak dapat menonaktifkan cabang terakhir yang masih aktif. Minimal 1 cabang harus tetap aktif.';
  END IF;

  UPDATE public.stores
  SET is_active = false,
      archived_at = v_now,
      updated_at = v_now
  WHERE id = p_store_id AND owner_id = (SELECT auth.uid());

  RETURN jsonb_build_object('success', true, 'store_id', p_store_id, 'is_active', false, 'archived_at', v_now);
END;
$$;

CREATE OR REPLACE FUNCTION public.reactivate_store(p_store_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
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
  WHERE id = p_store_id AND owner_id = (SELECT auth.uid());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cabang tidak ditemukan atau bukan milik Anda.';
  END IF;

  RETURN jsonb_build_object('success', true, 'store_id', p_store_id, 'is_active', true, 'archived_at', NULL);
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
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RETURN jsonb_build_object('has_store', false);
  END IF;

  SELECT * INTO v_user
  FROM public.users u
  WHERE u.id = (SELECT auth.uid()) AND u.is_active = true;

  IF NOT FOUND OR v_user.store_id IS NULL THEN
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

GRANT EXECUTE ON FUNCTION public.get_store_archive_stats(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.archive_store(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reactivate_store(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_assigned_store_status() TO authenticated;
