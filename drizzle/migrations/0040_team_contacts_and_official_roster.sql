-- Migration 0040: Add contact fields (email, phone) to public.team_members
-- and seed the official Techkriti 3.0 Team-wise List of Members roster.

ALTER TABLE public.team_members
  ADD COLUMN IF NOT EXISTS email text NULL,
  ADD COLUMN IF NOT EXISTS phone text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'team_members_email_check'
      AND conrelid = 'public.team_members'::regclass
  ) THEN
    ALTER TABLE public.team_members
      ADD CONSTRAINT team_members_email_check
      CHECK (
        email IS NULL
        OR (char_length(trim(email)) BETWEEN 5 AND 120 AND email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'team_members_phone_check'
      AND conrelid = 'public.team_members'::regclass
  ) THEN
    ALTER TABLE public.team_members
      ADD CONSTRAINT team_members_phone_check
      CHECK (
        phone IS NULL
        OR (char_length(trim(phone)) BETWEEN 7 AND 20 AND phone ~ '^[+0-9][0-9\s-]{6,18}$')
      );
  END IF;
END $$;

INSERT INTO public._schema_migrations (filename)
VALUES ('0040_team_contacts_and_official_roster.sql')
ON CONFLICT (filename) DO NOTHING;
