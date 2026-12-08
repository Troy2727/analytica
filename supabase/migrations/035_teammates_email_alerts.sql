-- Teammates who can view a site, and email alerts. Apply before deploying the
-- matching /api/team routes and alert runner.
--
-- 1. website_members: people the owner let in, with one role ('viewer'). Rows
--    are written by /api/team/accept with the service role (no insert policy).
-- 2. website_invites: pending invites. Only the token's SHA-256 is stored.
-- 3. member_site_ids() / member_domains(): the caller's memberships, SECURITY
--    DEFINER so policies on other tables can use them without recursion.
-- 4. Additive "Members read" SELECT policies on websites and the report
--    tables. The owner policies are not touched; policies are OR'ed.
-- 5. alert_settings.email_alerts: also email alerts to the owner.

-- 1.
CREATE TABLE IF NOT EXISTS website_members (
  website_id UUID NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (char_length(email) <= 254),
  role TEXT NOT NULL DEFAULT 'viewer' CHECK (role = 'viewer'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (website_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_website_members_user ON website_members(user_id);
ALTER TABLE website_members ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owners read members" ON website_members
  FOR SELECT USING (website_id IN (SELECT id FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Members read their memberships" ON website_members
  FOR SELECT USING (user_id = (SELECT auth.uid()));
CREATE POLICY "Owners remove members" ON website_members
  FOR DELETE USING (website_id IN (SELECT id FROM websites WHERE user_id = (SELECT auth.uid())));

-- 2.
CREATE TABLE IF NOT EXISTS website_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (email = lower(email) AND char_length(email) <= 254),
  token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_website_invites_pending ON website_invites(website_id, email) WHERE accepted_at IS NULL;
ALTER TABLE website_invites ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owners read invites" ON website_invites
  FOR SELECT USING (website_id IN (SELECT id FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners cancel invites" ON website_invites
  FOR DELETE USING (website_id IN (SELECT id FROM websites WHERE user_id = (SELECT auth.uid())));

-- 3.
CREATE OR REPLACE FUNCTION public.member_site_ids()
RETURNS SETOF UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT website_id FROM public.website_members WHERE user_id = (SELECT auth.uid()) $$;

CREATE OR REPLACE FUNCTION public.member_domains()
RETURNS SETOF TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT w.name FROM public.website_members m JOIN public.websites w ON w.id = m.website_id
  WHERE m.user_id = (SELECT auth.uid())
$$;

REVOKE ALL ON FUNCTION public.member_site_ids() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.member_domains() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.member_site_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_domains() TO authenticated;

-- 4.
CREATE POLICY "Members read websites" ON websites FOR SELECT TO authenticated USING (id IN (SELECT public.member_site_ids()));
CREATE POLICY "Members read visits" ON visits FOR SELECT TO authenticated USING (website_id IN (SELECT public.member_domains()));
CREATE POLICY "Members read goals" ON goals FOR SELECT TO authenticated USING (website_id IN (SELECT public.member_site_ids()));
CREATE POLICY "Members read funnels" ON funnels FOR SELECT TO authenticated USING (website_id IN (SELECT public.member_site_ids()));

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'page_views', 'page_engagement', 'link_events', 'browser_events', 'web_vitals', 'js_errors', 'events',
    'markers', 'imports', 'imported_daily', 'imported_breakdown', 'health_targets', 'alert_events',
    'uptime_checks', 'uptime_days', 'uptime_events', 'uptime_state'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR SELECT TO authenticated USING (domain IN (SELECT public.member_domains()))',
      'Members read ' || t, t
    );
  END LOOP;
END $$;

-- 5.
ALTER TABLE alert_settings ADD COLUMN IF NOT EXISTS email_alerts BOOLEAN NOT NULL DEFAULT TRUE;
