-- Tests for migration 0034_security_audit_hardening.sql (always rolled back cleanly).
DO $$
DECLARE
  v_run text := replace(gen_random_uuid()::text, '-', '');
  v_stu_a uuid := gen_random_uuid();
  v_stu_b uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_dept text;
  v_ev_id uuid;
  v_ev_slug text := 'sec-audit-ev-' || left(v_run, 8);
  v_reg_a uuid;
  v_reg_b uuid;
  v_team_id uuid;
  v_res jsonb;
  v_ctx jsonb;
BEGIN
  -- 1. Seed synthetic users, department & event
  INSERT INTO public.signup_allowlist (email, note)
  VALUES ('sec-adm-' || v_run || '@example.com', 'ephemeral_test');

  INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, created_at, updated_at)
  VALUES
    (v_stu_a, 'sec-a-' || v_run || '@example.com', 'x', now(), '{"provider":"google","providers":["google"]}'::jsonb, now(), now()),
    (v_stu_b, 'sec-b-' || v_run || '@example.com', 'x', now(), '{"provider":"google","providers":["google"]}'::jsonb, now(), now()),
    (v_admin, 'sec-adm-' || v_run || '@example.com', 'x', now(), '{"provider":"email","providers":["email"],"must_change_password":true}'::jsonb, now(), now());

  INSERT INTO public.user_roles (user_id, role) VALUES (v_admin, 'admin');

  UPDATE public.participants
  SET full_name = 'Paid Student', phone = '9811111111', college = 'KIT', course = 'B.Tech', year = '2nd Year',
      city = 'Varanasi', state = 'Uttar Pradesh', profile_completed = true
  WHERE user_id = v_stu_a;

  PERFORM set_config('app.ledger_settlement', 'on', true);
  UPDATE public.participants
  SET payment_status = 'paid', amount_paid = 199, razorpay_payment_id = 'pay_sec_' || left(v_run, 8), paid_at = now()
  WHERE user_id = v_stu_a;
  PERFORM set_config('app.ledger_settlement', '', true);

  SELECT name INTO v_dept FROM public.event_departments ORDER BY sort_order LIMIT 1;
  IF v_dept IS NULL THEN
    v_dept := 'SecDept-' || left(v_run, 8);
    INSERT INTO public.event_departments (name, is_active) VALUES (v_dept, true);
  END IF;

  INSERT INTO public.events (slug, title, department, status, is_team, min_team, max_team)
  VALUES (v_ev_slug, 'Sec Audit Event', v_dept, 'published', true, 1, 4)
  RETURNING id INTO v_ev_id;

  INSERT INTO public.event_registrations (user_id, event_id, event_slug, status)
  VALUES (v_stu_a, v_ev_id, v_ev_slug, 'confirmed')
  RETURNING id INTO v_reg_a;

  INSERT INTO public.event_registrations (user_id, event_id, event_slug, status)
  VALUES (v_stu_b, v_ev_id, v_ev_slug, 'confirmed')
  RETURNING id INTO v_reg_b;

  -- 2. confirm_qr_entry rejects cross-participant registration_id even for admin verifier
  v_res := public.confirm_qr_entry(v_admin, v_stu_a, ARRAY[v_reg_b], true);
  IF (v_res->'results'->0->>'outcome') <> 'not_allowed' THEN
    RAISE EXCEPTION 'Expected not_allowed for mismatched QR owner, got %', v_res;
  END IF;

  -- Valid owner succeeds atomically
  v_res := public.confirm_qr_entry(v_admin, v_stu_a, ARRAY[v_reg_a], true);
  IF (v_res->'results'->0->>'outcome') <> 'entered' THEN
    RAISE EXCEPTION 'Expected entered for matching QR owner, got %', v_res;
  END IF;

  -- 3. Mixed-user confirm_entry must reject mixed array
  BEGIN
    PERFORM public.confirm_entry(v_admin, ARRAY[v_reg_a, v_reg_b], true, 'qr', NULL);
    RAISE EXCEPTION 'Expected mixed-user confirm_entry to raise exception';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%same participant%' THEN
      RAISE;
    END IF;
  END;

  -- 4. get_staff_auth_context exposes mustChangePassword & hasVerifiedMfa
  v_ctx := public.get_staff_auth_context(v_admin);
  IF COALESCE((v_ctx->>'mustChangePassword')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected mustChangePassword=true in get_staff_auth_context';
  END IF;
  IF COALESCE((v_ctx->>'hasVerifiedMfa')::boolean, true) IS NOT FALSE THEN
    RAISE EXCEPTION 'Expected hasVerifiedMfa=false without enrolled factor';
  END IF;

  -- 5. authenticated cross-user enumeration checks on has_role and is_team_member return false
  INSERT INTO public.teams (event_id, event_slug, name, leader_id)
  VALUES (v_ev_id, v_ev_slug, 'SecTeam', v_stu_a)
  RETURNING id INTO v_team_id;

  UPDATE public.event_registrations SET team_id = v_team_id WHERE id = v_reg_a;

  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stu_b::text, 'role', 'authenticated', 'aal', 'aal1')::text, true);

  IF public.has_role(v_admin, 'admin'::public.app_role) IS TRUE THEN
    RAISE EXCEPTION 'Cross-user has_role enumeration must return false';
  END IF;

  IF public.is_team_member(v_team_id, v_stu_a) IS TRUE THEN
    RAISE EXCEPTION 'Cross-user is_team_member enumeration must return false';
  END IF;

  PERFORM set_config('role', 'postgres', true);
END $$;
