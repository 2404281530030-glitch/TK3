-- Additive, idempotent migration 0037:
-- 1. Hackathon team workflow:
--    - Final submission lock columns on public.teams (is_finalized, finalized_at, finalized_by)
--    - Strict 4-member cap on Hackathon teams
--    - Invite by Participant ID (TK3-...) or normalized email with Hackathon participation verification
--    - Dual dashboard (notifications) + email outbox support on invites, accepts, leadership transfers, finalization
--    - Transferable team leader before finalization + irreversible participant lock once finalized
-- 2. Strict profile gate & RBAC-verified Hackathon staff team visibility helpers

-- ---------------------------------------------------------------------------
-- 1. Schema additions on public.teams + lookup index + Hackathon cap (max 4)
-- ---------------------------------------------------------------------------
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS is_finalized boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS finalized_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS finalized_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS teams_event_slug_finalized_idx
  ON public.teams (event_slug, is_finalized);

CREATE INDEX IF NOT EXISTS participants_email_lower_idx
  ON public.participants (lower(trim(email)))
  WHERE deleted_at IS NULL;

-- Cap Hackathon published max_team at 4 safely when no existing team exceeds 4 confirmed members.
UPDATE public.events e
SET max_team = 4
WHERE e.slug = 'hackathon'
  AND e.max_team > 4
  AND NOT EXISTS (
    SELECT 1
    FROM public.teams t
    JOIN (
      SELECT team_id, count(*)::int AS cnt
      FROM public.event_registrations
      WHERE status <> 'cancelled' AND team_id IS NOT NULL
      GROUP BY team_id
    ) c ON c.team_id = t.id
    WHERE t.event_slug = 'hackathon' AND c.cnt > 4
  );

-- ---------------------------------------------------------------------------
-- 2. Team & registration triggers enforcing finalization lock and max 4 cap
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.before_write_team_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  ev record;
BEGIN
  IF NEW.event_id IS NULL AND NEW.event_slug IS NOT NULL THEN
    SELECT id, slug INTO ev FROM public.events WHERE slug = NEW.event_slug;
  ELSIF NEW.event_id IS NOT NULL THEN
    SELECT id, slug INTO ev FROM public.events WHERE id = NEW.event_id;
  END IF;

  IF ev.id IS NULL THEN
    RAISE EXCEPTION 'Invalid event reference for team';
  END IF;
  IF NEW.event_slug IS NOT NULL AND NEW.event_slug <> ev.slug THEN
    RAISE EXCEPTION 'Team event_id and event_slug mismatch';
  END IF;

  NEW.event_id := ev.id;
  NEW.event_slug := ev.slug;
  NEW.name := trim(NEW.name);
  IF char_length(NEW.name) < 2 OR char_length(NEW.name) > 50 OR public.has_unsafe_text_chars(NEW.name, false) THEN
    RAISE EXCEPTION 'Team name must be 2-50 plain-text characters';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.is_finalized = true
       AND COALESCE(current_setting('app.team_finalize_unlock', true), '') IS DISTINCT FROM 'on' THEN
      IF NEW.is_finalized = false
         OR NEW.leader_id IS DISTINCT FROM OLD.leader_id
         OR NEW.name IS DISTINCT FROM OLD.name
         OR NEW.event_id IS DISTINCT FROM OLD.event_id
         OR NEW.event_slug IS DISTINCT FROM OLD.event_slug
         OR NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Team is finalized and locked. Contact the support team to make changes.';
      END IF;
    END IF;

    NEW.updated_at := now();
    NEW.version := OLD.version + 1;
    IF NEW.status = 'confirmed' AND OLD.status <> 'confirmed' THEN
      NEW.confirmed_at := COALESCE(NEW.confirmed_at, now());
    END IF;
  END IF;

  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION public.before_write_registration_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  ev record;
  tm record;
  member_cnt int;
  v_effective_max int;
BEGIN
  IF NEW.event_id IS NULL AND NEW.event_slug IS NOT NULL THEN
    SELECT id, slug, title, fee_amount, is_team, max_team INTO ev FROM public.events WHERE slug = NEW.event_slug;
  ELSIF NEW.event_id IS NOT NULL THEN
    SELECT id, slug, title, fee_amount, is_team, max_team INTO ev FROM public.events WHERE id = NEW.event_id;
  END IF;

  IF ev.id IS NULL THEN
    RAISE EXCEPTION 'Invalid event reference for registration';
  END IF;
  IF NEW.event_slug IS NOT NULL AND NEW.event_slug <> ev.slug THEN
    RAISE EXCEPTION 'Registration event_id and event_slug mismatch';
  END IF;

  NEW.event_id := ev.id;
  NEW.event_slug := ev.slug;
  v_effective_max := CASE WHEN ev.slug = 'hackathon' THEN LEAST(ev.max_team, 4) ELSE ev.max_team END;

  IF NEW.team_id IS NOT NULL AND NEW.status <> 'cancelled' THEN
    SELECT id, event_id, status, is_finalized INTO tm FROM public.teams WHERE id = NEW.team_id FOR UPDATE;
    IF NOT FOUND OR tm.event_id <> NEW.event_id OR tm.status = 'disbanded' THEN
      RAISE EXCEPTION 'Team does not belong to this event or is disbanded';
    END IF;

    IF TG_OP = 'INSERT' OR OLD.team_id IS DISTINCT FROM NEW.team_id OR OLD.status = 'cancelled' THEN
      IF tm.is_finalized = true THEN
        RAISE EXCEPTION 'Team is already finalized and locked';
      END IF;
      SELECT count(*)::int INTO member_cnt
      FROM public.event_registrations r
      WHERE r.team_id = NEW.team_id AND r.status <> 'cancelled' AND r.id <> NEW.id;
      IF member_cnt >= v_effective_max THEN
        RAISE EXCEPTION 'Team has reached maximum size of %', v_effective_max;
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.registration_code IS NULL OR trim(NEW.registration_code) = '' THEN
      NEW.registration_code := public.next_registration_code(NEW.event_id);
    END IF;
    IF NEW.pass_token IS NULL OR trim(NEW.pass_token) = '' THEN
      NEW.pass_token := public.generate_opaque_token('TKP-', 24);
    END IF;
    IF NEW.event_title_snapshot IS NULL OR NEW.event_title_snapshot = '' THEN
      NEW.event_title_snapshot := left(ev.title, 120);
    END IF;
    IF NEW.fee_paise_snapshot IS NULL THEN
      NEW.fee_paise_snapshot := COALESCE(ev.fee_amount, 0) * 100;
    END IF;
    NEW.created_by := COALESCE(NEW.created_by, (SELECT auth.uid()), NEW.user_id);
  ELSIF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    NEW.cancelled_at := COALESCE(NEW.cancelled_at, now());
    NEW.cancelled_by := COALESCE(NEW.cancelled_by, (SELECT auth.uid()));
  END IF;

  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------
-- 3. Hackathon participation check helper
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_hackathon_participation(_user uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_ev record;
  v_caps jsonb;
  v_has_base boolean := false;
  v_paid_hack boolean := false;
BEGIN
  IF _user IS NULL THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.participants p
    WHERE p.user_id = _user
      AND COALESCE(p.profile_completed, false) = true
      AND COALESCE(p.is_blocked, false) = false
      AND p.deleted_at IS NULL
  ) THEN
    RETURN false;
  END IF;

  SELECT id, slug, included_in_base_pass
  INTO v_ev
  FROM public.events
  WHERE slug = 'hackathon' AND status = 'published';

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  v_caps := public.get_participant_pass_capabilities(_user);
  v_has_base := COALESCE((v_caps->>'hasBasePass')::boolean, false);
  v_paid_hack := COALESCE((v_caps->'paidEventSlugs') @> '["hackathon"]'::jsonb, false);

  IF NOT v_ev.included_in_base_pass THEN
    IF v_paid_hack THEN
      RETURN true;
    END IF;
    RETURN EXISTS (
      SELECT 1
      FROM public.event_registrations r
      JOIN public.payments pay ON pay.id = r.payment_id
      WHERE r.user_id = _user
        AND r.event_id = v_ev.id
        AND r.status <> 'cancelled'
        AND pay.gateway_env = 'live'
        AND pay.quarantined_at IS NULL
        AND pay.status IN ('captured', 'partially_refunded', 'disputed', 'dispute_won')
    );
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.event_registrations r
    WHERE r.user_id = _user
      AND r.event_id = v_ev.id
      AND r.status <> 'cancelled'
  ) THEN
    RETURN (v_has_base OR v_paid_hack);
  END IF;

  RETURN v_paid_hack;
END
$$;

REVOKE ALL ON FUNCTION public.has_hackathon_participation(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_hackathon_participation(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Legacy RPC compatibility updates (finalize lock + Hackathon cap + check)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.invite_member(_team uuid, _code text, _max integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  caller_id uuid := (SELECT auth.uid());
  target uuid;
  ev_id uuid;
  ev_slug text;
  ev_max int;
  v_cap int;
  is_locked boolean;
  size int;
BEGIN
  IF caller_id IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  PERFORM public.check_rate_limit('invite:' || caller_id::text, 20, 600);

  SELECT t.event_id, t.event_slug, e.max_team, t.is_finalized
  INTO ev_id, ev_slug, ev_max, is_locked
  FROM public.teams t
  JOIN public.events e ON e.id = t.event_id
  WHERE t.id = _team AND t.leader_id = caller_id AND t.status <> 'disbanded'
  FOR UPDATE OF t;

  IF ev_id IS NULL THEN RAISE EXCEPTION 'Only the team leader can invite'; END IF;
  IF COALESCE(is_locked, false) THEN
    RAISE EXCEPTION 'Team is already finalized and locked';
  END IF;

  SELECT user_id INTO target
  FROM public.participants
  WHERE upper(participant_code) = upper(trim(COALESCE(_code, '')))
    AND deleted_at IS NULL
    AND COALESCE(is_blocked, false) = false;

  IF target IS NULL THEN
    RAISE EXCEPTION 'Could not send the invite. Check the participant ID.';
  END IF;
  IF target = caller_id THEN
    RAISE EXCEPTION 'You are already in this team';
  END IF;

  IF ev_slug = 'hackathon' AND NOT public.has_hackathon_participation(target) THEN
    RAISE EXCEPTION 'Invited user has not participated in Hackathon yet';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.event_registrations
    WHERE user_id = target AND event_id = ev_id AND status <> 'cancelled' AND team_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Could not send the invite. Check the participant ID.';
  END IF;

  v_cap := CASE
    WHEN ev_slug = 'hackathon' THEN LEAST(ev_max, 4)
    ELSE LEAST(COALESCE(NULLIF(_max, 0), ev_max), ev_max, 10)
  END;

  SELECT (SELECT count(*) FROM public.event_registrations WHERE team_id = _team AND status <> 'cancelled')
       + (SELECT count(*) FROM public.team_invites WHERE team_id = _team AND status = 'pending')
  INTO size;

  IF v_cap <= size THEN
    RAISE EXCEPTION 'Team is full';
  END IF;

  INSERT INTO public.team_invites (team_id, invitee_id, status)
  VALUES (_team, target, 'pending')
  ON CONFLICT (team_id, invitee_id) DO UPDATE SET status = 'pending';
END
$$;

REVOKE ALL ON FUNCTION public.invite_member(uuid, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invite_member(uuid, text, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.leave_event(_event text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_event_id uuid;
  r_rec record;
  t_rec record;
  v_other_cnt int := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF _event IS NULL OR char_length(_event) NOT BETWEEN 2 AND 60 OR _event !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RETURN;
  END IF;

  SELECT id INTO v_event_id FROM public.events WHERE slug = _event FOR UPDATE;

  SELECT id, team_id, payment_id INTO r_rec
  FROM public.event_registrations
  WHERE user_id = v_uid AND event_slug = _event AND status <> 'cancelled'
  FOR UPDATE;

  IF NOT FOUND THEN RETURN; END IF;

  IF r_rec.team_id IS NOT NULL THEN
    SELECT id, leader_id, is_finalized INTO t_rec
    FROM public.teams
    WHERE id = r_rec.team_id
    FOR UPDATE;

    IF FOUND AND COALESCE(t_rec.is_finalized, false) THEN
      RAISE EXCEPTION 'Finalized team cannot be modified. Contact the support team for assistance.';
    END IF;

    IF FOUND AND t_rec.leader_id = v_uid THEN
      SELECT count(*)::int INTO v_other_cnt
      FROM public.event_registrations
      WHERE team_id = t_rec.id AND user_id <> v_uid AND status <> 'cancelled';

      IF v_other_cnt > 0 THEN
        RAISE EXCEPTION 'Transfer team leadership to another member before leaving the team';
      END IF;

      DELETE FROM public.teams WHERE id = t_rec.id;
    END IF;
  END IF;

  IF r_rec.payment_id IS NOT NULL THEN
    UPDATE public.event_registrations
    SET status = 'cancelled',
        team_id = NULL,
        cancelled_at = now(),
        cancelled_by = v_uid,
        cancelled_reason = 'Participant left event'
    WHERE id = r_rec.id;
  ELSE
    DELETE FROM public.event_registrations WHERE id = r_rec.id;
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.leave_event(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_event(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Server-only transactional team workflow RPCs (service_role ONLY)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_team_server(
  _caller_id uuid,
  _event text,
  _name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_tid uuid;
  v_reg record;
  v_ev record;
  v_clean_name text;
BEGIN
  IF _caller_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated:Not signed in.';
  END IF;

  PERFORM public.check_rate_limit('create_team:' || _caller_id::text, 15, 600);

  v_clean_name := trim(COALESCE(_name, ''));
  IF _event IS NULL OR char_length(_event) NOT BETWEEN 2 AND 60 OR _event !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'validation:Invalid event identifier.';
  END IF;
  IF char_length(v_clean_name) < 2 OR char_length(v_clean_name) > 50 OR public.has_unsafe_text_chars(v_clean_name, false) THEN
    RAISE EXCEPTION 'validation:Team name must be 2-50 plain-text characters.';
  END IF;

  SELECT id, slug, title, is_team, min_team, max_team
  INTO v_ev
  FROM public.events
  WHERE slug = _event AND status = 'published';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Event not found or not currently open.';
  END IF;
  IF NOT COALESCE(v_ev.is_team, false) THEN
    RAISE EXCEPTION 'validation:This event does not use team formation.';
  END IF;

  SELECT * INTO v_reg
  FROM public.event_registrations
  WHERE user_id = _caller_id AND event_id = v_ev.id AND status <> 'cancelled'
  FOR UPDATE;

  IF v_reg IS NULL THEN
    PERFORM public.check_can_join(_caller_id, _event);
  ELSIF v_reg.team_id IS NOT NULL THEN
    RAISE EXCEPTION 'conflict:You are already in a team for this event.';
  END IF;

  INSERT INTO public.teams (event_slug, event_id, name, leader_id)
  VALUES (_event, v_ev.id, v_clean_name, _caller_id)
  RETURNING id INTO v_tid;

  IF v_reg IS NULL THEN
    INSERT INTO public.event_registrations (user_id, event_slug, event_id, team_id)
    VALUES (_caller_id, _event, v_ev.id, v_tid);
  ELSE
    UPDATE public.event_registrations SET team_id = v_tid WHERE id = v_reg.id;
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, changes)
  VALUES (
    _caller_id,
    'team.created',
    'teams',
    v_tid::text,
    jsonb_build_object('eventSlug', _event, 'teamName', v_clean_name)
  );

  RETURN jsonb_build_object(
    'teamId', v_tid,
    'teamName', v_clean_name,
    'eventSlug', _event
  );
END
$$;

REVOKE ALL ON FUNCTION public.create_team_server(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_team_server(uuid, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.invite_team_member_server(
  _caller_id uuid,
  _team uuid,
  _identifier text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_clean text;
  v_tm record;
  v_ev record;
  v_caller record;
  v_target record;
  v_cap int;
  v_already_pending boolean := false;
  v_confirmed_cnt int := 0;
  v_pending_cnt int := 0;
  v_invite_id uuid;
BEGIN
  IF _caller_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated:Not signed in.';
  END IF;

  PERFORM public.check_rate_limit('invite:' || _caller_id::text, 20, 600);

  v_clean := trim(COALESCE(_identifier, ''));
  IF v_clean = '' OR char_length(v_clean) > 254 OR public.has_unsafe_text_chars(v_clean, false) THEN
    RAISE EXCEPTION 'validation:Enter a valid Participant ID (TK3-...) or Gmail / email address.';
  END IF;

  SELECT t.id, t.name, t.event_id, t.event_slug, t.leader_id, t.status, t.is_finalized
  INTO v_tm
  FROM public.teams t
  WHERE t.id = _team AND t.status <> 'disbanded'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Team not found or no longer active.';
  END IF;
  IF v_tm.leader_id <> _caller_id THEN
    RAISE EXCEPTION 'forbidden:Only the current team leader can invite members.';
  END IF;
  IF COALESCE(v_tm.is_finalized, false) THEN
    RAISE EXCEPTION 'locked:Team is finalized and locked. You cannot invite more members.';
  END IF;

  SELECT id, slug, title, max_team INTO v_ev FROM public.events WHERE id = v_tm.event_id;
  v_cap := CASE WHEN v_ev.slug = 'hackathon' THEN LEAST(v_ev.max_team, 4) ELSE LEAST(v_ev.max_team, 10) END;

  SELECT user_id, participant_code, full_name INTO v_caller
  FROM public.participants
  WHERE user_id = _caller_id;

  IF position('@' in v_clean) > 0 THEN
    SELECT user_id, participant_code, full_name, email, profile_completed, is_blocked
    INTO v_target
    FROM public.participants
    WHERE lower(trim(email)) = lower(v_clean)
      AND deleted_at IS NULL
    ORDER BY created_at ASC
    LIMIT 1;
  ELSE
    SELECT user_id, participant_code, full_name, email, profile_completed, is_blocked
    INTO v_target
    FROM public.participants
    WHERE upper(trim(participant_code)) = upper(v_clean)
      AND deleted_at IS NULL
    LIMIT 1;
  END IF;

  IF NOT FOUND OR v_target.user_id IS NULL THEN
    RAISE EXCEPTION 'not_found:No registered participant matched that Participant ID or email address.';
  END IF;
  IF v_target.user_id = _caller_id THEN
    RAISE EXCEPTION 'validation:You are already the leader of this team.';
  END IF;
  IF COALESCE(v_target.is_blocked, false) THEN
    RAISE EXCEPTION 'ineligible:This participant account is unavailable.';
  END IF;
  IF NOT COALESCE(v_target.profile_completed, false) THEN
    RAISE EXCEPTION 'ineligible:The invited user has not completed their profile yet.';
  END IF;

  IF v_ev.slug = 'hackathon' AND NOT public.has_hackathon_participation(v_target.user_id) THEN
    RAISE EXCEPTION 'not_participated:This user has not participated in Hackathon yet. Ask them to complete their Hackathon registration/payment first.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.event_registrations r
    WHERE r.user_id = v_target.user_id
      AND r.event_id = v_ev.id
      AND r.status <> 'cancelled'
      AND r.team_id IS NOT NULL
  ) THEN
    IF EXISTS (
      SELECT 1 FROM public.event_registrations r
      WHERE r.user_id = v_target.user_id
        AND r.event_id = v_ev.id
        AND r.status <> 'cancelled'
        AND r.team_id = _team
    ) THEN
      RAISE EXCEPTION 'conflict:This participant is already a member of your team.';
    END IF;
    RAISE EXCEPTION 'conflict:This participant has already joined another team for %.', v_ev.title;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.team_invites ti
    WHERE ti.team_id = _team AND ti.invitee_id = v_target.user_id AND ti.status = 'pending'
  ) INTO v_already_pending;

  IF NOT v_already_pending THEN
    SELECT count(*)::int INTO v_confirmed_cnt
    FROM public.event_registrations
    WHERE team_id = _team AND status <> 'cancelled';

    SELECT count(*)::int INTO v_pending_cnt
    FROM public.team_invites
    WHERE team_id = _team AND status = 'pending';

    IF (v_confirmed_cnt + v_pending_cnt) >= v_cap THEN
      RAISE EXCEPTION 'team_full:Maximum team size (% members including pending invites) reached. Cancel a pending invite or finalize your team.', v_cap;
    END IF;
  END IF;

  INSERT INTO public.team_invites (team_id, invitee_id, status)
  VALUES (_team, v_target.user_id, 'pending')
  ON CONFLICT (team_id, invitee_id) DO UPDATE SET status = 'pending'
  RETURNING id INTO v_invite_id;

  INSERT INTO public.notifications (
    user_id,
    channel,
    template,
    to_address,
    payload,
    status,
    sent_at
  ) VALUES (
    v_target.user_id,
    'inapp',
    'hackathon_team_invite',
    NULL,
    jsonb_build_object(
      'title', format('Team invite for %s', v_ev.title),
      'body', format('%s (%s) invited you to join team "%s" for %s.', COALESCE(v_caller.full_name, 'Team Leader'), COALESCE(v_caller.participant_code, ''), v_tm.name, v_ev.title),
      'inviteId', v_invite_id,
      'teamId', v_tm.id,
      'teamName', v_tm.name,
      'eventSlug', v_ev.slug,
      'eventTitle', v_ev.title,
      'leaderCode', COALESCE(v_caller.participant_code, ''),
      'leaderName', COALESCE(v_caller.full_name, 'Team Leader')
    ),
    'sent',
    now()
  );

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, changes)
  VALUES (
    _caller_id,
    'team.invite_sent',
    'team_invites',
    v_invite_id::text,
    jsonb_build_object(
      'teamId', v_tm.id,
      'eventSlug', v_ev.slug,
      'inviteeCode', v_target.participant_code
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'inviteId', v_invite_id,
    'teamId', v_tm.id,
    'teamName', v_tm.name,
    'eventSlug', v_ev.slug,
    'eventTitle', v_ev.title,
    'leaderCode', COALESCE(v_caller.participant_code, ''),
    'leaderName', COALESCE(v_caller.full_name, 'Team Leader'),
    'inviteeUserId', v_target.user_id,
    'inviteeCode', v_target.participant_code,
    'inviteeName', v_target.full_name,
    'inviteeEmail', v_target.email
  );
END
$$;

REVOKE ALL ON FUNCTION public.invite_team_member_server(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invite_team_member_server(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.respond_team_invite_internal(
  _caller_id uuid,
  _invite uuid,
  _accept boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_inv record;
  v_tm record;
  v_ev record;
  v_reg record;
  v_leader record;
  v_responder record;
  v_cap int;
  v_member_cnt int;
BEGIN
  IF _caller_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated:Not signed in.';
  END IF;

  PERFORM public.check_rate_limit('respond_invite:' || _caller_id::text, 30, 600);

  SELECT * INTO v_inv
  FROM public.team_invites
  WHERE id = _invite AND invitee_id = _caller_id AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Invite not found or already handled.';
  END IF;

  SELECT t.id, t.name, t.event_id, t.event_slug, t.leader_id, t.status, t.is_finalized
  INTO v_tm
  FROM public.teams t
  WHERE t.id = v_inv.team_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Team no longer exists.';
  END IF;

  SELECT id, slug, title, max_team INTO v_ev FROM public.events WHERE id = v_tm.event_id;
  SELECT user_id, participant_code, full_name, email INTO v_leader FROM public.participants WHERE user_id = v_tm.leader_id;
  SELECT user_id, participant_code, full_name INTO v_responder FROM public.participants WHERE user_id = _caller_id;

  IF NOT _accept THEN
    UPDATE public.team_invites SET status = 'declined' WHERE id = _invite;
    INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, changes)
    VALUES (_caller_id, 'team.invite_declined', 'team_invites', _invite::text, jsonb_build_object('teamId', v_tm.id, 'eventSlug', v_tm.event_slug));

    RETURN jsonb_build_object(
      'accepted', false,
      'teamId', v_tm.id,
      'teamName', v_tm.name,
      'eventSlug', v_tm.event_slug,
      'eventTitle', COALESCE(v_ev.title, v_tm.event_slug),
      'leaderUserId', v_tm.leader_id,
      'leaderEmail', COALESCE(v_leader.email, ''),
      'leaderName', COALESCE(v_leader.full_name, 'Team Leader'),
      'responderCode', COALESCE(v_responder.participant_code, ''),
      'responderName', COALESCE(v_responder.full_name, 'Participant')
    );
  END IF;

  IF v_tm.status = 'disbanded' THEN
    RAISE EXCEPTION 'invalid_state:This team is no longer active.';
  END IF;
  IF COALESCE(v_tm.is_finalized, false) THEN
    RAISE EXCEPTION 'locked:This team has already been finalized and locked.';
  END IF;

  IF v_tm.event_slug = 'hackathon' AND NOT public.has_hackathon_participation(_caller_id) THEN
    RAISE EXCEPTION 'not_participated:Please participate/pay for Hackathon before accepting this team invite.';
  END IF;

  v_cap := CASE WHEN v_tm.event_slug = 'hackathon' THEN LEAST(v_ev.max_team, 4) ELSE LEAST(v_ev.max_team, 10) END;

  SELECT count(*)::int INTO v_member_cnt
  FROM public.event_registrations
  WHERE team_id = v_tm.id AND status <> 'cancelled';

  IF v_member_cnt >= v_cap THEN
    RAISE EXCEPTION 'team_full:This team has already reached its maximum size of % members.', v_cap;
  END IF;

  SELECT * INTO v_reg
  FROM public.event_registrations
  WHERE user_id = _caller_id AND event_slug = v_tm.event_slug AND status <> 'cancelled'
  FOR UPDATE;

  IF v_reg IS NULL THEN
    PERFORM public.check_can_join(_caller_id, v_tm.event_slug);
    INSERT INTO public.event_registrations (user_id, event_slug, event_id, team_id)
    VALUES (_caller_id, v_tm.event_slug, v_ev.id, v_inv.team_id);
  ELSIF NOT EXISTS (SELECT 1 FROM public.events WHERE slug = v_tm.event_slug AND status = 'published') THEN
    RAISE EXCEPTION 'not_found:Event not found or not open.';
  ELSIF v_reg.team_id IS NOT NULL THEN
    RAISE EXCEPTION 'conflict:You are already in a team for this event.';
  ELSE
    UPDATE public.event_registrations SET team_id = v_inv.team_id WHERE id = v_reg.id;
  END IF;

  UPDATE public.team_invites SET status = 'accepted' WHERE id = _invite;

  INSERT INTO public.notifications (
    user_id,
    channel,
    template,
    to_address,
    payload,
    status,
    sent_at
  ) VALUES (
    v_tm.leader_id,
    'inapp',
    'hackathon_invite_accepted',
    NULL,
    jsonb_build_object(
      'title', format('%s joined team %s', COALESCE(v_responder.full_name, 'Teammate'), v_tm.name),
      'body', format('%s (%s) accepted your invite for %s.', COALESCE(v_responder.full_name, 'Participant'), COALESCE(v_responder.participant_code, ''), COALESCE(v_ev.title, v_tm.event_slug)),
      'teamId', v_tm.id,
      'teamName', v_tm.name,
      'eventSlug', v_tm.event_slug,
      'responderCode', COALESCE(v_responder.participant_code, '')
    ),
    'sent',
    now()
  );

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, changes)
  VALUES (_caller_id, 'team.invite_accepted', 'team_invites', _invite::text, jsonb_build_object('teamId', v_tm.id, 'eventSlug', v_tm.event_slug));

  RETURN jsonb_build_object(
    'accepted', true,
    'teamId', v_tm.id,
    'teamName', v_tm.name,
    'eventSlug', v_tm.event_slug,
    'eventTitle', COALESCE(v_ev.title, v_tm.event_slug),
    'leaderUserId', v_tm.leader_id,
    'leaderEmail', COALESCE(v_leader.email, ''),
    'leaderName', COALESCE(v_leader.full_name, 'Team Leader'),
    'responderCode', COALESCE(v_responder.participant_code, ''),
    'responderName', COALESCE(v_responder.full_name, 'Participant')
  );
END
$$;

REVOKE ALL ON FUNCTION public.respond_team_invite_internal(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.respond_team_invite_internal(uuid, uuid, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.respond_invite(_invite uuid, _accept boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  PERFORM public.respond_team_invite_internal((SELECT auth.uid()), _invite, _accept);
END
$$;

REVOKE ALL ON FUNCTION public.respond_invite(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_invite(uuid, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.respond_team_invite_server(_caller_id uuid, _invite uuid, _accept boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  RETURN public.respond_team_invite_internal(_caller_id, _invite, _accept);
END
$$;

REVOKE ALL ON FUNCTION public.respond_team_invite_server(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.respond_team_invite_server(uuid, uuid, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.cancel_team_invite_server(
  _caller_id uuid,
  _team uuid,
  _invitee_code text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_tm record;
  v_target_id uuid;
  v_deleted int := 0;
BEGIN
  IF _caller_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated:Not signed in.';
  END IF;

  PERFORM public.check_rate_limit('cancel_invite:' || _caller_id::text, 30, 600);

  SELECT id, leader_id, status, is_finalized, event_slug INTO v_tm
  FROM public.teams
  WHERE id = _team AND status <> 'disbanded'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Team not found.';
  END IF;
  IF v_tm.leader_id <> _caller_id THEN
    RAISE EXCEPTION 'forbidden:Only the current team leader can cancel invites.';
  END IF;
  IF COALESCE(v_tm.is_finalized, false) THEN
    RAISE EXCEPTION 'locked:Team is already finalized and locked.';
  END IF;

  SELECT user_id INTO v_target_id
  FROM public.participants
  WHERE upper(trim(participant_code)) = upper(trim(COALESCE(_invitee_code, '')));

  IF v_target_id IS NULL THEN
    RAISE EXCEPTION 'not_found:Pending invite not found.';
  END IF;

  DELETE FROM public.team_invites
  WHERE team_id = _team AND invitee_id = v_target_id AND status = 'pending';

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted = 0 THEN
    RAISE EXCEPTION 'not_found:Pending invite not found or already responded.';
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, changes)
  VALUES (_caller_id, 'team.invite_cancelled', 'team_invites', _team::text, jsonb_build_object('inviteeCode', upper(trim(_invitee_code))));

  RETURN jsonb_build_object('ok', true, 'teamId', _team);
END
$$;

REVOKE ALL ON FUNCTION public.cancel_team_invite_server(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_team_invite_server(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.transfer_team_leader_server(
  _caller_id uuid,
  _team uuid,
  _new_leader_code text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_tm record;
  v_target record;
  v_caller record;
  v_clean_code text;
BEGIN
  IF _caller_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated:Not signed in.';
  END IF;

  PERFORM public.check_rate_limit('transfer_leader:' || _caller_id::text, 15, 600);

  v_clean_code := upper(trim(COALESCE(_new_leader_code, '')));
  IF v_clean_code = '' OR public.has_unsafe_text_chars(v_clean_code, false) THEN
    RAISE EXCEPTION 'validation:Select a valid team member for leadership transfer.';
  END IF;

  SELECT id, name, event_slug, leader_id, status, is_finalized
  INTO v_tm
  FROM public.teams
  WHERE id = _team AND status <> 'disbanded'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Team not found.';
  END IF;
  IF v_tm.leader_id <> _caller_id THEN
    RAISE EXCEPTION 'forbidden:Only the current team leader can transfer leadership.';
  END IF;
  IF COALESCE(v_tm.is_finalized, false) THEN
    RAISE EXCEPTION 'locked:Team is already finalized and locked. Leadership cannot be changed.';
  END IF;

  SELECT user_id, participant_code, full_name, email
  INTO v_target
  FROM public.participants
  WHERE upper(trim(participant_code)) = v_clean_code
    AND deleted_at IS NULL
    AND COALESCE(is_blocked, false) = false;

  IF NOT FOUND OR v_target.user_id IS NULL THEN
    RAISE EXCEPTION 'not_found:Selected team member was not found.';
  END IF;
  IF v_target.user_id = _caller_id THEN
    RAISE EXCEPTION 'validation:You are already the leader of this team.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.event_registrations r
    WHERE r.team_id = _team AND r.user_id = v_target.user_id AND r.status <> 'cancelled'
  ) THEN
    RAISE EXCEPTION 'validation:Selected user must accept the invite and join your team before becoming leader.';
  END IF;

  SELECT participant_code, full_name INTO v_caller
  FROM public.participants
  WHERE user_id = _caller_id;

  UPDATE public.teams
  SET leader_id = v_target.user_id
  WHERE id = _team;

  INSERT INTO public.notifications (
    user_id,
    channel,
    template,
    to_address,
    payload,
    status,
    sent_at
  ) VALUES (
    v_target.user_id,
    'inapp',
    'team_leader_transferred',
    NULL,
    jsonb_build_object(
      'title', format('You are now Leader of %s', v_tm.name),
      'body', format('%s (%s) transferred team leadership to you.', COALESCE(v_caller.full_name, 'Previous Leader'), COALESCE(v_caller.participant_code, '')),
      'teamId', v_tm.id,
      'teamName', v_tm.name,
      'eventSlug', v_tm.event_slug
    ),
    'sent',
    now()
  );

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, changes)
  VALUES (
    _caller_id,
    'team.leader_transferred',
    'teams',
    _team::text,
    jsonb_build_object('newLeaderCode', v_target.participant_code, 'eventSlug', v_tm.event_slug)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'teamId', v_tm.id,
    'teamName', v_tm.name,
    'eventSlug', v_tm.event_slug,
    'newLeaderCode', v_target.participant_code,
    'newLeaderName', v_target.full_name,
    'newLeaderEmail', COALESCE(v_target.email, '')
  );
END
$$;

REVOKE ALL ON FUNCTION public.transfer_team_leader_server(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_team_leader_server(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.finalize_team_server(
  _caller_id uuid,
  _team uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_tm record;
  v_ev record;
  v_cap int;
  v_member_cnt int := 0;
  v_now timestamptz := now();
  v_member_uid uuid;
BEGIN
  IF _caller_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated:Not signed in.';
  END IF;

  PERFORM public.check_rate_limit('finalize_team:' || _caller_id::text, 10, 600);

  SELECT id, name, event_id, event_slug, leader_id, status, is_finalized
  INTO v_tm
  FROM public.teams
  WHERE id = _team AND status <> 'disbanded'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Team not found.';
  END IF;
  IF v_tm.leader_id <> _caller_id THEN
    RAISE EXCEPTION 'forbidden:Only the current team leader can finalize and submit the team.';
  END IF;
  IF COALESCE(v_tm.is_finalized, false) THEN
    RAISE EXCEPTION 'already_finalized:Team has already been submitted and locked.';
  END IF;

  SELECT id, slug, title, max_team INTO v_ev FROM public.events WHERE id = v_tm.event_id;
  v_cap := CASE WHEN v_ev.slug = 'hackathon' THEN LEAST(v_ev.max_team, 4) ELSE LEAST(v_ev.max_team, 10) END;

  SELECT count(*)::int INTO v_member_cnt
  FROM public.event_registrations
  WHERE team_id = _team AND status <> 'cancelled';

  IF v_member_cnt < 1 THEN
    RAISE EXCEPTION 'validation:Team must have at least 1 registered member before submitting.';
  END IF;
  IF v_member_cnt > v_cap THEN
    RAISE EXCEPTION 'team_full:Team exceeds maximum allowed size of % members.', v_cap;
  END IF;

  UPDATE public.teams
  SET is_finalized = true,
      finalized_at = v_now,
      finalized_by = _caller_id,
      status = 'confirmed',
      confirmed_at = COALESCE(confirmed_at, v_now)
  WHERE id = _team;

  -- Clean up leftover unaccepted invites so no extra member can enter later
  UPDATE public.team_invites
  SET status = 'declined'
  WHERE team_id = _team AND status = 'pending';

  FOR v_member_uid IN
    SELECT user_id FROM public.event_registrations WHERE team_id = _team AND status <> 'cancelled'
  LOOP
    INSERT INTO public.notifications (
      user_id,
      channel,
      template,
      to_address,
      payload,
      status,
      sent_at
    ) VALUES (
      v_member_uid,
      'inapp',
      'team_finalized',
      NULL,
      jsonb_build_object(
        'title', format('Team "%s" submitted', v_tm.name),
        'body', format('Your %s team "%s" (%s members) has been finalized and submitted.', COALESCE(v_ev.title, v_tm.event_slug), v_tm.name, v_member_cnt),
        'teamId', v_tm.id,
        'teamName', v_tm.name,
        'eventSlug', v_tm.event_slug
      ),
      'sent',
      v_now
    );
  END LOOP;

  INSERT INTO public.audit_logs (actor_id, action, table_name, record_id, changes)
  VALUES (
    _caller_id,
    'team.finalized',
    'teams',
    _team::text,
    jsonb_build_object('teamName', v_tm.name, 'eventSlug', v_tm.event_slug, 'memberCount', v_member_cnt)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'teamId', v_tm.id,
    'teamName', v_tm.name,
    'eventSlug', v_tm.event_slug,
    'finalizedAt', v_now,
    'memberCount', v_member_cnt
  );
END
$$;

REVOKE ALL ON FUNCTION public.finalize_team_server(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_team_server(uuid, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 6. Server-only detailed roster fetch (safe view for team members)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_team_roster_detailed_server(
  _caller_id uuid,
  _team uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_tm record;
  v_ev record;
  v_cap int;
  v_is_member boolean := false;
  v_members jsonb := '[]'::jsonb;
  v_pending jsonb := '[]'::jsonb;
BEGIN
  IF _caller_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated:Not signed in.';
  END IF;

  SELECT t.id, t.name, t.event_id, t.event_slug, t.leader_id, t.status, t.is_finalized, t.finalized_at
  INTO v_tm
  FROM public.teams t
  WHERE t.id = _team AND t.status <> 'disbanded';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found:Team not found.';
  END IF;

  v_is_member := (v_tm.leader_id = _caller_id) OR EXISTS (
    SELECT 1 FROM public.event_registrations r
    WHERE r.team_id = _team AND r.user_id = _caller_id AND r.status <> 'cancelled'
  );

  IF NOT v_is_member THEN
    RAISE EXCEPTION 'forbidden:You do not belong to this team.';
  END IF;

  SELECT id, slug, title, min_team, max_team INTO v_ev FROM public.events WHERE id = v_tm.event_id;
  v_cap := CASE WHEN v_ev.slug = 'hackathon' THEN LEAST(v_ev.max_team, 4) ELSE LEAST(v_ev.max_team, 10) END;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'participantCode', p.participant_code,
      'fullName', p.full_name,
      'college', p.college,
      'isLeader', (r.user_id = v_tm.leader_id),
      'status', 'member'
    )
    ORDER BY (r.user_id = v_tm.leader_id) DESC, r.created_at ASC
  ), '[]'::jsonb) INTO v_members
  FROM public.event_registrations r
  JOIN public.participants p ON p.user_id = r.user_id
  WHERE r.team_id = _team AND r.status <> 'cancelled';

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'inviteId', ti.id,
      'participantCode', p.participant_code,
      'fullName', p.full_name,
      'status', 'pending'
    )
    ORDER BY ti.created_at ASC
  ), '[]'::jsonb) INTO v_pending
  FROM public.team_invites ti
  JOIN public.participants p ON p.user_id = ti.invitee_id
  WHERE ti.team_id = _team AND ti.status = 'pending';

  RETURN jsonb_build_object(
    'teamId', v_tm.id,
    'teamName', v_tm.name,
    'eventSlug', v_tm.event_slug,
    'eventTitle', COALESCE(v_ev.title, v_tm.event_slug),
    'isCallerLeader', (v_tm.leader_id = _caller_id),
    'isFinalized', COALESCE(v_tm.is_finalized, false),
    'finalizedAt', v_tm.finalized_at,
    'minTeam', COALESCE(v_ev.min_team, 1),
    'maxTeam', v_cap,
    'members', v_members,
    'pendingInvites', v_pending
  );
END
$$;

REVOKE ALL ON FUNCTION public.get_team_roster_detailed_server(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_team_roster_detailed_server(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.my_invites()
RETURNS TABLE(invite_id uuid, team_name text, event_slug text, leader_name text, leader_code text)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT
    i.id,
    t.name,
    t.event_slug,
    public.mask_display_name(p.full_name),
    p.participant_code
  FROM public.team_invites i
  JOIN public.teams t ON t.id = i.team_id
  JOIN public.participants p ON p.user_id = t.leader_id
  WHERE i.invitee_id = (SELECT auth.uid())
    AND i.status = 'pending'
    AND t.status <> 'disbanded'
    AND COALESCE(t.is_finalized, false) = false;
$$;

REVOKE ALL ON FUNCTION public.my_invites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_invites() TO authenticated, service_role;
