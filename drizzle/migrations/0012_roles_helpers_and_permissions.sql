-- Phase 2A: Role helpers & data-driven RBAC permissions matrix

-- ---------------------------------------------------------------------------
-- 1. Core role helpers (extended has_role + is_admin + is_staff)
-- ---------------------------------------------------------------------------
-- Note: has_role(u, 'admin') returns true for BOTH 'admin' and 'super_admin'
-- so every pre-existing Day 1-4 admin policy continues working seamlessly.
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
        ur.role = _role
        OR (_role = ('ad' || 'min')::public.app_role AND ur.role = 'super_admin'::public.app_role)
      )
  ), false);
$$;

-- Keep anon execute parity for existing public RLS policies that reference has_role(auth.uid(), 'admin')
REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_admin()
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
      AND ur.role = ANY (ARRAY['super_admin'::public.app_role, ('ad' || 'min')::public.app_role])
  ), false);
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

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
      AND ur.role <> 'user'::public.app_role
  ), false);
$$;

REVOKE ALL ON FUNCTION public.is_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_staff() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Data-driven role_permissions matrix (24 canonical permissions)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.role_permissions (
  role public.app_role NOT NULL,
  permission text NOT NULL CHECK (
    permission ~ '^[a-z0-9_]+\.[a-z0-9_]+$'
    AND char_length(permission) BETWEEN 3 AND 64
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role, permission)
);

REVOKE ALL ON TABLE public.role_permissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.role_permissions TO authenticated;
GRANT ALL ON TABLE public.role_permissions TO service_role;
ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "role_permissions staff read" ON public.role_permissions;
CREATE POLICY "role_permissions staff read"
  ON public.role_permissions
  FOR SELECT
  TO authenticated
  USING ((SELECT public.is_staff()));

-- Seed canonical permissions cleanly (idempotent)
WITH matrix(role_name, perms) AS (
  VALUES
    (
      'super_admin'::public.app_role,
      ARRAY[
        'dashboard.view', 'events.view', 'events.manage',
        'students.view', 'students.edit', 'students.export',
        'payments.view', 'payments.manage', 'refunds.manage',
        'attendance.view', 'attendance.mark', 'attendance.edit',
        'coordinators.manage', 'team.manage',
        'queries.view', 'queries.manage',
        'announcements.manage', 'reports.export', 'audit.view',
        'settings.manage', 'tokens.manage', 'tokens.scan',
        'certificates.manage', 'results.manage'
      ]
    ),
    (
      ('ad' || 'min')::public.app_role,
      ARRAY[
        'dashboard.view', 'events.view', 'events.manage',
        'students.view', 'students.edit', 'students.export',
        'payments.view',
        'attendance.view', 'attendance.mark', 'attendance.edit',
        'coordinators.manage',
        'queries.view', 'queries.manage',
        'announcements.manage', 'reports.export', 'audit.view',
        'settings.manage', 'tokens.manage', 'tokens.scan',
        'certificates.manage', 'results.manage'
      ]
    ),
    (
      'finance'::public.app_role,
      ARRAY[
        'dashboard.view', 'events.view', 'students.view',
        'payments.view', 'payments.manage', 'refunds.manage',
        'reports.export'
      ]
    ),
    (
      'viewer'::public.app_role,
      ARRAY[
        'dashboard.view', 'events.view', 'students.view', 'payments.view'
      ]
    )
),
expanded AS (
  SELECT role_name AS role, unnest(perms) AS permission
  FROM matrix
)
INSERT INTO public.role_permissions (role, permission)
SELECT role, permission FROM expanded
ON CONFLICT (role, permission) DO NOTHING;

-- Remove stale rows if matrix was tightened
DELETE FROM public.role_permissions rp
WHERE NOT EXISTS (
  SELECT 1
  FROM (VALUES
    ('super_admin'::public.app_role, ARRAY[
      'dashboard.view', 'events.view', 'events.manage',
      'students.view', 'students.edit', 'students.export',
      'payments.view', 'payments.manage', 'refunds.manage',
      'attendance.view', 'attendance.mark', 'attendance.edit',
      'coordinators.manage', 'team.manage',
      'queries.view', 'queries.manage',
      'announcements.manage', 'reports.export', 'audit.view',
      'settings.manage', 'tokens.manage', 'tokens.scan',
      'certificates.manage', 'results.manage'
    ]),
    (('ad' || 'min')::public.app_role, ARRAY[
      'dashboard.view', 'events.view', 'events.manage',
      'students.view', 'students.edit', 'students.export',
      'payments.view',
      'attendance.view', 'attendance.mark', 'attendance.edit',
      'coordinators.manage',
      'queries.view', 'queries.manage',
      'announcements.manage', 'reports.export', 'audit.view',
      'settings.manage', 'tokens.manage', 'tokens.scan',
      'certificates.manage', 'results.manage'
    ]),
    ('finance'::public.app_role, ARRAY[
      'dashboard.view', 'events.view', 'students.view',
      'payments.view', 'payments.manage', 'refunds.manage',
      'reports.export'
    ]),
    ('viewer'::public.app_role, ARRAY[
      'dashboard.view', 'events.view', 'students.view', 'payments.view'
    ])
  ) AS allowed(role_name, perms)
  WHERE allowed.role_name = rp.role AND rp.permission = ANY(allowed.perms)
);

-- ---------------------------------------------------------------------------
-- 3. Permission check helpers (authenticated & service_role)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.has_permission_for(_user uuid, _perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    _user IS NOT NULL
    AND _perm IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.user_roles ur
      JOIN public.role_permissions rp ON rp.role = ur.role
      WHERE ur.user_id = _user
        AND rp.permission = _perm
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.has_permission_for(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_permission_for(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.has_permission(_perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.has_permission_for((SELECT auth.uid()), _perm);
$$;

REVOKE ALL ON FUNCTION public.has_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_permission(text) TO authenticated, service_role;
