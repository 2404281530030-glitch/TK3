-- 0036: Separate Hackathon / standalone event track vs Base Pass event inclusions,
-- ledger-derived pass capabilities, and hide coordinator/staff-only rows from Admin Users & Overview.
-- Additive, idempotent migration safe on live data (never touches 0000-0035).

-- ---------------------------------------------------------------------------
-- 1. Events column: included_in_base_pass (true = unlocked by paying Base Pass)
-- ---------------------------------------------------------------------------
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS included_in_base_pass boolean NOT NULL DEFAULT true;

UPDATE public.events
SET included_in_base_pass = false
WHERE slug = 'hackathon'
  AND included_in_base_pass = true;

-- Append included_in_base_pass to events_public without shifting existing column order
CREATE OR REPLACE VIEW public.events_public AS
SELECT
  id,
  slug,
  title,
  department,
  type_label,
  brief,
  description,
  rules,
  is_team,
  min_team,
  max_team,
  starts_at,
  ends_at,
  venue,
  image_url,
  flagship,
  prize,
  fee_amount,
  fee_mode,
  seats_total,
  public.seats_left(id) AS seats_left,
  registration_deadline,
  coordinator_name,
  CASE
    WHEN show_coordinator_contact THEN coordinator_phone
    ELSE NULL::text
  END AS coordinator_phone,
  CASE
    WHEN show_coordinator_contact THEN coordinator_email
    ELSE NULL::text
  END AS coordinator_email,
  sort_order,
  kind,
  instructor_name,
  instructor_bio,
  included_in_base_pass
FROM public.events e
WHERE status = 'published'::text;

GRANT SELECT ON public.events_public TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Shared helper: exclude coordinators & non-participating staff from Users/Overview
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_staff_or_coordinator_only(_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    _user IS NOT NULL AND (
      EXISTS (SELECT 1 FROM public.coordinators c WHERE c.user_id = _user)
      OR EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = _user AND ur.role = 'coordinator'::public.app_role
      )
      OR (
        (
          EXISTS (
            SELECT 1 FROM public.user_roles ur
            WHERE ur.user_id = _user AND ur.role <> 'user'::public.app_role
          )
          OR EXISTS (
            SELECT 1 FROM public.coordinator_duty_attendance cda
            WHERE cda.user_id = _user
          )
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.event_registrations er
          WHERE er.user_id = _user AND er.status <> 'cancelled'
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.payments pay
          WHERE pay.user_id = _user
            AND pay.gateway_env = 'live'
            AND pay.quarantined_at IS NULL
            AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
            AND NULLIF(trim(COALESCE(pay.gateway_order_id, '')), '') IS NOT NULL
            AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
            AND pay.amount_paise > 0
        )
      )
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.is_staff_or_coordinator_only(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_staff_or_coordinator_only(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Ledger-derived pass vs standalone event capabilities
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_participant_pass_capabilities(_user uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH live_pays AS (
    SELECT pay.id, pay.checkout_id
    FROM public.payments pay
    WHERE _user IS NOT NULL
      AND pay.user_id = _user
      AND pay.gateway_env = 'live'
      AND pay.quarantined_at IS NULL
      AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
      AND NULLIF(trim(COALESCE(pay.gateway_order_id, '')), '') IS NOT NULL
      AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
      AND pay.amount_paise > 0
      AND upper(pay.currency) = 'INR'
  ),
  paid_events AS (
    SELECT DISTINCT e.id AS event_id, e.slug AS event_slug
    FROM public.events e
    WHERE e.id IN (
      SELECT ci.event_id
      FROM live_pays lp
      JOIN public.checkout_items ci ON ci.checkout_id = lp.checkout_id
      WHERE ci.item_type = 'event_fee' AND ci.event_id IS NOT NULL
      UNION
      SELECT er.event_id
      FROM public.event_registrations er
      JOIN live_pays lp ON lp.id = er.payment_id
      WHERE er.user_id = _user AND er.status = 'confirmed'
    )
  )
  SELECT jsonb_build_object(
    'hasBasePass', EXISTS (
      SELECT 1
      FROM live_pays lp
      WHERE lp.checkout_id IS NULL
         OR EXISTS (
           SELECT 1 FROM public.checkout_items ci
           WHERE ci.checkout_id = lp.checkout_id AND ci.item_type = 'pass'
         )
    ),
    'paidEventIds', COALESCE((SELECT jsonb_agg(pe.event_id::text ORDER BY pe.event_slug) FROM paid_events pe), '[]'::jsonb),
    'paidEventSlugs', COALESCE((SELECT jsonb_agg(pe.event_slug ORDER BY pe.event_slug) FROM paid_events pe), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.get_participant_pass_capabilities(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_participant_pass_capabilities(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.get_my_pass_capabilities()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.get_participant_pass_capabilities((SELECT auth.uid()));
$$;

REVOKE ALL ON FUNCTION public.get_my_pass_capabilities() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_pass_capabilities() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Update compute_checkout & create_checkout_with_coupon for optional Base Pass
--    (supports standalone Hackathon checkout without charging Base Pass fee)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.compute_checkout(uuid, uuid[]);
CREATE FUNCTION public.compute_checkout(
  _user uuid,
  _event_ids uuid[],
  _include_base_pass boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_event_ids uuid[];
  v_p record;
  v_s record;
  v_caps jsonb;
  v_has_base_pass boolean := false;
  v_pass_paise int := 0;
  v_events_paise int := 0;
  v_items jsonb := '[]'::jsonb;
  ev record;
  v_tm_id uuid;
  v_ev_fee_paise int;
  v_team_already_covered boolean;
BEGIN
  IF _user IS NULL THEN
    RAISE EXCEPTION 'Invalid user';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT eid ORDER BY eid), ARRAY[]::uuid[])
  INTO v_event_ids
  FROM unnest(COALESCE(_event_ids, ARRAY[]::uuid[])) AS eid
  WHERE eid IS NOT NULL;

  SELECT user_id, payment_status, profile_completed INTO v_p
  FROM public.participants WHERE user_id = _user;
  IF NOT FOUND THEN RAISE EXCEPTION 'Participant not found'; END IF;

  SELECT fee_amount, max_events, registrations_open, event_name INTO v_s
  FROM public.settings WHERE id = 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Settings missing'; END IF;

  v_caps := public.get_participant_pass_capabilities(_user);
  v_has_base_pass := COALESCE((v_caps->>'hasBasePass')::boolean, false);

  IF COALESCE(_include_base_pass, true) AND NOT v_has_base_pass THEN
    v_pass_paise := GREATEST(0, COALESCE(v_s.fee_amount, 0)) * 100;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'itemType', 'pass',
      'eventId', NULL,
      'teamId', NULL,
      'title', COALESCE(NULLIF(v_s.event_name, ''), 'Festival') || ' Base Pass',
      'amountPaise', v_pass_paise,
      'feeMode', 'pass'
    ));
  END IF;

  IF NOT COALESCE(_include_base_pass, true) AND COALESCE(array_length(v_event_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Select an event or include the Base Pass';
  END IF;

  FOR ev IN
    SELECT e.id, e.slug, e.title, e.fee_amount, e.fee_mode, e.is_team, e.status, e.registration_deadline, e.included_in_base_pass
    FROM public.events e
    WHERE e.id = ANY(v_event_ids)
    ORDER BY e.id
  LOOP
    IF NOT ev.included_in_base_pass AND COALESCE(ev.fee_amount, 0) <= 0 THEN
      RAISE EXCEPTION 'Registration fee for "%" is not configured yet', ev.title;
    END IF;

    v_ev_fee_paise := GREATEST(0, COALESCE(ev.fee_amount, 0)) * 100;
    v_tm_id := NULL;

    IF ev.is_team THEN
      SELECT r.team_id INTO v_tm_id
      FROM public.event_registrations r
      WHERE r.user_id = _user AND r.event_id = ev.id AND r.status <> 'cancelled'
      LIMIT 1;
    END IF;

    IF ev.fee_mode = 'per_team' AND ev.is_team AND v_tm_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1 FROM public.teams t WHERE t.id = v_tm_id AND t.leader_id <> _user
      ) OR EXISTS (
        SELECT 1 FROM public.checkout_items ci
        JOIN public.checkouts c ON c.id = ci.checkout_id
        WHERE ci.team_id = v_tm_id AND ci.event_id = ev.id
          AND c.status IN ('open', 'pending_payment', 'paid')
          AND (c.status = 'paid' OR c.expires_at > now())
      ) INTO v_team_already_covered;
      IF COALESCE(v_team_already_covered, false) THEN
        v_ev_fee_paise := 0;
      END IF;
    END IF;

    v_events_paise := v_events_paise + v_ev_fee_paise;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'itemType', 'event_fee',
      'eventId', ev.id,
      'slug', ev.slug,
      'teamId', v_tm_id,
      'title', ev.title,
      'amountPaise', v_ev_fee_paise,
      'feeMode', ev.fee_mode
    ));
  END LOOP;

  RETURN jsonb_build_object(
    'currency', 'INR',
    'passFeePaise', v_pass_paise,
    'eventsFeePaise', v_events_paise,
    'totalPaise', v_pass_paise + v_events_paise,
    'items', v_items
  );
END
$$;

REVOKE ALL ON FUNCTION public.compute_checkout(uuid, uuid[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_checkout(uuid, uuid[], boolean) TO service_role;

DROP FUNCTION IF EXISTS public.create_checkout_with_coupon(uuid, uuid[], text, text, integer);
CREATE FUNCTION public.create_checkout_with_coupon(
  _user uuid,
  _event_ids uuid[],
  _coupon_code text,
  _idempotency_key text,
  _hold_minutes integer DEFAULT 15,
  _include_base_pass boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_event_ids uuid[];
  v_key text;
  v_code text;
  v_existing record;
  v_s record;
  v_p record;
  v_caps jsonb;
  v_has_base_pass boolean := false;
  ev record;
  v_existing_base_regs int;
  v_active_held_base_events int;
  v_requested_base_events int := 0;
  v_pass_paise int;
  v_events_paise int;
  v_gross_paise int;
  v_discount_paise int := 0;
  v_total_paise int;
  v_coupon public.coupons%ROWTYPE;
  v_coupon_id uuid := NULL;
  v_breakdown jsonb;
  v_item jsonb;
  v_checkout_id uuid;
  v_expires_at timestamptz;
BEGIN
  IF _user IS NULL THEN RAISE EXCEPTION 'Invalid user'; END IF;
  v_key := trim(COALESCE(_idempotency_key, ''));
  IF char_length(v_key) < 4 OR char_length(v_key) > 120 OR public.has_unsafe_text_chars(v_key, false) THEN
    RAISE EXCEPTION 'Valid idempotency key required';
  END IF;
  IF _hold_minutes < 1 OR _hold_minutes > 60 THEN
    RAISE EXCEPTION 'Hold minutes must be between 1 and 60';
  END IF;

  SELECT * INTO v_existing
  FROM public.checkouts
  WHERE user_id = _user AND idempotency_key = v_key;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'checkoutId', v_existing.id,
      'status', v_existing.status,
      'currency', v_existing.currency,
      'passFeePaise', v_existing.pass_fee_paise,
      'eventsFeePaise', v_existing.events_fee_paise,
      'discountPaise', v_existing.discount_paise,
      'totalPaise', v_existing.total_paise,
      'expiresAt', v_existing.expires_at,
      'reused', true
    );
  END IF;

  SELECT COALESCE(array_agg(DISTINCT eid ORDER BY eid), ARRAY[]::uuid[])
  INTO v_event_ids
  FROM unnest(COALESCE(_event_ids, ARRAY[]::uuid[])) AS eid
  WHERE eid IS NOT NULL;

  FOR ev IN
    SELECT e.id, e.slug, e.title, e.status, e.seats_total, e.registration_deadline, e.included_in_base_pass, e.fee_amount
    FROM public.events e
    WHERE e.id = ANY(v_event_ids)
    ORDER BY e.id
    FOR UPDATE
  LOOP
    IF ev.status <> 'published' THEN
      RAISE EXCEPTION 'Event "%" is not published', ev.slug;
    END IF;
    IF ev.registration_deadline IS NOT NULL AND now() >= ev.registration_deadline THEN
      RAISE EXCEPTION 'Registration deadline passed for "%"', ev.slug;
    END IF;
    IF NOT COALESCE(_include_base_pass, true) AND ev.included_in_base_pass THEN
      RAISE EXCEPTION 'Event "%" is included under the Base Pass track', ev.title;
    END IF;
    IF NOT ev.included_in_base_pass AND COALESCE(ev.fee_amount, 0) <= 0 THEN
      RAISE EXCEPTION 'Registration fee for "%" is not configured yet', ev.title;
    END IF;
    IF ev.included_in_base_pass THEN
      v_requested_base_events := v_requested_base_events + 1;
    END IF;
  END LOOP;

  IF COALESCE(array_length(v_event_ids, 1), 0) <> (
    SELECT count(*)::int FROM public.events WHERE id = ANY(v_event_ids)
  ) THEN
    RAISE EXCEPTION 'One or more requested events do not exist';
  END IF;

  SELECT fee_amount, max_events, registrations_open INTO v_s FROM public.settings WHERE id = 1;
  IF NOT FOUND OR NOT COALESCE(v_s.registrations_open, false) THEN
    RAISE EXCEPTION 'Registrations are closed';
  END IF;

  SELECT user_id, profile_completed, payment_status, is_blocked, deleted_at
  INTO v_p
  FROM public.participants
  WHERE user_id = _user
  FOR UPDATE;

  IF NOT FOUND OR COALESCE(v_p.is_blocked, false) OR v_p.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Account is unavailable for checkout';
  END IF;
  IF NOT COALESCE(v_p.profile_completed, false) THEN
    RAISE EXCEPTION 'Complete your profile first';
  END IF;

  v_caps := public.get_participant_pass_capabilities(_user);
  v_has_base_pass := COALESCE((v_caps->>'hasBasePass')::boolean, false);

  IF COALESCE(_include_base_pass, true) AND v_has_base_pass AND COALESCE(array_length(v_event_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Base Pass is already paid and no additional events were selected';
  END IF;

  IF NOT COALESCE(_include_base_pass, true) AND COALESCE(array_length(v_event_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Select a standalone event or include the Base Pass';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.checkout_items ci
    JOIN public.checkouts c ON c.id = ci.checkout_id
    WHERE c.user_id = _user
      AND c.status IN ('open', 'pending_payment')
      AND c.expires_at > now()
      AND ci.event_id = ANY(v_event_ids)
  ) THEN
    RAISE EXCEPTION 'An active checkout already holds one or more selected events';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.event_registrations r
    WHERE r.user_id = _user AND r.event_id = ANY(v_event_ids) AND r.status <> 'cancelled'
  ) THEN
    RAISE EXCEPTION 'Already registered for one or more selected events';
  END IF;

  -- Base Pass event slot limit only counts Base Pass events (never standalone Hackathon)
  IF v_requested_base_events > 0 THEN
    SELECT count(*)::int INTO v_existing_base_regs
    FROM public.event_registrations r
    JOIN public.events e ON e.id = r.event_id
    WHERE r.user_id = _user
      AND r.status <> 'cancelled'
      AND e.included_in_base_pass = true;

    SELECT count(DISTINCT ci.event_id)::int INTO v_active_held_base_events
    FROM public.checkout_items ci
    JOIN public.checkouts c ON c.id = ci.checkout_id
    JOIN public.events e ON e.id = ci.event_id
    WHERE c.user_id = _user
      AND c.status IN ('open', 'pending_payment')
      AND c.expires_at > now()
      AND ci.event_id IS NOT NULL
      AND e.included_in_base_pass = true;

    IF (v_existing_base_regs + v_active_held_base_events + v_requested_base_events) > v_s.max_events THEN
      RAISE EXCEPTION 'Selection exceeds max_events limit of %', v_s.max_events;
    END IF;
  END IF;

  FOR ev IN
    SELECT e.id, e.slug, e.seats_total
    FROM public.events e
    WHERE e.id = ANY(v_event_ids) AND e.seats_total IS NOT NULL
    ORDER BY e.id
  LOOP
    IF COALESCE(public.seats_left(ev.id), 0) <= 0 THEN
      RAISE EXCEPTION 'Event "%" is full', ev.slug;
    END IF;
  END LOOP;

  v_breakdown := public.compute_checkout(_user, v_event_ids, COALESCE(_include_base_pass, true));
  v_pass_paise := (v_breakdown->>'passFeePaise')::int;
  v_events_paise := (v_breakdown->>'eventsFeePaise')::int;
  v_gross_paise := v_pass_paise + v_events_paise;

  v_code := upper(trim(COALESCE(_coupon_code, '')));
  IF v_code <> '' THEN
    PERFORM public.check_rate_limit('coupon_apply:' || _user::text, 10, 600);

    SELECT * INTO v_coupon
    FROM public.coupons
    WHERE code = v_code
    FOR UPDATE;

    IF NOT FOUND OR NOT v_coupon.is_active THEN
      RAISE EXCEPTION 'Coupon code is invalid or inactive';
    END IF;
    IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at <= now() THEN
      RAISE EXCEPTION 'Coupon has expired';
    END IF;
    IF v_gross_paise < v_coupon.min_order_paise THEN
      RAISE EXCEPTION 'Order total does not meet minimum coupon requirement';
    END IF;
    IF v_coupon.max_uses IS NOT NULL AND v_coupon.used_count >= v_coupon.max_uses THEN
      RAISE EXCEPTION 'Coupon usage limit reached';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.coupon_redemptions cr
      WHERE cr.coupon_id = v_coupon.id AND cr.user_id = _user AND cr.status <> 'released'
    ) THEN
      RAISE EXCEPTION 'You have already redeemed this coupon';
    END IF;

    IF v_coupon.discount_type = 'percentage' THEN
      v_discount_paise := floor((v_gross_paise::numeric * v_coupon.discount_value) / 100)::int;
      IF v_coupon.max_discount_paise IS NOT NULL THEN
        v_discount_paise := LEAST(v_discount_paise, v_coupon.max_discount_paise);
      END IF;
    ELSE
      v_discount_paise := v_coupon.discount_value;
    END IF;

    v_discount_paise := GREATEST(0, LEAST(v_discount_paise, v_gross_paise));
    v_total_paise := v_gross_paise - v_discount_paise;

    IF v_gross_paise >= 100 AND v_total_paise < 100 AND NOT v_coupon.allow_zero_total THEN
      RAISE EXCEPTION 'Coupon discount cannot reduce payable total below minimum ₹1';
    END IF;

    v_coupon_id := v_coupon.id;
  ELSE
    v_total_paise := v_gross_paise;
  END IF;

  v_expires_at := now() + make_interval(mins => _hold_minutes);

  INSERT INTO public.checkouts (
    user_id, status, idempotency_key, currency,
    pass_fee_paise, events_fee_paise, coupon_id, discount_paise, total_paise, expires_at
  ) VALUES (
    _user, 'open', v_key, 'INR',
    v_pass_paise, v_events_paise, v_coupon_id, v_discount_paise, v_total_paise, v_expires_at
  )
  RETURNING id INTO v_checkout_id;

  IF v_coupon_id IS NOT NULL THEN
    UPDATE public.coupons SET used_count = used_count + 1 WHERE id = v_coupon_id;
    INSERT INTO public.coupon_redemptions (coupon_id, user_id, checkout_id, discount_paise, status)
    VALUES (v_coupon_id, _user, v_checkout_id, v_discount_paise, 'reserved');
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_breakdown->'items') LOOP
    INSERT INTO public.checkout_items (
      checkout_id, item_type, event_id, team_id, title_snapshot, amount_paise
    ) VALUES (
      v_checkout_id,
      v_item->>'itemType',
      NULLIF(v_item->>'eventId', '')::uuid,
      NULLIF(v_item->>'teamId', '')::uuid,
      left(v_item->>'title', 120),
      (v_item->>'amountPaise')::int
    );
  END LOOP;

  RETURN jsonb_build_object(
    'checkoutId', v_checkout_id,
    'status', 'open',
    'currency', 'INR',
    'passFeePaise', v_pass_paise,
    'eventsFeePaise', v_events_paise,
    'discountPaise', v_discount_paise,
    'totalPaise', v_total_paise,
    'expiresAt', v_expires_at,
    'items', v_breakdown->'items',
    'reused', false
  );
END
$$;

REVOKE ALL ON FUNCTION public.create_checkout_with_coupon(uuid, uuid[], text, text, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_checkout_with_coupon(uuid, uuid[], text, text, integer, boolean) TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Ensure record_verified_payment always recomputes ledger & issues QR for
--    standalone Hackathon-only payments as well as Base Pass payments
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_verified_payment(
  _gateway_order_id text,
  _gateway_payment_id text,
  _amount_paise integer,
  _currency text,
  _method text DEFAULT 'razorpay'::text,
  _source text DEFAULT 'verify'::text,
  _gateway_env text DEFAULT 'live'::text,
  _gateway_key_prefix text DEFAULT NULL::text,
  _ledger_seal text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_meta record;
  v_pay record;
  v_c record;
  v_p record;
  v_item record;
  v_ev record;
  v_seat_cnt int;
  v_reg_ids uuid[] := ARRAY[]::uuid[];
  v_new_reg_id uuid;
  v_overbooked_slug text := NULL;
  v_env text := lower(trim(COALESCE(_gateway_env, 'live')));
  v_prefix text := NULLIF(left(trim(COALESCE(_gateway_key_prefix, '')), 32), '');
  v_seal text := NULLIF(trim(COALESCE(_ledger_seal, '')), '');
  v_pay_id_clean text := NULLIF(trim(COALESCE(_gateway_payment_id, '')), '');
BEGIN
  IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin')
     AND COALESCE(current_setting('role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: verified payment settlement requires server privilege';
  END IF;

  IF _source NOT IN ('verify', 'webhook', 'reconcile') THEN
    RAISE EXCEPTION 'Invalid finalization source';
  END IF;

  IF v_env NOT IN ('live', 'test') THEN
    RAISE EXCEPTION 'Invalid gateway_env value';
  END IF;

  IF v_pay_id_clean IS NULL THEN
    RAISE EXCEPTION 'Verified gateway_payment_id is required';
  END IF;

  SELECT p.id AS pay_id, p.checkout_id, p.user_id, p.status, p.gateway_env, p.quarantined_at
  INTO v_meta
  FROM public.payments p
  WHERE p.gateway_order_id = trim(COALESCE(_gateway_order_id, ''));

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment order not found';
  END IF;

  IF v_meta.status = 'captured' THEN
    SELECT COALESCE(array_agg(id ORDER BY created_at), ARRAY[]::uuid[]) INTO v_reg_ids
    FROM public.event_registrations WHERE payment_id = v_meta.pay_id;
    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'status', 'captured',
      'gatewayEnv', v_meta.gateway_env,
      'paymentId', v_meta.pay_id,
      'checkoutId', v_meta.checkout_id,
      'registrationIds', v_reg_ids
    );
  END IF;

  PERFORM 1 FROM public.events e
  WHERE e.id IN (SELECT ci.event_id FROM public.checkout_items ci WHERE ci.checkout_id = v_meta.checkout_id AND ci.event_id IS NOT NULL)
  ORDER BY e.id
  FOR UPDATE;

  SELECT user_id, is_blocked, deleted_at INTO v_p
  FROM public.participants WHERE user_id = v_meta.user_id FOR UPDATE;
  SELECT * INTO v_c FROM public.checkouts WHERE id = v_meta.checkout_id FOR UPDATE;
  SELECT * INTO v_pay FROM public.payments WHERE id = v_meta.pay_id FOR UPDATE;

  IF v_pay.status = 'captured' THEN
    SELECT COALESCE(array_agg(id ORDER BY created_at), ARRAY[]::uuid[]) INTO v_reg_ids
    FROM public.event_registrations WHERE payment_id = v_pay.id;
    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'status', 'captured',
      'gatewayEnv', v_pay.gateway_env,
      'paymentId', v_pay.id,
      'checkoutId', v_c.id,
      'registrationIds', v_reg_ids
    );
  END IF;

  IF v_pay.status = 'cancelled' AND v_c.status <> 'expired' THEN
    RETURN jsonb_build_object('ok', false, 'idempotent', false, 'status', 'cancelled', 'reason', 'payment_cancelled', 'paymentId', v_pay.id);
  END IF;

  IF _amount_paise IS NULL OR _amount_paise <= 0 OR _amount_paise IS DISTINCT FROM v_c.total_paise OR upper(COALESCE(_currency, '')) IS DISTINCT FROM upper(v_c.currency) THEN
    UPDATE public.payments
    SET status = 'verification_pending',
        gateway_payment_id = COALESCE(gateway_payment_id, v_pay_id_clean),
        method = COALESCE(method, _method),
        source = _source,
        last_event_at = now(),
        mismatch_note = format('Expected %s %s but gateway captured %s %s', v_c.total_paise, v_c.currency, _amount_paise, _currency)
    WHERE id = v_pay.id;

    RETURN jsonb_build_object('ok', false, 'idempotent', false, 'status', 'verification_pending', 'reason', 'amount_or_currency_mismatch', 'paymentId', v_pay.id);
  END IF;

  IF v_p IS NULL OR COALESCE(v_p.is_blocked, false) OR v_p.deleted_at IS NOT NULL THEN
    UPDATE public.payments
    SET status = 'verification_pending',
        gateway_payment_id = COALESCE(gateway_payment_id, v_pay_id_clean),
        method = COALESCE(method, _method),
        source = _source,
        last_event_at = now(),
        mismatch_note = 'account_blocked_or_deleted'
    WHERE id = v_pay.id;

    RETURN jsonb_build_object('ok', false, 'idempotent', false, 'status', 'verification_pending', 'reason', 'account_unavailable', 'paymentId', v_pay.id);
  END IF;

  FOR v_ev IN
    SELECT e.id, e.slug, e.seats_total
    FROM public.checkout_items ci
    JOIN public.events e ON e.id = ci.event_id
    WHERE ci.checkout_id = v_c.id AND ci.item_type = 'event_fee' AND e.seats_total IS NOT NULL
    ORDER BY e.id
  LOOP
    SELECT count(*)::int INTO v_seat_cnt
    FROM public.event_registrations r
    WHERE r.event_id = v_ev.id AND r.status = 'confirmed';
    IF v_seat_cnt >= v_ev.seats_total THEN
      v_overbooked_slug := v_ev.slug;
      EXIT;
    END IF;
  END LOOP;

  IF v_overbooked_slug IS NOT NULL THEN
    UPDATE public.checkouts SET status = 'expired' WHERE id = v_c.id AND status IN ('open', 'pending_payment');
    UPDATE public.payments
    SET status = 'verification_pending',
        gateway_payment_id = COALESCE(gateway_payment_id, v_pay_id_clean),
        method = COALESCE(method, _method),
        source = _source,
        last_event_at = now(),
        mismatch_note = 'seat_unavailable:' || v_overbooked_slug
    WHERE id = v_pay.id;

    RETURN jsonb_build_object('ok', false, 'idempotent', false, 'status', 'verification_pending', 'reason', 'seat_unavailable', 'eventSlug', v_overbooked_slug, 'paymentId', v_pay.id);
  END IF;

  IF v_pay.gateway_env IS DISTINCT FROM v_env THEN
    PERFORM set_config('app.ledger_admin_override', 'on', true);
  END IF;

  UPDATE public.payments
  SET status = 'captured',
      gateway_payment_id = v_pay_id_clean,
      gateway_env = v_env,
      gateway_key_prefix = COALESCE(v_prefix, gateway_key_prefix),
      ledger_seal = COALESCE(v_seal, ledger_seal),
      sealed_at = CASE WHEN v_seal IS NOT NULL THEN COALESCE(sealed_at, now()) ELSE sealed_at END,
      method = COALESCE(NULLIF(trim(_method), ''), method),
      source = _source,
      last_event_at = now(),
      verified_at = now()
  WHERE id = v_pay.id;

  IF v_pay.gateway_env IS DISTINCT FROM v_env THEN
    PERFORM set_config('app.ledger_admin_override', '', true);
  END IF;

  UPDATE public.checkouts
  SET status = 'paid',
      paid_at = COALESCE(paid_at, now())
  WHERE id = v_c.id;

  IF v_c.coupon_id IS NOT NULL THEN
    UPDATE public.coupon_redemptions
    SET status = 'redeemed'
    WHERE checkout_id = v_c.id AND coupon_id = v_c.coupon_id AND status = 'reserved';
  END IF;

  FOR v_item IN SELECT * FROM public.checkout_items WHERE checkout_id = v_c.id ORDER BY item_type, created_at LOOP
    IF v_item.item_type = 'event_fee' AND v_item.event_id IS NOT NULL AND v_env = 'live' THEN
      INSERT INTO public.event_registrations (
        user_id, event_id, event_slug, team_id, status,
        event_title_snapshot, fee_paise_snapshot, checkout_id, payment_id, created_by
      ) VALUES (
        v_c.user_id, v_item.event_id, (SELECT slug FROM public.events WHERE id = v_item.event_id),
        v_item.team_id, 'confirmed',
        v_item.title_snapshot, v_item.amount_paise, v_c.id, v_pay.id, v_c.user_id
      )
      ON CONFLICT (user_id, event_id) WHERE status <> 'cancelled'
      DO UPDATE SET checkout_id = COALESCE(public.event_registrations.checkout_id, EXCLUDED.checkout_id),
                    payment_id = COALESCE(public.event_registrations.payment_id, EXCLUDED.payment_id)
      RETURNING id INTO v_new_reg_id;
      v_reg_ids := array_append(v_reg_ids, v_new_reg_id);
    END IF;
  END LOOP;

  IF v_env = 'live' THEN
    PERFORM public.recompute_participant_payment_from_ledger(v_c.user_id);
    PERFORM public.ensure_participant_qr_key(v_c.user_id);
    PERFORM public.enqueue_payment_confirmation_notification(v_pay.id);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'status', 'captured',
    'gatewayEnv', v_env,
    'paymentId', v_pay.id,
    'checkoutId', v_c.id,
    'registrationIds', v_reg_ids
  );
END
$function$;

REVOKE ALL ON FUNCTION public.record_verified_payment(text, text, integer, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_verified_payment(text, text, integer, text, text, text, text, text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 6. Enforce Base Pass vs Standalone Event (Hackathon) in check_can_join
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_can_join(_user uuid, _event text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  ev record;
  s record;
  p_rec record;
  v_caps jsonb;
  v_has_base_pass boolean := false;
  v_event_paid boolean := false;
  v_base_cnt int;
  v_seats_left int;
BEGIN
  IF _event IS NULL
     OR char_length(_event) NOT BETWEEN 2 AND 60
     OR _event !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'Invalid event identifier';
  END IF;

  SELECT id, slug, title, status, seats_total, registration_deadline, included_in_base_pass, fee_amount, fee_mode, is_team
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

  IF EXISTS (
    SELECT 1 FROM public.event_registrations r
    WHERE r.user_id = _user AND r.event_id = ev.id AND r.status <> 'cancelled'
  ) THEN
    RAISE EXCEPTION 'Already registered for this event';
  END IF;

  v_caps := public.get_participant_pass_capabilities(_user);
  v_has_base_pass := COALESCE((v_caps->>'hasBasePass')::boolean, false);
  v_event_paid := COALESCE((v_caps->'paidEventIds') @> jsonb_build_array(ev.id::text), false);

  IF NOT ev.included_in_base_pass THEN
    -- Standalone event (e.g. Hackathon): never unlocked by Base Pass alone
    IF NOT v_event_paid AND ev.is_team AND ev.fee_mode = 'per_team' THEN
      SELECT (
        EXISTS (
          SELECT 1
          FROM public.team_invites ti
          JOIN public.teams t ON t.id = ti.team_id
          JOIN public.event_registrations lr
            ON lr.team_id = t.id
           AND lr.user_id = t.leader_id
           AND lr.event_id = ev.id
           AND lr.status = 'confirmed'
          JOIN public.payments pay ON pay.id = lr.payment_id
          WHERE ti.invitee_id = _user
            AND ti.status = 'pending'
            AND t.event_slug = ev.slug
            AND pay.gateway_env = 'live'
            AND pay.quarantined_at IS NULL
            AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
        )
        OR EXISTS (
          SELECT 1
          FROM public.team_invites ti
          JOIN public.teams t ON t.id = ti.team_id
          JOIN public.checkout_items ci ON ci.team_id = t.id AND ci.event_id = ev.id
          JOIN public.payments pay ON pay.checkout_id = ci.checkout_id
          WHERE ti.invitee_id = _user
            AND ti.status = 'pending'
            AND t.event_slug = ev.slug
            AND pay.gateway_env = 'live'
            AND pay.quarantined_at IS NULL
            AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
        )
      ) INTO v_event_paid;
    END IF;

    IF NOT v_event_paid THEN
      RAISE EXCEPTION '% requires its own standalone registration payment. Complete checkout in your dashboard first.', ev.title;
    END IF;
  ELSE
    -- Base Pass track: requires Base Pass and stays within max_events (standalone events do not use slots)
    IF NOT v_has_base_pass THEN
      RAISE EXCEPTION 'Base Festival Pass payment required to participate in %.', ev.title;
    END IF;

    SELECT count(*)::int INTO v_base_cnt
    FROM public.event_registrations r
    JOIN public.events e ON e.id = r.event_id
    WHERE r.user_id = _user
      AND r.status <> 'cancelled'
      AND e.included_in_base_pass = true;

    IF v_base_cnt >= s.max_events THEN
      RAISE EXCEPTION 'You can join at most % Base Pass events', s.max_events;
    END IF;
  END IF;

  IF ev.seats_total IS NOT NULL AND current_setting('app.seat_claimed_event_id', true) IS DISTINCT FROM ev.id::text THEN
    v_seats_left := public.seats_left(ev.id);
    IF COALESCE(v_seats_left, 0) <= 0 THEN
      RAISE EXCEPTION 'Event is full';
    END IF;
  END IF;
END
$function$;

REVOKE ALL ON FUNCTION public.check_can_join(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_can_join(uuid, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 7. Flag coordinator/staff-only rows in admin ledger summaries & filter Overview analytics
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.admin_list_participant_ledger_summaries();
CREATE FUNCTION public.admin_list_participant_ledger_summaries()
RETURNS TABLE(
  user_id uuid,
  effective_payment_status text,
  effective_amount_paid integer,
  live_order_id text,
  live_payment_id text,
  live_paid_at timestamp with time zone,
  test_captured_paise bigint,
  quarantined_count integer,
  is_staff_or_coordinator boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH agg AS (
    SELECT
      pay.user_id,
      count(*) FILTER (
        WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
          AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
          AND NULLIF(trim(COALESCE(pay.gateway_order_id, '')), '') IS NOT NULL
          AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
          AND pay.amount_paise > 0
      )::int AS live_cnt,
      count(*) FILTER (
        WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
          AND pay.status IN ('refunded', 'dispute_lost')
      )::int AS live_ref_cnt,
      COALESCE(SUM(
        GREATEST(0, pay.amount_paise - COALESCE((
          SELECT SUM(rf.amount_paise) FROM public.refunds rf WHERE rf.payment_id = pay.id AND rf.status = 'refunded'
        ), 0))
      ) FILTER (
        WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
          AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
          AND pay.gateway_payment_id IS NOT NULL AND pay.amount_paise > 0
      ), 0)::bigint AS live_net_paise,
      (array_agg(pay.gateway_order_id ORDER BY COALESCE(pay.verified_at, pay.created_at) DESC, pay.id DESC)
        FILTER (
          WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
            AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
            AND pay.gateway_payment_id IS NOT NULL
        ))[1] AS latest_order_id,
      (array_agg(pay.gateway_payment_id ORDER BY COALESCE(pay.verified_at, pay.created_at) DESC, pay.id DESC)
        FILTER (
          WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
            AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
            AND pay.gateway_payment_id IS NOT NULL
        ))[1] AS latest_payment_id,
      max(COALESCE(pay.verified_at, pay.created_at)) FILTER (
        WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
          AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
          AND pay.gateway_payment_id IS NOT NULL
      ) AS latest_paid_at,
      COALESCE(SUM(pay.amount_paise) FILTER (
        WHERE pay.gateway_env = 'test' AND pay.quarantined_at IS NULL AND pay.status IN ('captured', 'partially_refunded')
      ), 0)::bigint AS test_paise,
      count(*) FILTER (WHERE pay.quarantined_at IS NOT NULL)::int AS quarantined_cnt
    FROM public.payments pay
    GROUP BY pay.user_id
  )
  SELECT
    pt.user_id,
    CASE
      WHEN COALESCE(a.live_cnt, 0) > 0 AND COALESCE(a.live_net_paise, 0) > 0 THEN 'paid'
      WHEN COALESCE(a.live_ref_cnt, 0) > 0 THEN 'refunded'
      ELSE 'pending'
    END AS effective_payment_status,
    COALESCE(ROUND(COALESCE(a.live_net_paise, 0) / 100.0)::int, 0) AS effective_amount_paid,
    a.latest_order_id AS live_order_id,
    a.latest_payment_id AS live_payment_id,
    a.latest_paid_at AS live_paid_at,
    COALESCE(a.test_paise, 0) AS test_captured_paise,
    COALESCE(a.quarantined_cnt, 0) AS quarantined_count,
    public.is_staff_or_coordinator_only(pt.user_id) AS is_staff_or_coordinator
  FROM public.participants pt
  LEFT JOIN agg a ON a.user_id = pt.user_id
  WHERE pt.deleted_at IS NULL;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_participant_ledger_summaries() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_participant_ledger_summaries() TO service_role;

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
      AND pay.gateway_payment_id IS NOT NULL AND pay.amount_paise > 0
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
      AND pay.gateway_payment_id IS NOT NULL AND pay.amount_paise > 0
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
      AND pay.gateway_payment_id IS NOT NULL AND pay.amount_paise > 0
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

  WITH live_net AS (
    SELECT
      pay.user_id,
      COALESCE(ROUND(SUM(
        GREATEST(0, pay.amount_paise - COALESCE((
          SELECT SUM(rf.amount_paise) FROM public.refunds rf WHERE rf.payment_id = pay.id AND rf.status = 'refunded'
        ), 0))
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
