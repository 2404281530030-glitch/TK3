-- Phase 5-10 Operations, Read APIs, PII Masking & Audit Immutability Test Suite
-- Designed to execute inside a rollback-only transaction (see scripts/db-test.ts)

BEGIN;

DO $$
DECLARE
  v_admin uuid := gen_random_uuid();
  v_fin uuid := gen_random_uuid();
  v_viewer uuid := gen_random_uuid();
  v_coord uuid := gen_random_uuid();
  v_stu uuid := gen_random_uuid();
  v_ev uuid;
  v_ev_other uuid;
  v_coord_id uuid;
  v_reg_id uuid;
  v_reg_code text;
  v_pass_tok text;
  v_slot uuid;
  v_tok_id uuid;
  v_tok_secret text;
  v_tok2_id uuid;
  v_query_id uuid;
  v_cert jsonb;
  v_cert_id uuid;
  v_verify jsonb;
  v_res jsonb;
  v_denied boolean;
  v_audit_chg jsonb;
BEGIN
  SELECT id INTO v_ev FROM public.events WHERE slug = 'hackathon' LIMIT 1;
  SELECT id INTO v_ev_other FROM public.events WHERE id <> v_ev LIMIT 1;

  UPDATE public.events
  SET status = 'published', fee_amount = 0, seats_total = 50,
      coordinator_can_see_contact = false,
      checkin_opens_at = now() - interval '1 hour',
      checkin_closes_at = now() + interval '4 hours'
  WHERE id = v_ev;

  INSERT INTO auth.users (id, email, raw_app_meta_data, aud, role, encrypted_password, email_confirmed_at)
  VALUES
    (v_admin,  'db04-adm-' || left(v_admin::text, 8)  || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now()),
    (v_fin,    'db04-fin-' || left(v_fin::text, 8)    || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now()),
    (v_viewer, 'db04-vw-'  || left(v_viewer::text, 8) || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now()),
    (v_coord,  'db04-crd-' || left(v_coord::text, 8)  || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now()),
    (v_stu,    'db04-stu-' || left(v_stu::text, 8)    || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now());

  INSERT INTO public.user_roles (user_id, role) VALUES
    (v_admin, 'super_admin'),
    (v_fin, 'finance'),
    (v_viewer, 'viewer');

  UPDATE public.participants
  SET full_name = 'Alpha %_Student', phone = '9876543210', college = 'KIT Varanasi',
      course = 'B.Tech', branch = 'CSE', year = '3rd', city = 'Varanasi', state = 'Uttar Pradesh',
      profile_completed = true, payment_status = 'paid', amount_paid = 200, paid_at = now()
  WHERE user_id = v_stu;

  INSERT INTO public.event_registrations (user_id, event_id, event_slug, registration_code, status, event_title_snapshot, fee_paise_snapshot)
  VALUES (v_stu, v_ev, 'hackathon', 'TK3-HAC-8888', 'confirmed', 'Hackathon', 0)
  RETURNING id, registration_code, pass_token INTO v_reg_id, v_reg_code, v_pass_tok;

  INSERT INTO public.coordinators (email, full_name, phone, status, user_id, activated_at)
  VALUES ('coordcheck@example.test', 'Coord Ops', '9123456789', 'active', v_coord, now())
  RETURNING id INTO v_coord_id;
  INSERT INTO public.coordinator_events (coordinator_id, event_id) VALUES (v_coord_id, v_ev);
  INSERT INTO public.user_roles (user_id, role) VALUES (v_coord, 'coordinator') ON CONFLICT DO NOTHING;

  -- 1. Phase 5: Attendance scan by assigned coordinator succeeds; unassigned event blocked
  v_res := public.mark_attendance(v_coord, v_pass_tok, v_ev, 'qr');
  IF (v_res->>'status') <> 'present' THEN
    RAISE EXCEPTION 'Attendance mark failed: %', v_res;
  END IF;

  IF v_ev_other IS NOT NULL THEN
    v_denied := false;
    BEGIN
      PERFORM public.mark_attendance(v_coord, v_pass_tok, v_ev_other, 'qr');
    EXCEPTION WHEN OTHERS THEN
      v_denied := true;
    END;
    IF NOT v_denied THEN
      RAISE EXCEPTION 'Coordinator marked attendance for unassigned event!';
    END IF;
  END IF;

  PERFORM public.edit_attendance(v_admin, v_reg_id, 'present', 'Verified desk badge');
  PERFORM public.finalize_attendance_report(v_coord, v_ev, 'email');

  -- 2. Phase 6: Meal token single-use & reissue invalidates prior token
  INSERT INTO public.meal_slots (event_id, code_prefix, name, meal_date, status, eligibility)
  VALUES (v_ev, 'LNC', 'Day 1 Lunch', CURRENT_DATE, 'open', 'present')
  RETURNING id INTO v_slot;

  PERFORM public.issue_meal_tokens(v_admin, v_slot);
  SELECT id, secret INTO v_tok_id, v_tok_secret
  FROM public.meal_tokens WHERE slot_id = v_slot AND registration_id = v_reg_id;

  v_res := public.reissue_meal_token(v_admin, v_tok_id, 'Lost badge', false);
  v_tok2_id := (v_res->>'newTokenId')::uuid;

  v_res := public.use_meal_token(v_admin, v_tok_secret);
  IF (v_res->>'result') NOT IN ('cancelled', 'invalid') THEN
    RAISE EXCEPTION 'Reissued old meal token secret was NOT rejected! Got %', v_res;
  END IF;

  SELECT secret INTO v_tok_secret FROM public.meal_tokens WHERE id = v_tok2_id;
  v_res := public.use_meal_token(v_admin, v_tok_secret);
  IF (v_res->>'result') <> 'ok' THEN
    RAISE EXCEPTION 'Replacement meal token consume failed: %', v_res;
  END IF;

  v_res := public.use_meal_token(v_admin, v_tok_secret);
  IF (v_res->>'result') <> 'already_used' THEN
    RAISE EXCEPTION 'Double-redeemed meal token did NOT return already_used! Got %', v_res;
  END IF;

  -- 3. Phase 7: Support queries, announcements
  v_query_id := public.create_support_query(v_stu, 'Alpha Student', 'db04-stu@example.test', '9876543210', 'program', v_ev, 'Lunch desk location', 'Where is the food counter?');
  PERFORM public.reply_support_query(v_coord, v_query_id, 'At Ground Floor Hall B', 'in_progress');
  PERFORM public.create_coordinator_announcement(v_coord, v_ev, 'Reporting Time', 'Report 15 min before start.');

  -- 4. Phase 8: Results & Certificates verify/revoke + non-public storage bucket
  INSERT INTO public.event_results (event_id, registration_id, position, prize, is_published)
  VALUES (v_ev, v_reg_id, 1, 'Winner Trophy', true);

  v_cert := public.issue_certificates(v_admin, v_ev, 'winner');
  SELECT id INTO v_cert_id FROM public.certificates WHERE registration_id = v_reg_id AND kind = 'winner' LIMIT 1;
  v_verify := public.verify_certificate((SELECT verify_code FROM public.certificates WHERE id = v_cert_id));
  IF (v_verify->>'status') <> 'issued' THEN
    RAISE EXCEPTION 'Active certificate verify failed: %', v_verify;
  END IF;

  PERFORM public.revoke_certificate(v_admin, v_cert_id, 'Disqualification test');
  v_verify := public.verify_certificate((SELECT verify_code FROM public.certificates WHERE id = v_cert_id));
  IF (v_verify->>'status') <> 'revoked' THEN
    RAISE EXCEPTION 'Revoked certificate did NOT report revoked: %', v_verify;
  END IF;

  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'certificates' AND public = true) THEN
    RAISE EXCEPTION 'certificates bucket must remain non-public';
  END IF;

  -- 5. Phase 9: Coordinator PII privacy + wildcard LIKE escaping + export RBAC
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_coord::text, 'role', 'authenticated')::text, true);
  v_res := public.coordinator_list_participants(v_ev);
  IF (v_res->'rows'->0->>'email') IS NOT NULL OR (v_res->'rows'->0->>'phone') IS NOT NULL THEN
    RAISE EXCEPTION 'Coordinator exposed PII with contact toggle off';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  v_res := public.admin_list_students(jsonb_build_object('q', '%'));
  IF (v_res->>'total')::int <> 1 THEN
    RAISE EXCEPTION 'LIKE wildcard percent was NOT escaped cleanly: %', v_res;
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_viewer::text, 'role', 'authenticated')::text, true);
  v_denied := false;
  BEGIN PERFORM public.admin_export_payments(); EXCEPTION WHEN OTHERS THEN v_denied := true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'Viewer allowed to export payments'; END IF;

  -- 6. Phase 10: Audit masking & immutability & job locks
  SELECT changes INTO v_audit_chg FROM public.audit_logs WHERE table_name = 'coordinators' AND record_id = v_coord_id::text ORDER BY id DESC LIMIT 1;
  IF (v_audit_chg->'email'->>'after') <> 'c***@example.test' OR (v_audit_chg->'phone'->>'after') <> '******6789' THEN
    RAISE EXCEPTION 'Phase 10 audit PII masking failed: %', v_audit_chg;
  END IF;

  SELECT changes INTO v_audit_chg FROM public.audit_logs WHERE table_name = 'meal_tokens' AND record_id = v_tok2_id::text AND action = 'meal_tokens.update' ORDER BY id DESC LIMIT 1;
  IF v_audit_chg ? 'secret' AND (v_audit_chg->'secret'->>'after') <> '[redacted]' THEN
    RAISE EXCEPTION 'Meal token secret exposed in audit_logs!';
  END IF;

  v_denied := false;
  BEGIN DELETE FROM public.audit_logs WHERE table_name = 'coordinators'; EXCEPTION WHEN OTHERS THEN v_denied := true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'audit_logs immutability breached'; END IF;

  RESET ROLE;
  IF NOT (public.try_lock_job('db04_test_lock', 60, 'w1') AND NOT public.try_lock_job('db04_test_lock', 60, 'w2')) THEN
    RAISE EXCEPTION 'try_lock_job failed mutex exclusion';
  END IF;
  PERFORM public.release_job_lock('db04_test_lock', 'w1');
END
$$;

ROLLBACK;
