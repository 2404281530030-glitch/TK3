-- Day 3 Database Security, RLS, RPC, Signup Trigger, and Storage Test Suite
-- Designed to execute inside a BEGIN ... ROLLBACK transaction via scripts/db-test.ts.

DO $$
DECLARE
  u_a uuid := 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1'::uuid;
  u_b uuid := 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbb2'::uuid;
  u_adm uuid := 'cccccccc-3333-4333-8333-ccccccccccc3'::uuid;
  u_mail_bad uuid := 'dddddddd-4444-4444-8444-ddddddddddd4'::uuid;
  u_mail_ok uuid := 'eeeeeeee-5555-4555-8555-eeeeeeeeeee5'::uuid;

  row_count int;
  err_msg text;
  code_a text;
  code_b text;
  saved_row record;
  masked_name text;
  team_id uuid;
  iter int;
  saw_rate_limit boolean := false;
BEGIN
  -- -------------------------------------------------------------------------
  -- 1. Password signup block trigger on auth.users (Migration 0003)
  -- -------------------------------------------------------------------------
  BEGIN
    INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
    VALUES (
      u_mail_bad,
      'random-student@example.com',
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"full_name":"Random Student"}'::jsonb
    );
    RAISE EXCEPTION 'FAIL: un-allowlisted email password signup was not rejected';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Google-only%' THEN
      RAISE EXCEPTION 'FAIL: unexpected error for un-allowlisted email signup: %', SQLERRM;
    END IF;
  END;

  INSERT INTO public.signup_allowlist (email, note)
  VALUES ('allowed-admin-test@example.com', 'db-test')
  ON CONFLICT DO NOTHING;

  INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
  VALUES (
    u_mail_ok,
    'allowed-admin-test@example.com',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"full_name":"Allowed Organiser"}'::jsonb
  );

  -- Google users pass trigger and malformed Google display names never break signup
  INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
  VALUES (
    u_a,
    'usera.test@example.com',
    '{"provider":"google","providers":["google"]}'::jsonb,
    '{"full_name":"User A 123 🔥"}'::jsonb
  );

  INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
  VALUES (
    u_b,
    'userb.test@example.com',
    '{"provider":"google","providers":["google"]}'::jsonb,
    '{"full_name":"Rohan Verma"}'::jsonb
  );

  INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
  VALUES (
    u_adm,
    'admin.test@example.com',
    '{"provider":"google","providers":["google"]}'::jsonb,
    '{"full_name":"Festival Admin"}'::jsonb
  );

  INSERT INTO public.user_roles (user_id, role)
  VALUES (u_adm, 'admin')
  ON CONFLICT DO NOTHING;

  -- Verify unambiguous random participant codes (F6)
  SELECT participant_code INTO code_a FROM public.participants WHERE user_id = u_a;
  SELECT participant_code INTO code_b FROM public.participants WHERE user_id = u_b;
  IF code_a !~ '^TK3-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{7}$' OR code_a = code_b THEN
    RAISE EXCEPTION 'FAIL: invalid or duplicate random participant codes (% / %)', code_a, code_b;
  END IF;

  -- Verify old update_my_profile was dropped
  IF EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'update_my_profile') THEN
    RAISE EXCEPTION 'FAIL: legacy public.update_my_profile still exists';
  END IF;

  -- Verify service-role-only save_profile execution restrictions
  IF has_function_privilege('anon', 'public.save_profile(uuid, jsonb, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.save_profile(uuid, jsonb, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: save_profile must never be executable by anon or authenticated';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.save_profile(uuid, jsonb, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: service_role must be able to execute save_profile';
  END IF;

  -- -------------------------------------------------------------------------
  -- 2. Service-role save_profile: allow-list, mass assignment, version conflict
  -- -------------------------------------------------------------------------
  SELECT * INTO saved_row FROM public.save_profile(
    u_a,
    jsonb_build_object(
      'fullName', 'Aarav Sharma',
      'mobile', '9810293847',
      'college', 'Kashi Institute of Technology',
      'course', 'B.Tech',
      'branch', 'CSE',
      'year', '2nd Year',
      'city', 'Varanasi',
      'state', 'Uttar Pradesh',
      'email', 'attacker@evil.com',
      'user_id', u_b::text,
      'payment_status', 'paid',
      'amount_paid', 99999,
      'profile_completed', false,
      'role', 'admin',
      '$set', jsonb_build_object('payment_status', 'paid')
    ),
    0
  );

  IF saved_row.email <> 'usera.test@example.com' OR saved_row.profile_version <> 1 OR NOT saved_row.profile_completed THEN
    RAISE EXCEPTION 'FAIL: save_profile did not preserve email or increment version / compute completion';
  END IF;

  IF EXISTS (SELECT 1 FROM public.participants WHERE user_id = u_a AND payment_status = 'paid') THEN
    RAISE EXCEPTION 'FAIL: mass assignment altered payment_status';
  END IF;

  -- Stale version must fail with version_conflict
  BEGIN
    PERFORM * FROM public.save_profile(
      u_a,
      '{"fullName":"Aarav Sharma","mobile":"9810293847","college":"Kashi Institute of Technology","course":"B.Tech","year":"2nd Year","city":"Varanasi","state":"Uttar Pradesh"}'::jsonb,
      0
    );
    RAISE EXCEPTION 'FAIL: stale expectedVersion did not fail';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%version_conflict%' THEN
      RAISE EXCEPTION 'FAIL: unexpected version conflict error: %', SQLERRM;
    END IF;
  END;

  -- CHECK constraint defensive enforcement against invalid raw SQL writes
  BEGIN
    UPDATE public.participants SET phone = '123' WHERE user_id = u_a;
    RAISE EXCEPTION 'FAIL: invalid phone accepted by CHECK constraint';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    UPDATE public.participants SET state = 'NotARealState' WHERE user_id = u_a;
    RAISE EXCEPTION 'FAIL: invalid state accepted by FK';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;

  -- -------------------------------------------------------------------------
  -- 3. Anon isolation checks
  -- -------------------------------------------------------------------------
  SET LOCAL ROLE anon;
  PERFORM set_config('request.jwt.claims', '{}', true);

  BEGIN
    SELECT count(*) INTO row_count FROM public.participants;
    IF row_count <> 0 THEN
      RAISE EXCEPTION 'FAIL: anon could read % participants rows', row_count;
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    EXECUTE 'SELECT count(*) FROM public.signup_allowlist';
    RAISE EXCEPTION 'FAIL: anon could query signup_allowlist';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    EXECUTE 'SELECT count(*) FROM public.rate_limit_hits';
    RAISE EXCEPTION 'FAIL: anon could query rate_limit_hits';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    UPDATE public.settings SET fee_amount = 1 WHERE id = 1;
    GET DIAGNOSTICS row_count = ROW_COUNT;
    IF row_count > 0 THEN RAISE EXCEPTION 'FAIL: anon updated settings'; END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- 4. Authenticated user B vs user A + enumeration / gate checks
  -- -------------------------------------------------------------------------
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u_b::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', u_b::text, true);

  SELECT count(*) INTO row_count FROM public.participants WHERE user_id = u_a;
  IF row_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: user B could read user A row';
  END IF;

  UPDATE public.participants SET full_name = 'Hacked' WHERE user_id = u_a;
  GET DIAGNOSTICS row_count = ROW_COUNT;
  IF row_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: user B could update user A row';
  END IF;

  UPDATE public.participants SET payment_status = 'paid' WHERE user_id = u_b;
  GET DIAGNOSTICS row_count = ROW_COUNT;
  IF row_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: user B could directly update own participant row';
  END IF;

  -- Ensure a published event exists inside the rollback transaction for Day 3/4 join-gate parity
  RESET ROLE;
  INSERT INTO public.events (slug, title, department, status)
  VALUES ('hackathon', '24-Hour Hackathon', 'Flagship', 'published')
  ON CONFLICT (slug) DO UPDATE SET status = 'published';

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u_b::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', u_b::text, true);

  -- Incomplete profile gate on check_can_join (via join_event when payment would otherwise succeed / before pay)
  BEGIN
    PERFORM public.join_event('hackathon');
    RAISE EXCEPTION 'FAIL: user B with incomplete profile joined event';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Complete your profile first%' THEN
      RAISE EXCEPTION 'FAIL: expected Complete your profile first, got: %', SQLERRM;
    END IF;
  END;

  -- lookup_participant returns masked name for other user, empty for self & unknown
  SELECT l.full_name INTO masked_name FROM public.lookup_participant(code_a) l;
  IF masked_name IS DISTINCT FROM 'Aarav S.' THEN
    RAISE EXCEPTION 'FAIL: lookup_participant expected masked "Aarav S.", got: %', masked_name;
  END IF;

  SELECT count(*) INTO row_count FROM public.lookup_participant(code_b);
  IF row_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: self lookup should return empty';
  END IF;

  SELECT count(*) INTO row_count FROM public.lookup_participant('TK3-ZZZZZZZ');
  IF row_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: missing code lookup should return empty';
  END IF;

  -- lookup rate limit triggers at >20 calls
  FOR iter IN 1..25 LOOP
    BEGIN
      PERFORM * FROM public.lookup_participant(code_a);
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM LIKE '%rate_limited%' THEN
        saw_rate_limit := true;
        EXIT;
      END IF;
    END;
  END LOOP;
  IF NOT saw_rate_limit THEN
    RAISE EXCEPTION 'FAIL: lookup_participant was not rate limited after >20 calls';
  END IF;

  -- invite_member generic message leaks no existence information
  RESET ROLE;
  INSERT INTO public.teams (id, event_slug, name, leader_id)
  VALUES (gen_random_uuid(), 'hackathon', 'SecTestSquad', u_a)
  ON CONFLICT DO NOTHING
  RETURNING id INTO team_id;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u_a::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', u_a::text, true);

  BEGIN
    PERFORM public.invite_member(team_id, 'TK3-ZZZZZZZ', 6);
    RAISE EXCEPTION 'FAIL: invite missing participant should fail';
  EXCEPTION WHEN OTHERS THEN
    err_msg := SQLERRM;
    IF err_msg LIKE '%No participant with ID%' OR err_msg LIKE '%TK3-ZZZZZZZ%' THEN
      RAISE EXCEPTION 'FAIL: invite_member leaked existence in message: %', err_msg;
    END IF;
  END;

  RESET ROLE;

  -- -------------------------------------------------------------------------
  -- 5. Storage bucket config & RLS isolation (Migration 0005)
  -- -------------------------------------------------------------------------
  SELECT count(*) INTO row_count
  FROM storage.buckets
  WHERE id = 'avatars'
    AND public = false
    AND file_size_limit = 1048576
    AND 'image/webp' = ANY(allowed_mime_types)
    AND NOT ('image/svg+xml' = ANY(allowed_mime_types));

  IF row_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: avatars bucket privacy, size limit, or mime restriction invalid';
  END IF;

  -- Simulate user B trying to write into user A folder
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u_b::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', u_b::text, true);

  BEGIN
    INSERT INTO storage.objects (bucket_id, name, owner)
    VALUES ('avatars', u_a::text || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp', u_b);
    RAISE EXCEPTION 'FAIL: user B wrote object into user A folder';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  -- User A can insert own object, user B cannot select/delete it, admin can select it
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u_a::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', u_a::text, true);
  INSERT INTO storage.objects (bucket_id, name, owner)
  VALUES ('avatars', u_a::text || '/11111111-1111-4111-8111-111111111111.webp', u_a);

  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u_b::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', u_b::text, true);
  SELECT count(*) INTO row_count FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE (u_a::text || '/%');
  IF row_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: user B selected user A avatar object';
  END IF;

  -- Modern Supabase blocks raw SQL DELETE on storage.objects via storage.protect_delete();
  -- verify either RLS returns 0 rows or protect_delete rejects cleanly AND verify avatars_delete_own policy exists.
  BEGIN
    DELETE FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE (u_a::text || '/%');
    GET DIAGNOSTICS row_count = ROW_COUNT;
    IF row_count <> 0 THEN
      RAISE EXCEPTION 'FAIL: user B deleted user A avatar object';
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'avatars_delete_own'
      AND cmd = 'DELETE'
  ) THEN
    RAISE EXCEPTION 'FAIL: avatars_delete_own DELETE policy missing on storage.objects';
  END IF;

  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u_adm::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', u_adm::text, true);
  SELECT count(*) INTO row_count FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE (u_a::text || '/%');
  IF row_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: admin could not inspect avatar object';
  END IF;

  RESET ROLE;
END $$;
