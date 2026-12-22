-- Standalone Hackathon vs Base Pass checkout separation & Coordinator exclusion DB tests
-- Runs inside a rollback-only transaction.

BEGIN;

DO $$
DECLARE
  v_stu_hack uuid := gen_random_uuid();
  v_stu_base uuid := gen_random_uuid();
  v_coord uuid := gen_random_uuid();
  v_admin_only uuid := gen_random_uuid();
  v_hack_id uuid;
  v_base_id uuid;
  v_base_slug text;
  v_co jsonb;
  v_ord_hack text := 'ord_db15_h_' || replace(gen_random_uuid()::text, '-', '');
  v_pay_hack text := 'pay_db15_h_' || replace(gen_random_uuid()::text, '-', '');
  v_ord_base text := 'ord_db15_b_' || replace(gen_random_uuid()::text, '-', '');
  v_pay_base text := 'pay_db15_b_' || replace(gen_random_uuid()::text, '-', '');
  v_pay_id uuid;
  v_res jsonb;
  v_caps jsonb;
  v_denied boolean;
  v_before_total int;
  v_after_total int;
BEGIN
  UPDATE public.settings SET registrations_open = true, fee_amount = 199, max_events = 2 WHERE id = 1;

  SELECT id INTO v_hack_id FROM public.events WHERE slug = 'hackathon';
  IF v_hack_id IS NULL THEN
    RAISE EXCEPTION 'Hackathon event row missing';
  END IF;
  UPDATE public.events
  SET status = 'published', included_in_base_pass = false, fee_amount = 299, fee_mode = 'per_person', seats_total = 100, registration_deadline = now() + interval '7 days'
  WHERE id = v_hack_id;

  SELECT id, slug INTO v_base_id, v_base_slug
  FROM public.events
  WHERE slug <> 'hackathon' AND status = 'published'
  ORDER BY sort_order ASC
  LIMIT 1;
  IF v_base_id IS NULL THEN
    RAISE EXCEPTION 'Published non-hackathon event missing';
  END IF;
  UPDATE public.events
  SET included_in_base_pass = true, fee_amount = 0, seats_total = 100, registration_deadline = now() + interval '7 days'
  WHERE id = v_base_id;

  v_before_total := ((public.admin_full_analytics_snapshot(14)->'summary'->>'totalUsers'))::int;

  INSERT INTO public.signup_allowlist (email, note)
  VALUES
    ('db15-crd-'  || left(v_coord::text, 8)    || '@example.test', 'test'),
    ('db15-adm-'  || left(v_admin_only::text, 8) || '@example.test', 'test')
  ON CONFLICT DO NOTHING;

  INSERT INTO auth.users (id, email, raw_app_meta_data, aud, role, encrypted_password, email_confirmed_at)
  VALUES
    (v_stu_hack,   'db15-hack-' || left(v_stu_hack::text, 8) || '@example.test', '{"provider":"google","providers":["google"]}', 'authenticated', 'authenticated', 'x', now()),
    (v_stu_base,   'db15-base-' || left(v_stu_base::text, 8) || '@example.test', '{"provider":"google","providers":["google"]}', 'authenticated', 'authenticated', 'x', now()),
    (v_coord,      'db15-crd-'  || left(v_coord::text, 8)    || '@example.test', '{"provider":"email","providers":["email"]}', 'authenticated', 'authenticated', 'x', now()),
    (v_admin_only, 'db15-adm-'  || left(v_admin_only::text, 8) || '@example.test', '{"provider":"email","providers":["email"]}', 'authenticated', 'authenticated', 'x', now());

  INSERT INTO public.user_roles (user_id, role) VALUES
    (v_coord, 'coordinator'),
    (v_admin_only, 'admin')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.coordinators (email, full_name, status, user_id, activated_at)
  VALUES ('db15-crd-' || left(v_coord::text, 8) || '@example.test', 'Coord Test User', 'active', v_coord, now());

  UPDATE public.participants
  SET full_name = 'Test Hackathon Student', phone = '9876543210', college = 'Test Institute Varanasi',
      course = 'B.Tech', branch = 'CSE', year = '3rd', city = 'Varanasi', state = 'Uttar Pradesh',
      profile_completed = true
  WHERE user_id IN (v_stu_hack, v_stu_base);

  -- 1. Standalone Hackathon checkout does NOT charge Base Pass fee
  v_co := public.create_checkout_with_coupon(v_stu_hack, ARRAY[v_hack_id], NULL::text, 'db15-hack-only'::text, 15, false);
  IF (v_co->>'passFeePaise')::int <> 0 OR (v_co->>'eventsFeePaise')::int <> 29900 OR (v_co->>'totalPaise')::int <> 29900 THEN
    RAISE EXCEPTION 'Expected standalone Hackathon fee 29900 without Base Pass, got %', v_co;
  END IF;

  v_pay_id := public.attach_payment_order((v_co->>'checkoutId')::uuid, v_ord_hack, 29900);
  v_res := public.record_verified_payment(v_ord_hack, v_pay_hack, 29900, 'INR', 'upi', 'verify', 'live', 'rzp_live_db15', NULL);
  IF NOT (v_res->>'ok')::boolean THEN
    RAISE EXCEPTION 'Expected captured Hackathon payment, got %', v_res;
  END IF;

  v_caps := public.get_participant_pass_capabilities(v_stu_hack);
  IF COALESCE((v_caps->>'hasBasePass')::boolean, true) THEN
    RAISE EXCEPTION 'Hackathon-only payment must NOT grant Base Pass: %', v_caps;
  END IF;
  IF NOT ((v_caps->'paidEventSlugs') @> jsonb_build_array('hackathon')) THEN
    RAISE EXCEPTION 'Expected hackathon in paidEventSlugs: %', v_caps;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.participant_qr_keys WHERE user_id = v_stu_hack) THEN
    RAISE EXCEPTION 'Hackathon-only student must still receive gate QR key';
  END IF;

  -- Hackathon-only student CANNOT join Base Pass event without buying Base Pass
  v_denied := false;
  BEGIN
    PERFORM public.check_can_join(v_stu_hack, v_base_slug);
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Hackathon-only student was mistakenly allowed to join Base Pass event!';
  END IF;

  -- Hackathon-only student CAN later buy Base Pass cleanly (19900 paise)
  v_co := public.create_checkout_with_coupon(v_stu_hack, ARRAY[]::uuid[], NULL::text, 'db15-hack-add-base'::text, 15, true);
  IF (v_co->>'passFeePaise')::int <> 19900 OR (v_co->>'totalPaise')::int <> 19900 THEN
    RAISE EXCEPTION 'Expected Base Pass upgrade fee 19900 for Hackathon-only user, got %', v_co;
  END IF;

  -- 2. Base Pass checkout does NOT unlock Hackathon
  v_co := public.create_checkout_with_coupon(v_stu_base, ARRAY[]::uuid[], NULL::text, 'db15-base-only'::text, 15, true);
  IF (v_co->>'passFeePaise')::int <> 19900 OR (v_co->>'totalPaise')::int <> 19900 THEN
    RAISE EXCEPTION 'Expected Base Pass total 19900, got %', v_co;
  END IF;
  v_pay_id := public.attach_payment_order((v_co->>'checkoutId')::uuid, v_ord_base, 19900);
  v_res := public.record_verified_payment(v_ord_base, v_pay_base, 19900, 'INR', 'upi', 'verify', 'live', 'rzp_live_db15', NULL);
  IF NOT (v_res->>'ok')::boolean THEN
    RAISE EXCEPTION 'Expected captured Base Pass payment, got %', v_res;
  END IF;

  v_caps := public.get_participant_pass_capabilities(v_stu_base);
  IF NOT COALESCE((v_caps->>'hasBasePass')::boolean, false) THEN
    RAISE EXCEPTION 'Expected hasBasePass=true for Base Pass payer: %', v_caps;
  END IF;

  -- Base Pass student CANNOT join standalone Hackathon without paying Hackathon
  v_denied := false;
  BEGIN
    PERFORM public.check_can_join(v_stu_base, 'hackathon');
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Base Pass payer was mistakenly allowed into standalone Hackathon!';
  END IF;

  -- Base Pass student CAN join Base Pass event
  PERFORM public.check_can_join(v_stu_base, v_base_slug);

  -- 3. Coordinators & staff-only rows excluded from Admin Users & Overview KPIs
  IF NOT COALESCE((SELECT is_staff_or_coordinator FROM public.admin_list_participant_ledger_summaries() WHERE user_id = v_coord), false) THEN
    RAISE EXCEPTION 'Coordinator must be flagged is_staff_or_coordinator = true';
  END IF;
  IF NOT COALESCE((SELECT is_staff_or_coordinator FROM public.admin_list_participant_ledger_summaries() WHERE user_id = v_admin_only), false) THEN
    RAISE EXCEPTION 'Staff-only admin with no regs/payments must be flagged is_staff_or_coordinator = true';
  END IF;
  IF COALESCE((SELECT is_staff_or_coordinator FROM public.admin_list_participant_ledger_summaries() WHERE user_id = v_stu_hack), true) THEN
    RAISE EXCEPTION 'Student participant must NOT be flagged is_staff_or_coordinator';
  END IF;

  v_after_total := ((public.admin_full_analytics_snapshot(14)->'summary'->>'totalUsers'))::int;
  IF v_after_total <> v_before_total + 2 THEN
    RAISE EXCEPTION 'Expected totalUsers to increase by 2 students only (got before=%, after=%)', v_before_total, v_after_total;
  END IF;
END $$;

ROLLBACK;
