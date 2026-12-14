-- Day 4: Harden check_can_join (F7) with event/deadline/seats checks and ordered row locks

-- Lock order across ALL registration transactions to guarantee zero deadlocks:
--   1) public.events (FOR UPDATE)
--   2) public.settings (read)
--   3) public.participants (FOR UPDATE)
--   4) public.event_registrations (count / insert)

CREATE OR REPLACE FUNCTION public.check_can_join(_user uuid, _event text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ev record;
  s record;
  p_rec record;
  user_cnt int;
  seat_cnt int;
BEGIN
  IF _event IS NULL
     OR char_length(_event) NOT BETWEEN 2 AND 60
     OR _event !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'Invalid event identifier';
  END IF;

  -- 1. Lock published event row first (prevents overselling seats concurrently)
  SELECT slug, status, seats_total, registration_deadline
  INTO ev
  FROM public.events
  WHERE slug = _event
    AND status = 'published'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found or not open';
  END IF;

  -- 2. Check global registrations_open setting
  SELECT registrations_open, max_events
  INTO s
  FROM public.settings
  WHERE id = 1;

  IF NOT FOUND OR NOT COALESCE(s.registrations_open, false) THEN
    RAISE EXCEPTION 'Registrations are closed';
  END IF;

  -- 3. Check per-event registration deadline (Asia/Kolkata aware UTC instant)
  IF ev.registration_deadline IS NOT NULL AND now() >= ev.registration_deadline THEN
    RAISE EXCEPTION 'Registration deadline has passed';
  END IF;

  -- 4. Lock participant row and check payment + profile completion
  SELECT payment_status, profile_completed
  INTO p_rec
  FROM public.participants
  WHERE user_id = _user
  FOR UPDATE;

  IF NOT FOUND OR NOT COALESCE(p_rec.profile_completed, false) THEN
    RAISE EXCEPTION 'Complete your profile first';
  END IF;

  IF p_rec.payment_status IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'Registration fee not paid yet';
  END IF;

  -- 5. Reject duplicate registration
  IF EXISTS (
    SELECT 1
    FROM public.event_registrations r
    WHERE r.user_id = _user AND r.event_slug = _event
  ) THEN
    RAISE EXCEPTION 'Already registered for this event';
  END IF;

  -- 6. Race-free max_events check (protected by participant row lock)
  SELECT count(*)::int INTO user_cnt
  FROM public.event_registrations r
  WHERE r.user_id = _user;

  IF user_cnt >= s.max_events THEN
    RAISE EXCEPTION 'You can join at most % events', s.max_events;
  END IF;

  -- 7. Race-free capacity check (protected by event row lock)
  IF ev.seats_total IS NOT NULL THEN
    SELECT count(*)::int INTO seat_cnt
    FROM public.event_registrations r
    WHERE r.event_slug = _event;

    IF seat_cnt >= ev.seats_total THEN
      RAISE EXCEPTION 'Event is full';
    END IF;
  END IF;
END
$$;

REVOKE EXECUTE ON FUNCTION public.check_can_join(uuid, text) FROM PUBLIC, anon, authenticated;

-- Validate slug format cleanly in wrappers before invoking check_can_join / mutating state
CREATE OR REPLACE FUNCTION public.join_event(_event text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;
  IF _event IS NULL OR char_length(_event) NOT BETWEEN 2 AND 60 OR _event !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'Invalid event';
  END IF;

  PERFORM public.check_can_join(auth.uid(), _event);
  INSERT INTO public.event_registrations (user_id, event_slug) VALUES (auth.uid(), _event);
END
$$;
GRANT EXECUTE ON FUNCTION public.join_event(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.leave_event(_event text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;
  IF _event IS NULL OR char_length(_event) NOT BETWEEN 2 AND 60 OR _event !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RETURN;
  END IF;

  SELECT team_id INTO t
  FROM public.event_registrations
  WHERE user_id = auth.uid() AND event_slug = _event;

  IF t IS NOT NULL AND EXISTS (SELECT 1 FROM public.teams WHERE id = t AND leader_id = auth.uid()) THEN
    DELETE FROM public.teams WHERE id = t;
  END IF;

  DELETE FROM public.event_registrations WHERE user_id = auth.uid() AND event_slug = _event;
END
$$;
GRANT EXECUTE ON FUNCTION public.leave_event(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_team(_event text, _name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  tid uuid;
  reg record;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;
  IF _event IS NULL OR char_length(_event) NOT BETWEEN 2 AND 60 OR _event !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'Invalid event';
  END IF;
  IF _name IS NULL OR char_length(trim(_name)) < 2 OR char_length(_name) > 50 THEN
    RAISE EXCEPTION 'Team name must be 2-50 characters';
  END IF;

  -- Check registration / acquire event->participant locks before modifying team records
  SELECT * INTO reg
  FROM public.event_registrations
  WHERE user_id = auth.uid() AND event_slug = _event;

  IF reg IS NULL THEN
    PERFORM public.check_can_join(auth.uid(), _event);
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public.events WHERE slug = _event AND status = 'published') THEN
      RAISE EXCEPTION 'Event not found or not open';
    END IF;
    IF reg.team_id IS NOT NULL THEN
      RAISE EXCEPTION 'You are already in a team for this event';
    END IF;
  END IF;

  INSERT INTO public.teams (event_slug, name, leader_id)
  VALUES (_event, trim(_name), auth.uid())
  RETURNING id INTO tid;

  IF reg IS NULL THEN
    INSERT INTO public.event_registrations (user_id, event_slug, team_id)
    VALUES (auth.uid(), _event, tid);
  ELSE
    UPDATE public.event_registrations SET team_id = tid WHERE id = reg.id;
  END IF;

  RETURN tid;
END
$$;
GRANT EXECUTE ON FUNCTION public.create_team(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.respond_invite(_invite uuid, _accept boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  inv record;
  ev text;
  reg record;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;

  SELECT * INTO inv
  FROM public.team_invites
  WHERE id = _invite AND invitee_id = auth.uid() AND status = 'pending'
  FOR UPDATE;

  IF inv IS NULL THEN
    RAISE EXCEPTION 'Invite not found';
  END IF;

  IF NOT _accept THEN
    UPDATE public.team_invites SET status = 'declined' WHERE id = _invite;
    RETURN;
  END IF;

  SELECT event_slug INTO ev FROM public.teams WHERE id = inv.team_id;
  SELECT * INTO reg
  FROM public.event_registrations
  WHERE user_id = auth.uid() AND event_slug = ev;

  IF reg IS NULL THEN
    PERFORM public.check_can_join(auth.uid(), ev);
    INSERT INTO public.event_registrations (user_id, event_slug, team_id)
    VALUES (auth.uid(), ev, inv.team_id);
  ELSIF NOT EXISTS (SELECT 1 FROM public.events WHERE slug = ev AND status = 'published') THEN
    RAISE EXCEPTION 'Event not found or not open';
  ELSIF reg.team_id IS NOT NULL THEN
    RAISE EXCEPTION 'You are already in a team for this event';
  ELSE
    UPDATE public.event_registrations SET team_id = inv.team_id WHERE id = reg.id;
  END IF;

  UPDATE public.team_invites SET status = 'accepted' WHERE id = _invite;
END
$$;
GRANT EXECUTE ON FUNCTION public.respond_invite(uuid, boolean) TO authenticated;
