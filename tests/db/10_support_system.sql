-- Phase 1 Support System Hardening Security, State-Machine & RLS Test Suite
-- Executes cleanly inside a rollback-only transaction via scripts/db-test.ts.

DO $$
DECLARE
  v_run text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  v_admin uuid := gen_random_uuid();
  v_stu_a uuid := gen_random_uuid();
  v_stu_b uuid := gen_random_uuid();
  v_coord_nosup uuid := gen_random_uuid();
  v_sup1 uuid := gen_random_uuid();
  v_sup2 uuid := gen_random_uuid();
  v_coord_nosup_id uuid;
  v_ev uuid;
  v_checkout_a uuid;
  v_res jsonb;
  v_q1 uuid;
  v_q2 uuid;
  v_ticket1 text;
  v_cnt int;
  v_denied boolean;
  v_err text;
  i int;
BEGIN
  -- 1. Seed allowlisted staff emails + auth users + roles + participants
  INSERT INTO public.signup_allowlist (email, note)
  VALUES
    ('sup-adm-' || v_run || '@example.org', 'test'),
    ('sup-nosup-' || v_run || '@example.org', 'test'),
    ('sup-c1-' || v_run || '@example.org', 'test'),
    ('sup-c2-' || v_run || '@example.org', 'test')
  ON CONFLICT DO NOTHING;

  INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  VALUES
    (v_admin, '00000000-0000-0000-0000-000000000000', 'sup-adm-' || v_run || '@example.org', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_coord_nosup, '00000000-0000-0000-0000-000000000000', 'sup-nosup-' || v_run || '@example.org', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_sup1, '00000000-0000-0000-0000-000000000000', 'sup-c1-' || v_run || '@example.org', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_sup2, '00000000-0000-0000-0000-000000000000', 'sup-c2-' || v_run || '@example.org', 'x', now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_stu_a, '00000000-0000-0000-0000-000000000000', 'sup-stua-' || v_run || '@example.org', 'x', now(), '{"provider":"google","providers":["google"]}'::jsonb, '{"full_name":"Student Alpha"}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_stu_b, '00000000-0000-0000-0000-000000000000', 'sup-stub-' || v_run || '@example.org', 'x', now(), '{"provider":"google","providers":["google"]}'::jsonb, '{"full_name":"Student Beta"}'::jsonb, 'authenticated', 'authenticated', now(), now());

  INSERT INTO public.user_roles (user_id, role) VALUES
    (v_admin, 'admin'::public.app_role),
    (v_coord_nosup, 'coordinator'::public.app_role),
    (v_sup1, 'coordinator'::public.app_role),
    (v_sup2, 'coordinator'::public.app_role)
  ON CONFLICT DO NOTHING;

  UPDATE public.participants
  SET full_name = 'Student Alpha',
      email = 'stua-' || v_run || '@example.org',
      phone = '9876543210',
      college = 'KIT Varanasi',
      course = 'B.Tech',
      year = '3rd',
      city = 'Varanasi',
      state = 'Uttar Pradesh',
      profile_completed = true
  WHERE user_id = v_stu_a;

  UPDATE public.participants
  SET full_name = 'Student Beta',
      email = 'stub-' || v_run || '@example.org',
      phone = '9876543211',
      college = 'IIT BHU',
      course = 'B.Tech',
      year = '2nd',
      city = 'Varanasi',
      state = 'Uttar Pradesh',
      profile_completed = true
  WHERE user_id = v_stu_b;

  SELECT id INTO v_ev FROM public.events WHERE status = 'published' LIMIT 1;
  IF v_ev IS NULL THEN
    SELECT id INTO v_ev FROM public.events LIMIT 1;
    IF v_ev IS NOT NULL THEN
      UPDATE public.events SET status = 'published' WHERE id = v_ev;
    ELSE
      INSERT INTO public.events (slug, title, department, status)
      VALUES (
        'sup-ev-' || v_run,
        'Support Test Event',
        COALESCE((SELECT name FROM public.event_departments ORDER BY sort_order ASC LIMIT 1), 'Flagship'),
        'published'
      )
      RETURNING id INTO v_ev;
    END IF;
  END IF;

  INSERT INTO public.coordinators (email, full_name, status, user_id, can_handle_support)
  VALUES ('sup-nosup-' || v_run || '@example.org', 'Event Coord Only', 'active', v_coord_nosup, false)
  RETURNING id INTO v_coord_nosup_id;

  INSERT INTO public.coordinator_events (coordinator_id, event_id)
  VALUES (v_coord_nosup_id, v_ev);

  INSERT INTO public.coordinators (email, full_name, status, user_id, can_handle_support)
  VALUES
    ('sup-c1-' || v_run || '@example.org', 'Support Desk One', 'active', v_sup1, true),
    ('sup-c2-' || v_run || '@example.org', 'Support Desk Two', 'active', v_sup2, true);

  INSERT INTO public.checkouts (user_id, idempotency_key, pass_fee_paise, events_fee_paise, total_paise, expires_at)
  VALUES (v_stu_a, 'sup_co_' || v_run, 19900, 0, 19900, now() + interval '1 hour')
  RETURNING id INTO v_checkout_a;

  -- 2. Student A creates ticket -> SUP-XXXXXX + IDOR check for Student B
  v_res := public.create_support_query_v2(
    v_stu_a,
    'registration',
    'Team invite issue ' || v_run,
    'Cannot add my teammate to the hackathon squad.',
    v_ev,
    NULL,
    v_checkout_a,
    'normal'
  );
  v_q1 := (v_res->>'id')::uuid;
  v_ticket1 := v_res->>'ticketNumber';
  IF v_ticket1 IS NULL OR v_ticket1 !~ '^SUP-[0-9]{6,}$' OR (v_res->>'status') <> 'open' THEN
    RAISE EXCEPTION 'create_support_query_v2 returned invalid payload: %', v_res;
  END IF;

  -- IDOR: Student B cannot link Student A checkout
  v_denied := false;
  BEGIN
    PERFORM public.create_support_query_v2(
      v_stu_b,
      'payment',
      'Hijack attempt',
      'Trying to attach another student checkout reference.',
      NULL,
      NULL,
      v_checkout_a,
      'normal'
    );
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
    v_err := SQLERRM;
  END;
  IF NOT v_denied OR position('forbidden:' in v_err) = 0 THEN
    RAISE EXCEPTION 'Student B was allowed to reference Student A checkout!';
  END IF;

  -- Student A creates a second unassigned ticket (q2)
  v_res := public.create_support_query_v2(
    v_stu_a,
    'general',
    'Second question ' || v_run,
    'Where is registration desk on day 1?',
    NULL,
    NULL,
    NULL,
    'normal'
  );
  v_q2 := (v_res->>'id')::uuid;

  -- 3. Anon denial
  SET LOCAL ROLE anon;
  v_denied := false;
  BEGIN
    EXECUTE 'SELECT count(*) FROM public.support_queries' INTO v_cnt;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'anon role was able to query support_queries!';
  END IF;
  RESET ROLE;

  -- 4. Cross-student denial + column-level protection (Student B & Student A)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stu_b::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_stu_b::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_cnt FROM public.support_queries WHERE id IN (v_q1, v_q2);
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'Student B saw Student A support queries (count=%)', v_cnt;
  END IF;

  -- Raw email/mobile column SELECT denied
  v_denied := false;
  BEGIN
    EXECUTE 'SELECT email FROM public.support_queries LIMIT 1';
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'authenticated role could SELECT raw email from support_queries!';
  END IF;
  RESET ROLE;

  -- Student A sees own rows, cannot UPDATE status/assigned_to directly
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stu_a::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_stu_a::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_cnt FROM public.support_queries WHERE id IN (v_q1, v_q2);
  IF v_cnt <> 2 THEN
    RAISE EXCEPTION 'Student A did not see both own queries (count=%)', v_cnt;
  END IF;

  v_denied := false;
  BEGIN
    UPDATE public.support_queries SET status = 'resolved' WHERE id = v_q1;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Student A directly updated support_queries.status!';
  END IF;
  RESET ROLE;

  -- Student A cannot pass status via add_support_message or call resolve_support_query
  v_denied := false;
  BEGIN
    PERFORM public.add_support_message(v_stu_a, v_q1, 'Trying to force status', 'in_progress');
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Student A changed status through add_support_message!';
  END IF;

  v_denied := false;
  BEGIN
    PERFORM public.resolve_support_query(v_stu_a, v_q1, 'Self resolve');
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Student A resolved their own query!';
  END IF;

  -- 5. Open-query cap (max 5 active queries per student)
  FOR i IN 3..5 LOOP
    PERFORM public.create_support_query_v2(
      v_stu_a,
      'general',
      'Open cap query ' || i || ' ' || v_run,
      'Testing maximum active query limit per student account.',
      NULL, NULL, NULL, 'normal'
    );
  END LOOP;

  v_denied := false;
  BEGIN
    PERFORM public.create_support_query_v2(
      v_stu_a,
      'general',
      'Sixth active query ' || v_run,
      'This should be blocked because 5 are already open.',
      NULL, NULL, NULL, 'normal'
    );
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
    v_err := SQLERRM;
  END;
  IF NOT v_denied OR position('open_query_limit_reached:' in v_err) = 0 THEN
    RAISE EXCEPTION 'Student A bypassed 5 active query cap! err=%', v_err;
  END IF;

  -- 6. Event coordinator WITHOUT can_handle_support cannot see or receive assignment even for same event
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_coord_nosup::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_coord_nosup::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_cnt FROM public.support_queries WHERE id IN (v_q1, v_q2);
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'Event-only coordinator saw support queries for their event!';
  END IF;
  RESET ROLE;

  v_denied := false;
  BEGIN
    PERFORM public.assign_support_query(v_admin, v_q1, v_coord_nosup);
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Assigned query to coordinator without can_handle_support!';
  END IF;

  -- 7. Assign to Support Coordinator S1: sees ONLY q1, gets audited contact, replies -> in_progress
  v_res := public.assign_support_query(v_admin, v_q1, v_sup1);
  IF (v_res->>'status') <> 'assigned' THEN
    RAISE EXCEPTION 'assign_support_query failed: %', v_res;
  END IF;

  -- S1 via RLS sees q1 only (not q2)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_sup1::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_sup1::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_cnt FROM public.support_queries WHERE id IN (v_q1, v_q2);
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'Support coordinator S1 saw wrong count (expected 1, got %)', v_cnt;
  END IF;

  -- Raw email column still denied over PostgREST
  v_denied := false;
  BEGIN
    EXECUTE 'SELECT mobile FROM public.support_queries LIMIT 1';
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Support coordinator could SELECT raw mobile from support_queries!';
  END IF;
  RESET ROLE;

  -- Unassigned Support Coordinator S2 denied on q1 (RLS + RPCs + Contact)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_sup2::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_sup2::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_cnt FROM public.support_queries WHERE id = v_q1;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'Unassigned Support Coordinator S2 saw q1!';
  END IF;
  RESET ROLE;

  v_denied := false;
  BEGIN
    PERFORM public.get_support_query_contact(v_sup2, v_q1);
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Unassigned S2 accessed student contact!';
  END IF;

  -- S1 accesses audited contact RPC + replies
  v_res := public.get_support_query_contact(v_sup1, v_q1);
  IF (v_res->>'phone') <> '9876543210' OR position('@example.org' in (v_res->>'email')) = 0 THEN
    RAISE EXCEPTION 'get_support_query_contact failed: %', v_res;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.audit_logs
    WHERE action = 'support.contact_view' AND record_id = v_q1::text AND actor_id = v_sup1
  ) THEN
    RAISE EXCEPTION 'Contact view audit log missing!';
  END IF;

  v_res := public.add_support_message(v_sup1, v_q1, 'Checking your team squad settings now.', 'in_progress');
  IF (v_res->>'status') <> 'in_progress' THEN
    RAISE EXCEPTION 'Support coordinator reply did not transition to in_progress: %', v_res;
  END IF;

  -- 8. Reassign q1 from S1 -> S2: S1 loses access immediately!
  v_res := public.assign_support_query(v_admin, v_q1, v_sup2);
  IF (v_res->>'assignedTo')::uuid <> v_sup2 THEN
    RAISE EXCEPTION 'Reassign to S2 failed: %', v_res;
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_sup1::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_sup1::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO v_cnt FROM public.support_queries WHERE id = v_q1;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'Former coordinator S1 retained RLS visibility after reassignment!';
  END IF;

  SELECT count(*) INTO v_cnt FROM public.support_query_messages WHERE query_id = v_q1;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'Former coordinator S1 retained thread visibility after reassignment!';
  END IF;
  RESET ROLE;

  v_denied := false;
  BEGIN
    PERFORM public.get_support_query_contact(v_sup1, v_q1);
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Former coordinator S1 still accessed student contact after reassignment!';
  END IF;

  -- Check list_coordinator_assigned_queries excludes non-support coordinators and hides raw PII
  v_denied := false;
  BEGIN
    PERFORM public.list_coordinator_assigned_queries(v_coord_nosup, 'active', 1, 20);
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'list_coordinator_assigned_queries allowed coordinator without can_handle_support!';
  END IF;

  v_res := public.list_coordinator_assigned_queries(v_sup2, 'active', 1, 20);
  IF (v_res->>'activeCount')::int <> 1 OR ((v_res->'rows'->0) ? 'email') OR ((v_res->'rows'->0) ? 'mobile') THEN
    RAISE EXCEPTION 'list_coordinator_assigned_queries active check failed or leaked contact: %', v_res;
  END IF;

  -- 9. Resolve q1 by S2 -> contact locked, replies blocked, illegal DB state transitions blocked
  v_res := public.resolve_support_query(v_sup2, v_q1, 'Added teammate manually and confirmed registration.');
  IF (v_res->>'status') <> 'resolved' THEN
    RAISE EXCEPTION 'resolve_support_query failed: %', v_res;
  END IF;

  v_res := public.list_coordinator_assigned_queries(v_sup2, 'resolved', 1, 20);
  IF (v_res->>'activeCount')::int <> 0 OR (v_res->>'resolvedCount')::int <> 1 THEN
    RAISE EXCEPTION 'list_coordinator_assigned_queries resolved counts mismatch: %', v_res;
  END IF;

  -- Contact locked for S2 once resolved
  v_denied := false;
  BEGIN
    PERFORM public.get_support_query_contact(v_sup2, v_q1);
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
    v_err := SQLERRM;
  END;
  IF NOT v_denied OR position('contact_closed:' in v_err) = 0 THEN
    RAISE EXCEPTION 'Coordinator accessed student contact after resolution! err=%', v_err;
  END IF;

  -- Reply blocked while resolved
  v_denied := false;
  BEGIN
    PERFORM public.add_support_message(v_sup2, v_q1, 'Post-resolve reply attempt', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Reply succeeded on resolved query!';
  END IF;

  -- Illegal state transition guard (resolved -> open / in_progress rejected even at table level)
  v_denied := false;
  BEGIN
    UPDATE public.support_queries SET status = 'in_progress' WHERE id = v_q1;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Illegal transition resolved -> in_progress was NOT blocked by trigger!';
  END IF;

  -- Coordinator cannot reopen resolved query
  v_denied := false;
  BEGIN
    PERFORM public.reopen_support_query(v_sup2, v_q1, 'Coordinator reopen attempt');
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Coordinator was allowed to reopen resolved query!';
  END IF;

  -- Student A CAN reopen within 7 days
  v_res := public.reopen_support_query(v_stu_a, v_q1, 'Need updated team receipt too');
  IF (v_res->>'status') <> 'reopened' OR (v_res->>'reopenCount')::int <> 1 THEN
    RAISE EXCEPTION 'Student A reopen within 7 days failed: %', v_res;
  END IF;

  -- Re-resolve q1 and simulate > 7 days old: student denied, admin allowed
  PERFORM public.resolve_support_query(v_sup2, v_q1, 'Sent receipt.');
  UPDATE public.support_queries SET resolved_at = now() - interval '8 days' WHERE id = v_q1;

  v_denied := false;
  BEGIN
    PERFORM public.reopen_support_query(v_stu_a, v_q1, 'Late reopen');
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
    v_err := SQLERRM;
  END;
  IF NOT v_denied OR position('reopen_window_expired:' in v_err) = 0 THEN
    RAISE EXCEPTION 'Student A bypassed 7-day reopen window! err=%', v_err;
  END IF;

  v_res := public.reopen_support_query(v_admin, v_q1, 'Admin escalated reopen');
  IF (v_res->>'status') <> 'reopened' OR (v_res->>'reopenCount')::int <> 2 THEN
    RAISE EXCEPTION 'Admin reopen failed: %', v_res;
  END IF;
END $$;
