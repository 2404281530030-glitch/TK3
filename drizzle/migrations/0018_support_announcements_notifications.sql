-- Phase 7: Support queries, announcements, my_announcements view, and notifications outbox

-- ---------------------------------------------------------------------------
-- 1. Support queries & messages
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.support_queries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 80 AND NOT public.has_unsafe_text_chars(name, false)),
  email text NOT NULL CHECK (
    email = lower(trim(email))
    AND char_length(email) BETWEEN 4 AND 254
    AND position('@' in email) > 1
    AND NOT public.has_unsafe_text_chars(email, false)
  ),
  mobile text NULL CHECK (mobile IS NULL OR mobile ~ '^[6-9][0-9]{9}$'),
  category text NOT NULL CHECK (category IN ('registration', 'payment', 'program', 'technical', 'general')),
  event_id uuid NULL REFERENCES public.events(id) ON DELETE SET NULL,
  subject text NOT NULL CHECK (char_length(trim(subject)) BETWEEN 3 AND 160 AND NOT public.has_unsafe_text_chars(subject, false)),
  description text NOT NULL CHECK (char_length(trim(description)) BETWEEN 5 AND 3000 AND NOT public.has_unsafe_text_chars(description, true)),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'resolved')),
  assigned_to uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at timestamptz NULL,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_queries_user ON public.support_queries (user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_support_queries_status_created ON public.support_queries (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_queries_event ON public.support_queries (event_id) WHERE event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_support_queries_assigned ON public.support_queries (assigned_to) WHERE assigned_to IS NOT NULL;

DROP TRIGGER IF EXISTS trg_support_queries_version ON public.support_queries;
CREATE TRIGGER trg_support_queries_version
  BEFORE UPDATE ON public.support_queries
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

REVOKE ALL ON TABLE public.support_queries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.support_queries TO authenticated;
GRANT ALL ON TABLE public.support_queries TO service_role;
ALTER TABLE public.support_queries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "support_queries read policy" ON public.support_queries;
CREATE POLICY "support_queries read policy"
  ON public.support_queries
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT public.has_permission('queries.view'))
    OR (SELECT public.has_permission('queries.manage'))
    OR (event_id IS NOT NULL AND (SELECT public.is_assigned_coordinator(event_id)))
  );

CREATE TABLE IF NOT EXISTS public.support_query_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  query_id uuid NOT NULL REFERENCES public.support_queries(id) ON DELETE CASCADE,
  author_type text NOT NULL CHECK (author_type IN ('user', 'staff')),
  author_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 3000 AND NOT public.has_unsafe_text_chars(body, true)),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_query_messages_query ON public.support_query_messages (query_id, created_at ASC);

REVOKE ALL ON TABLE public.support_query_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.support_query_messages TO authenticated;
GRANT ALL ON TABLE public.support_query_messages TO service_role;
ALTER TABLE public.support_query_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "support_query_messages read policy" ON public.support_query_messages;
CREATE POLICY "support_query_messages read policy"
  ON public.support_query_messages
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.support_queries q
      WHERE q.id = query_id
        AND (
          q.user_id = (SELECT auth.uid())
          OR (SELECT public.has_permission('queries.view'))
          OR (SELECT public.has_permission('queries.manage'))
          OR (q.event_id IS NOT NULL AND (SELECT public.is_assigned_coordinator(q.event_id)))
        )
    )
  );

CREATE OR REPLACE FUNCTION public.create_support_query(
  _user uuid,
  _name text,
  _email text,
  _mobile text,
  _category text,
  _event_id uuid,
  _subject text,
  _description text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text;
  v_mobile text;
  v_qid uuid;
BEGIN
  v_email := lower(trim(COALESCE(_email, '')));
  v_mobile := NULLIF(trim(COALESCE(_mobile, '')), '');

  PERFORM public.check_rate_limit(
    'support:' || COALESCE(_user::text, v_email),
    5,
    600
  );

  INSERT INTO public.support_queries (
    user_id, name, email, mobile, category, event_id, subject, description, status
  ) VALUES (
    _user,
    trim(COALESCE(_name, '')),
    v_email,
    v_mobile,
    _category,
    _event_id,
    trim(COALESCE(_subject, '')),
    trim(COALESCE(_description, '')),
    'pending'
  )
  RETURNING id INTO v_qid;

  INSERT INTO public.support_query_messages (query_id, author_type, author_id, body)
  VALUES (v_qid, 'user', _user, trim(COALESCE(_description, '')));

  RETURN v_qid;
END
$$;

REVOKE ALL ON FUNCTION public.create_support_query(uuid, text, text, text, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_support_query(uuid, text, text, text, text, uuid, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.reply_support_query(
  _actor uuid,
  _query uuid,
  _body text,
  _new_status text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  q_rec record;
  v_is_staff boolean;
  v_is_owner boolean;
  v_msg_id uuid;
BEGIN
  IF _actor IS NULL THEN RAISE EXCEPTION 'Invalid actor'; END IF;
  SELECT * INTO q_rec FROM public.support_queries WHERE id = _query FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Support query not found'; END IF;

  v_is_owner := (q_rec.user_id IS NOT NULL AND q_rec.user_id = _actor);
  v_is_staff := public.has_permission_for(_actor, 'queries.manage')
                OR (q_rec.event_id IS NOT NULL AND public.is_coordinator_assigned_user(_actor, q_rec.event_id));

  IF NOT v_is_owner AND NOT v_is_staff THEN
    RAISE EXCEPTION 'Forbidden: cannot reply to this query';
  END IF;

  INSERT INTO public.support_query_messages (query_id, author_type, author_id, body)
  VALUES (_query, CASE WHEN v_is_staff THEN 'staff' ELSE 'user' END, _actor, trim(COALESCE(_body, '')))
  RETURNING id INTO v_msg_id;

  IF v_is_staff AND _new_status IS NOT NULL THEN
    IF _new_status NOT IN ('pending', 'in_progress', 'resolved') THEN
      RAISE EXCEPTION 'Invalid support query status';
    END IF;
    UPDATE public.support_queries
    SET status = _new_status,
        resolved_at = CASE WHEN _new_status = 'resolved' THEN COALESCE(resolved_at, now()) ELSE NULL END
    WHERE id = _query;
  ELSIF v_is_staff AND q_rec.status = 'pending' THEN
    UPDATE public.support_queries SET status = 'in_progress' WHERE id = _query;
  END IF;

  RETURN v_msg_id;
END
$$;

REVOKE ALL ON FUNCTION public.reply_support_query(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reply_support_query(uuid, uuid, text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Announcements & security-invoker my_announcements view
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 2 AND 140 AND NOT public.has_unsafe_text_chars(title, false)),
  body text NOT NULL CHECK (char_length(trim(body)) BETWEEN 2 AND 3000 AND NOT public.has_unsafe_text_chars(body, true)),
  audience text NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'event')),
  event_id uuid NULL REFERENCES public.events(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  publish_at timestamptz NULL,
  expires_at timestamptz NULL,
  created_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT announcements_audience_event CHECK (
    (audience = 'all' AND event_id IS NULL)
    OR (audience = 'event' AND event_id IS NOT NULL)
  ),
  CONSTRAINT announcements_time_bounds CHECK (
    expires_at IS NULL OR publish_at IS NULL OR expires_at >= publish_at
  )
);

CREATE INDEX IF NOT EXISTS idx_announcements_status_pub ON public.announcements (status, publish_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_announcements_event ON public.announcements (event_id) WHERE event_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_announcements_version ON public.announcements;
CREATE TRIGGER trg_announcements_version
  BEFORE UPDATE ON public.announcements
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

REVOKE ALL ON TABLE public.announcements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.announcements TO authenticated;
GRANT ALL ON TABLE public.announcements TO service_role;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "announcements read policy" ON public.announcements;
CREATE POLICY "announcements read policy"
  ON public.announcements
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('announcements.manage'))
    OR (event_id IS NOT NULL AND (SELECT public.is_assigned_coordinator(event_id)))
    OR (
      status = 'published'
      AND (publish_at IS NULL OR publish_at <= now())
      AND (expires_at IS NULL OR expires_at > now())
      AND (
        audience = 'all'
        OR EXISTS (
          SELECT 1 FROM public.event_registrations r
          WHERE r.event_id = announcements.event_id
            AND r.user_id = (SELECT auth.uid())
            AND r.status = 'confirmed'
        )
      )
    )
  );

CREATE OR REPLACE VIEW public.my_announcements
WITH (security_invoker = true)
AS
SELECT
  a.id,
  a.title,
  a.body,
  a.audience,
  a.event_id,
  a.publish_at,
  a.expires_at,
  a.created_at
FROM public.announcements a
WHERE a.status = 'published'
  AND (a.publish_at IS NULL OR a.publish_at <= now())
  AND (a.expires_at IS NULL OR a.expires_at > now())
  AND (
    a.audience = 'all'
    OR EXISTS (
      SELECT 1 FROM public.event_registrations r
      WHERE r.event_id = a.event_id
        AND r.user_id = (SELECT auth.uid())
        AND r.status = 'confirmed'
    )
  );

REVOKE ALL ON public.my_announcements FROM PUBLIC, anon;
GRANT SELECT ON public.my_announcements TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.create_coordinator_announcement(
  _actor uuid,
  _event_id uuid,
  _title text,
  _body text,
  _publish boolean DEFAULT true,
  _expires_at timestamptz DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF _actor IS NULL OR _event_id IS NULL OR (
    NOT public.is_coordinator_assigned_user(_actor, _event_id)
    AND NOT public.has_permission_for(_actor, 'announcements.manage')
  ) THEN
    RAISE EXCEPTION 'Forbidden: coordinator assignment for event or announcements.manage required';
  END IF;

  INSERT INTO public.announcements (
    title, body, audience, event_id, status, publish_at, expires_at, created_by
  ) VALUES (
    trim(COALESCE(_title, '')),
    trim(COALESCE(_body, '')),
    'event',
    _event_id,
    CASE WHEN COALESCE(_publish, true) THEN 'published' ELSE 'draft' END,
    CASE WHEN COALESCE(_publish, true) THEN now() ELSE NULL END,
    _expires_at,
    _actor
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END
$$;

REVOKE ALL ON FUNCTION public.create_coordinator_announcement(uuid, uuid, text, text, boolean, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_coordinator_announcement(uuid, uuid, text, text, boolean, timestamptz) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Notifications outbox & worker queue claiming
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'inapp')),
  template text NOT NULL CHECK (char_length(trim(template)) BETWEEN 2 AND 80 AND NOT public.has_unsafe_text_chars(template, false)),
  to_address text NULL CHECK (
    to_address IS NULL OR (char_length(to_address) <= 254 AND NOT public.has_unsafe_text_chars(to_address, false))
  ),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed')),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text NULL CHECK (last_error IS NULL OR (char_length(last_error) <= 300 AND NOT public.has_unsafe_text_chars(last_error, false))),
  scheduled_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz NULL,
  dedupe_key text NULL UNIQUE CHECK (dedupe_key IS NULL OR (char_length(dedupe_key) <= 160 AND NOT public.has_unsafe_text_chars(dedupe_key, false))),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notifications_payload_no_secrets CHECK (
    payload::text !~* '("pass_token"|"secret"|"razorpay_signature"|"cvv")'
  )
);

CREATE INDEX IF NOT EXISTS idx_notifications_claim ON public.notifications (status, scheduled_at ASC)
  WHERE status IN ('queued');
CREATE INDEX IF NOT EXISTS idx_notifications_user_inapp ON public.notifications (user_id, created_at DESC)
  WHERE user_id IS NOT NULL AND channel = 'inapp';

REVOKE ALL ON TABLE public.notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.notifications TO authenticated;
GRANT ALL ON TABLE public.notifications TO service_role;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notifications read policy" ON public.notifications;
CREATE POLICY "notifications read policy"
  ON public.notifications
  FOR SELECT
  TO authenticated
  USING (
    (user_id = (SELECT auth.uid()) AND channel = 'inapp')
    OR (SELECT public.has_permission('announcements.manage'))
    OR (SELECT public.has_permission('queries.manage'))
  );

CREATE OR REPLACE FUNCTION public.claim_notifications(_limit int DEFAULT 20)
RETURNS SETOF public.notifications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  WITH locked AS (
    SELECT n.id
    FROM public.notifications n
    WHERE n.status = 'queued'
      AND n.scheduled_at <= now()
    ORDER BY n.scheduled_at ASC, n.created_at ASC
    LIMIT GREATEST(1, LEAST(_limit, 100))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.notifications n
  SET status = 'sending',
      attempts = n.attempts + 1,
      updated_at = now()
  FROM locked
  WHERE n.id = locked.id
  RETURNING n.*;
END
$$;

REVOKE ALL ON FUNCTION public.claim_notifications(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_notifications(int) TO service_role;

CREATE OR REPLACE FUNCTION public.mark_notification_result(
  _id uuid,
  _success boolean,
  _error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.notifications
  SET status = CASE WHEN _success THEN 'sent' ELSE 'failed' END,
      sent_at = CASE WHEN _success THEN now() ELSE sent_at END,
      last_error = CASE WHEN _success THEN NULL ELSE left(COALESCE(_error, 'Delivery failed'), 300) END,
      updated_at = now()
  WHERE id = _id;
END
$$;

REVOKE ALL ON FUNCTION public.mark_notification_result(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_notification_result(uuid, boolean, text) TO service_role;

-- Implement Phase 4 notification outbox enqueue hook cleanly (no secrets in payload!)
CREATE OR REPLACE FUNCTION public.enqueue_payment_confirmation_notification(_payment_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  p_rec record;
BEGIN
  SELECT p.id, p.user_id, p.checkout_id, p.amount_paise, pt.participant_code
  INTO p_rec
  FROM public.payments p
  LEFT JOIN public.participants pt ON pt.user_id = p.user_id
  WHERE p.id = _payment_id;

  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO public.notifications (
    user_id, channel, template, to_address, payload, status, dedupe_key
  ) VALUES (
    p_rec.user_id,
    'inapp',
    'payment_confirmed',
    NULL,
    jsonb_build_object(
      'paymentId', p_rec.id,
      'checkoutId', p_rec.checkout_id,
      'amountPaise', p_rec.amount_paise,
      'participantCode', p_rec.participant_code
    ),
    'queued',
    'payment_confirmed:' || p_rec.id::text
  )
  ON CONFLICT (dedupe_key) DO NOTHING;
END
$$;

REVOKE ALL ON FUNCTION public.enqueue_payment_confirmation_notification(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_payment_confirmation_notification(uuid) TO service_role;
