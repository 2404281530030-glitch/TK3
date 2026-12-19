-- Migration 0033: Restore anon read access for public catalog views & tables.
-- Fixes 42501 ("permission denied for function seats_left" / "has_permission")
-- introduced when 0028 revoked anon execute on seats_left(uuid) used by
-- public.events_public, and when anon policies on team_members / sponsors /
-- event_results evaluated has_permission() during plan-time checks.

-- 1. Restore EXECUTE on seats_left(uuid) for anon (matching 0014 & 0015),
--    keeping count_active_event_holds(uuid, uuid) internal to service_role.
REVOKE ALL ON FUNCTION public.seats_left(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.seats_left(uuid) TO anon, authenticated, service_role;

-- 2. Split anon/public active-only SELECT policies from authenticated staff policies
--    so anon queries never invoke has_permission() or is_assigned_coordinator().
DROP POLICY IF EXISTS "team_members public read active" ON public.team_members;
CREATE POLICY "team_members public read active"
  ON public.team_members
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS "team_members staff read" ON public.team_members;
CREATE POLICY "team_members staff read"
  ON public.team_members
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('settings.manage'))
    OR (SELECT public.has_permission('team.manage'))
  );

DROP POLICY IF EXISTS "sponsors public read active" ON public.sponsors;
CREATE POLICY "sponsors public read active"
  ON public.sponsors
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS "sponsors staff read" ON public.sponsors;
CREATE POLICY "sponsors staff read"
  ON public.sponsors
  FOR SELECT
  TO authenticated
  USING ((SELECT public.has_permission('settings.manage')));

DROP POLICY IF EXISTS "event_results read policy" ON public.event_results;
DROP POLICY IF EXISTS "event_results public read published" ON public.event_results;
CREATE POLICY "event_results public read published"
  ON public.event_results
  FOR SELECT
  TO anon, authenticated
  USING (is_published = true);

DROP POLICY IF EXISTS "event_results staff read" ON public.event_results;
CREATE POLICY "event_results staff read"
  ON public.event_results
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.has_permission('results.manage'))
    OR (SELECT public.has_permission('certificates.manage'))
    OR (SELECT public.is_assigned_coordinator(event_id))
  );
