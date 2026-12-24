-- Migration 0034: Security audit hardening (additive & idempotent).
-- Fixes:
--   1. Atomic QR-to-participant binding (`confirm_qr_entry`) + per-row participant checks in `confirm_entry`.
--   2. Server/RLS MFA assurance helper (`mfa_aal_satisfied`) + live MFA/password-change flags in `get_staff_auth_context`.
--   3. Split `event_departments` & `faqs` public read policies off `has_role()`, revoke `anon` execute on `has_role()`,
--      scope `has_role()` / `is_team_member()` against cross-user probing, and mask leader name in `my_invites()`.
--   4. Resolve Supabase security advisors (`rls_auto_enable` ACL, 9 mutable search_path helpers, stray table grants).

-- ---------------------------------------------------------------------------
-- 1. MFA Assurance Helper + Hardened Role/Membership Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mfa_aal_satisfied(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'pg_temp'
AS $$
  SELECT COALESCE(
    _user_id IS NOT NULL
    AND (
      COALESCE((SELECT auth.role()), '') = 'service_role'
      OR (
        current_user IN ('postgres', 'supabase_admin')
        AND COALESCE(NULLIF(current_setting('role', true), ''), 'none') IN ('none', 'postgres')
      )
      OR COALESCE(((SELECT auth.jwt())->>'aal'), 'aal1') = 'aal2'
      OR NOT EXISTS (
        SELECT 1
        FROM auth.mfa_factors f
        WHERE f.user_id = _user_id
          AND f.status = 'verified'
      )
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.mfa_aal_satisfied(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mfa_aal_satisfied(uuid) TO service_role;

-- Split public catalog policies on event_departments and faqs cleanly before revoking has_role from anon
DROP POLICY IF EXISTS "departments public read" ON public.event_departments;
DROP POLICY IF EXISTS "departments public read active" ON public.event_departments;
CREATE POLICY "departments public read active"
  ON public.event_departments
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS "departments admin read" ON public.event_departments;
CREATE POLICY "departments admin read"
  ON public.event_departments
  FOR SELECT
  TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));

DROP POLICY IF EXISTS "faqs public read" ON public.faqs;
DROP POLICY IF EXISTS "faqs public read active" ON public.faqs;
CREATE POLICY "faqs public read active"
  ON public.faqs
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS "faqs admin read" ON public.faqs;
CREATE POLICY "faqs admin read"
  ON public.faqs
  FOR SELECT
  TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT COALESCE(
    _user_id IS NOT NULL
    AND (
      COALESCE((SELECT auth.role()), '') = 'service_role'
      OR (
        current_user IN ('postgres', 'supabase_admin')
        AND COALESCE(NULLIF(current_setting('role', true), ''), 'none') IN ('none', 'postgres')
      )
      OR _user_id = (SELECT auth.uid())
    )
    AND public.mfa_aal_satisfied(_user_id)
    AND EXISTS (
      SELECT 1
      FROM public.user_roles ur
      WHERE ur.user_id = _user_id
        AND (
          (
            ur.role = _role
            AND (
              _role <> 'coordinator'::public.app_role
              OR EXISTS (
                SELECT 1
                FROM public.coordinators c
                WHERE c.user_id = _user_id
                  AND c.status = 'active'
              )
            )
          )
          OR (_role = ('ad' || 'min')::public.app_role AND ur.role = 'super_admin'::public.app_role)
        )
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT COALESCE(
    (SELECT auth.uid()) IS NOT NULL
    AND public.mfa_aal_satisfied((SELECT auth.uid()))
    AND EXISTS (
      SELECT 1
      FROM public.user_roles ur
      WHERE ur.user_id = (SELECT auth.uid())
        AND ur.role = ANY (ARRAY['super_admin'::public.app_role, ('ad' || 'min')::public.app_role])
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.has_permission_for(_user uuid, _perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT COALESCE(
    _user IS NOT NULL
    AND _perm IS NOT NULL
    AND public.mfa_aal_satisfied(_user)
    AND EXISTS (
      SELECT 1
      FROM public.user_roles ur
      JOIN public.role_permissions rp ON rp.role = ur.role
      WHERE ur.user_id = _user
        AND rp.permission = _perm
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.is_team_member(_team uuid, _user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT COALESCE(
    _team IS NOT NULL
    AND _user IS NOT NULL
    AND (
      COALESCE((SELECT auth.role()), '') = 'service_role'
      OR (
        current_user IN ('postgres', 'supabase_admin')
        AND COALESCE(NULLIF(current_setting('role', true), ''), 'none') IN ('none', 'postgres')
      )
      OR _user = (SELECT auth.uid())
    )
    AND (
      EXISTS (
        SELECT 1
        FROM public.event_registrations
        WHERE team_id = _team
          AND user_id = _user
          AND status <> 'cancelled'
      )
      OR EXISTS (
        SELECT 1
        FROM public.team_invites
        WHERE team_id = _team
          AND invitee_id = _user
      )
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.is_team_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_team_member(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.my_invites()
RETURNS TABLE(invite_id uuid, team_name text, event_slug text, leader_name text, leader_code text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT
    i.id,
    t.name,
    t.event_slug,
    public.mask_display_name(p.full_name),
    p.participant_code
  FROM public.team_invites i
  JOIN public.teams t ON t.id = i.team_id
  JOIN public.participants p ON p.user_id = t.leader_id
  WHERE i.invitee_id = (SELECT auth.uid())
    AND i.status = 'pending';
$$;

-- ---------------------------------------------------------------------------
-- 2. Enrich get_staff_auth_context with live MFA & mustChangePassword flags
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_staff_auth_context(_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'pg_temp'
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
    'hasVerifiedMfa', EXISTS (
      SELECT 1 FROM auth.mfa_factors f
      WHERE f.user_id = _user_id AND f.status = 'verified'
    ),
    'mustChangePassword', COALESCE((
      SELECT (u.raw_app_meta_data->>'must_change_password')::boolean
      FROM auth.users u
      WHERE u.id = _user_id
    ), false),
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
-- 3. Bind QR Entry Confirmations Strictly to Verified QR Owner + Single-User
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirm_qr_entry(
  _verifier uuid,
  _expected_user_id uuid,
  _registration_ids uuid[],
  _id_card_issued boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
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
  v_is_admin boolean := false;
BEGIN
  IF _verifier IS NULL OR _expected_user_id IS NULL OR array_length(_registration_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Invalid QR confirmation parameters';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    WHERE ur.user_id = _verifier
      AND ur.role IN ('admin'::public.app_role, 'super_admin'::public.app_role)
  ) INTO v_is_admin;

  -- Lock order 1: events
  SELECT COALESCE(array_agg(DISTINCT r.event_id ORDER BY r.event_id), ARRAY[]::uuid[])
  INTO v_event_ids
  FROM public.event_registrations r
  WHERE r.id = ANY(_registration_ids);

  IF array_length(v_event_ids, 1) IS NOT NULL THEN
    PERFORM 1 FROM public.events e WHERE e.id = ANY(v_event_ids) ORDER BY e.id FOR UPDATE;
  END IF;

  -- Lock order 2: verified QR owner participant row ONLY
  SELECT p.user_id, p.payment_status, p.is_blocked, p.deleted_at
  INTO v_participant
  FROM public.participants p
  WHERE p.user_id = _expected_user_id
  FOR UPDATE;

  -- Lock order 3: target registrations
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

    IF v_reg.user_id IS DISTINCT FROM _expected_user_id THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'registrationId', v_reg.id,
        'eventId', v_reg.event_id,
        'eventTitle', v_reg.event_title,
        'outcome', 'not_allowed',
        'reason', 'Registration does not belong to the scanned QR participant'
      ));
      CONTINUE;
    END IF;

    IF v_participant IS NULL OR v_participant.payment_status <> 'paid' OR COALESCE(v_participant.is_blocked, false) OR v_participant.deleted_at IS NOT NULL THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'registrationId', v_reg.id,
        'eventId', v_reg.event_id,
        'eventTitle', v_reg.event_title,
        'outcome', 'not_allowed',
        'reason', 'Payment not completed or account blocked'
      ));
      CONTINUE;
    END IF;

    IF v_reg.status <> 'confirmed' THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'registrationId', v_reg.id,
        'eventId', v_reg.event_id,
        'eventTitle', v_reg.event_title,
        'outcome', 'not_registered',
        'reason', 'Registration is not confirmed'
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
          'registrationId', v_reg.id,
          'eventId', v_reg.event_id,
          'eventTitle', v_reg.event_title,
          'outcome', 'not_allowed',
          'reason', 'Gate check-in has not opened yet for this event'
        ));
        CONTINUE;
      END IF;

      IF v_reg.checkin_closes_at IS NOT NULL AND now() > v_reg.checkin_closes_at THEN
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'registrationId', v_reg.id,
          'eventId', v_reg.event_id,
          'eventTitle', v_reg.event_title,
          'outcome', 'not_allowed',
          'reason', 'Gate check-in window has closed for this event'
        ));
        CONTINUE;
      END IF;
    END IF;

    INSERT INTO public.event_entries (
      registration_id, event_id, user_id, scanned_by, id_card_issued, method, override_reason
    )
    VALUES (
      v_reg.id, v_reg.event_id, v_reg.user_id, _verifier, _id_card_issued, 'qr', NULL
    )
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_inserted_id;

    IF v_inserted_id IS NOT NULL THEN
      v_any_entered := true;
      v_results := v_results || jsonb_build_array(jsonb_build_object(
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
        'registrationId', v_reg.id,
        'eventId', v_reg.event_id,
        'eventTitle', v_reg.event_title,
        'outcome', 'already_entered',
        'enteredAt', v_existing.entered_at,
        'scannedBy', v_existing.scanned_by
      ));
    END IF;
  END LOOP;

  IF v_any_entered THEN
    UPDATE public.participant_qr_keys
    SET rotation = rotation + 1
    WHERE user_id = _expected_user_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'results', v_results);
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_qr_entry(uuid, uuid, uuid[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_qr_entry(uuid, uuid, uuid[], boolean) TO service_role;

-- Harden existing 5-argument confirm_entry so mixed-user registration arrays cannot bypass payment/block guards
CREATE OR REPLACE FUNCTION public.confirm_entry(
  _verifier uuid,
  _registration_ids uuid[],
  _id_card_issued boolean DEFAULT false,
  _method text DEFAULT 'qr'::text,
  _override_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_reg_id uuid;
  v_reg record;
  v_participant record;
  v_event_ids uuid[];
  v_user_ids uuid[];
  v_results jsonb := '[]'::jsonb;
  v_inserted_id uuid;
  v_existing record;
  v_any_entered boolean := false;
  v_target_user uuid := NULL;
  v_distinct_users int := 0;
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

  SELECT COALESCE(array_agg(DISTINCT r.event_id ORDER BY r.event_id), ARRAY[]::uuid[]),
         COALESCE(array_agg(DISTINCT r.user_id ORDER BY r.user_id), ARRAY[]::uuid[])
  INTO v_event_ids, v_user_ids
  FROM public.event_registrations r
  WHERE r.id = ANY(_registration_ids);

  v_distinct_users := COALESCE(array_length(v_user_ids, 1), 0);
  IF v_distinct_users > 1 THEN
    RAISE EXCEPTION 'All registrations in one confirmation must belong to the same participant';
  END IF;
  IF v_distinct_users = 1 THEN
    v_target_user := v_user_ids[1];
  END IF;

  -- Lock order 1: events
  IF array_length(v_event_ids, 1) IS NOT NULL THEN
    PERFORM 1 FROM public.events e WHERE e.id = ANY(v_event_ids) ORDER BY e.id FOR UPDATE;
  END IF;

  -- Lock order 2: participant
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

    IF v_participant IS NULL OR v_participant.user_id IS DISTINCT FROM v_reg.user_id OR v_participant.payment_status <> 'paid' OR COALESCE(v_participant.is_blocked, false) OR v_participant.deleted_at IS NOT NULL THEN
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

  IF v_any_entered AND v_target_user IS NOT NULL THEN
    UPDATE public.participant_qr_keys
    SET rotation = rotation + 1
    WHERE user_id = v_target_user;
  END IF;

  RETURN jsonb_build_object('ok', true, 'results', v_results);
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_entry(uuid, uuid[], boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_entry(uuid, uuid[], boolean, text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Advisor Fixes: rls_auto_enable ACL, mutable search_path, stray table grants
-- ---------------------------------------------------------------------------
-- Some managed Postgres installations do not expose this platform helper.
-- Revoke it only when present; all explicit application RLS policies remain enforced.
DO $tk3$
BEGIN
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated';
  END IF;
END;
$tk3$;

ALTER FUNCTION public.public_assets_storage_path_prefix() SET search_path TO 'public', 'pg_temp';
ALTER FUNCTION public.has_unsafe_text_chars(text, boolean) SET search_path TO 'public', 'pg_temp';
ALTER FUNCTION public.is_valid_event_rules(text[]) SET search_path TO 'public', 'pg_temp';
ALTER FUNCTION public.is_allowed_public_asset_url(text) SET search_path TO 'public', 'pg_temp';
ALTER FUNCTION public.is_valid_social_jsonb(jsonb) SET search_path TO 'public', 'pg_temp';
ALTER FUNCTION public.is_valid_about_jsonb(jsonb) SET search_path TO 'public', 'pg_temp';
ALTER FUNCTION public.is_valid_stats_jsonb(jsonb) SET search_path TO 'public', 'pg_temp';
ALTER FUNCTION public.is_valid_seo_jsonb(jsonb) SET search_path TO 'public', 'pg_temp';
ALTER FUNCTION public.mask_audit_token(text) SET search_path TO 'public', 'pg_temp';

-- Remove stray TRUNCATE / TRIGGER / REFERENCES / dead UPDATE grants
REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.coordinator_participants FROM anon, authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.event_departments FROM anon, authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.faqs FROM anon, authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.indian_states FROM anon, authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.my_announcements FROM anon, authenticated;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.settings FROM anon, authenticated;
REVOKE UPDATE ON TABLE public.participants FROM authenticated;
