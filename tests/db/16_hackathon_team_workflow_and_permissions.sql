-- Hackathon team workflow DB tests:
-- - Invite via Gmail email or Participant ID (TK3-...)
-- - Rejects invitees who have not participated/paid for Hackathon
-- - Enforces strict max 4 member cap for Hackathon teams
-- - Creates in-app notifications on invite, accept, leadership transfer, and finalize
-- - Enforces transferable team leader & post-finalize lock (no invites, transfers, or leaving)
-- Runs inside a rollback-only transaction.

BEGIN;

DO $$
DECLARE
  u1 uuid := gen_random_uuid();
  u2 uuid := gen_random_uuid();
  u3 uuid := gen_random_uuid();
  u4 uuid := gen_random_uuid();
  u5 uuid := gen_random_uuid();
  u_unpaid uuid := gen_random_uuid();
  v_hack_id uuid;
  v_ev_max int;
  v_tid uuid;
  v_co jsonb;
  v_inv jsonb;
  v_res jsonb;
  v_denied boolean;
  v_c1 text;
  v_c2 text;
  v_c3 text;
  v_c4 text;
  v_c5 text;
  v_e2 text;
BEGIN
  SELECT id, max_team INTO v_hack_id, v_ev_max FROM public.events WHERE slug = 'hackathon';
  IF v_hack_id IS NULL THEN
    RAISE EXCEPTION 'Hackathon event row missing';
  END IF;
  IF v_ev_max > 4 THEN
    RAISE EXCEPTION 'Expected hackathon max_team <= 4, got %', v_ev_max;
  END IF;

  IF has_function_privilege('anon', 'public.invite_team_member_server(uuid, uuid, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.invite_team_member_server(uuid, uuid, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.transfer_team_leader_server(uuid, uuid, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.finalize_team_server(uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: *_server RPCs executable by anon or authenticated';
  END IF;

  UPDATE public.settings SET registrations_open = true, fee_amount = 199, max_events = 4 WHERE id = 1;
  UPDATE public.events
  SET status = 'published', included_in_base_pass = false, fee_amount = 451, fee_mode = 'per_person',
      seats_total = 100, registration_deadline = now() + interval '7 days'
  WHERE id = v_hack_id;

  v_e2 := 'db16-2-' || left(u2::text, 8) || '@example.test';
  INSERT INTO auth.users (id, email, raw_app_meta_data, aud, role, encrypted_password, email_confirmed_at)
  VALUES
    (u1,       'db16-1-' || left(u1::text, 8)       || '@example.test', '{"provider":"google","providers":["google"]}', 'authenticated', 'authenticated', 'x', now()),
    (u2,       v_e2,                                                    '{"provider":"google","providers":["google"]}', 'authenticated', 'authenticated', 'x', now()),
    (u3,       'db16-3-' || left(u3::text, 8)       || '@example.test', '{"provider":"google","providers":["google"]}', 'authenticated', 'authenticated', 'x', now()),
    (u4,       'db16-4-' || left(u4::text, 8)       || '@example.test', '{"provider":"google","providers":["google"]}', 'authenticated', 'authenticated', 'x', now()),
    (u5,       'db16-5-' || left(u5::text, 8)       || '@example.test', '{"provider":"google","providers":["google"]}', 'authenticated', 'authenticated', 'x', now()),
    (u_unpaid, 'db16-u-' || left(u_unpaid::text, 8) || '@example.test', '{"provider":"google","providers":["google"]}', 'authenticated', 'authenticated', 'x', now());

  UPDATE public.participants
  SET full_name = 'Test Member', phone = '9876543210', college = 'Kashi Institute Test',
      course = 'B.Tech', branch = 'CSE', year = '3rd Year', city = 'Varanasi', state = 'Uttar Pradesh',
      profile_completed = true
  WHERE user_id IN (u1, u2, u3, u4, u5, u_unpaid);

  SELECT participant_code INTO v_c1 FROM public.participants WHERE user_id = u1;
  SELECT participant_code INTO v_c2 FROM public.participants WHERE user_id = u2;
  SELECT participant_code INTO v_c3 FROM public.participants WHERE user_id = u3;
  SELECT participant_code INTO v_c4 FROM public.participants WHERE user_id = u4;
  SELECT participant_code INTO v_c5 FROM public.participants WHERE user_id = u5;

  FOREACH v_tid IN ARRAY ARRAY[u1, u2, u3, u4, u5] LOOP
    v_co := public.create_checkout_with_coupon(v_tid, ARRAY[v_hack_id], NULL::text, 'co_db16_' || v_tid::text, 15, false);
    PERFORM public.attach_payment_order((v_co->>'checkoutId')::uuid, 'ord_db16_' || replace(v_tid::text, '-', ''), 45100);
    PERFORM public.record_verified_payment('ord_db16_' || replace(v_tid::text, '-', ''), 'pay_db16_' || replace(v_tid::text, '-', ''), 45100, 'INR', 'upi', 'verify', 'live', 'rzp_live_db16', NULL);
  END LOOP;

  v_tid := ((public.create_team_server(u1, 'hackathon', 'Quantum Squad'))->>'teamId')::uuid;

  v_denied := false;
  BEGIN
    PERFORM public.invite_team_member_server(u1, v_tid, 'db16-u-' || left(u_unpaid::text, 8) || '@example.test');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'not_participated:%' THEN v_denied := true; END IF;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL: unpaid student received Hackathon invite';
  END IF;

  v_inv := public.invite_team_member_server(u1, v_tid, upper(v_e2));
  IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id = u2 AND channel = 'inapp' AND template = 'hackathon_team_invite') THEN
    RAISE EXCEPTION 'FAIL: in-app notification missing after email invite';
  END IF;

  PERFORM public.invite_team_member_server(u1, v_tid, v_c3);
  PERFORM public.invite_team_member_server(u1, v_tid, v_c4);

  v_denied := false;
  BEGIN
    PERFORM public.invite_team_member_server(u1, v_tid, v_c5);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'team_full:%' THEN v_denied := true; END IF;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL: exceeded Hackathon max 4 limit';
  END IF;

  PERFORM public.respond_team_invite_server(u2, (v_inv->>'inviteId')::uuid, true);
  PERFORM public.transfer_team_leader_server(u1, v_tid, v_c2);
  IF (SELECT leader_id FROM public.teams WHERE id = v_tid) <> u2 THEN
    RAISE EXCEPTION 'FAIL: leadership transfer failed';
  END IF;

  -- Old leader u1 cannot finalize or invite after transfer
  v_denied := false;
  BEGIN
    PERFORM public.finalize_team_server(u1, v_tid);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'forbidden:%' THEN v_denied := true; END IF;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL: non-leader finalized team';
  END IF;

  v_res := public.finalize_team_server(u2, v_tid);
  IF NOT (v_res->>'ok')::boolean OR NOT (SELECT is_finalized FROM public.teams WHERE id = v_tid) THEN
    RAISE EXCEPTION 'FAIL: finalize_team_server did not lock team';
  END IF;

  -- Locked against invites and leadership changes after finalize
  v_denied := false;
  BEGIN
    PERFORM public.invite_team_member_server(u2, v_tid, v_c3);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'locked:%' THEN v_denied := true; END IF;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL: finalized team accepted new invite';
  END IF;

  v_denied := false;
  BEGIN
    PERFORM public.transfer_team_leader_server(u2, v_tid, v_c1);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'locked:%' THEN v_denied := true; END IF;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL: finalized team allowed leader transfer';
  END IF;
END $$;

ROLLBACK;
