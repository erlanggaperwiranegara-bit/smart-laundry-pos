-- ============================================================================
-- Laundry Pro 88: Store Settings, RBAC Roles, Cash-Drawer Expenses,
-- Shift Closings, Payment Events, and 5-Year Monthly Financial View
-- ============================================================================

-- 1. Store branding & dynamic receipt terms per branch
ALTER TABLE public.stores
  ADD COLUMN IF NOT EXISTS logo_url TEXT,
  ADD COLUMN IF NOT EXISTS receipt_terms TEXT;

COMMENT ON COLUMN public.stores.logo_url IS
  'Per-branch logo image URL (Supabase Storage or compressed data URL) printed on customer receipts.';
COMMENT ON COLUMN public.stores.receipt_terms IS
  'Per-branch terms & conditions printed at the bottom of customer receipts (claim rules, pickup deadline, warranty).';

-- 2. Granular operational role (app_role) on public.users for RBAC
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS app_role TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_app_role_check'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_app_role_check
      CHECK (
        app_role IS NULL
        OR app_role IN ('owner', 'kepala_cabang', 'manager', 'kasir', 'operator', 'setrika', 'delivery')
      );
  END IF;
END $$;

-- Backfill app_role for existing users safely
UPDATE public.users
SET app_role = CASE
  WHEN role = 'laundry_owner' THEN 'owner'
  ELSE 'kasir'
END
WHERE app_role IS NULL;

-- Private RBAC helpers (non-exposed schema, SECURITY DEFINER)
CREATE OR REPLACE FUNCTION private.current_app_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    u.app_role,
    CASE WHEN u.role = 'laundry_owner' THEN 'owner' ELSE 'kasir' END
  )
  FROM public.users u
  WHERE u.id = (SELECT auth.uid())
    AND u.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.is_kepala_cabang_for_store(target_store_id UUID)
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
      AND u.app_role IN ('kepala_cabang', 'manager')
      AND u.store_id = target_store_id
  );
$$;

REVOKE ALL ON FUNCTION private.current_app_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_kepala_cabang_for_store(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.current_app_role() TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_kepala_cabang_for_store(UUID) TO authenticated;

-- 3. Update store RPCs to expose logo_url & receipt_terms
DROP FUNCTION IF EXISTS public.get_user_stores_by_userid(UUID);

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
  current_user_app_role TEXT;
  current_user_store_id UUID;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT u.role, u.app_role, u.store_id
  INTO current_user_role, current_user_app_role, current_user_store_id
  FROM public.users u
  WHERE u.id = user_id
    AND u.is_active = true;

  IF current_user_role IS NULL THEN
    RETURN;
  END IF;

  -- Strictly only owner sees all owned branches; kepala_cabang, kasir, operator see only assigned branch
  IF current_user_role = 'laundry_owner' AND COALESCE(current_user_app_role, 'owner') = 'owner' THEN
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

CREATE OR REPLACE FUNCTION public.update_store_settings_full(
  user_id UUID,
  target_store_id UUID,
  store_name TEXT,
  store_address TEXT DEFAULT NULL,
  store_phone TEXT DEFAULT NULL,
  store_logo_url TEXT DEFAULT NULL,
  store_receipt_terms TEXT DEFAULT NULL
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
    RAISE EXCEPTION 'Only the store owner can update store settings';
  END IF;

  UPDATE public.stores
  SET name = trim(store_name),
      address = NULLIF(trim(COALESCE(store_address, '')), ''),
      phone = NULLIF(trim(COALESCE(store_phone, '')), ''),
      logo_url = NULLIF(trim(COALESCE(store_logo_url, '')), ''),
      receipt_terms = NULLIF(trim(COALESCE(store_receipt_terms, '')), ''),
      updated_at = now()
  WHERE id = target_store_id;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.get_user_stores_by_userid(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_store_settings_full(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_stores_by_userid(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_store_settings_full(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 4. Upgrade public.expenses for operational tracking, funding source, receipt photo & strict RBAC
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS funding_source TEXT NOT NULL DEFAULT 'cash_drawer',
  ADD COLUMN IF NOT EXISTS receipt_photo_url TEXT,
  ADD COLUMN IF NOT EXISTS recorded_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS recorded_by_name TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'expenses_funding_source_check'
      AND conrelid = 'public.expenses'::regclass
  ) THEN
    ALTER TABLE public.expenses
      ADD CONSTRAINT expenses_funding_source_check
      CHECK (funding_source IN ('cash_drawer', 'owner_transfer'));
  END IF;
END $$;

-- Drop any legacy narrow category check constraint and allow 'plastic'
ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_category_check;
ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_category_check
  CHECK (category IN ('detergent', 'plastic', 'gas', 'electricity', 'promo', 'maintenance', 'other'));

CREATE INDEX IF NOT EXISTS idx_expenses_store_date ON public.expenses (store_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_store_funding_date ON public.expenses (store_id, funding_source, expense_date DESC);

-- Tighten RLS on public.expenses:
--   Kasir / Operator : SELECT & INSERT own branch ONLY (NO UPDATE, NO DELETE!)
--   Kepala Cabang    : SELECT, INSERT, UPDATE own branch (can correct cashier mistakes, NO DELETE)
--   Owner            : Full access across all owned branches
DROP POLICY IF EXISTS "expenses_update_branch_or_owner" ON public.expenses;

CREATE POLICY "expenses_update_manager_or_owner_only"
  ON public.expenses
  FOR UPDATE
  TO authenticated
  USING (
    store_id = ANY((SELECT private.owner_store_ids()))
    OR (SELECT private.is_kepala_cabang_for_store(store_id))
  )
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = ANY((SELECT private.owner_store_ids()))
      OR (SELECT private.is_kepala_cabang_for_store(store_id))
    )
  );

-- 5. Cash-basis payment_events & shift_closings tables (with RLS & indexes)
CREATE TABLE IF NOT EXISTS public.payment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID REFERENCES public.orders(id) ON DELETE CASCADE,
  order_code TEXT NOT NULL,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  method TEXT NOT NULL CHECK (method IN ('cash', 'qris', 'edc', 'transfer')),
  kind TEXT NOT NULL CHECK (kind IN ('full', 'dp', 'settlement')),
  paid_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  cashier_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_events_store_paid_at
  ON public.payment_events (store_id, paid_at DESC);

ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payment_events_select_branch_or_owner" ON public.payment_events;
DROP POLICY IF EXISTS "payment_events_insert_branch_or_owner" ON public.payment_events;
DROP POLICY IF EXISTS "payment_events_delete_owner_only" ON public.payment_events;

CREATE POLICY "payment_events_select_branch_or_owner"
  ON public.payment_events
  FOR SELECT
  TO authenticated
  USING (
    store_id = (SELECT private.current_staff_store_id())
    OR store_id = ANY((SELECT private.owner_store_ids()))
  );

CREATE POLICY "payment_events_insert_branch_or_owner"
  ON public.payment_events
  FOR INSERT
  TO authenticated
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = (SELECT private.current_staff_store_id())
      OR store_id = ANY((SELECT private.owner_store_ids()))
    )
  );

CREATE POLICY "payment_events_delete_owner_only"
  ON public.payment_events
  FOR DELETE
  TO authenticated
  USING (
    store_id = ANY((SELECT private.owner_store_ids()))
  );

CREATE TABLE IF NOT EXISTS public.shift_closings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  branch_code TEXT NOT NULL,
  branch_name TEXT NOT NULL,
  cashier_name TEXT NOT NULL,
  clock_in_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  opening_cash NUMERIC(12, 2) NOT NULL DEFAULT 0,
  cash_sales NUMERIC(12, 2) NOT NULL DEFAULT 0,
  cash_drawer_expenses NUMERIC(12, 2) NOT NULL DEFAULT 0,
  cash_expected NUMERIC(12, 2) NOT NULL DEFAULT 0,
  cash_counted NUMERIC(12, 2) NOT NULL DEFAULT 0,
  cash_diff NUMERIC(12, 2) NOT NULL DEFAULT 0,
  edc_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  qris_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  transfer_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  grand_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  unpaid_receivables NUMERIC(12, 2) NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shift_closings_store_closed_at
  ON public.shift_closings (store_id, closed_at DESC);

ALTER TABLE public.shift_closings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "shift_closings_select_branch_or_owner" ON public.shift_closings;
DROP POLICY IF EXISTS "shift_closings_insert_branch_or_owner" ON public.shift_closings;

CREATE POLICY "shift_closings_select_branch_or_owner"
  ON public.shift_closings
  FOR SELECT
  TO authenticated
  USING (
    store_id = (SELECT private.current_staff_store_id())
    OR store_id = ANY((SELECT private.owner_store_ids()))
  );

CREATE POLICY "shift_closings_insert_branch_or_owner"
  ON public.shift_closings
  FOR INSERT
  TO authenticated
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = (SELECT private.current_staff_store_id())
      OR store_id = ANY((SELECT private.owner_store_ids()))
    )
  );

-- 6. Fast Monthly Financial Aggregation View (5-Year Tracking, RLS-enforced via security_invoker)
CREATE OR REPLACE VIEW public.v_monthly_financial_summary
WITH (security_invoker = true) AS
WITH monthly_rev AS (
  SELECT
    store_id,
    date_trunc('month', paid_at)::date AS month_start,
    SUM(CASE WHEN method = 'cash' THEN amount ELSE 0 END) AS cash_revenue,
    SUM(CASE WHEN method = 'edc' THEN amount ELSE 0 END) AS edc_revenue,
    SUM(CASE WHEN method = 'qris' THEN amount ELSE 0 END) AS qris_revenue,
    SUM(CASE WHEN method = 'transfer' THEN amount ELSE 0 END) AS transfer_revenue,
    SUM(amount) AS total_revenue,
    COUNT(*) AS payment_count
  FROM public.payment_events
  GROUP BY store_id, date_trunc('month', paid_at)::date
),
monthly_exp AS (
  SELECT
    store_id,
    date_trunc('month', expense_date::timestamp)::date AS month_start,
    SUM(CASE WHEN category = 'detergent' THEN amount ELSE 0 END) AS exp_detergent,
    SUM(CASE WHEN category = 'plastic' THEN amount ELSE 0 END) AS exp_plastic,
    SUM(CASE WHEN category = 'gas' THEN amount ELSE 0 END) AS exp_gas,
    SUM(CASE WHEN category = 'electricity' THEN amount ELSE 0 END) AS exp_electricity,
    SUM(CASE WHEN category NOT IN ('detergent', 'plastic', 'gas', 'electricity') THEN amount ELSE 0 END) AS exp_other,
    SUM(CASE WHEN funding_source = 'cash_drawer' THEN amount ELSE 0 END) AS exp_cash_drawer,
    SUM(CASE WHEN funding_source = 'owner_transfer' THEN amount ELSE 0 END) AS exp_owner_transfer,
    SUM(amount) AS total_expenses,
    COUNT(*) AS expense_count
  FROM public.expenses
  GROUP BY store_id, date_trunc('month', expense_date::timestamp)::date
)
SELECT
  COALESCE(r.store_id, e.store_id) AS store_id,
  COALESCE(r.month_start, e.month_start) AS month_start,
  COALESCE(r.cash_revenue, 0) AS cash_revenue,
  COALESCE(r.edc_revenue, 0) AS edc_revenue,
  COALESCE(r.qris_revenue, 0) AS qris_revenue,
  COALESCE(r.transfer_revenue, 0) AS transfer_revenue,
  COALESCE(r.total_revenue, 0) AS total_revenue,
  COALESCE(r.payment_count, 0) AS payment_count,
  COALESCE(e.exp_detergent, 0) AS exp_detergent,
  COALESCE(e.exp_plastic, 0) AS exp_plastic,
  COALESCE(e.exp_gas, 0) AS exp_gas,
  COALESCE(e.exp_electricity, 0) AS exp_electricity,
  COALESCE(e.exp_other, 0) AS exp_other,
  COALESCE(e.exp_cash_drawer, 0) AS exp_cash_drawer,
  COALESCE(e.exp_owner_transfer, 0) AS exp_owner_transfer,
  COALESCE(e.total_expenses, 0) AS total_expenses,
  COALESCE(e.expense_count, 0) AS expense_count,
  COALESCE(r.total_revenue, 0) - COALESCE(e.total_expenses, 0) AS net_cash_flow
FROM monthly_rev r
FULL OUTER JOIN monthly_exp e
  ON r.store_id = e.store_id
 AND r.month_start = e.month_start;

GRANT SELECT ON public.v_monthly_financial_summary TO authenticated;

-- 7. Storage buckets for branch logos & expense receipts (safe idempotent insert)
INSERT INTO storage.buckets (id, name, public)
VALUES
  ('store-logos', 'store-logos', true),
  ('expense-receipts', 'expense-receipts', false)
ON CONFLICT (id) DO NOTHING;

-- Storage policies for store-logos (Owner upload/update, public/auth read)
DROP POLICY IF EXISTS "store_logos_select_all" ON storage.objects;
DROP POLICY IF EXISTS "store_logos_insert_owner" ON storage.objects;
DROP POLICY IF EXISTS "store_logos_update_owner" ON storage.objects;

CREATE POLICY "store_logos_select_all"
  ON storage.objects FOR SELECT
  TO authenticated, anon
  USING (bucket_id = 'store-logos');

CREATE POLICY "store_logos_insert_owner"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'store-logos' AND (SELECT private.is_laundry_owner()));

CREATE POLICY "store_logos_update_owner"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'store-logos' AND (SELECT private.is_laundry_owner()));

-- Storage policies for expense-receipts (Authenticated staff/owner insert & view)
DROP POLICY IF EXISTS "expense_receipts_select_auth" ON storage.objects;
DROP POLICY IF EXISTS "expense_receipts_insert_auth" ON storage.objects;

CREATE POLICY "expense_receipts_select_auth"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (bucket_id = 'expense-receipts');

CREATE POLICY "expense_receipts_insert_auth"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'expense-receipts');
