-- DB Security Verification for 0025_event_portals_entry_qr.sql (runs inside rolled-back tx)
DO $$
DECLARE
  v_student uuid := '11111111-1111-4111-8111-111111111101';
  v_coord_a uuid := '11111111-1111-4111-8111-111111111102';
  v_coord_b uuid := '11111111-1111-4111-8111-111111111103';
  v_ev_1 uuid;
  v_ev_2 uuid;
  v_reg_1 uuid;
  v_coord_a_row uuid;
  v_coord_b_row uuid;
  v_portal jsonb;
  v_contacts jsonb;
  v_confirm jsonb;
  v_err text;
BEGIN
  -- Ensure two events exist
  SELECT id INTO v_ev_1 FROM public.events ORDER BY sort_order LIMIT 1;
  SELECT id INTO v_ev_2 FROM public.events ORDER BY sort_order OFFSET 1 LIMIT 1;
  IF v_ev_1 IS NULL OR v_ev_2 IS NULL THEN
    RAISE EXCEPTION 'Expected at least 2 seeded events for DB test';
  END IF;

  -- Seed synthetic auth users cleanly inside tx
  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, raw_app_meta_data)
  VALUES
    (v_student, 'qrtest-student@example.com', 'x', now(), '{"provider":"google"}'::jsonb),
    (v_coord_a, 'qrtest-coorda@example.com', 'x', now(), '{"provider":"email"}'::jsonb),
    (v_coord_b, 'qrtest-coordb@example.com', 'x', now(), '{"provider":"email"}'::jsonb)
  ON CONFLICT (id) DO NOTHING;

  UPDATE public.participants
  SET full_name = 'QR Test Student',
      phone = '9812345678',
      college = 'KIT Varanasi',
      course = 'B.Tech',
      year = '3rd Year',
      city = 'Varanasi',
      state = 'Uttar Pradesh',
      profile_completed = true,
      payment_status = 'paid',
      amount_paid = 299
  WHERE user_id = v_student;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (v_coord_a, 'coordinator'), (v_coord_b, 'coordinator')
  ON CONFLICT (user_id, role) DO NOTHING;

  INSERT INTO public.coordinators (email, full_name, public_contact_phone, status, user_id)
  VALUES
    ('qrtest-coorda@example.com', 'Coord A', '9876500001', 'active', v_coord_a),
    ('qrtest-coordb@example.com', 'Coord B', '9876500002', 'active', v_coord_b)
  RETURNING id INTO v_coord_b_row;

  SELECT id INTO v_coord_a_row FROM public.coordinators WHERE user_id = v_coord_a;

  INSERT INTO public.coordinator_events (coordinator_id, event_id, can_scan_entry, can_see_contact)
  VALUES
    (v_coord_a_row, v_ev_1, true, false),
    (v_coord_b_row, v_ev_2, false, false)
  ON CONFLICT (coordinator_id, event_id) DO NOTHING;

  INSERT INTO public.event_registrations (user_id, event_id, event_slug, status)
  SELECT v_student, e.id, e.slug, 'confirmed'
  FROM public.events e WHERE e.id = v_ev_1
  RETURNING id INTO v_reg_1;

  -- 1. Contacts must be empty BEFORE entry
  SELECT public.my_event_contacts(v_student) INTO v_contacts;
  IF jsonb_array_length(v_contacts) <> 0 THEN
    RAISE EXCEPTION 'Expected 0 contacts before entry, got %', v_contacts;
  END IF;

  -- 2. Coordinator B must be blocked from Event 1 portal
  BEGIN
    PERFORM public.event_portal_participants(v_coord_b, v_ev_1, 'registered', '', 1, 25);
    RAISE EXCEPTION 'Coordinator B should not read Event 1 portal';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
    IF v_err NOT LIKE '%Forbidden%' THEN RAISE; END IF;
  END;

  -- 3. Coordinator A reads Event 1 portal, phone/email must be NULL when can_see_contact = false
  SELECT public.event_portal_participants(v_coord_a, v_ev_1, 'registered', '', 1, 25) INTO v_portal;
  IF (v_portal->'items'->0->>'phone') IS NOT NULL THEN
    RAISE EXCEPTION 'Expected phone to be redacted when can_see_contact=false';
  END IF;

  -- 4. Confirm entry via Coordinator A -> succeeds once, second attempt reports already_entered
  SELECT public.confirm_entry(v_coord_a, ARRAY[v_reg_1], true, 'qr', NULL) INTO v_confirm;
  IF (v_confirm->'results'->0->>'outcome') <> 'entered' THEN
    RAISE EXCEPTION 'Expected entered, got %', v_confirm;
  END IF;

  SELECT public.confirm_entry(v_coord_a, ARRAY[v_reg_1], true, 'qr', NULL) INTO v_confirm;
  IF (v_confirm->'results'->0->>'outcome') <> 'already_entered' THEN
    RAISE EXCEPTION 'Expected already_entered on second confirm, got %', v_confirm;
  END IF;

  -- 5. Contacts now visible after entry
  SELECT public.my_event_contacts(v_student) INTO v_contacts;
  IF jsonb_array_length(v_contacts) <> 1 THEN
    RAISE EXCEPTION 'Expected 1 contact after entry, got %', v_contacts;
  END IF;

  -- 6. Disabling Coordinator A cuts portal access immediately
  UPDATE public.coordinators SET status = 'disabled' WHERE id = v_coord_a_row;
  IF public.is_assigned_staff(v_coord_a, v_ev_1) THEN
    RAISE EXCEPTION 'Disabled coordinator must lose is_assigned_staff immediately';
  END IF;
END $$;
