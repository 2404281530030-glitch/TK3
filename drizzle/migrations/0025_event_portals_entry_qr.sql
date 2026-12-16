-- Event Portals, Rotating Entry QR, Entry Verification Desk & Coordinator Contacts
-- Additive migration: safe for existing data (no DROP/TRUNCATE/DELETE on existing data).

-- ---------------------------------------------------------------------------
-- 1. Settings: configurable QR rotation step (300..600s, default 300s)
-- ---------------------------------------------------------------------------
ALTER TABLE public.settings
  ADD COLUMN IF NOT EXISTS entry_qr_step_seconds int NOT NULL DEFAULT 300;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'settings_entry_qr_step_seconds_range'
  ) THEN
    ALTER TABLE public.settings
      ADD CONSTRAINT settings_entry_qr_step_seconds_range
      CHECK (entry_qr_step_seconds BETWEEN 300 AND 600);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Extend coordinators & coordinator_events for desk scanning & public contact
-- ---------------------------------------------------------------------------
ALTER TABLE public.coordinators
  ADD COLUMN IF NOT EXISTS public_contact_phone text NULL,
  ADD COLUMN IF NOT EXISTS show_contact_to_entered boolean NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'coordinators_public_contact_phone_fmt'
  ) THEN
    ALTER TABLE public.coordinators
      ADD CONSTRAINT coordinators_public_contact_phone_fmt
      CHECK (public_contact_phone IS NULL OR public_contact_phone ~ '^[6-9][0-9]{9}$');
  END IF;
END $$;

ALTER TABLE public.coordinator_events
  ADD COLUMN IF NOT EXISTS can_scan_entry boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS entry_approved_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS entry_approved_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS can_see_contact boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- 3. participant_qr_keys (service_role only; holds per-user HMAC secret + rotation)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.participant_qr_keys (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  public_id text NOT NULL UNIQUE CHECK (char_length(public_id) = 12 AND public_id ~ '^[A-Za-z0-9]+$'),
  secret bytea NOT NULL CHECK (octet_length(secret) = 32),
  rotation int NOT NULL DEFAULT 0 CHECK (rotation >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.participant_qr_keys FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.participant_qr_keys TO service_role;
ALTER TABLE public.participant_qr_keys ENABLE ROW LEVEL SECURITY;

-- Backfill keys only for existing paid participants (idempotent INSERT ... ON CONFLICT DO NOTHING)
INSERT INTO public.participant_qr_keys (user_id, public_id, secret, rotation)
SELECT
  p.user_id,
  public.generate_verify_code(12),
  extensions.gen_random_bytes(32),
  0
FROM public.participants p
WHERE p.payment_status = 'paid'
ON CONFLICT (user_id) DO NOTHING;

-- Safe metadata-only audit trigger for participant_qr_keys (NEVER stores secret bytes)
CREATE OR REPLACE FUNCTION public.log_qr_key_metadata_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_row := jsonb_build_object('user_id', OLD.user_id, 'public_id', OLD.public_id, 'rotation', OLD.rotation);
    INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, old_data)
    VALUES (auth.uid(), 'qr_key.delete', 'participant_qr_keys', OLD.user_id::text, v_row);
    RETURN OLD;
  END IF;

  v_row := jsonb_build_object('user_id', NEW.user_id, 'public_id', NEW.public_id, 'rotation', NEW.rotation);
  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, new_data)
  VALUES (
    auth.uid(),
    CASE WHEN TG_OP = 'INSERT' THEN 'qr_key.insert' ELSE 'qr_key.rotate' END,
    'participant_qr_keys',
    NEW.user_id::text,
    v_row
  );
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.log_qr_key_metadata_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_audit_participant_qr_keys ON public.participant_qr_keys;
CREATE TRIGGER trg_audit_participant_qr_keys
  AFTER INSERT OR UPDATE OR DELETE ON public.participant_qr_keys
  FOR EACH ROW EXECUTE FUNCTION public.log_qr_key_metadata_change();

-- ---------------------------------------------------------------------------
-- 4. event_entries (one confirmed entry per registration)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.event_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id uuid NOT NULL UNIQUE REFERENCES public.event_registrations(id) ON DELETE RESTRICT,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  entered_at timestamptz NOT NULL DEFAULT now(),
  scanned_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  id_card_issued boolean NOT NULL DEFAULT false,
  method text NOT NULL DEFAULT 'qr' CHECK (method IN ('qr', 'manual_override')),
  override_reason text NULL CHECK (
    override_reason IS NULL OR (
      char_length(trim(override_reason)) BETWEEN 10 AND 300
      AND NOT public.has_unsafe_text_chars(override_reason, false)
    )
  ),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_event_entries_event_entered
  ON public.event_entries (event_id, entered_at DESC);
CREATE INDEX IF NOT EXISTS idx_event_entries_user
  ON public.event_entries (user_id);

REVOKE ALL ON TABLE public.event_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.event_entries TO authenticated;
GRANT ALL ON TABLE public.event_entries TO service_role;
ALTER TABLE public.event_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "event_entries read own or assigned or admin" ON public.event_entries;
CREATE POLICY "event_entries read own or assigned or admin"
  ON public.event_entries
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT public.is_admin())
    OR (SELECT public.is_assigned_coordinator(event_id))
  );

DROP TRIGGER IF EXISTS trg_audit_event_entries ON public.event_entries;
CREATE TRIGGER trg_audit_event_entries
  AFTER INSERT OR UPDATE OR DELETE ON public.event_entries
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_coordinator_events ON public.coordinator_events;
CREATE TRIGGER trg_audit_coordinator_events
  AFTER INSERT OR UPDATE OR DELETE ON public.coordinator_events
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

-- ---------------------------------------------------------------------------
-- 5. SECURITY DEFINER functions (service_role only, live active status checks)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_assigned_staff(_staff uuid, _event uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    _staff IS NOT NULL
    AND _event IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.coordinator_events ce
      JOIN public.coordinators c ON c.id = ce.coordinator_id
      JOIN public.user_roles ur ON ur.user_id = c.user_id
      WHERE c.user_id = _staff
        AND c.status = 'active'
        AND ce.event_id = _event
        AND ur.role = 'coordinator'::public.app_role
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.is_assigned_staff(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_assigned_staff(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.my_assigned_events(_staff uuid)
RETURNS TABLE (
  event_id uuid,
  slug text,
  title text,
  status text,
  starts_at timestamptz,
  venue text,
  can_scan_entry boolean,
  can_see_contact boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    e.id AS event_id,
    e.slug,
    e.title,
    e.status,
    e.starts_at,
    e.venue,
    ce.can_scan_entry,
    ce.can_see_contact
  FROM public.coordinator_events ce
  JOIN public.coordinators c ON c.id = ce.coordinator_id
  JOIN public.user_roles ur ON ur.user_id = c.user_id
  JOIN public.events e ON e.id = ce.event_id
  WHERE _staff IS NOT NULL
    AND c.user_id = _staff
    AND c.status = 'active'
    AND ur.role = 'coordinator'::public.app_role
  ORDER BY e.sort_order ASC, e.title ASC;
$$;

REVOKE ALL ON FUNCTION public.my_assigned_events(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_assigned_events(uuid) TO service_role;

-- Ensure or retrieve participant QR key atomically
CREATE OR REPLACE FUNCTION public.ensure_participant_qr_key(_user uuid)
RETURNS TABLE (
  public_id text,
  secret_hex text,
  rotation int,
  step_seconds int
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_step int := 300;
BEGIN
  IF _user IS NULL THEN
    RAISE EXCEPTION 'User ID required';
  END IF;

  INSERT INTO public.participant_qr_keys (user_id, public_id, secret, rotation)
  VALUES (
    _user,
    public.generate_verify_code(12),
    extensions.gen_random_bytes(32),
    0
  )
  ON CONFLICT (user_id) DO NOTHING;

  SELECT COALESCE(s.entry_qr_step_seconds, 300) INTO v_step FROM public.settings s WHERE s.id = 1;

  RETURN QUERY
  SELECT
    k.public_id,
    encode(k.secret, 'hex') AS secret_hex,
    k.rotation,
    v_step
  FROM public.participant_qr_keys k
  WHERE k.user_id = _user;
END
$$;

REVOKE ALL ON FUNCTION public.ensure_participant_qr_key(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_participant_qr_key(uuid) TO service_role;

-- Atomic multi-event entry confirmation with deterministic lock ordering:
-- events -> participants -> event_registrations -> event_entries
CREATE OR REPLACE FUNCTION public.confirm_entry(
  _verifier uuid,
  _registration_ids uuid[],
  _id_card_issued boolean DEFAULT false,
  _method text DEFAULT 'qr',
  _override_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reg_id uuid;
  v_reg record;
  v_participant record;
  v_event_ids uuid[];
  v_results jsonb := '[]'::jsonb;
  v_inserted_id uuid;
  v_existing record;
  v_any_entered boolean := false;
  v_target_user uuid := NULL;
  v_is_admin boolean := false;
BEGIN
  IF _verifier IS NULL OR array_length(_registration_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Invalid confirmation parameters';
  END IF;

  IF _method NOT IN ('qr', 'manual_override') THEN
    RAISE EXCEPTION 'Invalid entry method';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = _verifier AND ur.role IN ('admin'::public.app_role, 'super_admin'::public.app_role)
  ) INTO v_is_admin;

  IF _method = 'manual_override' THEN
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'Manual override requires admin privileges';
    END IF;
    IF _override_reason IS NULL OR char_length(trim(_override_reason)) < 10 THEN
      RAISE EXCEPTION 'Manual override requires a reason of at least 10 characters';
    END IF;
  END IF;

  -- Lock order 1: events
  SELECT COALESCE(array_agg(DISTINCT r.event_id ORDER BY r.event_id), ARRAY[]::uuid[])
  INTO v_event_ids
  FROM public.event_registrations r
  WHERE r.id = ANY(_registration_ids);

  IF array_length(v_event_ids, 1) IS NOT NULL THEN
    PERFORM 1 FROM public.events e WHERE e.id = ANY(v_event_ids) ORDER BY e.id FOR UPDATE;
  END IF;

  -- Lock order 2: participants
  SELECT DISTINCT r.user_id INTO v_target_user
  FROM public.event_registrations r
  WHERE r.id = ANY(_registration_ids)
  LIMIT 1;

  IF v_target_user IS NOT NULL THEN
    SELECT p.user_id, p.payment_status, p.is_blocked, p.deleted_at
    INTO v_participant
    FROM public.participants p
    WHERE p.user_id = v_target_user
    FOR UPDATE;
  END IF;

  -- Lock order 3: registrations
  PERFORM 1 FROM public.event_registrations r WHERE r.id = ANY(_registration_ids) ORDER BY r.id FOR UPDATE;

  FOREACH v_reg_id IN ARRAY _registration_ids LOOP
    SELECT r.id, r.user_id, r.event_id, r.event_slug, r.status, e.title AS event_title
    INTO v_reg
    FROM public.event_registrations r
    JOIN public.events e ON e.id = r.event_id
    WHERE r.id = v_reg_id;

    IF v_reg IS NULL THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'registrationId', v_reg_id, 'outcome', 'rejected', 'reason', 'Registration not found'
      ));
      CONTINUE;
    END IF;

    IF v_participant IS NULL OR v_participant.payment_status <> 'paid' OR v_participant.is_blocked OR v_participant.deleted_at IS NOT NULL THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'registrationId', v_reg.id, 'eventId', v_reg.event_id, 'eventTitle', v_reg.event_title,
        'outcome', 'rejected', 'reason', 'Payment not completed or account blocked'
      ));
      CONTINUE;
    END IF;

    IF v_reg.status <> 'confirmed' THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'registrationId', v_reg.id, 'eventId', v_reg.event_id, 'eventTitle', v_reg.event_title,
        'outcome', 'rejected', 'reason', 'Registration is not confirmed'
      ));
      CONTINUE;
    END IF;

    -- Verify verifier authority for this event (must be active coordinator with can_scan_entry, or admin for override)
    IF _method = 'qr' AND NOT v_is_admin THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.coordinator_events ce
        JOIN public.coordinators c ON c.id = ce.coordinator_id
        JOIN public.user_roles ur ON ur.user_id = c.user_id
        WHERE c.user_id = _verifier
          AND c.status = 'active'
          AND ce.event_id = v_reg.event_id
          AND ce.can_scan_entry = true
          AND ur.role = 'coordinator'::public.app_role
      ) THEN
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'registrationId', v_reg.id, 'eventId', v_reg.event_id, 'eventTitle', v_reg.event_title,
          'outcome', 'rejected', 'reason', 'Not approved to scan entry for this event'
        ));
        CONTINUE;
      END IF;
    END IF;

    INSERT INTO public.event_entries (
      registration_id, event_id, user_id, scanned_by, id_card_issued, method, override_reason
    )
    VALUES (
      v_reg.id, v_reg.event_id, v_reg.user_id, _verifier, _id_card_issued, _method,
      CASE WHEN _method = 'manual_override' THEN trim(_override_reason) ELSE NULL END
    )
    ON CONFLICT (registration_id) DO NOTHING
    RETURNING id INTO v_inserted_id;

    IF v_inserted_id IS NOT NULL THEN
      v_any_entered := true;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'registrationId', v_reg.id, 'eventId', v_reg.event_id, 'eventTitle', v_reg.event_title,
        'outcome', 'entered', 'enteredAt', now()
      ));
    ELSE
      SELECT ee.entered_at, ee.scanned_by
      INTO v_existing
      FROM public.event_entries ee
      WHERE ee.registration_id = v_reg.id;

      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'registrationId', v_reg.id, 'eventId', v_reg.event_id, 'eventTitle', v_reg.event_title,
        'outcome', 'already_entered', 'enteredAt', v_existing.entered_at, 'scannedBy', v_existing.scanned_by
      ));
    END IF;
  END LOOP;

  -- Bump rotation counter in the same transaction so the displayed QR dies immediately
  IF v_any_entered AND v_target_user IS NOT NULL THEN
    UPDATE public.participant_qr_keys
    SET rotation = rotation + 1
    WHERE user_id = v_target_user;
  END IF;

  RETURN jsonb_build_object('ok', true, 'results', v_results);
END
$$;

REVOKE ALL ON FUNCTION public.confirm_entry(uuid, uuid[], boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_entry(uuid, uuid[], boolean, text, text) TO service_role;

-- Event portal paginated participants list (strictly scoped & privacy-safe)
CREATE OR REPLACE FUNCTION public.event_portal_participants(
  _staff uuid,
  _event uuid,
  _status text DEFAULT 'registered',
  _search text DEFAULT '',
  _page int DEFAULT 1,
  _page_size int DEFAULT 25
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_admin boolean := false;
  v_can_see_contact boolean := false;
  v_safe_page int := GREATEST(1, COALESCE(_page, 1));
  v_safe_size int := LEAST(100, GREATEST(1, COALESCE(_page_size, 25)));
  v_offset int := (v_safe_page - 1) * v_safe_size;
  v_escaped_search text;
  v_total int := 0;
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF _staff IS NULL OR _event IS NULL THEN
    RAISE EXCEPTION 'Invalid portal request';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = _staff AND ur.role IN ('admin'::public.app_role, 'super_admin'::public.app_role)
  ) INTO v_is_admin;

  IF v_is_admin THEN
    v_can_see_contact := true;
  ELSE
    SELECT ce.can_see_contact INTO v_can_see_contact
    FROM public.coordinator_events ce
    JOIN public.coordinators c ON c.id = ce.coordinator_id
    JOIN public.user_roles ur ON ur.user_id = c.user_id
    WHERE c.user_id = _staff
      AND c.status = 'active'
      AND ce.event_id = _event
      AND ur.role = 'coordinator'::public.app_role;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Forbidden: not assigned to this event';
    END IF;
  END IF;

  v_escaped_search := replace(replace(replace(trim(COALESCE(_search, '')), '\', '\\'), '%', '\%'), '_', '\_');

  WITH base AS (
    SELECT
      r.id AS registration_id,
      p.user_id,
      p.participant_code,
      p.full_name,
      p.college,
      p.branch,
      p.year,
      p.payment_status,
      CASE WHEN v_can_see_contact THEN p.phone ELSE NULL END AS phone,
      CASE WHEN v_can_see_contact THEN p.email ELSE NULL END AS email,
      t.name AS team_name,
      ee.id AS entry_id,
      ee.entered_at,
      ee.id_card_issued,
      ee.method AS entry_method,
      COALESCE(sc_coord.full_name, sc_part.full_name, 'Desk Verifier') AS scanned_by_name
    FROM public.event_registrations r
    JOIN public.participants p ON p.user_id = r.user_id
    LEFT JOIN public.teams t ON t.id = r.team_id
    LEFT JOIN public.event_entries ee ON ee.registration_id = r.id
    LEFT JOIN public.coordinators sc_coord ON sc_coord.user_id = ee.scanned_by
    LEFT JOIN public.participants sc_part ON sc_part.user_id = ee.scanned_by
    WHERE r.event_id = _event
      AND r.status = 'confirmed'
      AND p.payment_status = 'paid'
      AND p.is_blocked = false
      AND p.deleted_at IS NULL
      AND (
        _status = 'registered'
        OR (_status = 'entered' AND ee.id IS NOT NULL)
        OR (_status = 'not_entered' AND ee.id IS NULL)
      )
      AND (
        v_escaped_search = ''
        OR p.full_name ILIKE '%' || v_escaped_search || '%' ESCAPE '\'
        OR p.participant_code ILIKE '%' || v_escaped_search || '%' ESCAPE '\'
        OR p.college ILIKE '%' || v_escaped_search || '%' ESCAPE '\'
      )
  )
  SELECT count(*)::int INTO v_total FROM base;

  WITH base AS (
    SELECT
      r.id AS registration_id,
      p.user_id,
      p.participant_code,
      p.full_name,
      p.college,
      p.branch,
      p.year,
      p.payment_status,
      CASE WHEN v_can_see_contact THEN p.phone ELSE NULL END AS phone,
      CASE WHEN v_can_see_contact THEN p.email ELSE NULL END AS email,
      t.name AS team_name,
      ee.id AS entry_id,
      ee.entered_at,
      ee.id_card_issued,
      ee.method AS entry_method,
      COALESCE(sc_coord.full_name, sc_part.full_name, 'Desk Verifier') AS scanned_by_name
    FROM public.event_registrations r
    JOIN public.participants p ON p.user_id = r.user_id
    LEFT JOIN public.teams t ON t.id = r.team_id
    LEFT JOIN public.event_entries ee ON ee.registration_id = r.id
    LEFT JOIN public.coordinators sc_coord ON sc_coord.user_id = ee.scanned_by
    LEFT JOIN public.participants sc_part ON sc_part.user_id = ee.scanned_by
    WHERE r.event_id = _event
      AND r.status = 'confirmed'
      AND p.payment_status = 'paid'
      AND p.is_blocked = false
      AND p.deleted_at IS NULL
      AND (
        _status = 'registered'
        OR (_status = 'entered' AND ee.id IS NOT NULL)
        OR (_status = 'not_entered' AND ee.id IS NULL)
      )
      AND (
        v_escaped_search = ''
        OR p.full_name ILIKE '%' || v_escaped_search || '%' ESCAPE '\'
        OR p.participant_code ILIKE '%' || v_escaped_search || '%' ESCAPE '\'
        OR p.college ILIKE '%' || v_escaped_search || '%' ESCAPE '\'
      )
    ORDER BY ee.entered_at DESC NULLS LAST, p.full_name ASC
    LIMIT v_safe_size OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(row_to_json(base)), '[]'::jsonb) INTO v_rows FROM base;

  RETURN jsonb_build_object(
    'total', v_total,
    'page', v_safe_page,
    'pageSize', v_safe_size,
    'canSeeContact', v_can_see_contact,
    'items', v_rows
  );
END
$$;

REVOKE ALL ON FUNCTION public.event_portal_participants(uuid, uuid, text, text, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_portal_participants(uuid, uuid, text, text, int, int) TO service_role;

CREATE OR REPLACE FUNCTION public.event_portal_stats(_staff uuid, _event uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_admin boolean := false;
  v_registered int := 0;
  v_entered int := 0;
BEGIN
  IF _staff IS NULL OR _event IS NULL THEN
    RAISE EXCEPTION 'Invalid stats request';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = _staff AND ur.role IN ('admin'::public.app_role, 'super_admin'::public.app_role)
  ) INTO v_is_admin;

  IF NOT v_is_admin AND NOT public.is_assigned_staff(_staff, _event) THEN
    RAISE EXCEPTION 'Forbidden: not assigned to this event';
  END IF;

  SELECT
    count(*)::int,
    count(ee.id)::int
  INTO v_registered, v_entered
  FROM public.event_registrations r
  JOIN public.participants p ON p.user_id = r.user_id
  LEFT JOIN public.event_entries ee ON ee.registration_id = r.id
  WHERE r.event_id = _event
    AND r.status = 'confirmed'
    AND p.payment_status = 'paid'
    AND p.is_blocked = false
    AND p.deleted_at IS NULL;

  RETURN jsonb_build_object(
    'registered', COALESCE(v_registered, 0),
    'entered', COALESCE(v_entered, 0),
    'notEntered', GREATEST(0, COALESCE(v_registered, 0) - COALESCE(v_entered, 0))
  );
END
$$;

REVOKE ALL ON FUNCTION public.event_portal_stats(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_portal_stats(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.my_entry_status(_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rotation int := 0;
  v_events jsonb := '[]'::jsonb;
BEGIN
  IF _user IS NULL THEN
    RAISE EXCEPTION 'User required';
  END IF;

  SELECT COALESCE(k.rotation, 0) INTO v_rotation
  FROM public.participant_qr_keys k WHERE k.user_id = _user;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'registrationId', r.id,
    'eventId', e.id,
    'eventSlug', e.slug,
    'eventTitle', e.title,
    'venue', e.venue,
    'startsAt', e.starts_at,
    'entered', ee.id IS NOT NULL,
    'enteredAt', ee.entered_at,
    'idCardIssued', COALESCE(ee.id_card_issued, false)
  ) ORDER BY e.sort_order ASC, e.title ASC), '[]'::jsonb)
  INTO v_events
  FROM public.event_registrations r
  JOIN public.events e ON e.id = r.event_id
  JOIN public.participants p ON p.user_id = r.user_id
  LEFT JOIN public.event_entries ee ON ee.registration_id = r.id
  WHERE r.user_id = _user
    AND r.status = 'confirmed'
    AND p.payment_status = 'paid'
    AND p.is_blocked = false
    AND p.deleted_at IS NULL;

  RETURN jsonb_build_object(
    'rotation', COALESCE(v_rotation, 0),
    'events', v_events
  );
END
$$;

REVOKE ALL ON FUNCTION public.my_entry_status(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_entry_status(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.my_event_contacts(_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_contacts jsonb := '[]'::jsonb;
BEGIN
  IF _user IS NULL THEN
    RAISE EXCEPTION 'User required';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'eventId', ee.event_id,
    'eventTitle', e.title,
    'coordinatorName', c.full_name,
    'publicContactPhone', c.public_contact_phone
  ) ORDER BY e.title ASC, c.full_name ASC), '[]'::jsonb)
  INTO v_contacts
  FROM public.event_entries ee
  JOIN public.events e ON e.id = ee.event_id
  JOIN public.coordinator_events ce ON ce.event_id = ee.event_id
  JOIN public.coordinators c ON c.id = ce.coordinator_id
  WHERE ee.user_id = _user
    AND c.status = 'active'
    AND c.show_contact_to_entered = true
    AND c.public_contact_phone IS NOT NULL;

  RETURN v_contacts;
END
$$;

REVOKE ALL ON FUNCTION public.my_event_contacts(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_event_contacts(uuid) TO service_role;
