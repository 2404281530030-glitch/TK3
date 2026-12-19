-- Migration 0032 Database Verification Suite (rollback-safe)
DO $$
DECLARE
  u_coord uuid := 'aaaaaaaa-3232-4111-8111-aaaaaaaaaa31'::uuid;
  u_coord2 uuid := 'aaaaaaaa-3232-4111-8111-aaaaaaaaaa32'::uuid;
  u_adm uuid := 'aaaaaaaa-3232-4111-8111-aaaaaaaaaa33'::uuid;
  att_id uuid;
  disp_id uuid;
  saved_prof record;
  coord_prof jsonb;
  vis_count int;
  disp_vis_count int;
BEGIN
  INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
  VALUES
    (u_coord, 'coord32a@example.com', '{"provider":"google","providers":["google"]}'::jsonb, '{"full_name":"Coord A"}'::jsonb),
    (u_coord2, 'coord32b@example.com', '{"provider":"google","providers":["google"]}'::jsonb, '{"full_name":"Coord B"}'::jsonb),
    (u_adm, 'adm32@example.com', '{"provider":"google","providers":["google"]}'::jsonb, '{"full_name":"Admin 32"}'::jsonb);

  INSERT INTO public.user_roles (user_id, role)
  VALUES
    (u_coord, 'coordinator'),
    (u_coord2, 'coordinator'),
    (u_adm, 'admin')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.coordinators (email, full_name, status, user_id)
  VALUES
    ('coord32a@example.com', 'Coord A', 'active', u_coord),
    ('coord32b@example.com', 'Coord B', 'active', u_coord2);

  -- 1. save_profile persists rollNo & semester cleanly without breaking return type
  SELECT * INTO saved_prof FROM public.save_profile(
    u_coord2,
    jsonb_build_object(
      'fullName', 'Coord Two',
      'mobile', '9810293847',
      'college', 'Kashi Institute of Technology',
      'course', 'B.Pharma',
      'branch', 'Pharmaceutics',
      'rollNo', 'BP-2026-019',
      'year', '2nd Year',
      'semester', 'Semester 4',
      'city', 'Varanasi',
      'state', 'Uttar Pradesh'
    ),
    0
  );

  IF NOT EXISTS (
    SELECT 1 FROM public.participants
    WHERE user_id = u_coord2 AND course = 'B.Pharma' AND roll_no = 'BP-2026-019' AND semester = 'Semester 4'
  ) THEN
    RAISE EXCEPTION 'FAIL: save_profile did not persist course/roll_no/semester';
  END IF;

  -- 2. save_coordinator_duty_profile sets academic fields even when city/state are empty
  SELECT public.save_coordinator_duty_profile(
    u_coord,
    jsonb_build_object(
      'fullName', 'Coord One',
      'mobile', '9810293848',
      'college', 'Kashi Institute of Technology',
      'course', 'MCA',
      'branch', 'Computer Applications',
      'rollNo', 'MCA-2026-007',
      'year', '1st Year',
      'semester', 'Semester 2'
    )
  ) INTO coord_prof;

  IF coord_prof->>'rollNo' <> 'MCA-2026-007' OR coord_prof->>'semester' <> 'Semester 2' THEN
    RAISE EXCEPTION 'FAIL: save_coordinator_duty_profile returned unexpected payload %', coord_prof;
  END IF;

  -- 3. Insert duty attendance row & teacher dispatch via privileged context
  INSERT INTO public.coordinator_duty_attendance (
    user_id, event_title, duty_role_label, full_name, email, college,
    department, branch, roll_no, year, semester, latitude, longitude, selfie_path
  ) VALUES (
    u_coord, 'Registration Desk / General Duty', 'Registration Coordinator', 'Coord One', 'coord32a@example.com',
    'Kashi Institute of Technology', 'MCA', 'Computer Applications', 'MCA-2026-007',
    '1st Year', 'Semester 2', 25.2677, 82.9913, u_coord::text || '/2026-12-19/selfie.jpg'
  ) RETURNING id INTO att_id;

  INSERT INTO public.teacher_attendance_dispatches (
    sent_by, teacher_emails, teacher_name, subject, message, attendance_ids, record_count, delivery_status
  ) VALUES (
    u_adm, ARRAY['hod.mca@example.com'], 'Prof. Mishra', 'Duty Attendance MCA',
    'Approved coordinator duty.', ARRAY[att_id], 1, 'queued'
  ) RETURNING id INTO disp_id;

  -- 4. Verify RLS: coord2 cannot read coord1's attendance or teacher_dispatches, while admin can read both
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u_coord2::text, 'role', 'authenticated')::text, true);

  SELECT count(*)::int INTO vis_count FROM public.coordinator_duty_attendance WHERE id = att_id;
  IF vis_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: coordinator 2 read coordinator 1 duty attendance under RLS';
  END IF;

  SELECT count(*)::int INTO disp_vis_count FROM public.teacher_attendance_dispatches WHERE id = disp_id;
  IF disp_vis_count <> 0 THEN
    RAISE EXCEPTION 'FAIL: coordinator read admin teacher_attendance_dispatches under RLS';
  END IF;

  -- Coordinator 1 CAN read own row
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u_coord::text, 'role', 'authenticated')::text, true);
  SELECT count(*)::int INTO vis_count FROM public.coordinator_duty_attendance WHERE id = att_id;
  IF vis_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: coordinator 1 could not read own duty attendance under RLS';
  END IF;

  -- Coordinator cannot directly insert into coordinator_duty_attendance bypassing server selfie checks
  BEGIN
    INSERT INTO public.coordinator_duty_attendance (
      user_id, full_name, email, department, roll_no, year, semester, latitude, longitude, selfie_path
    ) VALUES (
      u_coord, 'Fake', 'coord32a@example.com', 'BCA', '123', '1st Year', 'Semester 1', 25.2, 82.9, u_coord::text || '/x/y.jpg'
    );
    RAISE EXCEPTION 'FAIL: authenticated coordinator inserted directly into coordinator_duty_attendance';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  -- Admin CAN read both attendance & dispatches
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u_adm::text, 'role', 'authenticated')::text, true);
  SELECT count(*)::int INTO vis_count FROM public.coordinator_duty_attendance WHERE id = att_id;
  SELECT count(*)::int INTO disp_vis_count FROM public.teacher_attendance_dispatches WHERE id = disp_id;
  IF vis_count <> 1 OR disp_vis_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: admin could not read attendance (%) or dispatch (%)', vis_count, disp_vis_count;
  END IF;

  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
END $$;
