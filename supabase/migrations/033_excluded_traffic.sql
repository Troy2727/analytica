-- Excluded traffic (Settings → Excluded traffic). Apply before deploying the matching
-- /api/track route; the route still records everything if this is missing.
--
-- 1. websites.excluded_ips: addresses and ranges (inet, so "203.0.113.0/24" and
--    "2001:db8::/32" both work) whose hits /api/track drops. Owners edit it through
--    the existing "Users manage own websites" policy.
-- 2. ip_is_excluded(): what /api/track asks per hit. It answers yes or no for one
--    address and never returns the list, so the anon role can call it.
-- 3. The demo account's password is public (see 005): its site's list stays fixed.

-- 1.
ALTER TABLE public.websites
  ADD COLUMN IF NOT EXISTS excluded_ips INET[] NOT NULL DEFAULT '{}'
  CONSTRAINT websites_excluded_ips_count CHECK (cardinality(excluded_ips) <= 100);

-- 2.
CREATE OR REPLACE FUNCTION public.ip_is_excluded(p_domain TEXT, p_ip TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  addr INET;
BEGIN
  BEGIN
    addr := p_ip::INET;
  EXCEPTION WHEN others THEN
    RETURN false; -- not an address: nothing to match
  END;
  RETURN EXISTS (
    SELECT 1
    FROM public.websites w, unnest(w.excluded_ips) AS rule
    WHERE w.name = p_domain AND addr <<= rule
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ip_is_excluded(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ip_is_excluded(TEXT, TEXT) TO anon, authenticated;

-- 3.
CREATE OR REPLACE FUNCTION public.protect_demo_website_excluded_ips()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.excluded_ips IS DISTINCT FROM OLD.excluded_ips
     AND OLD.name = 'analytica-phi.vercel.app'
     AND OLD.user_id = (SELECT id FROM public.users WHERE email = 'demo@example.com') THEN
    RAISE EXCEPTION 'The demo website cannot change its excluded addresses';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_demo_website_excluded_ips ON public.websites;
CREATE TRIGGER protect_demo_website_excluded_ips
  BEFORE UPDATE ON public.websites
  FOR EACH ROW EXECUTE FUNCTION public.protect_demo_website_excluded_ips();
