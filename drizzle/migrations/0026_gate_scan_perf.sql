-- Phase 1: Gate Scan Hardening & Single-Hop Consolidated RPCs
-- Additive, idempotent migration safe for existing data (no DROP/TRUNCATE/DELETE).

-- ---------------------------------------------------------------------------
-- 1. Unique constraint (user_id, event_id) on event_entries + performance indexes
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_dup_count int := 0;
BEGIN
  SELECT count(*)::int INTO v_dup_count
  FROM (
    SELECT user_id, event_id
    FROM public.event_entries
    GROUP BY user_id, event_id
    HAVING count(*) > 1
  ) d;

  IF v_dup_count > 0 THEN
    RAISE EXCEPTION 'Cannot add uq_event_entries_user_event: found % duplicate (user_id, event_id) rows', v_dup_count;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_event_entries_user_event'
  ) THEN
    ALTER TABLE public.event_entries
      ADD CONSTRAINT uq_event_entries_user_event UNIQUE (user_id, event_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_coordinator_events_event_scan
  ON public.coordinator_events (event_id, coordinator_id)
  WHERE can_scan_entry = true;

CREATE INDEX IF NOT EXISTS idx_event_registrations_user_event_confirmed
  ON public.event_registrations (user_id, event_id)
  WHERE status = 'confirmed';

-- ---------------------------------------------------------------------------
-- 2. Consolidated staff auth/permission lookup (1 DB hop instead of 3)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_staff_auth_context(_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH staff_roles AS (
    SELECT ur.role::text AS role_name
    FROM public.user_roles ur
    WHERE ur.user_id = _user_id
      AND ur.role::text <> 'user'
  ),
  expanded_roles AS (
    SELECT role_name FROM staff_roles
    UNION
    SELECT 'finance_admin'::text FROM staff_roles WHERE role_name = 'finance'
  )
  SELECT jsonb_build_object(
    'roles', COALESCE((SELECT jsonb_agg(role_name ORDER BY role_name) FROM staff_roles), '[]'::jsonb),
    'coordinatorStatus', (SELECT c.status FROM public.coordinators c WHERE c.user_id = _user_id LIMIT 1),
    'permissions', COALESCE((
      SELECT jsonb_agg(DISTINCT rp.permission ORDER BY rp.permission)
      FROM public.role_permissions rp
      JOIN expanded_roles er ON er.role_name = rp.role::text
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.get_staff_auth_context(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_staff_auth_context(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Fast single-hop QR key + step lookup (replaces 2 separate queries)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gate_scan_key_for_confirm(_public_id text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'stepSeconds', COALESCE((SELECT s.entry_qr_step_seconds FROM public.settings s WHERE s.id = 1), 300),
    'key', (
      SELECT jsonb_build_object(
        'userId', k.user_id,
        'publicId', k.public_id,
        'secretHex', encode(k.secret, 'hex'),
        'rotation', k.rotation
      )
      FROM public.participant_qr_keys k
      WHERE k.public_id = _public_id
      LIMIT 1
    )
  );
$$;

REVOKE ALL ON FUNCTION public.gate_scan_key_for_confirm(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gate_scan_key_for_confirm(text) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Single-hop Gate Scan Preview Context (replaces ~7 sequential queries)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gate_scan_preview_context(
  _staff uuid,
  _public_id text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_step int := 300;
  v_is_admin boolean := false;
  v_staff_active boolean := false;
  v_key record;
  v_p record;
  v_events jsonb := '[]'::jsonb;
BEGIN
  IF _staff IS NULL OR _public_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_params');
  END IF;

  SELECT COALESCE(s.entry_qr_step_seconds, 300) INTO v_step
  FROM public.settings s WHERE s.id = 1;

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = _staff
      AND ur.role IN ('admin'::public.app_role, 'super_admin'::public.app_role)
  ) INTO v_is_admin;

  IF v_is_admin THEN
    v_staff_active := true;
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM public.coordinators c
      JOIN public.user_roles ur ON ur.user_id = c.user_id
      WHERE c.user_id = _staff
        AND c.status = 'active'
        AND ur.role = 'coordinator'::public.app_role
    ) INTO v_staff_active;
  END IF;

  IF NOT v_staff_active THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_allowed');
  END IF;

  SELECT k.user_id, k.public_id, encode(k.secret, 'hex') AS secret_hex, k.rotation
  INTO v_key
  FROM public.participant_qr_keys k
  WHERE k.public_id = _public_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'stepSeconds', COALESCE(v_step, 300),
      'key', NULL
    );
  END IF;

  SELECT p.user_id, p.participant_code, p.full_name, p.college, p.branch, p.year,
         p.avatar_path, p.payment_status, p.is_blocked, p.deleted_at
  INTO v_p
  FROM public.participants p
  WHERE p.user_id = v_key.user_id;

  IF FOUND AND NOT COALESCE(v_p.is_blocked, false) AND v_p.deleted_at IS NULL AND v_p.payment_status = 'paid' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'registrationId', r.id,
      'eventId', e.id,
      'eventTitle', e.title,
      'status', CASE WHEN ee.id IS NOT NULL THEN 'already_entered' ELSE 'can_enter' END,
      'enteredAt', ee.entered_at
    ) ORDER BY e.sort_order ASC, e.title ASC), '[]'::jsonb)
    INTO v_events
    FROM public.event_registrations r
    JOIN public.events e ON e.id = r.event_id
    LEFT JOIN public.event_entries ee ON ee.registration_id = r.id
    WHERE r.user_id = v_key.user_id
      AND r.status = 'confirmed'
      AND (
        v_is_admin
        OR EXISTS (
          SELECT 1
          FROM public.coordinator_events ce
          JOIN public.coordinators c ON c.id = ce.coordinator_id
          WHERE c.user_id = _staff
            AND c.status = 'active'
            AND ce.event_id = r.event_id
            AND ce.can_scan_entry = true
        )
      );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'stepSeconds', COALESCE(v_step, 300),
    'key', jsonb_build_object(
      'userId', v_key.user_id,
      'publicId', v_key.public_id,
      'secretHex', v_key.secret_hex,
      'rotation', v_key.rotation
    ),
    'participant', CASE WHEN v_p.user_id IS NULL THEN NULL ELSE jsonb_build_object(
      'userId', v_p.user_id,
      'participantCode', v_p.participant_code,
      'fullName', v_p.full_name,
      'college', v_p.college,
      'branch', v_p.branch,
      'year', v_p.year,
      'avatarPath', v_p.avatar_path,
      'paymentStatus', v_p.payment_status,
      'isBlocked', COALESCE(v_p.is_blocked, false),
      'deleted', v_p.deleted_at IS NOT NULL
    ) END,
    'matchingEvents', v_events
  );
END
$$;

REVOKE ALL ON FUNCTION public.gate_scan_preview_context(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gate_scan_preview_context(uuid, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Upgrade confirm_entry with check-in window & clear atomic outcome statuses
--    Outcomes: 'entered' | 'already_entered' | 'not_registered' | 'not_allowed'
-- ---------------------------------------------------------------------------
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
    SELECT r.id, r.user_id, r.event_id, r.event_slug, r.status,
           e.title AS event_title, e.checkin_opens_at, e.checkin_closes_at
    INTO v_reg
    FROM public.event_registrations r
    JOIN public.events e ON e.id = r.event_id
    WHERE r.id = v_reg_id;

    IF v_reg IS NULL OR v_reg.status = 'cancelled' THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'registrationId', v_reg_id,
        'outcome', 'not_registered',
        'reason', 'Registration not found or cancelled'
      ));
      CONTINUE;
    END IF;

    IF v_participant IS NULL OR v_participant.payment_status <> 'paid' OR v_participant.is_blocked OR v_participant.deleted_at IS NOT NULL THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'registrationId', v_reg.id, 'eventId', v_reg.event_id, 'eventTitle', v_reg.event_title,
        'outcome', 'not_allowed', 'reason', 'Payment not completed or account blocked'
      ));
      CONTINUE;
    END IF;

    IF v_reg.status <> 'confirmed' THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'registrationId', v_reg.id, 'eventId', v_reg.event_id, 'eventTitle', v_reg.event_title,
        'outcome', 'not_registered', 'reason', 'Registration is not confirmed'
      ));
      CONTINUE;
    END IF;

    -- Verify verifier authority for this event inside DB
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
          'registrationId', v_reg.id, 'eventId', v_reg.event_id, 'eventTitle', v_reg.event_title,
          'outcome', 'not_allowed', 'reason', 'Not approved to scan entry for this event'
        ));
        CONTINUE;
      END IF;

      IF v_reg.checkin_opens_at IS NOT NULL AND now() < v_reg.checkin_opens_at THEN
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'registrationId', v_reg.id, 'eventId', v_reg.event_id, 'eventTitle', v_reg.event_title,
          'outcome', 'not_allowed', 'reason', 'Gate check-in has not opened yet for this event'
        ));
        CONTINUE;
      END IF;

      IF v_reg.checkin_closes_at IS NOT NULL AND now() > v_reg.checkin_closes_at THEN
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'registrationId', v_reg.id, 'eventId', v_reg.event_id, 'eventTitle', v_reg.event_title,
          'outcome', 'not_allowed', 'reason', 'Gate check-in window has closed for this event'
        ));
        CONTINUE;
      END IF;
    END IF;

    -- Handles conflicts on BOTH registration_id AND uq_event_entries_user_event
    INSERT INTO public.event_entries (
      registration_id, event_id, user_id, scanned_by, id_card_issued, method, override_reason
    )
    VALUES (
      v_reg.id, v_reg.event_id, v_reg.user_id, _verifier, _id_card_issued, _method,
      CASE WHEN _method = 'manual_override' THEN trim(_override_reason) ELSE NULL END
    )
    ON CONFLICT DO NOTHING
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
      WHERE ee.registration_id = v_reg.id
         OR (ee.user_id = v_reg.user_id AND ee.event_id = v_reg.event_id)
      LIMIT 1;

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

-- ---------------------------------------------------------------------------
-- 6. Fix log_qr_key_metadata_change to use audit_logs.changes (0008 schema)
-- ---------------------------------------------------------------------------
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
    INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, changes)
    VALUES (auth.uid(), 'qr_key.delete', 'participant_qr_keys', OLD.user_id::text, jsonb_build_object('old', v_row));
    RETURN OLD;
  END IF;

  v_row := jsonb_build_object('user_id', NEW.user_id, 'public_id', NEW.public_id, 'rotation', NEW.rotation);
  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, changes)
  VALUES (
    auth.uid(),
    CASE WHEN TG_OP = 'INSERT' THEN 'qr_key.insert' ELSE 'qr_key.rotate' END,
    'participant_qr_keys',
    NEW.user_id::text,
    jsonb_build_object('new', v_row)
  );
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.log_qr_key_metadata_change() FROM PUBLIC, anon, authenticated;
