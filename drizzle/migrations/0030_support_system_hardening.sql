-- Phase 1 Support System Hardening:
-- 1) Option A: coordinators.can_handle_support permission flag + safe RLS helpers
-- 2) Additive support_queries columns (SUP-XXXXXX tickets, participant_id, payment/checkout refs, priority, assignment & resolution audit)
-- 3) Database state-machine + immutability trigger + thread audit trigger
-- 4) Scoped RLS policies + column-level protection (no raw email/mobile exposure to coordinators)
-- 5) SECURITY DEFINER RPCs (create_support_query_v2, assign_support_query, add_support_message,
--    resolve_support_query, reopen_support_query, get_support_query_contact, list_coordinator_assigned_queries)

-- ---------------------------------------------------------------------------
-- 1. Coordinator Support Permission Flag (Option A) & Context Helpers
-- ---------------------------------------------------------------------------
ALTER TABLE public.coordinators
  ADD COLUMN IF NOT EXISTS can_handle_support boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_coordinators_active_support
  ON public.coordinators (status, can_handle_support, user_id)
  WHERE status = 'active' AND can_handle_support = true;

CREATE OR REPLACE FUNCTION public.is_support_coordinator_for(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    _user_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.coordinators c
      JOIN public.user_roles ur ON ur.user_id = c.user_id
      WHERE c.user_id = _user_id
        AND c.status = 'active'
        AND c.can_handle_support = true
        AND ur.role::text = 'coordinator'
    );
$$;

REVOKE ALL ON FUNCTION public.is_support_coordinator_for(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_support_coordinator_for(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.is_support_coordinator()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_support_coordinator_for((SELECT auth.uid()));
$$;

REVOKE ALL ON FUNCTION public.is_support_coordinator() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_support_coordinator() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_support_actor_context(_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'isAdminOrSuper', (
      _user_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.user_id = _user_id
          AND ur.role::text IN ('super_admin', 'admin')
      )
    ),
    'canViewAllSupport', (
      _user_id IS NOT NULL
      AND (
        public.has_permission_for(_user_id, 'queries.view')
        OR public.has_permission_for(_user_id, 'queries.manage')
      )
    ),
    'canManageSupport', (
      _user_id IS NOT NULL
      AND public.has_permission_for(_user_id, 'queries.manage')
    ),
    'canHandleSupport', public.is_support_coordinator_for(_user_id),
    'isActiveCoordinator', (
      _user_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.coordinators c
        WHERE c.user_id = _user_id AND c.status = 'active'
      )
    )
  );
$$;

REVOKE ALL ON FUNCTION public.get_support_actor_context(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_support_actor_context(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Ticket Sequence & Additive Columns on support_queries / messages
-- ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.support_ticket_seq START WITH 1 INCREMENT BY 1;
REVOKE ALL ON SEQUENCE public.support_ticket_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.support_ticket_seq TO service_role;

ALTER TABLE public.support_queries
  ADD COLUMN IF NOT EXISTS ticket_number text,
  ADD COLUMN IF NOT EXISTS participant_id uuid NULL REFERENCES public.participants(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS related_payment_id uuid NULL REFERENCES public.payments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS related_checkout_id uuid NULL REFERENCES public.checkouts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS assigned_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS resolved_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS resolution_note text NULL,
  ADD COLUMN IF NOT EXISTS reopened_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS reopened_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reopen_count int NOT NULL DEFAULT 0;

-- Drop legacy status CHECK constraint safely regardless of auto-generated name
DO $$
DECLARE
  v_con text;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'public.support_queries'::regclass
      AND c.contype = 'c'
      AND a.attname = 'status'
  LOOP
    EXECUTE format('ALTER TABLE public.support_queries DROP CONSTRAINT IF EXISTS %I', v_con);
  END LOOP;
END $$;

ALTER TABLE public.support_queries
  ALTER COLUMN status SET DEFAULT 'open';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.support_queries'::regclass AND conname = 'support_queries_status_check'
  ) THEN
    ALTER TABLE public.support_queries
      ADD CONSTRAINT support_queries_status_check
      CHECK (status IN ('open', 'pending', 'assigned', 'in_progress', 'resolved', 'reopened'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.support_queries'::regclass AND conname = 'support_queries_priority_check'
  ) THEN
    ALTER TABLE public.support_queries
      ADD CONSTRAINT support_queries_priority_check
      CHECK (priority IN ('low', 'normal', 'high', 'urgent'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.support_queries'::regclass AND conname = 'support_queries_resolution_note_check'
  ) THEN
    ALTER TABLE public.support_queries
      ADD CONSTRAINT support_queries_resolution_note_check
      CHECK (
        resolution_note IS NULL
        OR (char_length(trim(resolution_note)) <= 1000 AND NOT public.has_unsafe_text_chars(resolution_note, true))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.support_queries'::regclass AND conname = 'support_queries_reopen_count_check'
  ) THEN
    ALTER TABLE public.support_queries
      ADD CONSTRAINT support_queries_reopen_count_check
      CHECK (reopen_count >= 0);
  END IF;
END $$;

-- Idempotent non-destructive backfill of ticket_number & participant_id on existing rows
DO $$
DECLARE
  v_max_num bigint;
  r record;
BEGIN
  SELECT COALESCE(MAX((substring(ticket_number FROM '^SUP-([0-9]+)$'))::bigint), 0)
  INTO v_max_num
  FROM public.support_queries
  WHERE ticket_number ~ '^SUP-[0-9]+$';

  IF v_max_num > 0 THEN
    PERFORM setval('public.support_ticket_seq', v_max_num, true);
  END IF;

  FOR r IN
    SELECT id
    FROM public.support_queries
    WHERE ticket_number IS NULL OR trim(ticket_number) = ''
    ORDER BY created_at ASC, id ASC
  LOOP
    UPDATE public.support_queries
    SET ticket_number = 'SUP-' || lpad(nextval('public.support_ticket_seq')::text, 6, '0')
    WHERE id = r.id;
  END LOOP;

  UPDATE public.support_queries q
  SET participant_id = q.user_id
  WHERE q.participant_id IS NULL
    AND q.user_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.participants p WHERE p.user_id = q.user_id);
END $$;

ALTER TABLE public.support_queries
  ALTER COLUMN ticket_number SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_support_queries_ticket_number_unique
  ON public.support_queries (ticket_number);

CREATE INDEX IF NOT EXISTS idx_support_queries_assigned_status_created
  ON public.support_queries (assigned_to, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_queries_participant_created
  ON public.support_queries (participant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_queries_user_created
  ON public.support_queries (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_queries_status_created
  ON public.support_queries (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_queries_event_created
  ON public.support_queries (event_id, created_at DESC)
  WHERE event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_queries_related_payment
  ON public.support_queries (related_payment_id)
  WHERE related_payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_queries_related_checkout
  ON public.support_queries (related_checkout_id)
  WHERE related_checkout_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_queries_assigned_by
  ON public.support_queries (assigned_by)
  WHERE assigned_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_queries_resolved_by
  ON public.support_queries (resolved_by)
  WHERE resolved_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_support_queries_reopened_by
  ON public.support_queries (reopened_by)
  WHERE reopened_by IS NOT NULL;

-- Messages table hardening
ALTER TABLE public.support_query_messages
  ADD COLUMN IF NOT EXISTS author_label text NOT NULL DEFAULT '';

DO $$
DECLARE
  v_con text;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'public.support_query_messages'::regclass
      AND c.contype = 'c'
      AND a.attname = 'author_type'
  LOOP
    EXECUTE format('ALTER TABLE public.support_query_messages DROP CONSTRAINT IF EXISTS %I', v_con);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.support_query_messages'::regclass AND conname = 'support_query_messages_author_type_check'
  ) THEN
    ALTER TABLE public.support_query_messages
      ADD CONSTRAINT support_query_messages_author_type_check
      CHECK (author_type IN ('student', 'staff', 'admin', 'coordinator', 'system'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.support_query_messages'::regclass AND conname = 'support_query_messages_author_label_check'
  ) THEN
    ALTER TABLE public.support_query_messages
      ADD CONSTRAINT support_query_messages_author_label_check
      CHECK (char_length(author_label) <= 80 AND NOT public.has_unsafe_text_chars(author_label, false));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Default Ticket Trigger, State Machine Guard & Audit Triggers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_support_query_defaults()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.ticket_number IS NULL OR trim(NEW.ticket_number) = '' THEN
    NEW.ticket_number := 'SUP-' || lpad(nextval('public.support_ticket_seq')::text, 6, '0');
  END IF;

  IF NEW.participant_id IS NULL AND NEW.user_id IS NOT NULL THEN
    SELECT p.user_id INTO NEW.participant_id
    FROM public.participants p
    WHERE p.user_id = NEW.user_id
    LIMIT 1;
  END IF;

  IF NEW.status IS NULL OR trim(NEW.status) = '' THEN
    NEW.status := 'open';
  END IF;

  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.assign_support_query_defaults() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_support_queries_05_defaults ON public.support_queries;
CREATE TRIGGER trg_support_queries_05_defaults
  BEFORE INSERT ON public.support_queries
  FOR EACH ROW EXECUTE FUNCTION public.assign_support_query_defaults();

CREATE OR REPLACE FUNCTION public.guard_support_query_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_legal boolean := false;
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'support_queries.id is immutable';
  END IF;

  IF NEW.ticket_number IS DISTINCT FROM OLD.ticket_number THEN
    RAISE EXCEPTION 'support_queries.ticket_number is immutable';
  END IF;

  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'support_queries.created_at is immutable';
  END IF;

  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    IF NOT (
      OLD.user_id IS NOT NULL
      AND NEW.user_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.user_id)
    ) THEN
      RAISE EXCEPTION 'support_queries.user_id is immutable';
    END IF;
  END IF;

  IF NEW.participant_id IS DISTINCT FROM OLD.participant_id THEN
    IF OLD.participant_id IS NULL AND NEW.participant_id = COALESCE(NEW.user_id, OLD.user_id) THEN
      NULL;
    ELSIF NOT (
      OLD.participant_id IS NOT NULL
      AND NEW.participant_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.participants p WHERE p.user_id = OLD.participant_id)
    ) THEN
      RAISE EXCEPTION 'support_queries.participant_id is immutable';
    END IF;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    v_legal := CASE OLD.status
      WHEN 'open' THEN NEW.status IN ('pending', 'assigned', 'in_progress', 'resolved')
      WHEN 'pending' THEN NEW.status IN ('open', 'assigned', 'in_progress', 'resolved')
      WHEN 'assigned' THEN NEW.status IN ('open', 'in_progress', 'resolved')
      WHEN 'in_progress' THEN NEW.status IN ('assigned', 'resolved')
      WHEN 'reopened' THEN NEW.status IN ('assigned', 'in_progress', 'resolved')
      WHEN 'resolved' THEN NEW.status IN ('reopened')
      ELSE false
    END;

    IF NOT v_legal THEN
      RAISE EXCEPTION 'Illegal support_queries status transition: % -> %', OLD.status, NEW.status;
    END IF;
  END IF;

  IF NEW.status = 'assigned' AND NEW.assigned_to IS NULL THEN
    RAISE EXCEPTION 'Assigned support query must specify assigned_to';
  END IF;

  IF NEW.status = 'resolved' THEN
    NEW.resolved_at := COALESCE(NEW.resolved_at, now());
  ELSIF NEW.status = 'reopened' AND OLD.status = 'resolved' THEN
    NEW.resolved_at := NULL;
    NEW.resolved_by := NULL;
  END IF;

  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.guard_support_query_update() FROM PUBLIC, anon, authenticated;

-- Fires before trg_support_queries_version alphabetically ('1' < 'v')
DROP TRIGGER IF EXISTS trg_support_queries_10_state_guard ON public.support_queries;
CREATE TRIGGER trg_support_queries_10_state_guard
  BEFORE UPDATE ON public.support_queries
  FOR EACH ROW EXECUTE FUNCTION public.guard_support_query_update();

DROP TRIGGER IF EXISTS trg_audit_support_query_messages ON public.support_query_messages;
CREATE TRIGGER trg_audit_support_query_messages
  AFTER UPDATE OR DELETE ON public.support_query_messages
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

-- ---------------------------------------------------------------------------
-- 4. Tightened RLS & Column-Level Privileges
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_pol record;
BEGIN
  FOR v_pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('support_queries', 'support_query_messages')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', v_pol.policyname, v_pol.schemaname, v_pol.tablename);
  END LOOP;
END $$;

REVOKE ALL ON TABLE public.support_queries FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  ticket_number,
  user_id,
  participant_id,
  name,
  category,
  event_id,
  related_payment_id,
  related_checkout_id,
  priority,
  subject,
  description,
  status,
  assigned_to,
  assigned_by,
  assigned_at,
  resolved_by,
  resolved_at,
  resolution_note,
  reopened_at,
  reopened_by,
  reopen_count,
  version,
  created_at,
  updated_at
) ON public.support_queries TO authenticated;
GRANT ALL ON TABLE public.support_queries TO service_role;
ALTER TABLE public.support_queries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "support_queries_select_scoped"
  ON public.support_queries
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT public.has_permission('queries.view'))
    OR (SELECT public.has_permission('queries.manage'))
    OR (
      assigned_to = (SELECT auth.uid())
      AND (SELECT public.is_support_coordinator())
    )
  );

REVOKE ALL ON TABLE public.support_query_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  query_id,
  author_type,
  author_label,
  body,
  created_at
) ON public.support_query_messages TO authenticated;
GRANT ALL ON TABLE public.support_query_messages TO service_role;
ALTER TABLE public.support_query_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "support_query_messages_select_scoped"
  ON public.support_query_messages
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.support_queries q
      WHERE q.id = support_query_messages.query_id
        AND (
          q.user_id = (SELECT auth.uid())
          OR (SELECT public.has_permission('queries.view'))
          OR (SELECT public.has_permission('queries.manage'))
          OR (
            q.assigned_to = (SELECT auth.uid())
            AND (SELECT public.is_support_coordinator())
          )
        )
    )
  );

-- ---------------------------------------------------------------------------
-- 5. Internal Audit Helper + Hardened Support SECURITY DEFINER RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._write_support_audit(
  _actor_id uuid,
  _action text,
  _record_id text,
  _changes jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text;
  v_headers jsonb := '{}'::jsonb;
  v_req_id text;
  v_ip_raw text;
  v_ip_hint text;
BEGIN
  IF _actor_id IS NOT NULL THEN
    SELECT u.email INTO v_email FROM auth.users u WHERE u.id = _actor_id LIMIT 1;
  END IF;

  BEGIN
    v_headers := COALESCE(NULLIF(current_setting('request.headers', true), ''), '{}')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_headers := '{}'::jsonb;
  END;

  v_req_id := NULLIF(left(COALESCE(v_headers ->> 'x-request-id', ''), 80), '');
  v_ip_raw := NULLIF(trim(split_part(COALESCE(v_headers ->> 'x-forwarded-for', ''), ',', 1)), '');
  IF v_ip_raw IS NOT NULL THEN
    v_ip_hint := left(md5(v_ip_raw), 12);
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
    _actor_id,
    COALESCE(public.mask_audit_email(v_email), 'system'),
    _action,
    'support_queries',
    _record_id,
    COALESCE(_changes, '{}'::jsonb),
    v_ip_hint,
    v_req_id
  );
END
$$;

REVOKE ALL ON FUNCTION public._write_support_audit(uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._write_support_audit(uuid, text, text, jsonb) TO service_role;

-- 5a. Student query creation with open-query cap (max 5), duplicate check, and IDOR checks
CREATE OR REPLACE FUNCTION public.create_support_query_v2(
  _actor uuid,
  _category text,
  _subject text,
  _description text,
  _event_id uuid DEFAULT NULL,
  _related_payment_id uuid DEFAULT NULL,
  _related_checkout_id uuid DEFAULT NULL,
  _priority text DEFAULT 'normal'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_part record;
  v_auth_email text;
  v_name text;
  v_email text;
  v_mobile text;
  v_cat text := lower(trim(COALESCE(_category, '')));
  v_pri text := lower(trim(COALESCE(_priority, 'normal')));
  v_sub text := trim(COALESCE(_subject, ''));
  v_desc text := trim(COALESCE(_description, ''));
  v_open_count int;
  v_created record;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'forbidden:Direct execution is not permitted.';
  END IF;

  IF _actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated:Sign in required.';
  END IF;

  IF v_cat NOT IN ('registration', 'payment', 'program', 'technical', 'general') THEN
    RAISE EXCEPTION 'validation:Invalid support category.';
  END IF;

  IF v_pri NOT IN ('low', 'normal', 'high', 'urgent') THEN
    RAISE EXCEPTION 'validation:Invalid priority.';
  END IF;

  IF char_length(v_sub) NOT BETWEEN 3 AND 160 OR public.has_unsafe_text_chars(v_sub, false) THEN
    RAISE EXCEPTION 'validation:Subject must be 3-160 characters without < or > characters.';
  END IF;

  IF char_length(v_desc) NOT BETWEEN 5 AND 3000 OR public.has_unsafe_text_chars(v_desc, true) THEN
    RAISE EXCEPTION 'validation:Description must be 5-3000 characters without < or > characters.';
  END IF;

  PERFORM public.check_rate_limit('support_create_attempts:' || _actor::text, 20, 3600);

  SELECT user_id, full_name, email, phone
  INTO v_part
  FROM public.participants
  WHERE user_id = _actor
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Participant record not found.';
  END IF;

  IF _event_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.events e WHERE e.id = _event_id AND e.status = 'published'
  ) THEN
    RAISE EXCEPTION 'validation:Selected event was not found.';
  END IF;

  IF _related_checkout_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.checkouts c WHERE c.id = _related_checkout_id AND c.user_id = _actor
  ) THEN
    RAISE EXCEPTION 'forbidden:Selected checkout does not belong to your account.';
  END IF;

  IF _related_payment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.payments p WHERE p.id = _related_payment_id AND p.user_id = _actor
  ) THEN
    RAISE EXCEPTION 'forbidden:Selected payment does not belong to your account.';
  END IF;

  SELECT count(*) INTO v_open_count
  FROM public.support_queries q
  WHERE q.user_id = _actor
    AND q.status IN ('open', 'pending', 'assigned', 'in_progress', 'reopened');

  IF v_open_count >= 5 THEN
    RAISE EXCEPTION 'open_query_limit_reached:You already have 5 active support queries. Wait for one to resolve before creating another.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.support_queries q
    WHERE q.user_id = _actor
      AND q.subject = v_sub
      AND q.description = v_desc
      AND q.created_at >= now() - interval '60 seconds'
  ) THEN
    RAISE EXCEPTION 'duplicate_query:Identical query was just submitted. Please wait a moment.';
  END IF;

  PERFORM public.check_rate_limit('support_create:' || _actor::text, 5, 3600);

  SELECT u.email INTO v_auth_email FROM auth.users u WHERE u.id = _actor LIMIT 1;
  v_name := COALESCE(NULLIF(trim(COALESCE(v_part.full_name, '')), ''), 'Participant');
  IF char_length(v_name) < 2 OR char_length(v_name) > 80 OR public.has_unsafe_text_chars(v_name, false) THEN
    v_name := 'Participant';
  END IF;

  v_email := lower(trim(COALESCE(NULLIF(v_part.email, ''), NULLIF(v_auth_email, ''), 'no-email@local')));
  IF char_length(v_email) < 4 OR char_length(v_email) > 254 OR position('@' in v_email) <= 1 OR public.has_unsafe_text_chars(v_email, false) THEN
    v_email := 'no-email@local';
  END IF;

  v_mobile := regexp_replace(COALESCE(v_part.phone, ''), '\D', '', 'g');
  IF v_mobile !~ '^[6-9][0-9]{9}$' THEN
    v_mobile := NULL;
  END IF;

  INSERT INTO public.support_queries (
    user_id,
    participant_id,
    name,
    email,
    mobile,
    category,
    event_id,
    related_payment_id,
    related_checkout_id,
    priority,
    subject,
    description,
    status
  ) VALUES (
    _actor,
    _actor,
    v_name,
    v_email,
    v_mobile,
    v_cat,
    _event_id,
    _related_payment_id,
    _related_checkout_id,
    v_pri,
    v_sub,
    v_desc,
    'open'
  )
  RETURNING id, ticket_number, status, priority, created_at
  INTO v_created;

  PERFORM public._write_support_audit(
    _actor,
    'support.create',
    v_created.id::text,
    jsonb_build_object(
      'ticketNumber', v_created.ticket_number,
      'category', v_cat,
      'priority', v_pri,
      'hasEventId', _event_id IS NOT NULL
    )
  );

  RETURN jsonb_build_object(
    'id', v_created.id,
    'ticketNumber', v_created.ticket_number,
    'status', v_created.status,
    'priority', v_created.priority,
    'createdAt', v_created.created_at
  );
END
$$;

REVOKE ALL ON FUNCTION public.create_support_query_v2(uuid, text, text, text, uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_support_query_v2(uuid, text, text, text, uuid, uuid, uuid, text) TO service_role;

-- 5b. Assign / reassign support query (Admin / Super Admin / queries.manage only)
CREATE OR REPLACE FUNCTION public.assign_support_query(
  _actor uuid,
  _query_id uuid,
  _assignee_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_q record;
  v_prev_assignee uuid;
  v_next_status text;
  v_action text;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'forbidden:Direct execution is not permitted.';
  END IF;

  IF _actor IS NULL OR NOT public.has_permission_for(_actor, 'queries.manage') THEN
    RAISE EXCEPTION 'forbidden:Only Admin or Super Admin can assign support queries.';
  END IF;

  SELECT * INTO v_q
  FROM public.support_queries
  WHERE id = _query_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Support query not found.';
  END IF;

  IF v_q.status = 'resolved' THEN
    RAISE EXCEPTION 'invalid_state:Reopen a resolved query before assigning.';
  END IF;

  v_prev_assignee := v_q.assigned_to;

  IF _assignee_id IS NULL THEN
    v_next_status := CASE WHEN v_q.status = 'assigned' THEN 'open' ELSE v_q.status END;
    UPDATE public.support_queries
    SET assigned_to = NULL,
        assigned_by = NULL,
        assigned_at = NULL,
        status = v_next_status
    WHERE id = _query_id
    RETURNING * INTO v_q;

    PERFORM public._write_support_audit(
      _actor,
      'support.unassign',
      _query_id::text,
      jsonb_build_object(
        'ticketNumber', v_q.ticket_number,
        'previousAssigneeId', v_prev_assignee
      )
    );

    RETURN jsonb_build_object(
      'id', v_q.id,
      'ticketNumber', v_q.ticket_number,
      'status', v_q.status,
      'assignedTo', NULL,
      'assignedAt', NULL
    );
  END IF;

  IF NOT (
    public.is_support_coordinator_for(_assignee_id)
    OR public.has_permission_for(_assignee_id, 'queries.manage')
  ) THEN
    RAISE EXCEPTION 'invalid_assignee:Selected staff member does not have active support coordinator permissions.';
  END IF;

  v_next_status := CASE
    WHEN v_q.status IN ('open', 'pending', 'reopened') THEN 'assigned'
    ELSE v_q.status
  END;

  UPDATE public.support_queries
  SET assigned_to = _assignee_id,
      assigned_by = _actor,
      assigned_at = now(),
      status = v_next_status
  WHERE id = _query_id
  RETURNING * INTO v_q;

  v_action := CASE
    WHEN v_prev_assignee IS NULL THEN 'support.assign'
    WHEN v_prev_assignee = _assignee_id THEN 'support.assign_refresh'
    ELSE 'support.reassign'
  END;

  INSERT INTO public.notifications (user_id, channel, template, payload, status, dedupe_key)
  VALUES (
    _assignee_id,
    'inapp',
    'support_query_assigned',
    jsonb_build_object(
      'queryId', v_q.id,
      'ticketNumber', v_q.ticket_number,
      'subject', left(v_q.subject, 120)
    ),
    'queued',
    left('sup_assign:' || v_q.id::text || ':v' || v_q.version::text || ':' || left(_assignee_id::text, 8), 160)
  )
  ON CONFLICT (dedupe_key) DO NOTHING;

  PERFORM public._write_support_audit(
    _actor,
    v_action,
    _query_id::text,
    jsonb_build_object(
      'ticketNumber', v_q.ticket_number,
      'previousAssigneeId', v_prev_assignee,
      'newAssigneeId', _assignee_id,
      'status', v_q.status
    )
  );

  RETURN jsonb_build_object(
    'id', v_q.id,
    'ticketNumber', v_q.ticket_number,
    'status', v_q.status,
    'assignedTo', v_q.assigned_to,
    'assignedAt', v_q.assigned_at
  );
END
$$;

REVOKE ALL ON FUNCTION public.assign_support_query(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_support_query(uuid, uuid, uuid) TO service_role;

-- 5c. Reply message RPC (student owner OR assigned support coordinator OR Admin/queries.manage)
CREATE OR REPLACE FUNCTION public.add_support_message(
  _actor uuid,
  _query_id uuid,
  _body text,
  _next_status text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_q record;
  v_body text := trim(COALESCE(_body, ''));
  v_req_status text := NULLIF(lower(trim(COALESCE(_next_status, ''))), '');
  v_is_manager boolean;
  v_is_assigned_sup boolean;
  v_is_owner boolean;
  v_author_type text;
  v_author_label text;
  v_target_status text;
  v_msg record;
  v_notify_user uuid;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'forbidden:Direct execution is not permitted.';
  END IF;

  IF _actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated:Sign in required.';
  END IF;

  IF char_length(v_body) NOT BETWEEN 2 AND 3000 OR public.has_unsafe_text_chars(v_body, true) THEN
    RAISE EXCEPTION 'validation:Message must be 2-3000 characters without < or > characters.';
  END IF;

  PERFORM public.check_rate_limit('support_reply:' || _actor::text, 30, 3600);

  SELECT * INTO v_q
  FROM public.support_queries
  WHERE id = _query_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Support query not found.';
  END IF;

  IF v_q.status = 'resolved' THEN
    RAISE EXCEPTION 'invalid_state:Cannot reply to a resolved query. Reopen it first.';
  END IF;

  v_is_manager := public.has_permission_for(_actor, 'queries.manage');
  v_is_assigned_sup := (v_q.assigned_to = _actor AND public.is_support_coordinator_for(_actor));
  v_is_owner := (v_q.user_id = _actor);

  IF v_is_manager AND NOT v_is_owner THEN
    v_author_type := 'admin';
    SELECT COALESCE(NULLIF(trim(p.full_name), ''), 'Support Admin') INTO v_author_label
    FROM public.participants p WHERE p.user_id = _actor LIMIT 1;
    v_author_label := COALESCE(NULLIF(v_author_label, ''), 'Support Admin');
    IF v_req_status IS NOT NULL AND v_req_status <> 'in_progress' THEN
      RAISE EXCEPTION 'validation:Use resolve or assign actions for other status changes.';
    END IF;
  ELSIF v_is_assigned_sup THEN
    v_author_type := 'coordinator';
    SELECT COALESCE(NULLIF(trim(c.full_name), ''), 'Support Coordinator') INTO v_author_label
    FROM public.coordinators c WHERE c.user_id = _actor LIMIT 1;
    v_author_label := COALESCE(NULLIF(v_author_label, ''), 'Support Coordinator');
    IF v_req_status IS NOT NULL AND v_req_status <> 'in_progress' THEN
      RAISE EXCEPTION 'validation:Coordinators can only update message status to in_progress or use Resolve.';
    END IF;
  ELSIF v_is_owner THEN
    IF v_req_status IS NOT NULL THEN
      RAISE EXCEPTION 'forbidden:Participants cannot change query status directly.';
    END IF;
    v_author_type := 'student';
    v_author_label := COALESCE(NULLIF(trim(v_q.name), ''), 'Participant');
  ELSE
    RAISE EXCEPTION 'forbidden:You do not have permission to reply to this query.';
  END IF;

  IF char_length(v_author_label) > 80 OR public.has_unsafe_text_chars(v_author_label, false) THEN
    v_author_label := CASE
      WHEN v_author_type = 'admin' THEN 'Support Admin'
      WHEN v_author_type = 'coordinator' THEN 'Support Coordinator'
      ELSE 'Participant'
    END;
  END IF;

  INSERT INTO public.support_query_messages (
    query_id,
    author_id,
    author_type,
    author_label,
    body
  ) VALUES (
    _query_id,
    _actor,
    v_author_type,
    v_author_label,
    v_body
  )
  RETURNING id, query_id, author_type, author_label, body, created_at
  INTO v_msg;

  v_target_status := v_q.status;
  IF v_author_type IN ('admin', 'coordinator') THEN
    IF v_req_status = 'in_progress' OR v_q.status IN ('open', 'pending', 'assigned', 'reopened') THEN
      v_target_status := 'in_progress';
      UPDATE public.support_queries SET status = v_target_status WHERE id = _query_id;
    END IF;
  END IF;

  v_notify_user := CASE
    WHEN v_author_type = 'student' THEN v_q.assigned_to
    ELSE v_q.user_id
  END;

  IF v_notify_user IS NOT NULL AND v_notify_user IS DISTINCT FROM _actor THEN
    INSERT INTO public.notifications (user_id, channel, template, payload, status, dedupe_key)
    VALUES (
      v_notify_user,
      'inapp',
      'support_query_reply',
      jsonb_build_object(
        'queryId', v_q.id,
        'ticketNumber', v_q.ticket_number,
        'fromRole', v_author_type
      ),
      'queued',
      left('sup_msg:' || v_msg.id::text || ':' || left(v_notify_user::text, 8), 160)
    )
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'messageId', v_msg.id,
    'queryId', v_msg.query_id,
    'ticketNumber', v_q.ticket_number,
    'status', v_target_status,
    'authorType', v_msg.author_type,
    'authorLabel', v_msg.author_label,
    'body', v_msg.body,
    'createdAt', v_msg.created_at
  );
END
$$;

REVOKE ALL ON FUNCTION public.add_support_message(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_support_message(uuid, uuid, text, text) TO service_role;

-- 5d. Resolve query RPC (Admin/queries.manage OR currently assigned support coordinator)
CREATE OR REPLACE FUNCTION public.resolve_support_query(
  _actor uuid,
  _query_id uuid,
  _resolution_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_q record;
  v_note text := NULLIF(trim(COALESCE(_resolution_note, '')), '');
  v_is_manager boolean;
  v_is_assigned_sup boolean;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'forbidden:Direct execution is not permitted.';
  END IF;

  IF _actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated:Sign in required.';
  END IF;

  IF v_note IS NOT NULL AND (char_length(v_note) > 1000 OR public.has_unsafe_text_chars(v_note, true)) THEN
    RAISE EXCEPTION 'validation:Resolution note must be <= 1000 characters without < or > characters.';
  END IF;

  SELECT * INTO v_q
  FROM public.support_queries
  WHERE id = _query_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Support query not found.';
  END IF;

  v_is_manager := public.has_permission_for(_actor, 'queries.manage');
  v_is_assigned_sup := (v_q.assigned_to = _actor AND public.is_support_coordinator_for(_actor));

  IF NOT v_is_manager AND NOT v_is_assigned_sup THEN
    RAISE EXCEPTION 'forbidden:Only Admin or the assigned Support Coordinator can resolve this query.';
  END IF;

  IF v_q.status = 'resolved' THEN
    RAISE EXCEPTION 'invalid_state:Query is already resolved.';
  END IF;

  UPDATE public.support_queries
  SET status = 'resolved',
      resolved_by = _actor,
      resolved_at = now(),
      resolution_note = COALESCE(v_note, resolution_note)
  WHERE id = _query_id
  RETURNING * INTO v_q;

  IF v_q.user_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, channel, template, payload, status, dedupe_key)
    VALUES (
      v_q.user_id,
      'inapp',
      'support_query_resolved',
      jsonb_build_object(
        'queryId', v_q.id,
        'ticketNumber', v_q.ticket_number,
        'subject', left(v_q.subject, 120)
      ),
      'queued',
      left('sup_resolve:' || v_q.id::text || ':v' || v_q.version::text, 160)
    )
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;

  PERFORM public._write_support_audit(
    _actor,
    'support.resolve',
    _query_id::text,
    jsonb_build_object(
      'ticketNumber', v_q.ticket_number,
      'hasNote', v_note IS NOT NULL,
      'resolvedAt', v_q.resolved_at
    )
  );

  RETURN jsonb_build_object(
    'id', v_q.id,
    'ticketNumber', v_q.ticket_number,
    'status', v_q.status,
    'resolvedAt', v_q.resolved_at,
    'resolvedBy', v_q.resolved_by,
    'resolutionNote', v_q.resolution_note
  );
END
$$;

REVOKE ALL ON FUNCTION public.resolve_support_query(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_support_query(uuid, uuid, text) TO service_role;

-- 5e. Reopen resolved query RPC (Admin anytime, or student owner within 7 days & max 3 reopens)
CREATE OR REPLACE FUNCTION public.reopen_support_query(
  _actor uuid,
  _query_id uuid,
  _reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_q record;
  v_reason text := NULLIF(trim(COALESCE(_reason, '')), '');
  v_is_manager boolean;
  v_is_owner boolean;
  v_label text;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'forbidden:Direct execution is not permitted.';
  END IF;

  IF _actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated:Sign in required.';
  END IF;

  IF v_reason IS NOT NULL AND (char_length(v_reason) > 900 OR public.has_unsafe_text_chars(v_reason, true)) THEN
    RAISE EXCEPTION 'validation:Reopen reason must be <= 900 characters without < or > characters.';
  END IF;

  PERFORM public.check_rate_limit('support_reopen:' || _actor::text, 10, 3600);

  SELECT * INTO v_q
  FROM public.support_queries
  WHERE id = _query_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Support query not found.';
  END IF;

  v_is_manager := public.has_permission_for(_actor, 'queries.manage');
  v_is_owner := (v_q.user_id = _actor);

  IF NOT v_is_manager AND NOT v_is_owner THEN
    RAISE EXCEPTION 'forbidden:Only the participant (within 7 days) or an Admin can reopen this query.';
  END IF;

  IF v_q.status <> 'resolved' THEN
    RAISE EXCEPTION 'invalid_state:Only resolved queries can be reopened.';
  END IF;

  IF NOT v_is_manager THEN
    IF v_q.resolved_at IS NULL OR v_q.resolved_at < now() - interval '7 days' THEN
      RAISE EXCEPTION 'reopen_window_expired:Resolved queries can only be reopened within 7 days.';
    END IF;
    IF v_q.reopen_count >= 3 THEN
      RAISE EXCEPTION 'reopen_limit_reached:This query has reached the maximum number of reopens. Please open a new query.';
    END IF;
  END IF;

  UPDATE public.support_queries
  SET status = 'reopened',
      resolved_at = NULL,
      resolved_by = NULL,
      reopened_at = now(),
      reopened_by = _actor,
      reopen_count = reopen_count + 1
  WHERE id = _query_id
  RETURNING * INTO v_q;

  IF v_reason IS NOT NULL THEN
    v_label := CASE
      WHEN v_is_manager THEN 'Support Admin'
      ELSE COALESCE(NULLIF(trim(v_q.name), ''), 'Participant')
    END;
    IF char_length(v_label) > 80 OR public.has_unsafe_text_chars(v_label, false) THEN
      v_label := CASE WHEN v_is_manager THEN 'Support Admin' ELSE 'Participant' END;
    END IF;

    INSERT INTO public.support_query_messages (query_id, author_id, author_type, author_label, body)
    VALUES (
      _query_id,
      _actor,
      CASE WHEN v_is_manager THEN 'admin' ELSE 'student' END,
      v_label,
      'Reopened: ' || v_reason
    );
  END IF;

  IF v_q.assigned_to IS NOT NULL AND v_q.assigned_to IS DISTINCT FROM _actor THEN
    INSERT INTO public.notifications (user_id, channel, template, payload, status, dedupe_key)
    VALUES (
      v_q.assigned_to,
      'inapp',
      'support_query_reopened',
      jsonb_build_object('queryId', v_q.id, 'ticketNumber', v_q.ticket_number),
      'queued',
      left('sup_reopen:' || v_q.id::text || ':r' || v_q.reopen_count::text || ':staff', 160)
    )
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;

  IF v_is_manager AND v_q.user_id IS NOT NULL AND v_q.user_id IS DISTINCT FROM _actor THEN
    INSERT INTO public.notifications (user_id, channel, template, payload, status, dedupe_key)
    VALUES (
      v_q.user_id,
      'inapp',
      'support_query_reopened',
      jsonb_build_object('queryId', v_q.id, 'ticketNumber', v_q.ticket_number),
      'queued',
      left('sup_reopen:' || v_q.id::text || ':r' || v_q.reopen_count::text || ':stu', 160)
    )
    ON CONFLICT (dedupe_key) DO NOTHING;
  END IF;

  PERFORM public._write_support_audit(
    _actor,
    'support.reopen',
    _query_id::text,
    jsonb_build_object(
      'ticketNumber', v_q.ticket_number,
      'reopenCount', v_q.reopen_count,
      'byAdmin', v_is_manager
    )
  );

  RETURN jsonb_build_object(
    'id', v_q.id,
    'ticketNumber', v_q.ticket_number,
    'status', v_q.status,
    'reopenCount', v_q.reopen_count,
    'reopenedAt', v_q.reopened_at
  );
END
$$;

REVOKE ALL ON FUNCTION public.reopen_support_query(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reopen_support_query(uuid, uuid, text) TO service_role;

-- 5f. Audited Contact Disclosure RPC (Admin/queries.view/manage OR active assigned support coordinator while unresolved)
CREATE OR REPLACE FUNCTION public.get_support_query_contact(
  _actor uuid,
  _query_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row record;
  v_is_admin boolean;
  v_is_assigned_sup boolean;
  v_email text;
  v_phone text;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'forbidden:Direct execution is not permitted.';
  END IF;

  IF _actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated:Sign in required.';
  END IF;

  PERFORM public.check_rate_limit('support_contact_view:' || _actor::text, 60, 3600);

  SELECT
    q.id,
    q.ticket_number,
    q.status,
    q.assigned_to,
    q.name,
    q.email AS query_email,
    q.mobile AS query_mobile,
    p.full_name AS participant_name,
    p.participant_code,
    p.college,
    p.email AS participant_email,
    p.phone AS participant_phone,
    e.title AS event_title
  INTO v_row
  FROM public.support_queries q
  LEFT JOIN public.participants p ON p.user_id = COALESCE(q.participant_id, q.user_id)
  LEFT JOIN public.events e ON e.id = q.event_id
  WHERE q.id = _query_id
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Support query not found.';
  END IF;

  v_is_admin := (
    public.has_permission_for(_actor, 'queries.view')
    OR public.has_permission_for(_actor, 'queries.manage')
  );
  v_is_assigned_sup := (
    v_row.assigned_to = _actor
    AND public.is_support_coordinator_for(_actor)
  );

  IF NOT v_is_admin AND NOT v_is_assigned_sup THEN
    RAISE EXCEPTION 'forbidden:You are not authorized to view contact details for this query.';
  END IF;

  IF NOT v_is_admin AND v_row.status = 'resolved' THEN
    RAISE EXCEPTION 'contact_closed:Student contact details are hidden once a query is resolved.';
  END IF;

  v_email := COALESCE(NULLIF(trim(COALESCE(v_row.participant_email, '')), ''), NULLIF(trim(COALESCE(v_row.query_email, '')), ''));
  v_phone := COALESCE(NULLIF(trim(COALESCE(v_row.participant_phone, '')), ''), NULLIF(trim(COALESCE(v_row.query_mobile, '')), ''));

  PERFORM public._write_support_audit(
    _actor,
    'support.contact_view',
    v_row.id::text,
    jsonb_build_object(
      'ticketNumber', v_row.ticket_number,
      'emailMasked', public.mask_audit_email(v_email),
      'phoneTail', CASE WHEN v_phone IS NOT NULL AND length(v_phone) >= 4 THEN right(v_phone, 4) ELSE NULL END
    )
  );

  RETURN jsonb_build_object(
    'queryId', v_row.id,
    'ticketNumber', v_row.ticket_number,
    'studentName', COALESCE(NULLIF(trim(COALESCE(v_row.participant_name, '')), ''), v_row.name),
    'participantCode', v_row.participant_code,
    'college', COALESCE(NULLIF(trim(COALESCE(v_row.college, '')), ''), ''),
    'eventTitle', v_row.event_title,
    'phone', v_phone,
    'email', v_email
  );
END
$$;

REVOKE ALL ON FUNCTION public.get_support_query_contact(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_support_query_contact(uuid, uuid) TO service_role;

-- 5g. Scoped Support Coordinator list RPC (only assigned_to = _actor, never exposes email/mobile directly)
CREATE OR REPLACE FUNCTION public.list_coordinator_assigned_queries(
  _actor uuid,
  _bucket text DEFAULT 'active',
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
  v_bucket text := lower(trim(COALESCE(_bucket, 'active')));
  v_page int := GREATEST(1, LEAST(COALESCE(_page, 1), 100));
  v_limit int := GREATEST(1, LEAST(COALESCE(_page_size, 20), 50));
  v_offset int := (v_page - 1) * v_limit;
  v_total int;
  v_active_count int;
  v_resolved_count int;
  v_rows jsonb;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'forbidden:Direct execution is not permitted.';
  END IF;

  IF _actor IS NULL OR NOT public.is_support_coordinator_for(_actor) THEN
    RAISE EXCEPTION 'forbidden:Active Support Coordinator permission required.';
  END IF;

  SELECT
    count(*) FILTER (WHERE q.status <> 'resolved'),
    count(*) FILTER (WHERE q.status = 'resolved')
  INTO v_active_count, v_resolved_count
  FROM public.support_queries q
  WHERE q.assigned_to = _actor;

  v_total := CASE
    WHEN v_bucket = 'resolved' THEN v_resolved_count
    ELSE v_active_count
  END;

  SELECT COALESCE(jsonb_agg(item ORDER BY item->>'updatedAt' DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT jsonb_build_object(
      'id', q.id,
      'ticketNumber', q.ticket_number,
      'category', q.category,
      'priority', q.priority,
      'subject', q.subject,
      'description', q.description,
      'status', q.status,
      'studentName', COALESCE(NULLIF(trim(COALESCE(p.full_name, '')), ''), q.name),
      'participantCode', p.participant_code,
      'college', COALESCE(p.college, ''),
      'eventId', q.event_id,
      'eventTitle', e.title,
      'assignedAt', q.assigned_at,
      'resolvedAt', q.resolved_at,
      'resolutionNote', q.resolution_note,
      'reopenedAt', q.reopened_at,
      'reopenCount', q.reopen_count,
      'createdAt', q.created_at,
      'updatedAt', q.updated_at
    ) AS item
    FROM public.support_queries q
    LEFT JOIN public.participants p ON p.user_id = COALESCE(q.participant_id, q.user_id)
    LEFT JOIN public.events e ON e.id = q.event_id
    WHERE q.assigned_to = _actor
      AND (
        (v_bucket = 'resolved' AND q.status = 'resolved')
        OR (v_bucket <> 'resolved' AND q.status <> 'resolved')
      )
    ORDER BY q.updated_at DESC, q.created_at DESC
    OFFSET v_offset
    LIMIT v_limit
  ) sub;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'total', v_total,
    'activeCount', v_active_count,
    'resolvedCount', v_resolved_count,
    'page', v_page,
    'pageSize', v_limit
  );
END
$$;

REVOKE ALL ON FUNCTION public.list_coordinator_assigned_queries(uuid, text, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_coordinator_assigned_queries(uuid, text, int, int) TO service_role;
