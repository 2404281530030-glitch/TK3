-- Phase 5: Event attendance tracking, faculty contacts, reports & pass verification

-- ---------------------------------------------------------------------------
-- 1. Shared display-name masking helper (for public verification endpoints)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mask_display_name(_full_name text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  words text[];
BEGIN
  words := regexp_split_to_array(trim(COALESCE(_full_name, '')), '\s+');
  IF array_length(words, 1) IS NULL OR words[1] = '' THEN
    RETURN 'Participant';
  END IF;
  IF array_length(words, 1) = 1 THEN
    RETURN words[1];
  END IF;
  RETURN words[1] || ' ' || left(words[array_length(words, 1)], 1) || '.';
END
$$;

REVOKE ALL ON FUNCTION public.mask_display_name(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mask_display_name(text) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Tables: attendance, faculty_contacts, attendance_reports
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id uuid NOT NULL UNIQUE REFERENCES public.event_registrations(id) ON DELETE RESTRICT,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'present' CHECK (status IN ('present', 'absent')),
  checked_in_at timestamptz NOT NULL DEFAULT now(),
  marked_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  method text NOT NULL DEFAULT 'qr' CHECK (method IN ('qr', 'manual')),
  edited_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  edit_reason text NULL CHECK (
    edit_reason IS NULL OR (char_length(trim(edit_reason)) BETWEEN 3 AND 300 AND NOT public.has_unsafe_text_chars(edit_reason, false))
  ),
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_attendance_event_status ON public.attendance (event_id, status);
CREATE INDEX IF NOT EXISTS idx_attendance_user ON public.attendance (user_id);

DROP TRIGGER IF EXISTS trg_attendance_version ON public.attendance;
CREATE TRIGGER trg_attendance_version
  BEFORE UPDATE ON public.attendance
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

REVOKE ALL ON TABLE public.attendance FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.attendance TO authenticated;
GRANT ALL ON TABLE public.attendance TO service_role;
ALTER TABLE public.attendance ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "attendance read own or staff_coord" ON public.attendance;
CREATE POLICY "attendance read own or staff_coord"
  ON public.attendance
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT public.has_permission('attendance.view'))
    OR (SELECT public.is_assigned_coordinator(event_id))
  );

CREATE TABLE IF NOT EXISTS public.faculty_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 80 AND NOT public.has_unsafe_text_chars(name, false)),
  email text NULL CHECK (
    email IS NULL OR (char_length(email) <= 120 AND email ~* '^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$' AND NOT public.has_unsafe_text_chars(email, false))
  ),
  phone text NULL CHECK (phone IS NULL OR phone ~ '^[6-9][0-9]{9}$'),
  notify boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_faculty_contacts_event ON public.faculty_contacts (event_id);

DROP TRIGGER IF EXISTS trg_faculty_contacts_version ON public.faculty_contacts;
CREATE TRIGGER trg_faculty_contacts_version
  BEFORE UPDATE ON public.faculty_contacts
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

REVOKE ALL ON TABLE public.faculty_contacts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.faculty_contacts TO authenticated;
GRANT ALL ON TABLE public.faculty_contacts TO service_role;
ALTER TABLE public.faculty_contacts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "faculty_contacts staff read" ON public.faculty_contacts;
CREATE POLICY "faculty_contacts staff read"
  ON public.faculty_contacts
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('attendance.view'))
    OR (SELECT public.has_permission('coordinators.manage'))
    OR (SELECT public.is_assigned_coordinator(event_id))
  );

CREATE TABLE IF NOT EXISTS public.attendance_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  generated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  present_count int NOT NULL CHECK (present_count >= 0),
  absent_count int NOT NULL CHECK (absent_count >= 0),
  total_count int NOT NULL CHECK (total_count = present_count + absent_count AND total_count >= 0),
  sent_at timestamptz NULL,
  channel text NOT NULL DEFAULT 'email' CHECK (channel IN ('email', 'whatsapp', 'download')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_attendance_reports_event ON public.attendance_reports (event_id, created_at DESC);

REVOKE ALL ON TABLE public.attendance_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.attendance_reports TO authenticated;
GRANT ALL ON TABLE public.attendance_reports TO service_role;
ALTER TABLE public.attendance_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "attendance_reports staff read" ON public.attendance_reports;
CREATE POLICY "attendance_reports staff read"
  ON public.attendance_reports
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('attendance.view'))
    OR (SELECT public.is_assigned_coordinator(event_id))
  );

-- ---------------------------------------------------------------------------
-- 3. Attendance check-in, edit, summary, report & public pass verify RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_attendance(
  _actor uuid,
  _pass_token_or_code text,
  _event uuid,
  _method text DEFAULT 'qr'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ev record;
  v_reg record;
  v_part record;
  v_existing record;
  v_new_id uuid;
  v_token text;
BEGIN
  IF _actor IS NULL OR (
    NOT public.has_permission_for(_actor, 'attendance.mark')
    AND NOT public.is_coordinator_assigned_user(_actor, _event)
  ) THEN
    RAISE EXCEPTION 'Forbidden: attendance permission or event coordinator assignment required';
  END IF;

  IF _method NOT IN ('qr', 'manual') THEN
    RAISE EXCEPTION 'Invalid check-in method';
  END IF;

  v_token := trim(COALESCE(_pass_token_or_code, ''));
  IF char_length(v_token) < 6 THEN
    RAISE EXCEPTION 'Invalid pass token or registration code';
  END IF;

  SELECT id, slug, title, checkin_opens_at, checkin_closes_at
  INTO v_ev
  FROM public.events
  WHERE id = _event;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found';
  END IF;

  IF v_ev.checkin_opens_at IS NOT NULL AND now() < v_ev.checkin_opens_at THEN
    RAISE EXCEPTION 'Check-in window has not opened yet';
  END IF;
  IF v_ev.checkin_closes_at IS NOT NULL AND now() > v_ev.checkin_closes_at THEN
    RAISE EXCEPTION 'Check-in window has closed';
  END IF;

  SELECT r.id, r.user_id, r.event_id, r.status, r.registration_code
  INTO v_reg
  FROM public.event_registrations r
  WHERE (r.pass_token = v_token OR upper(r.registration_code) = upper(v_token))
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Registration pass not found';
  END IF;
  IF v_reg.event_id <> _event THEN
    RAISE EXCEPTION 'Pass does not belong to this event';
  END IF;
  IF v_reg.status <> 'confirmed' THEN
    RAISE EXCEPTION 'Registration is not confirmed (status: %)', v_reg.status;
  END IF;

  SELECT full_name, participant_code, college
  INTO v_part
  FROM public.participants
  WHERE user_id = v_reg.user_id;

  INSERT INTO public.attendance (
    registration_id, event_id, user_id, status, checked_in_at, marked_by, method
  ) VALUES (
    v_reg.id, _event, v_reg.user_id, 'present', now(), _actor, _method
  )
  ON CONFLICT (registration_id) DO NOTHING
  RETURNING id INTO v_new_id;

  IF v_new_id IS NULL THEN
    SELECT a.checked_in_at, a.marked_by, a.status INTO v_existing
    FROM public.attendance a
    WHERE a.registration_id = v_reg.id;

    RETURN jsonb_build_object(
      'already_marked', true,
      'first_marked_at', v_existing.checked_in_at,
      'by', v_existing.marked_by,
      'status', v_existing.status,
      'participant', jsonb_build_object(
        'full_name', v_part.full_name,
        'participant_code', v_part.participant_code,
        'registration_code', v_reg.registration_code,
        'event', v_ev.title,
        'college', v_part.college
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'already_marked', false,
    'attendance_id', v_new_id,
    'marked_at', now(),
    'status', 'present',
    'participant', jsonb_build_object(
      'full_name', v_part.full_name,
      'participant_code', v_part.participant_code,
      'registration_code', v_reg.registration_code,
      'event', v_ev.title,
      'college', v_part.college
    )
  );
END
$$;

REVOKE ALL ON FUNCTION public.mark_attendance(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_attendance(uuid, text, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.edit_attendance(
  _actor uuid,
  _registration uuid,
  _status text,
  _reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reason text;
  v_reg record;
BEGIN
  IF _actor IS NULL OR NOT public.has_permission_for(_actor, 'attendance.edit') THEN
    RAISE EXCEPTION 'Forbidden: attendance.edit permission required';
  END IF;
  IF _status NOT IN ('present', 'absent') THEN
    RAISE EXCEPTION 'Invalid attendance status';
  END IF;
  v_reason := trim(COALESCE(_reason, ''));
  IF char_length(v_reason) < 3 OR char_length(v_reason) > 300 OR public.has_unsafe_text_chars(v_reason, false) THEN
    RAISE EXCEPTION 'Valid audit reason required for attendance edit';
  END IF;

  SELECT id, event_id, user_id, status INTO v_reg
  FROM public.event_registrations
  WHERE id = _registration;

  IF NOT FOUND OR v_reg.status <> 'confirmed' THEN
    RAISE EXCEPTION 'Confirmed registration not found';
  END IF;

  INSERT INTO public.attendance (
    registration_id, event_id, user_id, status, checked_in_at, marked_by, method, edited_by, edit_reason
  ) VALUES (
    v_reg.id, v_reg.event_id, v_reg.user_id, _status, now(), _actor, 'manual', _actor, v_reason
  )
  ON CONFLICT (registration_id)
  DO UPDATE SET
    status = EXCLUDED.status,
    edited_by = _actor,
    edit_reason = v_reason;
END
$$;

REVOKE ALL ON FUNCTION public.edit_attendance(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.edit_attendance(uuid, uuid, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.attendance_summary(_event uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_total int;
  v_present int;
  v_marked_absent int;
BEGIN
  IF v_uid IS NOT NULL AND (
    NOT public.has_permission('attendance.view')
    AND NOT public.is_assigned_coordinator(_event)
    AND NOT public.is_admin()
  ) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT count(*)::int INTO v_total
  FROM public.event_registrations
  WHERE event_id = _event AND status = 'confirmed';

  SELECT
    count(*) FILTER (WHERE status = 'present')::int,
    count(*) FILTER (WHERE status = 'absent')::int
  INTO v_present, v_marked_absent
  FROM public.attendance
  WHERE event_id = _event;

  RETURN jsonb_build_object(
    'eventId', _event,
    'totalConfirmed', COALESCE(v_total, 0),
    'presentCount', COALESCE(v_present, 0),
    'absentCount', GREATEST(0, COALESCE(v_total, 0) - COALESCE(v_present, 0)),
    'explicitAbsentOverrides', COALESCE(v_marked_absent, 0)
  );
END
$$;

REVOKE ALL ON FUNCTION public.attendance_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.attendance_summary(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.finalize_attendance_report(
  _actor uuid,
  _event uuid,
  _channel text DEFAULT 'email'
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total int;
  v_present int;
  v_absent int;
  v_report_id uuid;
BEGIN
  IF _actor IS NULL OR (
    NOT public.has_permission_for(_actor, 'attendance.view')
    AND NOT public.has_permission_for(_actor, 'attendance.mark')
    AND NOT public.is_coordinator_assigned_user(_actor, _event)
  ) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  IF _channel NOT IN ('email', 'whatsapp', 'download') THEN
    RAISE EXCEPTION 'Invalid report channel';
  END IF;

  SELECT count(*)::int INTO v_total FROM public.event_registrations WHERE event_id = _event AND status = 'confirmed';
  SELECT count(*)::int INTO v_present FROM public.attendance WHERE event_id = _event AND status = 'present';
  v_absent := GREATEST(0, COALESCE(v_total, 0) - COALESCE(v_present, 0));

  INSERT INTO public.attendance_reports (
    event_id, generated_by, present_count, absent_count, total_count, sent_at, channel
  ) VALUES (
    _event, _actor, COALESCE(v_present, 0), v_absent, COALESCE(v_present, 0) + v_absent, now(), _channel
  )
  RETURNING id INTO v_report_id;

  RETURN v_report_id;
END
$$;

REVOKE ALL ON FUNCTION public.finalize_attendance_report(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_attendance_report(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.verify_pass(_token text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tok text;
  rec record;
BEGIN
  v_tok := trim(COALESCE(_token, ''));
  IF char_length(v_tok) < 16 THEN
    RETURN jsonb_build_object('valid', false, 'status', 'invalid');
  END IF;

  SELECT r.status, r.registration_code, e.title AS event_title, e.slug AS event_slug, p.full_name
  INTO rec
  FROM public.event_registrations r
  JOIN public.events e ON e.id = r.event_id
  JOIN public.participants p ON p.user_id = r.user_id
  WHERE r.pass_token = v_tok;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'status', 'invalid');
  END IF;

  RETURN jsonb_build_object(
    'valid', rec.status = 'confirmed',
    'status', rec.status,
    'eventTitle', rec.event_title,
    'eventSlug', rec.event_slug,
    'registrationCode', rec.registration_code,
    'maskedName', public.mask_display_name(rec.full_name)
  );
END
$$;

REVOKE ALL ON FUNCTION public.verify_pass(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_pass(text) TO service_role;
