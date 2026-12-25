-- Migration 0041: Master Prompt Modules
--   1. public.feature_flags (server-enforced system toggles)
--   2. Physical ID tracking columns on public.event_entries
--   3. public.academic_scopes (scoped read-only Academic Panel permissions)
--   4. public.voting_settings, public.voting_teams, public.votes + private 'voting-selfies' bucket

-- 1. Feature Flags
CREATE TABLE IF NOT EXISTS public.feature_flags (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,50}$'),
  label text NOT NULL,
  description text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT true,
  is_public boolean NOT NULL DEFAULT true,
  updated_by uuid NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.feature_flags FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.feature_flags TO anon, authenticated;
GRANT ALL ON TABLE public.feature_flags TO service_role;
ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "feature_flags public read" ON public.feature_flags;
CREATE POLICY "feature_flags public read"
  ON public.feature_flags
  FOR SELECT
  TO anon, authenticated
  USING (is_public = true);

INSERT INTO public.feature_flags (key, label, description, enabled, is_public)
VALUES
  ('registrations_open', 'Participant Registrations', 'Allow new participant registrations and event sign-ups', false, true),
  ('payments_enabled', 'Online Payments', 'Allow creating new Razorpay fee orders', false, true),
  ('qr_passes_enabled', 'Entry QR Passes', 'Display secure rotating entry QR passes on confirmed dashboards', true, true),
  ('gate_verification_enabled', 'Gate Verification', 'Enable guard QR scanning desk', true, true),
  ('attendance_enabled', 'Coordinator Attendance', 'Allow coordinators to check in/out during attendance windows', true, true),
  ('academic_panel_enabled', 'Academic Panel', 'Allow authorized read-only academic users to access /academic', false, true),
  ('voting_enabled', 'Student Voting', 'Show public coordinator team voting page (/vote)', false, true),
  ('voting_results_published', 'Publish Voting Results', 'Show aggregate voting results publicly on /vote', false, true),
  ('prizes_visible', 'Published Prizes', 'Show prize amounts publicly across event pages', true, true)
ON CONFLICT (key) DO NOTHING;

-- 2. Physical ID Card issuance metadata on public.event_entries
ALTER TABLE public.event_entries
  ADD COLUMN IF NOT EXISTS id_card_issued_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS id_card_issued_by uuid NULL,
  ADD COLUMN IF NOT EXISTS gate_name text NULL;

-- 3. Scoped Read-Only Academic Panel
CREATE TABLE IF NOT EXISTS public.academic_scopes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NULL,
  email text NOT NULL CHECK (char_length(trim(email)) BETWEEN 5 AND 160 AND email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  display_name text NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 2 AND 100),
  is_active boolean NOT NULL DEFAULT true,
  max_records int NULL CHECK (max_records IS NULL OR (max_records BETWEEN 1 AND 50000)),
  allowed_events text[] NOT NULL DEFAULT '{}'::text[],
  allowed_colleges text[] NOT NULL DEFAULT '{}'::text[],
  allowed_departments text[] NOT NULL DEFAULT '{}'::text[],
  allowed_fields text[] NOT NULL DEFAULT ARRAY['participant_code','full_name','college','course','branch','year','payment_status']::text[],
  can_export boolean NOT NULL DEFAULT false,
  can_view_aggregates boolean NOT NULL DEFAULT false,
  notes text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_academic_scopes_email_unique
  ON public.academic_scopes (lower(trim(email)));

REVOKE ALL ON TABLE public.academic_scopes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.academic_scopes TO service_role;
ALTER TABLE public.academic_scopes ENABLE ROW LEVEL SECURITY;

-- 4. Student Voting System
CREATE TABLE IF NOT EXISTS public.voting_settings (
  id int PRIMARY KEY CHECK (id = 1),
  round_name text NOT NULL DEFAULT 'Techkriti 3.0 — Best Team Voting',
  is_enabled boolean NOT NULL DEFAULT false,
  results_published boolean NOT NULL DEFAULT false,
  require_selfie boolean NOT NULL DEFAULT true,
  require_erp boolean NOT NULL DEFAULT true,
  voting_starts_at timestamptz NULL,
  voting_ends_at timestamptz NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.voting_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

REVOKE ALL ON TABLE public.voting_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.voting_settings TO anon, authenticated;
GRANT ALL ON TABLE public.voting_settings TO service_role;
ALTER TABLE public.voting_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "voting_settings public read" ON public.voting_settings;
CREATE POLICY "voting_settings public read"
  ON public.voting_settings
  FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE TABLE IF NOT EXISTS public.voting_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 80),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
  leader_name text NOT NULL DEFAULT '' CHECK (char_length(leader_name) <= 80),
  photo_url text NULL CHECK (public.is_allowed_public_asset_url(photo_url)),
  sort_order int NOT NULL DEFAULT 100,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE public.voting_teams FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.voting_teams TO anon, authenticated;
GRANT ALL ON TABLE public.voting_teams TO service_role;
ALTER TABLE public.voting_teams ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "voting_teams public read active" ON public.voting_teams;
CREATE POLICY "voting_teams public read active"
  ON public.voting_teams
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

CREATE TABLE IF NOT EXISTS public.votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_name text NOT NULL,
  voter_email text NOT NULL CHECK (char_length(trim(voter_email)) BETWEEN 5 AND 160 AND voter_email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  erp_id text NOT NULL CHECK (char_length(trim(erp_id)) BETWEEN 2 AND 60),
  team_id uuid NOT NULL REFERENCES public.voting_teams(id) ON DELETE RESTRICT,
  selfie_path text NULL,
  consent_accepted boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','suspicious')),
  moderation_note text NULL,
  reviewed_by uuid NULL,
  reviewed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_votes_round_email_unique
  ON public.votes (round_name, lower(trim(voter_email)));

CREATE UNIQUE INDEX IF NOT EXISTS idx_votes_round_erp_unique
  ON public.votes (round_name, lower(trim(erp_id)));

CREATE INDEX IF NOT EXISTS idx_votes_team_status
  ON public.votes (team_id, status, created_at DESC);

REVOKE ALL ON TABLE public.votes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.votes TO service_role;
ALTER TABLE public.votes ENABLE ROW LEVEL SECURITY;

-- Pre-seed 6 official coordinator committees into voting_teams
INSERT INTO public.voting_teams (name, description, leader_name, sort_order, is_active)
SELECT v.name, v.description, v.leader_name, v.sort_order, true
FROM (
  VALUES
    ('Hospitality', 'Guest reception, comfort, and participant care across campus.', 'Harshit Singh', 10),
    ('PR and Marketing', 'Outreach, promotions, media, and campus engagement.', 'PR Team', 20),
    ('Registration', 'Participant onboarding, verification, and helpdesk operations.', 'Nikhil Yadav', 30),
    ('Logistics and Ambience', 'Stage, venue setup, decor, and festival ambience.', 'Ankur Kuswaha', 40),
    ('Creative and Cultural', 'Design, visuals, creative direction, and cultural showcases.', 'Ritika Singh', 50),
    ('Tech and Support Team', 'Portal engineering, AV systems, and technical event support.', 'Prince Maurya', 60)
) AS v(name, description, leader_name, sort_order)
WHERE NOT EXISTS (
  SELECT 1 FROM public.voting_teams t WHERE lower(trim(t.name)) = lower(trim(v.name))
);

-- Private storage bucket for live voting selfies (no public URLs, no facial recognition)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('voting-selfies', 'voting-selfies', false, 1572864, ARRAY['image/webp', 'image/jpeg', 'image/png'])
ON CONFLICT (id) DO NOTHING;

INSERT INTO public._schema_migrations (filename)
VALUES ('0041_master_prompt_modules.sql')
ON CONFLICT (filename) DO NOTHING;
