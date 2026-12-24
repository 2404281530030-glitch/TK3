-- 0038_fix_snapshot_ledger_and_perf.sql
-- Additive, idempotent fix for:
-- 1) Recent Registrations inside admin_full_analytics_snapshot(_days) mistakenly
--    counting unpaid 'created' payments as 'paid' when deriving live_net.
-- 2) Covering hot-path indexes for payments, refunds, event_registrations,
--    coordinators, and unassigned support_queries.
-- 3) RLS (select auth.uid()) initplan optimization on participants and event_registrations.

CREATE OR REPLACE FUNCTION public.admin_full_analytics_snapshot(_days integer DEFAULT 14)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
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
  WITH live_ledger AS (
    SELECT
      pay.user_id,
      COALESCE(SUM(
        GREATEST(
          0,
          pay.amount_paise - COALESCE((
            SELECT SUM(rf.amount_paise) FROM public.refunds rf
            WHERE rf.payment_id = pay.id AND rf.status = 'refunded'
          ), 0)
        )
      ) FILTER (
        WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
          AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
          AND NULLIF(trim(COALESCE(pay.gateway_order_id, '')), '') IS NOT NULL
          AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
          AND pay.amount_paise > 0
      ), 0)::bigint AS live_net_paise,
      count(*) FILTER (
        WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL AND pay.status IN ('refunded', 'dispute_lost')
      )::int AS live_refunded_cnt,
      max(COALESCE(pay.verified_at, pay.created_at)) FILTER (
        WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
          AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
      ) AS live_paid_at,
      COALESCE(SUM(pay.amount_paise) FILTER (
        WHERE pay.gateway_env = 'test' AND pay.quarantined_at IS NULL AND pay.status IN ('captured', 'partially_refunded')
      ), 0)::bigint AS test_paise,
      count(*) FILTER (WHERE pay.quarantined_at IS NOT NULL)::int AS quarantined_cnt
    FROM public.payments pay
    GROUP BY pay.user_id
  ),
  derived_users AS (
    SELECT
      p.user_id,
      p.participant_code,
      p.full_name,
      p.email,
      p.college,
      p.created_at,
      CASE
        WHEN COALESCE(ll.live_net_paise, 0) > 0 THEN 'paid'
        WHEN COALESCE(ll.live_refunded_cnt, 0) > 0 THEN 'refunded'
        ELSE 'pending'
      END AS effective_status,
      COALESCE(ROUND(COALESCE(ll.live_net_paise, 0) / 100.0)::int, 0) AS effective_amount_inr,
      ll.live_paid_at AS effective_paid_at,
      COALESCE(ll.test_paise, 0) AS test_paise,
      COALESCE(ll.quarantined_cnt, 0) AS quarantined_cnt
    FROM public.participants p
    LEFT JOIN live_ledger ll ON ll.user_id = p.user_id
    WHERE p.deleted_at IS NULL
      AND NOT public.is_staff_or_coordinator_only(p.user_id)
  )
  SELECT jsonb_build_object(
    'totalUsers', count(*)::int,
    'paidCount', count(*) FILTER (WHERE effective_status = 'paid')::int,
    'pendingCount', count(*) FILTER (WHERE effective_status NOT IN ('paid', 'refunded'))::int,
    'refundedCount', count(*) FILTER (WHERE effective_status = 'refunded')::int,
    'onlinePaidCount', count(*) FILTER (WHERE effective_status = 'paid')::int,
    'manualPaidCount', 0,
    'totalRevenue', COALESCE(SUM(effective_amount_inr) FILTER (WHERE effective_status = 'paid'), 0)::bigint,
    'testPaidCount', count(*) FILTER (WHERE test_paise > 0)::int,
    'testRevenue', COALESCE(ROUND(SUM(test_paise) / 100.0)::bigint, 0),
    'quarantinedCount', COALESCE(SUM(quarantined_cnt), 0)::int,
    'todaySignups', count(*) FILTER (WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date = v_today)::int,
    'totalRegistrations', (SELECT count(*)::int FROM public.event_registrations WHERE status <> 'cancelled'),
    'totalTeams', (SELECT count(*)::int FROM public.teams WHERE status <> 'disbanded')
  )
  INTO v_summary
  FROM derived_users;

  WITH days_seq AS (
    SELECT generate_series(v_today - (v_days - 1), v_today, interval '1 day')::date AS d
  ),
  signup_agg AS (
    SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date AS d, count(*)::int AS signups
    FROM public.participants
    WHERE deleted_at IS NULL
      AND NOT public.is_staff_or_coordinator_only(user_id)
      AND (created_at AT TIME ZONE 'Asia/Kolkata')::date >= v_today - (v_days - 1)
    GROUP BY 1
  ),
  paid_agg AS (
    SELECT
      (COALESCE(pay.verified_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::date AS d,
      count(DISTINCT pay.user_id)::int AS paid_count,
      COALESCE(ROUND(SUM(
        GREATEST(
          0,
          pay.amount_paise - COALESCE((
            SELECT SUM(rf.amount_paise) FROM public.refunds rf
            WHERE rf.payment_id = pay.id AND rf.status = 'refunded'
          ), 0)
        )
      ) / 100.0)::bigint, 0) AS revenue
    FROM public.payments pay
    JOIN public.participants p ON p.user_id = pay.user_id AND p.deleted_at IS NULL
    WHERE pay.gateway_env = 'live'
      AND pay.quarantined_at IS NULL
      AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
      AND NULLIF(trim(COALESCE(pay.gateway_order_id, '')), '') IS NOT NULL
      AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
      AND pay.amount_paise > 0
      AND (COALESCE(pay.verified_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::date >= v_today - (v_days - 1)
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

  WITH live_net AS (
    SELECT
      pay.user_id,
      COALESCE(ROUND(SUM(
        GREATEST(0, pay.amount_paise - COALESCE((
          SELECT SUM(rf.amount_paise) FROM public.refunds rf WHERE rf.payment_id = pay.id AND rf.status = 'refunded'
        ), 0))
      ) / 100.0)::bigint, 0) AS amount_inr
    FROM public.payments pay
    WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
      AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
      AND NULLIF(trim(COALESCE(pay.gateway_order_id, '')), '') IS NOT NULL
      AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
      AND pay.amount_paise > 0
    GROUP BY pay.user_id
  ),
  user_reg_counts AS (
    SELECT user_id, count(*)::int AS cnt
    FROM public.event_registrations WHERE status = 'confirmed' GROUP BY user_id
  ),
  reg_stats AS (
    SELECT
      r.event_id,
      count(*)::int AS registrations,
      count(*) FILTER (WHERE COALESCE(ln.amount_inr, 0) > 0)::int AS paid_regs,
      COALESCE(SUM(
        CASE WHEN COALESCE(ln.amount_inr, 0) > 0
          THEN ln.amount_inr::numeric / GREATEST(COALESCE(urc.cnt, 1), 1)
          ELSE 0
        END
      ), 0)::bigint AS allocated_rev
    FROM public.event_registrations r
    JOIN public.participants p ON p.user_id = r.user_id AND p.deleted_at IS NULL
    LEFT JOIN live_net ln ON ln.user_id = r.user_id
    LEFT JOIN user_reg_counts urc ON urc.user_id = r.user_id
    WHERE r.status = 'confirmed'
    GROUP BY r.event_id
  ),
  team_stats AS (
    SELECT event_slug, count(*)::int AS teams_cnt FROM public.teams WHERE status <> 'disbanded' GROUP BY event_slug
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

  WITH live_net AS (
    SELECT
      pay.user_id,
      COALESCE(ROUND(SUM(
        GREATEST(0, pay.amount_paise - COALESCE((
          SELECT SUM(rf.amount_paise) FROM public.refunds rf WHERE rf.payment_id = pay.id AND rf.status = 'refunded'
        ), 0))
      ) / 100.0)::bigint, 0) AS amount_inr
    FROM public.payments pay
    WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
      AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
      AND NULLIF(trim(COALESCE(pay.gateway_order_id, '')), '') IS NOT NULL
      AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
      AND pay.amount_paise > 0
    GROUP BY pay.user_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'college', sub.college_name,
    'totalUsers', sub.total_users,
    'paidUsers', sub.paid_users,
    'revenue', sub.revenue
  ) ORDER BY sub.total_users DESC, sub.revenue DESC), '[]'::jsonb)
  INTO v_top_colleges
  FROM (
    SELECT
      min(trim(p.college)) AS college_name,
      count(*)::int AS total_users,
      count(*) FILTER (WHERE COALESCE(ln.amount_inr, 0) > 0)::int AS paid_users,
      COALESCE(SUM(COALESCE(ln.amount_inr, 0)), 0)::bigint AS revenue
    FROM public.participants p
    LEFT JOIN live_net ln ON ln.user_id = p.user_id
    WHERE p.deleted_at IS NULL
      AND NOT public.is_staff_or_coordinator_only(p.user_id)
      AND NULLIF(trim(p.college), '') IS NOT NULL
    GROUP BY lower(trim(p.college))
    ORDER BY total_users DESC, revenue DESC
    LIMIT 6
  ) sub;

  SELECT COALESCE(jsonb_agg(c_name ORDER BY c_name ASC), '[]'::jsonb)
  INTO v_distinct_colleges
  FROM (
    SELECT min(trim(college)) AS c_name
    FROM public.participants
    WHERE deleted_at IS NULL
      AND NOT public.is_staff_or_coordinator_only(user_id)
      AND NULLIF(trim(college), '') IS NOT NULL
    GROUP BY lower(trim(college))
    ORDER BY 1 ASC
    LIMIT 300
  ) dc;

  WITH live_net AS (
    SELECT
      pay.user_id,
      COALESCE(ROUND(SUM(
        GREATEST(0, pay.amount_paise - COALESCE((
          SELECT SUM(rf.amount_paise) FROM public.refunds rf WHERE rf.payment_id = pay.id AND rf.status = 'refunded'
        ), 0))
      ) / 100.0)::bigint, 0) AS amount_inr
    FROM public.payments pay
    WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
      AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
      AND NULLIF(trim(COALESCE(pay.gateway_order_id, '')), '') IS NOT NULL
      AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
      AND pay.amount_paise > 0
    GROUP BY pay.user_id
  ),
  user_reg_counts AS (
    SELECT user_id, count(*)::int AS cnt FROM public.event_registrations WHERE status = 'confirmed' GROUP BY user_id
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
      count(*) FILTER (WHERE COALESCE(ln.amount_inr, 0) > 0)::int AS paid_students,
      COALESCE(SUM(
        CASE WHEN COALESCE(ln.amount_inr, 0) > 0
          THEN ln.amount_inr::numeric / GREATEST(COALESCE(urc.cnt, 1), 1)
          ELSE 0
        END
      ), 0)::bigint AS total_paid
    FROM public.event_registrations r
    JOIN public.participants p ON p.user_id = r.user_id AND p.deleted_at IS NULL
    JOIN public.events e ON e.id = r.event_id
    LEFT JOIN live_net ln ON ln.user_id = r.user_id
    LEFT JOIN user_reg_counts urc ON urc.user_id = r.user_id
    WHERE r.status = 'confirmed'
    GROUP BY lower(COALESCE(NULLIF(trim(p.college), ''), 'College not entered')), e.slug, e.title
    ORDER BY total_paid DESC, total_students DESC
    LIMIT 250
  ) m;

  -- Strictly derive paid status ONLY from verified, non-quarantined, captured LIVE ledger payments
  WITH live_net AS (
    SELECT
      pay.user_id,
      COALESCE(ROUND(SUM(
        GREATEST(0, pay.amount_paise - COALESCE((
          SELECT SUM(rf.amount_paise) FROM public.refunds rf WHERE rf.payment_id = pay.id AND rf.status = 'refunded'
        ), 0))
      ) FILTER (
        WHERE pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
          AND NULLIF(trim(COALESCE(pay.gateway_order_id, '')), '') IS NOT NULL
          AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
          AND pay.amount_paise > 0
      ) / 100.0)::bigint, 0) AS amount_inr,
      count(*) FILTER (WHERE pay.status IN ('refunded', 'dispute_lost'))::int AS refunded_cnt
    FROM public.payments pay
    WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
    GROUP BY pay.user_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'user_id', p.user_id,
    'participant_code', p.participant_code,
    'full_name', p.full_name,
    'email', p.email,
    'college', p.college,
    'payment_status', CASE WHEN COALESCE(p.amount_inr, 0) > 0 THEN 'paid' WHEN p.refunded_cnt > 0 THEN 'refunded' ELSE 'pending' END
  )), '[]'::jsonb)
  INTO v_recent_regs
  FROM (
    SELECT pt.user_id, pt.participant_code, pt.full_name, pt.email, pt.college, ln.amount_inr, COALESCE(ln.refunded_cnt, 0) AS refunded_cnt
    FROM public.participants pt
    LEFT JOIN live_net ln ON ln.user_id = pt.user_id
    WHERE pt.deleted_at IS NULL
      AND NOT public.is_staff_or_coordinator_only(pt.user_id)
    ORDER BY pt.created_at DESC
    LIMIT 6
  ) p;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'user_id', tx.user_id,
    'participant_code', tx.participant_code,
    'full_name', tx.full_name,
    'payment_status', CASE WHEN tx.gateway_env = 'live' AND tx.quarantined_at IS NULL AND tx.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won') THEN 'paid' ELSE tx.status END,
    'amount_paid', ROUND(tx.amount_paise / 100.0)::int,
    'razorpay_payment_id', tx.gateway_payment_id,
    'razorpay_order_id', tx.gateway_order_id,
    'paid_at', tx.verified_at,
    'gateway_env', tx.gateway_env,
    'quarantined_at', tx.quarantined_at
  )), '[]'::jsonb)
  INTO v_recent_txns
  FROM (
    SELECT pay.user_id, pt.participant_code, pt.full_name, pay.status, pay.amount_paise,
           pay.gateway_payment_id, pay.gateway_order_id, pay.verified_at, pay.gateway_env, pay.quarantined_at
    FROM public.payments pay
    JOIN public.participants pt ON pt.user_id = pay.user_id AND pt.deleted_at IS NULL
    WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
      AND pay.status IN ('captured', 'partially_refunded', 'refunded', 'disputed')
      AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
    ORDER BY COALESCE(pay.verified_at, pay.created_at) DESC
    LIMIT 6
  ) tx;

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
$function$;

REVOKE ALL ON FUNCTION public.admin_full_analytics_snapshot(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_full_analytics_snapshot(integer) TO service_role;

-- Hot-path covering indexes to speed up login, dashboard, and admin queries
CREATE INDEX IF NOT EXISTS idx_payments_user_env_status
  ON public.payments (user_id, gateway_env, status)
  WHERE quarantined_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_refunds_payment_status
  ON public.refunds (payment_id, status);

CREATE INDEX IF NOT EXISTS idx_event_registrations_user_status
  ON public.event_registrations (user_id, status);

CREATE INDEX IF NOT EXISTS idx_coordinators_user_id
  ON public.coordinators (user_id);

CREATE INDEX IF NOT EXISTS idx_coordinator_events_coord_event
  ON public.coordinator_events (coordinator_id, event_id);

CREATE INDEX IF NOT EXISTS idx_support_queries_unassigned
  ON public.support_queries (status)
  WHERE assigned_to IS NULL;

-- Optimize RLS auth.uid() evaluation once per query instead of per row
DROP POLICY IF EXISTS "read own or admin" ON public.participants;
CREATE POLICY "read own or admin"
  ON public.participants
  FOR SELECT
  TO authenticated
  USING (((user_id = (SELECT auth.uid())) OR has_role((SELECT auth.uid()), 'admin'::app_role)));

DROP POLICY IF EXISTS "regs read" ON public.event_registrations;
CREATE POLICY "regs read"
  ON public.event_registrations
  FOR SELECT
  TO authenticated
  USING ((
    (user_id = (SELECT auth.uid()))
    OR has_role((SELECT auth.uid()), 'admin'::app_role)
    OR ((team_id IS NOT NULL) AND is_team_member(team_id, (SELECT auth.uid())))
  ));
