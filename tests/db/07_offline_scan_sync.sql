-- Phase 2 Offline Scan Desk & Batch Sync Tests (rolled back cleanly)

DO $$
DECLARE
  v_run text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  v_coord_ok uuid := gen_random_uuid();
  v_coord_no uuid := gen_random_uuid();
  v_student uuid := gen_random_uuid();
  v_coord_ok_id uuid;
  v_coord_no_id uuid;
  v_ev_open uuid;
  v_ev_unauth uuid;
  v_reg_open uuid;
  v_reg_unauth uuid;
  v_pub_id text := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
  v_res jsonb;
  v_rot int;
BEGIN
  INSERT INTO public.signup_allowlist (email, note)
  VALUES
    ('p2-cok-' || v_run || '@example.org', 'test'),
    ('p2-cno-' || v_run || '@example.org', 'test')
  ON CONFLICT DO NOTHING;

  INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  VALUES
    (v_coord_ok, '00000000-0000-0000-0000-000000000000', 'p2-cok-' || v_run || '@example.org', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_coord_no, '00000000-0000-0000-0000-000000000000', 'p2-cno-' || v_run || '@example.org', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_student, '00000000-0000-0000-0000-000000000000', 'p2-stu-' || v_run || '@example.org', 'x', now(), '{"provider":"google","providers":["google"]}'::jsonb, '{"full_name":"Phase Two Student"}'::jsonb, 'authenticated', 'authenticated', now(), now());

  INSERT INTO public.user_roles (user_id, role) VALUES
    (v_coord_ok, 'coordinator'::public.app_role),
    (v_coord_no, 'coordinator'::public.app_role)
  ON CONFLICT DO NOTHING;

  UPDATE public.participants
  SET full_name = 'Phase Two Student', phone = '9810293848', college = 'KIT Varanasi',
      course = 'B.Tech', year = '2nd Year', city = 'Varanasi', state = 'Uttar Pradesh',
      profile_completed = true, payment_status = 'paid', amount_paid = 200
  WHERE user_id = v_student;

  INSERT INTO public.events (slug, title, department, status, checkin_opens_at, checkin_closes_at)
  VALUES
    ('p2-open-' || v_run, 'P2 Open Event', 'Flagship', 'published', now() - interval '1 hour', now() + interval '4 hours')
  RETURNING id INTO v_ev_open;

  INSERT INTO public.events (slug, title, department, status)
  VALUES ('p2-unauth-' || v_run, 'P2 Unauth Event', 'Flagship', 'published')
  RETURNING id INTO v_ev_unauth;

  INSERT INTO public.coordinators (email, full_name, status, user_id)
  VALUES ('p2-cok-' || v_run || '@example.org', 'P2 Coord OK', 'active', v_coord_ok)
  RETURNING id INTO v_coord_ok_id;

  INSERT INTO public.coordinators (email, full_name, status, user_id)
  VALUES ('p2-cno-' || v_run || '@example.org', 'P2 Coord NoScan', 'active', v_coord_no)
  RETURNING id INTO v_coord_no_id;

  INSERT INTO public.coordinator_events (coordinator_id, event_id, can_scan_entry)
  VALUES
    (v_coord_ok_id, v_ev_open, true),
    (v_coord_no_id, v_ev_unauth, false);

  INSERT INTO public.event_registrations (user_id, event_id, event_slug, status)
  VALUES (v_student, v_ev_open, 'p2-open-' || v_run, 'confirmed')
  RETURNING id INTO v_reg_open;

  INSERT INTO public.event_registrations (user_id, event_id, event_slug, status)
  VALUES (v_student, v_ev_unauth, 'p2-unauth-' || v_run, 'confirmed')
  RETURNING id INTO v_reg_unauth;

  INSERT INTO public.participant_qr_keys (user_id, public_id, secret, rotation)
  VALUES (v_student, v_pub_id, extensions.gen_random_bytes(32), 0);

  -- 1. Coordinator without can_scan_entry gets not_allowed
  v_res := public.gate_offline_roster(v_coord_no);
  ASSERT (v_res->>'ok')::boolean = false, 'Unapproved coordinator should not download offline roster';

  -- 2. Approved coordinator gets ONLY allowed event and ZERO secret/PII fields
  v_res := public.gate_offline_roster(v_coord_ok);
  ASSERT (v_res->>'ok')::boolean = true, 'Approved coordinator should download offline roster';
  ASSERT jsonb_array_length(v_res->'events') = 1, 'Expected exactly 1 allowed event';
  ASSERT position('secret' in lower(v_res::text)) = 0, 'Offline roster must never contain secrets';
  ASSERT position('9810293848' in v_res::text) = 0, 'Offline roster must never contain student phone';

  -- 3. Batch sync enters allowed registration, rejects unauthorized event, handles duplicate idempotently
  v_res := public.confirm_offline_entries_batch(
    v_coord_ok,
    jsonb_build_array(
      jsonb_build_object('clientEntryId', 'c1', 'registrationId', v_reg_open, 'idCardIssued', true),
      jsonb_build_object('clientEntryId', 'c2', 'registrationId', v_reg_unauth, 'idCardIssued', false),
      jsonb_build_object('clientEntryId', 'c3', 'registrationId', v_reg_open, 'idCardIssued', true)
    )
  );
  ASSERT (v_res->'results'->0->>'outcome') = 'entered', 'First offline entry should succeed';
  ASSERT (v_res->'results'->1->>'outcome') = 'not_allowed', 'Unassigned event should return not_allowed';
  ASSERT (v_res->'results'->2->>'outcome') = 'already_entered', 'Duplicate in batch should return already_entered';

  SELECT rotation INTO v_rot FROM public.participant_qr_keys WHERE user_id = v_student;
  ASSERT v_rot = 1, 'Offline entry sync must bump QR rotation counter';
END $$;
