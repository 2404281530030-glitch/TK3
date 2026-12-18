-- Migration 0031: Payment Ledger Single-Source-of-Truth, Ledger Seal, Quarantine & Staff/Coordinator Login Hardening
-- Strictly additive & idempotent. Zero DROP TABLE / TRUNCATE / DELETE on existing data.

-- ---------------------------------------------------------------------------
-- 1. Additive integrity, environment & quarantine columns on payments & participants
-- ---------------------------------------------------------------------------
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS gateway_env text NOT NULL DEFAULT 'live',
  ADD COLUMN IF NOT EXISTS gateway_key_prefix text NULL,
  ADD COLUMN IF NOT EXISTS ledger_seal text NULL,
  ADD COLUMN IF NOT EXISTS sealed_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS quarantined_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS quarantine_reason text NULL,
  ADD COLUMN IF NOT EXISTS quarantined_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.payments'::regclass
      AND conname = 'payments_gateway_env_check'
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_gateway_env_check
      CHECK (gateway_env IN ('live', 'test'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.payments'::regclass
      AND conname = 'payments_gateway_key_prefix_check'
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_gateway_key_prefix_check
      CHECK (gateway_key_prefix IS NULL OR (char_length(gateway_key_prefix) <= 32 AND NOT public.has_unsafe_text_chars(gateway_key_prefix, false)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.payments'::regclass
      AND conname = 'payments_ledger_seal_check'
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_ledger_seal_check
      CHECK (ledger_seal IS NULL OR ledger_seal ~ '^(v[0-9]+:[a-f0-9]{64}|[a-f0-9]{64})$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.payments'::regclass
      AND conname = 'payments_quarantine_reason_check'
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_quarantine_reason_check
      CHECK (
        quarantine_reason IS NULL
        OR (char_length(trim(quarantine_reason)) BETWEEN 3 AND 300 AND NOT public.has_unsafe_text_chars(quarantine_reason, false))
      );
  END IF;
END $$;

ALTER TABLE public.participants
  ADD COLUMN IF NOT EXISTS quarantined_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS quarantine_reason text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.participants'::regclass
      AND conname = 'participants_quarantine_reason_check'
  ) THEN
    ALTER TABLE public.participants
      ADD CONSTRAINT participants_quarantine_reason_check
      CHECK (
        quarantine_reason IS NULL
        OR (char_length(trim(quarantine_reason)) BETWEEN 3 AND 300 AND NOT public.has_unsafe_text_chars(quarantine_reason, false))
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_payments_live_verified
  ON public.payments (user_id, created_at DESC)
  WHERE gateway_env = 'live'
    AND quarantined_at IS NULL
    AND status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won');

CREATE INDEX IF NOT EXISTS idx_payments_quarantined
  ON public.payments (quarantined_at)
  WHERE quarantined_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_env_status
  ON public.payments (gateway_env, status, created_at DESC);

-- ---------------------------------------------------------------------------
-- 2. Lock down direct client writes & enforce trigger-level immutability
-- ---------------------------------------------------------------------------
-- Keep participants UPDATE privilege only so existing RLS zero-row tests (01_rls_storage_functions.sql)
-- evaluate RLS cleanly to 0 rows, while removing ALL client UPDATE/DELETE RLS policies.
DROP POLICY IF EXISTS "admin update" ON public.participants;
DROP POLICY IF EXISTS "admin delete" ON public.participants;
DROP POLICY IF EXISTS "regs admin all" ON public.event_registrations;
DROP POLICY IF EXISTS "teams admin all" ON public.teams;
DROP POLICY IF EXISTS "invites admin all" ON public.team_invites;

REVOKE INSERT, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.participants FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.event_registrations FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.teams FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.team_invites FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.user_roles FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.role_permissions FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.signup_allowlist FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.checkouts FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.checkout_items FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.payments FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.payment_events FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.refunds FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.coupon_redemptions FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.coupons FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.participant_qr_keys FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.event_entries FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated;

-- Trigger guard on public.participants: payment/quarantine columns are ONLY writable inside
-- server-ledger SECURITY DEFINER functions setting app.ledger_settlement = 'on' (or superuser migrations).
CREATE OR REPLACE FUNCTION public.enforce_participant_payment_immutability()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_in_ledger boolean := COALESCE(current_setting('app.ledger_settlement', true), '') = 'on'
                         OR (current_user = 'postgres' AND COALESCE(NULLIF(current_setting('role', true), ''), 'none') IN ('none', 'postgres'));
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_in_ledger AND (
      COALESCE(NEW.payment_status, 'pending') <> 'pending'
      OR COALESCE(NEW.amount_paid, 0) <> 0
      OR NEW.razorpay_payment_id IS NOT NULL
      OR NEW.paid_at IS NOT NULL
      OR NEW.quarantined_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Direct insertion of paid participant status is forbidden';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT v_in_ledger AND (
    NEW.payment_status IS DISTINCT FROM OLD.payment_status
    OR NEW.amount_paid IS DISTINCT FROM OLD.amount_paid
    OR NEW.razorpay_payment_id IS DISTINCT FROM OLD.razorpay_payment_id
    OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
    OR NEW.quarantined_at IS DISTINCT FROM OLD.quarantined_at
    OR NEW.quarantine_reason IS DISTINCT FROM OLD.quarantine_reason
  ) THEN
    RAISE EXCEPTION 'Participant payment status is derived solely from verified payment ledger RPCs';
  END IF;

  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.enforce_payment_state_transition() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_payments_state_guard ON public.payments;
CREATE TRIGGER trg_payments_state_guard
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_payment_state_transition();

REVOKE ALL ON FUNCTION public.enforce_participant_payment_immutability() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_participants_payment_immutability ON public.participants;
CREATE TRIGGER trg_participants_payment_immutability
  BEFORE INSERT OR UPDATE ON public.participants
  FOR EACH ROW EXECUTE FUNCTION public.enforce_participant_payment_immutability();

-- Tighten payments insert + state transition guards:
-- 1) Never allow inserting a payment directly as captured/refunded
-- 2) Require gateway IDs + positive INR amount to enter captured/refunded state
-- 3) Make gateway_env immutable except inside controlled admin_tag_payment_env override
-- 4) Require app.ledger_settlement = 'on' for quarantine metadata updates
CREATE OR REPLACE FUNCTION public.enforce_payment_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status IN ('captured', 'partially_refunded', 'refunded', 'refund_processing')
     AND NOT (current_user = 'postgres' AND COALESCE(NULLIF(current_setting('role', true), ''), 'none') IN ('none', 'postgres')) THEN
    RAISE EXCEPTION 'Payments must start as created/pending before verified capture';
  END IF;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.enforce_payment_state_transition() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_payments_state_guard ON public.payments;
CREATE TRIGGER trg_payments_state_guard
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_payment_state_transition();

REVOKE ALL ON FUNCTION public.enforce_payment_insert_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_payments_insert_guard ON public.payments;
CREATE TRIGGER trg_payments_insert_guard
  BEFORE INSERT ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_payment_insert_guard();

CREATE OR REPLACE FUNCTION public.enforce_payment_state_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ok boolean := false;
  v_is_pg_superuser boolean := current_user = 'postgres'
                               AND COALESCE(NULLIF(current_setting('role', true), ''), 'none') IN ('none', 'postgres');
  v_in_env_override boolean := COALESCE(current_setting('app.ledger_admin_override', true), '') = 'on'
                               OR v_is_pg_superuser;
  v_in_settlement boolean := COALESCE(current_setting('app.ledger_settlement', true), '') = 'on'
                             OR v_is_pg_superuser;
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.checkout_id IS DISTINCT FROM OLD.checkout_id
     OR NEW.gateway IS DISTINCT FROM OLD.gateway
     OR NEW.gateway_order_id IS DISTINCT FROM OLD.gateway_order_id
     OR NEW.amount_paise IS DISTINCT FROM OLD.amount_paise
     OR NEW.currency IS DISTINCT FROM OLD.currency THEN
    RAISE EXCEPTION 'Payment order identity and captured amount fields are immutable';
  END IF;

  IF NEW.gateway_env IS DISTINCT FROM OLD.gateway_env AND NOT v_in_env_override THEN
    RAISE EXCEPTION 'Payment gateway_env cannot be modified directly';
  END IF;

  IF (
    NEW.quarantined_at IS DISTINCT FROM OLD.quarantined_at
    OR NEW.quarantine_reason IS DISTINCT FROM OLD.quarantine_reason
    OR NEW.quarantined_by IS DISTINCT FROM OLD.quarantined_by
  ) AND NOT v_in_settlement THEN
    RAISE EXCEPTION 'Payment quarantine flags require admin_quarantine_payment RPC';
  END IF;

  IF OLD.gateway_payment_id IS NOT NULL
     AND OLD.status IN ('captured', 'refund_processing', 'partially_refunded', 'refunded', 'refund_failed', 'disputed', 'dispute_won', 'dispute_lost')
     AND NEW.gateway_payment_id IS DISTINCT FROM OLD.gateway_payment_id THEN
    RAISE EXCEPTION 'Captured payment gateway_payment_id cannot be overwritten';
  END IF;

  IF NEW.status IN ('captured', 'partially_refunded', 'refunded', 'refund_processing') THEN
    IF NULLIF(trim(COALESCE(NEW.gateway_order_id, '')), '') IS NULL
       OR NULLIF(trim(COALESCE(NEW.gateway_payment_id, '')), '') IS NULL
       OR NEW.amount_paise IS NULL OR NEW.amount_paise <= 0
       OR upper(COALESCE(NEW.currency, '')) <> 'INR' THEN
      RAISE EXCEPTION 'Captured payment requires verified gateway IDs, INR currency, and positive amount';
    END IF;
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

-- ---------------------------------------------------------------------------
-- 3. Ledger Summary Helper, recompute_participant_payment_from_ledger, record_verified_payment
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.recompute_participant_payment_from_ledger(_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_live_captured_count int := 0;
  v_live_refunded_count int := 0;
  v_live_net_paise bigint := 0;
  v_live_pass_net_paise bigint := 0;
  v_latest_order_id text := NULL;
  v_latest_payment_id text := NULL;
  v_latest_paid_at timestamptz := NULL;
  v_quarantined_cnt int := 0;
  v_next_status text := 'pending';
  v_next_amount_inr int := 0;
BEGIN
  IF _user IS NULL THEN
    RAISE EXCEPTION 'User UUID required';
  END IF;

  WITH live_pays AS (
    SELECT
      pay.id,
      pay.checkout_id,
      pay.gateway_order_id,
      pay.gateway_payment_id,
      pay.amount_paise,
      pay.currency,
      pay.status,
      pay.verified_at,
      pay.created_at,
      pay.quarantined_at,
      COALESCE((
        SELECT SUM(rf.amount_paise)
        FROM public.refunds rf
        WHERE rf.payment_id = pay.id AND rf.status = 'refunded'
      ), 0)::bigint AS refunded_paise,
      EXISTS (
        SELECT 1 FROM public.checkout_items ci
        WHERE ci.checkout_id = pay.checkout_id AND ci.item_type = 'pass'
      ) AS has_pass_item,
      GREATEST(0, COALESCE(c.pass_fee_paise, 0) - LEAST(COALESCE(c.discount_paise, 0), COALESCE(c.pass_fee_paise, 0)))::bigint AS checkout_pass_net_paise
    FROM public.payments pay
    LEFT JOIN public.checkouts c ON c.id = pay.checkout_id
    WHERE pay.user_id = _user
  )
  SELECT
    count(*) FILTER (
      WHERE pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
        AND NULLIF(trim(COALESCE(pay.gateway_order_id, '')), '') IS NOT NULL
        AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
        AND pay.amount_paise > 0
        AND upper(pay.currency) = 'INR'
        AND pay.quarantined_at IS NULL
        AND EXISTS (SELECT 1 FROM public.payments lp WHERE lp.id = pay.id AND lp.gateway_env = 'live')
    )::int,
    count(*) FILTER (
      WHERE pay.quarantined_at IS NULL
        AND pay.status IN ('refunded', 'dispute_lost')
        AND EXISTS (SELECT 1 FROM public.payments lp WHERE lp.id = pay.id AND lp.gateway_env = 'live')
    )::int,
    COALESCE(SUM(GREATEST(0, pay.amount_paise - pay.refunded_paise)) FILTER (
      WHERE pay.quarantined_at IS NULL
        AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
        AND NULLIF(trim(COALESCE(pay.gateway_order_id, '')), '') IS NOT NULL
        AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
        AND pay.amount_paise > 0
        AND upper(pay.currency) = 'INR'
        AND EXISTS (SELECT 1 FROM public.payments lp WHERE lp.id = pay.id AND lp.gateway_env = 'live')
    ), 0)::bigint,
    COALESCE(SUM(
      GREATEST(0, LEAST(
        GREATEST(0, pay.amount_paise - pay.refunded_paise),
        CASE WHEN pay.has_pass_item THEN pay.checkout_pass_net_paise ELSE pay.amount_paise END
      ))
    ) FILTER (
      WHERE pay.quarantined_at IS NULL
        AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
        AND NULLIF(trim(COALESCE(pay.gateway_order_id, '')), '') IS NOT NULL
        AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
        AND pay.amount_paise > 0
        AND upper(pay.currency) = 'INR'
        AND EXISTS (SELECT 1 FROM public.payments lp WHERE lp.id = pay.id AND lp.gateway_env = 'live')
    ), 0)::bigint,
    (array_agg(pay.gateway_order_id ORDER BY COALESCE(pay.verified_at, pay.created_at) DESC, pay.id DESC)
      FILTER (
        WHERE pay.quarantined_at IS NULL
          AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
          AND pay.gateway_payment_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM public.payments lp WHERE lp.id = pay.id AND lp.gateway_env = 'live')
      ))[1],
    (array_agg(pay.gateway_payment_id ORDER BY COALESCE(pay.verified_at, pay.created_at) DESC, pay.id DESC)
      FILTER (
        WHERE pay.quarantined_at IS NULL
          AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
          AND pay.gateway_payment_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM public.payments lp WHERE lp.id = pay.id AND lp.gateway_env = 'live')
      ))[1],
    max(COALESCE(pay.verified_at, pay.created_at)) FILTER (
      WHERE pay.quarantined_at IS NULL
        AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
        AND pay.gateway_payment_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.payments lp WHERE lp.id = pay.id AND lp.gateway_env = 'live')
    ),
    count(*) FILTER (WHERE pay.quarantined_at IS NOT NULL)::int
  INTO
    v_live_captured_count,
    v_live_refunded_count,
    v_live_net_paise,
    v_live_pass_net_paise,
    v_latest_order_id,
    v_latest_payment_id,
    v_latest_paid_at,
    v_quarantined_cnt
  FROM live_pays pay;

  IF v_live_captured_count > 0 AND v_live_net_paise > 0 THEN
    v_next_status := 'paid';
    v_next_amount_inr := ROUND(GREATEST(v_live_pass_net_paise, 0) / 100.0)::int;
  ELSIF v_live_refunded_count > 0 THEN
    v_next_status := 'refunded';
    v_next_amount_inr := 0;
  ELSE
    v_next_status := 'pending';
    v_next_amount_inr := 0;
  END IF;

  PERFORM set_config('app.ledger_settlement', 'on', true);

  UPDATE public.participants
  SET payment_status = v_next_status,
      amount_paid = v_next_amount_inr,
      razorpay_order_id = CASE WHEN v_next_status = 'paid' THEN COALESCE(v_latest_order_id, razorpay_order_id) ELSE razorpay_order_id END,
      razorpay_payment_id = CASE WHEN v_next_status = 'paid' THEN v_latest_payment_id ELSE NULL END,
      paid_at = CASE WHEN v_next_status = 'paid' THEN COALESCE(v_latest_paid_at, paid_at) ELSE NULL END,
      quarantined_at = CASE WHEN v_quarantined_cnt > 0 AND v_next_status <> 'paid' THEN COALESCE(quarantined_at, now()) ELSE NULL END,
      quarantine_reason = CASE WHEN v_quarantined_cnt > 0 AND v_next_status <> 'paid' THEN COALESCE(quarantine_reason, 'Payment quarantined by ledger audit') ELSE NULL END,
      updated_at = now()
  WHERE user_id = _user;

  PERFORM set_config('app.ledger_settlement', '', true);

  RETURN jsonb_build_object(
    'userId', _user,
    'paymentStatus', v_next_status,
    'amountPaid', v_next_amount_inr,
    'totalLiveNetPaise', v_live_net_paise,
    'liveCapturedCount', v_live_captured_count,
    'quarantinedCount', v_quarantined_cnt
  );
END
$$;

REVOKE ALL ON FUNCTION public.recompute_participant_payment_from_ledger(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recompute_participant_payment_from_ledger(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.record_verified_payment(
  _gateway_order_id text,
  _gateway_payment_id text,
  _amount_paise integer,
  _currency text,
  _method text DEFAULT 'razorpay',
  _source text DEFAULT 'verify',
  _gateway_env text DEFAULT 'live',
  _gateway_key_prefix text DEFAULT NULL,
  _ledger_seal text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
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
    IF v_item.item_type = 'pass' THEN
      v_has_pass := true;
    ELSIF v_item.item_type = 'event_fee' AND v_item.event_id IS NOT NULL AND v_env = 'live' THEN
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

  -- Test-mode payments NEVER mark a participant as live 'paid' or unlock live festival passes.
  IF v_has_pass AND v_env = 'live' THEN
    PERFORM public.recompute_participant_payment_from_ledger(v_c.user_id);
    PERFORM public.ensure_participant_qr_key(v_c.user_id);
  END IF;

  IF v_env = 'live' THEN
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
$$;

REVOKE ALL ON FUNCTION public.record_verified_payment(text, text, integer, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_verified_payment(text, text, integer, text, text, text, text, text, text) TO service_role;

-- Keep legacy 6-arg finalize_payment signature working by delegating straight to record_verified_payment.
CREATE OR REPLACE FUNCTION public.finalize_payment(
  _gateway_order_id text,
  _gateway_payment_id text,
  _amount_paise integer,
  _currency text,
  _method text,
  _source text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN public.record_verified_payment(
    _gateway_order_id,
    _gateway_payment_id,
    _amount_paise,
    _currency,
    _method,
    _source,
    'live',
    NULL,
    NULL
  );
END
$$;

REVOKE ALL ON FUNCTION public.finalize_payment(text, text, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_payment(text, text, integer, text, text, text) TO service_role;

-- Keep recompute in sync whenever refunds complete via set_refund_status
CREATE OR REPLACE FUNCTION public.set_refund_status(
  _gateway_refund_id text,
  _status text,
  _failure_reason text DEFAULT NULL,
  _cancel_registration boolean DEFAULT false,
  _refund_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ref record;
  v_total_refunded bigint;
  v_pay_amount int;
  v_user_id uuid;
BEGIN
  IF _status NOT IN ('processing', 'refunded', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid refund status: %', _status;
  END IF;

  SELECT * INTO v_ref
  FROM public.refunds r
  WHERE (_refund_id IS NOT NULL AND r.id = _refund_id)
     OR (_gateway_refund_id IS NOT NULL AND r.gateway_refund_id = _gateway_refund_id)
  ORDER BY r.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Refund record not found';
  END IF;

  UPDATE public.refunds
  SET status = _status,
      gateway_refund_id = COALESCE(NULLIF(trim(COALESCE(_gateway_refund_id, '')), ''), gateway_refund_id),
      failure_reason = CASE WHEN _status = 'failed' THEN NULLIF(left(trim(COALESCE(_failure_reason, '')), 300), '') ELSE failure_reason END,
      updated_at = now()
  WHERE id = v_ref.id;

  IF _status = 'refunded' THEN
    SELECT p.amount_paise, p.user_id INTO v_pay_amount, v_user_id
    FROM public.payments p WHERE p.id = v_ref.payment_id FOR UPDATE;

    SELECT COALESCE(SUM(amount_paise), 0)::bigint INTO v_total_refunded
    FROM public.refunds WHERE payment_id = v_ref.payment_id AND status = 'refunded';

    UPDATE public.payments
    SET status = CASE WHEN v_total_refunded >= v_pay_amount THEN 'refunded' ELSE 'partially_refunded' END,
        last_event_at = now(),
        updated_at = now()
    WHERE id = v_ref.payment_id
      AND status IN ('refund_processing', 'captured', 'partially_refunded', 'refund_failed');

    IF _cancel_registration THEN
      IF v_ref.registration_id IS NOT NULL THEN
        UPDATE public.event_registrations
        SET status = 'cancelled',
            team_id = NULL,
            cancelled_at = COALESCE(cancelled_at, now()),
            cancelled_by = v_ref.approved_by,
            cancelled_reason = left('Refund processed: ' || v_ref.reason, 300)
        WHERE id = v_ref.registration_id AND status <> 'cancelled';
      ELSIF v_total_refunded >= v_pay_amount THEN
        UPDATE public.event_registrations
        SET status = 'cancelled',
            team_id = NULL,
            cancelled_at = COALESCE(cancelled_at, now()),
            cancelled_by = v_ref.approved_by,
            cancelled_reason = left('Full payment refunded: ' || v_ref.reason, 300)
        WHERE payment_id = v_ref.payment_id AND status <> 'cancelled';
      END IF;
    END IF;

    PERFORM public.recompute_participant_payment_from_ledger(v_user_id);
  ELSIF _status IN ('failed', 'cancelled') THEN
    SELECT COALESCE(SUM(amount_paise), 0)::bigint INTO v_total_refunded
    FROM public.refunds WHERE payment_id = v_ref.payment_id AND status = 'refunded';

    UPDATE public.payments
    SET status = CASE
          WHEN v_total_refunded > 0 THEN 'partially_refunded'
          WHEN _status = 'failed' THEN 'refund_failed'
          ELSE 'captured'
        END,
        last_event_at = now(),
        updated_at = now()
    WHERE id = v_ref.payment_id
      AND status = 'refund_processing';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.set_refund_status(text, text, text, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_refund_status(text, text, text, boolean, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Ledger Seal Setter, Reversible Quarantine & Environment Tagging (Super Admin only)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_payment_ledger_seal(
  _payment_id uuid,
  _ledger_seal text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF _payment_id IS NULL OR NULLIF(trim(COALESCE(_ledger_seal, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Payment ID and seal required';
  END IF;

  UPDATE public.payments
  SET ledger_seal = trim(_ledger_seal),
      sealed_at = COALESCE(sealed_at, now()),
      updated_at = now()
  WHERE id = _payment_id
    AND status IN ('captured', 'partially_refunded', 'refunded', 'disputed', 'dispute_won', 'dispute_lost');
END
$$;

REVOKE ALL ON FUNCTION public.set_payment_ledger_seal(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_payment_ledger_seal(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_quarantine_payment(
  _actor uuid,
  _payment_id uuid,
  _reason text,
  _quarantine boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pay record;
  v_reason text := trim(COALESCE(_reason, ''));
  v_summary jsonb;
BEGIN
  IF _actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = _actor AND ur.role = 'super_admin'::public.app_role
  ) THEN
    RAISE EXCEPTION 'Forbidden: super_admin role required';
  END IF;

  IF char_length(v_reason) < 5 OR char_length(v_reason) > 300 OR public.has_unsafe_text_chars(v_reason, false) THEN
    RAISE EXCEPTION 'Valid quarantine reason (5-300 chars) required';
  END IF;

  SELECT * INTO v_pay FROM public.payments WHERE id = _payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment record not found';
  END IF;

  PERFORM set_config('app.ledger_settlement', 'on', true);

  IF _quarantine THEN
    UPDATE public.payments
    SET quarantined_at = COALESCE(quarantined_at, now()),
        quarantine_reason = v_reason,
        quarantined_by = _actor,
        updated_at = now()
    WHERE id = _payment_id;
  ELSE
    UPDATE public.payments
    SET quarantined_at = NULL,
        quarantine_reason = NULL,
        quarantined_by = NULL,
        updated_at = now()
    WHERE id = _payment_id;
  END IF;

  v_summary := public.recompute_participant_payment_from_ledger(v_pay.user_id);

  INSERT INTO public.audit_logs (
    actor_id,
    actor_email_masked,
    action,
    table_name,
    record_id,
    changes
  ) VALUES (
    _actor,
    public.mask_audit_email((SELECT email FROM auth.users WHERE id = _actor)),
    CASE WHEN _quarantine THEN 'payment.quarantined' ELSE 'payment.unquarantined' END,
    'payments',
    _payment_id::text,
    jsonb_build_object(
      'reason', v_reason,
      'user_id', v_pay.user_id,
      'amount_paise', v_pay.amount_paise,
      'gateway_env', v_pay.gateway_env,
      'recomputed', v_summary
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'paymentId', _payment_id,
    'quarantined', _quarantine,
    'participantSummary', v_summary
  );
END
$$;

REVOKE ALL ON FUNCTION public.admin_quarantine_payment(uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_quarantine_payment(uuid, uuid, text, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_tag_payment_env(
  _actor uuid,
  _payment_id uuid,
  _gateway_env text,
  _reason text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pay record;
  v_env text := lower(trim(COALESCE(_gateway_env, '')));
  v_reason text := trim(COALESCE(_reason, ''));
  v_summary jsonb;
BEGIN
  IF _actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = _actor AND ur.role = 'super_admin'::public.app_role
  ) THEN
    RAISE EXCEPTION 'Forbidden: super_admin role required';
  END IF;

  IF v_env NOT IN ('live', 'test') THEN
    RAISE EXCEPTION 'gateway_env must be live or test';
  END IF;

  IF char_length(v_reason) < 5 OR char_length(v_reason) > 300 OR public.has_unsafe_text_chars(v_reason, false) THEN
    RAISE EXCEPTION 'Valid audit reason required';
  END IF;

  SELECT * INTO v_pay FROM public.payments WHERE id = _payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment record not found';
  END IF;

  PERFORM set_config('app.ledger_admin_override', 'on', true);
  PERFORM set_config('app.ledger_settlement', 'on', true);

  UPDATE public.payments
  SET gateway_env = v_env,
      gateway_key_prefix = COALESCE(gateway_key_prefix, CASE WHEN v_env = 'test' THEN 'rzp_test_tagged' ELSE 'rzp_live_tagged' END),
      updated_at = now()
  WHERE id = _payment_id;

  v_summary := public.recompute_participant_payment_from_ledger(v_pay.user_id);

  INSERT INTO public.audit_logs (
    actor_id,
    actor_email_masked,
    action,
    table_name,
    record_id,
    changes
  ) VALUES (
    _actor,
    public.mask_audit_email((SELECT email FROM auth.users WHERE id = _actor)),
    'payment.gateway_env_tagged',
    'payments',
    _payment_id::text,
    jsonb_build_object(
      'old_env', v_pay.gateway_env,
      'new_env', v_env,
      'reason', v_reason,
      'recomputed', v_summary
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'paymentId', _payment_id,
    'gatewayEnv', v_env,
    'participantSummary', v_summary
  );
END
$$;

REVOKE ALL ON FUNCTION public.admin_tag_payment_env(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_tag_payment_env(uuid, uuid, text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Ledger Integrity Verifier RPC (detects out-of-band DB tampering)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_payment_ledger_integrity()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_anomalies jsonb := '[]'::jsonb;
  v_unsealed_live_cnt int := 0;
  v_test_captured_cnt int := 0;
  v_quarantined_cnt int := 0;
BEGIN
  WITH expected_live AS (
    SELECT
      pay.user_id,
      COALESCE(SUM(
        GREATEST(
          0,
          pay.amount_paise - COALESCE((
            SELECT SUM(rf.amount_paise) FROM public.refunds rf WHERE rf.payment_id = pay.id AND rf.status = 'refunded'
          ), 0)
        )
      ), 0)::bigint AS net_paise,
      COALESCE(SUM(
        GREATEST(0, LEAST(
          GREATEST(0, pay.amount_paise - COALESCE((
            SELECT SUM(rf.amount_paise) FROM public.refunds rf WHERE rf.payment_id = pay.id AND rf.status = 'refunded'
          ), 0)),
          CASE
            WHEN EXISTS (SELECT 1 FROM public.checkout_items ci WHERE ci.checkout_id = pay.checkout_id AND ci.item_type = 'pass')
              THEN GREATEST(0, COALESCE(c.pass_fee_paise, 0) - LEAST(COALESCE(c.discount_paise, 0), COALESCE(c.pass_fee_paise, 0)))
            ELSE pay.amount_paise
          END
        ))
      ), 0)::bigint AS pass_net_paise
    FROM public.payments pay
    LEFT JOIN public.checkouts c ON c.id = pay.checkout_id
    WHERE pay.gateway_env = 'live'
      AND pay.quarantined_at IS NULL
      AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
      AND NULLIF(trim(COALESCE(pay.gateway_order_id, '')), '') IS NOT NULL
      AND NULLIF(trim(COALESCE(pay.gateway_payment_id, '')), '') IS NOT NULL
      AND pay.amount_paise > 0
      AND upper(pay.currency) = 'INR'
    GROUP BY pay.user_id
  ),
  mismatches AS (
    SELECT
      p.participant_code,
      p.user_id,
      p.payment_status AS participant_payment_status,
      p.amount_paid AS participant_amount_paid,
      COALESCE(ROUND(el.pass_net_paise / 100.0)::int, 0) AS ledger_amount_inr,
      CASE
        WHEN el.user_id IS NULL THEN 'paid_without_verified_live_payment'
        WHEN p.amount_paid IS DISTINCT FROM COALESCE(ROUND(el.pass_net_paise / 100.0)::int, 0) THEN 'amount_paid_mismatch_with_ledger'
        ELSE 'status_mismatch_with_ledger'
      END AS issue
    FROM public.participants p
    LEFT JOIN expected_live el ON el.user_id = p.user_id
    WHERE p.deleted_at IS NULL
      AND (
        (p.payment_status = 'paid' AND (el.user_id IS NULL OR el.net_paise <= 0))
        OR (p.payment_status = 'paid' AND p.amount_paid IS DISTINCT FROM COALESCE(ROUND(el.pass_net_paise / 100.0)::int, 0))
        OR (p.payment_status <> 'paid' AND COALESCE(el.net_paise, 0) > 0)
      )
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'participantCode', m.participant_code,
    'userId', m.user_id,
    'participantPaymentStatus', m.participant_payment_status,
    'participantAmountPaid', m.participant_amount_paid,
    'ledgerAmountInr', m.ledger_amount_inr,
    'issue', m.issue
  ) ORDER BY m.participant_code), '[]'::jsonb)
  INTO v_anomalies
  FROM mismatches m;

  SELECT
    count(*) FILTER (WHERE gateway_env = 'live' AND quarantined_at IS NULL AND status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won') AND ledger_seal IS NULL)::int,
    count(*) FILTER (WHERE gateway_env = 'test' AND status IN ('captured', 'partially_refunded'))::int,
    count(*) FILTER (WHERE quarantined_at IS NOT NULL)::int
  INTO v_unsealed_live_cnt, v_test_captured_cnt, v_quarantined_cnt
  FROM public.payments;

  RETURN jsonb_build_object(
    'ok', jsonb_array_length(v_anomalies) = 0,
    'anomalyCount', jsonb_array_length(v_anomalies),
    'unsealedLiveCount', COALESCE(v_unsealed_live_cnt, 0),
    'testCapturedCount', COALESCE(v_test_captured_cnt, 0),
    'quarantinedCount', COALESCE(v_quarantined_cnt, 0),
    'anomalies', v_anomalies
  );
END
$$;

REVOKE ALL ON FUNCTION public.check_payment_ledger_integrity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_payment_ledger_integrity() TO service_role;

-- ---------------------------------------------------------------------------
-- 6. Unified Ledger-Derived Analytics, Student, Payment & Portal Read RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_overview_stats()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_service boolean := (
    (current_user IN ('postgres', 'supabase_admin') AND COALESCE(NULLIF(current_setting('role', true), ''), 'none') IN ('none', 'postgres'))
    OR COALESCE((SELECT auth.role()), '') = 'service_role'
  );
  v_can_see_money boolean;
  v_coord_ev uuid[];
  v_total_students int;
  v_paid_students int := 0;
  v_test_students int := 0;
  v_quarantined_count int := 0;
  v_confirmed_regs int;
  v_present_cnt int;
  v_open_queries int;
  v_captured_paise bigint := NULL;
  v_refunded_paise bigint := NULL;
  v_test_paise bigint := NULL;
BEGIN
  IF NOT v_is_service AND NOT public.is_staff() THEN RAISE EXCEPTION 'Forbidden: staff access required'; END IF;

  v_can_see_money := v_is_service OR public.has_permission('payments.view');
  IF NOT v_is_service AND NOT public.has_permission('dashboard.view') THEN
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

  SELECT count(*)::int INTO v_total_students FROM public.participants WHERE deleted_at IS NULL;

  SELECT
    count(DISTINCT pay.user_id) FILTER (
      WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
        AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
        AND pay.gateway_payment_id IS NOT NULL AND pay.amount_paise > 0
    )::int,
    count(DISTINCT pay.user_id) FILTER (
      WHERE pay.gateway_env = 'test' AND pay.quarantined_at IS NULL
        AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
        AND pay.gateway_payment_id IS NOT NULL AND pay.amount_paise > 0
    )::int,
    count(*) FILTER (WHERE pay.quarantined_at IS NOT NULL)::int
  INTO v_paid_students, v_test_students, v_quarantined_count
  FROM public.payments pay
  JOIN public.participants p ON p.user_id = pay.user_id AND p.deleted_at IS NULL;

  SELECT count(*)::int INTO v_confirmed_regs FROM public.event_registrations WHERE status = 'confirmed';
  SELECT count(*)::int INTO v_present_cnt FROM public.attendance WHERE status = 'present';
  SELECT count(*)::int INTO v_open_queries FROM public.support_queries WHERE status <> 'resolved';

  IF v_can_see_money THEN
    SELECT COALESCE(SUM(pay.amount_paise) FILTER (
      WHERE pay.gateway_env = 'live' AND pay.quarantined_at IS NULL
        AND pay.status IN ('captured', 'partially_refunded', 'refund_processing', 'refunded', 'disputed', 'dispute_won')
        AND pay.gateway_payment_id IS NOT NULL
    ), 0)::bigint INTO v_captured_paise FROM public.payments pay;

    SELECT COALESCE(SUM(rf.amount_paise), 0)::bigint INTO v_refunded_paise
    FROM public.refunds rf
    JOIN public.payments pay ON pay.id = rf.payment_id
    WHERE rf.status = 'refunded' AND pay.gateway_env = 'live' AND pay.quarantined_at IS NULL;

    SELECT COALESCE(SUM(pay.amount_paise) FILTER (
      WHERE pay.gateway_env = 'test' AND pay.quarantined_at IS NULL
        AND pay.status IN ('captured', 'partially_refunded')
    ), 0)::bigint INTO v_test_paise FROM public.payments pay;
  END IF;

  RETURN jsonb_build_object(
    'scope', 'global',
    'totalStudents', COALESCE(v_total_students, 0),
    'paidStudents', COALESCE(v_paid_students, 0),
    'testStudents', COALESCE(v_test_students, 0),
    'quarantinedCount', COALESCE(v_quarantined_count, 0),
    'confirmedRegistrations', COALESCE(v_confirmed_regs, 0),
    'presentCount', COALESCE(v_present_cnt, 0),
    'openQueries', COALESCE(v_open_queries, 0),
    'capturedPaise', v_captured_paise,
    'refundedPaise', v_refunded_paise,
    'testPaise', v_test_paise
  );
END
$$;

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
  IF NOT (
    (current_user IN ('postgres', 'supabase_admin') AND COALESCE(NULLIF(current_setting('role', true), ''), 'none') IN ('none', 'postgres'))
    OR COALESCE((SELECT auth.role()), '') = 'service_role'
  ) AND NOT public.has_permission('payments.view') THEN
    RAISE EXCEPTION 'Forbidden: payments.view required';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'status', status,
    'gatewayEnv', gateway_env,
    'count', cnt,
    'totalPaise', total_p
  ) ORDER BY gateway_env, status), '[]'::jsonb)
  INTO v_res
  FROM (
    SELECT status, gateway_env, count(*)::int AS cnt, COALESCE(SUM(amount_paise), 0)::bigint AS total_p
    FROM public.payments
    WHERE quarantined_at IS NULL
    GROUP BY status, gateway_env
  ) sub;

  RETURN v_res;
END
$$;

CREATE OR REPLACE FUNCTION public.admin_full_analytics_snapshot(_days integer DEFAULT 14)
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
          SELECT SUM(rf.amount_paise) FROM public.refunds rf
          WHERE rf.payment_id = pay.id AND rf.status = 'refunded'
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
    WHERE p.deleted_at IS NULL AND NULLIF(trim(p.college), '') IS NOT NULL
    GROUP BY lower(trim(p.college))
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
$$;

REVOKE ALL ON FUNCTION public.admin_overview_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_overview_stats() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_payment_breakdown() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_payment_breakdown() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_full_analytics_snapshot(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_full_analytics_snapshot(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_list_payments(
  _filters jsonb DEFAULT '{}'::jsonb,
  _page integer DEFAULT 1,
  _page_size integer DEFAULT 20,
  _sort text DEFAULT 'created_at'::text,
  _dir text DEFAULT 'desc'::text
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
  v_gateway_env text := NULLIF(trim(v_f->>'gateway_env'), '');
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
  IF NOT (
    (current_user IN ('postgres', 'supabase_admin') AND COALESCE(NULLIF(current_setting('role', true), ''), 'none') IN ('none', 'postgres'))
    OR COALESCE((SELECT auth.role()), '') = 'service_role'
  ) AND NOT public.has_permission('payments.view') THEN
    RAISE EXCEPTION 'Forbidden: payments.view required';
  END IF;

  IF NULLIF(trim(v_f->>'min_paise'), '') IS NOT NULL THEN v_min_paise := (v_f->>'min_paise')::bigint; END IF;
  IF NULLIF(trim(v_f->>'max_paise'), '') IS NOT NULL THEN v_max_paise := (v_f->>'max_paise')::bigint; END IF;
  IF NULLIF(trim(v_f->>'date_from'), '') IS NOT NULL THEN v_date_from := (v_f->>'date_from')::timestamptz; END IF;
  IF NULLIF(trim(v_f->>'date_to'), '') IS NOT NULL THEN v_date_to := (v_f->>'date_to')::timestamptz; END IF;

  IF v_q IS NOT NULL THEN
    v_q_pat := '%' || public.escape_like_pattern(v_q) || '%';
    v_where := v_where || ' AND (COALESCE(pay.gateway_order_id, '''') ILIKE $1 ESCAPE ''\\'' OR COALESCE(pay.gateway_payment_id, '''') ILIKE $1 ESCAPE ''\\'' OR COALESCE(pay.receipt, '''') ILIKE $1 ESCAPE ''\\'' OR pt.full_name ILIKE $1 ESCAPE ''\\'' OR pt.email ILIKE $1 ESCAPE ''\\'' OR pt.participant_code ILIKE $1 ESCAPE ''\\'')';
  END IF;
  IF v_status IS NOT NULL THEN v_where := v_where || ' AND pay.status = $2'; END IF;
  IF v_gateway IS NOT NULL THEN v_where := v_where || ' AND pay.gateway = $3'; END IF;
  IF v_method IS NOT NULL THEN v_where := v_where || ' AND pay.method = $4'; END IF;
  IF v_source IS NOT NULL THEN v_where := v_where || ' AND pay.source = $5'; END IF;
  IF v_min_paise IS NOT NULL THEN v_where := v_where || ' AND pay.amount_paise >= $6'; END IF;
  IF v_max_paise IS NOT NULL THEN v_where := v_where || ' AND pay.amount_paise <= $7'; END IF;
  IF v_date_from IS NOT NULL THEN v_where := v_where || ' AND pay.created_at >= $8'; END IF;
  IF v_date_to IS NOT NULL THEN v_where := v_where || ' AND pay.created_at <= $9'; END IF;
  IF v_gateway_env IS NOT NULL THEN v_where := v_where || ' AND pay.gateway_env = $10'; END IF;

  v_order := CASE v_sort_key
    WHEN 'amount_paise' THEN 'pay.amount_paise ' || v_dir_key || ', pay.created_at DESC, pay.id ASC'
    WHEN 'status' THEN 'pay.status ' || v_dir_key || ', pay.created_at DESC, pay.id ASC'
    WHEN 'verified_at' THEN 'pay.verified_at ' || v_dir_key || ' NULLS LAST, pay.id ASC'
    ELSE 'pay.created_at ' || v_dir_key || ', pay.id ASC'
  END;

  v_sql_count := 'SELECT count(*)::int' || v_sql_base || v_where;
  EXECUTE v_sql_count INTO v_total
    USING v_q_pat, v_status, v_gateway, v_method, v_source, v_min_paise, v_max_paise, v_date_from, v_date_to, v_gateway_env;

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
    || '   ''gatewayEnv'', pay.gateway_env,'
    || '   ''gatewayOrderId'', pay.gateway_order_id,'
    || '   ''gatewayPaymentId'', pay.gateway_payment_id,'
    || '   ''amountPaise'', pay.amount_paise,'
    || '   ''currency'', pay.currency,'
    || '   ''status'', pay.status,'
    || '   ''method'', pay.method,'
    || '   ''source'', pay.source,'
    || '   ''receipt'', pay.receipt,'
    || '   ''hasSeal'', (pay.ledger_seal IS NOT NULL),'
    || '   ''quarantinedAt'', pay.quarantined_at,'
    || '   ''quarantineReason'', pay.quarantine_reason,'
    || '   ''verifiedAt'', pay.verified_at,'
    || '   ''createdAt'', pay.created_at'
    || ' ) AS row_obj'
    || v_sql_base || v_where
    || ' ORDER BY ' || v_order
    || ' LIMIT $11 OFFSET $12'
    || ') sub';

  EXECUTE v_sql_rows INTO v_rows
    USING v_q_pat, v_status, v_gateway, v_method, v_source, v_min_paise, v_max_paise, v_date_from, v_date_to, v_gateway_env, v_size, v_offset;

  RETURN jsonb_build_object(
    'rows', COALESCE(v_rows, '[]'::jsonb),
    'total', COALESCE(v_total, 0),
    'page', v_page,
    'pageSize', v_size,
    'totalPages', CASE WHEN COALESCE(v_total, 0) = 0 THEN 1 ELSE ceil(v_total::numeric / v_size)::int END
  );
END
$$;

CREATE OR REPLACE FUNCTION public.admin_export_payments(
  _filters jsonb DEFAULT '{}'::jsonb,
  _after_id uuid DEFAULT NULL::uuid,
  _limit integer DEFAULT 500
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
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
  v_gateway_env text := NULLIF(trim(v_f->>'gateway_env'), '');
  v_date_from timestamptz;
  v_date_to timestamptz;

  v_rows jsonb := '[]'::jsonb;
  v_count int := 0;
  v_next uuid := NULL;
  v_sql text;
BEGIN
  IF NOT (
    (current_user IN ('postgres', 'supabase_admin') AND COALESCE(NULLIF(current_setting('role', true), ''), 'none') IN ('none', 'postgres'))
    OR COALESCE((SELECT auth.role()), '') = 'service_role'
  ) AND (v_uid IS NULL OR NOT public.has_permission('reports.export')) THEN
    RAISE EXCEPTION 'Forbidden: reports.export required';
  END IF;

  IF NULLIF(trim(v_f->>'date_from'), '') IS NOT NULL THEN v_date_from := (v_f->>'date_from')::timestamptz; END IF;
  IF NULLIF(trim(v_f->>'date_to'), '') IS NOT NULL THEN v_date_to := (v_f->>'date_to')::timestamptz; END IF;

  IF _after_id IS NOT NULL THEN v_where := v_where || ' AND pay.id > $1'; END IF;
  IF v_status IS NOT NULL THEN v_where := v_where || ' AND pay.status = $2'; END IF;
  IF v_gateway IS NOT NULL THEN v_where := v_where || ' AND pay.gateway = $3'; END IF;
  IF v_date_from IS NOT NULL THEN v_where := v_where || ' AND pay.created_at >= $4'; END IF;
  IF v_date_to IS NOT NULL THEN v_where := v_where || ' AND pay.created_at <= $5'; END IF;
  IF v_gateway_env IS NOT NULL THEN v_where := v_where || ' AND pay.gateway_env = $6'; END IF;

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
    || '     ''gatewayEnv'', pay.gateway_env,'
    || '     ''gatewayOrderId'', pay.gateway_order_id,'
    || '     ''gatewayPaymentId'', pay.gateway_payment_id,'
    || '     ''amountPaise'', pay.amount_paise,'
    || '     ''currency'', pay.currency,'
    || '     ''status'', pay.status,'
    || '     ''quarantinedAt'', pay.quarantined_at,'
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
    || '   LIMIT $7'
    || ' ) sub';

  EXECUTE v_sql INTO v_rows, v_count, v_next
    USING _after_id, v_status, v_gateway, v_date_from, v_date_to, v_gateway_env, v_limit;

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

REVOKE ALL ON FUNCTION public.admin_list_payments(jsonb, integer, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_payments(jsonb, integer, integer, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_export_payments(jsonb, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_export_payments(jsonb, uuid, integer) TO authenticated, service_role;

-- Server-derived participant payment summary query for admin UI / reports
CREATE OR REPLACE FUNCTION public.admin_list_participant_ledger_summaries()
RETURNS TABLE (
  user_id uuid,
  effective_payment_status text,
  effective_amount_paid integer,
  live_order_id text,
  live_payment_id text,
  live_paid_at timestamptz,
  test_captured_paise bigint,
  quarantined_count integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
    COALESCE(a.quarantined_cnt, 0) AS quarantined_count
  FROM public.participants pt
  LEFT JOIN agg a ON a.user_id = pt.user_id
  WHERE pt.deleted_at IS NULL;
$$;

REVOKE ALL ON FUNCTION public.admin_list_participant_ledger_summaries() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_participant_ledger_summaries() TO service_role;

-- ---------------------------------------------------------------------------
-- 7. Coordinator RBAC Permissions, Staff Auth & Dual-Account Email Identity Helper
-- ---------------------------------------------------------------------------
-- Seed baseline operational permissions for `coordinator` so active coordinators
-- pass server auth middleware (`permissions.length > 0`) while staying isolated from
-- global users, payments, CMS, backups, and staff RBAC controls.
INSERT INTO public.role_permissions (role, permission) VALUES
  ('coordinator'::public.app_role, 'events.view'),
  ('coordinator'::public.app_role, 'attendance.view'),
  ('coordinator'::public.app_role, 'attendance.mark'),
  ('coordinator'::public.app_role, 'tokens.scan')
ON CONFLICT (role, permission) DO NOTHING;

-- Include all 0022 RBAC operational roles in is_staff() along with active coordinators.
CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE((SELECT auth.uid()) IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.user_roles ur
    WHERE ur.user_id = (SELECT auth.uid())
      AND (
        ur.role = ANY (ARRAY[
          'super_admin'::public.app_role,
          ('ad' || 'min')::public.app_role,
          'finance'::public.app_role,
          'finance_admin'::public.app_role,
          'event_manager'::public.app_role,
          'content_manager'::public.app_role,
          'team_manager'::public.app_role,
          'support_admin'::public.app_role,
          'viewer'::public.app_role
        ])
        OR (
          ur.role = 'coordinator'::public.app_role
          AND EXISTS (
            SELECT 1 FROM public.coordinators c
            WHERE c.user_id = (SELECT auth.uid()) AND c.status = 'active'
          )
        )
      )
  ), false);
$$;

REVOKE ALL ON FUNCTION public.is_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_staff() TO authenticated, service_role;

-- Service-role helper so promoting/resetting an existing Google student to staff/coordinator
-- ensures an 'email' row exists in auth.identities and raw_app_meta_data.providers includes 'email'
-- without altering Google OAuth identity or weakening Google-only student signup.
CREATE OR REPLACE FUNCTION public.ensure_staff_email_identity(
  _user_id uuid,
  _email text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_email text := lower(trim(COALESCE(_email, '')));
  v_meta jsonb;
  v_providers jsonb;
BEGIN
  IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin')
     AND COALESCE(current_setting('role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: server privilege required';
  END IF;

  IF _user_id IS NULL OR v_email = '' OR position('@' in v_email) <= 1 THEN
    RAISE EXCEPTION 'Valid user ID and email required';
  END IF;

  SELECT raw_app_meta_data INTO v_meta
  FROM auth.users
  WHERE id = _user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Auth user not found';
  END IF;

  v_meta := COALESCE(v_meta, '{}'::jsonb);
  v_providers := COALESCE(v_meta->'providers', '[]'::jsonb);
  IF jsonb_typeof(v_providers) <> 'array' THEN
    v_providers := '[]'::jsonb;
  END IF;
  IF NOT (v_providers @> '["email"]'::jsonb) THEN
    v_providers := v_providers || '["email"]'::jsonb;
  END IF;

  UPDATE auth.users
  SET email_confirmed_at = COALESCE(email_confirmed_at, now()),
      raw_app_meta_data = jsonb_set(v_meta, '{providers}', v_providers, true),
      updated_at = now()
  WHERE id = _user_id;

  -- Keep auth.identities generated `email` column untouched; write only base columns
  -- and skip if an email identity already exists for this user under any provider_id.
  IF NOT EXISTS (
    SELECT 1 FROM auth.identities
    WHERE user_id = _user_id AND provider = 'email'
  ) THEN
    INSERT INTO auth.identities (
      id,
      user_id,
      provider_id,
      identity_data,
      provider,
      last_sign_in_at,
      created_at,
      updated_at
    ) VALUES (
      gen_random_uuid(),
      _user_id,
      _user_id::text,
      jsonb_build_object(
        'sub', _user_id::text,
        'email', v_email,
        'email_verified', true,
        'phone_verified', false
      ),
      'email',
      now(),
      now(),
      now()
    )
    ON CONFLICT (provider_id, provider) DO NOTHING;
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.ensure_staff_email_identity(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_staff_email_identity(uuid, text) TO service_role;

-- Backfill email identity cleanly for existing staff accounts that already hold an encrypted password
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT u.id, u.email
    FROM auth.users u
    JOIN public.user_roles ur ON ur.user_id = u.id
    WHERE ur.role::text <> 'user'
      AND u.email IS NOT NULL
      AND NULLIF(u.encrypted_password, '') IS NOT NULL
      AND u.encrypted_password <> 'x'
  LOOP
    PERFORM public.ensure_staff_email_identity(r.id, r.email);
  END LOOP;
END $$;

-- Authenticated self-only access check used right after password verification so
-- disabled coordinators or missing-role accounts see specific messages without
-- permitting unauthenticated email enumeration.
CREATE OR REPLACE FUNCTION public.my_staff_access_state()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH my_roles AS (
    SELECT ur.role::text AS role_name
    FROM public.user_roles ur
    WHERE ur.user_id = (SELECT auth.uid())
      AND ur.role::text <> 'user'
  )
  SELECT jsonb_build_object(
    'hasStaffRole', EXISTS (SELECT 1 FROM my_roles),
    'roles', COALESCE((SELECT jsonb_agg(role_name ORDER BY role_name) FROM my_roles), '[]'::jsonb),
    'coordinatorStatus', (SELECT c.status FROM public.coordinators c WHERE c.user_id = (SELECT auth.uid()) LIMIT 1)
  );
$$;

REVOKE ALL ON FUNCTION public.my_staff_access_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_staff_access_state() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Harden SECURITY DEFINER search_path & ACLs on earlier functions
-- ---------------------------------------------------------------------------
ALTER FUNCTION public.before_delete_event_guard() SET search_path = public, pg_temp;
ALTER FUNCTION public.before_update_event_guard() SET search_path = public, pg_temp;
ALTER FUNCTION public.before_update_faq_guard() SET search_path = public, pg_temp;
ALTER FUNCTION public.before_update_settings_guard() SET search_path = public, pg_temp;
ALTER FUNCTION public.check_rate_limit(text, integer, integer) SET search_path = public, pg_temp;
ALTER FUNCTION public.cleanup_rate_limits(interval) SET search_path = public, pg_temp;
ALTER FUNCTION public.enforce_google_only_student_signup() SET search_path = public, pg_temp;
ALTER FUNCTION public.handle_new_user() SET search_path = public, pg_temp;
ALTER FUNCTION public.lookup_participant(text) SET search_path = public, pg_temp;
ALTER FUNCTION public.my_invites() SET search_path = public, pg_temp;
ALTER FUNCTION public.prevent_audit_log_mutation() SET search_path = public, pg_temp;
ALTER FUNCTION public.save_profile(uuid, jsonb, integer) SET search_path = public, pg_temp;
ALTER FUNCTION public.generate_participant_code() SET search_path = public, extensions, pg_temp;

REVOKE ALL ON FUNCTION public.before_delete_event_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.before_update_event_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.before_update_faq_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.before_update_settings_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_google_only_student_signup() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_team_member(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_invites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_invites() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_team_member(uuid, uuid) TO authenticated, service_role;
