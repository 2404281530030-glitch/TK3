-- ============================================================================
-- Migration 0032: Academic Profile Fields (Roll No, Semester) +
--                 Coordinator Selfie & Geo-Tagged Duty Attendance +
--                 Teacher Attendance Email Dispatches
-- Additive and idempotent: never drops or alters existing data destructively.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Academic fields on public.participants (roll_no & semester)
-- ---------------------------------------------------------------------------
ALTER TABLE public.participants
  ADD COLUMN IF NOT EXISTS roll_no text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS semester text NOT NULL DEFAULT '';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.participants'::regclass
      AND conname = 'participants_academic_extras_safe'
  ) THEN
    ALTER TABLE public.participants
      ADD CONSTRAINT participants_academic_extras_safe
      CHECK (
        char_length(roll_no) <= 40
        AND char_length(semester) <= 30
        AND roll_no !~ '[[:cntrl:]<>]'
        AND semester !~ '[[:cntrl:]<>]'
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_participants_academic_filters
  ON public.participants (course, year, semester, branch)
  WHERE deleted_at IS NULL;

-- Update save_profile() in place (same RETURNS TABLE signature for zero regression)
CREATE OR REPLACE FUNCTION public.save_profile(_user uuid, _payload jsonb, _expected_version integer)
RETURNS TABLE(
  user_id uuid,
  participant_code text,
  full_name text,
  email text,
  phone text,
  college text,
  course text,
  course_other text,
  branch text,
  year text,
  gender text,
  city text,
  state text,
  avatar_path text,
  profile_completed boolean,
  profile_version integer,
  profile_updated_at timestamp with time zone
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_full_name text;
  v_phone text;
  v_college text;
  v_course text;
  v_course_other text;
  v_branch text;
  v_year text;
  v_semester text;
  v_roll_no text;
  v_gender text;
  v_city text;
  v_state text;
  v_completed boolean;
  updated_rec public.participants%ROWTYPE;
BEGIN
  IF _user IS NULL OR _payload IS NULL OR jsonb_typeof(_payload) <> 'object' THEN
    RAISE EXCEPTION 'Invalid profile payload';
  END IF;

  v_full_name := trim(COALESCE(_payload->>'fullName', ''));
  v_phone := trim(COALESCE(_payload->>'mobile', ''));
  v_college := trim(COALESCE(_payload->>'college', ''));
  v_course := trim(COALESCE(_payload->>'course', ''));
  v_course_other := CASE WHEN v_course = 'Other' THEN trim(COALESCE(_payload->>'courseOther', '')) ELSE '' END;
  v_branch := trim(COALESCE(_payload->>'branch', ''));
  v_year := trim(COALESCE(_payload->>'year', ''));
  v_semester := trim(COALESCE(_payload->>'semester', ''));
  v_roll_no := trim(COALESCE(_payload->>'rollNo', ''));
  v_gender := NULLIF(trim(COALESCE(_payload->>'gender', '')), '');
  v_city := trim(COALESCE(_payload->>'city', ''));
  v_state := NULLIF(trim(COALESCE(_payload->>'state', '')), '');

  v_completed := (
    char_length(v_full_name) BETWEEN 2 AND 60
    AND v_phone ~ '^[6-9][0-9]{9}$'
    AND char_length(v_college) BETWEEN 2 AND 120
    AND char_length(v_course) >= 2
    AND (v_course <> 'Other' OR char_length(v_course_other) BETWEEN 2 AND 60)
    AND char_length(v_year) >= 2
    AND char_length(v_city) BETWEEN 2 AND 60
    AND v_state IS NOT NULL
  );

  UPDATE public.participants p SET
    full_name = v_full_name,
    phone = v_phone,
    college = v_college,
    course = v_course,
    course_other = v_course_other,
    branch = v_branch,
    year = v_year,
    semester = CASE WHEN _payload ? 'semester' THEN v_semester ELSE p.semester END,
    roll_no = CASE WHEN _payload ? 'rollNo' THEN v_roll_no ELSE p.roll_no END,
    gender = v_gender,
    city = v_city,
    state = v_state,
    profile_completed = v_completed,
    profile_version = p.profile_version + 1,
    profile_updated_at = now(),
    updated_at = now()
  WHERE p.user_id = _user
    AND p.profile_version = _expected_version
  RETURNING p.* INTO updated_rec;

  IF NOT FOUND THEN
    IF NOT EXISTS (SELECT 1 FROM public.participants p WHERE p.user_id = _user) THEN
      RAISE EXCEPTION 'participant_not_found';
    END IF;
    RAISE EXCEPTION 'version_conflict';
  END IF;

  RETURN QUERY SELECT
    updated_rec.user_id, updated_rec.participant_code, updated_rec.full_name, updated_rec.email, updated_rec.phone,
    updated_rec.college, updated_rec.course, updated_rec.course_other, updated_rec.branch, updated_rec.year,
    updated_rec.gender, updated_rec.city, updated_rec.state, updated_rec.avatar_path,
    updated_rec.profile_completed, updated_rec.profile_version, updated_rec.profile_updated_at;
END $$;

REVOKE ALL ON FUNCTION public.save_profile(uuid, jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_profile(uuid, jsonb, integer) TO service_role;

-- Service-role helper allowing an admin-created coordinator to save their academic
-- profile before marking duty attendance even if city/state onboarding was not run.
CREATE OR REPLACE FUNCTION public.save_coordinator_duty_profile(_user uuid, _payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text;
  v_full_name text;
  v_phone text;
  v_college text;
  v_course text;
  v_course_other text;
  v_branch text;
  v_roll_no text;
  v_year text;
  v_semester text;
  v_row public.participants%ROWTYPE;
  v_coord_ok boolean;
  v_can_complete boolean;
BEGIN
  IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin')
     AND COALESCE(current_setting('role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: server privilege required';
  END IF;

  IF _user IS NULL OR _payload IS NULL OR jsonb_typeof(_payload) <> 'object' THEN
    RAISE EXCEPTION 'Invalid academic profile payload';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = _user AND ur.role::text <> 'user'
  ) INTO v_coord_ok;

  IF NOT v_coord_ok THEN
    RAISE EXCEPTION 'Forbidden: organiser or coordinator role required';
  END IF;

  v_full_name := trim(COALESCE(_payload->>'fullName', ''));
  v_phone := trim(COALESCE(_payload->>'mobile', ''));
  v_college := trim(COALESCE(_payload->>'college', ''));
  v_course := trim(COALESCE(_payload->>'course', ''));
  v_course_other := CASE WHEN v_course = 'Other' THEN trim(COALESCE(_payload->>'courseOther', '')) ELSE '' END;
  v_branch := trim(COALESCE(_payload->>'branch', ''));
  v_roll_no := trim(COALESCE(_payload->>'rollNo', ''));
  v_year := trim(COALESCE(_payload->>'year', ''));
  v_semester := trim(COALESCE(_payload->>'semester', ''));

  IF char_length(v_full_name) < 2 OR char_length(v_full_name) > 60 THEN
    RAISE EXCEPTION 'Valid full name (2-60 chars) is required';
  END IF;
  IF v_phone <> '' AND v_phone !~ '^[6-9][0-9]{9}$' THEN
    RAISE EXCEPTION 'Valid 10-digit Indian mobile number required';
  END IF;
  IF char_length(v_college) < 2 OR char_length(v_college) > 120 THEN
    RAISE EXCEPTION 'Valid college name is required';
  END IF;
  IF char_length(v_course) < 2 OR char_length(v_roll_no) < 2 OR char_length(v_roll_no) > 40 OR char_length(v_year) < 2 OR char_length(v_semester) < 2 OR char_length(v_semester) > 30 THEN
    RAISE EXCEPTION 'Valid Department, Roll No, Year, and Semester are required';
  END IF;

  -- Ensure participant row exists even for edge accounts created without trigger
  SELECT email INTO v_email FROM auth.users WHERE id = _user;
  INSERT INTO public.participants (user_id, email, full_name)
  VALUES (_user, COALESCE(v_email, ''), v_full_name)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT * INTO v_row FROM public.participants WHERE user_id = _user FOR UPDATE;

  v_can_complete := (
    char_length(v_full_name) BETWEEN 2 AND 60
    AND (CASE WHEN v_phone <> '' THEN v_phone ELSE v_row.phone END) ~ '^[6-9][0-9]{9}$'
    AND char_length(v_college) BETWEEN 2 AND 120
    AND char_length(v_course) >= 2
    AND (v_course <> 'Other' OR char_length(v_course_other) BETWEEN 2 AND 60)
    AND char_length(v_year) >= 2
    AND char_length(v_row.city) BETWEEN 2 AND 60
    AND v_row.state IS NOT NULL
  );

  UPDATE public.participants p SET
    full_name = v_full_name,
    phone = CASE WHEN v_phone <> '' THEN v_phone ELSE p.phone END,
    college = v_college,
    course = v_course,
    course_other = v_course_other,
    branch = v_branch,
    roll_no = v_roll_no,
    year = v_year,
    semester = v_semester,
    profile_completed = CASE WHEN p.profile_completed OR v_can_complete THEN v_can_complete ELSE false END,
    profile_version = p.profile_version + 1,
    profile_updated_at = now(),
    updated_at = now()
  WHERE p.user_id = _user
  RETURNING p.* INTO v_row;

  UPDATE public.coordinators
  SET full_name = v_full_name,
      phone = CASE WHEN v_phone <> '' THEN v_phone ELSE phone END,
      updated_at = now()
  WHERE user_id = _user;

  RETURN jsonb_build_object(
    'userId', v_row.user_id,
    'fullName', v_row.full_name,
    'email', v_row.email,
    'phone', v_row.phone,
    'college', v_row.college,
    'course', v_row.course,
    'courseOther', v_row.course_other,
    'branch', v_row.branch,
    'rollNo', v_row.roll_no,
    'year', v_row.year,
    'semester', v_row.semester
  );
END $$;

REVOKE ALL ON FUNCTION public.save_coordinator_duty_profile(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_coordinator_duty_profile(uuid, jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Private Bucket for Coordinator Duty Selfies (zero public access)
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'duty-selfies',
  'duty-selfies',
  false,
  1048576,
  ARRAY['image/webp', 'image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 1048576,
    allowed_mime_types = ARRAY['image/webp', 'image/jpeg', 'image/png'];

-- ---------------------------------------------------------------------------
-- 3. Coordinator Selfie & Geo-Tagged Duty Attendance Ledger
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coordinator_duty_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  coordinator_id uuid REFERENCES public.coordinators(id) ON DELETE SET NULL,
  event_id uuid REFERENCES public.events(id) ON DELETE SET NULL,
  event_title text NOT NULL DEFAULT 'Registration Desk / General Duty',
  duty_role_label text NOT NULL DEFAULT 'Coordinator Duty',
  full_name text NOT NULL,
  email text NOT NULL,
  phone text NOT NULL DEFAULT '',
  college text NOT NULL DEFAULT '',
  department text NOT NULL,
  branch text NOT NULL DEFAULT '',
  roll_no text NOT NULL,
  year text NOT NULL,
  semester text NOT NULL,
  latitude double precision NOT NULL CHECK (latitude >= -90 AND latitude <= 90),
  longitude double precision NOT NULL CHECK (longitude >= -180 AND longitude <= 180),
  accuracy_meters double precision CHECK (accuracy_meters IS NULL OR (accuracy_meters >= 0 AND accuracy_meters <= 50000)),
  location_label text NOT NULL DEFAULT '',
  selfie_path text NOT NULL CHECK (char_length(selfie_path) BETWEEN 10 AND 240 AND selfie_path NOT LIKE '%..%'),
  note text NOT NULL DEFAULT '',
  marked_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_duty_attendance_marked_at
  ON public.coordinator_duty_attendance (marked_at DESC);
CREATE INDEX IF NOT EXISTS idx_duty_attendance_user
  ON public.coordinator_duty_attendance (user_id, marked_at DESC);
CREATE INDEX IF NOT EXISTS idx_duty_attendance_filters
  ON public.coordinator_duty_attendance (department, year, semester, branch, event_id);

ALTER TABLE public.coordinator_duty_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coordinator_duty_attendance FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.coordinator_duty_attendance FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.coordinator_duty_attendance TO authenticated, service_role;
GRANT INSERT, UPDATE, DELETE ON TABLE public.coordinator_duty_attendance TO service_role;

DROP POLICY IF EXISTS "duty_attendance_read_own_or_admin" ON public.coordinator_duty_attendance;
CREATE POLICY "duty_attendance_read_own_or_admin"
  ON public.coordinator_duty_attendance
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (
      public.is_staff()
      AND (
        public.has_permission('dashboard.view')
        OR public.has_permission('coordinators.manage')
      )
    )
  );

DROP TRIGGER IF EXISTS trg_audit_duty_attendance ON public.coordinator_duty_attendance;
CREATE TRIGGER trg_audit_duty_attendance
  AFTER INSERT OR UPDATE OR DELETE ON public.coordinator_duty_attendance
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

-- ---------------------------------------------------------------------------
-- 4. Teacher Attendance Email Dispatches Ledger
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.teacher_attendance_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sent_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  teacher_emails text[] NOT NULL CHECK (cardinality(teacher_emails) BETWEEN 1 AND 20),
  teacher_name text NOT NULL DEFAULT '',
  subject text NOT NULL,
  message text NOT NULL DEFAULT '',
  filters_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  attendance_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  record_count integer NOT NULL CHECK (record_count >= 1),
  delivery_status text NOT NULL CHECK (delivery_status IN ('sent', 'queued', 'partial', 'failed')),
  provider_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_teacher_dispatches_created
  ON public.teacher_attendance_dispatches (created_at DESC);

ALTER TABLE public.teacher_attendance_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teacher_attendance_dispatches FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.teacher_attendance_dispatches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.teacher_attendance_dispatches TO authenticated, service_role;
GRANT INSERT, UPDATE, DELETE ON TABLE public.teacher_attendance_dispatches TO service_role;

DROP POLICY IF EXISTS "teacher_dispatches_admin_read" ON public.teacher_attendance_dispatches;
CREATE POLICY "teacher_dispatches_admin_read"
  ON public.teacher_attendance_dispatches
  FOR SELECT
  TO authenticated
  USING (
    public.is_staff()
    AND (
      public.has_permission('dashboard.view')
      OR public.has_permission('coordinators.manage')
    )
  );

DROP TRIGGER IF EXISTS trg_audit_teacher_dispatches ON public.teacher_attendance_dispatches;
CREATE TRIGGER trg_audit_teacher_dispatches
  AFTER INSERT OR UPDATE OR DELETE ON public.teacher_attendance_dispatches
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();
