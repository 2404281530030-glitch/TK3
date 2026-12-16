-- Phase 1-4 Database Security & Invariants Test Suite
-- Designed to execute inside a rollback-only transaction (see scripts/db-test.ts)

BEGIN;

CREATE TEMP TABLE _db03_ctx (
  v_super uuid,
  v_admin uuid,
  v_fin uuid,
  v_viewer uuid,
  v_coord uuid,
  v_other_coord uuid,
  v_stu1 uuid,
  v_stu2 uuid,
  v_ev uuid,
  v_ev_team uuid,
  v_coord_id uuid
) ON COMMIT DROP;

DO $$
DECLARE
  c record;
  v_cnt int;
  v_denied boolean;
BEGIN
  INSERT INTO _db03_ctx VALUES (
    gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
    gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
    NULL, NULL, NULL
  );
  SELECT * INTO c FROM _db03_ctx;

  -- 1. Verify Phase 1-2 enum and role_permissions counts
  SELECT count(*)::int INTO v_cnt
  FROM pg_enum e
  JOIN pg_type t ON t.oid = e.enumtypid
  WHERE t.typname = 'app_role'
    AND e.enumlabel IN ('super_admin', 'admin', 'finance', 'viewer', 'coordinator', 'user');
  IF v_cnt <> 6 THEN
    RAISE EXCEPTION 'Expected 6 app_role enum values, found %', v_cnt;
  END IF;

  IF (SELECT count(*)::int FROM public.role_permissions WHERE role = 'super_admin') <> 24 THEN
    RAISE EXCEPTION 'Expected 24 permissions for super_admin';
  END IF;
  IF (SELECT count(*)::int FROM public.role_permissions WHERE role = 'admin') <> 21 THEN
    RAISE EXCEPTION 'Expected 21 permissions for admin';
  END IF;
  IF (SELECT count(*)::int FROM public.role_permissions WHERE role = 'finance') <> 7 THEN
    RAISE EXCEPTION 'Expected 7 permissions for finance';
  END IF;
  IF (SELECT count(*)::int FROM public.role_permissions WHERE role = 'viewer') <> 4 THEN
    RAISE EXCEPTION 'Expected 4 permissions for viewer';
  END IF;

  INSERT INTO auth.users (id, email, raw_app_meta_data, aud, role, encrypted_password, email_confirmed_at)
  VALUES
    (c.v_super,       'db03-sup-' || left(c.v_super::text, 8) || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now()),
    (c.v_admin,       'db03-adm-' || left(c.v_admin::text, 8) || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now()),
    (c.v_fin,         'db03-fin-' || left(c.v_fin::text, 8)   || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now()),
    (c.v_viewer,      'db03-vw-'  || left(c.v_viewer::text, 8)|| '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now()),
    (c.v_coord,       'db03-crd-' || left(c.v_coord::text, 8) || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now()),
    (c.v_other_coord, 'db03-oc-'  || left(c.v_other_coord::text, 8) || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now()),
    (c.v_stu1,        'db03-st1-' || left(c.v_stu1::text, 8)  || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now()),
    (c.v_stu2,        'db03-st2-' || left(c.v_stu2::text, 8)  || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now());

  INSERT INTO public.user_roles (user_id, role) VALUES
    (c.v_super, 'super_admin'),
    (c.v_admin, 'admin'),
    (c.v_fin, 'finance'),
    (c.v_viewer, 'viewer');

  SELECT id INTO c.v_ev FROM public.events WHERE slug = 'hackathon' LIMIT 1;
  SELECT id INTO c.v_ev_team FROM public.events WHERE is_team = true AND id <> c.v_ev LIMIT 1;
  IF c.v_ev_team IS NULL THEN
    c.v_ev_team := c.v_ev;
  END IF;

  UPDATE public.events
  SET status = 'published', fee_amount = 50, seats_total = 10, registration_deadline = now() + interval '7 days'
  WHERE id = c.v_ev;
  UPDATE public.events
  SET status = 'published', fee_amount = 0, seats_total = 20, min_team = 2, max_team = 4, registration_deadline = now() + interval '7 days'
  WHERE id = c.v_ev_team AND id <> c.v_ev;
  UPDATE public.settings SET registrations_open = true, max_events = 4, fee_amount = 200 WHERE id = 1;

  INSERT INTO public.coordinators (email, full_name, status, user_id, activated_at)
  VALUES ('db03-crd-' || left(c.v_coord::text, 8) || '@example.test', 'Coord One', 'active', c.v_coord, now())
  RETURNING id INTO c.v_coord_id;
  INSERT INTO public.coordinator_events (coordinator_id, event_id) VALUES (c.v_coord_id, c.v_ev);
  INSERT INTO public.user_roles (user_id, role) VALUES (c.v_coord, 'coordinator') ON CONFLICT DO NOTHING;

  UPDATE _db03_ctx SET v_ev = c.v_ev, v_ev_team = c.v_ev_team, v_coord_id = c.v_coord_id;

  -- 2. Test helper predicates & backward compat
  IF NOT public.has_role(c.v_super, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'super_admin must satisfy legacy has_role(..., admin) policies';
  END IF;
  IF NOT (SELECT public.has_permission_for(c.v_fin, 'refunds.manage')) THEN
    RAISE EXCEPTION 'finance must have refunds.manage';
  END IF;
  IF (SELECT public.has_permission_for(c.v_admin, 'team.manage')) THEN
    RAISE EXCEPTION 'admin must NOT have team.manage (super_admin only)';
  END IF;
  IF (SELECT public.has_permission_for(c.v_viewer, 'students.export')) THEN
    RAISE EXCEPTION 'viewer must NOT have students.export';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', c.v_coord::text, 'role', 'authenticated')::text, true);
  IF NOT public.is_assigned_coordinator(c.v_ev) THEN
    RAISE EXCEPTION 'Assigned coordinator failed is_assigned_coordinator check';
  END IF;
  IF c.v_ev_team <> c.v_ev AND public.is_assigned_coordinator(c.v_ev_team) THEN
    RAISE EXCEPTION 'Coordinator leaked access to unassigned event';
  END IF;

  -- Escalation guard: admin cannot elevate user to super_admin via set_staff_role
  v_denied := false;
  BEGIN
    PERFORM public.set_staff_role(c.v_admin, c.v_stu1, 'super_admin'::public.app_role);
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Non-super_admin must NOT be able to grant super_admin!';
  END IF;

  UPDATE public.participants
  SET full_name = 'Student Alpha', phone = '9876543210', college = 'KIT Varanasi',
      course = 'B.Tech', branch = 'CSE', year = '3rd', city = 'Varanasi', state = 'Uttar Pradesh',
      profile_completed = true
  WHERE user_id IN (c.v_stu1, c.v_stu2);
END
$$;

-- 3. Authenticated role cannot write directly to payments/role_permissions
SELECT set_config('request.jwt.claims', json_build_object('sub', (SELECT v_stu1::text FROM _db03_ctx), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_stu1 uuid := (current_setting('request.jwt.claims', true)::jsonb->>'sub')::uuid;
  v_denied boolean;
BEGIN
  v_denied := false;
  BEGIN
    INSERT INTO public.payments (user_id, checkout_id, gateway_order_id, amount_paise)
    VALUES (v_stu1, gen_random_uuid(), 'fake_ord', 1);
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'authenticated student must NOT be able to insert into public.payments';
  END IF;

  v_denied := false;
  BEGIN
    INSERT INTO public.role_permissions (role, permission) VALUES ('user', 'refunds.manage');
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'authenticated student must NOT be able to insert into public.role_permissions';
  END IF;
END
$$;

RESET ROLE;

-- 4. Seat holds, checkout compute, idempotent payment finalization & refund caps
DO $$
DECLARE
  c record;
  v_co1 jsonb;
  v_co2 jsonb;
  v_co_id uuid;
  v_co_bad_id uuid;
  v_pay_id uuid;
  v_ref_id uuid;
  v_bad_fin jsonb;
  v_ord text;
  v_ord_bad text;
  v_pay text;
  v_seats_before int;
  v_seats_held int;
  v_seats_after_exp int;
  v_p_row record;
  v_pe_payload jsonb;
  v_denied boolean;
  v_cnt int;
BEGIN
  SELECT * INTO c FROM _db03_ctx;
  v_ord := 'ord_db03_' || left(c.v_stu1::text, 8);
  v_ord_bad := 'ord_bad_' || left(c.v_stu2::text, 8);
  v_pay := 'pay_db03_' || left(c.v_stu1::text, 8);

  v_seats_before := public.seats_left(c.v_ev);
  v_co1 := public.create_checkout(c.v_stu1, ARRAY[c.v_ev], 'db03-idem-1', 15);
  v_co2 := public.create_checkout(c.v_stu1, ARRAY[c.v_ev], 'db03-idem-1', 15);
  IF (v_co1->>'checkoutId') <> (v_co2->>'checkoutId') THEN
    RAISE EXCEPTION 'Checkout idempotency failed: % vs %', v_co1->>'checkoutId', v_co2->>'checkoutId';
  END IF;
  IF (v_co1->>'totalPaise')::int <> 25000 THEN
    RAISE EXCEPTION 'Expected 25000 paise (200 pass + 50 event), got %', v_co1->>'totalPaise';
  END IF;

  v_seats_held := public.seats_left(c.v_ev);
  IF v_seats_held <> v_seats_before - 1 THEN
    RAISE EXCEPTION 'Active checkout hold did not decrement seats_left (% -> %)', v_seats_before, v_seats_held;
  END IF;

  UPDATE public.checkouts SET expires_at = now() - interval '1 minute' WHERE id = (v_co1->>'checkoutId')::uuid;
  PERFORM public.expire_checkouts();
  v_seats_after_exp := public.seats_left(c.v_ev);
  IF v_seats_after_exp <> v_seats_before THEN
    RAISE EXCEPTION 'Expired hold did not restore seat (% -> %)', v_seats_held, v_seats_after_exp;
  END IF;

  v_co_bad_id := (public.create_checkout(c.v_stu2, ARRAY[c.v_ev], 'db03-bad-amt', 15)->>'checkoutId')::uuid;
  PERFORM public.attach_payment_order(v_co_bad_id, v_ord_bad, 25000);
  v_bad_fin := public.finalize_payment(v_ord_bad, v_pay || '_bad', 100, 'INR', 'upi', 'verify');
  IF (v_bad_fin->>'ok')::boolean OR (v_bad_fin->>'status') <> 'verification_pending' THEN
    RAISE EXCEPTION 'Expected verification_pending on underpaid capture, got %', v_bad_fin;
  END IF;
  IF (SELECT payment_status FROM public.participants WHERE user_id = c.v_stu2) = 'paid' THEN
    RAISE EXCEPTION 'Underpaid student must NOT be marked paid!';
  END IF;

  v_co1 := public.create_checkout(c.v_stu1, ARRAY[c.v_ev], 'db03-idem-2', 15);
  v_co_id := (v_co1->>'checkoutId')::uuid;
  PERFORM public.attach_payment_order(v_co_id, v_ord, 25000);

  PERFORM public.finalize_payment(v_ord, v_pay, 25000, 'INR', 'upi', 'verify');
  PERFORM public.finalize_payment(v_ord, v_pay, 25000, 'INR', 'upi', 'webhook');

  SELECT * INTO v_p_row FROM public.participants WHERE user_id = c.v_stu1;
  IF v_p_row.payment_status <> 'paid' OR v_p_row.amount_paid <> 200 OR v_p_row.razorpay_order_id <> v_ord THEN
    RAISE EXCEPTION 'Legacy participants payment sync failed: %', v_p_row;
  END IF;

  SELECT id INTO v_pay_id FROM public.payments WHERE checkout_id = v_co_id AND amount_paise = 25000;
  IF v_pay_id IS NULL THEN
    RAISE EXCEPTION 'Expected captured payments row with 25000 paise';
  END IF;
  SELECT count(*)::int INTO v_cnt FROM public.event_registrations WHERE user_id = c.v_stu1 AND event_id = c.v_ev AND status = 'confirmed';
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'Expected exactly 1 confirmed registration after duplicate finalize calls, got %', v_cnt;
  END IF;

  v_ref_id := public.request_refund(c.v_fin, v_pay_id, NULL::uuid, 20000, 'Partial refund check', 'ref-k1');
  PERFORM public.set_refund_status('rfnd_ok1', 'refunded', NULL::text, false, v_ref_id);

  v_denied := false;
  BEGIN
    PERFORM public.request_refund(c.v_fin, v_pay_id, NULL::uuid, 10000, 'Over cap refund', 'ref-k2');
    EXECUTE 'SET CONSTRAINTS ALL IMMEDIATE';
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Over-refund beyond captured payment total must be blocked';
  END IF;

  v_denied := public.record_payment_event('evt_db03_' || left(c.v_stu1::text, 8), 'payment.captured',
    jsonb_build_object('token', 'raw_secret_abc', 'signature', 'sig_xyz', 'order_id', v_ord), true);
  SELECT payload INTO v_pe_payload FROM public.payment_events WHERE gateway_event_id = 'evt_db03_' || left(c.v_stu1::text, 8);
  IF (v_pe_payload->>'token') <> '[redacted]' OR (v_pe_payload->>'signature') <> '[redacted]' THEN
    RAISE EXCEPTION 'payment_events stored unredacted sensitive keys: %', v_pe_payload;
  END IF;

  IF EXISTS (SELECT 1 FROM public.events WHERE code_prefix !~ '^[A-Z]{2,4}$') THEN
    RAISE EXCEPTION 'Found invalid event code_prefix';
  END IF;
END
$$;

ROLLBACK;
