-- Test: Permanent staff/coordinator removal & global session revocation (rolled back cleanly)
BEGIN;

DO $$
DECLARE
  v_super_id uuid := gen_random_uuid();
  v_admin_id uuid := gen_random_uuid();
  v_google_admin_id uuid := gen_random_uuid();
  v_coord_user_id uuid := gen_random_uuid();
  v_coord_id uuid := gen_random_uuid();
  v_session_id uuid := gen_random_uuid();
  v_ctx jsonb;
  v_revoked_epoch bigint;
  v_rem_res jsonb;
  v_blocked boolean := false;
  v_event_id uuid;
BEGIN
  SELECT id INTO v_event_id FROM public.events LIMIT 1;

  INSERT INTO public.signup_allowlist (email, note)
  VALUES
    ('test_sa@kashiit.ac.in', 'test'),
    ('test_adm@kashiit.ac.in', 'test'),
    ('test_gadm@kashiit.ac.in', 'test'),
    ('test_coord@kashiit.ac.in', 'test')
  ON CONFLICT DO NOTHING;

  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_super_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test_sa@kashiit.ac.in', 'hash', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Test SA"}'::jsonb, now(), now()),
    (v_admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test_adm@kashiit.ac.in', 'hash', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Test Admin"}'::jsonb, now(), now()),
    (v_google_admin_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test_gadm@kashiit.ac.in', 'hash', now(), '{"provider":"google","providers":["google","email"]}'::jsonb, '{"full_name":"Test Google Admin"}'::jsonb, now(), now()),
    (v_coord_user_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test_coord@kashiit.ac.in', 'hash', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Test Coord"}'::jsonb, now(), now());

  INSERT INTO auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
  VALUES
    (gen_random_uuid(), v_google_admin_id, jsonb_build_object('sub', v_google_admin_id::text, 'email', 'test_gadm@kashiit.ac.in'), 'google', v_google_admin_id::text, now(), now(), now()),
    (gen_random_uuid(), v_google_admin_id, jsonb_build_object('sub', v_google_admin_id::text, 'email', 'test_gadm@kashiit.ac.in'), 'email', 'test_gadm@kashiit.ac.in', now(), now(), now());

  INSERT INTO auth.sessions (id, user_id, created_at, updated_at, aal)
  VALUES (v_session_id, v_super_id, now(), now(), 'aal1');

  INSERT INTO public.user_roles (user_id, role)
  VALUES
    (v_super_id, 'super_admin'::public.app_role),
    (v_admin_id, 'admin'::public.app_role),
    (v_google_admin_id, 'admin'::public.app_role),
    (v_google_admin_id, 'user'::public.app_role),
    (v_coord_user_id, 'coordinator'::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  INSERT INTO public.coordinators (id, email, full_name, status, user_id, invited_by, activated_at)
  VALUES (v_coord_id, 'test_coord@kashiit.ac.in', 'Test Coord', 'active', v_coord_user_id, v_super_id, now());

  IF v_event_id IS NOT NULL THEN
    INSERT INTO public.coordinator_events (coordinator_id, event_id, assigned_by)
    VALUES (v_coord_id, v_event_id, v_super_id);
  END IF;

  -- 1. Session context & global session revocation test
  v_ctx := public.get_staff_auth_context(v_super_id);
  IF NOT (v_ctx->'activeSessionIds' @> jsonb_build_array(v_session_id::text)) THEN
    RAISE EXCEPTION 'Expected activeSessionIds to include test session';
  END IF;

  v_revoked_epoch := public.revoke_user_auth_sessions(v_super_id);
  IF v_revoked_epoch <= 0 THEN
    RAISE EXCEPTION 'Expected positive revoked epoch';
  END IF;

  v_ctx := public.get_staff_auth_context(v_super_id);
  IF (v_ctx->>'sessionRevokedAfter')::bigint <> v_revoked_epoch THEN
    RAISE EXCEPTION 'sessionRevokedAfter mismatch';
  END IF;
  IF jsonb_array_length(v_ctx->'activeSessionIds') <> 0 THEN
    RAISE EXCEPTION 'Expected activeSessionIds to be cleared after revoke_user_auth_sessions';
  END IF;

  -- 2. Role ceiling guard: non-super_admin admin cannot remove another admin
  v_blocked := false;
  BEGIN
    PERFORM public.permanently_remove_staff_or_coordinator(v_admin_id, v_google_admin_id, NULL, 'Test');
  EXCEPTION WHEN OTHERS THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'Non-super-admin must not be allowed to remove admin';
  END IF;

  -- 3. Self removal guard
  v_blocked := false;
  BEGIN
    PERFORM public.permanently_remove_staff_or_coordinator(v_super_id, v_super_id, NULL, 'Self');
  EXCEPTION WHEN OTHERS THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'Self-removal must be rejected';
  END IF;

  -- 4. Pure email-only admin permanent removal returns canDeleteAuthUser = true
  v_rem_res := public.permanently_remove_staff_or_coordinator(v_super_id, v_admin_id, NULL, 'Done');
  IF COALESCE((v_rem_res->>'canDeleteAuthUser')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected email-only admin without ledger rows to return canDeleteAuthUser = true';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_admin_id AND role <> 'user'::public.app_role) THEN
    RAISE EXCEPTION 'Admin staff role should be deleted';
  END IF;

  -- 5. Dual Google student + Admin removal preserves Google identity & 'user' role, removes 'admin' & 'email'
  v_rem_res := public.permanently_remove_staff_or_coordinator(v_super_id, v_google_admin_id, NULL, 'Revoke admin');
  IF COALESCE((v_rem_res->>'canDeleteAuthUser')::boolean, true) IS NOT FALSE THEN
    RAISE EXCEPTION 'Expected Google-linked account to preserve auth user (canDeleteAuthUser = false)';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.identities WHERE user_id = v_google_admin_id AND provider = 'email') THEN
    RAISE EXCEPTION 'Staff email identity should be deleted for Google-linked student';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = v_google_admin_id AND provider = 'google') THEN
    RAISE EXCEPTION 'Google OAuth identity must be preserved';
  END IF;

  -- 6. Coordinator permanent removal deletes coordinator + coordinator_events + role
  v_rem_res := public.permanently_remove_staff_or_coordinator(v_super_id, v_coord_user_id, v_coord_id, 'Remove coord');
  IF EXISTS (SELECT 1 FROM public.coordinators WHERE id = v_coord_id) THEN
    RAISE EXCEPTION 'Coordinator row must be permanently deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM public.coordinator_events WHERE coordinator_id = v_coord_id) THEN
    RAISE EXCEPTION 'Coordinator event rows must be permanently deleted';
  END IF;

  -- 7. ACL guard: anon/authenticated cannot invoke revoke_user_auth_sessions or permanently_remove_staff_or_coordinator
  IF has_function_privilege('anon', 'public.revoke_user_auth_sessions(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.revoke_user_auth_sessions(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'revoke_user_auth_sessions must not be executable by anon or authenticated';
  END IF;
  IF has_function_privilege('anon', 'public.permanently_remove_staff_or_coordinator(uuid,uuid,uuid,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.permanently_remove_staff_or_coordinator(uuid,uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'permanently_remove_staff_or_coordinator must not be executable by anon or authenticated';
  END IF;
END $$;

SELECT 'DB_STAFF_DELETE_SESSION_TEST_OK' AS status;

ROLLBACK;
