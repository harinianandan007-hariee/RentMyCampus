-- RentMyCampus (MSAJCE) — 0003_storage_and_realtime.sql
-- Supabase Storage buckets, strict file access policies, and Supabase Realtime publications

-- ============================================================
-- 1. STORAGE BUCKETS
-- ============================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('product-images', 'product-images', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('print-files', 'print-files', false, 26214400, ARRAY['application/pdf']),
  ('seller-submissions', 'seller-submissions', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Product images: public read, admin write
CREATE POLICY "Public read product images"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'product-images');

CREATE POLICY "Admin upload product images"
  ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'product-images' AND public.is_admin());

CREATE POLICY "Admin delete product images"
  ON storage.objects FOR DELETE
  USING (bucket_id = 'product-images' AND public.is_admin());

-- Print files: STRICTLY PRIVATE (folder prefix = user_id/filename.pdf)
CREATE POLICY "Owner or admin read private print PDFs"
  ON storage.objects FOR SELECT
  USING (
    bucket_id = 'print-files'
    AND (auth.uid()::text = (storage.foldername(name))[1] OR public.is_admin())
  );

CREATE POLICY "Owner upload own print PDFs"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'print-files'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

CREATE POLICY "Owner or admin delete own print PDFs"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'print-files'
    AND (auth.uid()::text = (storage.foldername(name))[1] OR public.is_admin())
  );

-- Seller submission images: PRIVATE to seller owner and admin
CREATE POLICY "Seller or admin read submission images"
  ON storage.objects FOR SELECT
  USING (
    bucket_id = 'seller-submissions'
    AND (auth.uid()::text = (storage.foldername(name))[1] OR public.is_admin())
  );

CREATE POLICY "Seller upload own submission images"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'seller-submissions'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- ============================================================
-- 2. SUPABASE REALTIME PUBLICATION
-- ============================================================

DO $$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'products',
    'product_prices',
    'inventory_items',
    'orders',
    'order_status_history',
    'rental_bookings',
    'rental_returns',
    'deposit_transactions',
    'seller_submissions',
    'role_requests',
    'volunteer_applications',
    'delivery_assignments',
    'print_requests',
    'notifications',
    'announcements'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_table
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
    END IF;
  END LOOP;
END $$;
