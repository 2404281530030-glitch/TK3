-- Day 4: Extended site settings columns, FAQs table, safe views, and optimistic concurrency triggers

-- ---------------------------------------------------------------------------
-- 1. Deprecate unused fee columns cleanly & add structured JSONB validators
-- ---------------------------------------------------------------------------
COMMENT ON TABLE public.settings IS 'Singleton fest configuration (id = 1). NEVER store API keys, tokens, or secret credentials in this table.';
COMMENT ON COLUMN public.settings.team_fee IS 'DEPRECATED on Day 4: legacy unused tier; use settings.fee_amount + events.fee_amount instead.';
COMMENT ON COLUMN public.settings.gaming_fee IS 'DEPRECATED on Day 4: legacy unused tier; use settings.fee_amount + events.fee_amount instead.';

CREATE OR REPLACE FUNCTION public.is_valid_social_jsonb(_val jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  kv record;
  allowed_keys constant text[] := ARRAY['instagram', 'linkedin', 'youtube', 'facebook', 'website'];
BEGIN
  IF _val IS NULL OR jsonb_typeof(_val) <> 'object' THEN
    RETURN false;
  END IF;

  FOR kv IN SELECT key, value FROM jsonb_each(_val) LOOP
    IF NOT (kv.key = ANY(allowed_keys)) THEN
      RETURN false;
    END IF;
    IF jsonb_typeof(kv.value) <> 'string' THEN
      RETURN false;
    END IF;
    IF (kv.value #>> '{}') <> '' THEN
      IF (kv.value #>> '{}') !~ '^https://[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(/.*)?$'
         OR public.has_unsafe_text_chars(kv.value #>> '{}', false)
         OR char_length(kv.value #>> '{}') > 300 THEN
        RETURN false;
      END IF;
    END IF;
  END LOOP;
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION public.is_valid_about_jsonb(_val jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  para jsonb;
BEGIN
  IF _val IS NULL OR jsonb_typeof(_val) <> 'object' THEN
    RETURN false;
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(_val) k
    WHERE k NOT IN ('title', 'paragraphs')
  ) THEN
    RETURN false;
  END IF;

  IF _val ? 'title' THEN
    IF jsonb_typeof(_val->'title') <> 'string'
       OR char_length(_val->>'title') > 120
       OR public.has_unsafe_text_chars(_val->>'title', false) THEN
      RETURN false;
    END IF;
  END IF;

  IF _val ? 'paragraphs' THEN
    IF jsonb_typeof(_val->'paragraphs') <> 'array'
       OR jsonb_array_length(_val->'paragraphs') > 4 THEN
      RETURN false;
    END IF;
    FOR para IN SELECT value FROM jsonb_array_elements(_val->'paragraphs') LOOP
      IF jsonb_typeof(para) <> 'string'
         OR char_length(para #>> '{}') > 600
         OR public.has_unsafe_text_chars(para #>> '{}', true) THEN
        RETURN false;
      END IF;
    END LOOP;
  END IF;

  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION public.is_valid_stats_jsonb(_val jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  item jsonb;
BEGIN
  IF _val IS NULL OR jsonb_typeof(_val) <> 'array' OR jsonb_array_length(_val) > 6 THEN
    RETURN false;
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(_val) LOOP
    IF jsonb_typeof(item) <> 'object' THEN
      RETURN false;
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(item) k WHERE k NOT IN ('value', 'label')) THEN
      RETURN false;
    END IF;
    IF jsonb_typeof(item->'value') <> 'string'
       OR jsonb_typeof(item->'label') <> 'string'
       OR char_length(trim(item->>'value')) NOT BETWEEN 1 AND 30
       OR char_length(trim(item->>'label')) NOT BETWEEN 1 AND 60
       OR public.has_unsafe_text_chars(item->>'value', false)
       OR public.has_unsafe_text_chars(item->>'label', false) THEN
      RETURN false;
    END IF;
  END LOOP;

  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION public.is_valid_seo_jsonb(_val jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  IF _val IS NULL OR jsonb_typeof(_val) <> 'object' THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(_val) k WHERE k NOT IN ('title', 'description')) THEN
    RETURN false;
  END IF;
  IF _val ? 'title' THEN
    IF jsonb_typeof(_val->'title') <> 'string'
       OR char_length(_val->>'title') > 120
       OR public.has_unsafe_text_chars(_val->>'title', false) THEN
      RETURN false;
    END IF;
  END IF;
  IF _val ? 'description' THEN
    IF jsonb_typeof(_val->'description') <> 'string'
       OR char_length(_val->>'description') > 300
       OR public.has_unsafe_text_chars(_val->>'description', false) THEN
      RETURN false;
    END IF;
  END IF;
  RETURN true;
END
$$;

-- ---------------------------------------------------------------------------
-- 2. Extend public.settings cleanly (neutral defaults, no hardcoded dates)
-- ---------------------------------------------------------------------------
ALTER TABLE public.settings
  ADD COLUMN IF NOT EXISTS event_name text NOT NULL DEFAULT 'Techkriti',
  ADD COLUMN IF NOT EXISTS event_edition int NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS tagline text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS hero_eyebrow text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS college_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS college_short_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS event_start timestamptz NULL,
  ADD COLUMN IF NOT EXISTS event_end timestamptz NULL,
  ADD COLUMN IF NOT EXISTS venue text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS address text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_phone text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_email text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS whatsapp text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS social jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS about jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS stats jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS logo_url text NULL,
  ADD COLUMN IF NOT EXISTS banner_url text NULL,
  ADD COLUMN IF NOT EXISTS seo jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS site_version int NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settings_fee_range') THEN
    ALTER TABLE public.settings
      ADD CONSTRAINT settings_fee_range CHECK (fee_amount BETWEEN 0 AND 50000) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settings_max_events_range') THEN
    ALTER TABLE public.settings
      ADD CONSTRAINT settings_max_events_range CHECK (max_events BETWEEN 1 AND 10) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settings_identity_text') THEN
    ALTER TABLE public.settings
      ADD CONSTRAINT settings_identity_text CHECK (
        char_length(trim(event_name)) BETWEEN 1 AND 80
        AND event_edition BETWEEN 1 AND 99
        AND char_length(tagline) <= 200
        AND char_length(hero_eyebrow) <= 120
        AND char_length(college_name) <= 140
        AND char_length(college_short_name) <= 80
        AND char_length(venue) <= 180
        AND char_length(address) <= 300
        AND (announcement IS NULL OR char_length(announcement) <= 500)
        AND NOT public.has_unsafe_text_chars(event_name, false)
        AND NOT public.has_unsafe_text_chars(tagline, false)
        AND NOT public.has_unsafe_text_chars(hero_eyebrow, false)
        AND NOT public.has_unsafe_text_chars(college_name, false)
        AND NOT public.has_unsafe_text_chars(college_short_name, false)
        AND NOT public.has_unsafe_text_chars(venue, false)
        AND NOT public.has_unsafe_text_chars(address, false)
        AND NOT public.has_unsafe_text_chars(announcement, false)
      ) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settings_dates_bounds') THEN
    ALTER TABLE public.settings
      ADD CONSTRAINT settings_dates_bounds CHECK (
        event_end IS NULL OR event_start IS NULL OR event_end >= event_start
      ) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settings_contact_format') THEN
    ALTER TABLE public.settings
      ADD CONSTRAINT settings_contact_format CHECK (
        (contact_phone = '' OR (contact_phone ~ '^\+?[0-9\s-]{7,20}$' AND NOT public.has_unsafe_text_chars(contact_phone, false)))
        AND (contact_email = '' OR (char_length(contact_email) <= 120 AND contact_email ~* '^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$' AND NOT public.has_unsafe_text_chars(contact_email, false)))
        AND (whatsapp = '' OR (char_length(whatsapp) <= 200 AND NOT public.has_unsafe_text_chars(whatsapp, false)))
      ) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settings_jsonb_shapes') THEN
    ALTER TABLE public.settings
      ADD CONSTRAINT settings_jsonb_shapes CHECK (
        public.is_valid_social_jsonb(social)
        AND public.is_valid_about_jsonb(about)
        AND public.is_valid_stats_jsonb(stats)
        AND public.is_valid_seo_jsonb(seo)
      ) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'settings_asset_urls') THEN
    ALTER TABLE public.settings
      ADD CONSTRAINT settings_asset_urls CHECK (
        public.is_allowed_public_asset_url(logo_url)
        AND public.is_allowed_public_asset_url(banner_url)
      ) NOT VALID;
  END IF;
END $$;

DO $$
DECLARE
  con_name text;
  constraints text[] := ARRAY[
    'settings_fee_range',
    'settings_max_events_range',
    'settings_identity_text',
    'settings_dates_bounds',
    'settings_contact_format',
    'settings_jsonb_shapes',
    'settings_asset_urls'
  ];
BEGIN
  FOREACH con_name IN ARRAY constraints LOOP
    BEGIN
      EXECUTE format('ALTER TABLE public.settings VALIDATE CONSTRAINT %I', con_name);
    EXCEPTION WHEN check_violation THEN
      RAISE NOTICE 'Skipped VALIDATE on settings constraint % due to existing dev row', con_name;
    END;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Safe public settings projection view (no deprecated/internal fields)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.site_settings_public
WITH (security_invoker = false)
AS
SELECT
  s.id,
  s.event_name,
  s.event_edition,
  s.tagline,
  s.hero_eyebrow,
  s.college_name,
  s.college_short_name,
  s.event_start,
  s.event_end,
  s.venue,
  s.address,
  s.contact_phone,
  s.contact_email,
  s.whatsapp,
  s.social,
  s.about,
  s.stats,
  s.logo_url,
  s.banner_url,
  s.seo,
  s.fee_amount,
  s.max_events,
  s.registrations_open,
  s.announcement,
  s.site_version,
  s.updated_at
FROM public.settings s
WHERE s.id = 1;

REVOKE ALL ON public.site_settings_public FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.site_settings_public TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Public FAQs table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.faqs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question text NOT NULL CHECK (
    char_length(trim(question)) BETWEEN 3 AND 200
    AND NOT public.has_unsafe_text_chars(question, false)
  ),
  answer text NOT NULL CHECK (
    char_length(trim(answer)) BETWEEN 3 AND 1500
    AND NOT public.has_unsafe_text_chars(answer, true)
  ),
  sort_order int NOT NULL DEFAULT 100 CHECK (sort_order BETWEEN 0 AND 10000),
  is_active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_faqs_active_sort
  ON public.faqs (is_active, sort_order, created_at);

REVOKE ALL ON TABLE public.faqs FROM PUBLIC;
GRANT SELECT ON TABLE public.faqs TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.faqs TO authenticated;
GRANT ALL ON TABLE public.faqs TO service_role;
ALTER TABLE public.faqs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "faqs public read" ON public.faqs;
CREATE POLICY "faqs public read"
  ON public.faqs
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true OR public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "faqs admin manage" ON public.faqs;
CREATE POLICY "faqs admin manage"
  ON public.faqs
  FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- ---------------------------------------------------------------------------
-- 5. Optimistic concurrency & updated_at triggers for settings and faqs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.before_update_settings_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.site_version := OLD.site_version + 1;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS trg_settings_before_update ON public.settings;
CREATE TRIGGER trg_settings_before_update
  BEFORE UPDATE ON public.settings
  FOR EACH ROW
  EXECUTE FUNCTION public.before_update_settings_guard();

CREATE OR REPLACE FUNCTION public.before_update_faq_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS trg_faqs_before_update ON public.faqs;
CREATE TRIGGER trg_faqs_before_update
  BEFORE UPDATE ON public.faqs
  FOR EACH ROW
  EXECUTE FUNCTION public.before_update_faq_guard();
