-- Stage 2 (3/3): Team Members CMS, Sponsors CMS, Coupons & Redemptions, Backup Logs.

-- ---------------------------------------------------------------------------
-- 1. Organizing Team Members CMS
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.team_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (
    char_length(trim(name)) BETWEEN 2 AND 80
    AND NOT public.has_unsafe_text_chars(name, false)
  ),
  designation text NOT NULL CHECK (
    char_length(trim(designation)) BETWEEN 2 AND 80
    AND NOT public.has_unsafe_text_chars(designation, false)
  ),
  department text NOT NULL DEFAULT '' CHECK (
    char_length(department) <= 80
    AND NOT public.has_unsafe_text_chars(department, false)
  ),
  bio text NOT NULL DEFAULT '' CHECK (
    char_length(bio) <= 400
    AND NOT public.has_unsafe_text_chars(bio, true)
  ),
  photo_url text NULL CHECK (public.is_allowed_public_asset_url(photo_url)),
  social jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (public.is_valid_social_jsonb(social)),
  sort_order int NOT NULL DEFAULT 100,
  is_active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_team_members_active_sort
  ON public.team_members (is_active, sort_order, created_at);

DROP TRIGGER IF EXISTS trg_team_members_version ON public.team_members;
CREATE TRIGGER trg_team_members_version
  BEFORE UPDATE ON public.team_members
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

DROP TRIGGER IF EXISTS trg_audit_team_members ON public.team_members;
CREATE TRIGGER trg_audit_team_members
  AFTER INSERT OR UPDATE OR DELETE ON public.team_members
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

REVOKE ALL ON TABLE public.team_members FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.team_members TO anon, authenticated;
GRANT ALL ON TABLE public.team_members TO service_role;
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "team_members public read active" ON public.team_members;
CREATE POLICY "team_members public read active"
  ON public.team_members
  FOR SELECT
  TO anon, authenticated
  USING (
    is_active = true
    OR (SELECT public.has_permission('settings.manage'))
    OR (SELECT public.has_permission('team.manage'))
  );

-- ---------------------------------------------------------------------------
-- 2. Sponsors CMS
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sponsors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (
    char_length(trim(name)) BETWEEN 2 AND 100
    AND NOT public.has_unsafe_text_chars(name, false)
  ),
  category text NOT NULL DEFAULT 'Partner' CHECK (
    category IN ('Title', 'Platinum', 'Gold', 'Silver', 'Partner', 'Community')
  ),
  logo_url text NULL CHECK (public.is_allowed_public_asset_url(logo_url)),
  website_url text NULL CHECK (
    website_url IS NULL
    OR (
      website_url ~ '^https://[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:/.*)?$'
      AND NOT public.has_unsafe_text_chars(website_url, false)
    )
  ),
  sort_order int NOT NULL DEFAULT 100,
  is_active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sponsors_active_sort
  ON public.sponsors (is_active, sort_order, created_at);

DROP TRIGGER IF EXISTS trg_sponsors_version ON public.sponsors;
CREATE TRIGGER trg_sponsors_version
  BEFORE UPDATE ON public.sponsors
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

DROP TRIGGER IF EXISTS trg_audit_sponsors ON public.sponsors;
CREATE TRIGGER trg_audit_sponsors
  AFTER INSERT OR UPDATE OR DELETE ON public.sponsors
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

REVOKE ALL ON TABLE public.sponsors FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sponsors TO anon, authenticated;
GRANT ALL ON TABLE public.sponsors TO service_role;
ALTER TABLE public.sponsors ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sponsors public read active" ON public.sponsors;
CREATE POLICY "sponsors public read active"
  ON public.sponsors
  FOR SELECT
  TO anon, authenticated
  USING (
    is_active = true
    OR (SELECT public.has_permission('settings.manage'))
  );

-- ---------------------------------------------------------------------------
-- 3. Coupons & Redemptions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (
    code = upper(trim(code))
    AND code ~ '^[A-Z0-9_-]{3,32}$'
  ),
  description text NOT NULL DEFAULT '' CHECK (
    char_length(description) <= 200
    AND NOT public.has_unsafe_text_chars(description, false)
  ),
  discount_type text NOT NULL CHECK (discount_type IN ('percentage', 'flat_paise')),
  discount_value int NOT NULL CHECK (
    discount_value > 0
    AND (discount_type <> 'percentage' OR discount_value <= 100)
    AND (discount_type <> 'flat_paise' OR discount_value <= 5000000)
  ),
  max_discount_paise int NULL CHECK (max_discount_paise IS NULL OR max_discount_paise > 0),
  min_order_paise int NOT NULL DEFAULT 0 CHECK (min_order_paise >= 0),
  max_uses int NULL CHECK (max_uses IS NULL OR max_uses > 0),
  used_count int NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  expires_at timestamptz NULL,
  is_active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1,
  created_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.coupon_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid NOT NULL REFERENCES public.coupons(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  checkout_id uuid NULL REFERENCES public.checkouts(id) ON DELETE SET NULL,
  discount_paise int NOT NULL CHECK (discount_paise >= 0),
  redeemed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (coupon_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_coupons_active_expires
  ON public.coupons (is_active, expires_at);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_user
  ON public.coupon_redemptions (user_id);

DROP TRIGGER IF EXISTS trg_coupons_version ON public.coupons;
CREATE TRIGGER trg_coupons_version
  BEFORE UPDATE ON public.coupons
  FOR EACH ROW EXECUTE FUNCTION public.before_update_versioned_row();

DROP TRIGGER IF EXISTS trg_audit_coupons ON public.coupons;
CREATE TRIGGER trg_audit_coupons
  AFTER INSERT OR UPDATE OR DELETE ON public.coupons
  FOR EACH ROW EXECUTE FUNCTION public.log_row_change();

REVOKE ALL ON TABLE public.coupons FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.coupons TO authenticated;
GRANT ALL ON TABLE public.coupons TO service_role;
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "coupons staff read" ON public.coupons;
CREATE POLICY "coupons staff read"
  ON public.coupons
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('coupons.manage'))
    OR (SELECT public.has_permission('payments.view'))
  );

REVOKE ALL ON TABLE public.coupon_redemptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.coupon_redemptions TO authenticated;
GRANT ALL ON TABLE public.coupon_redemptions TO service_role;
ALTER TABLE public.coupon_redemptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "coupon_redemptions read" ON public.coupon_redemptions;
CREATE POLICY "coupon_redemptions read"
  ON public.coupon_redemptions
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT public.has_permission('coupons.manage'))
    OR (SELECT public.has_permission('payments.view'))
  );

CREATE OR REPLACE FUNCTION public.validate_and_apply_coupon(
  _user uuid,
  _code text,
  _order_paise int,
  _checkout uuid DEFAULT NULL
)
RETURNS TABLE(coupon_id uuid, discount_paise int, final_paise int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.coupons%ROWTYPE;
  computed_discount int := 0;
BEGIN
  IF _user IS NULL OR _order_paise < 0 THEN
    RAISE EXCEPTION 'Invalid coupon application request';
  END IF;

  SELECT *
  INTO c
  FROM public.coupons
  WHERE code = upper(trim(COALESCE(_code, '')))
  FOR UPDATE;

  IF NOT FOUND OR NOT c.is_active THEN
    RAISE EXCEPTION 'Coupon code is invalid or inactive';
  END IF;

  IF c.expires_at IS NOT NULL AND c.expires_at <= now() THEN
    RAISE EXCEPTION 'Coupon has expired';
  END IF;

  IF _order_paise < c.min_order_paise THEN
    RAISE EXCEPTION 'Order total does not meet minimum coupon requirement';
  END IF;

  IF c.max_uses IS NOT NULL AND c.used_count >= c.max_uses THEN
    RAISE EXCEPTION 'Coupon usage limit reached';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.coupon_redemptions cr
    WHERE cr.coupon_id = c.id AND cr.user_id = _user
  ) THEN
    RAISE EXCEPTION 'You have already redeemed this coupon';
  END IF;

  IF c.discount_type = 'percentage' THEN
    computed_discount := floor((_order_paise::numeric * c.discount_value) / 100)::int;
    IF c.max_discount_paise IS NOT NULL THEN
      computed_discount := LEAST(computed_discount, c.max_discount_paise);
    END IF;
  ELSE
    computed_discount := c.discount_value;
  END IF;

  computed_discount := GREATEST(0, LEAST(computed_discount, _order_paise));

  UPDATE public.coupons
  SET used_count = used_count + 1
  WHERE id = c.id;

  INSERT INTO public.coupon_redemptions (coupon_id, user_id, checkout_id, discount_paise)
  VALUES (c.id, _user, _checkout, computed_discount);

  coupon_id := c.id;
  discount_paise := computed_discount;
  final_paise := _order_paise - computed_discount;
  RETURN NEXT;
END
$$;

REVOKE ALL ON FUNCTION public.validate_and_apply_coupon(uuid, text, int, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_and_apply_coupon(uuid, text, int, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Backup & Recovery Logs (metadata only; never stores credentials)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.backup_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz NULL,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed')),
  provider text NOT NULL CHECK (provider IN ('r2', 'supabase', 'manual_export')),
  storage_key text NULL CHECK (
    storage_key IS NULL
    OR (
      char_length(storage_key) <= 240
      AND NOT public.has_unsafe_text_chars(storage_key, false)
    )
  ),
  size_bytes bigint NULL CHECK (size_bytes IS NULL OR size_bytes >= 0),
  sha256_checksum text NULL CHECK (
    sha256_checksum IS NULL OR sha256_checksum ~ '^[a-f0-9]{64}$'
  ),
  row_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_message text NULL CHECK (
    error_message IS NULL
    OR (
      char_length(error_message) <= 400
      AND NOT public.has_unsafe_text_chars(error_message, false)
    )
  ),
  triggered_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_backup_logs_started_at
  ON public.backup_logs (started_at DESC);

REVOKE ALL ON TABLE public.backup_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.backup_logs TO authenticated;
GRANT ALL ON TABLE public.backup_logs TO service_role;
ALTER TABLE public.backup_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "backup_logs authorized read" ON public.backup_logs;
CREATE POLICY "backup_logs authorized read"
  ON public.backup_logs
  FOR SELECT
  TO authenticated
  USING ((SELECT public.has_permission('backups.view')));
