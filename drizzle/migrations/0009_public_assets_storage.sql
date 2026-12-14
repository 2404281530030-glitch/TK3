-- Day 4: Public-read, admin-only-write storage bucket for event & site branding images

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'public-assets',
  'public-assets',
  true,
  1572864, -- 1.5 MB max per uploaded asset
  ARRAY['image/webp', 'image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE
  SET public = true,
      file_size_limit = 1572864,
      allowed_mime_types = ARRAY['image/webp', 'image/jpeg', 'image/png'];

-- Expose bucket prefix path fragment consistently for SQL & app checks
CREATE OR REPLACE FUNCTION public.public_assets_storage_path_prefix()
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT '/storage/v1/object/public/public-assets/'::text;
$$;

DROP POLICY IF EXISTS "public_assets public select" ON storage.objects;
CREATE POLICY "public_assets public select"
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'public-assets');

DROP POLICY IF EXISTS "public_assets admin insert" ON storage.objects;
CREATE POLICY "public_assets admin insert"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'public-assets'
    AND public.has_role(auth.uid(), 'admin')
    AND (storage.foldername(name))[1] IN ('events', 'site')
    AND array_length(storage.foldername(name), 1) = 1
    AND lower(name) ~ '^(events|site)/[0-9a-f-]{8,64}\.(webp|jpg|jpeg|png)$'
  );

DROP POLICY IF EXISTS "public_assets admin update" ON storage.objects;
CREATE POLICY "public_assets admin update"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'public-assets'
    AND public.has_role(auth.uid(), 'admin')
    AND (storage.foldername(name))[1] IN ('events', 'site')
    AND array_length(storage.foldername(name), 1) = 1
  )
  WITH CHECK (
    bucket_id = 'public-assets'
    AND public.has_role(auth.uid(), 'admin')
    AND (storage.foldername(name))[1] IN ('events', 'site')
    AND array_length(storage.foldername(name), 1) = 1
    AND lower(name) ~ '^(events|site)/[0-9a-f-]{8,64}\.(webp|jpg|jpeg|png)$'
  );

DROP POLICY IF EXISTS "public_assets admin delete" ON storage.objects;
CREATE POLICY "public_assets admin delete"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'public-assets'
    AND public.has_role(auth.uid(), 'admin')
    AND (storage.foldername(name))[1] IN ('events', 'site')
    AND array_length(storage.foldername(name), 1) = 1
  );
