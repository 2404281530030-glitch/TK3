-- Phase 4: Checkout, active seat holds, Razorpay payments, webhook events, refunds, and legacy sync
-- Canonical Lock Order: events (by id) -> participants -> teams -> checkouts -> payments -> event_registrations -> meal_tokens

-- ---------------------------------------------------------------------------
-- 1. Money tables & strict constraints
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.checkouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending_payment', 'paid', 'expired', 'cancelled')),
  idempotency_key text NOT NULL CHECK (
    char_length(trim(idempotency_key)) BETWEEN 4 AND 120
    AND NOT public.has_unsafe_text_chars(idempotency_key, false)
  ),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  pass_fee_paise int NOT NULL DEFAULT 0 CHECK (pass_fee_paise >= 0),
  events_fee_paise int NOT NULL DEFAULT 0 CHECK (events_fee_paise >= 0),
  total_paise int NOT NULL CHECK (total_paise = pass_fee_paise + events_fee_paise AND total_paise >= 0),
  expires_at timestamptz NOT NULL,
  paid_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1,
  UNIQUE (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_checkouts_user_status_exp ON public.checkouts (user_id, status, expires_at DESC);
CREATE INDEX IF NOT EXISTS idx_checkouts_active_holds ON public.checkouts (expires_at)
  WHERE status IN ('open', 'pending_payment');

DROP TRIGGER IF EXISTS trg_checkouts_version ON public.checkouts;
CREATE TRIGGER trg_checkouts_version
  BEFORE UPDATE ON public.checkouts
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

REVOKE ALL ON TABLE public.checkouts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.checkouts TO authenticated;
GRANT ALL ON TABLE public.checkouts TO service_role;
ALTER TABLE public.checkouts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "checkouts read own or payments_view" ON public.checkouts;
CREATE POLICY "checkouts read own or payments_view"
  ON public.checkouts
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.has_permission('payments.view')));

CREATE TABLE IF NOT EXISTS public.checkout_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_id uuid NOT NULL REFERENCES public.checkouts(id) ON DELETE CASCADE,
  item_type text NOT NULL CHECK (item_type IN ('pass', 'event_fee')),
  event_id uuid NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  team_id uuid NULL REFERENCES public.teams(id) ON DELETE SET NULL,
  title_snapshot text NOT NULL CHECK (
    char_length(trim(title_snapshot)) BETWEEN 1 AND 120
    AND NOT public.has_unsafe_text_chars(title_snapshot, false)
  ),
  amount_paise int NOT NULL CHECK (amount_paise >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT checkout_items_type_event_consistency CHECK (
    (item_type = 'pass' AND event_id IS NULL)
    OR (item_type = 'event_fee' AND event_id IS NOT NULL)
  ),
  UNIQUE NULLS NOT DISTINCT (checkout_id, item_type, event_id)
);

CREATE INDEX IF NOT EXISTS idx_checkout_items_checkout ON public.checkout_items (checkout_id);
CREATE INDEX IF NOT EXISTS idx_checkout_items_event ON public.checkout_items (event_id) WHERE event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_checkout_items_team ON public.checkout_items (team_id) WHERE team_id IS NOT NULL;

REVOKE ALL ON TABLE public.checkout_items FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.checkout_items TO authenticated;
GRANT ALL ON TABLE public.checkout_items TO service_role;
ALTER TABLE public.checkout_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "checkout_items read own or payments_view" ON public.checkout_items;
CREATE POLICY "checkout_items read own or payments_view"
  ON public.checkout_items
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('payments.view'))
    OR EXISTS (
      SELECT 1 FROM public.checkouts c
      WHERE c.id = checkout_id AND c.user_id = (SELECT auth.uid())
    )
  );

CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  checkout_id uuid NOT NULL REFERENCES public.checkouts(id) ON DELETE RESTRICT,
  gateway text NOT NULL DEFAULT 'razorpay' CHECK (gateway IN ('razorpay', 'offline_reconcile')),
  gateway_order_id text NOT NULL UNIQUE CHECK (
    char_length(trim(gateway_order_id)) BETWEEN 4 AND 120
    AND NOT public.has_unsafe_text_chars(gateway_order_id, false)
  ),
  gateway_payment_id text NULL UNIQUE CHECK (
    gateway_payment_id IS NULL OR (char_length(trim(gateway_payment_id)) BETWEEN 4 AND 120 AND NOT public.has_unsafe_text_chars(gateway_payment_id, false))
  ),
  amount_paise int NOT NULL CHECK (amount_paise >= 0),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  status text NOT NULL DEFAULT 'created' CHECK (status IN (
    'created', 'initiated', 'pending', 'captured', 'failed', 'cancelled',
    'verification_pending', 'refund_processing', 'refunded', 'partially_refunded', 'refund_failed'
  )),
  method text NULL CHECK (method IS NULL OR (char_length(method) <= 40 AND NOT public.has_unsafe_text_chars(method, false))),
  failure_code text NULL CHECK (failure_code IS NULL OR (char_length(failure_code) <= 80 AND NOT public.has_unsafe_text_chars(failure_code, false))),
  failure_reason text NULL CHECK (failure_reason IS NULL OR (char_length(failure_reason) <= 300 AND NOT public.has_unsafe_text_chars(failure_reason, false))),
  attempts int NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  receipt text NULL CHECK (receipt IS NULL OR (char_length(receipt) <= 80 AND NOT public.has_unsafe_text_chars(receipt, false))),
  last_event_at timestamptz NULL,
  verified_at timestamptz NULL,
  source text NULL CHECK (source IS NULL OR source IN ('verify', 'webhook', 'reconcile')),
  mismatch_note text NULL CHECK (mismatch_note IS NULL OR (char_length(mismatch_note) <= 300 AND NOT public.has_unsafe_text_chars(mismatch_note, false))),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_payments_user_created ON public.payments (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_checkout ON public.payments (checkout_id);
CREATE INDEX IF NOT EXISTS idx_payments_status_created ON public.payments (status, created_at DESC);

DROP TRIGGER IF EXISTS trg_payments_version ON public.payments;
CREATE TRIGGER trg_payments_version
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

REVOKE ALL ON TABLE public.payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.payments TO authenticated;
GRANT ALL ON TABLE public.payments TO service_role;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payments read own or payments_view" ON public.payments;
CREATE POLICY "payments read own or payments_view"
  ON public.payments
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.has_permission('payments.view')));

-- Strip card/UPI PIN/CVV/token secrets if ever present in gateway webhook payloads
CREATE OR REPLACE FUNCTION public.sanitize_gateway_payload(_val jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean jsonb := '{}'::jsonb;
  k text;
  v jsonb;
BEGIN
  IF _val IS NULL OR jsonb_typeof(_val) = 'null' THEN
    RETURN '{}'::jsonb;
  END IF;
  IF jsonb_typeof(_val) <> 'object' THEN
    RETURN jsonb_build_object('value_type', jsonb_typeof(_val));
  END IF;

  FOR k, v IN SELECT key, value FROM jsonb_each(_val) LOOP
    IF lower(k) ~ '(card|cvv|pin|vpa|secret|token|signature|password|auth)' THEN
      v_clean := v_clean || jsonb_build_object(k, '"[redacted]"'::jsonb);
    ELSIF jsonb_typeof(v) = 'object' THEN
      v_clean := v_clean || jsonb_build_object(k, public.sanitize_gateway_payload(v));
    ELSE
      v_clean := v_clean || jsonb_build_object(k, v);
    END IF;
  END LOOP;
  RETURN v_clean;
END
$$;

REVOKE ALL ON FUNCTION public.sanitize_gateway_payload(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sanitize_gateway_payload(jsonb) TO service_role;

CREATE TABLE IF NOT EXISTS public.payment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gateway_event_id text NOT NULL UNIQUE CHECK (
    char_length(trim(gateway_event_id)) BETWEEN 4 AND 120
    AND NOT public.has_unsafe_text_chars(gateway_event_id, false)
  ),
  event_type text NOT NULL CHECK (
    char_length(trim(event_type)) BETWEEN 2 AND 80
    AND NOT public.has_unsafe_text_chars(event_type, false)
  ),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  signature_valid boolean NOT NULL DEFAULT false,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz NULL,
  processing_error text NULL CHECK (
    processing_error IS NULL OR (char_length(processing_error) <= 300 AND NOT public.has_unsafe_text_chars(processing_error, false))
  )
);

CREATE INDEX IF NOT EXISTS idx_payment_events_received ON public.payment_events (received_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_events_type ON public.payment_events (event_type, received_at DESC);

REVOKE ALL ON TABLE public.payment_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.payment_events TO authenticated;
GRANT ALL ON TABLE public.payment_events TO service_role;
ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payment_events staff read" ON public.payment_events;
CREATE POLICY "payment_events staff read"
  ON public.payment_events
  FOR SELECT
  TO authenticated
  USING ((SELECT public.has_permission('payments.view')));

CREATE TABLE IF NOT EXISTS public.refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
  registration_id uuid NULL REFERENCES public.event_registrations(id) ON DELETE RESTRICT,
  amount_paise int NOT NULL CHECK (amount_paise > 0),
  reason text NOT NULL CHECK (
    char_length(trim(reason)) BETWEEN 3 AND 300
    AND NOT public.has_unsafe_text_chars(reason, false)
  ),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'processing', 'refunded', 'failed', 'cancelled')),
  gateway_refund_id text NULL UNIQUE CHECK (
    gateway_refund_id IS NULL OR (char_length(trim(gateway_refund_id)) BETWEEN 4 AND 120 AND NOT public.has_unsafe_text_chars(gateway_refund_id, false))
  ),
  idempotency_key text NOT NULL UNIQUE CHECK (
    char_length(trim(idempotency_key)) BETWEEN 4 AND 120
    AND NOT public.has_unsafe_text_chars(idempotency_key, false)
  ),
  cancel_registration boolean NOT NULL DEFAULT true,
  requested_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  failure_reason text NULL CHECK (
    failure_reason IS NULL OR (char_length(failure_reason) <= 300 AND NOT public.has_unsafe_text_chars(failure_reason, false))
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_refunds_payment ON public.refunds (payment_id);
CREATE INDEX IF NOT EXISTS idx_refunds_registration ON public.refunds (registration_id) WHERE registration_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_refunds_status ON public.refunds (status, created_at DESC);

DROP TRIGGER IF EXISTS trg_refunds_version ON public.refunds;
CREATE TRIGGER trg_refunds_version
  BEFORE UPDATE ON public.refunds
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

-- Deferred constraint trigger: locks parent payment and guarantees total active refunds never exceed captured amount
CREATE OR REPLACE FUNCTION public.enforce_refund_amount_cap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pay record;
  v_sum int;
BEGIN
  SELECT id, amount_paise, status INTO v_pay
  FROM public.payments
  WHERE id = NEW.payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Parent payment not found';
  END IF;
  IF v_pay.status NOT IN ('captured', 'refund_processing', 'partially_refunded', 'refunded') THEN
    RAISE EXCEPTION 'Cannot refund payment in status %', v_pay.status;
  END IF;

  SELECT COALESCE(SUM(r.amount_paise), 0)::int INTO v_sum
  FROM public.refunds r
  WHERE r.payment_id = NEW.payment_id
    AND r.status NOT IN ('failed', 'cancelled');

  IF v_sum > v_pay.amount_paise THEN
    RAISE EXCEPTION 'Total refund amount (% paise) exceeds captured payment (% paise)', v_sum, v_pay.amount_paise;
  END IF;

  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION public.enforce_refund_amount_cap() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_refunds_cap_check ON public.refunds;
CREATE CONSTRAINT TRIGGER trg_refunds_cap_check
  AFTER INSERT OR UPDATE ON public.refunds
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.enforce_refund_amount_cap();

REVOKE ALL ON TABLE public.refunds FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.refunds TO authenticated;
GRANT ALL ON TABLE public.refunds TO service_role;
ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "refunds read own or payments_view" ON public.refunds;
CREATE POLICY "refunds read own or payments_view"
  ON public.refunds
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('payments.view'))
    OR EXISTS (
      SELECT 1 FROM public.payments p
      WHERE p.id = payment_id AND p.user_id = (SELECT auth.uid())
    )
  );

-- Wire checkout_id and payment_id FKs onto event_registrations
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_registrations_checkout_id_fkey') THEN
    ALTER TABLE public.event_registrations
      ADD CONSTRAINT event_registrations_checkout_id_fkey
      FOREIGN KEY (checkout_id) REFERENCES public.checkouts(id) ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_registrations_payment_id_fkey') THEN
    ALTER TABLE public.event_registrations
      ADD CONSTRAINT event_registrations_payment_id_fkey
      FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE RESTRICT;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Upgrade seats_left() to subtract confirmed seats AND active unexpired holds
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seats_left(_event uuid)
RETURNS int
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN e.seats_total IS NULL THEN NULL
    ELSE GREATEST(
      0,
      e.seats_total
      - COALESCE((
          SELECT count(*)::int
          FROM public.event_registrations r
          WHERE r.event_id = e.id
            AND r.status = 'confirmed'
        ), 0)
      - COALESCE((
          SELECT count(DISTINCT c.user_id)::int
          FROM public.checkout_items ci
          JOIN public.checkouts c ON c.id = ci.checkout_id
          WHERE ci.event_id = e.id
            AND ci.item_type = 'event_fee'
            AND c.status IN ('open', 'pending_payment')
            AND c.expires_at > now()
            AND NOT EXISTS (
              SELECT 1 FROM public.event_registrations r2
              WHERE r2.event_id = e.id AND r2.user_id = c.user_id AND r2.status = 'confirmed'
            )
        ), 0)
    )
  END
  FROM public.events e
  WHERE e.id = _event;
$$;

REVOKE ALL ON FUNCTION public.seats_left(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.seats_left(uuid) TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Phase 7 notification outbox hook stub (implemented in 0018)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enqueue_payment_confirmation_notification(_payment_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Implemented cleanly once public.notifications table is created in Phase 7 (0018)
  RETURN;
END
$$;

REVOKE ALL ON FUNCTION public.enqueue_payment_confirmation_notification(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_payment_confirmation_notification(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Checkout pricing, active holds, payment capture, expiry & refund RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.compute_checkout(
  _user uuid,
  _event_ids uuid[]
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

  IF v_p.payment_status IS DISTINCT FROM 'paid' THEN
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

  FOR ev IN
    SELECT e.id, e.slug, e.title, e.fee_amount, e.fee_mode, e.is_team, e.status, e.registration_deadline
    FROM public.events e
    WHERE e.id = ANY(v_event_ids)
    ORDER BY e.id
  LOOP
    v_ev_fee_paise := GREATEST(0, COALESCE(ev.fee_amount, 0)) * 100;
    v_tm_id := NULL;

    IF ev.is_team THEN
      SELECT r.team_id INTO v_tm_id
      FROM public.event_registrations r
      WHERE r.user_id = _user AND r.event_id = ev.id AND r.status <> 'cancelled'
      LIMIT 1;
    END IF;

    IF ev.fee_mode = 'per_team' AND ev.is_team THEN
      -- Charged once to the team leader; 0 for non-leader teammates OR already-covered team
      IF v_tm_id IS NOT NULL THEN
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

REVOKE ALL ON FUNCTION public.compute_checkout(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_checkout(uuid, uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION public.create_checkout(
  _user uuid,
  _event_ids uuid[],
  _idempotency_key text,
  _hold_minutes int DEFAULT 15
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_event_ids uuid[];
  v_key text;
  v_existing record;
  v_s record;
  v_p record;
  ev record;
  v_existing_regs int;
  v_active_held_events int;
  v_pass_paise int;
  v_events_paise int;
  v_total_paise int;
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

  -- Idempotency lookup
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
      'totalPaise', v_existing.total_paise,
      'expiresAt', v_existing.expires_at,
      'reused', true
    );
  END IF;

  SELECT COALESCE(array_agg(DISTINCT eid ORDER BY eid), ARRAY[]::uuid[])
  INTO v_event_ids
  FROM unnest(COALESCE(_event_ids, ARRAY[]::uuid[])) AS eid
  WHERE eid IS NOT NULL;

  -- Lock order step 1: events ordered deterministically by id
  FOR ev IN
    SELECT e.id, e.slug, e.title, e.status, e.seats_total, e.registration_deadline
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
  END LOOP;

  IF COALESCE(array_length(v_event_ids, 1), 0) <> (
    SELECT count(*)::int FROM public.events WHERE id = ANY(v_event_ids)
  ) THEN
    RAISE EXCEPTION 'One or more requested events do not exist';
  END IF;

  -- Lock order step 2: global settings
  SELECT fee_amount, max_events, registrations_open INTO v_s FROM public.settings WHERE id = 1;
  IF NOT FOUND OR NOT COALESCE(v_s.registrations_open, false) THEN
    RAISE EXCEPTION 'Registrations are closed';
  END IF;

  -- Lock order step 3: participant
  SELECT user_id, profile_completed, payment_status INTO v_p
  FROM public.participants
  WHERE user_id = _user
  FOR UPDATE;

  IF NOT FOUND OR NOT COALESCE(v_p.profile_completed, false) THEN
    RAISE EXCEPTION 'Complete your profile first';
  END IF;

  IF v_p.payment_status = 'paid' AND COALESCE(array_length(v_event_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Pass is already paid and no events were selected';
  END IF;

  -- Prevent duplicate active holds for the same event by the same user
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

  -- Duplicate confirmation & max_events checks
  IF EXISTS (
    SELECT 1 FROM public.event_registrations r
    WHERE r.user_id = _user AND r.event_id = ANY(v_event_ids) AND r.status <> 'cancelled'
  ) THEN
    RAISE EXCEPTION 'Already registered for one or more selected events';
  END IF;

  SELECT count(*)::int INTO v_existing_regs
  FROM public.event_registrations
  WHERE user_id = _user AND status <> 'cancelled';

  SELECT count(DISTINCT ci.event_id)::int INTO v_active_held_events
  FROM public.checkout_items ci
  JOIN public.checkouts c ON c.id = ci.checkout_id
  WHERE c.user_id = _user
    AND c.status IN ('open', 'pending_payment')
    AND c.expires_at > now()
    AND ci.event_id IS NOT NULL;

  IF (v_existing_regs + v_active_held_events + COALESCE(array_length(v_event_ids, 1), 0)) > v_s.max_events THEN
    RAISE EXCEPTION 'Selection exceeds max_events limit of %', v_s.max_events;
  END IF;

  -- Seat capacity check (includes existing active holds of other users)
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

  v_breakdown := public.compute_checkout(_user, v_event_ids);
  v_pass_paise := (v_breakdown->>'passFeePaise')::int;
  v_events_paise := (v_breakdown->>'eventsFeePaise')::int;
  v_total_paise := (v_breakdown->>'totalPaise')::int;
  v_expires_at := now() + make_interval(mins => _hold_minutes);

  INSERT INTO public.checkouts (
    user_id, status, idempotency_key, currency,
    pass_fee_paise, events_fee_paise, total_paise, expires_at
  ) VALUES (
    _user, 'open', v_key, 'INR',
    v_pass_paise, v_events_paise, v_total_paise, v_expires_at
  )
  RETURNING id INTO v_checkout_id;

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
    'totalPaise', v_total_paise,
    'expiresAt', v_expires_at,
    'items', v_breakdown->'items',
    'reused', false
  );
END
$$;

REVOKE ALL ON FUNCTION public.create_checkout(uuid, uuid[], text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_checkout(uuid, uuid[], text, int) TO service_role;

CREATE OR REPLACE FUNCTION public.attach_payment_order(
  _checkout uuid,
  _gateway_order_id text,
  _amount_paise int
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_c record;
  v_pay record;
  v_pay_id uuid;
  v_order text;
BEGIN
  v_order := trim(COALESCE(_gateway_order_id, ''));
  IF char_length(v_order) < 4 THEN RAISE EXCEPTION 'Invalid gateway_order_id'; END IF;

  SELECT * INTO v_c FROM public.checkouts WHERE id = _checkout FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Checkout not found'; END IF;

  SELECT * INTO v_pay FROM public.payments WHERE gateway_order_id = v_order FOR UPDATE;
  IF FOUND THEN
    IF v_pay.checkout_id <> _checkout THEN
      RAISE EXCEPTION 'Order ID already linked to another checkout';
    END IF;
    RETURN v_pay.id;
  END IF;

  IF v_c.status NOT IN ('open', 'pending_payment') THEN
    RAISE EXCEPTION 'Checkout status (%) cannot attach payment order', v_c.status;
  END IF;
  IF _amount_paise IS DISTINCT FROM v_c.total_paise THEN
    RAISE EXCEPTION 'Order amount (% paise) does not match checkout total (% paise)', _amount_paise, v_c.total_paise;
  END IF;

  UPDATE public.checkouts SET status = 'pending_payment' WHERE id = _checkout AND status = 'open';

  INSERT INTO public.payments (
    user_id, checkout_id, gateway, gateway_order_id, amount_paise, currency, status, attempts
  ) VALUES (
    v_c.user_id, _checkout, 'razorpay', v_order, _amount_paise, v_c.currency, 'created', 1
  )
  RETURNING id INTO v_pay_id;

  RETURN v_pay_id;
END
$$;

REVOKE ALL ON FUNCTION public.attach_payment_order(uuid, text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attach_payment_order(uuid, text, int) TO service_role;

CREATE OR REPLACE FUNCTION public.record_payment_event(
  _gateway_event_id text,
  _event_type text,
  _payload jsonb,
  _signature_valid boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.payment_events (
    gateway_event_id, event_type, payload, signature_valid
  ) VALUES (
    trim(_gateway_event_id),
    trim(_event_type),
    public.sanitize_gateway_payload(_payload),
    COALESCE(_signature_valid, false)
  )
  ON CONFLICT (gateway_event_id) DO NOTHING
  RETURNING id INTO v_id;

  RETURN v_id IS NOT NULL;
END
$$;

REVOKE ALL ON FUNCTION public.record_payment_event(text, text, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_payment_event(text, text, jsonb, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.finalize_payment(
  _gateway_order_id text,
  _gateway_payment_id text,
  _amount_paise int,
  _currency text,
  _method text,
  _source text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_meta record;
  v_pay record;
  v_c record;
  v_item record;
  v_ev record;
  v_seat_cnt int;
  v_has_pass boolean := false;
  v_reg_ids uuid[] := ARRAY[]::uuid[];
  v_new_reg_id uuid;
  v_overbooked_slug text := NULL;
BEGIN
  IF _source NOT IN ('verify', 'webhook', 'reconcile') THEN
    RAISE EXCEPTION 'Invalid finalization source';
  END IF;

  -- Step 1: discover linked entities before acquiring canonical ordered locks
  SELECT p.id AS pay_id, p.checkout_id, p.user_id, p.status
  INTO v_meta
  FROM public.payments p
  WHERE p.gateway_order_id = trim(_gateway_order_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment order not found';
  END IF;

  IF v_meta.status = 'captured' THEN
    SELECT COALESCE(array_agg(id ORDER BY created_at), ARRAY[]::uuid[]) INTO v_reg_ids
    FROM public.event_registrations WHERE payment_id = v_meta.pay_id;
    RETURN jsonb_build_object('ok', true, 'idempotent', true, 'status', 'captured', 'paymentId', v_meta.pay_id, 'checkoutId', v_meta.checkout_id, 'registrationIds', v_reg_ids);
  END IF;

  -- Step 2: Canonical lock order: events (ordered by id) -> participants -> checkouts -> payments
  PERFORM 1 FROM public.events e
  WHERE e.id IN (SELECT ci.event_id FROM public.checkout_items ci WHERE ci.checkout_id = v_meta.checkout_id AND ci.event_id IS NOT NULL)
  ORDER BY e.id
  FOR UPDATE;

  PERFORM 1 FROM public.participants WHERE user_id = v_meta.user_id FOR UPDATE;
  SELECT * INTO v_c FROM public.checkouts WHERE id = v_meta.checkout_id FOR UPDATE;
  SELECT * INTO v_pay FROM public.payments WHERE id = v_meta.pay_id FOR UPDATE;

  -- Double-checked re-read after locks
  IF v_pay.status = 'captured' THEN
    SELECT COALESCE(array_agg(id ORDER BY created_at), ARRAY[]::uuid[]) INTO v_reg_ids
    FROM public.event_registrations WHERE payment_id = v_pay.id;
    RETURN jsonb_build_object('ok', true, 'idempotent', true, 'status', 'captured', 'paymentId', v_pay.id, 'checkoutId', v_c.id, 'registrationIds', v_reg_ids);
  END IF;

  -- Amount / Currency mismatch guard
  IF _amount_paise IS DISTINCT FROM v_c.total_paise OR upper(COALESCE(_currency, '')) IS DISTINCT FROM upper(v_c.currency) THEN
    UPDATE public.payments
    SET status = 'verification_pending',
        gateway_payment_id = COALESCE(gateway_payment_id, NULLIF(trim(_gateway_payment_id), '')),
        method = COALESCE(method, _method),
        source = _source,
        last_event_at = now(),
        mismatch_note = format('Expected %s %s but gateway captured %s %s', v_c.total_paise, v_c.currency, _amount_paise, _currency)
    WHERE id = v_pay.id;

    RETURN jsonb_build_object('ok', false, 'idempotent', false, 'status', 'verification_pending', 'reason', 'amount_or_currency_mismatch', 'paymentId', v_pay.id);
  END IF;

  -- Re-verify seat availability (guards against expired holds taken by someone else before late capture)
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
        gateway_payment_id = COALESCE(gateway_payment_id, NULLIF(trim(_gateway_payment_id), '')),
        method = COALESCE(method, _method),
        source = _source,
        last_event_at = now(),
        mismatch_note = 'seat_unavailable:' || v_overbooked_slug
    WHERE id = v_pay.id;

    RETURN jsonb_build_object('ok', false, 'idempotent', false, 'status', 'verification_pending', 'reason', 'seat_unavailable', 'eventSlug', v_overbooked_slug, 'paymentId', v_pay.id);
  END IF;

  -- Mark captured & checkout paid
  UPDATE public.payments
  SET status = 'captured',
      gateway_payment_id = NULLIF(trim(_gateway_payment_id), ''),
      method = COALESCE(NULLIF(trim(_method), ''), method),
      source = _source,
      last_event_at = now(),
      verified_at = now()
  WHERE id = v_pay.id;

  UPDATE public.checkouts
  SET status = 'paid',
      paid_at = COALESCE(paid_at, now())
  WHERE id = v_c.id;

  -- Create registrations for event_fee items and detect pass item
  FOR v_item IN SELECT * FROM public.checkout_items WHERE checkout_id = v_c.id ORDER BY item_type, created_at LOOP
    IF v_item.item_type = 'pass' THEN
      v_has_pass := true;
    ELSIF v_item.item_type = 'event_fee' AND v_item.event_id IS NOT NULL THEN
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

  -- Sync legacy participant columns whenever pass fee was part of the checkout
  IF v_has_pass THEN
    UPDATE public.participants
    SET payment_status = 'paid',
        amount_paid = GREATEST(amount_paid, ROUND(v_c.pass_fee_paise / 100.0)::int),
        paid_at = COALESCE(paid_at, now()),
        razorpay_order_id = COALESCE(NULLIF(trim(_gateway_order_id), ''), razorpay_order_id),
        razorpay_payment_id = COALESCE(NULLIF(trim(_gateway_payment_id), ''), razorpay_payment_id),
        updated_at = now()
    WHERE user_id = v_c.user_id;
  END IF;

  PERFORM public.enqueue_payment_confirmation_notification(v_pay.id);

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'status', 'captured',
    'paymentId', v_pay.id,
    'checkoutId', v_c.id,
    'registrationIds', v_reg_ids
  );
END
$$;

REVOKE ALL ON FUNCTION public.finalize_payment(text, text, int, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_payment(text, text, int, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.fail_payment(
  _gateway_order_id text,
  _reason text,
  _code text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.payments
  SET status = 'failed',
      failure_reason = left(COALESCE(_reason, 'Payment failed'), 300),
      failure_code = NULLIF(left(COALESCE(_code, ''), 80), ''),
      last_event_at = now()
  WHERE gateway_order_id = trim(_gateway_order_id)
    AND status IN ('created', 'initiated', 'pending', 'verification_pending');
END
$$;

REVOKE ALL ON FUNCTION public.fail_payment(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_payment(text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.cancel_payment(
  _gateway_order_id text,
  _reason text DEFAULT 'Cancelled by user'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cid uuid;
BEGIN
  UPDATE public.payments
  SET status = 'cancelled',
      failure_reason = left(COALESCE(_reason, 'Cancelled'), 300),
      last_event_at = now()
  WHERE gateway_order_id = trim(_gateway_order_id)
    AND status IN ('created', 'initiated', 'pending')
  RETURNING checkout_id INTO v_cid;

  IF v_cid IS NOT NULL THEN
    UPDATE public.checkouts
    SET status = 'cancelled'
    WHERE id = v_cid AND status IN ('open', 'pending_payment');
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.cancel_payment(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_payment(text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.expire_checkouts(_limit int DEFAULT 200)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cnt int;
BEGIN
  WITH locked AS (
    SELECT id FROM public.checkouts
    WHERE status IN ('open', 'pending_payment')
      AND expires_at <= now()
    ORDER BY expires_at ASC
    LIMIT GREATEST(1, LEAST(_limit, 1000))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.checkouts c
  SET status = 'expired'
  FROM locked
  WHERE c.id = locked.id;

  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  RETURN v_cnt;
END
$$;

REVOKE ALL ON FUNCTION public.expire_checkouts(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_checkouts(int) TO service_role;

CREATE OR REPLACE FUNCTION public.find_stuck_payments(
  _older_than_minutes int DEFAULT 15,
  _limit int DEFAULT 100
)
RETURNS TABLE (
  payment_id uuid,
  checkout_id uuid,
  user_id uuid,
  gateway_order_id text,
  amount_paise int,
  status text,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p.id, p.checkout_id, p.user_id, p.gateway_order_id, p.amount_paise, p.status, p.created_at
  FROM public.payments p
  WHERE p.status IN ('created', 'initiated', 'pending', 'verification_pending')
    AND p.created_at <= now() - make_interval(mins => GREATEST(1, _older_than_minutes))
  ORDER BY p.created_at ASC
  LIMIT GREATEST(1, LEAST(_limit, 500));
$$;

REVOKE ALL ON FUNCTION public.find_stuck_payments(int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_stuck_payments(int, int) TO service_role;

CREATE OR REPLACE VIEW public.admin_abandoned_checkouts
WITH (security_invoker = false)
AS
SELECT
  c.id AS checkout_id,
  c.user_id,
  pt.participant_code,
  c.status AS checkout_status,
  c.total_paise,
  c.expires_at,
  c.created_at,
  p.id AS payment_id,
  p.gateway_order_id,
  p.status AS payment_status
FROM public.checkouts c
LEFT JOIN public.participants pt ON pt.user_id = c.user_id
LEFT JOIN public.payments p ON p.checkout_id = c.id
WHERE public.has_permission('payments.view')
  AND (
    (c.status IN ('open', 'pending_payment') AND c.expires_at <= now())
    OR (p.status IN ('created', 'initiated', 'pending') AND p.created_at <= now() - interval '15 minutes')
  );

REVOKE ALL ON public.admin_abandoned_checkouts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admin_abandoned_checkouts TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.request_refund(
  _actor uuid,
  _payment uuid,
  _registration uuid,
  _amount_paise int,
  _reason text,
  _idempotency_key text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key text;
  v_reason text;
  v_existing_id uuid;
  v_pay record;
  v_reg record;
  v_refund_id uuid;
BEGIN
  IF _actor IS NULL OR NOT public.has_permission_for(_actor, 'refunds.manage') THEN
    RAISE EXCEPTION 'Forbidden: refunds.manage permission required';
  END IF;
  v_key := trim(COALESCE(_idempotency_key, ''));
  v_reason := trim(COALESCE(_reason, ''));
  IF char_length(v_key) < 4 THEN RAISE EXCEPTION 'Valid idempotency key required'; END IF;
  IF char_length(v_reason) < 3 OR char_length(v_reason) > 300 OR public.has_unsafe_text_chars(v_reason, false) THEN
    RAISE EXCEPTION 'Valid refund reason required';
  END IF;
  IF _amount_paise IS NULL OR _amount_paise <= 0 THEN RAISE EXCEPTION 'Refund amount must be positive'; END IF;

  SELECT id INTO v_existing_id FROM public.refunds WHERE idempotency_key = v_key;
  IF FOUND THEN RETURN v_existing_id; END IF;

  -- Lock order: payments -> event_registrations
  SELECT * INTO v_pay FROM public.payments WHERE id = _payment FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found'; END IF;

  IF _registration IS NOT NULL THEN
    SELECT * INTO v_reg FROM public.event_registrations WHERE id = _registration FOR UPDATE;
    IF NOT FOUND OR v_reg.payment_id IS DISTINCT FROM _payment THEN
      RAISE EXCEPTION 'Registration does not match payment';
    END IF;
  END IF;

  INSERT INTO public.refunds (
    payment_id, registration_id, amount_paise, reason, status,
    idempotency_key, requested_by, approved_by
  ) VALUES (
    _payment, _registration, _amount_paise, v_reason, 'requested',
    v_key, _actor, _actor
  )
  RETURNING id INTO v_refund_id;

  UPDATE public.payments
  SET status = 'refund_processing'
  WHERE id = _payment AND status = 'captured';

  RETURN v_refund_id;
END
$$;

REVOKE ALL ON FUNCTION public.request_refund(uuid, uuid, uuid, int, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_refund(uuid, uuid, uuid, int, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.set_refund_status(
  _gateway_refund_id text,
  _status text,
  _failure_reason text DEFAULT NULL,
  _cancel_registration boolean DEFAULT true,
  _refund_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ref record;
  v_pay record;
  v_refunded_total int;
  v_active_refunds int;
  v_pass_items int;
BEGIN
  IF _status NOT IN ('processing', 'refunded', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid refund status %', _status;
  END IF;

  IF _refund_id IS NOT NULL THEN
    SELECT * INTO v_ref FROM public.refunds WHERE id = _refund_id FOR UPDATE;
  ELSE
    SELECT * INTO v_ref FROM public.refunds WHERE gateway_refund_id = trim(_gateway_refund_id) FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Refund record not found'; END IF;

  SELECT * INTO v_pay FROM public.payments WHERE id = v_ref.payment_id FOR UPDATE;

  UPDATE public.refunds
  SET status = _status,
      gateway_refund_id = COALESCE(NULLIF(trim(_gateway_refund_id), ''), gateway_refund_id),
      failure_reason = CASE WHEN _status = 'failed' THEN left(COALESCE(_failure_reason, 'Refund failed'), 300) ELSE failure_reason END
  WHERE id = v_ref.id;

  SELECT
    COALESCE(SUM(amount_paise) FILTER (WHERE status = 'refunded'), 0)::int,
    COALESCE(SUM(amount_paise) FILTER (WHERE status IN ('requested', 'processing')), 0)::int
  INTO v_refunded_total, v_active_refunds
  FROM public.refunds
  WHERE payment_id = v_pay.id;

  IF v_refunded_total >= v_pay.amount_paise THEN
    UPDATE public.payments SET status = 'refunded' WHERE id = v_pay.id;

    SELECT count(*)::int INTO v_pass_items FROM public.checkout_items WHERE checkout_id = v_pay.checkout_id AND item_type = 'pass';
    IF v_pass_items > 0 THEN
      UPDATE public.participants
      SET payment_status = 'refunded', updated_at = now()
      WHERE user_id = v_pay.user_id AND payment_status = 'paid';
    END IF;
  ELSIF v_refunded_total > 0 THEN
    UPDATE public.payments SET status = 'partially_refunded' WHERE id = v_pay.id;
  ELSIF _status = 'failed' AND v_active_refunds = 0 THEN
    UPDATE public.payments SET status = 'refund_failed' WHERE id = v_pay.id;
  ELSIF _status = 'cancelled' AND v_active_refunds = 0 THEN
    UPDATE public.payments SET status = 'captured' WHERE id = v_pay.id;
  END IF;

  IF _status = 'refunded' AND _cancel_registration THEN
    IF v_ref.registration_id IS NOT NULL THEN
      UPDATE public.event_registrations
      SET status = 'cancelled',
          team_id = NULL,
          cancelled_at = COALESCE(cancelled_at, now()),
          cancelled_reason = left('Refund processed: ' || v_ref.reason, 300)
      WHERE id = v_ref.registration_id AND status <> 'cancelled';
    ELSIF v_refunded_total >= v_pay.amount_paise THEN
      UPDATE public.event_registrations
      SET status = 'cancelled',
          team_id = NULL,
          cancelled_at = COALESCE(cancelled_at, now()),
          cancelled_reason = left('Full payment refunded: ' || v_ref.reason, 300)
      WHERE payment_id = v_pay.id AND status <> 'cancelled';
    END IF;
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.set_refund_status(text, text, text, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_refund_status(text, text, text, boolean, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Backfill legacy paid participants cleanly
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  p_rec record;
  v_cid uuid;
  v_pid uuid;
  v_order_id text;
  v_amt_paise int;
  v_backfilled int := 0;
  v_skipped int := 0;
BEGIN
  FOR p_rec IN
    SELECT user_id, participant_code, amount_paid, paid_at, razorpay_order_id, razorpay_payment_id
    FROM public.participants
    WHERE payment_status = 'paid'
  LOOP
    IF EXISTS (SELECT 1 FROM public.payments WHERE user_id = p_rec.user_id AND status = 'captured') THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    v_amt_paise := GREATEST(0, COALESCE(p_rec.amount_paid, 0)) * 100;
    v_order_id := COALESCE(NULLIF(trim(p_rec.razorpay_order_id), ''), 'legacy-ord-' || p_rec.participant_code);

    INSERT INTO public.checkouts (
      user_id, status, idempotency_key, currency,
      pass_fee_paise, events_fee_paise, total_paise, expires_at, paid_at
    ) VALUES (
      p_rec.user_id, 'paid', 'legacy-backfill-' || p_rec.user_id::text, 'INR',
      v_amt_paise, 0, v_amt_paise, COALESCE(p_rec.paid_at, now()), COALESCE(p_rec.paid_at, now())
    )
    ON CONFLICT (user_id, idempotency_key) DO NOTHING
    RETURNING id INTO v_cid;

    IF v_cid IS NULL THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    INSERT INTO public.checkout_items (checkout_id, item_type, event_id, title_snapshot, amount_paise)
    VALUES (v_cid, 'pass', NULL, 'Techkriti Festival Base Pass (Legacy Backfill)', v_amt_paise);

    INSERT INTO public.payments (
      user_id, checkout_id, gateway, gateway_order_id, gateway_payment_id,
      amount_paise, currency, status, source, verified_at
    ) VALUES (
      p_rec.user_id, v_cid, CASE WHEN p_rec.razorpay_order_id IS NOT NULL THEN 'razorpay' ELSE 'offline_reconcile' END,
      v_order_id, NULLIF(trim(p_rec.razorpay_payment_id), ''),
      v_amt_paise, 'INR', 'captured', 'reconcile', COALESCE(p_rec.paid_at, now())
    )
    RETURNING id INTO v_pid;

    v_backfilled := v_backfilled + 1;
  END LOOP;

  RAISE NOTICE 'Backfilled % legacy paid participants into checkouts/payments (skipped/already mapped: %).', v_backfilled, v_skipped;
END $$;
