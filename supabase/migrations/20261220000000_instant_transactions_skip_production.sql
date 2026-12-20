-- Safe additive migration for Instant Transactions (Self Service & Minuman)
-- Zero DROP / DELETE statements; preserves all live production data.

ALTER TABLE public.service_categories
  ADD COLUMN IF NOT EXISTS skip_production BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS skip_production BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS is_instant_order BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ NULL;

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS skip_production BOOLEAN NOT NULL DEFAULT false;

-- Backfill dynamic instant flag for Self Service & Minuman categories
UPDATE public.service_categories
SET skip_production = true,
    updated_at = NOW()
WHERE lower(trim(name)) IN ('self service', 'self-service', 'minuman');

-- Backfill dynamic instant flag for matching existing services
UPDATE public.services
SET skip_production = true,
    count_ironing = false,
    ironing_group = 'none',
    updated_at = NOW()
WHERE lower(trim(coalesce(service_category_group, ''))) IN ('self service', 'self-service', 'minuman', 'ritel')
   OR lower(trim(coalesce(category_name, ''))) IN ('self service', 'self-service', 'minuman', 'ritel')
   OR item_type = 'product'
   OR category = 'other_goods';

CREATE INDEX IF NOT EXISTS idx_orders_store_instant
  ON public.orders (store_id, is_instant_order)
  WHERE is_instant_order = true;
