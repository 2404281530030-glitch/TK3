-- Day 4: Immutable audit_logs table and row-change audit trigger

-- ---------------------------------------------------------------------------
-- 1. Masking helpers (never log raw PII, emails, phones, or payment tokens)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mask_audit_email(_email text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  trimmed text;
  at_pos int;
BEGIN
  IF _email IS NULL OR trim(_email) = '' THEN
    RETURN 'system';
  END IF;
  trimmed := lower(trim(_email));
  at_pos := position('@' in trimmed);
  IF at_pos <= 1 THEN
    RETURN 'redacted';
  END IF;
  RETURN left(trimmed, 1) || '***@' || substr(trimmed, at_pos + 1);
END
$$;

CREATE OR REPLACE FUNCTION public.mask_audit_token(_val text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  cleaned text;
  len int;
BEGIN
  IF _val IS NULL OR _val = '' THEN
    RETURN NULL;
  END IF;
  cleaned := trim(_val);
  len := char_length(cleaned);
  IF len <= 8 THEN
    RETURN '***';
  END IF;
  RETURN left(cleaned, 4) || '...' || right(cleaned, 4);
END
$$;

-- ---------------------------------------------------------------------------
-- 2. Immutable public.audit_logs table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid NULL,
  actor_email_masked text NOT NULL DEFAULT 'system',
  action text NOT NULL,
  table_name text NOT NULL,
  record_id text NOT NULL,
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_hint text NULL,
  request_id text NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
  ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_table_record
  ON public.audit_logs (table_name, record_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor
  ON public.audit_logs (actor_id);

REVOKE ALL ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.audit_logs TO authenticated;
GRANT ALL ON TABLE public.audit_logs TO service_role;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admins read audit logs" ON public.audit_logs;
CREATE POLICY "admins read audit logs"
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- Block UPDATE, DELETE, and TRUNCATE for EVERY role including service_role
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs are append-only and immutable';
END
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable_row ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable_row
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_audit_log_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_immutable_stmt ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable_stmt
  BEFORE TRUNCATE ON public.audit_logs
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- ---------------------------------------------------------------------------
-- 3. Generic diff + PII-safe row change trigger (fail-closed)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sanitize_audit_value(
  _table_name text,
  _col_name text,
  _val jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  IF _val IS NULL OR jsonb_typeof(_val) = 'null' THEN
    RETURN 'null'::jsonb;
  END IF;

  IF _table_name = 'participants' THEN
    IF _col_name IN ('phone', 'email') THEN
      RETURN '"[redacted]"'::jsonb;
    END IF;
    IF _col_name IN ('avatar_path', 'razorpay_order_id', 'razorpay_payment_id') THEN
      RETURN to_jsonb(public.mask_audit_token(_val #>> '{}'));
    END IF;
  END IF;

  RETURN _val;
END
$$;

CREATE OR REPLACE FUNCTION public.log_row_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid;
  v_jwt jsonb := '{}'::jsonb;
  v_headers jsonb := '{}'::jsonb;
  v_actor_email text := 'system';
  v_req_id text;
  v_ip_raw text;
  v_ip_hint text;
  v_record_id text;
  v_old jsonb;
  v_new jsonb;
  v_diff jsonb := '{}'::jsonb;
  v_key text;
  v_old_val jsonb;
  v_new_val jsonb;
BEGIN
  v_actor_id := auth.uid();

  BEGIN
    v_jwt := COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_jwt := '{}'::jsonb;
  END;

  BEGIN
    v_headers := COALESCE(NULLIF(current_setting('request.headers', true), ''), '{}')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_headers := '{}'::jsonb;
  END;

  v_actor_email := public.mask_audit_email(COALESCE(v_jwt ->> 'email', ''));
  v_req_id := NULLIF(left(COALESCE(v_headers ->> 'x-request-id', ''), 80), '');
  v_ip_raw := NULLIF(trim(split_part(COALESCE(v_headers ->> 'x-forwarded-for', ''), ',', 1)), '');
  IF v_ip_raw IS NOT NULL THEN
    -- Hash/truncate IP hint instead of storing full client IP
    v_ip_hint := left(md5(v_ip_raw), 12);
  END IF;

  v_old := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) ELSE NULL END;
  v_new := CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) ELSE NULL END;

  v_record_id := COALESCE(
    v_new ->> 'id',
    v_old ->> 'id',
    v_new ->> 'user_id',
    v_old ->> 'user_id',
    v_new ->> 'name',
    v_old ->> 'name',
    'unknown'
  );

  IF TG_OP = 'INSERT' THEN
    FOR v_key IN SELECT key FROM jsonb_object_keys(v_new) AS key LOOP
      IF v_key NOT IN ('created_at', 'updated_at') THEN
        v_diff := v_diff || jsonb_build_object(
          v_key,
          jsonb_build_object('after', public.sanitize_audit_value(TG_TABLE_NAME, v_key, v_new -> v_key))
        );
      END IF;
    END LOOP;
  ELSIF TG_OP = 'DELETE' THEN
    FOR v_key IN SELECT key FROM jsonb_object_keys(v_old) AS key LOOP
      IF v_key NOT IN ('created_at', 'updated_at') THEN
        v_diff := v_diff || jsonb_build_object(
          v_key,
          jsonb_build_object('before', public.sanitize_audit_value(TG_TABLE_NAME, v_key, v_old -> v_key))
        );
      END IF;
    END LOOP;
  ELSE
    FOR v_key IN
      SELECT key FROM jsonb_object_keys(v_new) AS key
      UNION
      SELECT key FROM jsonb_object_keys(v_old) AS key
    LOOP
      v_old_val := v_old -> v_key;
      v_new_val := v_new -> v_key;
      IF v_old_val IS DISTINCT FROM v_new_val THEN
        IF TG_TABLE_NAME = 'participants' AND v_key IN ('phone', 'email') THEN
          v_diff := v_diff || jsonb_build_object(v_key, jsonb_build_object('changed', true));
        ELSE
          v_diff := v_diff || jsonb_build_object(
            v_key,
            jsonb_build_object(
              'before', public.sanitize_audit_value(TG_TABLE_NAME, v_key, v_old_val),
              'after', public.sanitize_audit_value(TG_TABLE_NAME, v_key, v_new_val)
            )
          );
        END IF;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (
    actor_id,
    actor_email_masked,
    action,
    table_name,
    record_id,
    changes,
    ip_hint,
    request_id
  ) VALUES (
    v_actor_id,
    v_actor_email,
    TG_TABLE_NAME || '.' || lower(TG_OP),
    TG_TABLE_NAME,
    v_record_id,
    v_diff,
    v_ip_hint,
    v_req_id
  );

  RETURN NULL;
END
$$;

REVOKE ALL ON FUNCTION public.log_row_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_audit_log_mutation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sanitize_audit_value(text, text, jsonb) FROM PUBLIC, anon, authenticated;

-- Attach row audit triggers
DROP TRIGGER IF EXISTS trg_audit_events ON public.events;
CREATE TRIGGER trg_audit_events
  AFTER INSERT OR UPDATE OR DELETE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_settings ON public.settings;
CREATE TRIGGER trg_audit_settings
  AFTER INSERT OR UPDATE OR DELETE ON public.settings
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_faqs ON public.faqs;
CREATE TRIGGER trg_audit_faqs
  AFTER INSERT OR UPDATE OR DELETE ON public.faqs
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_departments ON public.event_departments;
CREATE TRIGGER trg_audit_departments
  AFTER INSERT OR UPDATE OR DELETE ON public.event_departments
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_participants ON public.participants;
CREATE TRIGGER trg_audit_participants
  AFTER UPDATE OR DELETE ON public.participants
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_registrations ON public.event_registrations;
CREATE TRIGGER trg_audit_registrations
  AFTER UPDATE OR DELETE ON public.event_registrations
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();
