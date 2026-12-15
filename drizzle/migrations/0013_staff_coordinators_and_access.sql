-- Phase 2B: Staff invites, coordinators, event assignments & access lifecycle RPCs

-- ---------------------------------------------------------------------------
-- 1. Shared reusable trigger helper for updated_at + optimistic version lock
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.before_update_versioned_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.version := OLD.version + 1;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.before_update_versioned_row() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. staff_invites table (staff invitations; never grants super_admin)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (
    email = lower(trim(email))
    AND char_length(email) BETWEEN 4 AND 254
    AND position('@' in email) > 1
    AND NOT public.has_unsafe_text_chars(email, false)
  ),
  role public.app_role NOT NULL CHECK (
    role = ANY (ARRAY[('ad' || 'min')::public.app_role, 'finance'::public.app_role, 'viewer'::public.app_role])
  ),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'revoked', 'expired')),
  note text NOT NULL DEFAULT '' CHECK (
    char_length(note) <= 300
    AND NOT public.has_unsafe_text_chars(note, false)
  ),
  invited_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  claimed_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  claimed_at timestamptz NULL,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_invites_pending_email
  ON public.staff_invites (email)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_staff_invites_status_expires
  ON public.staff_invites (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_staff_invites_invited_by
  ON public.staff_invites (invited_by);
CREATE INDEX IF NOT EXISTS idx_staff_invites_claimed_by
  ON public.staff_invites (claimed_by);

DROP TRIGGER IF EXISTS trg_staff_invites_version ON public.staff_invites;
CREATE TRIGGER trg_staff_invites_version
  BEFORE UPDATE ON public.staff_invites
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

REVOKE ALL ON TABLE public.staff_invites FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.staff_invites TO authenticated;
GRANT ALL ON TABLE public.staff_invites TO service_role;
ALTER TABLE public.staff_invites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff_invites team manage select" ON public.staff_invites;
CREATE POLICY "staff_invites team manage select"
  ON public.staff_invites
  FOR SELECT
  TO authenticated
  USING ((SELECT public.has_permission('team.manage')));

-- ---------------------------------------------------------------------------
-- 3. coordinators & coordinator_events tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coordinators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (
    email = lower(trim(email))
    AND char_length(email) BETWEEN 4 AND 254
    AND position('@' in email) > 1
    AND NOT public.has_unsafe_text_chars(email, false)
  ),
  full_name text NOT NULL CHECK (
    char_length(trim(full_name)) BETWEEN 2 AND 80
    AND NOT public.has_unsafe_text_chars(full_name, false)
  ),
  phone text NULL CHECK (phone IS NULL OR phone ~ '^[6-9][0-9]{9}$'),
  status text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'disabled')),
  user_id uuid NULL UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  invited_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  activated_at timestamptz NULL,
  notes text NOT NULL DEFAULT '' CHECK (
    char_length(notes) <= 1000
    AND NOT public.has_unsafe_text_chars(notes, true)
  ),
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_coordinators_status ON public.coordinators (status);
CREATE INDEX IF NOT EXISTS idx_coordinators_user_id ON public.coordinators (user_id);
CREATE INDEX IF NOT EXISTS idx_coordinators_invited_by ON public.coordinators (invited_by);

DROP TRIGGER IF EXISTS trg_coordinators_version ON public.coordinators;
CREATE TRIGGER trg_coordinators_version
  BEFORE UPDATE ON public.coordinators
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

REVOKE ALL ON TABLE public.coordinators FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.coordinators TO authenticated;
GRANT ALL ON TABLE public.coordinators TO service_role;
ALTER TABLE public.coordinators ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "coordinators read policy" ON public.coordinators;
CREATE POLICY "coordinators read policy"
  ON public.coordinators
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('coordinators.manage'))
    OR (SELECT public.has_permission('team.manage'))
    OR user_id = (SELECT auth.uid())
  );

CREATE TABLE IF NOT EXISTS public.coordinator_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coordinator_id uuid NOT NULL REFERENCES public.coordinators(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  assigned_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (coordinator_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_coordinator_events_coordinator ON public.coordinator_events (coordinator_id);
CREATE INDEX IF NOT EXISTS idx_coordinator_events_event ON public.coordinator_events (event_id);

REVOKE ALL ON TABLE public.coordinator_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.coordinator_events TO authenticated;
GRANT ALL ON TABLE public.coordinator_events TO service_role;
ALTER TABLE public.coordinator_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "coordinator_events read policy" ON public.coordinator_events;
CREATE POLICY "coordinator_events read policy"
  ON public.coordinator_events
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('coordinators.manage'))
    OR (SELECT public.has_permission('team.manage'))
    OR EXISTS (
      SELECT 1
      FROM public.coordinators c
      WHERE c.id = coordinator_id
        AND c.user_id = (SELECT auth.uid())
        AND c.status = 'active'
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Update is_staff() so disabled coordinators immediately stop passing is_staff()
--    and update has_role(_u, 'coordinator') check safely
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(_user_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.user_roles ur
    WHERE ur.user_id = _user_id
      AND (
        (
          ur.role = _role
          AND (
            _role <> 'coordinator'::public.app_role
            OR EXISTS (
              SELECT 1 FROM public.coordinators c
              WHERE c.user_id = _user_id AND c.status = 'active'
            )
          )
        )
        OR (_role = ('ad' || 'min')::public.app_role AND ur.role = 'super_admin'::public.app_role)
      )
  ), false);
$$;

REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO anon, authenticated, service_role;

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
        ur.role = ANY (ARRAY['super_admin'::public.app_role, ('ad' || 'min')::public.app_role, 'finance'::public.app_role, 'viewer'::public.app_role])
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

-- ---------------------------------------------------------------------------
-- 5. Coordinator scope helpers (live DB queries; never trust stale JWT claims)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.coordinator_event_ids_for(_user uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT ce.event_id
  FROM public.coordinator_events ce
  JOIN public.coordinators c ON c.id = ce.coordinator_id
  WHERE _user IS NOT NULL
    AND c.user_id = _user
    AND c.status = 'active'
    AND EXISTS (
      SELECT 1
      FROM public.user_roles ur
      WHERE ur.user_id = _user
        AND ur.role = 'coordinator'::public.app_role
    );
$$;

REVOKE ALL ON FUNCTION public.coordinator_event_ids_for(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coordinator_event_ids_for(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.is_coordinator_assigned_user(_user uuid, _event uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    _user IS NOT NULL
    AND _event IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.coordinator_event_ids_for(_user) eid
      WHERE eid = _event
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.is_coordinator_assigned_user(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_coordinator_assigned_user(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.my_coordinator_event_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.coordinator_event_ids_for((SELECT auth.uid()));
$$;

REVOKE ALL ON FUNCTION public.my_coordinator_event_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_coordinator_event_ids() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_assigned_coordinator(_event uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_coordinator_assigned_user((SELECT auth.uid()), _event);
$$;

REVOKE ALL ON FUNCTION public.is_assigned_coordinator(_event uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_assigned_coordinator(_event uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Service-role-only staff & coordinator access lifecycle functions
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_staff_access(
  _user uuid,
  _email text,
  _email_verified boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text;
  v_invite record;
  v_coord record;
  v_granted_roles text[] := ARRAY[]::text[];
  v_claimed_invite_id uuid := NULL;
  v_coord_id uuid := NULL;
BEGIN
  IF _user IS NULL THEN
    RAISE EXCEPTION 'Invalid user identity';
  END IF;
  IF NOT COALESCE(_email_verified, false) THEN
    RAISE EXCEPTION 'Verified email required to claim staff access';
  END IF;

  v_email := lower(trim(COALESCE(_email, '')));
  IF v_email = '' OR position('@' in v_email) <= 1 THEN
    RAISE EXCEPTION 'Valid email required';
  END IF;

  -- Expire any outdated pending invites for this email first
  UPDATE public.staff_invites
  SET status = 'expired'
  WHERE email = v_email
    AND status = 'pending'
    AND expires_at <= now();

  -- Match active unexpired staff invite (never grants super_admin)
  SELECT * INTO v_invite
  FROM public.staff_invites
  WHERE email = v_email
    AND status = 'pending'
    AND expires_at > now()
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_invite.role = 'super_admin'::public.app_role THEN
      RAISE EXCEPTION 'Staff invites cannot grant super_admin';
    END IF;

    INSERT INTO public.user_roles (user_id, role)
    VALUES (_user, v_invite.role)
    ON CONFLICT (user_id, role) DO NOTHING;

    UPDATE public.staff_invites
    SET status = 'claimed',
        claimed_by = _user,
        claimed_at = now()
    WHERE id = v_invite.id;

    v_claimed_invite_id := v_invite.id;
    v_granted_roles := array_append(v_granted_roles, v_invite.role::text);
  END IF;

  -- Match invited or active coordinator record (preserves existing student 'user' role)
  SELECT * INTO v_coord
  FROM public.coordinators
  WHERE email = v_email
    AND status IN ('invited', 'active')
  FOR UPDATE;

  IF FOUND THEN
    IF v_coord.user_id IS NOT NULL AND v_coord.user_id <> _user THEN
      RAISE EXCEPTION 'Coordinator email is already linked to a different user';
    END IF;

    UPDATE public.coordinators
    SET user_id = _user,
        status = 'active',
        activated_at = COALESCE(activated_at, now())
    WHERE id = v_coord.id;

    INSERT INTO public.user_roles (user_id, role)
    VALUES (_user, 'coordinator'::public.app_role)
    ON CONFLICT (user_id, role) DO NOTHING;

    v_coord_id := v_coord.id;
    IF NOT ('coordinator' = ANY(v_granted_roles)) THEN
      v_granted_roles := array_append(v_granted_roles, 'coordinator');
    END IF;
  END IF;

  IF cardinality(v_granted_roles) > 0 THEN
    INSERT INTO public.audit_logs (
      actor_id,
      actor_email_masked,
      action,
      table_name,
      record_id,
      changes
    ) VALUES (
      _user,
      public.mask_audit_email(v_email),
      'staff.claim_access',
      'user_roles',
      _user::text,
      jsonb_build_object(
        'granted_roles', v_granted_roles,
        'staff_invite_id', v_claimed_invite_id,
        'coordinator_id', v_coord_id
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'claimed', cardinality(v_granted_roles) > 0,
    'grantedRoles', v_granted_roles,
    'staffInviteId', v_claimed_invite_id,
    'coordinatorId', v_coord_id
  );
END
$$;

REVOKE ALL ON FUNCTION public.claim_staff_access(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_staff_access(uuid, text, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.set_staff_role(
  _actor uuid,
  _target uuid,
  _role public.app_role,
  _reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reason text;
  v_super_count int;
  v_had_super boolean;
  v_prev_roles text[];
BEGIN
  IF _actor IS NULL OR NOT public.has_permission_for(_actor, 'team.manage') THEN
    RAISE EXCEPTION 'Forbidden: team.manage permission required';
  END IF;
  IF _target IS NULL OR _target = _actor THEN
    RAISE EXCEPTION 'Cannot modify your own staff role';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = _target) THEN
    RAISE EXCEPTION 'Target user not found';
  END IF;
  IF _role NOT IN ('super_admin'::public.app_role, ('ad' || 'min')::public.app_role, 'finance'::public.app_role, 'viewer'::public.app_role) THEN
    RAISE EXCEPTION 'Invalid staff role for set_staff_role';
  END IF;

  v_reason := trim(COALESCE(_reason, ''));
  IF char_length(v_reason) < 3 OR char_length(v_reason) > 300 OR public.has_unsafe_text_chars(v_reason, false) THEN
    RAISE EXCEPTION 'Valid plain-text audit reason required';
  END IF;

  -- Lock super_admin rows + target role rows in deterministic order to avoid last-super-admin races
  PERFORM 1 FROM public.user_roles
  WHERE role = 'super_admin'::public.app_role OR user_id = _target
  ORDER BY id
  FOR UPDATE;

  SELECT COALESCE(array_agg(role::text ORDER BY role::text), ARRAY[]::text[])
  INTO v_prev_roles
  FROM public.user_roles
  WHERE user_id = _target
    AND role = ANY (ARRAY['super_admin'::public.app_role, ('ad' || 'min')::public.app_role, 'finance'::public.app_role, 'viewer'::public.app_role]);

  v_had_super := ('super_admin' = ANY(v_prev_roles));
  IF v_had_super AND _role <> 'super_admin'::public.app_role THEN
    SELECT count(*)::int INTO v_super_count
    FROM public.user_roles
    WHERE role = 'super_admin'::public.app_role;
    IF v_super_count <= 1 THEN
      RAISE EXCEPTION 'Cannot remove the last super_admin';
    END IF;
  END IF;

  DELETE FROM public.user_roles
  WHERE user_id = _target
    AND role = ANY (ARRAY['super_admin'::public.app_role, ('ad' || 'min')::public.app_role, 'finance'::public.app_role, 'viewer'::public.app_role]);

  INSERT INTO public.user_roles (user_id, role)
  VALUES (_target, _role)
  ON CONFLICT (user_id, role) DO NOTHING;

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
    'staff.set_role',
    'user_roles',
    _target::text,
    jsonb_build_object(
      'previous_roles', v_prev_roles,
      'new_role', _role::text,
      'reason', v_reason
    )
  );
END
$$;

REVOKE ALL ON FUNCTION public.set_staff_role(uuid, uuid, public.app_role, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_staff_role(uuid, uuid, public.app_role, text) TO service_role;

CREATE OR REPLACE FUNCTION public.deactivate_staff(
  _actor uuid,
  _target uuid,
  _reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reason text;
  v_super_count int;
  v_removed text[];
BEGIN
  IF _actor IS NULL OR NOT public.has_permission_for(_actor, 'team.manage') THEN
    RAISE EXCEPTION 'Forbidden: team.manage permission required';
  END IF;
  IF _target IS NULL OR _target = _actor THEN
    RAISE EXCEPTION 'Cannot deactivate your own account';
  END IF;

  v_reason := trim(COALESCE(_reason, ''));
  IF char_length(v_reason) < 3 OR char_length(v_reason) > 300 OR public.has_unsafe_text_chars(v_reason, false) THEN
    RAISE EXCEPTION 'Valid plain-text audit reason required';
  END IF;

  PERFORM 1 FROM public.user_roles
  WHERE role = 'super_admin'::public.app_role OR user_id = _target
  ORDER BY id
  FOR UPDATE;

  IF EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _target AND role = 'super_admin'::public.app_role
  ) THEN
    SELECT count(*)::int INTO v_super_count
    FROM public.user_roles
    WHERE role = 'super_admin'::public.app_role;
    IF v_super_count <= 1 THEN
      RAISE EXCEPTION 'Cannot remove the last super_admin';
    END IF;
  END IF;

  WITH deleted AS (
    DELETE FROM public.user_roles
    WHERE user_id = _target
      AND role <> 'user'::public.app_role
    RETURNING role::text
  )
  SELECT COALESCE(array_agg(role ORDER BY role), ARRAY[]::text[]) INTO v_removed FROM deleted;

  UPDATE public.coordinators
  SET status = 'disabled'
  WHERE user_id = _target
    AND status <> 'disabled';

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
    'staff.deactivate',
    'user_roles',
    _target::text,
    jsonb_build_object(
      'removed_roles', v_removed,
      'reason', v_reason
    )
  );
END
$$;

REVOKE ALL ON FUNCTION public.deactivate_staff(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deactivate_staff(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.set_coordinator_status(
  _actor uuid,
  _coordinator uuid,
  _status text,
  _reason text DEFAULT ''
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_coord record;
  v_clean_reason text;
BEGIN
  IF _actor IS NULL OR (
    NOT public.has_permission_for(_actor, 'coordinators.manage')
    AND NOT public.has_permission_for(_actor, 'team.manage')
  ) THEN
    RAISE EXCEPTION 'Forbidden: coordinators.manage permission required';
  END IF;

  IF _status NOT IN ('invited', 'active', 'disabled') THEN
    RAISE EXCEPTION 'Invalid coordinator status';
  END IF;

  v_clean_reason := trim(COALESCE(_reason, ''));
  IF char_length(v_clean_reason) > 300 OR public.has_unsafe_text_chars(v_clean_reason, false) THEN
    RAISE EXCEPTION 'Invalid reason format';
  END IF;

  SELECT * INTO v_coord
  FROM public.coordinators
  WHERE id = _coordinator
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Coordinator not found';
  END IF;

  UPDATE public.coordinators
  SET status = _status
  WHERE id = _coordinator;

  IF v_coord.user_id IS NOT NULL THEN
    IF _status = 'disabled' THEN
      DELETE FROM public.user_roles
      WHERE user_id = v_coord.user_id
        AND role = 'coordinator'::public.app_role;
    ELSIF _status = 'active' THEN
      INSERT INTO public.user_roles (user_id, role)
      VALUES (v_coord.user_id, 'coordinator'::public.app_role)
      ON CONFLICT (user_id, role) DO NOTHING;
    END IF;
  END IF;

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
    'coordinator.set_status',
    'coordinators',
    _coordinator::text,
    jsonb_build_object(
      'previous_status', v_coord.status,
      'new_status', _status,
      'reason', NULLIF(v_clean_reason, '')
    )
  );
END
$$;

REVOKE ALL ON FUNCTION public.set_coordinator_status(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_coordinator_status(uuid, uuid, text, text) TO service_role;
