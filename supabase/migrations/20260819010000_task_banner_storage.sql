-- Storage for creator-uploaded sponsored task banners.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'task-banners',
  'task-banners',
  true,
  5242880,
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Public can view task banners" ON storage.objects;
CREATE POLICY "Public can view task banners"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'task-banners');

DROP POLICY IF EXISTS "Creators can upload task banners" ON storage.objects;
CREATE POLICY "Creators can upload task banners"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'task-banners'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR EXISTS (SELECT 1 FROM admin_users WHERE user_id = auth.uid())
    )
  );