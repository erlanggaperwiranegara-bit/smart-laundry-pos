-- ============================================================================
-- Re-enable Multi-Branch Row Level Security (RLS)
-- ============================================================================
-- Replaces the removed 20250802000014_drop_all_rls.sql and all legacy
-- permissive USING (true) policies with strict multi-branch isolation:
--
--   * Kasir (public.users.role = 'staff', is_active = true):
--       - SELECT / INSERT / UPDATE strictly scoped to their assigned store_id
--       - NO DELETE permission on transactions (orders, order_items,
--         point_transactions, points, customers, expenses)
--   * Owner (public.users.role = 'laundry_owner', is_active = true):
--       - Full access (SELECT / INSERT / UPDATE / DELETE) across all branches
--         they own (public.stores.owner_id = auth.uid())
--   * Public digital receipts continue working via SECURITY DEFINER RPC
--     public.get_receipt_data(order_id_param UUID).
--
-- Prerequisites:
--   Requests to Supabase PostgREST must carry an authenticated JWT whose
--   `sub` matches public.users.id (role = 'authenticated') so auth.uid()
--   resolves to the signed-in kasir or owner.
-- ============================================================================

-- 1. Ensure order_items has a direct store_id column, backfilled and indexed
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS store_id UUID REFERENCES public.stores(id) ON DELETE CASCADE;

UPDATE public.order_items oi
SET store_id = o.store_id
FROM public.orders o
WHERE oi.order_id = o.id
  AND oi.store_id IS NULL;

-- Ensure indexes exist on all RLS filter columns for query performance
CREATE INDEX IF NOT EXISTS idx_customers_store_id ON public.customers (store_id);
CREATE INDEX IF NOT EXISTS idx_orders_store_id ON public.orders (store_id);
CREATE INDEX IF NOT EXISTS idx_order_items_store_id ON public.order_items (store_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id_store_id ON public.order_items (order_id, store_id);
CREATE INDEX IF NOT EXISTS idx_services_store_id ON public.services (store_id);
CREATE INDEX IF NOT EXISTS idx_points_store_id ON public.points (store_id);
CREATE INDEX IF NOT EXISTS idx_expenses_store_id ON public.expenses (store_id);
CREATE INDEX IF NOT EXISTS idx_stores_owner_id ON public.stores (owner_id);
CREATE INDEX IF NOT EXISTS idx_users_store_id ON public.users (store_id);

COMMENT ON COLUMN public.order_items.store_id IS
  'Branch/store scope for multi-branch isolation and direct RLS enforcement.';

-- 2. Drop legacy permissive policies, auto-fallback triggers, and public helpers
DO $$
DECLARE
  target_table TEXT;
  pol RECORD;
BEGIN
  FOREACH target_table IN ARRAY ARRAY[
    'customers',
    'orders',
    'order_items',
    'stores',
    'users',
    'services',
    'points',
    'point_transactions',
    'expenses'
  ]
  LOOP
    FOR pol IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = target_table
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, target_table);
    END LOOP;
  END LOOP;
END $$;

DROP FUNCTION IF EXISTS public.get_current_user_store_id() CASCADE;
DROP FUNCTION IF EXISTS public.get_user_owned_store_ids() CASCADE;
DROP FUNCTION IF EXISTS public.set_customer_store_id() CASCADE;
DROP FUNCTION IF EXISTS public.set_order_store_id() CASCADE;
DROP FUNCTION IF EXISTS public.set_customer_store_id_simple() CASCADE;
DROP FUNCTION IF EXISTS public.set_order_store_id_simple() CASCADE;
DROP FUNCTION IF EXISTS public.set_order_items_store_id_simple() CASCADE;

-- 3. Private schema & SECURITY DEFINER helpers (not exposed via PostgREST API)
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;

CREATE OR REPLACE FUNCTION private.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.role
  FROM public.users u
  WHERE u.id = (SELECT auth.uid())
    AND u.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_staff_store_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.store_id
  FROM public.users u
  WHERE u.id = (SELECT auth.uid())
    AND u.is_active = true
    AND u.role = 'staff'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.is_laundry_owner()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = (SELECT auth.uid())
      AND u.is_active = true
      AND u.role = 'laundry_owner'
  );
$$;

CREATE OR REPLACE FUNCTION private.owner_store_ids()
RETURNS UUID[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    ARRAY(
      SELECT s.id
      FROM public.stores s
      INNER JOIN public.users u ON u.id = s.owner_id
      WHERE s.owner_id = (SELECT auth.uid())
        AND u.is_active = true
        AND u.role = 'laundry_owner'
    ),
    ARRAY[]::UUID[]
  );
$$;

REVOKE ALL ON FUNCTION private.current_user_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.current_staff_store_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_laundry_owner() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.owner_store_ids() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION private.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_staff_store_id() TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_laundry_owner() TO authenticated;
GRANT EXECUTE ON FUNCTION private.owner_store_ids() TO authenticated;

-- 4. Enable Row Level Security on all public tables
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.points ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.point_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 5. RLS Policies: public.customers
--    Kasir : SELECT / INSERT / UPDATE own branch only (no DELETE)
--    Owner : SELECT / INSERT / UPDATE / DELETE all owned branches
-- ============================================================================
CREATE POLICY "customers_select_branch_or_owner"
  ON public.customers
  FOR SELECT
  TO authenticated
  USING (
    store_id = (SELECT private.current_staff_store_id())
    OR store_id = ANY((SELECT private.owner_store_ids()))
  );

CREATE POLICY "customers_insert_branch_or_owner"
  ON public.customers
  FOR INSERT
  TO authenticated
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = (SELECT private.current_staff_store_id())
      OR store_id = ANY((SELECT private.owner_store_ids()))
    )
  );

CREATE POLICY "customers_update_branch_or_owner"
  ON public.customers
  FOR UPDATE
  TO authenticated
  USING (
    store_id = (SELECT private.current_staff_store_id())
    OR store_id = ANY((SELECT private.owner_store_ids()))
  )
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = (SELECT private.current_staff_store_id())
      OR store_id = ANY((SELECT private.owner_store_ids()))
    )
  );

CREATE POLICY "customers_delete_owner_only"
  ON public.customers
  FOR DELETE
  TO authenticated
  USING (
    store_id = ANY((SELECT private.owner_store_ids()))
  );

-- ============================================================================
-- 6. RLS Policies: public.orders (Transactions)
--    Kasir : SELECT / INSERT / UPDATE own branch only (NO DELETE)
--    Owner : SELECT / INSERT / UPDATE / DELETE all owned branches
-- ============================================================================
CREATE POLICY "orders_select_branch_or_owner"
  ON public.orders
  FOR SELECT
  TO authenticated
  USING (
    store_id = (SELECT private.current_staff_store_id())
    OR store_id = ANY((SELECT private.owner_store_ids()))
  );

CREATE POLICY "orders_insert_branch_or_owner"
  ON public.orders
  FOR INSERT
  TO authenticated
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = (SELECT private.current_staff_store_id())
      OR store_id = ANY((SELECT private.owner_store_ids()))
    )
  );

CREATE POLICY "orders_update_branch_or_owner"
  ON public.orders
  FOR UPDATE
  TO authenticated
  USING (
    store_id = (SELECT private.current_staff_store_id())
    OR store_id = ANY((SELECT private.owner_store_ids()))
  )
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = (SELECT private.current_staff_store_id())
      OR store_id = ANY((SELECT private.owner_store_ids()))
    )
  );

CREATE POLICY "orders_delete_owner_only"
  ON public.orders
  FOR DELETE
  TO authenticated
  USING (
    store_id = ANY((SELECT private.owner_store_ids()))
  );

-- ============================================================================
-- 7. RLS Policies: public.order_items (Transaction Line Items)
--    Kasir : SELECT / INSERT / UPDATE own branch only (NO DELETE)
--    Owner : SELECT / INSERT / UPDATE / DELETE all owned branches
--    Also verifies order_items.store_id matches parent orders.store_id
-- ============================================================================
CREATE POLICY "order_items_select_branch_or_owner"
  ON public.order_items
  FOR SELECT
  TO authenticated
  USING (
    store_id = (SELECT private.current_staff_store_id())
    OR store_id = ANY((SELECT private.owner_store_ids()))
  );

CREATE POLICY "order_items_insert_branch_or_owner"
  ON public.order_items
  FOR INSERT
  TO authenticated
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = (SELECT private.current_staff_store_id())
      OR store_id = ANY((SELECT private.owner_store_ids()))
    )
    AND EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_items.order_id
        AND o.store_id = order_items.store_id
    )
  );

CREATE POLICY "order_items_update_branch_or_owner"
  ON public.order_items
  FOR UPDATE
  TO authenticated
  USING (
    store_id = (SELECT private.current_staff_store_id())
    OR store_id = ANY((SELECT private.owner_store_ids()))
  )
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = (SELECT private.current_staff_store_id())
      OR store_id = ANY((SELECT private.owner_store_ids()))
    )
    AND EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = order_items.order_id
        AND o.store_id = order_items.store_id
    )
  );

CREATE POLICY "order_items_delete_owner_only"
  ON public.order_items
  FOR DELETE
  TO authenticated
  USING (
    store_id = ANY((SELECT private.owner_store_ids()))
  );

-- ============================================================================
-- 8. RLS Policies: public.stores
--    Kasir : SELECT assigned branch only
--    Owner : SELECT / INSERT / UPDATE / DELETE own branches
-- ============================================================================
CREATE POLICY "stores_select_branch_or_owner"
  ON public.stores
  FOR SELECT
  TO authenticated
  USING (
    id = (SELECT private.current_staff_store_id())
    OR id = ANY((SELECT private.owner_store_ids()))
  );

CREATE POLICY "stores_insert_owner_only"
  ON public.stores
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT private.is_laundry_owner())
    AND owner_id = (SELECT auth.uid())
  );

CREATE POLICY "stores_update_owner_only"
  ON public.stores
  FOR UPDATE
  TO authenticated
  USING (
    id = ANY((SELECT private.owner_store_ids()))
  )
  WITH CHECK (
    (SELECT private.is_laundry_owner())
    AND owner_id = (SELECT auth.uid())
  );

CREATE POLICY "stores_delete_owner_only"
  ON public.stores
  FOR DELETE
  TO authenticated
  USING (
    id = ANY((SELECT private.owner_store_ids()))
  );

-- ============================================================================
-- 9. RLS Policies: public.users
--    Self  : SELECT / UPDATE own profile (cannot change role or staff store_id)
--    Owner : SELECT / UPDATE staff accounts in owned branches
-- ============================================================================
CREATE POLICY "users_select_self_or_owner_staff"
  ON public.users
  FOR SELECT
  TO authenticated
  USING (
    id = (SELECT auth.uid())
    OR (
      (SELECT private.is_laundry_owner())
      AND role = 'staff'
      AND (
        store_id = ANY((SELECT private.owner_store_ids()))
        OR store_id IS NULL
      )
    )
  );

CREATE POLICY "users_update_self"
  ON public.users
  FOR UPDATE
  TO authenticated
  USING (
    id = (SELECT auth.uid())
    AND is_active = true
  )
  WITH CHECK (
    id = (SELECT auth.uid())
    AND role = (SELECT private.current_user_role())
    AND (
      role = 'laundry_owner'
      OR store_id IS NOT DISTINCT FROM (SELECT private.current_staff_store_id())
    )
  );

CREATE POLICY "users_update_owner_staff"
  ON public.users
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT private.is_laundry_owner())
    AND role = 'staff'
    AND store_id = ANY((SELECT private.owner_store_ids()))
  )
  WITH CHECK (
    (SELECT private.is_laundry_owner())
    AND role = 'staff'
    AND (
      store_id IS NULL
      OR store_id = ANY((SELECT private.owner_store_ids()))
    )
  );

-- ============================================================================
-- 10. RLS Policies: public.services
--     Kasir : SELECT own branch only
--     Owner : SELECT / INSERT / UPDATE / DELETE all owned branches
-- ============================================================================
CREATE POLICY "services_select_branch_or_owner"
  ON public.services
  FOR SELECT
  TO authenticated
  USING (
    store_id = (SELECT private.current_staff_store_id())
    OR store_id = ANY((SELECT private.owner_store_ids()))
  );

CREATE POLICY "services_insert_owner_only"
  ON public.services
  FOR INSERT
  TO authenticated
  WITH CHECK (
    store_id IS NOT NULL
    AND store_id = ANY((SELECT private.owner_store_ids()))
  );

CREATE POLICY "services_update_owner_only"
  ON public.services
  FOR UPDATE
  TO authenticated
  USING (
    store_id = ANY((SELECT private.owner_store_ids()))
  )
  WITH CHECK (
    store_id IS NOT NULL
    AND store_id = ANY((SELECT private.owner_store_ids()))
  );

CREATE POLICY "services_delete_owner_only"
  ON public.services
  FOR DELETE
  TO authenticated
  USING (
    store_id = ANY((SELECT private.owner_store_ids()))
  );

-- ============================================================================
-- 11. RLS Policies: public.points
--     Kasir : SELECT / INSERT / UPDATE own branch only (no DELETE)
--     Owner : SELECT / INSERT / UPDATE / DELETE all owned branches
-- ============================================================================
CREATE POLICY "points_select_branch_or_owner"
  ON public.points
  FOR SELECT
  TO authenticated
  USING (
    store_id = (SELECT private.current_staff_store_id())
    OR store_id = ANY((SELECT private.owner_store_ids()))
  );

CREATE POLICY "points_insert_branch_or_owner"
  ON public.points
  FOR INSERT
  TO authenticated
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = (SELECT private.current_staff_store_id())
      OR store_id = ANY((SELECT private.owner_store_ids()))
    )
  );

CREATE POLICY "points_update_branch_or_owner"
  ON public.points
  FOR UPDATE
  TO authenticated
  USING (
    store_id = (SELECT private.current_staff_store_id())
    OR store_id = ANY((SELECT private.owner_store_ids()))
  )
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = (SELECT private.current_staff_store_id())
      OR store_id = ANY((SELECT private.owner_store_ids()))
    )
  );

CREATE POLICY "points_delete_owner_only"
  ON public.points
  FOR DELETE
  TO authenticated
  USING (
    store_id = ANY((SELECT private.owner_store_ids()))
  );

-- ============================================================================
-- 12. RLS Policies: public.point_transactions
--     Kasir : SELECT / INSERT own branch only (NO UPDATE / NO DELETE)
--     Owner : SELECT / INSERT / UPDATE / DELETE all owned branches
-- ============================================================================
CREATE POLICY "point_transactions_select_branch_or_owner"
  ON public.point_transactions
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.points p
      WHERE p.point_id = point_transactions.point_id
        AND (
          p.store_id = (SELECT private.current_staff_store_id())
          OR p.store_id = ANY((SELECT private.owner_store_ids()))
        )
    )
  );

CREATE POLICY "point_transactions_insert_branch_or_owner"
  ON public.point_transactions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.points p
      WHERE p.point_id = point_transactions.point_id
        AND (
          p.store_id = (SELECT private.current_staff_store_id())
          OR p.store_id = ANY((SELECT private.owner_store_ids()))
        )
    )
  );

CREATE POLICY "point_transactions_update_owner_only"
  ON public.point_transactions
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.points p
      WHERE p.point_id = point_transactions.point_id
        AND p.store_id = ANY((SELECT private.owner_store_ids()))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.points p
      WHERE p.point_id = point_transactions.point_id
        AND p.store_id = ANY((SELECT private.owner_store_ids()))
    )
  );

CREATE POLICY "point_transactions_delete_owner_only"
  ON public.point_transactions
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.points p
      WHERE p.point_id = point_transactions.point_id
        AND p.store_id = ANY((SELECT private.owner_store_ids()))
    )
  );

-- ============================================================================
-- 13. RLS Policies: public.expenses
--     Kasir : SELECT / INSERT / UPDATE own branch only (no DELETE)
--     Owner : SELECT / INSERT / UPDATE / DELETE all owned branches
-- ============================================================================
CREATE POLICY "expenses_select_branch_or_owner"
  ON public.expenses
  FOR SELECT
  TO authenticated
  USING (
    store_id = (SELECT private.current_staff_store_id())
    OR store_id = ANY((SELECT private.owner_store_ids()))
  );

CREATE POLICY "expenses_insert_branch_or_owner"
  ON public.expenses
  FOR INSERT
  TO authenticated
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = (SELECT private.current_staff_store_id())
      OR store_id = ANY((SELECT private.owner_store_ids()))
    )
  );

CREATE POLICY "expenses_update_branch_or_owner"
  ON public.expenses
  FOR UPDATE
  TO authenticated
  USING (
    store_id = (SELECT private.current_staff_store_id())
    OR store_id = ANY((SELECT private.owner_store_ids()))
  )
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = (SELECT private.current_staff_store_id())
      OR store_id = ANY((SELECT private.owner_store_ids()))
    )
  );

CREATE POLICY "expenses_delete_owner_only"
  ON public.expenses
  FOR DELETE
  TO authenticated
  USING (
    store_id = ANY((SELECT private.owner_store_ids()))
  );
