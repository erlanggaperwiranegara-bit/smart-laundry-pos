-- ============================================================================
-- Laundry Pro 88 — Ironing Productivity Tracking & Setrika Role Migration
-- Preserves existing multi-branch RLS while adding 1-order-1-penyetrika locks
-- and immutable ironing volume snapshots (Total Kiloan kg & Total Satuan pcs).
-- ============================================================================

-- 1. Extend public.orders with ironing assignment & permanent volume snapshot columns
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS ironing_staff_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ironing_staff_name text,
  ADD COLUMN IF NOT EXISTS ironing_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS ironing_completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS ironing_snapshot_paket_4kg numeric(10,2),
  ADD COLUMN IF NOT EXISTS ironing_snapshot_paket_7kg numeric(10,2),
  ADD COLUMN IF NOT EXISTS ironing_snapshot_kiloan_lain_kg numeric(10,2),
  ADD COLUMN IF NOT EXISTS ironing_snapshot_kg numeric(10,2),
  ADD COLUMN IF NOT EXISTS ironing_snapshot_pcs integer;

CREATE INDEX IF NOT EXISTS idx_orders_ironing_staff_id
  ON public.orders (store_id, ironing_staff_id, ironing_completed_at DESC);

-- 2. Permanent ironing productivity logs (immutable snapshot recorded upon "Selesai Setrika")
CREATE TABLE IF NOT EXISTS public.ironing_productivity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_code text NOT NULL,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  customer_name text NOT NULL,
  staff_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  staff_name text NOT NULL,
  started_at timestamptz NOT NULL,
  completed_at timestamptz NOT NULL,
  duration_minutes integer NOT NULL DEFAULT 0,
  paket_4kg_count numeric(10,2) NOT NULL DEFAULT 0,
  paket_7kg_count numeric(10,2) NOT NULL DEFAULT 0,
  satuan_pcs_count integer NOT NULL DEFAULT 0,
  kiloan_lain_kg numeric(10,2) NOT NULL DEFAULT 0,
  total_kg numeric(10,2) NOT NULL DEFAULT 0,
  total_pcs integer NOT NULL DEFAULT 0,
  items_summary text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ironing_logs_store_completed
  ON public.ironing_productivity_logs (store_id, completed_at DESC);

CREATE INDEX IF NOT EXISTS idx_ironing_logs_staff_completed
  ON public.ironing_productivity_logs (staff_id, completed_at DESC);

ALTER TABLE public.ironing_productivity_logs ENABLE ROW LEVEL SECURITY;

-- Owner can view all branches; Manager & Setrika can view only their own branch
DROP POLICY IF EXISTS "ironing_logs_select_policy" ON public.ironing_productivity_logs;
CREATE POLICY "ironing_logs_select_policy"
  ON public.ironing_productivity_logs
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid()
        AND u.is_active = true
        AND (
          u.role = 'laundry_owner'
          OR u.app_role = 'owner'
          OR u.store_id = ironing_productivity_logs.store_id
        )
    )
  );

-- Active branch staff (setrika / manager / owner) can insert completed ironing snapshots for their branch
DROP POLICY IF EXISTS "ironing_logs_insert_policy" ON public.ironing_productivity_logs;
CREATE POLICY "ironing_logs_insert_policy"
  ON public.ironing_productivity_logs
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid()
        AND u.is_active = true
        AND (
          u.role = 'laundry_owner'
          OR u.app_role = 'owner'
          OR u.store_id = ironing_productivity_logs.store_id
        )
    )
  );
