-- ============================================================================
-- Laundry Pro 88 — Dynamic Master Service Categories (Shared Across 4 Branches)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.service_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  is_product boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 100,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Enforce case-insensitive + trimmed uniqueness on category name
CREATE UNIQUE INDEX IF NOT EXISTS idx_service_categories_name_unique
  ON public.service_categories (lower(btrim(name)));

ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS category_name text,
  ADD COLUMN IF NOT EXISTS service_category_group text,
  ADD COLUMN IF NOT EXISTS count_ironing boolean,
  ADD COLUMN IF NOT EXISTS ironing_group text,
  ADD COLUMN IF NOT EXISTS package_weight_kg numeric(10,2);

ALTER TABLE public.service_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_categories_select_all_auth" ON public.service_categories;
CREATE POLICY "service_categories_select_all_auth"
  ON public.service_categories
  FOR SELECT
  USING (auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "service_categories_owner_manage" ON public.service_categories;
CREATE POLICY "service_categories_owner_manage"
  ON public.service_categories
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid()
        AND u.is_active = true
        AND (u.role = 'laundry_owner' OR u.app_role = 'owner')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid()
        AND u.is_active = true
        AND (u.role = 'laundry_owner' OR u.app_role = 'owner')
    )
  );

-- Seed initial 11 Laundry Pro 88 categories idempotently
INSERT INTO public.service_categories (name, is_product, sort_order, is_active)
VALUES
  ('Kiloan', false, 1, true),
  ('Express', false, 2, true),
  ('Satuan', false, 3, true),
  ('Satuan Express', false, 4, true),
  ('Dry Clean', false, 5, true),
  ('Bedcover', false, 6, true),
  ('Hordeng', false, 7, true),
  ('Sepatu', false, 8, true),
  ('Tas', false, 9, true),
  ('Self Service', false, 10, true),
  ('Minuman', true, 11, true)
ON CONFLICT DO NOTHING;
