-- ============================================================================
-- Laundry Pro 88 POS — Order Cancellation Refunds, Idempotency & Net Cash View
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.order_refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  order_code TEXT NOT NULL,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  customer_name TEXT NOT NULL,
  original_paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (original_paid_amount >= 0),
  refund_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  original_payment_method TEXT,
  refund_method TEXT NOT NULL CHECK (length(trim(refund_method)) > 0),
  ledger_bucket TEXT NOT NULL DEFAULT 'transfer' CHECK (ledger_bucket IN ('cash', 'qris', 'edc', 'transfer')),
  reason TEXT NOT NULL,
  executed_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  executed_by_name TEXT NOT NULL,
  refunded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_refunds_store_refunded_at
  ON public.order_refunds (store_id, refunded_at DESC);

CREATE INDEX IF NOT EXISTS idx_order_refunds_order_id
  ON public.order_refunds (order_id);

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS refund_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS refund_method TEXT,
  ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_by_name TEXT,
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT;

ALTER TABLE public.shift_closings
  ADD COLUMN IF NOT EXISTS cash_refunds NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS non_cash_refunds NUMERIC(12, 2) NOT NULL DEFAULT 0;

ALTER TABLE public.order_refunds ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'order_refunds' AND policyname = 'order_refunds_select_branch_or_owner'
  ) THEN
    CREATE POLICY "order_refunds_select_branch_or_owner"
      ON public.order_refunds FOR SELECT TO authenticated
      USING (
        store_id = (SELECT private.current_staff_store_id())
        OR store_id = ANY((SELECT private.owner_store_ids())::uuid[])
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'order_refunds' AND policyname = 'order_refunds_insert_branch_or_owner'
  ) THEN
    CREATE POLICY "order_refunds_insert_branch_or_owner"
      ON public.order_refunds FOR INSERT TO authenticated
      WITH CHECK (
        store_id IS NOT NULL
        AND (
          store_id = (SELECT private.current_staff_store_id())
          OR store_id = ANY((SELECT private.owner_store_ids())::uuid[])
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'order_refunds' AND policyname = 'order_refunds_delete_owner_only'
  ) THEN
    CREATE POLICY "order_refunds_delete_owner_only"
      ON public.order_refunds FOR DELETE TO authenticated
      USING (store_id = ANY((SELECT private.owner_store_ids())::uuid[]));
  END IF;
END $$;

CREATE OR REPLACE VIEW public.v_monthly_financial_summary
WITH (security_invoker = true) AS
WITH monthly_rev AS (
  SELECT
    store_id,
    date_trunc('month', paid_at)::date AS month_start,
    SUM(CASE WHEN COALESCE(ledger_bucket, method) = 'cash' THEN amount ELSE 0 END) AS cash_in,
    SUM(CASE WHEN COALESCE(ledger_bucket, method) = 'edc' THEN amount ELSE 0 END) AS edc_in,
    SUM(CASE WHEN COALESCE(ledger_bucket, method) = 'qris' THEN amount ELSE 0 END) AS qris_in,
    SUM(CASE WHEN COALESCE(ledger_bucket, method) NOT IN ('cash', 'edc', 'qris') THEN amount ELSE 0 END) AS transfer_in,
    SUM(amount) AS gross_revenue,
    COUNT(*) AS payment_count
  FROM public.payment_events
  GROUP BY store_id, date_trunc('month', paid_at)::date
),
monthly_ref AS (
  SELECT
    store_id,
    date_trunc('month', refunded_at)::date AS month_start,
    SUM(CASE WHEN COALESCE(ledger_bucket, refund_method) = 'cash' THEN refund_amount ELSE 0 END) AS cash_refunds,
    SUM(CASE WHEN COALESCE(ledger_bucket, refund_method) = 'edc' THEN refund_amount ELSE 0 END) AS edc_refunds,
    SUM(CASE WHEN COALESCE(ledger_bucket, refund_method) = 'qris' THEN refund_amount ELSE 0 END) AS qris_refunds,
    SUM(CASE WHEN COALESCE(ledger_bucket, refund_method) NOT IN ('cash', 'edc', 'qris') THEN refund_amount ELSE 0 END) AS transfer_refunds,
    SUM(CASE WHEN COALESCE(ledger_bucket, refund_method) <> 'cash' THEN refund_amount ELSE 0 END) AS non_cash_refunds,
    SUM(refund_amount) AS total_refunds,
    COUNT(*) FILTER (WHERE refund_amount > 0) AS refund_count
  FROM public.order_refunds
  GROUP BY store_id, date_trunc('month', refunded_at)::date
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
),
all_keys AS (
  SELECT store_id, month_start FROM monthly_rev
  UNION
  SELECT store_id, month_start FROM monthly_ref
  UNION
  SELECT store_id, month_start FROM monthly_exp
)
SELECT
  k.store_id,
  k.month_start,
  COALESCE(r.cash_in, 0) - COALESCE(rf.cash_refunds, 0) AS cash_revenue,
  COALESCE(r.edc_in, 0) - COALESCE(rf.edc_refunds, 0) AS edc_revenue,
  COALESCE(r.qris_in, 0) - COALESCE(rf.qris_refunds, 0) AS qris_revenue,
  COALESCE(r.transfer_in, 0) - COALESCE(rf.transfer_refunds, 0) AS transfer_revenue,
  COALESCE(r.gross_revenue, 0) - COALESCE(rf.total_refunds, 0) AS total_revenue,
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
  (COALESCE(r.gross_revenue, 0) - COALESCE(rf.total_refunds, 0)) - COALESCE(e.total_expenses, 0) AS net_cash_flow,
  COALESCE(r.gross_revenue, 0) AS gross_revenue,
  COALESCE(rf.cash_refunds, 0) AS cash_refunds,
  COALESCE(rf.non_cash_refunds, 0) AS non_cash_refunds,
  COALESCE(rf.total_refunds, 0) AS total_refunds,
  COALESCE(rf.refund_count, 0) AS refund_count
FROM all_keys k
LEFT JOIN monthly_rev r ON r.store_id = k.store_id AND r.month_start = k.month_start
LEFT JOIN monthly_ref rf ON rf.store_id = k.store_id AND rf.month_start = k.month_start
LEFT JOIN monthly_exp e ON e.store_id = k.store_id AND e.month_start = k.month_start;

GRANT SELECT ON public.v_monthly_financial_summary TO authenticated;
