-- Backfill orders.is_delivery = true untuk order eksisting yang memiliki layanan Delivery Pick-Up
-- Additive-only: zero DROP, zero DELETE, tidak mengubah status/harga/pembayaran order mana pun.
UPDATE public.orders o
SET is_delivery = true
WHERE COALESCE(o.is_delivery, false) = false
  AND EXISTS (
    SELECT 1
    FROM public.order_items oi
    WHERE oi.order_id = o.id
      AND (
        COALESCE(oi.is_addon, false) = true
        OR oi.service_name ILIKE '%delivery%'
        OR oi.service_name ILIKE '%pick-up%'
        OR oi.service_name ILIKE '%pickup%'
      )
  );
