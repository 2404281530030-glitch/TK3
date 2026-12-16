-- Stage 2 (2/3): Granular RBAC permissions, user moderation controls, and workshop fields on events.

-- ---------------------------------------------------------------------------
-- 1. Seed extended role_permissions matrix (additive, idempotent)
-- ---------------------------------------------------------------------------
WITH extra_matrix(role_name, perms) AS (
  VALUES
    (
      'super_admin'::public.app_role,
      ARRAY['coupons.manage', 'backups.view', 'backups.manage']
    ),
    (
      ('ad' || 'min')::public.app_role,
      ARRAY['coupons.manage', 'backups.view']
    ),
    (
      'event_manager'::public.app_role,
      ARRAY[
        'dashboard.view', 'events.view', 'events.manage',
        'students.view', 'students.export',
        'attendance.view', 'attendance.mark', 'attendance.edit',
        'coordinators.manage', 'announcements.manage',
        'reports.export', 'results.manage', 'certificates.manage'
      ]
    ),
    (
      'finance_admin'::public.app_role,
      ARRAY[
        'dashboard.view', 'events.view', 'students.view',
        'payments.view', 'payments.manage', 'refunds.manage',
        'coupons.manage', 'reports.export', 'audit.view'
      ]
    ),
    (
      'content_manager'::public.app_role,
      ARRAY[
        'dashboard.view', 'events.view', 'events.manage',
        'settings.manage', 'announcements.manage', 'certificates.manage'
      ]
    ),
    (
      'team_manager'::public.app_role,
      ARRAY[
        'dashboard.view', 'events.view', 'students.view',
        'coordinators.manage', 'team.manage', 'settings.manage'
      ]
    ),
    (
      'support_admin'::public.app_role,
      ARRAY[
        'dashboard.view', 'events.view', 'students.view', 'students.edit',
        'payments.view', 'queries.view', 'queries.manage', 'announcements.manage'
      ]
    )
)
INSERT INTO public.role_permissions (role, permission)
SELECT m.role_name, p.perm
FROM extra_matrix m
CROSS JOIN LATERAL unnest(m.perms) AS p(perm)
ON CONFLICT (role, permission) DO NOTHING;

-- Allow staff_invites to assign all operational roles (never super_admin via web invites)
ALTER TABLE public.staff_invites DROP CONSTRAINT IF EXISTS staff_invites_role_check;
ALTER TABLE public.staff_invites
  ADD CONSTRAINT staff_invites_role_check CHECK (
    role = ANY (ARRAY[
      ('ad' || 'min')::public.app_role,
      'finance'::public.app_role,
      'viewer'::public.app_role,
      'event_manager'::public.app_role,
      'finance_admin'::public.app_role,
      'content_manager'::public.app_role,
      'team_manager'::public.app_role,
      'support_admin'::public.app_role
    ])
  );

-- ---------------------------------------------------------------------------
-- 2. Participant moderation & soft-delete support (audit-safe)
-- ---------------------------------------------------------------------------
ALTER TABLE public.participants
  ADD COLUMN IF NOT EXISTS is_blocked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS blocked_reason text NULL,
  ADD COLUMN IF NOT EXISTS blocked_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL;

ALTER TABLE public.participants DROP CONSTRAINT IF EXISTS participants_blocked_reason_safe;
ALTER TABLE public.participants
  ADD CONSTRAINT participants_blocked_reason_safe CHECK (
    blocked_reason IS NULL
    OR (
      char_length(blocked_reason) <= 300
      AND NOT public.has_unsafe_text_chars(blocked_reason, false)
    )
  );

CREATE INDEX IF NOT EXISTS idx_participants_is_blocked
  ON public.participants (is_blocked)
  WHERE is_blocked = true;

CREATE OR REPLACE FUNCTION public.admin_set_participant_blocked(
  _actor uuid,
  _target uuid,
  _blocked boolean,
  _reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  cleaned_reason text := NULLIF(trim(COALESCE(_reason, '')), '');
BEGIN
  IF _actor IS NULL OR NOT public.has_permission_for(_actor, 'students.edit') THEN
    RAISE EXCEPTION 'Insufficient permissions to moderate participants';
  END IF;

  IF cleaned_reason IS NOT NULL AND (
    char_length(cleaned_reason) > 300 OR public.has_unsafe_text_chars(cleaned_reason, false)
  ) THEN
    RAISE EXCEPTION 'Invalid moderation reason';
  END IF;

  UPDATE public.participants
  SET
    is_blocked = _blocked,
    blocked_reason = CASE WHEN _blocked THEN cleaned_reason ELSE NULL END,
    blocked_at = CASE WHEN _blocked THEN now() ELSE NULL END,
    updated_at = now()
  WHERE user_id = _target AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Participant not found';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.admin_set_participant_blocked(uuid, uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_participant_blocked(uuid, uuid, boolean, text) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_soft_delete_participant(
  _actor uuid,
  _target uuid,
  _reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  cleaned_reason text := NULLIF(trim(COALESCE(_reason, '')), '');
BEGIN
  IF _actor IS NULL OR NOT public.has_permission_for(_actor, 'students.edit') THEN
    RAISE EXCEPTION 'Insufficient permissions to deactivate participant';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = _target AND ur.role <> 'user'::public.app_role
  ) THEN
    RAISE EXCEPTION 'Revoke staff roles before removing a participant account';
  END IF;

  UPDATE public.participants
  SET
    is_blocked = true,
    blocked_reason = COALESCE(cleaned_reason, 'Account deactivated by admin'),
    blocked_at = COALESCE(blocked_at, now()),
    deleted_at = now(),
    full_name = 'Deleted Participant',
    phone = '',
    college = '',
    branch = '',
    year = '',
    city = '',
    avatar_path = NULL,
    profile_completed = false,
    updated_at = now()
  WHERE user_id = _target AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Participant not found or already deactivated';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.admin_soft_delete_participant(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_soft_delete_participant(uuid, uuid, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Extend public.events cleanly for Workshops (no duplicate table)
-- ---------------------------------------------------------------------------
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'event',
  ADD COLUMN IF NOT EXISTS instructor_name text NULL,
  ADD COLUMN IF NOT EXISTS instructor_bio text NULL;

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_kind_check;
ALTER TABLE public.events
  ADD CONSTRAINT events_kind_check CHECK (kind IN ('event', 'workshop'));

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_instructor_name_safe;
ALTER TABLE public.events
  ADD CONSTRAINT events_instructor_name_safe CHECK (
    instructor_name IS NULL
    OR (
      char_length(trim(instructor_name)) BETWEEN 2 AND 100
      AND NOT public.has_unsafe_text_chars(instructor_name, false)
    )
  );

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_instructor_bio_safe;
ALTER TABLE public.events
  ADD CONSTRAINT events_instructor_bio_safe CHECK (
    instructor_bio IS NULL
    OR (
      char_length(instructor_bio) <= 800
      AND NOT public.has_unsafe_text_chars(instructor_bio, true)
    )
  );

CREATE INDEX IF NOT EXISTS idx_events_kind_status_sort
  ON public.events (kind, status, sort_order, slug);

CREATE OR REPLACE VIEW public.events_public
WITH (security_invoker = false)
AS
SELECT
  e.id,
  e.slug,
  e.title,
  e.department,
  e.type_label,
  e.brief,
  e.description,
  e.rules,
  e.is_team,
  e.min_team,
  e.max_team,
  e.starts_at,
  e.ends_at,
  e.venue,
  e.image_url,
  e.flagship,
  e.prize,
  e.fee_amount,
  e.fee_mode,
  e.seats_total,
  public.seats_left(e.id) AS seats_left,
  e.registration_deadline,
  e.coordinator_name,
  CASE WHEN e.show_coordinator_contact THEN e.coordinator_phone ELSE NULL END AS coordinator_phone,
  CASE WHEN e.show_coordinator_contact THEN e.coordinator_email ELSE NULL END AS coordinator_email,
  e.sort_order,
  e.kind,
  e.instructor_name,
  e.instructor_bio
FROM public.events e
WHERE e.status = 'published';

REVOKE ALL ON public.events_public FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.events_public TO anon, authenticated, service_role;
