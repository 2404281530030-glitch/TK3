-- Phase 1 Payment Security Hardening:
-- 1) Additive coupon/dispute ledger columns + strict state-machine & append-only triggers
-- 2) Sanitized gateway payload redaction (objects + arrays + PII keys)
-- 3) Atomic coupon reservation/floor enforcement + expiration release + dispute/authorized handlers
-- 4) Hardened finalize_payment granting entitlements + QR key atomically

-- ---------------------------------------------------------------------------
-- 1. Additive schema hardening on checkouts, coupons, payments, payment_events
-- ---------------------------------------------------------------------------
ALTER TABLE public.coupons
  ADD COLUMN IF NOT EXISTS allow_zero_total boolean NOT NULL DEFAULT false;

ALTER TABLE public.coupon_redemptions
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'redeemed';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.coupon_redemptions'::regclass
      AND conname = 'coupon_redemptions_status_check'
  ) THEN
    ALTER TABLE public.coupon_redemptions
      ADD CONSTRAINT coupon_redemptions_status_check
      CHECK (status IN ('reserved', 'redeemed', 'released'));
  END IF;
END $$;

-- Replace blanket UNIQUE (coupon_id, user_id) with partial unique index excluding released rows
DO $$
DECLARE
  con_name text;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  WHERE c.conrelid = 'public.coupon_redemptions'::regclass
    AND c.contype = 'u'
    AND pg_get_constraintdef(c.oid) ~ 'coupon_id.*user_id';
  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.coupon_redemptions DROP CONSTRAINT %I', con_name);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_coupon_redemptions_active_user
  ON public.coupon_redemptions (coupon_id, user_id)
  WHERE status <> 'released';

CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_checkout
  ON public.coupon_redemptions (checkout_id)
  WHERE checkout_id IS NOT NULL;

ALTER TABLE public.checkouts
  ADD COLUMN IF NOT EXISTS coupon_id uuid NULL REFERENCES public.coupons(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS discount_paise int NOT NULL DEFAULT 0 CHECK (discount_paise >= 0);

DO $$
DECLARE
  con_name text;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  WHERE c.conrelid = 'public.checkouts'::regclass
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%pass_fee_paise%'
    AND pg_get_constraintdef(c.oid) NOT LIKE '%discount_paise%';
  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.checkouts DROP CONSTRAINT %I', con_name);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.checkouts'::regclass
      AND conname = 'checkouts_total_paise_consistency'
  ) THEN
    ALTER TABLE public.checkouts
      ADD CONSTRAINT checkouts_total_paise_consistency
      CHECK (total_paise = GREATEST(0, pass_fee_paise + events_fee_paise - discount_paise) AND total_paise >= 0);
  END IF;
END $$;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS dispute_id text NULL CHECK (
    dispute_id IS NULL OR (char_length(trim(dispute_id)) BETWEEN 4 AND 120 AND NOT public.has_unsafe_text_chars(dispute_id, false))
  ),
  ADD COLUMN IF NOT EXISTS dispute_status text NULL CHECK (
    dispute_status IS NULL OR (char_length(trim(dispute_status)) BETWEEN 2 AND 40 AND NOT public.has_unsafe_text_chars(dispute_status, false))
  ),
  ADD COLUMN IF NOT EXISTS settled_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS gateway_event_id text NULL CHECK (
    gateway_event_id IS NULL OR (char_length(trim(gateway_event_id)) BETWEEN 4 AND 120 AND NOT public.has_unsafe_text_chars(gateway_event_id, false))
  );

DO $$
DECLARE
  con_name text;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  WHERE c.conrelid = 'public.payments'::regclass
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%verification_pending%'
    AND pg_get_constraintdef(c.oid) NOT LIKE '%dispute_lost%';
  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.payments DROP CONSTRAINT %I', con_name);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.payments'::regclass
      AND conname = 'payments_status_state_check'
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_status_state_check
      CHECK (status IN (
        'created', 'initiated', 'pending', 'captured', 'failed', 'cancelled',
        'verification_pending', 'refund_processing', 'refunded', 'partially_refunded', 'refund_failed',
        'disputed', 'dispute_won', 'dispute_lost'
      ));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_payments_dispute_id
  ON public.payments (dispute_id)
  WHERE dispute_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_status_updated
  ON public.payments (status, updated_at);

ALTER TABLE public.payment_events
  ADD COLUMN IF NOT EXISTS event_created_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS related_order_id text NULL CHECK (
    related_order_id IS NULL OR char_length(related_order_id) <= 120
  ),
  ADD COLUMN IF NOT EXISTS related_payment_id text NULL CHECK (
    related_payment_id IS NULL OR char_length(related_payment_id) <= 120
  );

CREATE INDEX IF NOT EXISTS idx_payment_events_order
  ON public.payment_events (related_order_id)
  WHERE related_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payment_events_payment
  ON public.payment_events (related_payment_id)
  WHERE related_payment_id IS NOT NULL;

-- Strip excess privileges defensively on financial & settings tables
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE
  public.checkouts,
  public.checkout_items,
  public.payments,
  public.payment_events,
  public.refunds,
  public.coupons,
  public.coupon_redemptions
FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Ledger Append-Only & Strict State-Machine Triggers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_payment_events_append_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'payment_events is append-only and cannot be deleted or truncated';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.gateway_event_id IS DISTINCT FROM OLD.gateway_event_id
       OR NEW.event_type IS DISTINCT FROM OLD.event_type
       OR NEW.payload IS DISTINCT FROM OLD.payload
       OR NEW.signature_valid IS DISTINCT FROM OLD.signature_valid
       OR NEW.received_at IS DISTINCT FROM OLD.received_at
       OR NEW.event_created_at IS DISTINCT FROM OLD.event_created_at THEN
      RAISE EXCEPTION 'payment_events identity and payload columns are immutable';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION public.enforce_payment_events_append_only() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_payment_events_append_only_row ON public.payment_events;
CREATE TRIGGER trg_payment_events_append_only_row
  BEFORE UPDATE OR DELETE ON public.payment_events
  FOR EACH ROW EXECUTE FUNCTION public.enforce_payment_events_append_only();

DROP TRIGGER IF EXISTS trg_payment_events_append_only_stmt ON public.payment_events;
CREATE TRIGGER trg_payment_events_append_only_stmt
  BEFORE TRUNCATE ON public.payment_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.enforce_payment_events_append_only();

CREATE OR REPLACE FUNCTION public.enforce_ledger_no_delete_non_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'checkout_items' AND TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'checkout_items rows are immutable once created';
  END IF;

  -- Block DELETE/TRUNCATE for anon, authenticated, PUBLIC, AND service_role APIs.
  -- Direct postgres owner cleanup (e.g., concurrency teardown) remains explicit-only.
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Ledger rows in % are append-only and cannot be deleted or truncated', TG_TABLE_NAME;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION public.enforce_ledger_no_delete_non_owner() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_checkouts_ledger_no_delete ON public.checkouts;
CREATE TRIGGER trg_checkouts_ledger_no_delete
  BEFORE DELETE ON public.checkouts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_ledger_no_delete_non_owner();

DROP TRIGGER IF EXISTS trg_checkout_items_immutable ON public.checkout_items;
CREATE TRIGGER trg_checkout_items_immutable
  BEFORE UPDATE OR DELETE ON public.checkout_items
  FOR EACH ROW EXECUTE FUNCTION public.enforce_ledger_no_delete_non_owner();

DROP TRIGGER IF EXISTS trg_payments_ledger_no_delete ON public.payments;
CREATE TRIGGER trg_payments_ledger_no_delete
  BEFORE DELETE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_ledger_no_delete_non_owner();

DROP TRIGGER IF EXISTS trg_refunds_ledger_no_delete ON public.refunds;
CREATE TRIGGER trg_refunds_ledger_no_delete
  BEFORE DELETE ON public.refunds
  FOR EACH ROW EXECUTE FUNCTION public.enforce_ledger_no_delete_non_owner();

CREATE OR REPLACE FUNCTION public.enforce_checkout_state_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.pass_fee_paise IS DISTINCT FROM OLD.pass_fee_paise
     OR NEW.events_fee_paise IS DISTINCT FROM OLD.events_fee_paise
     OR NEW.discount_paise IS DISTINCT FROM OLD.discount_paise
     OR NEW.total_paise IS DISTINCT FROM OLD.total_paise
     OR NEW.coupon_id IS DISTINCT FROM OLD.coupon_id THEN
    RAISE EXCEPTION 'Checkout financial totals and ownership are immutable';
  END IF;

  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  IF (OLD.status = 'open' AND NEW.status IN ('pending_payment', 'paid', 'expired', 'cancelled'))
     OR (OLD.status = 'pending_payment' AND NEW.status IN ('paid', 'expired', 'cancelled'))
     OR (OLD.status = 'expired' AND NEW.status = 'paid') THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Illegal checkout status transition from % to %', OLD.status, NEW.status;
END
$$;

REVOKE ALL ON FUNCTION public.enforce_checkout_state_transition() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_checkouts_state_guard ON public.checkouts;
CREATE TRIGGER trg_checkouts_state_guard
  BEFORE UPDATE ON public.checkouts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_checkout_state_transition();

CREATE OR REPLACE FUNCTION public.enforce_payment_state_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ok boolean := false;
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.checkout_id IS DISTINCT FROM OLD.checkout_id
     OR NEW.gateway IS DISTINCT FROM OLD.gateway
     OR NEW.gateway_order_id IS DISTINCT FROM OLD.gateway_order_id
     OR NEW.amount_paise IS DISTINCT FROM OLD.amount_paise
     OR NEW.currency IS DISTINCT FROM OLD.currency THEN
    RAISE EXCEPTION 'Payment order identity and captured amount fields are immutable';
  END IF;

  IF OLD.gateway_payment_id IS NOT NULL
     AND OLD.status IN ('captured', 'refund_processing', 'partially_refunded', 'refunded', 'refund_failed', 'disputed', 'dispute_won', 'dispute_lost')
     AND NEW.gateway_payment_id IS DISTINCT FROM OLD.gateway_payment_id THEN
    RAISE EXCEPTION 'Captured payment gateway_payment_id cannot be overwritten';
  END IF;

  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  v_ok := CASE OLD.status
    WHEN 'created' THEN NEW.status IN ('initiated', 'pending', 'captured', 'failed', 'cancelled', 'verification_pending')
    WHEN 'initiated' THEN NEW.status IN ('pending', 'captured', 'failed', 'cancelled', 'verification_pending')
    WHEN 'pending' THEN NEW.status IN ('captured', 'failed', 'cancelled', 'verification_pending')
    WHEN 'failed' THEN NEW.status IN ('captured', 'verification_pending')
    WHEN 'verification_pending' THEN NEW.status IN ('captured', 'failed', 'refund_processing')
    WHEN 'cancelled' THEN NEW.status IN ('verification_pending')
    WHEN 'captured' THEN NEW.status IN ('refund_processing', 'partially_refunded', 'refunded', 'disputed')
    WHEN 'refund_processing' THEN NEW.status IN ('captured', 'partially_refunded', 'refunded', 'refund_failed')
    WHEN 'refund_failed' THEN NEW.status IN ('refund_processing', 'partially_refunded', 'refunded')
    WHEN 'partially_refunded' THEN NEW.status IN ('refund_processing', 'refunded', 'disputed')
    WHEN 'refunded' THEN NEW.status IN ('disputed')
    WHEN 'disputed' THEN NEW.status IN ('dispute_won', 'dispute_lost')
    WHEN 'dispute_won' THEN NEW.status IN ('refund_processing', 'disputed')
    WHEN 'dispute_lost' THEN false
    ELSE false
  END;

  IF NOT v_ok THEN
    RAISE EXCEPTION 'Illegal payment status transition from % to %', OLD.status, NEW.status;
  END IF;

  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.enforce_payment_state_transition() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_payments_state_guard ON public.payments;
CREATE TRIGGER trg_payments_state_guard
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_payment_state_transition();

CREATE OR REPLACE FUNCTION public.enforce_refund_state_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.payment_id IS DISTINCT FROM OLD.payment_id
     OR NEW.amount_paise IS DISTINCT FROM OLD.amount_paise
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key THEN
    RAISE EXCEPTION 'Refund core identity and amount are immutable';
  END IF;

  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  IF (OLD.status = 'requested' AND NEW.status IN ('processing', 'refunded', 'failed', 'cancelled'))
     OR (OLD.status = 'processing' AND NEW.status IN ('refunded', 'failed', 'cancelled')) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Illegal refund status transition from % to %', OLD.status, NEW.status;
END
$$;

REVOKE ALL ON FUNCTION public.enforce_refund_state_transition() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_refunds_state_guard ON public.refunds;
CREATE TRIGGER trg_refunds_state_guard
  BEFORE UPDATE ON public.refunds
  FOR EACH ROW EXECUTE FUNCTION public.enforce_refund_state_transition();

-- ---------------------------------------------------------------------------
-- 3. Strengthened Gateway Payload Sanitization & Payment Event Recording
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sanitize_gateway_payload(_val jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean jsonb := '{}'::jsonb;
  v_arr jsonb := '[]'::jsonb;
  v_elem jsonb;
  k text;
  v jsonb;
BEGIN
  IF _val IS NULL OR jsonb_typeof(_val) = 'null' THEN
    RETURN '{}'::jsonb;
  END IF;

  IF jsonb_typeof(_val) = 'array' THEN
    FOR v_elem IN SELECT value FROM jsonb_array_elements(_val) LOOP
      IF jsonb_typeof(v_elem) IN ('object', 'array') THEN
        v_arr := v_arr || jsonb_build_array(public.sanitize_gateway_payload(v_elem));
      ELSE
        v_arr := v_arr || jsonb_build_array(v_elem);
      END IF;
    END LOOP;
    RETURN v_arr;
  END IF;

  IF jsonb_typeof(_val) <> 'object' THEN
    RETURN jsonb_build_object('value_type', jsonb_typeof(_val));
  END IF;

  FOR k, v IN SELECT key, value FROM jsonb_each(_val) LOOP
    IF lower(k) ~ '(card|cvv|pin|vpa|secret|token|signature|password|auth|email|contact|phone|account_number|ifsc)' THEN
      v_clean := v_clean || jsonb_build_object(k, '"[redacted]"'::jsonb);
    ELSIF jsonb_typeof(v) IN ('object', 'array') THEN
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

CREATE OR REPLACE FUNCTION public.record_payment_event_v2(
  _gateway_event_id text,
  _event_type text,
  _payload jsonb,
  _signature_valid boolean,
  _event_created_at timestamptz DEFAULT NULL,
  _order_id text DEFAULT NULL,
  _payment_id text DEFAULT NULL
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
    gateway_event_id, event_type, payload, signature_valid,
    event_created_at, related_order_id, related_payment_id
  ) VALUES (
    trim(_gateway_event_id),
    trim(_event_type),
    public.sanitize_gateway_payload(_payload),
    COALESCE(_signature_valid, false),
    _event_created_at,
    NULLIF(left(trim(COALESCE(_order_id, '')), 120), ''),
    NULLIF(left(trim(COALESCE(_payment_id, '')), 120), '')
  )
  ON CONFLICT (gateway_event_id) DO NOTHING
  RETURNING id INTO v_id;

  RETURN v_id IS NOT NULL;
END
$$;

REVOKE ALL ON FUNCTION public.record_payment_event_v2(text, text, jsonb, boolean, timestamptz, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_payment_event_v2(text, text, jsonb, boolean, timestamptz, text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Coupon-Aware Server Checkout + Expiry Release + Atomic Finalize + Dispute
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_checkout_with_coupon(
  _user uuid,
  _event_ids uuid[],
  _coupon_code text,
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
  v_code text;
  v_existing record;
  v_s record;
  v_p record;
  ev record;
  v_existing_regs int;
  v_active_held_events int;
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

  -- Idempotency fast path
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

  -- Lock order 1: events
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

  -- Settings
  SELECT fee_amount, max_events, registrations_open INTO v_s FROM public.settings WHERE id = 1;
  IF NOT FOUND OR NOT COALESCE(v_s.registrations_open, false) THEN
    RAISE EXCEPTION 'Registrations are closed';
  END IF;

  -- Lock order 2: participant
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
  IF v_p.payment_status = 'paid' AND COALESCE(array_length(v_event_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Pass is already paid and no events were selected';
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
  v_gross_paise := v_pass_paise + v_events_paise;

  -- Optional coupon locking & server discount computation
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

REVOKE ALL ON FUNCTION public.create_checkout_with_coupon(uuid, uuid[], text, text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_checkout_with_coupon(uuid, uuid[], text, text, int) TO service_role;

-- Harden expire_checkouts: cancel unpaid orders & release uncommitted coupon reservations
CREATE OR REPLACE FUNCTION public.expire_checkouts(_limit int DEFAULT 200)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cnt int := 0;
  v_expired_ids uuid[];
  v_coup record;
BEGIN
  WITH locked AS (
    SELECT id FROM public.checkouts
    WHERE status IN ('open', 'pending_payment')
      AND expires_at <= now()
    ORDER BY expires_at ASC
    LIMIT GREATEST(1, LEAST(_limit, 1000))
    FOR UPDATE SKIP LOCKED
  ),
  upd AS (
    UPDATE public.checkouts c
    SET status = 'expired'
    FROM locked
    WHERE c.id = locked.id
    RETURNING c.id
  )
  SELECT COALESCE(array_agg(id), ARRAY[]::uuid[]) INTO v_expired_ids FROM upd;

  v_cnt := COALESCE(array_length(v_expired_ids, 1), 0);
  IF v_cnt = 0 THEN
    RETURN 0;
  END IF;

  -- Release reserved coupon claims so expired carts do not leak coupon quotas
  -- (Payments remain in pending/created for late-capture detection & reconciliation)
  FOR v_coup IN
    WITH released AS (
      UPDATE public.coupon_redemptions cr
      SET status = 'released'
      WHERE cr.checkout_id = ANY(v_expired_ids)
        AND cr.status = 'reserved'
      RETURNING cr.coupon_id
    )
    SELECT coupon_id, count(*)::int AS rel_cnt
    FROM released
    GROUP BY coupon_id
  LOOP
    UPDATE public.coupons
    SET used_count = GREATEST(0, used_count - v_coup.rel_cnt)
    WHERE id = v_coup.coupon_id;
  END LOOP;

  RETURN v_cnt;
END
$$;

REVOKE ALL ON FUNCTION public.expire_checkouts(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_checkouts(int) TO service_role;

-- Harden finalize_payment: canonical locks, blocked-user guard, coupon commit & QR key issuance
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
  v_p record;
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

  -- Canonical lock order: events -> participants -> checkouts -> payments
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
    RETURN jsonb_build_object('ok', true, 'idempotent', true, 'status', 'captured', 'paymentId', v_pay.id, 'checkoutId', v_c.id, 'registrationIds', v_reg_ids);
  END IF;

  IF v_pay.status = 'cancelled' AND v_c.status <> 'expired' THEN
    RETURN jsonb_build_object('ok', false, 'idempotent', false, 'status', 'cancelled', 'reason', 'payment_cancelled', 'paymentId', v_pay.id);
  END IF;

  IF _amount_paise IS NULL OR _amount_paise <= 0 OR _amount_paise IS DISTINCT FROM v_c.total_paise OR upper(COALESCE(_currency, '')) IS DISTINCT FROM upper(v_c.currency) THEN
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

  IF v_p IS NULL OR COALESCE(v_p.is_blocked, false) OR v_p.deleted_at IS NOT NULL THEN
    UPDATE public.payments
    SET status = 'verification_pending',
        gateway_payment_id = COALESCE(gateway_payment_id, NULLIF(trim(_gateway_payment_id), '')),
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
        gateway_payment_id = COALESCE(gateway_payment_id, NULLIF(trim(_gateway_payment_id), '')),
        method = COALESCE(method, _method),
        source = _source,
        last_event_at = now(),
        mismatch_note = 'seat_unavailable:' || v_overbooked_slug
    WHERE id = v_pay.id;

    RETURN jsonb_build_object('ok', false, 'idempotent', false, 'status', 'verification_pending', 'reason', 'seat_unavailable', 'eventSlug', v_overbooked_slug, 'paymentId', v_pay.id);
  END IF;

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

  IF v_c.coupon_id IS NOT NULL THEN
    UPDATE public.coupon_redemptions
    SET status = 'redeemed'
    WHERE checkout_id = v_c.id AND coupon_id = v_c.coupon_id AND status = 'reserved';
  END IF;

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

  IF v_has_pass THEN
    UPDATE public.participants
    SET payment_status = 'paid',
        amount_paid = GREATEST(amount_paid, ROUND(GREATEST(0, v_c.pass_fee_paise - LEAST(v_c.discount_paise, v_c.pass_fee_paise)) / 100.0)::int),
        paid_at = COALESCE(paid_at, now()),
        razorpay_order_id = COALESCE(NULLIF(trim(_gateway_order_id), ''), razorpay_order_id),
        razorpay_payment_id = COALESCE(NULLIF(trim(_gateway_payment_id), ''), razorpay_payment_id),
        updated_at = now()
    WHERE user_id = v_c.user_id;

    PERFORM public.ensure_participant_qr_key(v_c.user_id);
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

CREATE OR REPLACE FUNCTION public.mark_payment_authorized(
  _gateway_order_id text,
  _gateway_payment_id text,
  _method text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.payments
  SET status = 'pending',
      gateway_payment_id = COALESCE(gateway_payment_id, NULLIF(trim(_gateway_payment_id), '')),
      method = COALESCE(NULLIF(trim(_method), ''), method),
      last_event_at = now()
  WHERE gateway_order_id = trim(_gateway_order_id)
    AND status IN ('created', 'initiated');
END
$$;

REVOKE ALL ON FUNCTION public.mark_payment_authorized(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_payment_authorized(text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.record_payment_dispute(
  _gateway_payment_id text,
  _dispute_id text,
  _event_type text,
  _reason text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pay record;
  v_next_status text;
BEGIN
  SELECT * INTO v_pay
  FROM public.payments
  WHERE gateway_payment_id = trim(COALESCE(_gateway_payment_id, ''))
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_next_status := CASE lower(trim(_event_type))
    WHEN 'payment.dispute.won' THEN 'dispute_won'
    WHEN 'payment.dispute.lost' THEN 'dispute_lost'
    WHEN 'payment.dispute.closed' THEN
      CASE WHEN v_pay.status IN ('dispute_won', 'dispute_lost') THEN v_pay.status ELSE 'dispute_lost' END
    ELSE 'disputed'
  END;

  IF v_pay.status IN ('captured', 'partially_refunded', 'refunded', 'disputed', 'dispute_won') THEN
    UPDATE public.payments
    SET status = v_next_status,
        dispute_id = COALESCE(NULLIF(trim(_dispute_id), ''), dispute_id),
        dispute_status = left(trim(_event_type), 40),
        last_event_at = now(),
        mismatch_note = COALESCE(NULLIF(left(trim(_reason), 300), ''), mismatch_note)
    WHERE id = v_pay.id;
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, changes)
  VALUES (
    NULL,
    'payment.dispute_alert',
    'payments',
    v_pay.id::text,
    jsonb_build_object(
      'event_type', left(trim(_event_type), 80),
      'dispute_id', left(trim(COALESCE(_dispute_id, '')), 120),
      'status', v_next_status
    )
  );

  RETURN v_pay.id;
END
$$;

REVOKE ALL ON FUNCTION public.record_payment_dispute(text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_payment_dispute(text, text, text, text) TO service_role;

-- Harden request_refund: support partial refunds sequentially cleanly & prevent status mismatch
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
  WHERE id = _payment AND status IN ('captured', 'partially_refunded', 'refund_failed');

  RETURN v_refund_id;
END
$$;

REVOKE ALL ON FUNCTION public.request_refund(uuid, uuid, uuid, int, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_refund(uuid, uuid, uuid, int, text, text) TO service_role;
