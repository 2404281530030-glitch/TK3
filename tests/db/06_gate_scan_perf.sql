-- Phase 1 Gate Scan Hardening & Consolidated RPC Tests (rolled back cleanly)

DO $$
DECLARE
  v_run text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  v_admin uuid := gen_random_uuid();
  v_coord_ok uuid := gen_random_uuid();
  v_coord_no uuid := gen_random_uuid();
  v_student uuid := gen_random_uuid();
  v_coord_ok_id uuid;
  v_coord_no_id uuid;
  v_ev_open uuid;
  v_ev_unauth uuid;
  v_ev_closed uuid;
  v_reg_open uuid;
  v_reg_unauth uuid;
  v_reg_closed uuid;
  v_reg_second uuid;
  v_pub_id text := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
  v_res jsonb;
  v_rot int;
  v_dup_caught boolean := false;
BEGIN
  -- 1. Seed users (allowlist email-provider staff accounts for 0003 trigger inside test rollback)
  INSERT INTO public.signup_allowlist (email, note)
  VALUES
    ('p1-adm-' || v_run || '@example.org', 'test'),
    ('p1-cok-' || v_run || '@example.org', 'test'),
    ('p1-cno-' || v_run || '@example.org', 'test')
  ON CONFLICT DO NOTHING;

  INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  VALUES
    (v_admin, '00000000-0000-0000-0000-000000000000', 'p1-adm-' || v_run || '@example.org', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_coord_ok, '00000000-0000-0000-0000-000000000000', 'p1-cok-' || v_run || '@example.org', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_coord_no, '00000000-0000-0000-0000-000000000000', 'p1-cno-' || v_run || '@example.org', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_student, '00000000-0000-0000-0000-000000000000', 'p1-stu-' || v_run || '@example.org', 'x', now(), '{"provider":"google","providers":["google"]}'::jsonb, '{"full_name":"Phase One Student"}'::jsonb, 'authenticated', 'authenticated', now(), now());

  INSERT INTO public.user_roles (user_id, role) VALUES
    (v_admin, 'admin'::public.app_role),
    (v_coord_ok, 'coordinator'::public.app_role),
    (v_coord_no, 'coordinator'::public.app_role)
  ON CONFLICT DO NOTHING;

  UPDATE public.participants
  SET full_name = 'Phase One Student', phone = '9810293847', college = 'KIT Varanasi',
      course = 'B.Tech', year = '2nd Year', city = 'Varanasi', state = 'Uttar Pradesh',
      profile_completed = true, payment_status = 'paid', amount_paid = 200
  WHERE user_id = v_student;

  -- 2. Seed events (one open, one unassigned/unauthorized, one closed checkin window)
  INSERT INTO public.events (slug, title, department, status, checkin_opens_at, checkin_closes_at)
  VALUES
    ('p1-open-' || v_run, 'P1 Open Event', 'Flagship', 'published', now() - interval '1 hour', now() + interval '4 hours')
  RETURNING id INTO v_ev_open;

  INSERT INTO public.events (slug, title, department, status)
  VALUES ('p1-unauth-' || v_run, 'P1 Unauth Event', 'Flagship', 'published')
  RETURNING id INTO v_ev_unauth;

  INSERT INTO public.events (slug, title, department, status, checkin_opens_at, checkin_closes_at)
  VALUES
    ('p1-closed-' || v_run, 'P1 Closed Window', 'Flagship', 'published', now() - interval '4 hours', now() - interval '1 hour')
  RETURNING id INTO v_ev_closed;

  -- 3. Seed coordinators & assignments
  INSERT INTO public.coordinators (email, full_name, status, user_id)
  VALUES ('p1-cok-' || v_run || '@example.org', 'Coord OK', 'active', v_coord_ok)
  RETURNING id INTO v_coord_ok_id;

  INSERT INTO public.coordinators (email, full_name, status, user_id)
  VALUES ('p1-cno-' || v_run || '@example.org', 'Coord NoScan', 'active', v_coord_no)
  RETURNING id INTO v_coord_no_id;

  INSERT INTO public.coordinator_events (coordinator_id, event_id, can_scan_entry)
  VALUES
    (v_coord_ok_id, v_ev_open, true),
    (v_coord_ok_id, v_ev_closed, true),
    (v_coord_no_id, v_ev_unauth, false);

  -- 4. Seed registrations + QR key
  INSERT INTO public.event_registrations (user_id, event_id, event_slug, status)
  VALUES (v_student, v_ev_open, 'p1-open-' || v_run, 'confirmed')
  RETURNING id INTO v_reg_open;

  INSERT INTO public.event_registrations (user_id, event_id, event_slug, status)
  VALUES (v_student, v_ev_unauth, 'p1-unauth-' || v_run, 'confirmed')
  RETURNING id INTO v_reg_unauth;

  INSERT INTO public.event_registrations (user_id, event_id, event_slug, status)
  VALUES (v_student, v_ev_closed, 'p1-closed-' || v_run, 'confirmed')
  RETURNING id INTO v_reg_closed;

  INSERT INTO public.participant_qr_keys (user_id, public_id, secret, rotation)
  VALUES (v_student, v_pub_id, extensions.gen_random_bytes(32), 0);

  -- Verify get_staff_auth_context
  v_res := public.get_staff_auth_context(v_coord_ok);
  ASSERT (v_res->'roles') ? 'coordinator', 'Expected coordinator role';
  ASSERT (v_res->>'coordinatorStatus') = 'active', 'Expected active coordinator status';

  -- Verify gate_scan_preview_context scopes to approved can_scan_entry events
  v_res := public.gate_scan_preview_context(v_coord_ok, v_pub_id);
  ASSERT (v_res->>'ok')::boolean = true, 'Expected ok preview context';
  ASSERT jsonb_array_length(v_res->'matchingEvents') = 2, 'Coord OK should see only 2 assigned can_scan_entry events';

  -- Unauthorized coordinator on confirm_entry -> 'not_allowed'
  v_res := public.confirm_entry(v_coord_no, ARRAY[v_reg_unauth], true, 'qr', NULL);
  ASSERT (v_res->'results'->0->>'outcome') = 'not_allowed', 'Coordinator without can_scan_entry must be rejected with not_allowed';

  -- Unregistered UUID -> 'not_registered'
  v_res := public.confirm_entry(v_coord_ok, ARRAY[gen_random_uuid()], true, 'qr', NULL);
  ASSERT (v_res->'results'->0->>'outcome') = 'not_registered', 'Missing registration must return not_registered';

  -- Closed check-in window for coordinator -> 'not_allowed'
  v_res := public.confirm_entry(v_coord_ok, ARRAY[v_reg_closed], true, 'qr', NULL);
  ASSERT (v_res->'results'->0->>'outcome') = 'not_allowed', 'Closed check-in window must reject coordinator scan';

  -- First valid scan -> 'entered' + rotation bumped
  v_res := public.confirm_entry(v_coord_ok, ARRAY[v_reg_open], true, 'qr', NULL);
  ASSERT (v_res->'results'->0->>'outcome') = 'entered', 'Valid first scan must return entered';

  SELECT rotation INTO v_rot FROM public.participant_qr_keys WHERE user_id = v_student;
  ASSERT v_rot = 1, 'Expected rotation counter to increment to 1';

  -- Double scan -> 'already_entered' and rotation stays 1
  v_res := public.confirm_entry(v_coord_ok, ARRAY[v_reg_open], true, 'qr', NULL);
  ASSERT (v_res->'results'->0->>'outcome') = 'already_entered', 'Double scan must return already_entered';

  SELECT rotation INTO v_rot FROM public.participant_qr_keys WHERE user_id = v_student;
  ASSERT v_rot = 1, 'Already entered scan must not bump rotation again';

  -- uq_event_entries_user_event stops duplicate user+event entry even with distinct registration_id
  UPDATE public.event_registrations SET status = 'cancelled' WHERE id = v_reg_open;
  INSERT INTO public.event_registrations (user_id, event_id, event_slug, status)
  VALUES (v_student, v_ev_open, 'p1-open-' || v_run, 'confirmed')
  RETURNING id INTO v_reg_second;

  BEGIN
    INSERT INTO public.event_entries (registration_id, event_id, user_id, scanned_by)
    VALUES (v_reg_second, v_ev_open, v_student, v_admin);
  EXCEPTION WHEN unique_violation THEN
    v_dup_caught := true;
  END;
  ASSERT v_dup_caught, 'uq_event_entries_user_event must prevent duplicate (user_id, event_id) entries';

  -- Verify confirm_entry returns already_entered gracefully on that second registration_id too
  v_res := public.confirm_entry(v_admin, ARRAY[v_reg_second], true, 'qr', NULL);
  ASSERT (v_res->'results'->0->>'outcome') = 'already_entered', 'confirm_entry must gracefully handle (user_id, event_id) conflict';

  -- Verify service_role-only grants
  ASSERT NOT has_function_privilege('anon', 'public.gate_scan_preview_context(uuid, text)', 'EXECUTE'), 'anon must not execute gate_scan_preview_context';
  ASSERT NOT has_function_privilege('authenticated', 'public.get_staff_auth_context(uuid)', 'EXECUTE'), 'authenticated must not execute get_staff_auth_context';
END $$;
