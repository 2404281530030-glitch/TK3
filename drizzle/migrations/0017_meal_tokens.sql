-- Phase 6: Meal slots, meal tokens, reissue audit chain, atomic scan & verification

-- ---------------------------------------------------------------------------
-- 1. Tables: meal_slots, meal_token_counters, meal_tokens, meal_token_scans
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.meal_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  code_prefix text NOT NULL DEFAULT 'DIN' CHECK (code_prefix ~ '^[A-Z]{2,4}$'),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 80 AND NOT public.has_unsafe_text_chars(name, false)),
  meal_date date NOT NULL,
  starts_at timestamptz NULL,
  ends_at timestamptz NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed')),
  eligibility text NOT NULL DEFAULT 'paid' CHECK (eligibility IN ('paid', 'present')),
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meal_slots_time_bounds CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at >= starts_at)
);

CREATE INDEX IF NOT EXISTS idx_meal_slots_status_date ON public.meal_slots (status, meal_date);
CREATE INDEX IF NOT EXISTS idx_meal_slots_event ON public.meal_slots (event_id) WHERE event_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_meal_slots_version ON public.meal_slots;
CREATE TRIGGER trg_meal_slots_version
  BEFORE UPDATE ON public.meal_slots
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

REVOKE ALL ON TABLE public.meal_slots FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.meal_slots TO authenticated;
GRANT ALL ON TABLE public.meal_slots TO service_role;
ALTER TABLE public.meal_slots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "meal_slots staff read" ON public.meal_slots;
CREATE POLICY "meal_slots staff read"
  ON public.meal_slots
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('tokens.manage'))
    OR (SELECT public.has_permission('tokens.scan'))
    OR (SELECT public.has_permission('dashboard.view'))
  );

CREATE TABLE IF NOT EXISTS public.meal_token_counters (
  slot_id uuid PRIMARY KEY REFERENCES public.meal_slots(id) ON DELETE CASCADE,
  last_value int NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.meal_token_counters FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.meal_token_counters TO service_role;
ALTER TABLE public.meal_token_counters ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.next_meal_token_serial(_slot uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_slot record;
  v_ev_prefix text := 'FEST';
  v_edition int;
  v_seq int;
BEGIN
  SELECT ms.code_prefix, ms.event_id INTO v_slot FROM public.meal_slots ms WHERE ms.id = _slot;
  IF NOT FOUND THEN RAISE EXCEPTION 'Meal slot not found'; END IF;

  IF v_slot.event_id IS NOT NULL THEN
    SELECT code_prefix INTO v_ev_prefix FROM public.events WHERE id = v_slot.event_id;
  END IF;
  SELECT COALESCE(event_edition, 3) INTO v_edition FROM public.settings WHERE id = 1;

  INSERT INTO public.meal_token_counters (slot_id, last_value, updated_at)
  VALUES (_slot, 1, now())
  ON CONFLICT (slot_id)
  DO UPDATE SET last_value = public.meal_token_counters.last_value + 1, updated_at = now()
  RETURNING last_value INTO v_seq;

  RETURN COALESCE(v_ev_prefix, 'FEST') || '-' || v_slot.code_prefix || '-' || COALESCE(v_edition, 3)::text || '-' || lpad(v_seq::text, 4, '0');
END
$$;

REVOKE ALL ON FUNCTION public.next_meal_token_serial(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_meal_token_serial(uuid) TO service_role;

CREATE TABLE IF NOT EXISTS public.meal_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id uuid NOT NULL REFERENCES public.meal_slots(id) ON DELETE RESTRICT,
  registration_id uuid NOT NULL REFERENCES public.event_registrations(id) ON DELETE RESTRICT,
  serial text NOT NULL UNIQUE CHECK (char_length(trim(serial)) BETWEEN 6 AND 40 AND NOT public.has_unsafe_text_chars(serial, false)),
  verify_code text NOT NULL UNIQUE CHECK (char_length(trim(verify_code)) >= 8 AND NOT public.has_unsafe_text_chars(verify_code, false)),
  secret text NOT NULL UNIQUE CHECK (char_length(trim(secret)) >= 20 AND NOT public.has_unsafe_text_chars(secret, false)),
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'used', 'cancelled')),
  replaced_by uuid NULL REFERENCES public.meal_tokens(id) ON DELETE SET NULL,
  used_at timestamptz NULL,
  used_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  cancelled_at timestamptz NULL,
  cancelled_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  cancel_reason text NULL CHECK (
    cancel_reason IS NULL OR (char_length(trim(cancel_reason)) BETWEEN 3 AND 300 AND NOT public.has_unsafe_text_chars(cancel_reason, false))
  ),
  created_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_meal_tokens_active
  ON public.meal_tokens (slot_id, registration_id)
  WHERE status IN ('issued', 'used');
CREATE INDEX IF NOT EXISTS idx_meal_tokens_reg ON public.meal_tokens (registration_id);
CREATE INDEX IF NOT EXISTS idx_meal_tokens_slot_status ON public.meal_tokens (slot_id, status);

DROP TRIGGER IF EXISTS trg_meal_tokens_version ON public.meal_tokens;
CREATE TRIGGER trg_meal_tokens_version
  BEFORE UPDATE ON public.meal_tokens
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

REVOKE ALL ON TABLE public.meal_tokens FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.meal_tokens TO authenticated;
GRANT ALL ON TABLE public.meal_tokens TO service_role;
ALTER TABLE public.meal_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "meal_tokens read own or token_staff" ON public.meal_tokens;
CREATE POLICY "meal_tokens read own or token_staff"
  ON public.meal_tokens
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('tokens.manage'))
    OR (SELECT public.has_permission('tokens.scan'))
    OR EXISTS (
      SELECT 1 FROM public.event_registrations r
      WHERE r.id = registration_id AND r.user_id = (SELECT auth.uid())
    )
  );

CREATE TABLE IF NOT EXISTS public.meal_token_scans (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_id uuid NULL REFERENCES public.meal_tokens(id) ON DELETE SET NULL,
  scanned_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  result text NOT NULL CHECK (result IN ('ok', 'already_used', 'cancelled', 'invalid', 'not_eligible')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_meal_token_scans_token ON public.meal_token_scans (token_id) WHERE token_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_meal_token_scans_created ON public.meal_token_scans (created_at DESC);

REVOKE ALL ON TABLE public.meal_token_scans FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.meal_token_scans TO authenticated;
GRANT ALL ON TABLE public.meal_token_scans TO service_role;
ALTER TABLE public.meal_token_scans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "meal_token_scans staff read" ON public.meal_token_scans;
CREATE POLICY "meal_token_scans staff read"
  ON public.meal_token_scans
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('tokens.manage'))
    OR (SELECT public.has_permission('tokens.scan'))
  );

-- ---------------------------------------------------------------------------
-- 2. Meal token issue, reissue, atomic use & verification RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.issue_meal_tokens(_actor uuid, _slot uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_slot record;
  v_reg record;
  v_issued int := 0;
  v_skipped int := 0;
BEGIN
  IF _actor IS NULL OR NOT public.has_permission_for(_actor, 'tokens.manage') THEN
    RAISE EXCEPTION 'Forbidden: tokens.manage permission required';
  END IF;

  SELECT * INTO v_slot FROM public.meal_slots WHERE id = _slot FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Meal slot not found'; END IF;
  IF v_slot.status = 'closed' THEN RAISE EXCEPTION 'Meal slot is closed'; END IF;

  FOR v_reg IN
    SELECT r.id AS registration_id
    FROM public.event_registrations r
    JOIN public.participants p ON p.user_id = r.user_id
    WHERE r.status = 'confirmed'
      AND p.payment_status = 'paid'
      AND (v_slot.event_id IS NULL OR r.event_id = v_slot.event_id)
      AND (
        v_slot.eligibility = 'paid'
        OR EXISTS (
          SELECT 1 FROM public.attendance a
          WHERE a.registration_id = r.id AND a.status = 'present'
        )
      )
    ORDER BY r.created_at, r.id
  LOOP
    IF EXISTS (
      SELECT 1 FROM public.meal_tokens mt
      WHERE mt.slot_id = _slot AND mt.registration_id = v_reg.registration_id AND mt.status IN ('issued', 'used')
    ) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    INSERT INTO public.meal_tokens (
      slot_id, registration_id, serial, verify_code, secret, status, created_by
    ) VALUES (
      _slot,
      v_reg.registration_id,
      public.next_meal_token_serial(_slot),
      public.generate_verify_code(10),
      public.generate_opaque_token('TKM-', 24),
      'issued',
      _actor
    );

    v_issued := v_issued + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'slotId', _slot, 'issued', v_issued, 'skippedExisting', v_skipped);
END
$$;

REVOKE ALL ON FUNCTION public.issue_meal_tokens(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_meal_tokens(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.reissue_meal_token(
  _actor uuid,
  _token uuid,
  _reason text,
  _force boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reason text;
  v_old record;
  v_new record;
BEGIN
  IF _actor IS NULL OR NOT public.has_permission_for(_actor, 'tokens.manage') THEN
    RAISE EXCEPTION 'Forbidden: tokens.manage permission required';
  END IF;
  v_reason := trim(COALESCE(_reason, ''));
  IF char_length(v_reason) < 3 OR char_length(v_reason) > 300 OR public.has_unsafe_text_chars(v_reason, false) THEN
    RAISE EXCEPTION 'Valid reissue reason required';
  END IF;

  SELECT * INTO v_old FROM public.meal_tokens WHERE id = _token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Meal token not found'; END IF;
  IF v_old.status = 'cancelled' THEN RAISE EXCEPTION 'Token is already cancelled'; END IF;

  IF v_old.status = 'used' AND NOT COALESCE(_force, false) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'already_used_warning', true,
      'used_at', v_old.used_at,
      'message', 'Token was already used; pass _force=true to confirm override reissue.'
    );
  END IF;

  -- Cancel old token FIRST so partial unique index frees (slot_id, registration_id)
  UPDATE public.meal_tokens
  SET status = 'cancelled',
      cancelled_at = now(),
      cancelled_by = _actor,
      cancel_reason = v_reason
  WHERE id = v_old.id;

  INSERT INTO public.meal_tokens (
    slot_id, registration_id, serial, verify_code, secret, status, created_by
  ) VALUES (
    v_old.slot_id,
    v_old.registration_id,
    public.next_meal_token_serial(v_old.slot_id),
    public.generate_verify_code(10),
    public.generate_opaque_token('TKM-', 24),
    'issued',
    _actor
  )
  RETURNING * INTO v_new;

  UPDATE public.meal_tokens SET replaced_by = v_new.id WHERE id = v_old.id;

  RETURN jsonb_build_object(
    'ok', true,
    'oldTokenId', v_old.id,
    'newTokenId', v_new.id,
    'serial', v_new.serial,
    'verifyCode', v_new.verify_code,
    'wasUsedBeforeReissue', (v_old.status = 'used')
  );
END
$$;

REVOKE ALL ON FUNCTION public.reissue_meal_token(uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reissue_meal_token(uuid, uuid, text, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.use_meal_token(_actor uuid, _secret text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_secret text;
  v_updated record;
  v_existing record;
  v_part record;
  v_slot record;
BEGIN
  IF _actor IS NULL OR NOT public.has_permission_for(_actor, 'tokens.scan') THEN
    RAISE EXCEPTION 'Forbidden: tokens.scan permission required';
  END IF;

  v_secret := trim(COALESCE(_secret, ''));
  IF char_length(v_secret) < 16 THEN
    INSERT INTO public.meal_token_scans (token_id, scanned_by, result) VALUES (NULL, _actor, 'invalid');
    RETURN jsonb_build_object('result', 'invalid');
  END IF;

  -- Atomic update when token is 'issued' and its slot is 'open'
  UPDATE public.meal_tokens mt
  SET status = 'used',
      used_at = now(),
      used_by = _actor
  FROM public.meal_slots ms
  WHERE mt.slot_id = ms.id
    AND mt.secret = v_secret
    AND mt.status = 'issued'
    AND ms.status = 'open'
  RETURNING mt.id, mt.slot_id, mt.registration_id, mt.serial, mt.used_at INTO v_updated;

  IF FOUND THEN
    INSERT INTO public.meal_token_scans (token_id, scanned_by, result) VALUES (v_updated.id, _actor, 'ok');

    SELECT p.full_name, p.participant_code, r.registration_code
    INTO v_part
    FROM public.event_registrations r
    JOIN public.participants p ON p.user_id = r.user_id
    WHERE r.id = v_updated.registration_id;

    RETURN jsonb_build_object(
      'result', 'ok',
      'tokenId', v_updated.id,
      'serial', v_updated.serial,
      'usedAt', v_updated.used_at,
      'participant', jsonb_build_object('full_name', v_part.full_name, 'participant_code', v_part.participant_code)
    );
  END IF;

  -- Otherwise inspect why it failed and record exact scan audit
  SELECT mt.*, ms.status AS slot_status INTO v_existing
  FROM public.meal_tokens mt
  JOIN public.meal_slots ms ON ms.id = mt.slot_id
  WHERE mt.secret = v_secret;

  IF NOT FOUND THEN
    INSERT INTO public.meal_token_scans (token_id, scanned_by, result) VALUES (NULL, _actor, 'invalid');
    RETURN jsonb_build_object('result', 'invalid');
  END IF;

  IF v_existing.status = 'used' THEN
    INSERT INTO public.meal_token_scans (token_id, scanned_by, result) VALUES (v_existing.id, _actor, 'already_used');
    RETURN jsonb_build_object('result', 'already_used', 'serial', v_existing.serial, 'firstUsedAt', v_existing.used_at);
  ELSIF v_existing.status = 'cancelled' THEN
    INSERT INTO public.meal_token_scans (token_id, scanned_by, result) VALUES (v_existing.id, _actor, 'cancelled');
    RETURN jsonb_build_object('result', 'cancelled', 'serial', v_existing.serial, 'replacedBy', v_existing.replaced_by);
  ELSE
    INSERT INTO public.meal_token_scans (token_id, scanned_by, result) VALUES (v_existing.id, _actor, 'not_eligible');
    RETURN jsonb_build_object('result', 'not_eligible', 'serial', v_existing.serial, 'slotStatus', v_existing.slot_status);
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.use_meal_token(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.use_meal_token(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.verify_meal_token(_verify_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_code text;
  rec record;
  v_status text;
BEGIN
  v_code := upper(trim(COALESCE(_verify_code, '')));
  IF char_length(v_code) < 6 THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  SELECT mt.status, mt.serial, mt.replaced_by, mt.used_at, ms.name AS slot_name, p.full_name
  INTO rec
  FROM public.meal_tokens mt
  JOIN public.meal_slots ms ON ms.id = mt.slot_id
  JOIN public.event_registrations r ON r.id = mt.registration_id
  JOIN public.participants p ON p.user_id = r.user_id
  WHERE upper(mt.verify_code) = v_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  v_status := CASE
    WHEN rec.status = 'issued' THEN 'valid'
    WHEN rec.status = 'used' THEN 'used'
    WHEN rec.status = 'cancelled' AND rec.replaced_by IS NOT NULL THEN 'cancelled-replaced'
    ELSE 'cancelled'
  END;

  RETURN jsonb_build_object(
    'status', v_status,
    'serial', rec.serial,
    'slotName', rec.slot_name,
    'usedAt', rec.used_at,
    'maskedName', public.mask_display_name(rec.full_name)
  );
END
$$;

REVOKE ALL ON FUNCTION public.verify_meal_token(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_meal_token(text) TO service_role;
