-- Phase 9: pg_trgm search indexes, composite filters, coordinator safe view, export audit & dashboard/admin read APIs

-- ---------------------------------------------------------------------------
-- 1. Enable pg_trgm & create search + filter/sort indexes
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

CREATE INDEX IF NOT EXISTS idx_participants_trgm_name ON public.participants USING gin (full_name extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_participants_trgm_college ON public.participants USING gin (college extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_participants_trgm_email ON public.participants USING gin (email extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_participants_trgm_code ON public.participants USING gin (participant_code extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_participants_trgm_city ON public.participants USING gin (city extensions.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_participants_created_uid ON public.participants (created_at DESC, user_id);
CREATE INDEX IF NOT EXISTS idx_participants_payment_created ON public.participants (payment_status, created_at DESC, user_id);
CREATE INDEX IF NOT EXISTS idx_participants_course_year ON public.participants (course, year);
CREATE INDEX IF NOT EXISTS idx_participants_state_city ON public.participants (state, city);

CREATE INDEX IF NOT EXISTS idx_event_registrations_created_id ON public.event_registrations (created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_event_registrations_code ON public.event_registrations (registration_code);
CREATE INDEX IF NOT EXISTS idx_payments_created_id ON public.payments (created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_team_invites_invitee_status ON public.team_invites (invitee_id, status);

-- ---------------------------------------------------------------------------
-- 2. Pattern escaping helper (blocks wildcard / LIKE DoS injection)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.escape_like_pattern(_val text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT replace(replace(replace(COALESCE(_val, ''), '\', '\\'), '%', '\%'), '_', '\_');
$$;

REVOKE ALL ON FUNCTION public.escape_like_pattern(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.escape_like_pattern(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. export_jobs table (tracks every keyset export run for auditability)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.export_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('students', 'registrations', 'payments')),
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  row_count int NOT NULL CHECK (row_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_export_jobs_actor ON public.export_jobs (requested_by, created_at DESC);

REVOKE ALL ON TABLE public.export_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.export_jobs TO authenticated;
GRANT ALL ON TABLE public.export_jobs TO service_role;
ALTER TABLE public.export_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "export_jobs read policy" ON public.export_jobs;
CREATE POLICY "export_jobs read policy"
  ON public.export_jobs
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('reports.export'))
    OR (SELECT public.has_permission('students.export'))
    OR (SELECT public.has_permission('audit.view'))
  );

-- ---------------------------------------------------------------------------
-- 4. Security-definer coordinator view exposing zero email/mobile/tokens
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.coordinator_participants
WITH (security_invoker = false)
AS
SELECT
  r.id AS registration_id,
  r.event_id,
  r.event_slug,
  e.title AS event_title,
  pt.participant_code,
  pt.full_name,
  pt.college,
  pt.branch,
  pt.year,
  pt.payment_status,
  COALESCE(a.status, 'unmarked') AS attendance_status,
  a.checked_in_at,
  r.team_id,
  t.name AS team_name,
  r.created_at
FROM public.event_registrations r
JOIN public.events e ON e.id = r.event_id
JOIN public.participants pt ON pt.user_id = r.user_id
LEFT JOIN public.attendance a ON a.registration_id = r.id
LEFT JOIN public.teams t ON t.id = r.team_id
WHERE r.status = 'confirmed'
  AND (
    public.is_assigned_coordinator(r.event_id)
    OR public.is_admin()
  );

REVOKE ALL ON public.coordinator_participants FROM PUBLIC, anon;
GRANT SELECT ON public.coordinator_participants TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Student self-service dashboard aggregator RPC
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_dashboard()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_p record;
  v_s record;
  v_missing text[] := ARRAY[]::text[];
  v_regs jsonb;
  v_invites jsonb;
  v_certs jsonb;
  v_ann_count int;
  v_query_count int;
  v_reg_count int;
  v_team_no_team boolean;
  v_next_step text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;

  SELECT * INTO v_p FROM public.participants WHERE user_id = v_uid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('participantMissing', true);
  END IF;

  SELECT fee_amount, max_events, registrations_open INTO v_s FROM public.settings WHERE id = 1;

  IF char_length(trim(v_p.full_name)) < 2 THEN v_missing := array_append(v_missing, 'full_name'); END IF;
  IF v_p.phone !~ '^[6-9][0-9]{9}$' THEN v_missing := array_append(v_missing, 'phone'); END IF;
  IF char_length(trim(v_p.college)) < 2 THEN v_missing := array_append(v_missing, 'college'); END IF;
  IF char_length(trim(v_p.course)) < 2 THEN v_missing := array_append(v_missing, 'course'); END IF;
  IF v_p.course = 'Other' AND char_length(trim(v_p.course_other)) < 2 THEN v_missing := array_append(v_missing, 'course_other'); END IF;
  IF char_length(trim(v_p.year)) < 2 THEN v_missing := array_append(v_missing, 'year'); END IF;
  IF char_length(trim(v_p.city)) < 2 THEN v_missing := array_append(v_missing, 'city'); END IF;
  IF v_p.state IS NULL THEN v_missing := array_append(v_missing, 'state'); END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'registrationId', r.id,
    'registrationCode', r.registration_code,
    'status', r.status,
    'eventId', e.id,
    'eventSlug', e.slug,
    'eventTitle', e.title,
    'startsAt', e.starts_at,
    'endsAt', e.ends_at,
    'venue', e.venue,
    'coordinatorName', e.coordinator_name,
    'isTeam', e.is_team,
    'teamId', r.team_id,
    'teamName', t.name,
    'teamStatus', t.status,
    'attended', COALESCE(a.status = 'present', false),
    'attendanceStatus', COALESCE(a.status, 'unmarked'),
    'passToken', r.pass_token
  ) ORDER BY e.sort_order, r.created_at), '[]'::jsonb),
  count(*) FILTER (WHERE r.status = 'confirmed')::int,
  COALESCE(bool_or(e.is_team AND r.team_id IS NULL AND r.status = 'confirmed'), false)
  INTO v_regs, v_reg_count, v_team_no_team
  FROM public.event_registrations r
  JOIN public.events e ON e.id = r.event_id
  LEFT JOIN public.teams t ON t.id = r.team_id
  LEFT JOIN public.attendance a ON a.registration_id = r.id
  WHERE r.user_id = v_uid AND r.status <> 'cancelled';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'inviteId', ti.id,
    'teamId', t.id,
    'teamName', t.name,
    'eventSlug', t.event_slug,
    'leaderName', public.mask_display_name(lp.full_name),
    'leaderCode', lp.participant_code
  ) ORDER BY ti.created_at DESC), '[]'::jsonb)
  INTO v_invites
  FROM public.team_invites ti
  JOIN public.teams t ON t.id = ti.team_id
  JOIN public.participants lp ON lp.user_id = t.leader_id
  WHERE ti.invitee_id = v_uid AND ti.status = 'pending';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'eventId', c.event_id,
    'kind', c.kind,
    'serial', c.serial,
    'verifyCode', c.verify_code,
    'status', c.status,
    'issuedAt', c.issued_at
  ) ORDER BY c.issued_at DESC), '[]'::jsonb)
  INTO v_certs
  FROM public.certificates c
  WHERE c.user_id = v_uid;

  SELECT count(*)::int INTO v_ann_count FROM public.my_announcements;
  SELECT count(*)::int INTO v_query_count FROM public.support_queries WHERE user_id = v_uid AND status <> 'resolved';

  v_next_step := CASE
    WHEN NOT COALESCE(v_p.profile_completed, false) THEN 'complete_profile'
    WHEN v_p.payment_status IS DISTINCT FROM 'paid' THEN
      CASE WHEN COALESCE(v_s.registrations_open, false) THEN 'pay_pass' ELSE 'registrations_closed' END
    WHEN jsonb_array_length(v_invites) > 0 THEN 'respond_team_invites'
    WHEN v_team_no_team THEN 'complete_team_setup'
    WHEN v_reg_count = 0 THEN 'join_events'
    ELSE 'ready'
  END;

  RETURN jsonb_build_object(
    'participantMissing', false,
    'profile', jsonb_build_object(
      'userId', v_p.user_id,
      'participantCode', v_p.participant_code,
      'fullName', v_p.full_name,
      'email', v_p.email,
      'phone', v_p.phone,
      'college', v_p.college,
      'course', v_p.course,
      'courseOther', v_p.course_other,
      'branch', v_p.branch,
      'year', v_p.year,
      'gender', v_p.gender,
      'city', v_p.city,
      'state', v_p.state,
      'avatarPath', v_p.avatar_path,
      'profileCompleted', v_p.profile_completed,
      'profileVersion', v_p.profile_version
    ),
    'missingFields', v_missing,
    'participantCode', v_p.participant_code,
    'passState', jsonb_build_object(
      'paymentStatus', v_p.payment_status,
      'amountPaidRupees', v_p.amount_paid,
      'paidAt', v_p.paid_at,
      'basePassFeeRupees', COALESCE(v_s.fee_amount, 0),
      'registrationsOpen', COALESCE(v_s.registrations_open, false)
    ),
    'counts', jsonb_build_object(
      'eventsJoined', COALESCE(v_reg_count, 0),
      'maxEvents', COALESCE(v_s.max_events, 4),
      'pendingInvites', jsonb_array_length(v_invites),
      'announcementsCount', COALESCE(v_ann_count, 0),
      'openQueriesCount', COALESCE(v_query_count, 0),
      'certificatesCount', jsonb_array_length(v_certs)
    ),
    'registrations', v_regs,
    'invites', v_invites,
    'certificates', v_certs,
    'nextStep', v_next_step
  );
END
$$;

REVOKE ALL ON FUNCTION public.get_my_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_dashboard() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Admin analytics & aggregates RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_overview_stats()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_is_coord_only boolean := false;
  v_can_see_money boolean;
  v_coord_ev uuid[];
  v_total_students int;
  v_paid_students int;
  v_confirmed_regs int;
  v_present_cnt int;
  v_open_queries int;
  v_captured_paise bigint := NULL;
  v_refunded_paise bigint := NULL;
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Forbidden: staff access required'; END IF;

  v_can_see_money := public.has_permission('payments.view');
  IF NOT public.has_permission('dashboard.view') THEN
    -- Coordinator-only scope
    v_is_coord_only := true;
    SELECT COALESCE(array_agg(eid), ARRAY[]::uuid[]) INTO v_coord_ev FROM public.my_coordinator_event_ids() eid;
    SELECT count(*)::int INTO v_confirmed_regs FROM public.event_registrations WHERE status = 'confirmed' AND event_id = ANY(v_coord_ev);
    SELECT count(*)::int INTO v_present_cnt FROM public.attendance WHERE status = 'present' AND event_id = ANY(v_coord_ev);
    SELECT count(*)::int INTO v_open_queries FROM public.support_queries WHERE status <> 'resolved' AND event_id = ANY(v_coord_ev);
    RETURN jsonb_build_object(
      'scope', 'coordinator',
      'assignedEventsCount', COALESCE(array_length(v_coord_ev, 1), 0),
      'confirmedRegistrations', COALESCE(v_confirmed_regs, 0),
      'presentCount', COALESCE(v_present_cnt, 0),
      'openQueries', COALESCE(v_open_queries, 0)
    );
  END IF;

  SELECT count(*)::int, count(*) FILTER (WHERE payment_status = 'paid')::int
  INTO v_total_students, v_paid_students
  FROM public.participants;

  SELECT count(*)::int INTO v_confirmed_regs FROM public.event_registrations WHERE status = 'confirmed';
  SELECT count(*)::int INTO v_present_cnt FROM public.attendance WHERE status = 'present';
  SELECT count(*)::int INTO v_open_queries FROM public.support_queries WHERE status <> 'resolved';

  IF v_can_see_money THEN
    SELECT COALESCE(SUM(amount_paise) FILTER (WHERE status IN ('captured', 'partially_refunded', 'refund_processing', 'refunded')), 0)::bigint
    INTO v_captured_paise FROM public.payments;
    SELECT COALESCE(SUM(amount_paise) FILTER (WHERE status = 'refunded'), 0)::bigint
    INTO v_refunded_paise FROM public.refunds;
  END IF;

  RETURN jsonb_build_object(
    'scope', 'global',
    'totalStudents', COALESCE(v_total_students, 0),
    'paidStudents', COALESCE(v_paid_students, 0),
    'confirmedRegistrations', COALESCE(v_confirmed_regs, 0),
    'presentCount', COALESCE(v_present_cnt, 0),
    'openQueries', COALESCE(v_open_queries, 0),
    'capturedPaise', v_captured_paise,
    'refundedPaise', v_refunded_paise
  );
END
$$;

REVOKE ALL ON FUNCTION public.admin_overview_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_overview_stats() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_registrations_by_event()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_coord_only boolean := false;
  v_coord_ev uuid[];
  v_res jsonb;
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF NOT public.has_permission('events.view') AND NOT public.has_permission('dashboard.view') THEN
    v_coord_only := true;
    SELECT COALESCE(array_agg(eid), ARRAY[]::uuid[]) INTO v_coord_ev FROM public.my_coordinator_event_ids() eid;
  END IF;

  SELECT COALESCE(jsonb_agg(row_obj ORDER BY sort_order, slug), '[]'::jsonb)
  INTO v_res
  FROM (
    SELECT
      e.sort_order,
      e.slug,
      jsonb_build_object(
        'eventId', e.id,
        'slug', e.slug,
        'title', e.title,
        'status', e.status,
        'seatsTotal', e.seats_total,
        'confirmedCount', count(r.id) FILTER (WHERE r.status = 'confirmed'),
        'presentCount', count(a.id) FILTER (WHERE a.status = 'present')
      ) AS row_obj
    FROM public.events e
    LEFT JOIN public.event_registrations r ON r.event_id = e.id
    LEFT JOIN public.attendance a ON a.registration_id = r.id
    WHERE (NOT v_coord_only OR e.id = ANY(v_coord_ev))
    GROUP BY e.id
  ) sub;

  RETURN v_res;
END
$$;

REVOKE ALL ON FUNCTION public.admin_registrations_by_event() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_registrations_by_event() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_daily_registrations(_days int DEFAULT 14)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_days int := GREATEST(1, LEAST(COALESCE(_days, 14), 90));
  v_res jsonb;
BEGIN
  IF NOT public.has_permission('dashboard.view') THEN RAISE EXCEPTION 'Forbidden'; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('day', d, 'count', cnt) ORDER BY d ASC), '[]'::jsonb)
  INTO v_res
  FROM (
    SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date AS d, count(*)::int AS cnt
    FROM public.event_registrations
    WHERE status = 'confirmed'
      AND created_at >= now() - make_interval(days => v_days)
    GROUP BY 1
  ) sub;

  RETURN v_res;
END
$$;

REVOKE ALL ON FUNCTION public.admin_daily_registrations(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_daily_registrations(int) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_payment_breakdown()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_res jsonb;
BEGIN
  IF NOT public.has_permission('payments.view') THEN RAISE EXCEPTION 'Forbidden: payments.view required'; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'status', status,
    'count', cnt,
    'totalPaise', total_p
  ) ORDER BY status), '[]'::jsonb)
  INTO v_res
  FROM (
    SELECT status, count(*)::int AS cnt, COALESCE(SUM(amount_paise), 0)::bigint AS total_p
    FROM public.payments
    GROUP BY status
  ) sub;

  RETURN v_res;
END
$$;

REVOKE ALL ON FUNCTION public.admin_payment_breakdown() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_payment_breakdown() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_attendance_summary(_event uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_coord_ev uuid[];
  v_use_coord boolean := false;
  v_res jsonb;
BEGIN
  IF NOT public.is_staff() THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF NOT public.has_permission('attendance.view') AND NOT public.has_permission('dashboard.view') THEN
    v_use_coord := true;
    SELECT COALESCE(array_agg(eid), ARRAY[]::uuid[]) INTO v_coord_ev FROM public.my_coordinator_event_ids() eid;
  END IF;

  SELECT COALESCE(jsonb_agg(row_obj ORDER BY sort_order, slug), '[]'::jsonb)
  INTO v_res
  FROM (
    SELECT
      e.sort_order,
      e.slug,
      jsonb_build_object(
        'eventId', e.id,
        'slug', e.slug,
        'title', e.title,
        'totalConfirmed', count(r.id) FILTER (WHERE r.status = 'confirmed'),
        'presentCount', count(a.id) FILTER (WHERE a.status = 'present'),
        'absentCount', GREATEST(0, count(r.id) FILTER (WHERE r.status = 'confirmed') - count(a.id) FILTER (WHERE a.status = 'present'))
      ) AS row_obj
    FROM public.events e
    LEFT JOIN public.event_registrations r ON r.event_id = e.id
    LEFT JOIN public.attendance a ON a.registration_id = r.id
    WHERE (_event IS NULL OR e.id = _event)
      AND (NOT v_use_coord OR e.id = ANY(v_coord_ev))
    GROUP BY e.id
  ) sub;

  RETURN v_res;
END
$$;

REVOKE ALL ON FUNCTION public.admin_attendance_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_attendance_summary(uuid) TO authenticated, service_role;

-- Additional search & sort indexes for paginated list APIs
CREATE INDEX IF NOT EXISTS idx_participants_trgm_phone ON public.participants USING gin (phone extensions.gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_participants_trgm_search ON public.participants USING gin (
  (COALESCE(full_name, '') || ' ' || COALESCE(email, '') || ' ' || COALESCE(phone, '') || ' ' || COALESCE(college, '') || ' ' || COALESCE(participant_code, '') || ' ' || COALESCE(city, ''))
  extensions.gin_trgm_ops
);
CREATE INDEX IF NOT EXISTS idx_payments_status_created ON public.payments (status, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_support_queries_status_created ON public.support_queries (status, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_coordinators_status_created ON public.coordinators (status, created_at DESC, id);

-- ---------------------------------------------------------------------------
-- 7. Paginated Admin List APIs (whitelisted sort/dir + parameterized dynamic SQL)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_students(
  _filters jsonb DEFAULT '{}'::jsonb,
  _page int DEFAULT 1,
  _page_size int DEFAULT 20,
  _sort text DEFAULT 'created_at',
  _dir text DEFAULT 'desc'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_f jsonb := COALESCE(_filters, '{}'::jsonb);
  v_page int := GREATEST(1, COALESCE(_page, 1));
  v_size int := LEAST(100, GREATEST(1, COALESCE(_page_size, 20)));
  v_offset int := (GREATEST(1, COALESCE(_page, 1)) - 1) * LEAST(100, GREATEST(1, COALESCE(_page_size, 20)));
  v_sort_key text := COALESCE(_sort, 'created_at');
  v_dir_key text := CASE WHEN lower(COALESCE(_dir, 'desc')) = 'asc' THEN 'ASC' ELSE 'DESC' END;
  v_order text;
  v_where text := ' WHERE true';

  v_q text := NULLIF(trim(v_f->>'q'), '');
  v_q_pat text;
  v_name text := NULLIF(trim(v_f->>'name'), '');
  v_name_pat text;
  v_email text := NULLIF(trim(v_f->>'email'), '');
  v_email_pat text;
  v_mobile text := NULLIF(trim(COALESCE(v_f->>'mobile', v_f->>'phone')), '');
  v_mobile_pat text;
  v_college text := NULLIF(trim(v_f->>'college'), '');
  v_college_pat text;
  v_course text := NULLIF(trim(v_f->>'course'), '');
  v_year text := NULLIF(trim(v_f->>'year'), '');
  v_city text := NULLIF(trim(v_f->>'city'), '');
  v_city_pat text;
  v_state text := NULLIF(trim(v_f->>'state'), '');
  v_pay_status text := NULLIF(trim(v_f->>'payment_status'), '');
  v_prof_done text := NULLIF(trim(v_f->>'profile_completed'), '');
  v_prof_bool boolean;
  v_event_id uuid;
  v_event_slug text := NULLIF(trim(COALESCE(v_f->>'event_slug', v_f->>'event')), '');
  v_reg_code text := NULLIF(trim(v_f->>'registration_code'), '');
  v_reg_code_pat text;
  v_att_status text := NULLIF(trim(v_f->>'attendance_status'), '');
  v_date_from timestamptz;
  v_date_to timestamptz;

  v_total int := 0;
  v_rows jsonb := '[]'::jsonb;
  v_sql_count text;
  v_sql_rows text;
BEGIN
  IF NOT public.has_permission('students.view') THEN
    RAISE EXCEPTION 'Forbidden: students.view required';
  END IF;

  IF NULLIF(trim(v_f->>'event_id'), '') IS NOT NULL THEN
    v_event_id := (v_f->>'event_id')::uuid;
  END IF;
  IF NULLIF(trim(v_f->>'date_from'), '') IS NOT NULL THEN
    v_date_from := (v_f->>'date_from')::timestamptz;
  END IF;
  IF NULLIF(trim(v_f->>'date_to'), '') IS NOT NULL THEN
    v_date_to := (v_f->>'date_to')::timestamptz;
  END IF;
  IF v_prof_done IS NOT NULL THEN
    v_prof_bool := (lower(v_prof_done) IN ('true', 't', '1', 'yes'));
  END IF;

  IF v_q IS NOT NULL THEN
    v_q_pat := '%' || public.escape_like_pattern(v_q) || '%';
    v_where := v_where
      || ' AND ((COALESCE(p.full_name, '''') || '' '' || COALESCE(p.email, '''') || '' '' || COALESCE(p.phone, '''') || '' '' || COALESCE(p.college, '''') || '' '' || COALESCE(p.participant_code, '''') || '' '' || COALESCE(p.city, '''')) ILIKE $1 ESCAPE ''\'')'
      || ' AND (p.full_name ILIKE $1 ESCAPE ''\'' OR p.email ILIKE $1 ESCAPE ''\'' OR p.phone ILIKE $1 ESCAPE ''\'' OR p.college ILIKE $1 ESCAPE ''\'' OR p.participant_code ILIKE $1 ESCAPE ''\'' OR p.city ILIKE $1 ESCAPE ''\'')';
  END IF;
  IF v_name IS NOT NULL THEN
    v_name_pat := '%' || public.escape_like_pattern(v_name) || '%';
    v_where := v_where || ' AND p.full_name ILIKE $2 ESCAPE ''\''';
  END IF;
  IF v_email IS NOT NULL THEN
    v_email_pat := '%' || public.escape_like_pattern(v_email) || '%';
    v_where := v_where || ' AND p.email ILIKE $3 ESCAPE ''\''';
  END IF;
  IF v_mobile IS NOT NULL THEN
    v_mobile_pat := '%' || public.escape_like_pattern(v_mobile) || '%';
    v_where := v_where || ' AND p.phone ILIKE $4 ESCAPE ''\''';
  END IF;
  IF v_college IS NOT NULL THEN
    v_college_pat := '%' || public.escape_like_pattern(v_college) || '%';
    v_where := v_where || ' AND p.college ILIKE $5 ESCAPE ''\''';
  END IF;
  IF v_course IS NOT NULL THEN
    v_where := v_where || ' AND p.course = $6';
  END IF;
  IF v_year IS NOT NULL THEN
    v_where := v_where || ' AND p.year = $7';
  END IF;
  IF v_city IS NOT NULL THEN
    v_city_pat := '%' || public.escape_like_pattern(v_city) || '%';
    v_where := v_where || ' AND p.city ILIKE $8 ESCAPE ''\''';
  END IF;
  IF v_state IS NOT NULL THEN
    v_where := v_where || ' AND p.state = $9';
  END IF;
  IF v_pay_status IS NOT NULL THEN
    v_where := v_where || ' AND p.payment_status = $10';
  END IF;
  IF v_prof_bool IS NOT NULL THEN
    v_where := v_where || ' AND p.profile_completed = $11';
  END IF;
  IF v_event_id IS NOT NULL THEN
    v_where := v_where || ' AND EXISTS (SELECT 1 FROM public.event_registrations r WHERE r.user_id = p.user_id AND r.event_id = $12 AND r.status <> ''cancelled'')';
  END IF;
  IF v_event_slug IS NOT NULL THEN
    v_where := v_where || ' AND EXISTS (SELECT 1 FROM public.event_registrations r WHERE r.user_id = p.user_id AND r.event_slug = $13 AND r.status <> ''cancelled'')';
  END IF;
  IF v_reg_code IS NOT NULL THEN
    v_reg_code_pat := '%' || public.escape_like_pattern(v_reg_code) || '%';
    v_where := v_where || ' AND EXISTS (SELECT 1 FROM public.event_registrations r WHERE r.user_id = p.user_id AND r.registration_code ILIKE $14 ESCAPE ''\'' AND r.status <> ''cancelled'')';
  END IF;
  IF v_att_status IS NOT NULL THEN
    IF v_att_status = 'unmarked' THEN
      v_where := v_where || ' AND EXISTS (SELECT 1 FROM public.event_registrations r LEFT JOIN public.attendance a ON a.registration_id = r.id WHERE r.user_id = p.user_id AND r.status = ''confirmed'' AND a.id IS NULL)';
    ELSE
      v_where := v_where || ' AND EXISTS (SELECT 1 FROM public.attendance a WHERE a.user_id = p.user_id AND a.status = $15)';
    END IF;
  END IF;
  IF v_date_from IS NOT NULL THEN
    v_where := v_where || ' AND p.created_at >= $16';
  END IF;
  IF v_date_to IS NOT NULL THEN
    v_where := v_where || ' AND p.created_at <= $17';
  END IF;

  v_order := CASE v_sort_key
    WHEN 'full_name' THEN 'p.full_name ' || v_dir_key || ', p.user_id ASC'
    WHEN 'college' THEN 'p.college ' || v_dir_key || ', p.user_id ASC'
    WHEN 'payment_status' THEN 'p.payment_status ' || v_dir_key || ', p.created_at DESC, p.user_id ASC'
    WHEN 'participant_code' THEN 'p.participant_code ' || v_dir_key || ', p.user_id ASC'
    WHEN 'amount_paid' THEN 'p.amount_paid ' || v_dir_key || ', p.user_id ASC'
    ELSE 'p.created_at ' || v_dir_key || ', p.user_id ASC'
  END;

  v_sql_count := 'SELECT count(*)::int FROM public.participants p' || v_where;
  EXECUTE v_sql_count INTO v_total
    USING v_q_pat, v_name_pat, v_email_pat, v_mobile_pat, v_college_pat, v_course, v_year,
          v_city_pat, v_state, v_pay_status, v_prof_bool, v_event_id, v_event_slug,
          v_reg_code_pat, v_att_status, v_date_from, v_date_to;

  v_sql_rows :=
    'SELECT COALESCE(jsonb_agg(jsonb_build_object('
    || '   ''userId'', p.user_id,'
    || '   ''participantCode'', p.participant_code,'
    || '   ''fullName'', p.full_name,'
    || '   ''email'', p.email,'
    || '   ''phone'', p.phone,'
    || '   ''college'', p.college,'
    || '   ''course'', p.course,'
    || '   ''courseOther'', p.course_other,'
    || '   ''branch'', p.branch,'
    || '   ''year'', p.year,'
    || '   ''gender'', p.gender,'
    || '   ''city'', p.city,'
    || '   ''state'', p.state,'
    || '   ''paymentStatus'', p.payment_status,'
    || '   ''amountPaid'', p.amount_paid,'
    || '   ''paidAt'', p.paid_at,'
    || '   ''profileCompleted'', p.profile_completed,'
    || '   ''eventsCount'', (SELECT count(*)::int FROM public.event_registrations r WHERE r.user_id = p.user_id AND r.status = ''confirmed''),'
    || '   ''createdAt'', p.created_at'
    || ' ) ORDER BY ' || v_order || '), ''[]''::jsonb) FROM ('
    || '   SELECT * FROM public.participants p' || v_where
    || '   ORDER BY ' || v_order
    || '   LIMIT $18 OFFSET $19'
    || ') p';

  EXECUTE v_sql_rows INTO v_rows
    USING v_q_pat, v_name_pat, v_email_pat, v_mobile_pat, v_college_pat, v_course, v_year,
          v_city_pat, v_state, v_pay_status, v_prof_bool, v_event_id, v_event_slug,
          v_reg_code_pat, v_att_status, v_date_from, v_date_to, v_size, v_offset;

  RETURN jsonb_build_object(
    'rows', COALESCE(v_rows, '[]'::jsonb),
    'total', COALESCE(v_total, 0),
    'page', v_page,
    'pageSize', v_size,
    'totalPages', CASE WHEN COALESCE(v_total, 0) = 0 THEN 1 ELSE ceil(v_total::numeric / v_size)::int END
  );
END
$$;

REVOKE ALL ON FUNCTION public.admin_list_students(jsonb, int, int, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_students(jsonb, int, int, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_list_registrations(
  _filters jsonb DEFAULT '{}'::jsonb,
  _page int DEFAULT 1,
  _page_size int DEFAULT 20,
  _sort text DEFAULT 'created_at',
  _dir text DEFAULT 'desc'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_f jsonb := COALESCE(_filters, '{}'::jsonb);
  v_can_pii boolean := public.has_permission('students.view');
  v_page int := GREATEST(1, COALESCE(_page, 1));
  v_size int := LEAST(100, GREATEST(1, COALESCE(_page_size, 20)));
  v_offset int := (GREATEST(1, COALESCE(_page, 1)) - 1) * LEAST(100, GREATEST(1, COALESCE(_page_size, 20)));
  v_sort_key text := COALESCE(_sort, 'created_at');
  v_dir_key text := CASE WHEN lower(COALESCE(_dir, 'desc')) = 'asc' THEN 'ASC' ELSE 'DESC' END;
  v_order text;
  v_where text := ' WHERE true';

  v_q text := NULLIF(trim(v_f->>'q'), '');
  v_q_pat text;
  v_event_id uuid;
  v_event_slug text := NULLIF(trim(COALESCE(v_f->>'event_slug', v_f->>'event')), '');
  v_status text := NULLIF(trim(v_f->>'status'), '');
  v_pay_status text := NULLIF(trim(v_f->>'payment_status'), '');
  v_att_status text := NULLIF(trim(v_f->>'attendance_status'), '');
  v_reg_code text := NULLIF(trim(v_f->>'registration_code'), '');
  v_reg_code_pat text;
  v_college text := NULLIF(trim(v_f->>'college'), '');
  v_college_pat text;
  v_date_from timestamptz;
  v_date_to timestamptz;

  v_total int := 0;
  v_rows jsonb := '[]'::jsonb;
  v_sql_base text :=
    ' FROM public.event_registrations r'
    || ' JOIN public.events e ON e.id = r.event_id'
    || ' JOIN public.participants pt ON pt.user_id = r.user_id'
    || ' LEFT JOIN public.teams t ON t.id = r.team_id'
    || ' LEFT JOIN public.attendance a ON a.registration_id = r.id';
  v_sql_count text;
  v_sql_rows text;
BEGIN
  IF NOT (v_can_pii OR public.has_permission('events.view') OR public.has_permission('attendance.view')) THEN
    RAISE EXCEPTION 'Forbidden: registration list permission required';
  END IF;

  IF NULLIF(trim(v_f->>'event_id'), '') IS NOT NULL THEN v_event_id := (v_f->>'event_id')::uuid; END IF;
  IF NULLIF(trim(v_f->>'date_from'), '') IS NOT NULL THEN v_date_from := (v_f->>'date_from')::timestamptz; END IF;
  IF NULLIF(trim(v_f->>'date_to'), '') IS NOT NULL THEN v_date_to := (v_f->>'date_to')::timestamptz; END IF;

  IF v_q IS NOT NULL THEN
    v_q_pat := '%' || public.escape_like_pattern(v_q) || '%';
    IF v_can_pii THEN
      v_where := v_where || ' AND (r.registration_code ILIKE $1 ESCAPE ''\'' OR pt.full_name ILIKE $1 ESCAPE ''\'' OR pt.participant_code ILIKE $1 ESCAPE ''\'' OR pt.email ILIKE $1 ESCAPE ''\'' OR pt.phone ILIKE $1 ESCAPE ''\'' OR e.title ILIKE $1 ESCAPE ''\'' OR COALESCE(t.name, '''') ILIKE $1 ESCAPE ''\'')';
    ELSE
      v_where := v_where || ' AND (r.registration_code ILIKE $1 ESCAPE ''\'' OR pt.full_name ILIKE $1 ESCAPE ''\'' OR pt.participant_code ILIKE $1 ESCAPE ''\'' OR e.title ILIKE $1 ESCAPE ''\'' OR COALESCE(t.name, '''') ILIKE $1 ESCAPE ''\'')';
    END IF;
  END IF;
  IF v_event_id IS NOT NULL THEN v_where := v_where || ' AND r.event_id = $2'; END IF;
  IF v_event_slug IS NOT NULL THEN v_where := v_where || ' AND r.event_slug = $3'; END IF;
  IF v_status IS NOT NULL THEN v_where := v_where || ' AND r.status = $4'; END IF;
  IF v_pay_status IS NOT NULL THEN v_where := v_where || ' AND pt.payment_status = $5'; END IF;
  IF v_att_status IS NOT NULL THEN
    IF v_att_status = 'unmarked' THEN
      v_where := v_where || ' AND a.id IS NULL';
    ELSE
      v_where := v_where || ' AND a.status = $6';
    END IF;
  END IF;
  IF v_reg_code IS NOT NULL THEN
    v_reg_code_pat := '%' || public.escape_like_pattern(v_reg_code) || '%';
    v_where := v_where || ' AND r.registration_code ILIKE $7 ESCAPE ''\''';
  END IF;
  IF v_college IS NOT NULL THEN
    v_college_pat := '%' || public.escape_like_pattern(v_college) || '%';
    v_where := v_where || ' AND pt.college ILIKE $8 ESCAPE ''\''';
  END IF;
  IF v_date_from IS NOT NULL THEN v_where := v_where || ' AND r.created_at >= $9'; END IF;
  IF v_date_to IS NOT NULL THEN v_where := v_where || ' AND r.created_at <= $10'; END IF;

  v_order := CASE v_sort_key
    WHEN 'registration_code' THEN 'r.registration_code ' || v_dir_key || ', r.id ASC'
    WHEN 'event_title' THEN 'e.title ' || v_dir_key || ', r.created_at DESC, r.id ASC'
    WHEN 'full_name' THEN 'pt.full_name ' || v_dir_key || ', r.id ASC'
    WHEN 'status' THEN 'r.status ' || v_dir_key || ', r.created_at DESC, r.id ASC'
    ELSE 'r.created_at ' || v_dir_key || ', r.id ASC'
  END;

  v_sql_count := 'SELECT count(*)::int' || v_sql_base || v_where;
  EXECUTE v_sql_count INTO v_total
    USING v_q_pat, v_event_id, v_event_slug, v_status, v_pay_status, v_att_status,
          v_reg_code_pat, v_college_pat, v_date_from, v_date_to;

  v_sql_rows :=
    'SELECT COALESCE(jsonb_agg(sub.row_obj ORDER BY sub.ord), ''[]''::jsonb) FROM ('
    || ' SELECT row_number() OVER (ORDER BY ' || v_order || ') AS ord,'
    || ' jsonb_build_object('
    || '   ''registrationId'', r.id,'
    || '   ''registrationCode'', r.registration_code,'
    || '   ''status'', r.status,'
    || '   ''eventId'', e.id,'
    || '   ''eventSlug'', e.slug,'
    || '   ''eventTitle'', e.title,'
    || '   ''userId'', pt.user_id,'
    || '   ''participantCode'', pt.participant_code,'
    || '   ''fullName'', pt.full_name,'
    || '   ''email'', CASE WHEN $11 THEN pt.email ELSE NULL END,'
    || '   ''phone'', CASE WHEN $11 THEN pt.phone ELSE NULL END,'
    || '   ''college'', pt.college,'
    || '   ''paymentStatus'', pt.payment_status,'
    || '   ''teamId'', r.team_id,'
    || '   ''teamName'', t.name,'
    || '   ''attendanceStatus'', COALESCE(a.status, ''unmarked''),'
    || '   ''checkedInAt'', a.checked_in_at,'
    || '   ''feePaiseSnapshot'', r.fee_paise_snapshot,'
    || '   ''createdAt'', r.created_at'
    || ' ) AS row_obj'
    || v_sql_base || v_where
    || ' ORDER BY ' || v_order
    || ' LIMIT $12 OFFSET $13'
    || ') sub';

  EXECUTE v_sql_rows INTO v_rows
    USING v_q_pat, v_event_id, v_event_slug, v_status, v_pay_status, v_att_status,
          v_reg_code_pat, v_college_pat, v_date_from, v_date_to, v_can_pii, v_size, v_offset;

  RETURN jsonb_build_object(
    'rows', COALESCE(v_rows, '[]'::jsonb),
    'total', COALESCE(v_total, 0),
    'page', v_page,
    'pageSize', v_size,
    'totalPages', CASE WHEN COALESCE(v_total, 0) = 0 THEN 1 ELSE ceil(v_total::numeric / v_size)::int END
  );
END
$$;

REVOKE ALL ON FUNCTION public.admin_list_registrations(jsonb, int, int, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_registrations(jsonb, int, int, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_list_payments(
  _filters jsonb DEFAULT '{}'::jsonb,
  _page int DEFAULT 1,
  _page_size int DEFAULT 20,
  _sort text DEFAULT 'created_at',
  _dir text DEFAULT 'desc'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_f jsonb := COALESCE(_filters, '{}'::jsonb);
  v_page int := GREATEST(1, COALESCE(_page, 1));
  v_size int := LEAST(100, GREATEST(1, COALESCE(_page_size, 20)));
  v_offset int := (GREATEST(1, COALESCE(_page, 1)) - 1) * LEAST(100, GREATEST(1, COALESCE(_page_size, 20)));
  v_sort_key text := COALESCE(_sort, 'created_at');
  v_dir_key text := CASE WHEN lower(COALESCE(_dir, 'desc')) = 'asc' THEN 'ASC' ELSE 'DESC' END;
  v_order text;
  v_where text := ' WHERE true';

  v_q text := NULLIF(trim(v_f->>'q'), '');
  v_q_pat text;
  v_status text := NULLIF(trim(v_f->>'status'), '');
  v_gateway text := NULLIF(trim(v_f->>'gateway'), '');
  v_method text := NULLIF(trim(v_f->>'method'), '');
  v_source text := NULLIF(trim(v_f->>'source'), '');
  v_min_paise bigint;
  v_max_paise bigint;
  v_date_from timestamptz;
  v_date_to timestamptz;

  v_total int := 0;
  v_rows jsonb := '[]'::jsonb;
  v_sql_base text :=
    ' FROM public.payments pay'
    || ' JOIN public.participants pt ON pt.user_id = pay.user_id';
  v_sql_count text;
  v_sql_rows text;
BEGIN
  IF NOT public.has_permission('payments.view') THEN
    RAISE EXCEPTION 'Forbidden: payments.view required';
  END IF;

  IF NULLIF(trim(v_f->>'min_paise'), '') IS NOT NULL THEN v_min_paise := (v_f->>'min_paise')::bigint; END IF;
  IF NULLIF(trim(v_f->>'max_paise'), '') IS NOT NULL THEN v_max_paise := (v_f->>'max_paise')::bigint; END IF;
  IF NULLIF(trim(v_f->>'date_from'), '') IS NOT NULL THEN v_date_from := (v_f->>'date_from')::timestamptz; END IF;
  IF NULLIF(trim(v_f->>'date_to'), '') IS NOT NULL THEN v_date_to := (v_f->>'date_to')::timestamptz; END IF;

  IF v_q IS NOT NULL THEN
    v_q_pat := '%' || public.escape_like_pattern(v_q) || '%';
    v_where := v_where || ' AND (COALESCE(pay.gateway_order_id, '''') ILIKE $1 ESCAPE ''\'' OR COALESCE(pay.gateway_payment_id, '''') ILIKE $1 ESCAPE ''\'' OR COALESCE(pay.receipt, '''') ILIKE $1 ESCAPE ''\'' OR pt.full_name ILIKE $1 ESCAPE ''\'' OR pt.email ILIKE $1 ESCAPE ''\'' OR pt.participant_code ILIKE $1 ESCAPE ''\'')';
  END IF;
  IF v_status IS NOT NULL THEN v_where := v_where || ' AND pay.status = $2'; END IF;
  IF v_gateway IS NOT NULL THEN v_where := v_where || ' AND pay.gateway = $3'; END IF;
  IF v_method IS NOT NULL THEN v_where := v_where || ' AND pay.method = $4'; END IF;
  IF v_source IS NOT NULL THEN v_where := v_where || ' AND pay.source = $5'; END IF;
  IF v_min_paise IS NOT NULL THEN v_where := v_where || ' AND pay.amount_paise >= $6'; END IF;
  IF v_max_paise IS NOT NULL THEN v_where := v_where || ' AND pay.amount_paise <= $7'; END IF;
  IF v_date_from IS NOT NULL THEN v_where := v_where || ' AND pay.created_at >= $8'; END IF;
  IF v_date_to IS NOT NULL THEN v_where := v_where || ' AND pay.created_at <= $9'; END IF;

  v_order := CASE v_sort_key
    WHEN 'amount_paise' THEN 'pay.amount_paise ' || v_dir_key || ', pay.created_at DESC, pay.id ASC'
    WHEN 'status' THEN 'pay.status ' || v_dir_key || ', pay.created_at DESC, pay.id ASC'
    WHEN 'verified_at' THEN 'pay.verified_at ' || v_dir_key || ' NULLS LAST, pay.id ASC'
    ELSE 'pay.created_at ' || v_dir_key || ', pay.id ASC'
  END;

  v_sql_count := 'SELECT count(*)::int' || v_sql_base || v_where;
  EXECUTE v_sql_count INTO v_total
    USING v_q_pat, v_status, v_gateway, v_method, v_source, v_min_paise, v_max_paise, v_date_from, v_date_to;

  v_sql_rows :=
    'SELECT COALESCE(jsonb_agg(sub.row_obj ORDER BY sub.ord), ''[]''::jsonb) FROM ('
    || ' SELECT row_number() OVER (ORDER BY ' || v_order || ') AS ord,'
    || ' jsonb_build_object('
    || '   ''paymentId'', pay.id,'
    || '   ''checkoutId'', pay.checkout_id,'
    || '   ''userId'', pay.user_id,'
    || '   ''participantCode'', pt.participant_code,'
    || '   ''fullName'', pt.full_name,'
    || '   ''email'', pt.email,'
    || '   ''gateway'', pay.gateway,'
    || '   ''gatewayOrderId'', pay.gateway_order_id,'
    || '   ''gatewayPaymentId'', pay.gateway_payment_id,'
    || '   ''amountPaise'', pay.amount_paise,'
    || '   ''currency'', pay.currency,'
    || '   ''status'', pay.status,'
    || '   ''method'', pay.method,'
    || '   ''source'', pay.source,'
    || '   ''receipt'', pay.receipt,'
    || '   ''verifiedAt'', pay.verified_at,'
    || '   ''createdAt'', pay.created_at'
    || ' ) AS row_obj'
    || v_sql_base || v_where
    || ' ORDER BY ' || v_order
    || ' LIMIT $10 OFFSET $11'
    || ') sub';

  EXECUTE v_sql_rows INTO v_rows
    USING v_q_pat, v_status, v_gateway, v_method, v_source, v_min_paise, v_max_paise, v_date_from, v_date_to, v_size, v_offset;

  RETURN jsonb_build_object(
    'rows', COALESCE(v_rows, '[]'::jsonb),
    'total', COALESCE(v_total, 0),
    'page', v_page,
    'pageSize', v_size,
    'totalPages', CASE WHEN COALESCE(v_total, 0) = 0 THEN 1 ELSE ceil(v_total::numeric / v_size)::int END
  );
END
$$;

REVOKE ALL ON FUNCTION public.admin_list_payments(jsonb, int, int, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_payments(jsonb, int, int, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_list_queries(
  _filters jsonb DEFAULT '{}'::jsonb,
  _page int DEFAULT 1,
  _page_size int DEFAULT 20,
  _sort text DEFAULT 'created_at',
  _dir text DEFAULT 'desc'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_f jsonb := COALESCE(_filters, '{}'::jsonb);
  v_can_all boolean := public.has_permission('queries.view');
  v_coord_ev uuid[] := ARRAY[]::uuid[];
  v_page int := GREATEST(1, COALESCE(_page, 1));
  v_size int := LEAST(100, GREATEST(1, COALESCE(_page_size, 20)));
  v_offset int := (GREATEST(1, COALESCE(_page, 1)) - 1) * LEAST(100, GREATEST(1, COALESCE(_page_size, 20)));
  v_sort_key text := COALESCE(_sort, 'created_at');
  v_dir_key text := CASE WHEN lower(COALESCE(_dir, 'desc')) = 'asc' THEN 'ASC' ELSE 'DESC' END;
  v_order text;
  v_where text := ' WHERE true';

  v_q text := NULLIF(trim(v_f->>'q'), '');
  v_q_pat text;
  v_status text := NULLIF(trim(v_f->>'status'), '');
  v_category text := NULLIF(trim(v_f->>'category'), '');
  v_event_id uuid;
  v_assigned_to uuid;
  v_date_from timestamptz;
  v_date_to timestamptz;

  v_total int := 0;
  v_rows jsonb := '[]'::jsonb;
  v_sql_base text :=
    ' FROM public.support_queries sq'
    || ' LEFT JOIN public.events e ON e.id = sq.event_id';
  v_sql_count text;
  v_sql_rows text;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Forbidden: staff access required';
  END IF;

  IF NOT v_can_all THEN
    SELECT COALESCE(array_agg(eid), ARRAY[]::uuid[]) INTO v_coord_ev FROM public.my_coordinator_event_ids() eid;
    IF COALESCE(array_length(v_coord_ev, 1), 0) = 0 THEN
      RETURN jsonb_build_object('rows', '[]'::jsonb, 'total', 0, 'page', v_page, 'pageSize', v_size, 'totalPages', 1);
    END IF;
    v_where := v_where || ' AND sq.event_id = ANY($1)';
  END IF;

  IF NULLIF(trim(v_f->>'event_id'), '') IS NOT NULL THEN v_event_id := (v_f->>'event_id')::uuid; END IF;
  IF NULLIF(trim(v_f->>'assigned_to'), '') IS NOT NULL THEN v_assigned_to := (v_f->>'assigned_to')::uuid; END IF;
  IF NULLIF(trim(v_f->>'date_from'), '') IS NOT NULL THEN v_date_from := (v_f->>'date_from')::timestamptz; END IF;
  IF NULLIF(trim(v_f->>'date_to'), '') IS NOT NULL THEN v_date_to := (v_f->>'date_to')::timestamptz; END IF;

  IF v_q IS NOT NULL THEN
    v_q_pat := '%' || public.escape_like_pattern(v_q) || '%';
    IF v_can_all THEN
      v_where := v_where || ' AND (sq.subject ILIKE $2 ESCAPE ''\'' OR sq.description ILIKE $2 ESCAPE ''\'' OR sq.name ILIKE $2 ESCAPE ''\'' OR COALESCE(sq.email, '''') ILIKE $2 ESCAPE ''\'')';
    ELSE
      v_where := v_where || ' AND (sq.subject ILIKE $2 ESCAPE ''\'' OR sq.description ILIKE $2 ESCAPE ''\'' OR sq.name ILIKE $2 ESCAPE ''\'')';
    END IF;
  END IF;
  IF v_status IS NOT NULL THEN v_where := v_where || ' AND sq.status = $3'; END IF;
  IF v_category IS NOT NULL THEN v_where := v_where || ' AND sq.category = $4'; END IF;
  IF v_event_id IS NOT NULL THEN v_where := v_where || ' AND sq.event_id = $5'; END IF;
  IF v_assigned_to IS NOT NULL THEN v_where := v_where || ' AND sq.assigned_to = $6'; END IF;
  IF v_date_from IS NOT NULL THEN v_where := v_where || ' AND sq.created_at >= $7'; END IF;
  IF v_date_to IS NOT NULL THEN v_where := v_where || ' AND sq.created_at <= $8'; END IF;

  v_order := CASE v_sort_key
    WHEN 'updated_at' THEN 'sq.updated_at ' || v_dir_key || ', sq.id ASC'
    WHEN 'status' THEN 'sq.status ' || v_dir_key || ', sq.created_at DESC, sq.id ASC'
    ELSE 'sq.created_at ' || v_dir_key || ', sq.id ASC'
  END;

  v_sql_count := 'SELECT count(*)::int' || v_sql_base || v_where;
  EXECUTE v_sql_count INTO v_total
    USING v_coord_ev, v_q_pat, v_status, v_category, v_event_id, v_assigned_to, v_date_from, v_date_to;

  v_sql_rows :=
    'SELECT COALESCE(jsonb_agg(sub.row_obj ORDER BY sub.ord), ''[]''::jsonb) FROM ('
    || ' SELECT row_number() OVER (ORDER BY ' || v_order || ') AS ord,'
    || ' jsonb_build_object('
    || '   ''id'', sq.id,'
    || '   ''userId'', sq.user_id,'
    || '   ''name'', sq.name,'
    || '   ''email'', CASE WHEN ($9 OR COALESCE(e.coordinator_can_see_contact, false)) THEN sq.email ELSE NULL END,'
    || '   ''mobile'', CASE WHEN ($9 OR COALESCE(e.coordinator_can_see_contact, false)) THEN sq.mobile ELSE NULL END,'
    || '   ''category'', sq.category,'
    || '   ''eventId'', sq.event_id,'
    || '   ''eventSlug'', e.slug,'
    || '   ''eventTitle'', e.title,'
    || '   ''subject'', sq.subject,'
    || '   ''status'', sq.status,'
    || '   ''assignedTo'', sq.assigned_to,'
    || '   ''resolvedAt'', sq.resolved_at,'
    || '   ''version'', sq.version,'
    || '   ''createdAt'', sq.created_at,'
    || '   ''updatedAt'', sq.updated_at'
    || ' ) AS row_obj'
    || v_sql_base || v_where
    || ' ORDER BY ' || v_order
    || ' LIMIT $10 OFFSET $11'
    || ') sub';

  EXECUTE v_sql_rows INTO v_rows
    USING v_coord_ev, v_q_pat, v_status, v_category, v_event_id, v_assigned_to, v_date_from, v_date_to, v_can_all, v_size, v_offset;

  RETURN jsonb_build_object(
    'rows', COALESCE(v_rows, '[]'::jsonb),
    'total', COALESCE(v_total, 0),
    'page', v_page,
    'pageSize', v_size,
    'totalPages', CASE WHEN COALESCE(v_total, 0) = 0 THEN 1 ELSE ceil(v_total::numeric / v_size)::int END
  );
END
$$;

REVOKE ALL ON FUNCTION public.admin_list_queries(jsonb, int, int, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_queries(jsonb, int, int, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_list_coordinators(
  _filters jsonb DEFAULT '{}'::jsonb,
  _page int DEFAULT 1,
  _page_size int DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_f jsonb := COALESCE(_filters, '{}'::jsonb);
  v_page int := GREATEST(1, COALESCE(_page, 1));
  v_size int := LEAST(100, GREATEST(1, COALESCE(_page_size, 20)));
  v_offset int := (GREATEST(1, COALESCE(_page, 1)) - 1) * LEAST(100, GREATEST(1, COALESCE(_page_size, 20)));
  v_where text := ' WHERE true';

  v_q text := NULLIF(trim(v_f->>'q'), '');
  v_q_pat text;
  v_status text := NULLIF(trim(v_f->>'status'), '');
  v_event_id uuid;

  v_total int := 0;
  v_rows jsonb := '[]'::jsonb;
  v_sql_count text;
  v_sql_rows text;
BEGIN
  IF NOT (public.has_permission('coordinators.manage') OR public.has_permission('dashboard.view')) THEN
    RAISE EXCEPTION 'Forbidden: coordinator list permission required';
  END IF;

  IF NULLIF(trim(v_f->>'event_id'), '') IS NOT NULL THEN v_event_id := (v_f->>'event_id')::uuid; END IF;

  IF v_q IS NOT NULL THEN
    v_q_pat := '%' || public.escape_like_pattern(v_q) || '%';
    v_where := v_where || ' AND (c.full_name ILIKE $1 ESCAPE ''\'' OR c.email ILIKE $1 ESCAPE ''\'')';
  END IF;
  IF v_status IS NOT NULL THEN
    v_where := v_where || ' AND c.status = $2';
  END IF;
  IF v_event_id IS NOT NULL THEN
    v_where := v_where || ' AND EXISTS (SELECT 1 FROM public.coordinator_events ce WHERE ce.coordinator_id = c.id AND ce.event_id = $3)';
  END IF;

  v_sql_count := 'SELECT count(*)::int FROM public.coordinators c' || v_where;
  EXECUTE v_sql_count INTO v_total USING v_q_pat, v_status, v_event_id;

  v_sql_rows :=
    'SELECT COALESCE(jsonb_agg(sub.row_obj ORDER BY sub.ord), ''[]''::jsonb) FROM ('
    || ' SELECT row_number() OVER (ORDER BY c.created_at DESC, c.id ASC) AS ord,'
    || ' jsonb_build_object('
    || '   ''id'', c.id,'
    || '   ''email'', c.email,'
    || '   ''fullName'', c.full_name,'
    || '   ''phone'', c.phone,'
    || '   ''status'', c.status,'
    || '   ''userId'', c.user_id,'
    || '   ''activatedAt'', c.activated_at,'
    || '   ''notes'', c.notes,'
    || '   ''version'', c.version,'
    || '   ''assignedEvents'', COALESCE(('
    || '     SELECT jsonb_agg(jsonb_build_object(''eventId'', e.id, ''slug'', e.slug, ''title'', e.title) ORDER BY e.sort_order, e.slug)'
    || '     FROM public.coordinator_events ce JOIN public.events e ON e.id = ce.event_id WHERE ce.coordinator_id = c.id'
    || '   ), ''[]''::jsonb),'
    || '   ''createdAt'', c.created_at,'
    || '   ''updatedAt'', c.updated_at'
    || ' ) AS row_obj'
    || ' FROM public.coordinators c' || v_where
    || ' ORDER BY c.created_at DESC, c.id ASC'
    || ' LIMIT $4 OFFSET $5'
    || ') sub';

  EXECUTE v_sql_rows INTO v_rows USING v_q_pat, v_status, v_event_id, v_size, v_offset;

  RETURN jsonb_build_object(
    'rows', COALESCE(v_rows, '[]'::jsonb),
    'total', COALESCE(v_total, 0),
    'page', v_page,
    'pageSize', v_size,
    'totalPages', CASE WHEN COALESCE(v_total, 0) = 0 THEN 1 ELSE ceil(v_total::numeric / v_size)::int END
  );
END
$$;

REVOKE ALL ON FUNCTION public.admin_list_coordinators(jsonb, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_coordinators(jsonb, int, int) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_list_staff()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_members jsonb;
  v_invites jsonb;
BEGIN
  IF NOT (public.has_permission('team.manage') OR public.is_admin()) THEN
    RAISE EXCEPTION 'Forbidden: team.manage or admin required';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'userId', ur.user_id,
    'role', ur.role,
    'email', u.email,
    'fullName', pt.full_name,
    'lastSignInAt', u.last_sign_in_at
  ) ORDER BY
    CASE ur.role::text
      WHEN 'super_admin' THEN 1
      WHEN ('ad' || 'min') THEN 2
      WHEN 'finance' THEN 3
      WHEN 'viewer' THEN 4
      WHEN 'coordinator' THEN 5
      ELSE 6
    END, u.email), '[]'::jsonb)
  INTO v_members
  FROM public.user_roles ur
  JOIN auth.users u ON u.id = ur.user_id
  LEFT JOIN public.participants pt ON pt.user_id = ur.user_id
  WHERE ur.role::text IN ('super_admin', ('ad' || 'min'), 'finance', 'viewer', 'coordinator');

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', si.id,
    'email', si.email,
    'role', si.role,
    'status', si.status,
    'note', si.note,
    'expiresAt', si.expires_at,
    'claimedAt', si.claimed_at,
    'createdAt', si.created_at
  ) ORDER BY si.created_at DESC), '[]'::jsonb)
  INTO v_invites
  FROM public.staff_invites si;

  RETURN jsonb_build_object(
    'members', v_members,
    'invites', v_invites
  );
END
$$;

REVOKE ALL ON FUNCTION public.admin_list_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_staff() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Coordinator scoped read APIs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.coordinator_my_events()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ev_ids uuid[];
  v_res jsonb;
BEGIN
  IF NOT public.is_staff() THEN
    RAISE EXCEPTION 'Forbidden: staff access required';
  END IF;

  SELECT COALESCE(array_agg(eid), ARRAY[]::uuid[]) INTO v_ev_ids FROM public.my_coordinator_event_ids() eid;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'eventId', e.id,
    'slug', e.slug,
    'title', e.title,
    'department', e.department,
    'codePrefix', e.code_prefix,
    'status', e.status,
    'startsAt', e.starts_at,
    'endsAt', e.ends_at,
    'checkinOpensAt', e.checkin_opens_at,
    'checkinClosesAt', e.checkin_closes_at,
    'venue', e.venue,
    'isTeam', e.is_team,
    'seatsTotal', e.seats_total,
    'seatsLeft', public.seats_left(e.id),
    'coordinatorCanSeeContact', e.coordinator_can_see_contact,
    'confirmedRegistrations', (SELECT count(*)::int FROM public.event_registrations r WHERE r.event_id = e.id AND r.status = 'confirmed'),
    'presentCount', (SELECT count(*)::int FROM public.attendance a WHERE a.event_id = e.id AND a.status = 'present'),
    'openQueriesCount', (SELECT count(*)::int FROM public.support_queries sq WHERE sq.event_id = e.id AND sq.status <> 'resolved')
  ) ORDER BY e.sort_order, e.slug), '[]'::jsonb)
  INTO v_res
  FROM public.events e
  WHERE e.id = ANY(v_ev_ids) AND e.status <> 'archived';

  RETURN v_res;
END
$$;

REVOKE ALL ON FUNCTION public.coordinator_my_events() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.coordinator_my_events() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.coordinator_list_participants(
  _event uuid,
  _filters jsonb DEFAULT '{}'::jsonb,
  _page int DEFAULT 1,
  _page_size int DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_f jsonb := COALESCE(_filters, '{}'::jsonb);
  v_can_full boolean := public.is_admin() OR public.has_permission('students.view');
  v_ev_contact boolean := false;
  v_can_contact boolean := false;
  v_page int := GREATEST(1, COALESCE(_page, 1));
  v_size int := LEAST(100, GREATEST(1, COALESCE(_page_size, 20)));
  v_offset int := (GREATEST(1, COALESCE(_page, 1)) - 1) * LEAST(100, GREATEST(1, COALESCE(_page_size, 20)));
  v_where text := ' WHERE r.event_id = $1 AND r.status = ''confirmed''';

  v_q text := NULLIF(trim(v_f->>'q'), '');
  v_q_pat text;
  v_att_status text := NULLIF(trim(v_f->>'attendance_status'), '');
  v_pay_status text := NULLIF(trim(v_f->>'payment_status'), '');
  v_team_id uuid;

  v_total int := 0;
  v_rows jsonb := '[]'::jsonb;
  v_sql_base text :=
    ' FROM public.event_registrations r'
    || ' JOIN public.participants pt ON pt.user_id = r.user_id'
    || ' LEFT JOIN public.teams t ON t.id = r.team_id'
    || ' LEFT JOIN public.attendance a ON a.registration_id = r.id';
  v_sql_count text;
  v_sql_rows text;
BEGIN
  IF _event IS NULL THEN RAISE EXCEPTION 'Event ID required'; END IF;
  IF NOT (v_can_full OR public.is_assigned_coordinator(_event)) THEN
    RAISE EXCEPTION 'Forbidden: not assigned to this event';
  END IF;

  SELECT coordinator_can_see_contact INTO v_ev_contact FROM public.events WHERE id = _event;
  IF NOT FOUND THEN RAISE EXCEPTION 'Event not found'; END IF;

  v_can_contact := COALESCE(v_ev_contact, false) OR v_can_full;

  IF NULLIF(trim(v_f->>'team_id'), '') IS NOT NULL THEN v_team_id := (v_f->>'team_id')::uuid; END IF;

  IF v_q IS NOT NULL THEN
    v_q_pat := '%' || public.escape_like_pattern(v_q) || '%';
    v_where := v_where || ' AND (pt.full_name ILIKE $2 ESCAPE ''\'' OR pt.participant_code ILIKE $2 ESCAPE ''\'' OR pt.college ILIKE $2 ESCAPE ''\'' OR r.registration_code ILIKE $2 ESCAPE ''\'' OR COALESCE(t.name, '''') ILIKE $2 ESCAPE ''\'')';
  END IF;
  IF v_att_status IS NOT NULL THEN
    IF v_att_status = 'unmarked' THEN
      v_where := v_where || ' AND a.id IS NULL';
    ELSE
      v_where := v_where || ' AND a.status = $3';
    END IF;
  END IF;
  IF v_pay_status IS NOT NULL THEN
    v_where := v_where || ' AND pt.payment_status = $4';
  END IF;
  IF v_team_id IS NOT NULL THEN
    v_where := v_where || ' AND r.team_id = $5';
  END IF;

  v_sql_count := 'SELECT count(*)::int' || v_sql_base || v_where;
  EXECUTE v_sql_count INTO v_total USING _event, v_q_pat, v_att_status, v_pay_status, v_team_id;

  v_sql_rows :=
    'SELECT COALESCE(jsonb_agg(sub.row_obj ORDER BY sub.ord), ''[]''::jsonb) FROM ('
    || ' SELECT row_number() OVER (ORDER BY r.created_at DESC, r.id ASC) AS ord,'
    || ' jsonb_build_object('
    || '   ''registrationId'', r.id,'
    || '   ''registrationCode'', r.registration_code,'
    || '   ''participantCode'', pt.participant_code,'
    || '   ''fullName'', pt.full_name,'
    || '   ''email'', CASE WHEN $6 THEN pt.email ELSE NULL END,'
    || '   ''phone'', CASE WHEN $6 THEN pt.phone ELSE NULL END,'
    || '   ''college'', pt.college,'
    || '   ''branch'', pt.branch,'
    || '   ''year'', pt.year,'
    || '   ''paymentStatus'', pt.payment_status,'
    || '   ''teamId'', r.team_id,'
    || '   ''teamName'', t.name,'
    || '   ''attendanceStatus'', COALESCE(a.status, ''unmarked''),'
    || '   ''checkedInAt'', a.checked_in_at,'
    || '   ''createdAt'', r.created_at'
    || ' ) AS row_obj'
    || v_sql_base || v_where
    || ' ORDER BY r.created_at DESC, r.id ASC'
    || ' LIMIT $7 OFFSET $8'
    || ') sub';

  EXECUTE v_sql_rows INTO v_rows USING _event, v_q_pat, v_att_status, v_pay_status, v_team_id, v_can_contact, v_size, v_offset;

  RETURN jsonb_build_object(
    'rows', COALESCE(v_rows, '[]'::jsonb),
    'total', COALESCE(v_total, 0),
    'page', v_page,
    'pageSize', v_size,
    'totalPages', CASE WHEN COALESCE(v_total, 0) = 0 THEN 1 ELSE ceil(v_total::numeric / v_size)::int END,
    'coordinatorCanSeeContact', v_can_contact
  );
END
$$;

REVOKE ALL ON FUNCTION public.coordinator_list_participants(uuid, jsonb, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.coordinator_list_participants(uuid, jsonb, int, int) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Keyset Pagination Export APIs (audited in public.export_jobs)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_export_students(
  _filters jsonb DEFAULT '{}'::jsonb,
  _after_id uuid DEFAULT NULL,
  _limit int DEFAULT 500
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_f jsonb := COALESCE(_filters, '{}'::jsonb);
  v_limit int := LEAST(1000, GREATEST(1, COALESCE(_limit, 500)));
  v_where text := ' WHERE true';

  v_q text := NULLIF(trim(v_f->>'q'), '');
  v_q_pat text;
  v_pay_status text := NULLIF(trim(v_f->>'payment_status'), '');
  v_course text := NULLIF(trim(v_f->>'course'), '');
  v_state text := NULLIF(trim(v_f->>'state'), '');
  v_date_from timestamptz;
  v_date_to timestamptz;

  v_rows jsonb := '[]'::jsonb;
  v_count int := 0;
  v_next uuid := NULL;
  v_sql text;
BEGIN
  IF v_uid IS NULL OR NOT public.has_permission('students.export') THEN
    RAISE EXCEPTION 'Forbidden: students.export required';
  END IF;

  IF NULLIF(trim(v_f->>'date_from'), '') IS NOT NULL THEN v_date_from := (v_f->>'date_from')::timestamptz; END IF;
  IF NULLIF(trim(v_f->>'date_to'), '') IS NOT NULL THEN v_date_to := (v_f->>'date_to')::timestamptz; END IF;

  IF _after_id IS NOT NULL THEN v_where := v_where || ' AND p.user_id > $1'; END IF;
  IF v_q IS NOT NULL THEN
    v_q_pat := '%' || public.escape_like_pattern(v_q) || '%';
    v_where := v_where || ' AND (p.full_name ILIKE $2 ESCAPE ''\'' OR p.email ILIKE $2 ESCAPE ''\'' OR p.college ILIKE $2 ESCAPE ''\'' OR p.participant_code ILIKE $2 ESCAPE ''\'')';
  END IF;
  IF v_pay_status IS NOT NULL THEN v_where := v_where || ' AND p.payment_status = $3'; END IF;
  IF v_course IS NOT NULL THEN v_where := v_where || ' AND p.course = $4'; END IF;
  IF v_state IS NOT NULL THEN v_where := v_where || ' AND p.state = $5'; END IF;
  IF v_date_from IS NOT NULL THEN v_where := v_where || ' AND p.created_at >= $6'; END IF;
  IF v_date_to IS NOT NULL THEN v_where := v_where || ' AND p.created_at <= $7'; END IF;

  v_sql :=
    'SELECT COALESCE(jsonb_agg(sub.row_obj ORDER BY sub.uid), ''[]''::jsonb), count(*)::int, max(sub.uid::text)::uuid'
    || ' FROM ('
    || '   SELECT p.user_id AS uid,'
    || '   jsonb_build_object('
    || '     ''userId'', p.user_id,'
    || '     ''participantCode'', p.participant_code,'
    || '     ''fullName'', p.full_name,'
    || '     ''email'', p.email,'
    || '     ''phone'', p.phone,'
    || '     ''college'', p.college,'
    || '     ''course'', p.course,'
    || '     ''branch'', p.branch,'
    || '     ''year'', p.year,'
    || '     ''city'', p.city,'
    || '     ''state'', p.state,'
    || '     ''paymentStatus'', p.payment_status,'
    || '     ''amountPaid'', p.amount_paid,'
    || '     ''paidAt'', p.paid_at,'
    || '     ''createdAt'', p.created_at'
    || '   ) AS row_obj'
    || '   FROM public.participants p' || v_where
    || '   ORDER BY p.user_id ASC'
    || '   LIMIT $8'
    || ' ) sub';

  EXECUTE v_sql INTO v_rows, v_count, v_next
    USING _after_id, v_q_pat, v_pay_status, v_course, v_state, v_date_from, v_date_to, v_limit;

  v_count := COALESCE(v_count, 0);
  INSERT INTO public.export_jobs (requested_by, kind, filters, row_count)
  VALUES (v_uid, 'students', v_f || jsonb_build_object('afterId', _after_id, 'limit', v_limit), v_count);

  RETURN jsonb_build_object(
    'rows', COALESCE(v_rows, '[]'::jsonb),
    'count', v_count,
    'nextCursor', CASE WHEN v_count = v_limit THEN v_next ELSE NULL END,
    'hasMore', (v_count = v_limit)
  );
END
$$;

REVOKE ALL ON FUNCTION public.admin_export_students(jsonb, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_export_students(jsonb, uuid, int) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_export_registrations(
  _filters jsonb DEFAULT '{}'::jsonb,
  _after_id uuid DEFAULT NULL,
  _limit int DEFAULT 500
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_f jsonb := COALESCE(_filters, '{}'::jsonb);
  v_limit int := LEAST(1000, GREATEST(1, COALESCE(_limit, 500)));
  v_where text := ' WHERE true';

  v_event_id uuid;
  v_status text := NULLIF(trim(v_f->>'status'), '');
  v_date_from timestamptz;
  v_date_to timestamptz;

  v_rows jsonb := '[]'::jsonb;
  v_count int := 0;
  v_next uuid := NULL;
  v_sql text;
BEGIN
  IF v_uid IS NULL OR NOT (public.has_permission('students.export') OR public.has_permission('reports.export')) THEN
    RAISE EXCEPTION 'Forbidden: export permission required';
  END IF;

  IF NULLIF(trim(v_f->>'event_id'), '') IS NOT NULL THEN v_event_id := (v_f->>'event_id')::uuid; END IF;
  IF NULLIF(trim(v_f->>'date_from'), '') IS NOT NULL THEN v_date_from := (v_f->>'date_from')::timestamptz; END IF;
  IF NULLIF(trim(v_f->>'date_to'), '') IS NOT NULL THEN v_date_to := (v_f->>'date_to')::timestamptz; END IF;

  IF _after_id IS NOT NULL THEN v_where := v_where || ' AND r.id > $1'; END IF;
  IF v_event_id IS NOT NULL THEN v_where := v_where || ' AND r.event_id = $2'; END IF;
  IF v_status IS NOT NULL THEN v_where := v_where || ' AND r.status = $3'; END IF;
  IF v_date_from IS NOT NULL THEN v_where := v_where || ' AND r.created_at >= $4'; END IF;
  IF v_date_to IS NOT NULL THEN v_where := v_where || ' AND r.created_at <= $5'; END IF;

  v_sql :=
    'SELECT COALESCE(jsonb_agg(sub.row_obj ORDER BY sub.rid), ''[]''::jsonb), count(*)::int, max(sub.rid::text)::uuid'
    || ' FROM ('
    || '   SELECT r.id AS rid,'
    || '   jsonb_build_object('
    || '     ''registrationId'', r.id,'
    || '     ''registrationCode'', r.registration_code,'
    || '     ''status'', r.status,'
    || '     ''eventSlug'', r.event_slug,'
    || '     ''eventTitle'', e.title,'
    || '     ''participantCode'', pt.participant_code,'
    || '     ''fullName'', pt.full_name,'
    || '     ''email'', pt.email,'
    || '     ''phone'', pt.phone,'
    || '     ''college'', pt.college,'
    || '     ''teamName'', t.name,'
    || '     ''attendanceStatus'', COALESCE(a.status, ''unmarked''),'
    || '     ''createdAt'', r.created_at'
    || '   ) AS row_obj'
    || '   FROM public.event_registrations r'
    || '   JOIN public.events e ON e.id = r.event_id'
    || '   JOIN public.participants pt ON pt.user_id = r.user_id'
    || '   LEFT JOIN public.teams t ON t.id = r.team_id'
    || '   LEFT JOIN public.attendance a ON a.registration_id = r.id'
    || v_where
    || '   ORDER BY r.id ASC'
    || '   LIMIT $6'
    || ' ) sub';

  EXECUTE v_sql INTO v_rows, v_count, v_next
    USING _after_id, v_event_id, v_status, v_date_from, v_date_to, v_limit;

  v_count := COALESCE(v_count, 0);
  INSERT INTO public.export_jobs (requested_by, kind, filters, row_count)
  VALUES (v_uid, 'registrations', v_f || jsonb_build_object('afterId', _after_id, 'limit', v_limit), v_count);

  RETURN jsonb_build_object(
    'rows', COALESCE(v_rows, '[]'::jsonb),
    'count', v_count,
    'nextCursor', CASE WHEN v_count = v_limit THEN v_next ELSE NULL END,
    'hasMore', (v_count = v_limit)
  );
END
$$;

REVOKE ALL ON FUNCTION public.admin_export_registrations(jsonb, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_export_registrations(jsonb, uuid, int) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_export_payments(
  _filters jsonb DEFAULT '{}'::jsonb,
  _after_id uuid DEFAULT NULL,
  _limit int DEFAULT 500
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_f jsonb := COALESCE(_filters, '{}'::jsonb);
  v_limit int := LEAST(1000, GREATEST(1, COALESCE(_limit, 500)));
  v_where text := ' WHERE true';

  v_status text := NULLIF(trim(v_f->>'status'), '');
  v_gateway text := NULLIF(trim(v_f->>'gateway'), '');
  v_date_from timestamptz;
  v_date_to timestamptz;

  v_rows jsonb := '[]'::jsonb;
  v_count int := 0;
  v_next uuid := NULL;
  v_sql text;
BEGIN
  IF v_uid IS NULL OR NOT public.has_permission('reports.export') THEN
    RAISE EXCEPTION 'Forbidden: reports.export required';
  END IF;

  IF NULLIF(trim(v_f->>'date_from'), '') IS NOT NULL THEN v_date_from := (v_f->>'date_from')::timestamptz; END IF;
  IF NULLIF(trim(v_f->>'date_to'), '') IS NOT NULL THEN v_date_to := (v_f->>'date_to')::timestamptz; END IF;

  IF _after_id IS NOT NULL THEN v_where := v_where || ' AND pay.id > $1'; END IF;
  IF v_status IS NOT NULL THEN v_where := v_where || ' AND pay.status = $2'; END IF;
  IF v_gateway IS NOT NULL THEN v_where := v_where || ' AND pay.gateway = $3'; END IF;
  IF v_date_from IS NOT NULL THEN v_where := v_where || ' AND pay.created_at >= $4'; END IF;
  IF v_date_to IS NOT NULL THEN v_where := v_where || ' AND pay.created_at <= $5'; END IF;

  v_sql :=
    'SELECT COALESCE(jsonb_agg(sub.row_obj ORDER BY sub.pid), ''[]''::jsonb), count(*)::int, max(sub.pid::text)::uuid'
    || ' FROM ('
    || '   SELECT pay.id AS pid,'
    || '   jsonb_build_object('
    || '     ''paymentId'', pay.id,'
    || '     ''checkoutId'', pay.checkout_id,'
    || '     ''participantCode'', pt.participant_code,'
    || '     ''fullName'', pt.full_name,'
    || '     ''email'', pt.email,'
    || '     ''gateway'', pay.gateway,'
    || '     ''gatewayOrderId'', pay.gateway_order_id,'
    || '     ''gatewayPaymentId'', pay.gateway_payment_id,'
    || '     ''amountPaise'', pay.amount_paise,'
    || '     ''currency'', pay.currency,'
    || '     ''status'', pay.status,'
    || '     ''method'', pay.method,'
    || '     ''source'', pay.source,'
    || '     ''receipt'', pay.receipt,'
    || '     ''verifiedAt'', pay.verified_at,'
    || '     ''createdAt'', pay.created_at'
    || '   ) AS row_obj'
    || '   FROM public.payments pay'
    || '   JOIN public.participants pt ON pt.user_id = pay.user_id'
    || v_where
    || '   ORDER BY pay.id ASC'
    || '   LIMIT $6'
    || ' ) sub';

  EXECUTE v_sql INTO v_rows, v_count, v_next
    USING _after_id, v_status, v_gateway, v_date_from, v_date_to, v_limit;

  v_count := COALESCE(v_count, 0);
  INSERT INTO public.export_jobs (requested_by, kind, filters, row_count)
  VALUES (v_uid, 'payments', v_f || jsonb_build_object('afterId', _after_id, 'limit', v_limit), v_count);

  RETURN jsonb_build_object(
    'rows', COALESCE(v_rows, '[]'::jsonb),
    'count', v_count,
    'nextCursor', CASE WHEN v_count = v_limit THEN v_next ELSE NULL END,
    'hasMore', (v_count = v_limit)
  );
END
$$;

REVOKE ALL ON FUNCTION public.admin_export_payments(jsonb, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_export_payments(jsonb, uuid, int) TO authenticated, service_role;
