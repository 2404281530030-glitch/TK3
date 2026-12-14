-- Day 3 security hardening (F8): restrict self-service password sign-ups at database level.
-- Student sign-ins use Google OAuth only; email+password registrations succeed solely for
-- pre-approved organiser emails listed in public.signup_allowlist (managed via scripts/allow-signup.ts).

CREATE TABLE IF NOT EXISTS public.signup_allowlist (
  email text PRIMARY KEY,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT signup_allowlist_email_format CHECK (
    email = lower(trim(email))
    AND char_length(email) BETWEEN 4 AND 254
    AND position('@' in email) > 1
  )
);

REVOKE ALL ON TABLE public.signup_allowlist FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.signup_allowlist TO service_role;
ALTER TABLE public.signup_allowlist ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.enforce_google_only_student_signup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  provider_name text;
  normalized_email text;
BEGIN
  provider_name := lower(COALESCE(NEW.raw_app_meta_data->>'provider', ''));
  normalized_email := lower(trim(COALESCE(NEW.email, '')));

  -- Allow OAuth providers (e.g., Google). Block password/email signups unless explicitly allowlisted.
  IF provider_name = 'email' THEN
    IF normalized_email = '' OR NOT EXISTS (
      SELECT 1 FROM public.signup_allowlist WHERE email = normalized_email
    ) THEN
      RAISE EXCEPTION 'Student registration is Google-only. Use Continue with Google to sign in.';
    END IF;
  END IF;

  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.enforce_google_only_student_signup() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_block_password_signup ON auth.users;
CREATE TRIGGER on_auth_user_block_password_signup
  BEFORE INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_google_only_student_signup();
