-- Migration 0042: Optional DB mirror table for per-staff granular permission overrides
-- & per-event Read / Write access (also mirrored in auth.users.app_metadata).

CREATE TABLE IF NOT EXISTS public.staff_permission_overrides (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  granted_permissions text[] NOT NULL DEFAULT '{}'::text[],
  revoked_permissions text[] NOT NULL DEFAULT '{}'::text[],
  event_access jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.staff_permission_overrides FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.staff_permission_overrides TO service_role;
ALTER TABLE public.staff_permission_overrides ENABLE ROW LEVEL SECURITY;

INSERT INTO public._schema_migrations (filename)
VALUES ('0042_staff_permission_overrides.sql')
ON CONFLICT (filename) DO NOTHING;
