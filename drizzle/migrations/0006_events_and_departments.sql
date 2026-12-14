-- Day 4: Departments, Events table, constraints, triggers, RLS, public view, and FK links

-- ---------------------------------------------------------------------------
-- 1. Text, rules array, and asset URL safety helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_unsafe_text_chars(
  _val text,
  _allow_newlines boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  cleaned text;
BEGIN
  IF _val IS NULL THEN
    RETURN false;
  END IF;

  -- Reject invisible zero-width formatting characters (ZWSP, ZWNJ, ZWJ, BOM)
  IF translate(_val, chr(8203) || chr(8204) || chr(8205) || chr(65279), '') <> _val THEN
    RETURN true;
  END IF;

  cleaned := CASE
    WHEN _allow_newlines THEN replace(replace(_val, chr(10), ''), chr(13), '')
    ELSE _val
  END;

  RETURN cleaned ~ '[[:cntrl:]<>]';
END
$$;

CREATE OR REPLACE FUNCTION public.is_valid_event_rules(_rules text[])
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  IF _rules IS NULL THEN
    RETURN true;
  END IF;
  IF array_ndims(_rules) > 1 OR cardinality(_rules) > 20 THEN
    RETURN false;
  END IF;
  RETURN NOT EXISTS (
    SELECT 1
    FROM unnest(_rules) AS rule_item
    WHERE rule_item IS NULL
       OR char_length(trim(rule_item)) = 0
       OR char_length(rule_item) > 200
       OR public.has_unsafe_text_chars(rule_item, false)
  );
END
$$;

-- Restricts stored image/brand URLs to relative repo paths ('/...') without traversal
-- or the project's public Supabase storage prefix ('public-assets/').
CREATE OR REPLACE FUNCTION public.is_allowed_public_asset_url(_url text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  configured_prefix text;
  rel_suffix text;
BEGIN
  IF _url IS NULL THEN
    RETURN true;
  END IF;
  IF _url = '' OR position('..' in _url) > 0 OR position('\' in _url) > 0 THEN
    RETURN false;
  END IF;
  IF public.has_unsafe_text_chars(_url, false) OR _url ~ '\s' THEN
    RETURN false;
  END IF;

  IF _url ~ '^/[a-zA-Z0-9][a-zA-Z0-9._/-]*$' AND _url !~ '//' THEN
    RETURN _url !~ '[?#]';
  END IF;

  configured_prefix := NULLIF(trim(COALESCE(current_setting('app.public_assets_prefix', true), '')), '');
  IF configured_prefix IS NOT NULL THEN
    IF NOT starts_with(_url, configured_prefix) THEN
      RETURN false;
    END IF;
    rel_suffix := substr(_url, char_length(configured_prefix) + 1);
    RETURN lower(rel_suffix) ~ '^(events|site)/[0-9a-f-]{8,64}\.(webp|jpg|jpeg|png)$';
  END IF;

  RETURN _url ~ '^https://[a-z0-9][a-z0-9-]*\.(supabase\.co|lovable\.cloud)/storage/v1/object/public/public-assets/(events|site)/[0-9a-f-]{8,64}\.(webp|jpg|jpeg|png)$';
END
$$;

-- ---------------------------------------------------------------------------
-- 2. Event departments lookup table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.event_departments (
  name text PRIMARY KEY CHECK (
    char_length(trim(name)) BETWEEN 2 AND 60
    AND NOT public.has_unsafe_text_chars(name, false)
  ),
  sort_order int NOT NULL DEFAULT 100 CHECK (sort_order BETWEEN 0 AND 10000),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.event_departments (name, sort_order, is_active) VALUES
  ('Flagship', 10, true),
  ('CSE / AI & ML / BCA / MCA', 20, true),
  ('ECE / EC & EN', 30, true),
  ('Mechanical', 40, true),
  ('Biotechnology', 50, true),
  ('Open / Common', 60, true)
ON CONFLICT (name) DO NOTHING;

REVOKE ALL ON TABLE public.event_departments FROM PUBLIC;
GRANT SELECT ON TABLE public.event_departments TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.event_departments TO authenticated;
GRANT ALL ON TABLE public.event_departments TO service_role;
ALTER TABLE public.event_departments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "departments public read" ON public.event_departments;
CREATE POLICY "departments public read"
  ON public.event_departments
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true OR public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "departments admin manage" ON public.event_departments;
CREATE POLICY "departments admin manage"
  ON public.event_departments
  FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- ---------------------------------------------------------------------------
-- 3. Core events table (base table readable/writable ONLY by admins & service)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (
    slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    AND char_length(slug) BETWEEN 2 AND 60
  ),
  title text NOT NULL CHECK (
    char_length(trim(title)) BETWEEN 2 AND 100
    AND NOT public.has_unsafe_text_chars(title, false)
  ),
  department text NOT NULL REFERENCES public.event_departments(name) ON UPDATE CASCADE ON DELETE RESTRICT,
  type_label text NOT NULL DEFAULT '' CHECK (
    char_length(type_label) <= 60
    AND NOT public.has_unsafe_text_chars(type_label, false)
  ),
  brief text NOT NULL DEFAULT '' CHECK (
    char_length(brief) <= 300
    AND NOT public.has_unsafe_text_chars(brief, false)
  ),
  description text NOT NULL DEFAULT '' CHECK (
    char_length(description) <= 4000
    AND NOT public.has_unsafe_text_chars(description, true)
  ),
  rules text[] NOT NULL DEFAULT '{}'::text[] CHECK (public.is_valid_event_rules(rules)),
  is_team boolean NOT NULL DEFAULT false,
  min_team int NOT NULL DEFAULT 1,
  max_team int NOT NULL DEFAULT 1,
  starts_at timestamptz NULL,
  ends_at timestamptz NULL,
  venue text NOT NULL DEFAULT '' CHECK (
    char_length(venue) <= 120
    AND NOT public.has_unsafe_text_chars(venue, false)
  ),
  image_url text NULL CHECK (public.is_allowed_public_asset_url(image_url)),
  flagship boolean NOT NULL DEFAULT false,
  prize text NULL CHECK (
    prize IS NULL OR (char_length(prize) <= 100 AND NOT public.has_unsafe_text_chars(prize, false))
  ),
  fee_amount int NOT NULL DEFAULT 0 CHECK (fee_amount BETWEEN 0 AND 50000),
  fee_mode text NOT NULL DEFAULT 'per_person' CHECK (fee_mode IN ('per_person', 'per_team')),
  seats_total int NULL CHECK (seats_total IS NULL OR seats_total > 0),
  registration_deadline timestamptz NULL,
  coordinator_name text NULL CHECK (
    coordinator_name IS NULL OR (
      char_length(coordinator_name) <= 80
      AND NOT public.has_unsafe_text_chars(coordinator_name, false)
    )
  ),
  coordinator_phone text NULL CHECK (
    coordinator_phone IS NULL OR coordinator_phone ~ '^[6-9][0-9]{9}$'
  ),
  coordinator_email text NULL CHECK (
    coordinator_email IS NULL OR (
      char_length(coordinator_email) <= 120
      AND coordinator_email ~* '^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$'
      AND NOT public.has_unsafe_text_chars(coordinator_email, false)
    )
  ),
  show_coordinator_contact boolean NOT NULL DEFAULT false,
  admin_notes text NOT NULL DEFAULT '' CHECK (
    char_length(admin_notes) <= 1000
    AND NOT public.has_unsafe_text_chars(admin_notes, true)
  ),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  sort_order int NOT NULL DEFAULT 100,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid DEFAULT auth.uid(),
  updated_by uuid DEFAULT auth.uid(),
  CONSTRAINT events_team_bounds CHECK (
    min_team BETWEEN 1 AND 10
    AND max_team BETWEEN 1 AND 10
    AND max_team >= min_team
    AND (is_team OR (min_team = 1 AND max_team = 1))
  ),
  CONSTRAINT events_time_bounds CHECK (
    ends_at IS NULL OR starts_at IS NULL OR ends_at >= starts_at
  )
);

CREATE INDEX IF NOT EXISTS idx_events_status_sort
  ON public.events (status, sort_order, slug);
CREATE INDEX IF NOT EXISTS idx_events_department
  ON public.events (department);
CREATE INDEX IF NOT EXISTS idx_events_starts_at
  ON public.events (starts_at);

REVOKE ALL ON TABLE public.events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.events TO authenticated;
GRANT ALL ON TABLE public.events TO service_role;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "events admin select" ON public.events;
CREATE POLICY "events admin select"
  ON public.events
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "events admin insert" ON public.events;
CREATE POLICY "events admin insert"
  ON public.events
  FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "events admin update" ON public.events;
CREATE POLICY "events admin update"
  ON public.events
  FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "events admin delete" ON public.events;
CREATE POLICY "events admin delete"
  ON public.events
  FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- ---------------------------------------------------------------------------
-- 4. Triggers: immutable slug, version increment, and safe archive-only delete
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.before_update_event_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.slug IS DISTINCT FROM OLD.slug THEN
    RAISE EXCEPTION 'Event slug is immutable and cannot be changed after creation';
  END IF;
  NEW.updated_at := now();
  NEW.updated_by := COALESCE(auth.uid(), OLD.updated_by);
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS trg_events_before_update ON public.events;
CREATE TRIGGER trg_events_before_update
  BEFORE UPDATE ON public.events
  FOR EACH ROW
  EXECUTE FUNCTION public.before_update_event_guard();

CREATE OR REPLACE FUNCTION public.before_delete_event_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.event_registrations r WHERE r.event_slug = OLD.slug)
     OR EXISTS (SELECT 1 FROM public.teams t WHERE t.event_slug = OLD.slug) THEN
    RAISE EXCEPTION 'Cannot delete event "%" because registrations or teams exist. Archive it instead.', OLD.slug;
  END IF;
  RETURN OLD;
END
$$;

DROP TRIGGER IF EXISTS trg_events_before_delete ON public.events;
CREATE TRIGGER trg_events_before_delete
  BEFORE DELETE ON public.events
  FOR EACH ROW
  EXECUTE FUNCTION public.before_delete_event_guard();

-- ---------------------------------------------------------------------------
-- 5. Public read-only projection view (whitelisted columns only)
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_event_registrations_event_slug
  ON public.event_registrations (event_slug);
CREATE INDEX IF NOT EXISTS idx_teams_event_slug
  ON public.teams (event_slug);

CREATE OR REPLACE VIEW public.events_public
WITH (security_invoker = false)
AS
SELECT
  e.id,
  e.slug,
  e.title,
  e.department,
  e.type_label,
  e.brief,
  e.description,
  e.rules,
  e.is_team,
  e.min_team,
  e.max_team,
  e.starts_at,
  e.ends_at,
  e.venue,
  e.image_url,
  e.flagship,
  e.prize,
  e.fee_amount,
  e.fee_mode,
  e.seats_total,
  CASE
    WHEN e.seats_total IS NULL THEN NULL
    ELSE GREATEST(
      0,
      e.seats_total - COALESCE((
        SELECT count(*)::int
        FROM public.event_registrations r
        WHERE r.event_slug = e.slug
      ), 0)
    )
  END AS seats_left,
  e.registration_deadline,
  e.coordinator_name,
  CASE WHEN e.show_coordinator_contact THEN e.coordinator_phone ELSE NULL END AS coordinator_phone,
  CASE WHEN e.show_coordinator_contact THEN e.coordinator_email ELSE NULL END AS coordinator_email,
  e.sort_order
FROM public.events e
WHERE e.status = 'published';

REVOKE ALL ON public.events_public FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.events_public TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Foreign keys from registrations and teams -> events(slug)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_registrations_event_slug_fkey') THEN
    ALTER TABLE public.event_registrations
      ADD CONSTRAINT event_registrations_event_slug_fkey
      FOREIGN KEY (event_slug) REFERENCES public.events(slug)
      ON UPDATE RESTRICT ON DELETE RESTRICT
      NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'teams_event_slug_fkey') THEN
    ALTER TABLE public.teams
      ADD CONSTRAINT teams_event_slug_fkey
      FOREIGN KEY (event_slug) REFERENCES public.events(slug)
      ON UPDATE RESTRICT ON DELETE RESTRICT
      NOT VALID;
  END IF;
END $$;
