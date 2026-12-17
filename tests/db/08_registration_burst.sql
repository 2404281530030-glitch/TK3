-- Phase 3 Registration Burst, Atomic Seat Counter & Analytics Snapshot Tests (rolled back cleanly)

DO $$
DECLARE
  v_run text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  v_ev_id uuid;
  v_slug text := 'p3-cap-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
  v_users uuid[];
  v_uid uuid;
  v_idx int;
  v_full_err boolean := false;
  v_left int;
  v_taken int;
  v_chk_active uuid;
  v_chk_expired uuid;
  v_swept int;
  v_snap jsonb;
BEGIN
  -- 1. Seed 12 paid, profile-complete students
  v_users := ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 12));
  FOR v_idx IN 1..12 LOOP
    v_uid := v_users[v_idx];
    INSERT INTO auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
    VALUES (
      v_uid,
      '00000000-0000-0000-0000-000000000000',
      'p3-stu-' || v_idx || '-' || v_run || '@example.org',
      'x',
      now(),
      '{"provider":"google","providers":["google"]}'::jsonb,
      jsonb_build_object('full_name', 'Burst Student ' || chr(64 + v_idx)),
      'authenticated',
      'authenticated',
      now(),
      now()
    );

    UPDATE public.participants
    SET full_name = 'Burst Student ' || chr(64 + v_idx),
        phone = '98102938' || lpad(v_idx::text, 2, '0'),
        college = 'KIT Varanasi',
        course = 'B.Tech',
        year = '2nd Year',
        city = 'Varanasi',
        state = 'Uttar Pradesh',
        profile_completed = true,
        payment_status = 'paid',
        amount_paid = 200
    WHERE user_id = v_uid;
  END LOOP;

  -- Ensure registrations are open for this test transaction
  UPDATE public.settings SET registrations_open = true WHERE id = 1;

  -- 2. Create 10-seat event
  INSERT INTO public.events (slug, title, department, status, seats_total)
  VALUES (v_slug, 'Phase 3 Burst Event', 'Flagship', 'published', 10)
  RETURNING id INTO v_ev_id;

  -- 3. Create 1 active checkout hold and 1 expired hold for slots before joining
  INSERT INTO public.checkouts (user_id, status, idempotency_key, currency, pass_fee_paise, events_fee_paise, total_paise, expires_at)
  VALUES
    (v_users[11], 'pending_payment', 'hold-active-' || v_run, 'INR', 0, 10000, 10000, now() + interval '10 minutes')
  RETURNING id INTO v_chk_active;

  INSERT INTO public.checkouts (user_id, status, idempotency_key, currency, pass_fee_paise, events_fee_paise, total_paise, expires_at)
  VALUES
    (v_users[12], 'pending_payment', 'hold-expired-' || v_run, 'INR', 0, 10000, 10000, now() - interval '2 minutes')
  RETURNING id INTO v_chk_expired;

  INSERT INTO public.checkout_items (checkout_id, item_type, event_id, title_snapshot, amount_paise)
  VALUES
    (v_chk_active, 'event_fee', v_ev_id, 'Phase 3 Burst Event', 10000),
    (v_chk_expired, 'event_fee', v_ev_id, 'Phase 3 Burst Event', 10000);

  -- Expired hold must NOT reduce seats_left; active hold leaves 9 seats available
  SELECT public.seats_left(v_ev_id) INTO v_left;
  ASSERT v_left = 9, 'Expected 9 seats left (10 total minus 1 active hold; expired ignored), got ' || v_left;

  -- sweep_expired_checkouts_guarded must expire only the expired checkout cleanly
  SELECT public.sweep_expired_checkouts_guarded() INTO v_swept;
  ASSERT v_swept >= 1, 'Expected sweep_expired_checkouts_guarded to expire >= 1 hold';
  ASSERT (SELECT status FROM public.checkouts WHERE id = v_chk_expired) = 'expired', 'Expired checkout status mismatch';
  ASSERT (SELECT status FROM public.checkouts WHERE id = v_chk_active) = 'pending_payment', 'Active checkout must remain active';

  -- 4. Join 9 users atomically via join_event (filling all remaining 9 non-held seats)
  FOR v_idx IN 1..9 LOOP
    PERFORM set_config('request.jwt.claim.sub', v_users[v_idx]::text, true);
    PERFORM public.join_event(v_slug);
  END LOOP;

  SELECT seats_taken INTO v_taken FROM public.events WHERE id = v_ev_id;
  ASSERT v_taken = 9, 'Expected atomic seats_taken = 9, got ' || v_taken;
  ASSERT public.seats_left(v_ev_id) = 0, 'Expected seats_left = 0 (9 taken + 1 hold)';

  -- 5. 10th join while 1 hold is active must fail cleanly as Event is full
  v_full_err := false;
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', v_users[10]::text, true);
    PERFORM public.join_event(v_slug);
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%Event is full%' THEN
      v_full_err := true;
    ELSE
      RAISE;
    END IF;
  END;
  ASSERT v_full_err, 'Expected Event is full rejection when taken + hold reaches capacity';

  -- 6. User 1 leaves -> seats_taken decrements atomically to 8 and User 10 can join
  PERFORM set_config('request.jwt.claim.sub', v_users[1]::text, true);
  PERFORM public.leave_event(v_slug);
  SELECT seats_taken INTO v_taken FROM public.events WHERE id = v_ev_id;
  ASSERT v_taken = 8, 'Expected seats_taken = 8 after leave_event, got ' || v_taken;

  PERFORM set_config('request.jwt.claim.sub', v_users[10]::text, true);
  PERFORM public.join_event(v_slug);
  SELECT seats_taken INTO v_taken FROM public.events WHERE id = v_ev_id;
  ASSERT v_taken = 9, 'Expected seats_taken = 9 after replacement join, got ' || v_taken;

  -- 7. Full admin analytics snapshot builds cleanly inside transaction
  v_snap := public.admin_full_analytics_snapshot(14);
  ASSERT (v_snap->'summary'->>'totalUsers')::int >= 12, 'Snapshot summary should include test participants';
  ASSERT jsonb_array_length(v_snap->'dailySeries') = 14, 'Expected 14-day IST series';
END $$;
