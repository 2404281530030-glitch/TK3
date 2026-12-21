-- 0035: Permanent staff/coordinator removal & global session revocation on password change
-- Additive, idempotent migration (safe on live data; never touches existing 0000-0034).

-- ---------------------------------------------------------------------------
-- 1. Extend get_staff_auth_context with session revocation timestamp & live auth sessions
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_staff_auth_context(_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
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
    'sessionRevokedAfter', COALESCE((
      SELECT NULLIF(u.raw_app_meta_data->>'session_revoked_after', '')::bigint
      FROM auth.users u
      WHERE u.id = _user_id
    ), 0),
    'activeSessionIds', COALESCE((
      SELECT jsonb_agg(s.id::text)
      FROM auth.sessions s
      WHERE s.user_id = _user_id
        AND (s.not_after IS NULL OR s.not_after > now())
    ), '[]'::jsonb),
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
-- 2. Service-role helper: revoke ALL auth sessions & refresh tokens for a user
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.revoke_user_auth_sessions(_user_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_revoked_epoch bigint := floor(extract(epoch from now()))::bigint;
  v_meta jsonb;
BEGIN
  IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin')
     AND COALESCE(current_setting('role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: server privilege required';
  END IF;

  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'Valid user ID required';
  END IF;

  SELECT raw_app_meta_data INTO v_meta
  FROM auth.users
  WHERE id = _user_id
  FOR UPDATE;

  IF FOUND THEN
    v_meta := jsonb_set(
      COALESCE(v_meta, '{}'::jsonb),
      '{session_revoked_after}',
      to_jsonb(v_revoked_epoch),
      true
    );

    UPDATE auth.users
    SET raw_app_meta_data = v_meta,
        updated_at = now()
    WHERE id = _user_id;
  END IF;

  DELETE FROM auth.refresh_tokens
  WHERE user_id = _user_id::text;

  DELETE FROM auth.sessions
  WHERE user_id = _user_id;

  RETURN v_revoked_epoch;
END
$$;

REVOKE ALL ON FUNCTION public.revoke_user_auth_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_user_auth_sessions(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Service-role RPC: permanently remove a coordinator or staff/admin member
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.permanently_remove_staff_or_coordinator(
  _actor uuid,
  _target_user_id uuid DEFAULT NULL,
  _coordinator_id uuid DEFAULT NULL,
  _reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_coord record;
  v_user_id uuid;
  v_email text;
  v_reason text;
  v_caller_roles text[] := ARRAY[]::text[];
  v_caller_is_super boolean := false;
  v_caller_rank int := 0;
  v_target_roles text[] := ARRAY[]::text[];
  v_target_max_rank int := 0;
  v_super_count int := 0;
  v_removed_roles text[] := ARRAY[]::text[];
  v_deleted_coord_id uuid := NULL;
  v_has_google_identity boolean := false;
  v_has_blocking_records boolean := false;
  v_can_delete_auth_user boolean := false;
  v_meta jsonb;
  v_providers jsonb;
  r_name text;
  r_rank int;
BEGIN
  IF _actor IS NULL OR (
    NOT public.has_permission_for(_actor, 'team.manage')
    AND NOT public.has_permission_for(_actor, 'coordinators.manage')
  ) THEN
    RAISE EXCEPTION 'Forbidden: team.manage or coordinators.manage permission required';
  END IF;

  IF _target_user_id IS NULL AND _coordinator_id IS NULL THEN
    RAISE EXCEPTION 'Valid target user ID or coordinator ID required';
  END IF;

  v_reason := trim(COALESCE(_reason, ''));
  IF char_length(v_reason) > 300 OR public.has_unsafe_text_chars(v_reason, false) THEN
    RAISE EXCEPTION 'Invalid plain-text removal reason';
  END IF;

  IF _coordinator_id IS NOT NULL THEN
    SELECT * INTO v_coord
    FROM public.coordinators
    WHERE id = _coordinator_id
    FOR UPDATE;
  ELSIF _target_user_id IS NOT NULL THEN
    SELECT * INTO v_coord
    FROM public.coordinators
    WHERE user_id = _target_user_id
    LIMIT 1
    FOR UPDATE;
  END IF;

  v_user_id := COALESCE(_target_user_id, v_coord.user_id);
  IF v_user_id IS NULL AND v_coord.id IS NULL THEN
    RAISE EXCEPTION 'Staff or coordinator record not found';
  END IF;

  IF v_user_id IS NOT NULL AND v_user_id = _actor THEN
    RAISE EXCEPTION 'Cannot permanently remove your own account';
  END IF;

  IF v_coord.email IS NOT NULL THEN
    v_email := lower(trim(v_coord.email));
  ELSIF v_user_id IS NOT NULL THEN
    SELECT lower(trim(email)) INTO v_email FROM auth.users WHERE id = v_user_id;
  END IF;

  -- Lock relevant role rows to prevent race conditions against last-super_admin guard
  PERFORM 1 FROM public.user_roles
  WHERE role = 'super_admin'::public.app_role
     OR user_id = _actor
     OR (v_user_id IS NOT NULL AND user_id = v_user_id)
  ORDER BY id
  FOR UPDATE;

  SELECT COALESCE(array_agg(role::text), ARRAY[]::text[])
  INTO v_caller_roles
  FROM public.user_roles
  WHERE user_id = _actor AND role <> 'user'::public.app_role;

  v_caller_is_super := ('super_admin' = ANY(v_caller_roles));
  FOREACH r_name IN ARRAY v_caller_roles LOOP
    r_rank := CASE r_name
      WHEN 'super_admin' THEN 100
      WHEN 'admin' THEN 80
      WHEN 'finance' THEN 70
      WHEN 'finance_admin' THEN 70
      WHEN 'team_manager' THEN 60
      WHEN 'event_manager' THEN 50
      WHEN 'content_manager' THEN 40
      WHEN 'support_admin' THEN 30
      WHEN 'coordinator' THEN 20
      WHEN 'viewer' THEN 10
      ELSE 0
    END;
    IF r_rank > v_caller_rank THEN
      v_caller_rank := r_rank;
    END IF;
  END LOOP;

  IF v_user_id IS NOT NULL THEN
    SELECT COALESCE(array_agg(role::text ORDER BY role::text), ARRAY[]::text[])
    INTO v_target_roles
    FROM public.user_roles
    WHERE user_id = v_user_id AND role <> 'user'::public.app_role;
  END IF;

  IF cardinality(v_target_roles) = 0 AND v_coord.id IS NOT NULL THEN
    v_target_roles := ARRAY['coordinator'];
  END IF;

  FOREACH r_name IN ARRAY v_target_roles LOOP
    IF r_name IN ('super_admin', 'admin', 'finance_admin', 'finance') AND NOT v_caller_is_super THEN
      RAISE EXCEPTION 'Forbidden: only Super Admin can remove admin or finance accounts';
    END IF;
    r_rank := CASE r_name
      WHEN 'super_admin' THEN 100
      WHEN 'admin' THEN 80
      WHEN 'finance' THEN 70
      WHEN 'finance_admin' THEN 70
      WHEN 'team_manager' THEN 60
      WHEN 'event_manager' THEN 50
      WHEN 'content_manager' THEN 40
      WHEN 'support_admin' THEN 30
      WHEN 'coordinator' THEN 20
      WHEN 'viewer' THEN 10
      ELSE 0
    END;
    IF r_rank > v_target_max_rank THEN
      v_target_max_rank := r_rank;
    END IF;
  END LOOP;

  IF NOT v_caller_is_super THEN
    IF v_target_max_rank > 20 AND NOT public.has_permission_for(_actor, 'team.manage') THEN
      RAISE EXCEPTION 'Forbidden: team.manage permission required for staff accounts';
    END IF;
    IF v_target_max_rank >= v_caller_rank THEN
      RAISE EXCEPTION 'Forbidden: cannot remove an account of equal or higher role';
    END IF;
  END IF;

  IF 'super_admin' = ANY(v_target_roles) THEN
    SELECT count(*)::int INTO v_super_count
    FROM public.user_roles
    WHERE role = 'super_admin'::public.app_role;
    IF v_super_count <= 1 THEN
      RAISE EXCEPTION 'Cannot remove the last super_admin';
    END IF;
  END IF;

  -- Remove coordinator event links and coordinator profile row(s) permanently
  IF v_coord.id IS NOT NULL OR v_user_id IS NOT NULL THEN
    DELETE FROM public.coordinator_events
    WHERE coordinator_id IN (
      SELECT id FROM public.coordinators
      WHERE (v_coord.id IS NOT NULL AND id = v_coord.id)
         OR (v_user_id IS NOT NULL AND user_id = v_user_id)
    );

    WITH deleted_coords AS (
      DELETE FROM public.coordinators
      WHERE (v_coord.id IS NOT NULL AND id = v_coord.id)
         OR (v_user_id IS NOT NULL AND user_id = v_user_id)
      RETURNING id
    )
    SELECT id INTO v_deleted_coord_id FROM deleted_coords LIMIT 1;
  END IF;

  -- Unassign unresolved support tickets safely (respecting 0030 state-machine trigger)
  IF v_user_id IS NOT NULL THEN
    UPDATE public.support_queries
    SET assigned_to = NULL,
        status = CASE WHEN status = 'assigned' THEN 'open' ELSE status END
    WHERE assigned_to = v_user_id
      AND status <> 'resolved';

    WITH removed AS (
      DELETE FROM public.user_roles
      WHERE user_id = v_user_id
        AND role <> 'user'::public.app_role
      RETURNING role::text
    )
    SELECT COALESCE(array_agg(role ORDER BY role), ARRAY[]::text[]) INTO v_removed_roles FROM removed;
  END IF;

  IF v_email IS NOT NULL AND v_email <> '' THEN
    DELETE FROM public.staff_invites WHERE email = v_email;
    DELETE FROM public.signup_allowlist WHERE email = v_email;
  END IF;

  IF v_user_id IS NOT NULL THEN
    PERFORM public.revoke_user_auth_sessions(v_user_id);

    SELECT EXISTS (
      SELECT 1 FROM auth.identities
      WHERE user_id = v_user_id AND provider = 'google'
    ) INTO v_has_google_identity;

    SELECT (
      EXISTS (SELECT 1 FROM public.payments WHERE user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.checkouts WHERE user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.certificates WHERE user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.coupon_redemptions WHERE user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.event_entries WHERE user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.attendance WHERE user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.event_registrations WHERE user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.teams WHERE leader_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.export_jobs WHERE requested_by = v_user_id)
      OR EXISTS (SELECT 1 FROM public.teacher_attendance_dispatches WHERE sent_by = v_user_id)
      OR EXISTS (SELECT 1 FROM public.coordinator_duty_attendance WHERE user_id = v_user_id)
    ) INTO v_has_blocking_records;

    v_can_delete_auth_user := (NOT v_has_google_identity) AND (NOT v_has_blocking_records);

    -- Remove email/password staff identity & disable password login if account stays as a student Google user
    IF NOT v_can_delete_auth_user THEN
      IF v_has_google_identity THEN
        DELETE FROM auth.identities
        WHERE user_id = v_user_id
          AND provider = 'email';

        SELECT raw_app_meta_data INTO v_meta
        FROM auth.users
        WHERE id = v_user_id
        FOR UPDATE;

        IF FOUND THEN
          v_meta := COALESCE(v_meta, '{}'::jsonb) - 'must_change_password';
          v_providers := COALESCE(
            (SELECT jsonb_agg(elem)
             FROM jsonb_array_elements_text(COALESCE(v_meta->'providers', '[]'::jsonb)) elem
             WHERE elem <> 'email'),
            '["google"]'::jsonb
          );
          IF jsonb_array_length(v_providers) = 0 THEN
            v_providers := '["google"]'::jsonb;
          END IF;
          v_meta := jsonb_set(v_meta, '{providers}', v_providers, true);
          IF v_meta->>'provider' = 'email' THEN
            v_meta := jsonb_set(v_meta, '{provider}', '"google"'::jsonb, true);
          END IF;

          UPDATE auth.users
          SET raw_app_meta_data = v_meta,
              updated_at = now()
          WHERE id = v_user_id;
        END IF;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (
    actor_id,
    actor_email_masked,
    action,
    table_name,
    record_id,
    changes
  ) VALUES (
    _actor,
    public.mask_audit_email((SELECT email FROM auth.users WHERE id = _actor)),
    'staff.permanently_removed',
    CASE WHEN v_user_id IS NOT NULL THEN 'user_roles' ELSE 'coordinators' END,
    COALESCE(v_user_id::text, v_deleted_coord_id::text),
    jsonb_build_object(
      'target_email_masked', CASE WHEN v_email IS NOT NULL THEN public.mask_audit_email(v_email) ELSE NULL END,
      'removed_roles', v_removed_roles,
      'deleted_coordinator_id', v_deleted_coord_id,
      'can_delete_auth_user', v_can_delete_auth_user,
      'reason', NULLIF(v_reason, '')
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'userId', v_user_id,
    'email', v_email,
    'deletedCoordinatorId', v_deleted_coord_id,
    'removedRoles', v_removed_roles,
    'canDeleteAuthUser', v_can_delete_auth_user
  );
END
$$;

REVOKE ALL ON FUNCTION public.permanently_remove_staff_or_coordinator(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.permanently_remove_staff_or_coordinator(uuid, uuid, uuid, text) TO service_role;
