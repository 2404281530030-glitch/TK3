-- Phase 2: Offline-Resilient Gate Scan Roster & Batch Sync
-- Strictly additive migration: zero DROP TABLE / TRUNCATE / DELETE on data.

-- ---------------------------------------------------------------------------
-- 1. Extend event_entries.method CHECK constraint to allow 'offline_sync'
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_con text;
BEGIN
  SELECT c.conname INTO v_con
  FROM pg_constraint c
  WHERE c.conrelid = 'public.event_entries'::regclass
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%manual_override%';

  IF v_con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.event_entries DROP CONSTRAINT %I', v_con);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.event_entries'::regclass
      AND conname = 'event_entries_method_check'
  ) THEN
    ALTER TABLE public.event_entries
      ADD CONSTRAINT event_entries_method_check
      CHECK (method IN ('qr', 'manual_override', 'offline_sync'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Scoped minimal offline roster RPC (ZERO secrets, ZERO email/phone PII)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gate_offline_roster(_staff uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_admin boolean := false;
  v_allowed_events uuid[];
  v_events jsonb := '[]'::jsonb;
  v_participants jsonb := '[]'::jsonb;
BEGIN
  IF _staff IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_allowed');
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    WHERE ur.user_id = _staff
      AND ur.role IN ('admin'::public.app_role, 'super_admin'::public.app_role)
  ) INTO v_is_admin;

  IF v_is_admin THEN
    SELECT COALESCE(array_agg(e.id ORDER BY e.sort_order ASC, e.title ASC), ARRAY[]::uuid[])
    INTO v_allowed_events
    FROM public.events e
    WHERE e.status = 'published';
  ELSE
    SELECT COALESCE(array_agg(DISTINCT ce.event_id), ARRAY[]::uuid[])
    INTO v_allowed_events
    FROM public.coordinators c
    JOIN public.user_roles ur ON ur.user_id = c.user_id
    JOIN public.coordinator_events ce ON ce.coordinator_id = c.id
    WHERE c.user_id = _staff
      AND c.status = 'active'
      AND ur.role = 'coordinator'::public.app_role
      AND ce.can_scan_entry = true;
  END IF;

  IF v_allowed_events IS NULL OR array_length(v_allowed_events, 1) IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_allowed');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'eventId', e.id,
    'title', e.title,
    'checkinOpensAt', e.checkin_opens_at,
    'checkinClosesAt', e.checkin_closes_at
  ) ORDER BY e.sort_order ASC, e.title ASC), '[]'::jsonb)
  INTO v_events
  FROM public.events e
  WHERE e.id = ANY(v_allowed_events);

  SELECT COALESCE(jsonb_agg(sub.row_obj ORDER BY sub.full_name ASC, sub.participant_code ASC), '[]'::jsonb)
  INTO v_participants
  FROM (
    SELECT
      p.full_name,
      p.participant_code,
      jsonb_build_object(
        'publicId', k.public_id,
        'participantCode', p.participant_code,
        'fullName', p.full_name,
        'college', p.college,
        'branch', p.branch,
        'year', p.year,
        'events', jsonb_agg(jsonb_build_object(
          'registrationId', r.id,
          'eventId', e.id,
          'eventTitle', e.title,
          'entered', ee.id IS NOT NULL,
          'enteredAt', ee.entered_at
        ) ORDER BY e.sort_order ASC, e.title ASC)
      ) AS row_obj
    FROM public.event_registrations r
    JOIN public.events e ON e.id = r.event_id
    JOIN public.participants p ON p.user_id = r.user_id
    LEFT JOIN public.participant_qr_keys k ON k.user_id = r.user_id
    LEFT JOIN public.event_entries ee ON ee.registration_id = r.id
    WHERE r.event_id = ANY(v_allowed_events)
      AND r.status = 'confirmed'
      AND p.payment_status = 'paid'
      AND NOT COALESCE(p.is_blocked, false)
      AND p.deleted_at IS NULL
    GROUP BY p.user_id, p.full_name, p.participant_code, p.college, p.branch, p.year, k.public_id
  ) sub;

  RETURN jsonb_build_object(
    'ok', true,
    'generatedAt', now(),
    'ttlSeconds', 14400,
    'events', v_events,
    'participants', v_participants
  );
END
$$;

REVOKE ALL ON FUNCTION public.gate_offline_roster(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gate_offline_roster(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Batch offline entry sync RPC (enforces live auth, lock order & conflicts)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirm_offline_entries_batch(
  _verifier uuid,
  _items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item record;
  v_reg record;
  v_participant record;
  v_is_admin boolean := false;
  v_event_ids uuid[];
  v_user_ids uuid[];
  v_reg_ids uuid[];
  v_bumped_users uuid[] := ARRAY[]::uuid[];
  v_inserted_id uuid;
  v_existing record;
  v_results jsonb := '[]'::jsonb;
BEGIN
  IF _verifier IS NULL THEN
    RAISE EXCEPTION 'Verifier required';
  END IF;
  IF _items IS NULL OR jsonb_typeof(_items) <> 'array' THEN
    RAISE EXCEPTION 'Items array required';
  END IF;
  IF jsonb_array_length(_items) = 0 OR jsonb_array_length(_items) > 100 THEN
    RAISE EXCEPTION 'Offline sync batch must contain 1 to 100 entries';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    WHERE ur.user_id = _verifier
      AND ur.role IN ('admin'::public.app_role, 'super_admin'::public.app_role)
  ) INTO v_is_admin;

  IF NOT v_is_admin AND NOT EXISTS (
    SELECT 1
    FROM public.coordinators c
    JOIN public.user_roles ur ON ur.user_id = c.user_id
    WHERE c.user_id = _verifier
      AND c.status = 'active'
      AND ur.role = 'coordinator'::public.app_role
  ) THEN
    RAISE EXCEPTION 'Your coordinator account is not active';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT (el->>'registrationId')::uuid), ARRAY[]::uuid[])
  INTO v_reg_ids
  FROM jsonb_array_elements(_items) el
  WHERE NULLIF(el->>'registrationId', '') IS NOT NULL;

  -- Lock order 1: events
  SELECT COALESCE(array_agg(DISTINCT r.event_id ORDER BY r.event_id), ARRAY[]::uuid[])
  INTO v_event_ids
  FROM public.event_registrations r
  WHERE r.id = ANY(v_reg_ids);

  IF array_length(v_event_ids, 1) IS NOT NULL THEN
    PERFORM 1 FROM public.events e WHERE e.id = ANY(v_event_ids) ORDER BY e.id FOR UPDATE;
  END IF;

  -- Lock order 2: participants
  SELECT COALESCE(array_agg(DISTINCT r.user_id ORDER BY r.user_id), ARRAY[]::uuid[])
  INTO v_user_ids
  FROM public.event_registrations r
  WHERE r.id = ANY(v_reg_ids);

  IF array_length(v_user_ids, 1) IS NOT NULL THEN
    PERFORM 1 FROM public.participants p WHERE p.user_id = ANY(v_user_ids) ORDER BY p.user_id FOR UPDATE;
  END IF;

  -- Lock order 3: registrations
  IF array_length(v_reg_ids, 1) IS NOT NULL THEN
    PERFORM 1 FROM public.event_registrations r WHERE r.id = ANY(v_reg_ids) ORDER BY r.id FOR UPDATE;
  END IF;

  FOR v_item IN
    SELECT
      COALESCE(el->>'clientEntryId', '') AS client_entry_id,
      (el->>'registrationId')::uuid AS registration_id,
      COALESCE((el->>'idCardIssued')::boolean, false) AS id_card_issued
    FROM jsonb_array_elements(_items) el
  LOOP
    SELECT r.id, r.user_id, r.event_id, r.status,
           e.title AS event_title, e.checkin_opens_at, e.checkin_closes_at
    INTO v_reg
    FROM public.event_registrations r
    JOIN public.events e ON e.id = r.event_id
    WHERE r.id = v_item.registration_id;

    IF v_reg IS NULL OR v_reg.status <> 'confirmed' THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'clientEntryId', v_item.client_entry_id,
        'registrationId', v_item.registration_id,
        'outcome', 'not_registered',
        'reason', 'Registration not found, cancelled, or unconfirmed'
      ));
      CONTINUE;
    END IF;

    SELECT p.payment_status, p.is_blocked, p.deleted_at
    INTO v_participant
    FROM public.participants p
    WHERE p.user_id = v_reg.user_id;

    IF v_participant IS NULL OR v_participant.payment_status <> 'paid' OR COALESCE(v_participant.is_blocked, false) OR v_participant.deleted_at IS NOT NULL THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'clientEntryId', v_item.client_entry_id,
        'registrationId', v_reg.id,
        'eventId', v_reg.event_id,
        'eventTitle', v_reg.event_title,
        'outcome', 'not_allowed',
        'reason', 'Payment incomplete or account blocked'
      ));
      CONTINUE;
    END IF;

    IF NOT v_is_admin THEN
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
          'clientEntryId', v_item.client_entry_id,
          'registrationId', v_reg.id,
          'eventId', v_reg.event_id,
          'eventTitle', v_reg.event_title,
          'outcome', 'not_allowed',
          'reason', 'Not approved to scan entry for this event'
        ));
        CONTINUE;
      END IF;

      IF v_reg.checkin_opens_at IS NOT NULL AND now() < v_reg.checkin_opens_at THEN
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'clientEntryId', v_item.client_entry_id,
          'registrationId', v_reg.id,
          'eventId', v_reg.event_id,
          'eventTitle', v_reg.event_title,
          'outcome', 'not_allowed',
          'reason', 'Gate check-in window not open for this event'
        ));
        CONTINUE;
      END IF;

      IF v_reg.checkin_closes_at IS NOT NULL AND now() > v_reg.checkin_closes_at THEN
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'clientEntryId', v_item.client_entry_id,
          'registrationId', v_reg.id,
          'eventId', v_reg.event_id,
          'eventTitle', v_reg.event_title,
          'outcome', 'not_allowed',
          'reason', 'Gate check-in window closed for this event'
        ));
        CONTINUE;
      END IF;
    END IF;

    INSERT INTO public.event_entries (
      registration_id, event_id, user_id, scanned_by, id_card_issued, method, override_reason
    )
    VALUES (
      v_reg.id, v_reg.event_id, v_reg.user_id, _verifier, v_item.id_card_issued, 'offline_sync', NULL
    )
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_inserted_id;

    IF v_inserted_id IS NOT NULL THEN
      IF NOT (v_reg.user_id = ANY(v_bumped_users)) THEN
        v_bumped_users := array_append(v_bumped_users, v_reg.user_id);
      END IF;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'clientEntryId', v_item.client_entry_id,
        'registrationId', v_reg.id,
        'eventId', v_reg.event_id,
        'eventTitle', v_reg.event_title,
        'outcome', 'entered',
        'enteredAt', now()
      ));
    ELSE
      SELECT ee.entered_at, ee.scanned_by
      INTO v_existing
      FROM public.event_entries ee
      WHERE ee.registration_id = v_reg.id
         OR (ee.user_id = v_reg.user_id AND ee.event_id = v_reg.event_id)
      LIMIT 1;

      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'clientEntryId', v_item.client_entry_id,
        'registrationId', v_reg.id,
        'eventId', v_reg.event_id,
        'eventTitle', v_reg.event_title,
        'outcome', 'already_entered',
        'enteredAt', v_existing.entered_at,
        'scannedBy', v_existing.scanned_by
      ));
    END IF;
  END LOOP;

  IF array_length(v_bumped_users, 1) IS NOT NULL THEN
    UPDATE public.participant_qr_keys k
    SET rotation = k.rotation + 1
    FROM (
      SELECT DISTINCT u AS user_id
      FROM unnest(v_bumped_users) AS u
      ORDER BY u
    ) s
    WHERE k.user_id = s.user_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'results', v_results);
END
$$;

REVOKE ALL ON FUNCTION public.confirm_offline_entries_batch(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_offline_entries_batch(uuid, jsonb) TO service_role;
