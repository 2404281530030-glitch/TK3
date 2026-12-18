-- Payment Integrity, Quarantine, Test-Mode Separation & Coordinator Staff Login DB Tests
-- Runs inside a rollback-only transaction via scripts/db-test.ts against techkriti-dev ONLY.

BEGIN;

DO $$
DECLARE
  v_stu1 uuid := gen_random_uuid();
  v_stu2 uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_super uuid := gen_random_uuid();
  v_coord uuid := gen_random_uuid();
  v_ev uuid;
  v_co_test jsonb;
  v_co_live jsonb;
  v_ord_test text := 'ord_db11_t_' || replace(gen_random_uuid()::text, '-', '');
  v_pay_test text := 'pay_db11_t_' || replace(gen_random_uuid()::text, '-', '');
  v_ord_live text := 'ord_db11_l_' || replace(gen_random_uuid()::text, '-', '');
  v_pay_live text := 'pay_db11_l_' || replace(gen_random_uuid()::text, '-', '');
  v_pay_test_id uuid;
  v_pay_live_id uuid;
  v_res jsonb;
  v_denied boolean;
  v_row_cnt int;
  v_coord_email text := 'db11-coord-' || left(v_coord::text, 8) || '@example.test';
BEGIN
  SELECT id INTO v_ev FROM public.events ORDER BY (slug = 'hackathon') DESC, created_at ASC LIMIT 1;
  UPDATE public.settings SET registrations_open = true, fee_amount = 200, max_events = 4 WHERE id = 1;
  UPDATE public.events SET status = 'published', fee_amount = 50, seats_total = 50, registration_deadline = now() + interval '7 days' WHERE id = v_ev;

  -- Seed auth.users: 2 students, admin, super_admin, and a Google-only student promoted to coordinator
  INSERT INTO auth.users (id, email, raw_app_meta_data, aud, role, encrypted_password, email_confirmed_at)
  VALUES
    (v_stu1,  'db11-s1-' || left(v_stu1::text, 8) || '@example.test', '{"provider":"google","providers":["google"]}', 'authenticated', 'authenticated', 'x', now()),
    (v_stu2,  'db11-s2-' || left(v_stu2::text, 8) || '@example.test', '{"provider":"google","providers":["google"]}', 'authenticated', 'authenticated', 'x', now()),
    (v_admin, 'db11-ad-' || left(v_admin::text, 8) || '@example.test', '{"provider":"google","providers":["google"]}', 'authenticated', 'authenticated', 'hashedpw', now()),
    (v_super, 'db11-sa-' || left(v_super::text, 8) || '@example.test', '{"provider":"google","providers":["google"]}', 'authenticated', 'authenticated', 'hashedpw', now()),
    (v_coord, v_coord_email, '{"provider":"google","providers":["google"]}', 'authenticated', 'authenticated', 'hashedpw', now());

  INSERT INTO auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  VALUES (
    gen_random_uuid(), v_coord, 'google-sub-' || v_coord::text, 'google',
    jsonb_build_object('sub', 'google-sub-' || v_coord::text, 'email', v_coord_email, 'email_verified', true),
    now(), now(), now()
  );

  INSERT INTO public.user_roles (user_id, role) VALUES
    (v_admin, 'admin'),
    (v_super, 'super_admin'),
    (v_coord, 'coordinator')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.coordinators (email, full_name, status, user_id, activated_at)
  VALUES (v_coord_email, 'Test Coord', 'active', v_coord, now());

  UPDATE public.participants
  SET full_name = 'Integrity Student', phone = '9876543210', college = 'KIT Varanasi',
      course = 'B.Tech', branch = 'CSE', year = '3rd', city = 'Varanasi', state = 'Uttar Pradesh',
      profile_completed = true
  WHERE user_id IN (v_stu1, v_stu2, v_coord);

  -- 1. Student and Admin REST roles CANNOT directly update payment columns on public.participants
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stu1::text, 'role', 'authenticated')::text, true);

  UPDATE public.participants SET payment_status = 'paid', amount_paid = 999 WHERE user_id = v_stu1;
  GET DIAGNOSTICS v_row_cnt = ROW_COUNT;
  IF v_row_cnt <> 0 THEN
    RAISE EXCEPTION 'Student REST update modified participants directly without save_profile!';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
  UPDATE public.participants SET payment_status = 'paid', amount_paid = 999 WHERE user_id = v_stu1;
  GET DIAGNOSTICS v_row_cnt = ROW_COUNT;
  IF v_row_cnt <> 0 THEN
    RAISE EXCEPTION 'Admin browser REST update modified participants (admin update policy must stay removed)!';
  END IF;
  RESET ROLE;

  -- Even service_role WITHOUT app.ledger_settlement='on' is blocked by trigger guards
  SET LOCAL ROLE service_role;
  v_denied := false;
  BEGIN
    UPDATE public.participants SET payment_status = 'paid', amount_paid = 199 WHERE user_id = v_stu1;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'service_role without ledger trigger context tampered participants.payment_status!';
  END IF;

  v_co_test := public.create_checkout_with_coupon(v_stu1, ARRAY[v_ev], NULL::text, 'db11-test-1'::text, 15);
  v_pay_test_id := public.attach_payment_order((v_co_test->>'checkoutId')::uuid, v_ord_test, 25000);

  v_denied := false;
  BEGIN
    INSERT INTO public.payments (user_id, checkout_id, gateway_order_id, gateway_payment_id, amount_paise, currency, status)
    VALUES (v_stu1, (v_co_test->>'checkoutId')::uuid, 'ord_direct_forged', 'pay_direct_forged', 19900, 'INR', 'captured');
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'service_role must NOT insert directly into payments as captured!';
  END IF;
  RESET ROLE;

  -- 2. Test-mode capture NEVER marks student live-paid or adds live revenue
  v_res := public.record_verified_payment(v_ord_test, v_pay_test, 25000, 'INR', 'upi', 'verify', 'test', 'rzp_test_unit', NULL);
  IF NOT (v_res->>'ok')::boolean OR (v_res->>'gatewayEnv') <> 'test' THEN
    RAISE EXCEPTION 'Expected captured test-mode record, got %', v_res;
  END IF;
  IF (SELECT payment_status FROM public.participants WHERE user_id = v_stu1) <> 'pending' THEN
    RAISE EXCEPTION 'Test-mode payment mistakenly set participants.payment_status = paid!';
  END IF;
  IF EXISTS (SELECT 1 FROM public.admin_list_participant_ledger_summaries() s WHERE s.user_id = v_stu1 AND s.effective_payment_status = 'paid') THEN
    RAISE EXCEPTION 'Test-mode payment appeared as paid in admin_list_participant_ledger_summaries!';
  END IF;

  -- 3. Live capture sets paid atomically, seals, and refuses post-capture tampering
  v_co_live := public.create_checkout_with_coupon(v_stu2, ARRAY[v_ev], NULL::text, 'db11-live-1'::text, 15);
  v_pay_live_id := public.attach_payment_order((v_co_live->>'checkoutId')::uuid, v_ord_live, 25000);
  v_res := public.record_verified_payment(v_ord_live, v_pay_live, 25000, 'INR', 'upi', 'verify', 'live', 'rzp_live_unit', NULL);
  IF NOT (v_res->>'ok')::boolean OR (v_res->>'idempotent')::boolean THEN
    RAISE EXCEPTION 'Expected fresh live settlement, got %', v_res;
  END IF;
  PERFORM public.set_payment_ledger_seal(v_pay_live_id, 'v1:' || repeat('a', 64));

  IF (SELECT payment_status FROM public.participants WHERE user_id = v_stu2) <> 'paid' THEN
    RAISE EXCEPTION 'Verified live capture did not mark participant paid';
  END IF;

  -- Duplicate replay grants nothing twice
  v_res := public.record_verified_payment(v_ord_live, v_pay_live, 25000, 'INR', 'upi', 'webhook', 'live', 'rzp_live_unit', NULL);
  IF NOT (v_res->>'idempotent')::boolean THEN
    RAISE EXCEPTION 'Duplicate record_verified_payment replay was not idempotent';
  END IF;

  SET LOCAL ROLE service_role;
  v_denied := false;
  BEGIN
    UPDATE public.payments SET amount_paise = 100 WHERE id = v_pay_live_id;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Captured payment amount_paise was mutable!';
  END IF;
  RESET ROLE;

  -- 4. Quarantine requires super_admin and immediately clears Paid + logs audit; restore recomputes cleanly
  v_denied := false;
  BEGIN
    PERFORM public.admin_quarantine_payment(v_admin, v_pay_live_id, 'Admin should not quarantine', true);
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Non-super_admin must NOT quarantine payment rows';
  END IF;

  PERFORM public.admin_quarantine_payment(v_super, v_pay_live_id, 'DB11 quarantine test check', true);
  IF (SELECT payment_status FROM public.participants WHERE user_id = v_stu2) <> 'pending' THEN
    RAISE EXCEPTION 'Quarantining payment did not revoke paid status';
  END IF;

  PERFORM public.admin_quarantine_payment(v_super, v_pay_live_id, 'DB11 restore test check', false);
  IF (SELECT payment_status FROM public.participants WHERE user_id = v_stu2) <> 'paid' THEN
    RAISE EXCEPTION 'Restoring quarantined live payment did not recompute paid status';
  END IF;

  IF NOT ((public.check_payment_ledger_integrity()->>'ok')::boolean) THEN
    RAISE EXCEPTION 'Ledger integrity check failed on clean test data: %', public.check_payment_ledger_integrity();
  END IF;

  -- 5. Coordinator RBAC permissions + dual-account Google/email identity provisioning
  IF NOT EXISTS (
    SELECT 1 FROM public.role_permissions
    WHERE role = 'coordinator'::public.app_role AND permission IN ('events.view', 'tokens.scan')
  ) THEN
    RAISE EXCEPTION 'Coordinator permissions missing from role_permissions!';
  END IF;

  PERFORM public.ensure_staff_email_identity(v_coord, v_coord_email);
  IF NOT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = v_coord AND provider = 'email') THEN
    RAISE EXCEPTION 'ensure_staff_email_identity failed to add email identity for Google student promoted to coordinator';
  END IF;
  IF (SELECT count(*)::int FROM auth.identities WHERE user_id = v_coord) <> 2 THEN
    RAISE EXCEPTION 'Google identity was lost or duplicated instead of coexistence!';
  END IF;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_coord::text, 'role', 'authenticated')::text, true);
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'is_staff() returned false for coordinator!';
  END IF;
  v_res := public.my_staff_access_state();
  IF NOT (v_res->>'hasStaffRole')::boolean OR (v_res->>'coordinatorStatus') <> 'active' THEN
    RAISE EXCEPTION 'Unexpected coordinator access state: %', v_res;
  END IF;
  RESET ROLE;
END
$$;

ROLLBACK;
