-- Phase 3: Registration Burst Handling, Atomic Seat Locking, Indexes & Server Analytics
-- Strictly additive migration: zero DROP TABLE / TRUNCATE / DELETE on existing data.

-- ---------------------------------------------------------------------------
-- 1. Atomic seat counter on public.events + idempotent backfill
-- ---------------------------------------------------------------------------
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS seats_taken int NOT NULL DEFAULT 0 CHECK (seats_taken >= 0);

UPDATE public.events e
SET seats_taken = COALESCE(sub.cnt, 0)
FROM (
  SELECT ev.id AS event_id, count(r.id)::int AS cnt
  FROM public.events ev
  LEFT JOIN public.event_registrations r
    ON r.event_id = ev.id AND r.status = 'confirmed'
  GROUP BY ev.id
) sub
WHERE e.id = sub.event_id;

-- ---------------------------------------------------------------------------
-- 2. Fast active-holds lookup & O(1) seats_left
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_checkouts_active_expires
  ON public.checkouts (expires_at)
  WHERE status IN ('open', 'pending_payment');

CREATE INDEX IF NOT EXISTS idx_checkout_items_event_id
  ON public.checkout_items (event_id);

CREATE INDEX IF NOT EXISTS idx_event_registrations_event_slug_status
  ON public.event_registrations (event_slug, status);

CREATE INDEX IF NOT EXISTS idx_event_registrations_event_id_status
  ON public.event_registrations (event_id, status);

CREATE INDEX IF NOT EXISTS idx_participants_participant_code
  ON public.participants (participant_code);

CREATE INDEX IF NOT EXISTS idx_coordinators_user_id_status
  ON public.coordinators (user_id, status);

CREATE OR REPLACE FUNCTION public.count_active_event_holds(
  _event uuid,
  _ignore_checkout_id uuid DEFAULT NULL
)
RETURNS int
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(count(*), 0)::int
  FROM public.checkout_items ci
  JOIN public.checkouts c ON c.id = ci.checkout_id
  WHERE ci.event_id = _event
    AND c.status IN ('open', 'pending_payment')
    AND c.expires_at > now()
    AND (_ignore_checkout_id IS NULL OR c.id <> _ignore_checkout_id);
$$;

REVOKE ALL ON FUNCTION public.count_active_event_holds(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_active_event_holds(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.seats_left(_event uuid)
RETURNS int
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN e.seats_total IS NULL THEN NULL
    ELSE GREATEST(0, e.seats_total - e.seats_taken - public.count_active_event_holds(e.id, NULL))
  END
  FROM public.events e
  WHERE e.id = _event;
$$;

REVOKE ALL ON FUNCTION public.seats_left(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.seats_left(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Trigger keeping events.seats_taken synchronized across all write paths
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_event_seats_taken()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Skip when caller (e.g. join_event) already claimed the seat atomically on INSERT
  IF TG_OP = 'INSERT' AND current_setting('app.seat_counter_handled', true) = '1' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'confirmed' AND NEW.event_id IS NOT NULL THEN
      UPDATE public.events SET seats_taken = seats_taken + 1 WHERE id = NEW.event_id;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'confirmed' AND OLD.event_id IS NOT NULL THEN
      UPDATE public.events SET seats_taken = GREATEST(0, seats_taken - 1) WHERE id = OLD.event_id;
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF (OLD.status = 'confirmed') AND (NEW.status <> 'confirmed' OR NEW.event_id IS DISTINCT FROM OLD.event_id) THEN
      IF OLD.event_id IS NOT NULL THEN
        UPDATE public.events SET seats_taken = GREATEST(0, seats_taken - 1) WHERE id = OLD.event_id;
      END IF;
    END IF;
    IF (NEW.status = 'confirmed') AND (OLD.status <> 'confirmed' OR NEW.event_id IS DISTINCT FROM OLD.event_id) THEN
      IF NEW.event_id IS NOT NULL THEN
        UPDATE public.events SET seats_taken = seats_taken + 1 WHERE id = NEW.event_id;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION public.sync_event_seats_taken() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_event_seats_taken ON public.event_registrations;
CREATE TRIGGER trg_sync_event_seats_taken
  AFTER INSERT OR UPDATE OF status, event_id OR DELETE ON public.event_registrations
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_seats_taken();

-- ---------------------------------------------------------------------------
-- 4. Atomic seat check-and-increment in join_event + lock-ordered leave_event
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_can_join(_user uuid, _event text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ev record;
  s record;
  p_rec record;
  user_cnt int;
  v_seats_left int;
BEGIN
  IF _event IS NULL
     OR char_length(_event) NOT BETWEEN 2 AND 60
     OR _event !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'Invalid event identifier';
  END IF;

  SELECT id, slug, status, seats_total, registration_deadline
  INTO ev
  FROM public.events
  WHERE slug = _event AND status = 'published'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found or not open';
  END IF;

  SELECT registrations_open, max_events INTO s FROM public.settings WHERE id = 1;
  IF NOT FOUND OR NOT COALESCE(s.registrations_open, false) THEN
    RAISE EXCEPTION 'Registrations are closed';
  END IF;

  IF ev.registration_deadline IS NOT NULL AND now() >= ev.registration_deadline THEN
    RAISE EXCEPTION 'Registration deadline has passed';
  END IF;

  SELECT payment_status, profile_completed INTO p_rec
  FROM public.participants
  WHERE user_id = _user
  FOR UPDATE;

  IF NOT FOUND OR NOT COALESCE(p_rec.profile_completed, false) THEN
    RAISE EXCEPTION 'Complete your profile first';
  END IF;

  IF p_rec.payment_status IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'Registration fee not paid yet';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.event_registrations r
    WHERE r.user_id = _user AND r.event_id = ev.id AND r.status <> 'cancelled'
  ) THEN
    RAISE EXCEPTION 'Already registered for this event';
  END IF;

  SELECT count(*)::int INTO user_cnt
  FROM public.event_registrations r
  WHERE r.user_id = _user AND r.status <> 'cancelled';

  IF user_cnt >= s.max_events THEN
    RAISE EXCEPTION 'You can join at most % events', s.max_events;
  END IF;

  IF ev.seats_total IS NOT NULL AND current_setting('app.seat_claimed_event_id', true) IS DISTINCT FROM ev.id::text THEN
    v_seats_left := public.seats_left(ev.id);
    IF COALESCE(v_seats_left, 0) <= 0 THEN
      RAISE EXCEPTION 'Event is full';
    END IF;
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.check_can_join(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.join_event(_event text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_event_id uuid;
  v_exists boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;
  IF _event IS NULL OR char_length(_event) NOT BETWEEN 2 AND 60 OR _event !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'Invalid event';
  END IF;

  -- Single atomic capacity check-and-increment on events row (Lock order 1)
  UPDATE public.events e
  SET seats_taken = e.seats_taken + 1
  WHERE e.slug = _event
    AND e.status = 'published'
    AND (
      e.seats_total IS NULL
      OR (e.seats_taken + public.count_active_event_holds(e.id, NULL)) < e.seats_total
    )
  RETURNING e.id INTO v_event_id;

  IF v_event_id IS NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.events e WHERE e.slug = _event AND e.status = 'published'
    ) INTO v_exists;
    IF v_exists THEN
      RAISE EXCEPTION 'Event is full';
    END IF;
    RAISE EXCEPTION 'Event not found or not open';
  END IF;

  PERFORM set_config('app.seat_claimed_event_id', v_event_id::text, true);
  PERFORM public.check_can_join(v_uid, _event);

  PERFORM set_config('app.seat_counter_handled', '1', true);
  INSERT INTO public.event_registrations (user_id, event_slug) VALUES (v_uid, _event);
END
$$;

REVOKE ALL ON FUNCTION public.join_event(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_event(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.leave_event(_event text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_event_id uuid;
  r_rec record;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF _event IS NULL OR char_length(_event) NOT BETWEEN 2 AND 60 OR _event !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RETURN;
  END IF;

  -- Lock order 1: events row BEFORE event_registrations
  SELECT id INTO v_event_id FROM public.events WHERE slug = _event FOR UPDATE;

  SELECT id, team_id, payment_id INTO r_rec
  FROM public.event_registrations
  WHERE user_id = v_uid AND event_slug = _event AND status <> 'cancelled'
  FOR UPDATE;

  IF NOT FOUND THEN RETURN; END IF;

  IF r_rec.team_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.teams WHERE id = r_rec.team_id AND leader_id = v_uid
  ) THEN
    DELETE FROM public.teams WHERE id = r_rec.team_id;
  END IF;

  IF r_rec.payment_id IS NOT NULL THEN
    UPDATE public.event_registrations
    SET status = 'cancelled',
        team_id = NULL,
        cancelled_at = now(),
        cancelled_by = v_uid,
        cancelled_reason = 'Participant left event'
    WHERE id = r_rec.id;
  ELSE
    DELETE FROM public.event_registrations WHERE id = r_rec.id;
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.leave_event(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_event(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Lock-guarded expired checkout cleanup helper (uses existing job_locks + expire_checkouts)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sweep_expired_checkouts_guarded()
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.checkouts
    WHERE status IN ('open', 'pending_payment')
      AND expires_at < now()
    LIMIT 1
  ) THEN
    RETURN 0;
  END IF;

  IF NOT public.try_lock_job('expire_checkouts', 20) THEN
    RETURN 0;
  END IF;

  RETURN public.expire_checkouts(200);
END
$$;

REVOKE ALL ON FUNCTION public.sweep_expired_checkouts_guarded() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sweep_expired_checkouts_guarded() TO service_role;

-- ---------------------------------------------------------------------------
-- 6. Server-side full admin analytics snapshot (avoids 1,000-row PostgREST truncation)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_full_analytics_snapshot(_days int DEFAULT 14)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_days int := GREATEST(1, LEAST(COALESCE(_days, 14), 90));
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_summary jsonb;
  v_daily jsonb;
  v_event_rows jsonb;
  v_top_colleges jsonb;
  v_college_event jsonb;
  v_distinct_colleges jsonb;
  v_recent_regs jsonb;
  v_recent_txns jsonb;
BEGIN
  SELECT jsonb_build_object(
    'totalUsers', count(*)::int,
    'paidCount', count(*) FILTER (WHERE payment_status = 'paid')::int,
    'pendingCount', count(*) FILTER (WHERE payment_status NOT IN ('paid', 'refunded'))::int,
    'refundedCount', count(*) FILTER (WHERE payment_status = 'refunded')::int,
    'onlinePaidCount', count(*) FILTER (WHERE payment_status = 'paid' AND razorpay_payment_id IS NOT NULL)::int,
    'manualPaidCount', count(*) FILTER (WHERE payment_status = 'paid' AND razorpay_payment_id IS NULL)::int,
    'totalRevenue', COALESCE(SUM(amount_paid) FILTER (WHERE payment_status = 'paid'), 0)::bigint,
    'todaySignups', count(*) FILTER (WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date = v_today)::int,
    'totalRegistrations', (SELECT count(*)::int FROM public.event_registrations WHERE status <> 'cancelled'),
    'totalTeams', (SELECT count(*)::int FROM public.teams WHERE status <> 'disbanded')
  )
  INTO v_summary
  FROM public.participants
  WHERE deleted_at IS NULL;

  WITH days_seq AS (
    SELECT generate_series(v_today - (v_days - 1), v_today, interval '1 day')::date AS d
  ),
  signup_agg AS (
    SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date AS d, count(*)::int AS signups
    FROM public.participants
    WHERE deleted_at IS NULL
      AND (created_at AT TIME ZONE 'Asia/Kolkata')::date >= v_today - (v_days - 1)
    GROUP BY 1
  ),
  paid_agg AS (
    SELECT
      (COALESCE(paid_at, updated_at, created_at) AT TIME ZONE 'Asia/Kolkata')::date AS d,
      count(*)::int AS paid_count,
      COALESCE(SUM(amount_paid), 0)::bigint AS revenue
    FROM public.participants
    WHERE deleted_at IS NULL
      AND payment_status = 'paid'
      AND (COALESCE(paid_at, updated_at, created_at) AT TIME ZONE 'Asia/Kolkata')::date >= v_today - (v_days - 1)
    GROUP BY 1
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'dateKey', to_char(ds.d, 'YYYY-MM-DD'),
    'label', to_char(ds.d, 'FMDD Mon'),
    'signups', COALESCE(sa.signups, 0),
    'paidCount', COALESCE(pa.paid_count, 0),
    'revenue', COALESCE(pa.revenue, 0)
  ) ORDER BY ds.d ASC), '[]'::jsonb)
  INTO v_daily
  FROM days_seq ds
  LEFT JOIN signup_agg sa ON sa.d = ds.d
  LEFT JOIN paid_agg pa ON pa.d = ds.d;

  WITH user_reg_counts AS (
    SELECT user_id, count(*)::int AS cnt
    FROM public.event_registrations
    WHERE status = 'confirmed'
    GROUP BY user_id
  ),
  reg_stats AS (
    SELECT
      r.event_id,
      count(*)::int AS registrations,
      count(*) FILTER (WHERE p.payment_status = 'paid')::int AS paid_regs,
      COALESCE(SUM(
        CASE WHEN p.payment_status = 'paid'
          THEN COALESCE(p.amount_paid, 0)::numeric / GREATEST(COALESCE(urc.cnt, 1), 1)
          ELSE 0
        END
      ), 0)::bigint AS allocated_rev
    FROM public.event_registrations r
    JOIN public.participants p ON p.user_id = r.user_id AND p.deleted_at IS NULL
    LEFT JOIN user_reg_counts urc ON urc.user_id = r.user_id
    WHERE r.status = 'confirmed'
    GROUP BY r.event_id
  ),
  team_stats AS (
    SELECT event_slug, count(*)::int AS teams_cnt
    FROM public.teams
    WHERE status <> 'disbanded'
    GROUP BY event_slug
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'slug', e.slug,
    'title', e.title,
    'status', e.status,
    'seatsTotal', e.seats_total,
    'registrations', COALESCE(rs.registrations, 0),
    'paidRegistrations', COALESCE(rs.paid_regs, 0),
    'collectedRevenue', COALESCE(rs.allocated_rev, 0),
    'teamsCount', COALESCE(ts.teams_cnt, 0)
  ) ORDER BY COALESCE(rs.registrations, 0) DESC, e.sort_order ASC), '[]'::jsonb)
  INTO v_event_rows
  FROM public.events e
  LEFT JOIN reg_stats rs ON rs.event_id = e.id
  LEFT JOIN team_stats ts ON ts.event_slug = e.slug;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'college', sub.college_name,
    'totalUsers', sub.total_users,
    'paidUsers', sub.paid_users,
    'revenue', sub.revenue
  ) ORDER BY sub.total_users DESC, sub.revenue DESC), '[]'::jsonb)
  INTO v_top_colleges
  FROM (
    SELECT
      min(trim(college)) AS college_name,
      count(*)::int AS total_users,
      count(*) FILTER (WHERE payment_status = 'paid')::int AS paid_users,
      COALESCE(SUM(amount_paid) FILTER (WHERE payment_status = 'paid'), 0)::bigint AS revenue
    FROM public.participants
    WHERE deleted_at IS NULL AND NULLIF(trim(college), '') IS NOT NULL
    GROUP BY lower(trim(college))
    ORDER BY total_users DESC, revenue DESC
    LIMIT 6
  ) sub;

  SELECT COALESCE(jsonb_agg(c_name ORDER BY c_name ASC), '[]'::jsonb)
  INTO v_distinct_colleges
  FROM (
    SELECT min(trim(college)) AS c_name
    FROM public.participants
    WHERE deleted_at IS NULL AND NULLIF(trim(college), '') IS NOT NULL
    GROUP BY lower(trim(college))
    ORDER BY 1 ASC
    LIMIT 300
  ) dc;

  WITH user_reg_counts AS (
    SELECT user_id, count(*)::int AS cnt
    FROM public.event_registrations
    WHERE status = 'confirmed'
    GROUP BY user_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'college', m.college_name,
    'eventSlug', m.slug,
    'eventTitle', m.title,
    'totalStudents', m.total_students,
    'paidStudents', m.paid_students,
    'totalPaid', m.total_paid
  ) ORDER BY m.total_paid DESC, m.total_students DESC), '[]'::jsonb)
  INTO v_college_event
  FROM (
    SELECT
      min(COALESCE(NULLIF(trim(p.college), ''), 'College not entered')) AS college_name,
      e.slug,
      e.title,
      count(*)::int AS total_students,
      count(*) FILTER (WHERE p.payment_status = 'paid')::int AS paid_students,
      COALESCE(SUM(
        CASE WHEN p.payment_status = 'paid'
          THEN COALESCE(p.amount_paid, 0)::numeric / GREATEST(COALESCE(urc.cnt, 1), 1)
          ELSE 0
        END
      ), 0)::bigint AS total_paid
    FROM public.event_registrations r
    JOIN public.participants p ON p.user_id = r.user_id AND p.deleted_at IS NULL
    JOIN public.events e ON e.id = r.event_id
    LEFT JOIN user_reg_counts urc ON urc.user_id = r.user_id
    WHERE r.status = 'confirmed'
    GROUP BY lower(COALESCE(NULLIF(trim(p.college), ''), 'College not entered')), e.slug, e.title
    ORDER BY total_paid DESC, total_students DESC
    LIMIT 250
  ) m;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'user_id', p.user_id,
    'participant_code', p.participant_code,
    'full_name', p.full_name,
    'email', p.email,
    'college', p.college,
    'payment_status', p.payment_status
  )), '[]'::jsonb)
  INTO v_recent_regs
  FROM (
    SELECT user_id, participant_code, full_name, email, college, payment_status
    FROM public.participants
    WHERE deleted_at IS NULL
    ORDER BY created_at DESC
    LIMIT 6
  ) p;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'user_id', p.user_id,
    'participant_code', p.participant_code,
    'full_name', p.full_name,
    'payment_status', p.payment_status,
    'amount_paid', p.amount_paid,
    'razorpay_payment_id', p.razorpay_payment_id,
    'razorpay_order_id', p.razorpay_order_id,
    'paid_at', p.paid_at
  )), '[]'::jsonb)
  INTO v_recent_txns
  FROM (
    SELECT user_id, participant_code, full_name, payment_status, amount_paid, razorpay_payment_id, razorpay_order_id, paid_at
    FROM public.participants
    WHERE deleted_at IS NULL
      AND (payment_status = 'paid' OR razorpay_order_id IS NOT NULL)
    ORDER BY COALESCE(paid_at, updated_at, created_at) DESC
    LIMIT 6
  ) p;

  RETURN jsonb_build_object(
    'summary', v_summary,
    'dailySeries', v_daily,
    'eventRows', v_event_rows,
    'topColleges', v_top_colleges,
    'distinctColleges', v_distinct_colleges,
    'collegeEventRows', v_college_event,
    'recentRegistrations', v_recent_regs,
    'recentTransactions', v_recent_txns
  );
END
$$;

REVOKE ALL ON FUNCTION public.admin_full_analytics_snapshot(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_full_analytics_snapshot(int) TO service_role;
