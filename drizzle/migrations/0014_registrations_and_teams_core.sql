-- Phase 3: Registrations core, event prefixes, atomic counters, pass tokens, team invariants & seats_left

-- ---------------------------------------------------------------------------
-- 1. Cryptographic opaque token & verify-code generators (no 0/O/1/I/L ambiguity)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_opaque_token(
  _prefix text DEFAULT '',
  _len int DEFAULT 24
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
  alphabet_len constant int := 54;
  max_unbiased constant int := 216; -- 54 * 4 rejects modulo bias
  rand_bytes bytea;
  byte_val int;
  idx int;
  body text := '';
BEGIN
  IF _len < 16 OR _len > 64 THEN
    RAISE EXCEPTION 'Token length must be between 16 and 64';
  END IF;

  WHILE char_length(body) < _len LOOP
    rand_bytes := extensions.gen_random_bytes(32);
    FOR idx IN 0..31 LOOP
      EXIT WHEN char_length(body) = _len;
      byte_val := get_byte(rand_bytes, idx);
      IF byte_val < max_unbiased THEN
        body := body || substr(alphabet, (byte_val % alphabet_len) + 1, 1);
      END IF;
    END LOOP;
  END LOOP;

  RETURN COALESCE(_prefix, '') || body;
END
$$;

REVOKE ALL ON FUNCTION public.generate_opaque_token(text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_opaque_token(text, int) TO service_role;

CREATE OR REPLACE FUNCTION public.generate_verify_code(_len int DEFAULT 10)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  alphabet_len constant int := 31;
  max_unbiased constant int := 248; -- 31 * 8
  rand_bytes bytea;
  byte_val int;
  idx int;
  body text := '';
BEGIN
  IF _len < 6 OR _len > 24 THEN
    RAISE EXCEPTION 'Verify code length must be between 6 and 24';
  END IF;

  WHILE char_length(body) < _len LOOP
    rand_bytes := extensions.gen_random_bytes(16);
    FOR idx IN 0..15 LOOP
      EXIT WHEN char_length(body) = _len;
      byte_val := get_byte(rand_bytes, idx);
      IF byte_val < max_unbiased THEN
        body := body || substr(alphabet, (byte_val % alphabet_len) + 1, 1);
      END IF;
    END LOOP;
  END LOOP;

  RETURN body;
END
$$;

REVOKE ALL ON FUNCTION public.generate_verify_code(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_verify_code(int) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Extend public.events with code_prefix, check-in window & contact flag
-- ---------------------------------------------------------------------------
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS code_prefix text NULL,
  ADD COLUMN IF NOT EXISTS checkin_opens_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS checkin_closes_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS coordinator_can_see_contact boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.pick_unique_event_prefix(_slug text, _title text, _exclude_id uuid DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  letters_title text;
  letters_slug text;
  base_cand text;
  cand text;
  c1 char;
  c2 char;
BEGIN
  letters_title := upper(regexp_replace(COALESCE(_title, ''), '[^A-Za-z]', '', 'g'));
  letters_slug := upper(regexp_replace(COALESCE(_slug, ''), '[^A-Za-z]', '', 'g'));

  base_cand := left(COALESCE(NULLIF(letters_slug, ''), NULLIF(letters_title, ''), 'EV'), 3);
  IF char_length(base_cand) < 2 THEN
    base_cand := rpad(base_cand, 2, 'X');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.events e
    WHERE e.code_prefix = base_cand AND (_exclude_id IS NULL OR e.id <> _exclude_id)
  ) THEN
    RETURN base_cand;
  END IF;

  cand := left(COALESCE(NULLIF(letters_slug, ''), letters_title, 'EVNT'), 4);
  IF char_length(cand) >= 2 AND NOT EXISTS (
    SELECT 1 FROM public.events e
    WHERE e.code_prefix = cand AND (_exclude_id IS NULL OR e.id <> _exclude_id)
  ) THEN
    RETURN cand;
  END IF;

  FOR i IN 65..90 LOOP
    c1 := chr(i);
    cand := left(base_cand, 3) || c1;
    IF char_length(cand) BETWEEN 2 AND 4 AND NOT EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.code_prefix = cand AND (_exclude_id IS NULL OR e.id <> _exclude_id)
    ) THEN
      RETURN cand;
    END IF;
  END LOOP;

  FOR i IN 65..90 LOOP
    FOR j IN 65..90 LOOP
      c1 := chr(i);
      c2 := chr(j);
      cand := left(base_cand, 2) || c1 || c2;
      IF NOT EXISTS (
        SELECT 1 FROM public.events e
        WHERE e.code_prefix = cand AND (_exclude_id IS NULL OR e.id <> _exclude_id)
      ) THEN
        RETURN cand;
      END IF;
    END LOOP;
  END LOOP;

  RAISE EXCEPTION 'Exhausted event code_prefix space';
END
$$;

REVOKE ALL ON FUNCTION public.pick_unique_event_prefix(text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pick_unique_event_prefix(text, text, uuid) TO service_role;

-- Backfill code_prefix deterministically for all existing events (flagged in docs for owner review)
DO $$
DECLARE
  ev_rec record;
  chosen text;
BEGIN
  FOR ev_rec IN
    SELECT id, slug, title FROM public.events WHERE code_prefix IS NULL ORDER BY sort_order, slug
  LOOP
    chosen := public.pick_unique_event_prefix(ev_rec.slug, ev_rec.title, ev_rec.id);
    UPDATE public.events SET code_prefix = chosen WHERE id = ev_rec.id;
  END LOOP;
END $$;

DO $$
BEGIN
  ALTER TABLE public.events ALTER COLUMN code_prefix SET NOT NULL;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'events_code_prefix_format') THEN
    ALTER TABLE public.events
      ADD CONSTRAINT events_code_prefix_format CHECK (code_prefix ~ '^[A-Z]{2,4}$');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'events_code_prefix_key') THEN
    ALTER TABLE public.events
      ADD CONSTRAINT events_code_prefix_key UNIQUE (code_prefix);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'events_checkin_window_bounds') THEN
    ALTER TABLE public.events
      ADD CONSTRAINT events_checkin_window_bounds CHECK (
        checkin_closes_at IS NULL OR checkin_opens_at IS NULL OR checkin_closes_at >= checkin_opens_at
      );
  END IF;
END $$;

-- Auto-populate code_prefix when Events CMS creates an event without specifying one
CREATE OR REPLACE FUNCTION public.before_insert_event_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.code_prefix IS NULL OR trim(NEW.code_prefix) = '' THEN
    NEW.code_prefix := public.pick_unique_event_prefix(NEW.slug, NEW.title, NULL);
  ELSE
    NEW.code_prefix := upper(trim(NEW.code_prefix));
  END IF;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.before_insert_event_defaults() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_events_before_insert_defaults ON public.events;
CREATE TRIGGER trg_events_before_insert_defaults
  BEFORE INSERT ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.before_insert_event_defaults();

-- ---------------------------------------------------------------------------
-- 3. Atomic registration counters & code generator (e.g. HAC-3-0001)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.registration_counters (
  event_id uuid PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE,
  last_value int NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.registration_counters FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.registration_counters TO service_role;
ALTER TABLE public.registration_counters ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.next_registration_code(_event uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prefix text;
  v_edition int;
  v_seq int;
BEGIN
  SELECT code_prefix INTO v_prefix FROM public.events WHERE id = _event;
  IF v_prefix IS NULL THEN
    RAISE EXCEPTION 'Event not found for registration code';
  END IF;

  SELECT COALESCE(event_edition, 3) INTO v_edition FROM public.settings WHERE id = 1;
  v_edition := COALESCE(v_edition, 3);

  INSERT INTO public.registration_counters (event_id, last_value, updated_at)
  VALUES (_event, 1, now())
  ON CONFLICT (event_id)
  DO UPDATE SET last_value = public.registration_counters.last_value + 1, updated_at = now()
  RETURNING last_value INTO v_seq;

  RETURN v_prefix || '-' || v_edition::text || '-' || lpad(v_seq::text, 4, '0');
END
$$;

REVOKE ALL ON FUNCTION public.next_registration_code(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_registration_code(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Extend public.teams & team validation helpers
-- ---------------------------------------------------------------------------
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS event_id uuid NULL REFERENCES public.events(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'forming',
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS version int NOT NULL DEFAULT 1;

UPDATE public.teams t
SET event_id = e.id
FROM public.events e
WHERE t.event_id IS NULL AND e.slug = t.event_slug;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.teams WHERE event_id IS NULL) THEN
    ALTER TABLE public.teams ALTER COLUMN event_id SET NOT NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'teams_status_allowed') THEN
    ALTER TABLE public.teams
      ADD CONSTRAINT teams_status_allowed CHECK (status IN ('forming', 'confirmed', 'disbanded'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_teams_event_id_status ON public.teams (event_id, status);
CREATE INDEX IF NOT EXISTS idx_teams_leader_id ON public.teams (leader_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_teams_active_event_name
  ON public.teams (event_id, lower(trim(name)))
  WHERE status <> 'disbanded';

CREATE OR REPLACE FUNCTION public.before_write_team_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ev record;
BEGIN
  IF NEW.event_id IS NULL AND NEW.event_slug IS NOT NULL THEN
    SELECT id, slug INTO ev FROM public.events WHERE slug = NEW.event_slug;
  ELSIF NEW.event_id IS NOT NULL THEN
    SELECT id, slug INTO ev FROM public.events WHERE id = NEW.event_id;
  END IF;

  IF ev.id IS NULL THEN
    RAISE EXCEPTION 'Invalid event reference for team';
  END IF;
  IF NEW.event_slug IS NOT NULL AND NEW.event_slug <> ev.slug THEN
    RAISE EXCEPTION 'Team event_id and event_slug mismatch';
  END IF;

  NEW.event_id := ev.id;
  NEW.event_slug := ev.slug;
  NEW.name := trim(NEW.name);
  IF char_length(NEW.name) < 2 OR char_length(NEW.name) > 50 OR public.has_unsafe_text_chars(NEW.name, false) THEN
    RAISE EXCEPTION 'Team name must be 2-50 plain-text characters';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
    NEW.version := OLD.version + 1;
    IF NEW.status = 'confirmed' AND OLD.status <> 'confirmed' THEN
      NEW.confirmed_at := COALESCE(NEW.confirmed_at, now());
    END IF;
  END IF;

  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.before_write_team_sync() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_teams_before_write_sync ON public.teams;
CREATE TRIGGER trg_teams_before_write_sync
  BEFORE INSERT OR UPDATE ON public.teams
  FOR EACH ROW EXECUTE FUNCTION public.before_write_team_sync();

-- ---------------------------------------------------------------------------
-- 5. Extend public.event_registrations (keep existing columns & FKs compatible)
-- ---------------------------------------------------------------------------
ALTER TABLE public.event_registrations
  ADD COLUMN IF NOT EXISTS event_id uuid NULL REFERENCES public.events(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS registration_code text NULL,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'confirmed',
  ADD COLUMN IF NOT EXISTS pass_token text NULL,
  ADD COLUMN IF NOT EXISTS event_title_snapshot text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS fee_paise_snapshot int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS checkout_id uuid NULL,
  ADD COLUMN IF NOT EXISTS payment_id uuid NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS cancelled_reason text NULL,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL;

-- Drop rigid all-status unique constraint in favor of partial active unique index
ALTER TABLE public.event_registrations
  DROP CONSTRAINT IF EXISTS event_registrations_user_id_event_slug_key;

-- Backfill existing registration rows cleanly
DO $$
DECLARE
  r_rec record;
  ev_rec record;
  v_code text;
  v_tok text;
  v_backfilled int := 0;
BEGIN
  FOR r_rec IN
    SELECT id, user_id, event_slug, event_id, registration_code, pass_token, event_title_snapshot, created_by
    FROM public.event_registrations
    ORDER BY created_at, id
  LOOP
    SELECT id, title, fee_amount INTO ev_rec FROM public.events WHERE slug = r_rec.event_slug;
    IF ev_rec.id IS NULL THEN
      RAISE EXCEPTION 'Orphan registration % references unknown event_slug %', r_rec.id, r_rec.event_slug;
    END IF;

    v_code := COALESCE(r_rec.registration_code, public.next_registration_code(ev_rec.id));
    v_tok := COALESCE(r_rec.pass_token, public.generate_opaque_token('TKP-', 24));

    UPDATE public.event_registrations
    SET
      event_id = COALESCE(event_id, ev_rec.id),
      registration_code = v_code,
      pass_token = v_tok,
      event_title_snapshot = CASE WHEN event_title_snapshot = '' THEN ev_rec.title ELSE event_title_snapshot END,
      fee_paise_snapshot = CASE WHEN fee_paise_snapshot = 0 THEN COALESCE(ev_rec.fee_amount, 0) * 100 ELSE fee_paise_snapshot END,
      created_by = COALESCE(created_by, r_rec.user_id)
    WHERE id = r_rec.id;

    v_backfilled := v_backfilled + 1;
  END LOOP;

  RAISE NOTICE 'Backfilled % existing event_registrations rows cleanly.', v_backfilled;
END $$;

DO $$
BEGIN
  ALTER TABLE public.event_registrations
    ALTER COLUMN event_id SET NOT NULL,
    ALTER COLUMN registration_code SET NOT NULL,
    ALTER COLUMN pass_token SET NOT NULL;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_registrations_status_allowed') THEN
    ALTER TABLE public.event_registrations
      ADD CONSTRAINT event_registrations_status_allowed CHECK (status IN ('confirmed', 'cancelled', 'waitlisted'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_registrations_code_key') THEN
    ALTER TABLE public.event_registrations
      ADD CONSTRAINT event_registrations_code_key UNIQUE (registration_code);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_registrations_pass_token_key') THEN
    ALTER TABLE public.event_registrations
      ADD CONSTRAINT event_registrations_pass_token_key UNIQUE (pass_token);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_registrations_pass_token_len') THEN
    ALTER TABLE public.event_registrations
      ADD CONSTRAINT event_registrations_pass_token_len CHECK (
        char_length(pass_token) >= 20 AND NOT public.has_unsafe_text_chars(pass_token, false)
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_registrations_fee_nonneg') THEN
    ALTER TABLE public.event_registrations
      ADD CONSTRAINT event_registrations_fee_nonneg CHECK (fee_paise_snapshot >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_registrations_snapshot_safe') THEN
    ALTER TABLE public.event_registrations
      ADD CONSTRAINT event_registrations_snapshot_safe CHECK (
        char_length(event_title_snapshot) <= 120
        AND NOT public.has_unsafe_text_chars(event_title_snapshot, false)
        AND (cancelled_reason IS NULL OR (char_length(cancelled_reason) <= 300 AND NOT public.has_unsafe_text_chars(cancelled_reason, false)))
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_event_registrations_active_user_event
  ON public.event_registrations (user_id, event_id)
  WHERE status <> 'cancelled';
CREATE UNIQUE INDEX IF NOT EXISTS uq_event_registrations_active_user_slug
  ON public.event_registrations (user_id, event_slug)
  WHERE status <> 'cancelled';
CREATE INDEX IF NOT EXISTS idx_event_registrations_event_status
  ON public.event_registrations (event_id, status);
CREATE INDEX IF NOT EXISTS idx_event_registrations_user_status
  ON public.event_registrations (user_id, status);
CREATE INDEX IF NOT EXISTS idx_event_registrations_team_id
  ON public.event_registrations (team_id);
CREATE INDEX IF NOT EXISTS idx_event_registrations_checkout_id
  ON public.event_registrations (checkout_id);
CREATE INDEX IF NOT EXISTS idx_event_registrations_payment_id
  ON public.event_registrations (payment_id);

-- Sync trigger keeps event_id <-> event_slug consistent, checks team event/size, assigns codes/tokens
CREATE OR REPLACE FUNCTION public.before_write_registration_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ev record;
  tm record;
  member_cnt int;
BEGIN
  IF NEW.event_id IS NULL AND NEW.event_slug IS NOT NULL THEN
    SELECT id, slug, title, fee_amount, is_team, max_team INTO ev FROM public.events WHERE slug = NEW.event_slug;
  ELSIF NEW.event_id IS NOT NULL THEN
    SELECT id, slug, title, fee_amount, is_team, max_team INTO ev FROM public.events WHERE id = NEW.event_id;
  END IF;

  IF ev.id IS NULL THEN
    RAISE EXCEPTION 'Invalid event reference for registration';
  END IF;
  IF NEW.event_slug IS NOT NULL AND NEW.event_slug <> ev.slug THEN
    RAISE EXCEPTION 'Registration event_id and event_slug mismatch';
  END IF;

  NEW.event_id := ev.id;
  NEW.event_slug := ev.slug;

  IF NEW.team_id IS NOT NULL AND NEW.status <> 'cancelled' THEN
    SELECT id, event_id, status INTO tm FROM public.teams WHERE id = NEW.team_id FOR UPDATE;
    IF NOT FOUND OR tm.event_id <> NEW.event_id OR tm.status = 'disbanded' THEN
      RAISE EXCEPTION 'Team does not belong to this event or is disbanded';
    END IF;

    IF TG_OP = 'INSERT' OR OLD.team_id IS DISTINCT FROM NEW.team_id OR OLD.status = 'cancelled' THEN
      SELECT count(*)::int INTO member_cnt
      FROM public.event_registrations r
      WHERE r.team_id = NEW.team_id AND r.status <> 'cancelled' AND r.id <> NEW.id;
      IF member_cnt >= ev.max_team THEN
        RAISE EXCEPTION 'Team has reached maximum size of %', ev.max_team;
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.registration_code IS NULL OR trim(NEW.registration_code) = '' THEN
      NEW.registration_code := public.next_registration_code(NEW.event_id);
    END IF;
    IF NEW.pass_token IS NULL OR trim(NEW.pass_token) = '' THEN
      NEW.pass_token := public.generate_opaque_token('TKP-', 24);
    END IF;
    IF NEW.event_title_snapshot IS NULL OR NEW.event_title_snapshot = '' THEN
      NEW.event_title_snapshot := left(ev.title, 120);
    END IF;
    IF NEW.fee_paise_snapshot IS NULL THEN
      NEW.fee_paise_snapshot := COALESCE(ev.fee_amount, 0) * 100;
    END IF;
    NEW.created_by := COALESCE(NEW.created_by, (SELECT auth.uid()), NEW.user_id);
  ELSIF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    NEW.cancelled_at := COALESCE(NEW.cancelled_at, now());
    NEW.cancelled_by := COALESCE(NEW.cancelled_by, (SELECT auth.uid()));
  END IF;

  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.before_write_registration_sync() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_event_registrations_before_write ON public.event_registrations;
CREATE TRIGGER trg_event_registrations_before_write
  BEFORE INSERT OR UPDATE ON public.event_registrations
  FOR EACH ROW EXECUTE FUNCTION public.before_write_registration_sync();

-- ---------------------------------------------------------------------------
-- 6. Team size validator + team confirmation helper
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.team_size_ok(_team uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(EXISTS (
    SELECT 1
    FROM public.teams t
    JOIN public.events e ON e.id = t.event_id
    WHERE t.id = _team
      AND t.status <> 'disbanded'
      AND (
        SELECT count(*)::int
        FROM public.event_registrations r
        WHERE r.team_id = t.id
          AND r.status = 'confirmed'
      ) BETWEEN e.min_team AND e.max_team
  ), false);
$$;

REVOKE ALL ON FUNCTION public.team_size_ok(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.team_size_ok(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.confirm_team(_team uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  t_rec record;
  ev_rec record;
  v_cnt int;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;

  SELECT * INTO t_rec FROM public.teams WHERE id = _team FOR UPDATE;
  IF NOT FOUND OR t_rec.status = 'disbanded' THEN
    RAISE EXCEPTION 'Team not found';
  END IF;

  IF t_rec.leader_id <> v_uid AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only team leader or admin can confirm team';
  END IF;

  SELECT min_team, max_team INTO ev_rec FROM public.events WHERE id = t_rec.event_id FOR UPDATE;
  SELECT count(*)::int INTO v_cnt FROM public.event_registrations WHERE team_id = _team AND status = 'confirmed';
  IF v_cnt < ev_rec.min_team OR v_cnt > ev_rec.max_team THEN
    RAISE EXCEPTION 'Team size (%) must be between % and %', v_cnt, ev_rec.min_team, ev_rec.max_team;
  END IF;

  UPDATE public.teams
  SET status = 'confirmed',
      confirmed_at = COALESCE(confirmed_at, now())
  WHERE id = _team;
END
$$;

REVOKE ALL ON FUNCTION public.confirm_team(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_team(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Live seats_left(event_id) + updated events_public (preserving columns!)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seats_left(_event uuid)
RETURNS int
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN e.seats_total IS NULL THEN NULL
    ELSE GREATEST(
      0,
      e.seats_total - COALESCE((
        SELECT count(*)::int
        FROM public.event_registrations r
        WHERE r.event_id = e.id
          AND r.status = 'confirmed'
      ), 0)
    )
  END
  FROM public.events e
  WHERE e.id = _event;
$$;

REVOKE ALL ON FUNCTION public.seats_left(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.seats_left(uuid) TO anon, authenticated, service_role;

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
  public.seats_left(e.id) AS seats_left,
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
-- 8. Keep legacy join / leave / team RPCs filtering confirmed status cleanly
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_can_join(_user uuid, _event text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ev record;
  s record;
  p_rec record;
  user_cnt int;
  v_seats_left int;
BEGIN
  IF _event IS NULL
     OR char_length(_event) NOT BETWEEN 2 AND 60
     OR _event !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'Invalid event identifier';
  END IF;

  SELECT id, slug, status, seats_total, registration_deadline
  INTO ev
  FROM public.events
  WHERE slug = _event AND status = 'published'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found or not open';
  END IF;

  SELECT registrations_open, max_events INTO s FROM public.settings WHERE id = 1;
  IF NOT FOUND OR NOT COALESCE(s.registrations_open, false) THEN
    RAISE EXCEPTION 'Registrations are closed';
  END IF;

  IF ev.registration_deadline IS NOT NULL AND now() >= ev.registration_deadline THEN
    RAISE EXCEPTION 'Registration deadline has passed';
  END IF;

  SELECT payment_status, profile_completed INTO p_rec
  FROM public.participants
  WHERE user_id = _user
  FOR UPDATE;

  IF NOT FOUND OR NOT COALESCE(p_rec.profile_completed, false) THEN
    RAISE EXCEPTION 'Complete your profile first';
  END IF;

  IF p_rec.payment_status IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'Registration fee not paid yet';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.event_registrations r
    WHERE r.user_id = _user AND r.event_id = ev.id AND r.status <> 'cancelled'
  ) THEN
    RAISE EXCEPTION 'Already registered for this event';
  END IF;

  SELECT count(*)::int INTO user_cnt
  FROM public.event_registrations r
  WHERE r.user_id = _user AND r.status <> 'cancelled';

  IF user_cnt >= s.max_events THEN
    RAISE EXCEPTION 'You can join at most % events', s.max_events;
  END IF;

  IF ev.seats_total IS NOT NULL THEN
    v_seats_left := public.seats_left(ev.id);
    IF COALESCE(v_seats_left, 0) <= 0 THEN
      RAISE EXCEPTION 'Event is full';
    END IF;
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.check_can_join(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.leave_event(_event text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  r_rec record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF _event IS NULL OR char_length(_event) NOT BETWEEN 2 AND 60 OR _event !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RETURN;
  END IF;

  SELECT id, team_id, payment_id INTO r_rec
  FROM public.event_registrations
  WHERE user_id = v_uid AND event_slug = _event AND status <> 'cancelled'
  FOR UPDATE;

  IF NOT FOUND THEN RETURN; END IF;

  IF r_rec.team_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.teams WHERE id = r_rec.team_id AND leader_id = v_uid
  ) THEN
    DELETE FROM public.teams WHERE id = r_rec.team_id;
  END IF;

  IF r_rec.payment_id IS NOT NULL THEN
    UPDATE public.event_registrations
    SET status = 'cancelled',
        team_id = NULL,
        cancelled_at = now(),
        cancelled_by = v_uid,
        cancelled_reason = 'Participant left event'
    WHERE id = r_rec.id;
  ELSE
    DELETE FROM public.event_registrations WHERE id = r_rec.id;
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.leave_event(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_event(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.team_roster(_team uuid)
RETURNS TABLE (participant_code text, full_name text, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p.participant_code, p.full_name, 'member'::text
  FROM public.event_registrations r
  JOIN public.participants p ON p.user_id = r.user_id
  WHERE r.team_id = _team
    AND r.status <> 'cancelled'
    AND (public.is_team_member(_team, (SELECT auth.uid())) OR public.is_admin())
  UNION ALL
  SELECT p.participant_code, p.full_name, i.status
  FROM public.team_invites i
  JOIN public.participants p ON p.user_id = i.invitee_id
  WHERE i.team_id = _team
    AND i.status = 'pending'
    AND (public.is_team_member(_team, (SELECT auth.uid())) OR public.is_admin());
$$;

REVOKE ALL ON FUNCTION public.team_roster(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.team_roster(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.invite_member(_team uuid, _code text, _max int)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_id uuid := (SELECT auth.uid());
  target uuid;
  ev_id uuid;
  ev_max int;
  size int;
BEGIN
  IF caller_id IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  PERFORM public.check_rate_limit('invite:' || caller_id::text, 20, 600);

  SELECT t.event_id, e.max_team INTO ev_id, ev_max
  FROM public.teams t
  JOIN public.events e ON e.id = t.event_id
  WHERE t.id = _team AND t.leader_id = caller_id AND t.status <> 'disbanded';

  IF ev_id IS NULL THEN RAISE EXCEPTION 'Only the team leader can invite'; END IF;

  SELECT user_id INTO target
  FROM public.participants
  WHERE upper(participant_code) = upper(trim(COALESCE(_code, '')));

  IF target IS NULL THEN
    RAISE EXCEPTION 'Could not send the invite. Check the participant ID.';
  END IF;
  IF target = caller_id THEN
    RAISE EXCEPTION 'You are already in this team';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.event_registrations
    WHERE user_id = target AND event_id = ev_id AND status <> 'cancelled' AND team_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Could not send the invite. Check the participant ID.';
  END IF;

  SELECT (SELECT count(*) FROM public.event_registrations WHERE team_id = _team AND status <> 'cancelled')
       + (SELECT count(*) FROM public.team_invites WHERE team_id = _team AND status = 'pending')
  INTO size;

  IF LEAST(COALESCE(NULLIF(_max, 0), ev_max), ev_max, 10) <= size THEN
    RAISE EXCEPTION 'Team is full';
  END IF;

  INSERT INTO public.team_invites (team_id, invitee_id)
  VALUES (_team, target)
  ON CONFLICT (team_id, invitee_id) DO UPDATE SET status = 'pending';
END
$$;

REVOKE ALL ON FUNCTION public.invite_member(uuid, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invite_member(uuid, text, int) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_team_member(_team uuid, _user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.event_registrations
    WHERE team_id = _team AND user_id = _user AND status <> 'cancelled'
  ) OR EXISTS (
    SELECT 1 FROM public.team_invites
    WHERE team_id = _team AND invitee_id = _user
  );
$$;

CREATE OR REPLACE FUNCTION public.create_team(_event text, _name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  tid uuid;
  reg record;
  ev_id uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF _event IS NULL OR char_length(_event) NOT BETWEEN 2 AND 60 OR _event !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'Invalid event';
  END IF;
  IF _name IS NULL OR char_length(trim(_name)) < 2 OR char_length(trim(_name)) > 50 OR public.has_unsafe_text_chars(trim(_name), false) THEN
    RAISE EXCEPTION 'Team name must be 2-50 characters';
  END IF;

  SELECT * INTO reg FROM public.event_registrations
  WHERE user_id = v_uid AND event_slug = _event AND status <> 'cancelled';

  IF reg IS NULL THEN
    PERFORM public.check_can_join(v_uid, _event);
  ELSE
    SELECT id INTO ev_id FROM public.events WHERE slug = _event AND status = 'published';
    IF ev_id IS NULL THEN RAISE EXCEPTION 'Event not found or not open'; END IF;
    IF reg.team_id IS NOT NULL THEN RAISE EXCEPTION 'You are already in a team for this event'; END IF;
  END IF;

  INSERT INTO public.teams (event_slug, name, leader_id)
  VALUES (_event, trim(_name), v_uid)
  RETURNING id INTO tid;

  IF reg IS NULL THEN
    INSERT INTO public.event_registrations (user_id, event_slug, team_id)
    VALUES (v_uid, _event, tid);
  ELSE
    UPDATE public.event_registrations SET team_id = tid WHERE id = reg.id;
  END IF;

  RETURN tid;
END
$$;

REVOKE ALL ON FUNCTION public.create_team(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_team(text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.respond_invite(_invite uuid, _accept boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  inv record;
  ev text;
  reg record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  SELECT * INTO inv
  FROM public.team_invites
  WHERE id = _invite AND invitee_id = v_uid AND status = 'pending'
  FOR UPDATE;

  IF inv IS NULL THEN RAISE EXCEPTION 'Invite not found'; END IF;

  IF NOT _accept THEN
    UPDATE public.team_invites SET status = 'declined' WHERE id = _invite;
    RETURN;
  END IF;

  SELECT event_slug INTO ev FROM public.teams WHERE id = inv.team_id AND status <> 'disbanded';
  IF ev IS NULL THEN RAISE EXCEPTION 'Team no longer active'; END IF;

  SELECT * INTO reg FROM public.event_registrations
  WHERE user_id = v_uid AND event_slug = ev AND status <> 'cancelled';

  IF reg IS NULL THEN
    PERFORM public.check_can_join(v_uid, ev);
    INSERT INTO public.event_registrations (user_id, event_slug, team_id)
    VALUES (v_uid, ev, inv.team_id);
  ELSIF NOT EXISTS (SELECT 1 FROM public.events WHERE slug = ev AND status = 'published') THEN
    RAISE EXCEPTION 'Event not found or not open';
  ELSIF reg.team_id IS NOT NULL THEN
    RAISE EXCEPTION 'You are already in a team for this event';
  ELSE
    UPDATE public.event_registrations SET team_id = inv.team_id WHERE id = reg.id;
  END IF;

  UPDATE public.team_invites SET status = 'accepted' WHERE id = _invite;
END
$$;

REVOKE ALL ON FUNCTION public.respond_invite(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_invite(uuid, boolean) TO authenticated, service_role;

