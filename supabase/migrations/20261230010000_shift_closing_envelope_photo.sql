-- 1. Tambah kolom nullable untuk URL foto amplop tutup kasir (arsip shift lama tetap aman)
ALTER TABLE public.shift_closings
  ADD COLUMN IF NOT EXISTS envelope_photo_url TEXT NULL;

-- 2. Buat bucket Storage khusus foto amplop tutup kasir (kompresi otomatis <= 200 KB)
INSERT INTO storage.buckets (id, name, public)
VALUES ('shift-proofs', 'shift-proofs', true)
ON CONFLICT (id) DO NOTHING;

-- 3. Policy RLS Storage khusus bucket shift-proofs (tidak mengubah policy lama)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'shift_proofs_authenticated_insert'
  ) THEN
    CREATE POLICY shift_proofs_authenticated_insert
      ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'shift-proofs');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'shift_proofs_authenticated_select'
  ) THEN
    CREATE POLICY shift_proofs_authenticated_select
      ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = 'shift-proofs');
  END IF;
END $$;
