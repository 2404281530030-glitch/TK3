-- Phase 8: Event results, certificates, private PDF storage bucket & verification

-- ---------------------------------------------------------------------------
-- 1. event_results & certificates tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.event_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  position int NOT NULL CHECK (position BETWEEN 1 AND 20),
  registration_id uuid NULL REFERENCES public.event_registrations(id) ON DELETE RESTRICT,
  team_id uuid NULL REFERENCES public.teams(id) ON DELETE RESTRICT,
  prize text NULL CHECK (prize IS NULL OR (char_length(prize) <= 120 AND NOT public.has_unsafe_text_chars(prize, false))),
  is_published boolean NOT NULL DEFAULT false,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, position),
  CONSTRAINT event_results_target_present CHECK (registration_id IS NOT NULL OR team_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_event_results_event_pub ON public.event_results (event_id, is_published, position);
CREATE INDEX IF NOT EXISTS idx_event_results_reg ON public.event_results (registration_id) WHERE registration_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_event_results_team ON public.event_results (team_id) WHERE team_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_event_results_version ON public.event_results;
CREATE TRIGGER trg_event_results_version
  BEFORE UPDATE ON public.event_results
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

REVOKE ALL ON TABLE public.event_results FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.event_results TO anon, authenticated;
GRANT ALL ON TABLE public.event_results TO service_role;
ALTER TABLE public.event_results ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "event_results read policy" ON public.event_results;
CREATE POLICY "event_results read policy"
  ON public.event_results
  FOR SELECT
  TO anon, authenticated
  USING (
    is_published = true
    OR (
      (SELECT auth.uid()) IS NOT NULL
      AND (
        (SELECT public.has_permission('results.manage'))
        OR (SELECT public.has_permission('certificates.manage'))
        OR (SELECT public.is_assigned_coordinator(event_id))
      )
    )
  );

CREATE TABLE IF NOT EXISTS public.certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id uuid NOT NULL REFERENCES public.event_registrations(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('participation', 'winner', 'runner_up', 'special')),
  serial text NOT NULL UNIQUE CHECK (char_length(trim(serial)) BETWEEN 6 AND 60 AND NOT public.has_unsafe_text_chars(serial, false)),
  verify_code text NOT NULL UNIQUE CHECK (char_length(trim(verify_code)) >= 8 AND NOT public.has_unsafe_text_chars(verify_code, false)),
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'revoked')),
  file_path text NULL CHECK (
    file_path IS NULL OR (
      position('..' in file_path) = 0
      AND NOT public.has_unsafe_text_chars(file_path, false)
      AND char_length(file_path) <= 200
    )
  ),
  issued_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  emailed_at timestamptz NULL,
  revoked_reason text NULL CHECK (
    revoked_reason IS NULL OR (char_length(trim(revoked_reason)) BETWEEN 3 AND 300 AND NOT public.has_unsafe_text_chars(revoked_reason, false))
  ),
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (registration_id, kind)
);

CREATE INDEX IF NOT EXISTS idx_certificates_user ON public.certificates (user_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_certificates_event_kind ON public.certificates (event_id, kind, status);

DROP TRIGGER IF EXISTS trg_certificates_version ON public.certificates;
CREATE TRIGGER trg_certificates_version
  BEFORE UPDATE ON public.certificates
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

REVOKE ALL ON TABLE public.certificates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.certificates TO authenticated;
GRANT ALL ON TABLE public.certificates TO service_role;
ALTER TABLE public.certificates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "certificates read own or staff" ON public.certificates;
CREATE POLICY "certificates read own or staff"
  ON public.certificates
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT public.has_permission('certificates.manage'))
  );

-- ---------------------------------------------------------------------------
-- 2. Private storage bucket "certificates" (PDF only, 2 MB, own-folder read)
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'certificates',
  'certificates',
  false,
  2097152, -- 2 MB
  ARRAY['application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 2097152,
  allowed_mime_types = ARRAY['application/pdf'];

DROP POLICY IF EXISTS "certificates_select_own_or_staff" ON storage.objects;
CREATE POLICY "certificates_select_own_or_staff"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'certificates'
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR (SELECT public.has_permission('certificates.manage'))
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Issue, revoke & verify certificate RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.issue_certificates(
  _actor uuid,
  _event uuid,
  _kind text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ev record;
  v_edition int;
  v_reg record;
  v_vcode text;
  v_serial text;
  v_issued int := 0;
BEGIN
  IF _actor IS NULL OR NOT public.has_permission_for(_actor, 'certificates.manage') THEN
    RAISE EXCEPTION 'Forbidden: certificates.manage permission required';
  END IF;
  IF _kind NOT IN ('participation', 'winner', 'runner_up', 'special') THEN
    RAISE EXCEPTION 'Invalid certificate kind';
  END IF;

  SELECT id, code_prefix INTO v_ev FROM public.events WHERE id = _event;
  IF NOT FOUND THEN RAISE EXCEPTION 'Event not found'; END IF;
  SELECT COALESCE(event_edition, 3) INTO v_edition FROM public.settings WHERE id = 1;

  FOR v_reg IN
    SELECT r.id AS registration_id, r.user_id, r.team_id
    FROM public.event_registrations r
    WHERE r.event_id = _event
      AND r.status = 'confirmed'
      AND (
        (
          _kind = 'participation'
          AND EXISTS (SELECT 1 FROM public.attendance a WHERE a.registration_id = r.id AND a.status = 'present')
        )
        OR (
          _kind = 'winner'
          AND EXISTS (
            SELECT 1 FROM public.event_results er
            WHERE er.event_id = _event AND er.position = 1
              AND (er.registration_id = r.id OR (er.team_id IS NOT NULL AND er.team_id = r.team_id))
          )
        )
        OR (
          _kind = 'runner_up'
          AND EXISTS (
            SELECT 1 FROM public.event_results er
            WHERE er.event_id = _event AND er.position IN (2, 3)
              AND (er.registration_id = r.id OR (er.team_id IS NOT NULL AND er.team_id = r.team_id))
          )
        )
        OR (_kind = 'special' AND EXISTS (
          SELECT 1 FROM public.event_results er
          WHERE er.event_id = _event AND er.position > 3
            AND (er.registration_id = r.id OR (er.team_id IS NOT NULL AND er.team_id = r.team_id))
        ))
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.certificates c
        WHERE c.registration_id = r.id AND c.kind = _kind
      )
    ORDER BY r.created_at, r.id
  LOOP
    v_vcode := public.generate_verify_code(10);
    v_serial := 'CERT-' || v_ev.code_prefix || '-' || COALESCE(v_edition, 3)::text || '-' || left(v_vcode, 6);

    INSERT INTO public.certificates (
      registration_id, user_id, event_id, kind, serial, verify_code, status, issued_by
    ) VALUES (
      v_reg.registration_id, v_reg.user_id, _event, _kind, v_serial, v_vcode, 'issued', _actor
    )
    ON CONFLICT (registration_id, kind) DO NOTHING;

    v_issued := v_issued + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'eventId', _event, 'kind', _kind, 'issued', v_issued);
END
$$;

REVOKE ALL ON FUNCTION public.issue_certificates(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_certificates(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.revoke_certificate(
  _actor uuid,
  _cert uuid,
  _reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reason text;
BEGIN
  IF _actor IS NULL OR NOT public.has_permission_for(_actor, 'certificates.manage') THEN
    RAISE EXCEPTION 'Forbidden: certificates.manage permission required';
  END IF;
  v_reason := trim(COALESCE(_reason, ''));
  IF char_length(v_reason) < 3 OR char_length(v_reason) > 300 OR public.has_unsafe_text_chars(v_reason, false) THEN
    RAISE EXCEPTION 'Valid revocation reason required';
  END IF;

  UPDATE public.certificates
  SET status = 'revoked',
      revoked_reason = v_reason
  WHERE id = _cert;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Certificate not found';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.revoke_certificate(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_certificate(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.verify_certificate(_verify_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_code text;
  rec record;
BEGIN
  v_code := upper(trim(COALESCE(_verify_code, '')));
  IF char_length(v_code) < 6 THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  SELECT c.status, c.kind, c.serial, c.issued_at, e.title AS event_title, p.full_name
  INTO rec
  FROM public.certificates c
  JOIN public.events e ON e.id = c.event_id
  JOIN public.participants p ON p.user_id = c.user_id
  WHERE upper(c.verify_code) = v_code;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  RETURN jsonb_build_object(
    'status', rec.status,
    'kind', rec.kind,
    'serial', rec.serial,
    'eventTitle', rec.event_title,
    'issuedAt', rec.issued_at,
    'maskedName', public.mask_display_name(rec.full_name)
  );
END
$$;

REVOKE ALL ON FUNCTION public.verify_certificate(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_certificate(text) TO service_role;
