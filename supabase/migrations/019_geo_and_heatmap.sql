-- 019: visitor world map + busiest-times heatmap (the Audience tab).
--
-- Apply BEFORE deploying the /api/track change that writes country_code: the
-- insert would fail on an unknown column otherwise. Safe for the currently
-- deployed code, since every change here is additive and nullable or defaulted.
--
-- websites.timezone was meant to be shared with the scheduled-reports
-- migration, which is now 020. 019 owns it; 020 must use IF NOT EXISTS and must
-- not change its type, default or constraint.

-- 1. ISO 3166-1 alpha-2 code next to the existing English display name.
ALTER TABLE page_views ADD COLUMN IF NOT EXISTS country_code TEXT
  CONSTRAINT page_views_country_code_format CHECK (country_code ~ '^[A-Z]{2}$');

-- Backfill. Measured before writing this: every existing row has a country name
-- and these ten are all of them. Names written later by the old route are
-- resolved at read time in the browser, so this list does not need to be
-- complete to be correct.
UPDATE page_views p SET country_code = m.code
FROM (VALUES
  ('United States', 'US'), ('India', 'IN'), ('Hong Kong SAR China', 'HK'),
  ('Bangladesh', 'BD'), ('Spain', 'ES'), ('Netherlands', 'NL'),
  ('Germany', 'DE'), ('Indonesia', 'ID'), ('Colombia', 'CO'),
  ('South Africa', 'ZA')
) AS m(name, code)
WHERE p.country = m.name AND p.country_code IS NULL;

-- 2. Each website's timezone, for bucketing the heatmap by local hour.
CREATE OR REPLACE FUNCTION public.is_valid_timezone(tz TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $$ SELECT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = tz) $$;

ALTER TABLE websites ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'UTC';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'websites_timezone_valid') THEN
    ALTER TABLE websites ADD CONSTRAINT websites_timezone_valid
      CHECK (public.is_valid_timezone(timezone));
  END IF;
END $$;

-- The demo account's password is public (see 005): keep its timezone fixed.
CREATE OR REPLACE FUNCTION public.protect_demo_website_timezone()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.timezone IS DISTINCT FROM OLD.timezone
     AND OLD.name = 'analytica-phi.vercel.app'
     AND OLD.user_id = (SELECT id FROM public.users WHERE email = 'demo@example.com') THEN
    RAISE EXCEPTION 'The demo website cannot change its timezone';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_demo_website_timezone ON public.websites;
CREATE TRIGGER protect_demo_website_timezone
  BEFORE UPDATE ON public.websites
  FOR EACH ROW EXECUTE FUNCTION public.protect_demo_website_timezone();

-- 3. Both aggregates filter by domain and a time range. Until now only
-- single-column indexes (001) and (domain, client_session_id) (007) existed.
-- A plain build blocks inserts while it runs; at the current table size that is
-- well under a second. On a large table, run this by hand first with
-- CONCURRENTLY (outside a transaction) and this statement becomes a no-op.
CREATE INDEX IF NOT EXISTS idx_page_views_domain_created_at ON page_views (domain, created_at);

-- 4. Aggregates. SECURITY INVOKER, so the owner-only RLS on page_views (006)
-- applies. They exist because the API caps a select at 1000 rows, so counting
-- in the browser would under-count busy sites.

-- Visitors per country. Uncoded rows are grouped by their display name so the
-- client can resolve or report them; coded rows by code alone.
CREATE OR REPLACE FUNCTION visitor_countries(p_domain TEXT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS TABLE (country_code TEXT, country TEXT, views BIGINT, sessions BIGINT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  SELECT pv.country_code,
         CASE WHEN pv.country_code IS NULL THEN pv.country END,
         COUNT(*),
         -- rows without a session id count as one session each (as in 015)
         COUNT(DISTINCT pv.client_session_id) + COUNT(*) FILTER (WHERE pv.client_session_id IS NULL)
  FROM page_views pv
  WHERE pv.domain = p_domain AND pv.created_at >= p_from AND pv.created_at < p_to
  GROUP BY pv.country_code, CASE WHEN pv.country_code IS NULL THEN pv.country END
  ORDER BY COUNT(*) DESC;
$$;
REVOKE ALL ON FUNCTION visitor_countries(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION visitor_countries(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated, service_role;

-- Exactly 168 rows: dow 1 = Monday .. 7 = Sunday, hour 0..23, in the website's
-- timezone. views/sessions are NULL for a slot that has not occurred yet inside
-- the observed span ("no data") and 0 for one that occurred with no traffic.
CREATE OR REPLACE FUNCTION traffic_heatmap(p_domain TEXT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS TABLE (dow INT, hour INT, views BIGINT, sessions BIGINT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  WITH tz AS (
    SELECT COALESCE((SELECT w.timezone FROM websites w
                     WHERE w.name = p_domain AND w.user_id = (SELECT auth.uid()) LIMIT 1), 'UTC') AS name
  ), span AS (
    SELECT GREATEST(p_from, MIN(pv.created_at)) AS lo, LEAST(p_to, NOW()) AS hi
    FROM page_views pv WHERE pv.domain = p_domain
  ), observed AS (
    -- slots that occurred at least once in the observed span; 14 days cover
    -- every slot even across a DST change. hi is exclusive, so a slot starting
    -- exactly at hi has not occurred yet
    SELECT DISTINCT EXTRACT(ISODOW FROM g.ts AT TIME ZONE tz.name)::INT AS dow,
                    EXTRACT(HOUR   FROM g.ts AT TIME ZONE tz.name)::INT AS hour
    FROM span, tz,
         generate_series(date_trunc('hour', span.lo),
                         LEAST(span.hi - INTERVAL '1 microsecond', span.lo + INTERVAL '14 days'),
                         INTERVAL '1 hour') AS g(ts)
  ), counts AS (
    SELECT EXTRACT(ISODOW FROM pv.created_at AT TIME ZONE tz.name)::INT AS dow,
           EXTRACT(HOUR   FROM pv.created_at AT TIME ZONE tz.name)::INT AS hour,
           COUNT(*) AS views,
           COUNT(DISTINCT pv.client_session_id) + COUNT(*) FILTER (WHERE pv.client_session_id IS NULL) AS sessions
    FROM page_views pv, tz
    WHERE pv.domain = p_domain AND pv.created_at >= p_from AND pv.created_at < p_to
    GROUP BY 1, 2
  )
  SELECT d.dow, h.hour,
         CASE WHEN o.dow IS NULL THEN NULL ELSE COALESCE(c.views, 0) END,
         CASE WHEN o.dow IS NULL THEN NULL ELSE COALESCE(c.sessions, 0) END
  FROM generate_series(1, 7) AS d(dow)
  CROSS JOIN generate_series(0, 23) AS h(hour)
  LEFT JOIN observed o ON o.dow = d.dow AND o.hour = h.hour
  LEFT JOIN counts c   ON c.dow = d.dow AND c.hour = h.hour
  ORDER BY d.dow, h.hour;
$$;
REVOKE ALL ON FUNCTION traffic_heatmap(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION traffic_heatmap(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated, service_role;
