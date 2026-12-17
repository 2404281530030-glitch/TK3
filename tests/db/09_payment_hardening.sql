-- Phase 1 Payment Hardening Security & State-Machine Test Suite
-- Executes cleanly inside a rollback-only transaction via scripts/db-test.ts.

BEGIN;

DO $$
DECLARE
  v_stu1 uuid := gen_random_uuid();
  v_stu2 uuid := gen_random_uuid();
  v_fin uuid := gen_random_uuid();
  v_ev uuid;
  v_coupon_id uuid;
  v_free_coupon_id uuid;
  v_co1 jsonb;
  v_co2 jsonb;
  v_co_id uuid;
  v_pay_id uuid;
  v_ord text := 'ord_db09_' || replace(gen_random_uuid()::text, '-', '');
  v_pay text := 'pay_db09_' || replace(gen_random_uuid()::text, '-', '');
  v_denied boolean;
  v_cnt int;
  v_fin_res jsonb;
  v_pe_ok boolean;
  v_pe_payload jsonb;
  v_qr_cnt int;
BEGIN
  SELECT id INTO v_ev FROM public.events ORDER BY (slug = 'hackathon') DESC, created_at ASC LIMIT 1;
  UPDATE public.settings SET registrations_open = true, fee_amount = 200, max_events = 4 WHERE id = 1;
  UPDATE public.events SET status = 'published', fee_amount = 50, seats_total = 20, registration_deadline = now() + interval '7 days' WHERE id = v_ev;

  INSERT INTO auth.users (id, email, raw_app_meta_data, aud, role, encrypted_password, email_confirmed_at)
  VALUES
    (v_stu1, 'db09-s1-' || left(v_stu1::text, 8) || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now()),
    (v_stu2, 'db09-s2-' || left(v_stu2::text, 8) || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now()),
    (v_fin,  'db09-fn-' || left(v_fin::text, 8)  || '@example.test', '{"provider":"google"}', 'authenticated', 'authenticated', 'x', now());

  INSERT INTO public.user_roles (user_id, role) VALUES (v_fin, 'finance') ON CONFLICT DO NOTHING;

  UPDATE public.participants
  SET full_name = 'Aarav Sharma', phone = '9876543210', college = 'KIT Varanasi',
      course = 'B.Tech', branch = 'CSE', year = '3rd', city = 'Varanasi', state = 'Uttar Pradesh',
      profile_completed = true
  WHERE user_id IN (v_stu1, v_stu2);

  -- Seed coupons (normal capped + zero-total disallowed vs allowed)
  INSERT INTO public.coupons (code, description, discount_type, discount_value, max_uses, allow_zero_total)
  VALUES ('DB09SAVE50', 'Flat Rs 50 off', 'flat_paise', 5000, 1, false)
  RETURNING id INTO v_coupon_id;

  INSERT INTO public.coupons (code, description, discount_type, discount_value, max_uses, allow_zero_total)
  VALUES ('DB09FREE100', '100% off blocked by floor', 'percentage', 100, 5, false)
  RETURNING id INTO v_free_coupon_id;

  -- 1. Cross-user & anonymous RLS denial checks
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stu1::text, 'role', 'authenticated')::text, true);

  v_denied := false;
  BEGIN
    INSERT INTO public.checkouts (user_id, idempotency_key, total_paise)
    VALUES (v_stu1, 'bypass-rls', 100);
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Student must NOT be able to insert into public.checkouts';
  END IF;

  v_denied := false;
  BEGIN
    PERFORM public.finalize_payment(v_ord, v_pay, 100, 'INR', 'upi', 'verify');
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'authenticated role must NOT be able to call finalize_payment';
  END IF;

  RESET ROLE;

  -- 2. Coupon floor guard blocks unintentional zero-total checkout
  v_denied := false;
  BEGIN
    PERFORM public.create_checkout_with_coupon(v_stu1, ARRAY[v_ev], 'DB09FREE100', 'db09-free-floor', 15);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%below minimum%' THEN
      v_denied := true;
    END IF;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Coupon reducing total below minimum ₹1 must be rejected when allow_zero_total=false';
  END IF;

  -- 3. Coupon concurrency & expiration release check (200 pass + 50 event - 50 coupon = 20000 paise)
  v_co1 := public.create_checkout_with_coupon(v_stu1, ARRAY[v_ev], 'DB09SAVE50', 'db09-coup-1', 15);
  IF (v_co1->>'discountPaise')::int <> 5000 OR (v_co1->>'totalPaise')::int <> 20000 THEN
    RAISE EXCEPTION 'Expected discountPaise=5000 totalPaise=20000, got %', v_co1;
  END IF;

  -- Second user cannot exceed coupon max_uses = 1 while first checkout holds reservation
  v_denied := false;
  BEGIN
    PERFORM public.create_checkout_with_coupon(v_stu2, ARRAY[v_ev], 'DB09SAVE50', 'db09-coup-race', 15);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%usage limit reached%' THEN
      v_denied := true;
    END IF;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Coupon max_uses=1 must reject concurrent second claimant';
  END IF;

  -- Expire checkout -> releases coupon reservation back to used_count=0
  UPDATE public.checkouts SET expires_at = now() - interval '1 minute' WHERE id = (v_co1->>'checkoutId')::uuid;
  PERFORM public.expire_checkouts(50);

  IF (SELECT used_count FROM public.coupons WHERE id = v_coupon_id) <> 0 THEN
    RAISE EXCEPTION 'expire_checkouts must release reserved coupon usage count back to 0';
  END IF;

  -- 4. Re-create checkout with coupon, attach order, authorize -> fail retry -> capture -> QR key + idempotent replay
  v_co2 := public.create_checkout_with_coupon(v_stu1, ARRAY[v_ev], 'DB09SAVE50', 'db09-coup-2', 15);
  v_co_id := (v_co2->>'checkoutId')::uuid;
  v_pay_id := public.attach_payment_order(v_co_id, v_ord, 20000);

  PERFORM public.mark_payment_authorized(v_ord, v_pay || '_auth', 'upi');
  IF (SELECT status FROM public.payments WHERE id = v_pay_id) <> 'pending' THEN
    RAISE EXCEPTION 'mark_payment_authorized must move created -> pending without paying participant';
  END IF;
  IF (SELECT payment_status FROM public.participants WHERE user_id = v_stu1) = 'paid' THEN
    RAISE EXCEPTION 'Authorized payment must NEVER grant paid entitlement';
  END IF;

  PERFORM public.fail_payment(v_ord, 'Bank OTP timeout', 'BAD_OTP');
  -- Retry capture on same order_id succeeds atomically and generates participant_qr_keys
  v_fin_res := public.finalize_payment(v_ord, v_pay, 20000, 'INR', 'card', 'verify');
  IF NOT (v_fin_res->>'ok')::boolean OR (v_fin_res->>'idempotent')::boolean THEN
    RAISE EXCEPTION 'Expected fresh captured finalize_payment, got %', v_fin_res;
  END IF;

  -- Duplicate call (concurrent webhook race simulation) is strictly idempotent
  v_fin_res := public.finalize_payment(v_ord, v_pay, 20000, 'INR', 'card', 'webhook');
  IF NOT (v_fin_res->>'idempotent')::boolean THEN
    RAISE EXCEPTION 'Duplicate finalize_payment call must return idempotent=true';
  END IF;

  SELECT count(*)::int INTO v_qr_cnt FROM public.participant_qr_keys WHERE user_id = v_stu1;
  IF v_qr_cnt <> 1 THEN
    RAISE EXCEPTION 'Expected participant_qr_keys row created atomically on pass capture';
  END IF;

  -- Cross-user isolation on checkouts/payments via RLS
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_stu2::text, 'role', 'authenticated')::text, true);
  SELECT count(*)::int INTO v_cnt FROM public.payments WHERE user_id = v_stu1;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'Student 2 read Student 1 payment row via RLS!';
  END IF;
  RESET ROLE;

  -- 5. Illegal state transitions & append-only ledger enforcement (even for service_role)
  v_denied := false;
  BEGIN
    UPDATE public.payments SET status = 'created' WHERE id = v_pay_id;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Illegal payment state transition captured -> created must fail';
  END IF;

  v_denied := false;
  BEGIN
    UPDATE public.checkouts SET total_paise = 1 WHERE id = v_co_id;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'Checkout financial totals must remain immutable';
  END IF;

  SET LOCAL ROLE service_role;
  v_denied := false;
  BEGIN
    DELETE FROM public.payments WHERE id = v_pay_id;
  EXCEPTION WHEN OTHERS THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'service_role must NOT be allowed to delete payments ledger rows';
  END IF;
  RESET ROLE;

  -- 6. Webhook event dedupe & nested PII array sanitization + dispute alert
  v_pe_ok := public.record_payment_event_v2(
    'evt_db09_' || left(v_stu1::text, 8),
    'payment.captured',
    jsonb_build_object(
      'email', 'student@example.com',
      'contact', '+919876543210',
      'items', jsonb_build_array(jsonb_build_object('vpa', 'user@upi', 'card_id', 'card_123'))
    ),
    true,
    now(),
    v_ord,
    v_pay
  );
  IF NOT v_pe_ok THEN
    RAISE EXCEPTION 'First record_payment_event_v2 must return true';
  END IF;
  IF public.record_payment_event_v2('evt_db09_' || left(v_stu1::text, 8), 'payment.captured', '{}'::jsonb, true) THEN
    RAISE EXCEPTION 'Duplicate gateway_event_id must return false';
  END IF;

  SELECT payload INTO v_pe_payload FROM public.payment_events WHERE gateway_event_id = 'evt_db09_' || left(v_stu1::text, 8);
  IF (v_pe_payload->>'email') <> '[redacted]' OR (v_pe_payload->'items'->0->>'vpa') <> '[redacted]' THEN
    RAISE EXCEPTION 'Nested array/PII payload keys were not redacted cleanly: %', v_pe_payload;
  END IF;

  IF public.record_payment_dispute(v_pay, 'disp_db09_1', 'payment.dispute.created', 'Student chargeback') IS NULL THEN
    RAISE EXCEPTION 'record_payment_dispute failed to record captured payment dispute';
  END IF;
  IF (SELECT status FROM public.payments WHERE id = v_pay_id) <> 'disputed' THEN
    RAISE EXCEPTION 'Dispute created did not transition payment status to disputed';
  END IF;
END
$$;

ROLLBACK;
