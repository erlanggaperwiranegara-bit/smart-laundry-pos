-- ============================================================================
-- Laundry Pro 88: Dynamic POS Order Form Config (Owner-Only) & Customer Notes
-- ============================================================================

-- 1. Dynamic order form options (perfumes, condition presets, payment methods) per store
ALTER TABLE public.stores
  ADD COLUMN IF NOT EXISTS order_form_config JSONB;

COMMENT ON COLUMN public.stores.order_form_config IS
  'Owner-managed dynamic POS form configuration: perfumes[], condition_presets[], payment_methods[].';

-- 2. Optional notes column on public.customers for Excel import & customer tracking
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS notes TEXT;

-- 3. Allow custom payment method labels on payment_events while keeping ledger_bucket normalized
ALTER TABLE public.payment_events
  ADD COLUMN IF NOT EXISTS ledger_bucket TEXT DEFAULT 'transfer';

ALTER TABLE public.payment_events DROP CONSTRAINT IF EXISTS payment_events_method_check;
ALTER TABLE public.payment_events
  ADD CONSTRAINT payment_events_method_nonempty CHECK (length(trim(method)) > 0);

-- 4. Owner-only RPC to update order_form_config for one store or all owned stores
CREATE OR REPLACE FUNCTION public.set_store_order_form_config(
  user_id UUID,
  target_store_id UUID,
  p_config JSONB,
  p_apply_all BOOLEAN DEFAULT false
)
RETURNS BOOLEAN AS $$
DECLARE
  store_owner_id UUID;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Only laundry owners can update order form configuration';
  END IF;

  IF p_apply_all THEN
    UPDATE public.stores
    SET order_form_config = p_config,
        updated_at = now()
    WHERE owner_id = user_id;
  ELSE
    SELECT owner_id INTO store_owner_id
    FROM public.stores
    WHERE id = target_store_id;

    IF store_owner_id IS DISTINCT FROM user_id THEN
      RAISE EXCEPTION 'Only the store owner can update this store';
    END IF;

    UPDATE public.stores
    SET order_form_config = p_config,
        updated_at = now()
    WHERE id = target_store_id;
  END IF;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.set_store_order_form_config(UUID, UUID, JSONB, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_store_order_form_config(UUID, UUID, JSONB, BOOLEAN) TO authenticated;
