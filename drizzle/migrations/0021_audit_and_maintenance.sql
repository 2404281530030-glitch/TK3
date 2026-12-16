-- Phase 10: Extended PII/secret audit masking, row audit triggers across 16 tables, cron job locks & maintenance RPCs

-- ---------------------------------------------------------------------------
-- 1. Hardened masking helpers & row-change audit trigger
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mask_audit_email(_email text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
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

CREATE OR REPLACE FUNCTION public.sanitize_audit_value(_table_name text, _col_name text, _val jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_txt text;
BEGIN
  IF _val IS NULL OR jsonb_typeof(_val) = 'null' THEN
    RETURN 'null'::jsonb;
  END IF;

  v_txt := _val #>> '{}';

  -- Never record credentials, QR secrets, or pass tokens in audit logs
  IF _col_name IN ('pass_token', 'secret', 'verify_code', 'token', 'signature', 'razorpay_signature', 'encrypted_password') THEN
    RETURN to_jsonb('[redacted]'::text);
  END IF;

  -- Preserve Day 4 participants redaction rules
  IF _table_name = 'participants' THEN
    IF _col_name IN ('phone', 'email') THEN
      RETURN '"[redacted]"'::jsonb;
    END IF;
    IF _col_name IN ('avatar_path', 'razorpay_order_id', 'razorpay_payment_id') THEN
      RETURN to_jsonb(public.mask_audit_token(v_txt));
    END IF;
  END IF;

  -- Emails across other audited tables: first char + masked local-part + domain
  IF _col_name IN ('email', 'to_address', 'coordinator_email', 'invited_email') THEN
    RETURN to_jsonb(public.mask_audit_email(v_txt));
  END IF;

  -- Phone / mobile numbers: keep last 4 chars only
  IF _col_name IN ('phone', 'mobile', 'coordinator_phone') THEN
    IF length(v_txt) >= 4 THEN
      RETURN to_jsonb('******' || right(v_txt, 4));
    END IF;
    RETURN to_jsonb('[redacted]'::text);
  END IF;

  -- Gateway / order / refund identifiers: keep last 4 chars only
  IF _col_name IN ('gateway_order_id', 'gateway_payment_id', 'gateway_refund_id', 'razorpay_order_id', 'razorpay_payment_id') THEN
    IF length(v_txt) >= 4 THEN
      RETURN to_jsonb('***' || right(v_txt, 4));
    END IF;
    RETURN to_jsonb('[redacted]'::text);
  END IF;

  RETURN _val;
END
$$;

CREATE OR REPLACE FUNCTION public.log_row_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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
  v_actor_id := (SELECT auth.uid());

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
    NULLIF(concat_ws(':', COALESCE(v_new ->> 'role', v_old ->> 'role'), COALESCE(v_new ->> 'permission', v_old ->> 'permission')), ''),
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
      IF v_key IN ('created_at', 'updated_at') THEN
        CONTINUE;
      END IF;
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
    IF v_diff = '{}'::jsonb THEN
      RETURN NULL;
    END IF;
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

-- Update audit_logs read policy to use cached permission check
DROP POLICY IF EXISTS "admins read audit logs" ON public.audit_logs;
CREATE POLICY "admins read audit logs"
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING ((SELECT public.has_permission('audit.view')));

-- ---------------------------------------------------------------------------
-- 2. Attach audit triggers across all new sensitive/money/staff tables (16)
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_audit_user_roles ON public.user_roles;
CREATE TRIGGER trg_audit_user_roles
  AFTER INSERT OR UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_role_permissions ON public.role_permissions;
CREATE TRIGGER trg_audit_role_permissions
  AFTER INSERT OR UPDATE OR DELETE ON public.role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_staff_invites ON public.staff_invites;
CREATE TRIGGER trg_audit_staff_invites
  AFTER INSERT OR UPDATE OR DELETE ON public.staff_invites
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_coordinators ON public.coordinators;
CREATE TRIGGER trg_audit_coordinators
  AFTER INSERT OR UPDATE OR DELETE ON public.coordinators
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_coordinator_events ON public.coordinator_events;
CREATE TRIGGER trg_audit_coordinator_events
  AFTER INSERT OR UPDATE OR DELETE ON public.coordinator_events
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_checkouts ON public.checkouts;
CREATE TRIGGER trg_audit_checkouts
  AFTER INSERT OR UPDATE OR DELETE ON public.checkouts
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_payments ON public.payments;
CREATE TRIGGER trg_audit_payments
  AFTER INSERT OR UPDATE OR DELETE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_refunds ON public.refunds;
CREATE TRIGGER trg_audit_refunds
  AFTER INSERT OR UPDATE OR DELETE ON public.refunds
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_attendance ON public.attendance;
CREATE TRIGGER trg_audit_attendance
  AFTER UPDATE OR DELETE ON public.attendance
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_meal_slots ON public.meal_slots;
CREATE TRIGGER trg_audit_meal_slots
  AFTER INSERT OR UPDATE OR DELETE ON public.meal_slots
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_meal_tokens ON public.meal_tokens;
CREATE TRIGGER trg_audit_meal_tokens
  AFTER UPDATE OR DELETE ON public.meal_tokens
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_support_queries ON public.support_queries;
CREATE TRIGGER trg_audit_support_queries
  AFTER UPDATE OR DELETE ON public.support_queries
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_announcements ON public.announcements;
CREATE TRIGGER trg_audit_announcements
  AFTER INSERT OR UPDATE OR DELETE ON public.announcements
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_event_results ON public.event_results;
CREATE TRIGGER trg_audit_event_results
  AFTER INSERT OR UPDATE OR DELETE ON public.event_results
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_certificates ON public.certificates;
CREATE TRIGGER trg_audit_certificates
  AFTER INSERT OR UPDATE OR DELETE ON public.certificates
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

DROP TRIGGER IF EXISTS trg_audit_export_jobs ON public.export_jobs;
CREATE TRIGGER trg_audit_export_jobs
  AFTER INSERT OR UPDATE OR DELETE ON public.export_jobs
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

-- ---------------------------------------------------------------------------
-- 3. Scheduled job locking (service_role only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.job_locks (
  job_name text PRIMARY KEY CHECK (
    char_length(trim(job_name)) BETWEEN 2 AND 100
    AND NOT public.has_unsafe_text_chars(job_name, false)
  ),
  locked_by text NOT NULL CHECK (char_length(trim(locked_by)) BETWEEN 1 AND 120),
  locked_until timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.job_locks FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.job_locks TO service_role;
ALTER TABLE public.job_locks ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.try_lock_job(
  _job text,
  _ttl_sec int DEFAULT 300,
  _owner text DEFAULT 'worker'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ttl int := GREATEST(5, LEAST(86400, COALESCE(_ttl_sec, 300)));
  v_owner text := COALESCE(NULLIF(left(trim(_owner), 120), ''), 'worker');
  v_acquired boolean := false;
BEGIN
  IF NULLIF(trim(_job), '') IS NULL THEN
    RAISE EXCEPTION 'Job name required';
  END IF;

  INSERT INTO public.job_locks (job_name, locked_by, locked_until, updated_at)
  VALUES (trim(_job), v_owner, now() + make_interval(secs => v_ttl), now())
  ON CONFLICT (job_name) DO UPDATE
    SET locked_by = EXCLUDED.locked_by,
        locked_until = EXCLUDED.locked_until,
        updated_at = now()
    WHERE public.job_locks.locked_until <= now()
  RETURNING true INTO v_acquired;

  RETURN COALESCE(v_acquired, false);
END
$$;

REVOKE ALL ON FUNCTION public.try_lock_job(text, int, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.try_lock_job(text, int, text) TO service_role;

CREATE OR REPLACE FUNCTION public.release_job_lock(
  _job text,
  _owner text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_deleted int;
BEGIN
  DELETE FROM public.job_locks
  WHERE job_name = trim(_job)
    AND (_owner IS NULL OR locked_by = trim(_owner));
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted > 0;
END
$$;

REVOKE ALL ON FUNCTION public.release_job_lock(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_job_lock(text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Maintenance RPCs (service_role only, batch/interval cleanup)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purge_rate_limit_hits(_older_than interval DEFAULT interval '24 hours')
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_deleted int;
BEGIN
  DELETE FROM public.rate_limit_hits
  WHERE window_start < now() - COALESCE(_older_than, interval '24 hours');
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END
$$;

REVOKE ALL ON FUNCTION public.purge_rate_limit_hits(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_rate_limit_hits(interval) TO service_role;

CREATE OR REPLACE FUNCTION public.purge_old_notifications(_older_than interval DEFAULT interval '30 days')
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_deleted int;
BEGIN
  DELETE FROM public.notifications
  WHERE status IN ('sent', 'failed')
    AND updated_at < now() - COALESCE(_older_than, interval '30 days');
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END
$$;

REVOKE ALL ON FUNCTION public.purge_old_notifications(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_old_notifications(interval) TO service_role;

CREATE OR REPLACE FUNCTION public.list_orphan_avatars(_grace interval DEFAULT interval '24 hours')
RETURNS TABLE (
  object_id uuid,
  name text,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, storage, pg_temp
AS $$
  SELECT o.id, o.name, o.created_at
  FROM storage.objects o
  WHERE o.bucket_id = 'avatars'
    AND o.created_at < now() - COALESCE(_grace, interval '24 hours')
    AND NOT EXISTS (
      SELECT 1 FROM public.participants p WHERE p.avatar_path = o.name
    )
  ORDER BY o.created_at ASC
  LIMIT 500;
$$;

REVOKE ALL ON FUNCTION public.list_orphan_avatars(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_orphan_avatars(interval) TO service_role;
