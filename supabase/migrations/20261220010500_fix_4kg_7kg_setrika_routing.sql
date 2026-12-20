-- Ensure 4KG SETRIKA and 7KG SETRIKA across ALL branches stay strictly in Direct-to-Setrika (Group 1)
-- even if a branch moved them to a custom category like 'STRIKA' with legacy category = 'other_goods'.

UPDATE public.services
SET skip_washer = true,
    skip_iron = false,
    is_addon = false,
    skip_production = false,
    kasir_does_ironing = false,
    count_ironing = true,
    ironing_group = CASE
      WHEN upper(trim(name)) = '4KG SETRIKA' THEN 'paket_4kg'
      WHEN upper(trim(name)) = '7KG SETRIKA' THEN 'paket_7kg'
      WHEN upper(trim(name)) = '1KG SETRIKA EXTRA' THEN 'kiloan_lain'
      WHEN upper(trim(name)) = 'EXPRESS 4KG SETRIKA' THEN 'paket_4kg'
      WHEN upper(trim(name)) = 'EXPRESS 7KG SETRIKA' THEN 'paket_7kg'
      ELSE ironing_group
    END,
    updated_at = NOW()
WHERE upper(trim(name)) IN (
  '4KG SETRIKA',
  '7KG SETRIKA',
  '1KG SETRIKA EXTRA',
  'EXPRESS 4KG SETRIKA',
  'EXPRESS 7KG SETRIKA'
);
