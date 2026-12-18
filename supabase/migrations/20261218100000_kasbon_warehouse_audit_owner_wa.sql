-- ============================================================================
-- Laundry Pro 88: Optional Expense Photo, Custom Category, Kasbon,
-- Manager RBAC & Audit Log, Owner WhatsApp Setting, and Warehouse Distribution
-- ============================================================================

-- 1. Owner WhatsApp recipient number on public.stores (for Shift Closing & Warehouse WA recaps)
ALTER TABLE public.stores
  ADD COLUMN IF NOT EXISTS owner_whatsapp TEXT;

COMMENT ON COLUMN public.stores.owner_whatsapp IS
  'Owner WhatsApp number used as recipient for Shift Closing & Warehouse recap reports.';

-- 2. Expenses: optional photo, custom category text for "Lainnya", and "Kasbon" + employee name
ALTER TABLE public.expenses
  ALTER COLUMN receipt_photo_url DROP NOT NULL;

ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS custom_category TEXT,
  ADD COLUMN IF NOT EXISTS employee_name TEXT;

ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_category_check;
ALTER TABLE public.expenses
  ADD CONSTRAINT expenses_category_check
  CHECK (category IN ('detergent', 'plastic', 'gas', 'electricity', 'kasbon', 'promo', 'maintenance', 'other'));

-- 3. Order audit log for direct Manager actions (Adjust Selisih, Approve/Reject, Cancel)
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS manager_audit_logs JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.orders.manager_audit_logs IS
  'Chronological audit trail of direct Manager/Owner interventions (actor, role, action, reason, timestamp).';

-- 4. Grant Manager (manager / kepala_cabang) ability to create & edit services in their branch
DROP POLICY IF EXISTS "services_insert_owner_only" ON public.services;
DROP POLICY IF EXISTS "services_update_owner_only" ON public.services;

CREATE POLICY "services_insert_owner_or_manager"
  ON public.services
  FOR INSERT
  TO authenticated
  WITH CHECK (
    store_id IS NOT NULL
    AND (
      store_id = ANY((SELECT private.owner_store_ids()))
      OR (SELECT private.is_kepala_cabang_for_store(store_id))
    )
  );

CREATE POLICY "services_update_owner_or_manager"
  ON public.services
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

-- 5. Update store RPCs to include owner_whatsapp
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
  store_owner_whatsapp TEXT,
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
    WHERE s.id = current_user_store_id
      AND s.is_active = true;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

DROP FUNCTION IF EXISTS public.update_store_settings_full(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.update_store_settings_full(
  user_id UUID,
  target_store_id UUID,
  store_name TEXT,
  store_address TEXT DEFAULT NULL,
  store_phone TEXT DEFAULT NULL,
  store_logo_url TEXT DEFAULT NULL,
  store_receipt_terms TEXT DEFAULT NULL,
  store_owner_whatsapp TEXT DEFAULT NULL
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
      owner_whatsapp = NULLIF(trim(COALESCE(store_owner_whatsapp, '')), ''),
      updated_at = now()
  WHERE id = target_store_id;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.get_user_stores_by_userid(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_store_settings_full(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_stores_by_userid(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_store_settings_full(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 6. Warehouse & Branch Distribution table (Gudang: Barang Masuk & Barang Keluar ke Cabang)
CREATE TABLE IF NOT EXISTS public.warehouse_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tx_type TEXT NOT NULL CHECK (tx_type IN ('in', 'out')),
  tx_date DATE NOT NULL DEFAULT CURRENT_DATE,
  item_name TEXT NOT NULL,
  category_unit TEXT NOT NULL,
  quantity NUMERIC(12, 2) NOT NULL CHECK (quantity > 0),
  supplier_or_source TEXT,
  target_store_id UUID REFERENCES public.stores(id) ON DELETE SET NULL,
  receiver_name TEXT,
  notes TEXT,
  recorded_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_warehouse_tx_type_date
  ON public.warehouse_transactions (tx_type, tx_date DESC);
CREATE INDEX IF NOT EXISTS idx_warehouse_tx_item
  ON public.warehouse_transactions (item_name);

ALTER TABLE public.warehouse_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "warehouse_select_owner_or_manager" ON public.warehouse_transactions;
DROP POLICY IF EXISTS "warehouse_insert_owner_or_manager" ON public.warehouse_transactions;
DROP POLICY IF EXISTS "warehouse_update_owner_or_manager" ON public.warehouse_transactions;
DROP POLICY IF EXISTS "warehouse_delete_owner_only" ON public.warehouse_transactions;

CREATE POLICY "warehouse_select_owner_or_manager"
  ON public.warehouse_transactions
  FOR SELECT
  TO authenticated
  USING (
    (SELECT private.current_app_role()) IN ('owner', 'manager', 'kepala_cabang')
  );

CREATE POLICY "warehouse_insert_owner_or_manager"
  ON public.warehouse_transactions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT private.current_app_role()) IN ('owner', 'manager', 'kepala_cabang')
  );

CREATE POLICY "warehouse_update_owner_or_manager"
  ON public.warehouse_transactions
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT private.current_app_role()) IN ('owner', 'manager', 'kepala_cabang')
  )
  WITH CHECK (
    (SELECT private.current_app_role()) IN ('owner', 'manager', 'kepala_cabang')
  );

CREATE POLICY "warehouse_delete_owner_only"
  ON public.warehouse_transactions
  FOR DELETE
  TO authenticated
  USING (
    (SELECT private.is_laundry_owner())
  );

-- 7. Update Monthly Financial View to include Kasbon breakdown (RLS enforced via security_invoker)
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
    SUM(CASE WHEN category = 'kasbon' THEN amount ELSE 0 END) AS exp_kasbon,
    SUM(CASE WHEN category NOT IN ('detergent', 'plastic', 'gas', 'electricity', 'kasbon') THEN amount ELSE 0 END) AS exp_other,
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
  COALESCE(e.exp_kasbon, 0) AS exp_kasbon,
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
