-- Day 4 transactional DB security tests (runs under BEGIN ... ROLLBACK in scripts/db-test.ts)
-- Tests RLS, events_public column/row filtering, CHECK constraints, FK enforcement,
-- immutable audit_logs PII redaction, public-assets storage policies, and check_can_join guards.

DO $$
DECLARE
  v_admin_uid uuid := '33333333-3333-4333-8333-333333333333';
  v_user_a uuid := '44444444-4444-4444-8444-444444444444';
  v_user_b uuid := '55555555-5555-4555-8555-555555555555';
  v_pub_slug text := 'test-pub-event';
  v_draft_slug text := 'test-draft-event';
  v_arch_slug text := 'test-archived-event';
  v_cnt int;
  v_rec record;
  v_audit record;
  v_secret_col_count int;
  v_denied boolean;
BEGIN
  -- Seed minimal isolated users (allowlist email admin first so 0003 password-signup trigger passes)
  INSERT INTO public.signup_allowlist (email, note)
  VALUES ('d4admin@example.org', 'day4-db-test')
  ON CONFLICT DO NOTHING;

  INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  VALUES
    (v_admin_uid, '00000000-0000-0000-0000-000000000000', 'd4admin@example.org', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Admin Organizer"}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_user_a, '00000000-0000-0000-0000-000000000000', 'd4usera@example.org', 'x', now(), '{"provider":"google","providers":["google"]}'::jsonb, '{"full_name":"Alice Test"}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_user_b, '00000000-0000-0000-0000-000000000000', 'd4userb@example.org', 'x', now(), '{"provider":"google","providers":["google"]}'::jsonb, '{"full_name":"Bob Test"}'::jsonb, 'authenticated', 'authenticated', now(), now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role) VALUES (v_admin_uid, 'admin') ON CONFLICT DO NOTHING;

  UPDATE public.participants
  SET full_name = 'Alice Student',
      phone = '9810293847',
      college = 'KIT Varanasi',
      course = 'B.Tech',
      year = '3rd Year',
      city = 'Varanasi',
      state = 'Uttar Pradesh',
      profile_completed = true,
      payment_status = 'paid',
      amount_paid = 200
  WHERE user_id = v_user_a;

  UPDATE public.participants
  SET full_name = 'Bob Unprofiled',
      profile_completed = false,
      payment_status = 'pending'
  WHERE user_id = v_user_b;

  -- Verify settings / site_settings_public contain zero key/secret/token columns
  SELECT count(*) INTO v_secret_col_count
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name IN ('settings', 'site_settings_public')
    AND column_name ~* '(secret|token|_key|password)';
  IF v_secret_col_count > 0 THEN
    RAISE EXCEPTION 'FAIL: Secret-looking column detected in settings tables';
  END IF;

  -- Switch to admin session to create published, draft, and archived events
  PERFORM set_config('request.jwt.claim.sub', v_admin_uid::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid, 'email', 'd4admin@example.org', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  INSERT INTO public.events (
    slug, title, department, type_label, brief, description, rules, is_team, min_team, max_team,
    starts_at, ends_at, venue, image_url, flagship, fee_amount, seats_total,
    coordinator_name, coordinator_phone, coordinator_email, show_coordinator_contact, admin_notes, status
  ) VALUES
    (v_pub_slug, 'Published Robotics', 'Flagship', 'Hardware', 'Build bots', E'Line 1\nLine 2', ARRAY['No pre-built kits'], true, 2, 4,
     now() + interval '10 days', now() + interval '10 days 4 hours', 'Arena A', '/img/event-hackathon-800.webp', true, 100, 1,
     'Coord Hidden', '9810293847', 'coord@example.org', false, 'SECRET INTERNAL NOTE', 'published'),
    (v_draft_slug, 'Draft Secret Event', 'Flagship', 'Solo', 'Hidden draft', 'Hidden', ARRAY[]::text[], false, 1, 1,
     now() + interval '10 days', now() + interval '10 days 2 hours', 'Lab 1', '/img/event-web-sprint-800.webp', false, 0, 5,
     'Coord Visible', '9810293847', 'coord@example.org', true, 'Internal only', 'draft'),
    (v_arch_slug, 'Archived Old Event', 'Flagship', 'Solo', 'Hidden arch', 'Hidden', ARRAY[]::text[], false, 1, 1,
     now() - interval '10 days', now() - interval '9 days', 'Hall B', '/img/event-quiz-800.webp', false, 0, 5,
     NULL, NULL, NULL, false, 'Old', 'archived');

  -- Verify immutable slug trigger
  v_denied := false;
  BEGIN
    UPDATE public.events SET slug = 'renamed-slug' WHERE slug = v_pub_slug;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL: Event slug mutation should be rejected';
  END IF;

  -- Register User A into v_pub_slug so delete guard can be tested
  RESET ROLE;
  INSERT INTO public.event_registrations (user_id, event_slug) VALUES (v_user_a, v_pub_slug);

  -- Verify hard DELETE blocked when registration exists
  v_denied := false;
  BEGIN
    DELETE FROM public.events WHERE slug = v_pub_slug;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL: Hard delete of event with registrations should fail';
  END IF;

  -- Verify FK rejects unknown event slug
  v_denied := false;
  BEGIN
    INSERT INTO public.event_registrations (user_id, event_slug) VALUES (v_user_a, 'non-existent-slug');
  EXCEPTION WHEN foreign_key_violation THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL: Foreign key must reject registration for unknown slug';
  END IF;

  -- Test CHECK constraints on events
  -- Bad XSS markup
  v_denied := false;
  BEGIN
    INSERT INTO public.events (slug, title, department) VALUES ('bad-xss', '<script>alert(1)</script>', 'Flagship');
  EXCEPTION WHEN check_violation THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL: XSS markup allowed in events.title'; END IF;

  -- Bad host image URL
  v_denied := false;
  BEGIN
    INSERT INTO public.events (slug, title, department, image_url) VALUES ('bad-img', 'BadImg', 'Flagship', 'https://evil.example.org/x.png');
  EXCEPTION WHEN check_violation THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL: External host allowed in events.image_url'; END IF;

  -- Traversal in relative image path
  v_denied := false;
  BEGIN
    INSERT INTO public.events (slug, title, department, image_url) VALUES ('bad-trav', 'BadTrav', 'Flagship', '/../secret.png');
  EXCEPTION WHEN check_violation THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL: Traversal allowed in events.image_url'; END IF;

  -- Team invariant violation
  v_denied := false;
  BEGIN
    INSERT INTO public.events (slug, title, department, is_team, min_team, max_team) VALUES ('bad-team', 'BadTeam', 'Flagship', false, 1, 3);
  EXCEPTION WHEN check_violation THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL: Solo event allowed max_team > 1'; END IF;

  -- End before start
  v_denied := false;
  BEGIN
    INSERT INTO public.events (slug, title, department, starts_at, ends_at)
    VALUES ('bad-dates', 'BadDates', 'Flagship', now() + interval '2 days', now() + interval '1 day');
  EXCEPTION WHEN check_violation THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL: ends_at before starts_at allowed'; END IF;

  -- Verify ANON view projection: sees published only, hides hidden coordinator contact & admin_notes
  SET LOCAL ROLE anon;
  SELECT count(*) INTO v_cnt FROM public.events_public WHERE slug IN (v_draft_slug, v_arch_slug);
  IF v_cnt > 0 THEN
    RAISE EXCEPTION 'FAIL: events_public exposed draft or archived event';
  END IF;

  SELECT * INTO v_rec FROM public.events_public WHERE slug = v_pub_slug;
  IF v_rec.coordinator_phone IS NOT NULL OR v_rec.coordinator_email IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: events_public leaked coordinator contact while show_coordinator_contact=false';
  END IF;
  IF v_rec.seats_left IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'FAIL: Expected seats_left = 0 for 1/1 capacity, got %', v_rec.seats_left;
  END IF;

  -- Anon cannot query base events table directly
  v_denied := false;
  BEGIN
    PERFORM * FROM public.events LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL: anon was allowed to query public.events directly'; END IF;

  -- Anon cannot insert audit_logs or public-assets
  v_denied := false;
  BEGIN
    INSERT INTO public.faqs (question, answer) VALUES ('Hack?', 'No');
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL: anon wrote to faqs'; END IF;

  -- Switch to normal Student User A
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a, 'email', 'd4usera@example.org', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- Non-admin cannot write events, settings, or public-assets
  v_denied := false;
  BEGIN
    UPDATE public.settings SET fee_amount = 1 WHERE id = 1;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  -- Note: RLS WITH CHECK/USING on UPDATE returns 0 rows without error in PG unless no permission; verify unchanged!
  RESET ROLE;
  PERFORM 1 FROM public.settings WHERE id = 1 AND fee_amount = 1;
  IF FOUND THEN
    RAISE EXCEPTION 'FAIL: non-admin modified settings fee_amount';
  END IF;

  SET LOCAL ROLE authenticated;
  v_denied := false;
  BEGIN
    INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('public-assets', 'events/11111111-1111-4111-8111-111111111111.webp', v_user_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL: Student uploaded to public-assets bucket';
  END IF;

  -- Switch back to service_role and verify audit_logs contents, PII masking, and immutability
  RESET ROLE;
  SELECT * INTO v_audit FROM public.audit_logs WHERE table_name = 'events' AND record_id = (SELECT id::text FROM public.events WHERE slug = v_pub_slug) ORDER BY id DESC LIMIT 1;
  IF v_audit.id IS NULL OR v_audit.actor_email_masked NOT LIKE 'd***@%' THEN
    RAISE EXCEPTION 'FAIL: Missing or unmasked audit log for events';
  END IF;

  SELECT * INTO v_audit FROM public.audit_logs WHERE table_name = 'participants' AND record_id = v_user_a::text ORDER BY id DESC LIMIT 1;
  IF v_audit.changes::text LIKE '%9810293847%' OR v_audit.changes::text LIKE '%d4usera@example.org%' THEN
    RAISE EXCEPTION 'FAIL: Raw phone or email leaked into participants audit log';
  END IF;

  v_denied := false;
  BEGIN
    DELETE FROM public.audit_logs;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL: service_role was allowed to delete audit_logs'; END IF;

  -- Verify check_can_join seat cap & draft rejection
  v_denied := false;
  BEGIN
    PERFORM public.check_can_join(v_user_a, v_draft_slug);
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL: check_can_join allowed draft event'; END IF;

  -- Seats full for v_pub_slug (seats_total=1, taken=1) for User B (first give User B completed paid profile)
  UPDATE public.participants
  SET full_name = 'Bob Paid', phone = '9810293848', college = 'KIT', course = 'B.Tech', year = '2nd Year',
      city = 'Varanasi', state = 'Uttar Pradesh', profile_completed = true, payment_status = 'paid'
  WHERE user_id = v_user_b;

  v_denied := false;
  BEGIN
    PERFORM public.check_can_join(v_user_b, v_pub_slug);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%Event is full%' THEN
      v_denied := true;
    END IF;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'FAIL: check_can_join failed to enforce seats_total capacity'; END IF;
END $$;
