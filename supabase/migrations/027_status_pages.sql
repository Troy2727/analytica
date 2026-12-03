-- 027: public status pages built from the uptime checks (015/016).
--
-- 1. status_pages: one public link per site, separate from the analytics
--    share link (008), so an owner can publish uptime without publishing
--    traffic. The page itself is served with the service role after the token
--    is checked (lib/status-access.ts); visitors never query these tables.
-- 2. uptime_days: a daily rollup of uptime_checks. Checks are deleted after
--    35 days, but the page shows 90; the rollup also tells a day with no checks
--    ("no data") apart from a day that was up.

-- 1. Links ---------------------------------------------------------------

CREATE TABLE status_pages (
  website_id UUID PRIMARY KEY REFERENCES websites(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE status_pages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owners manage status_pages" ON status_pages
  FOR ALL
  USING (website_id IN (SELECT id FROM websites WHERE user_id = (SELECT auth.uid())))
  WITH CHECK (website_id IN (SELECT id FROM websites WHERE user_id = (SELECT auth.uid())));

-- Owners may read and delete their link, and insert one by website id only
-- (the token always comes from the default).
REVOKE ALL ON status_pages FROM anon, authenticated;
GRANT SELECT, DELETE ON status_pages TO authenticated;
GRANT INSERT (website_id) ON status_pages TO authenticated;

-- 2. Daily rollup ----------------------------------------------------------

CREATE TABLE uptime_days (
  domain TEXT NOT NULL,
  day DATE NOT NULL, -- UTC
  checks INTEGER NOT NULL CHECK (checks >= 0),
  failures INTEGER NOT NULL CHECK (failures >= 0 AND failures <= checks),
  PRIMARY KEY (domain, day)
);

ALTER TABLE uptime_days ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owners read uptime_days" ON uptime_days
  FOR SELECT USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));

REVOKE ALL ON uptime_days FROM anon, authenticated;
GRANT SELECT ON uptime_days TO authenticated;

-- Recount every UTC day from p_since on. Safe to rerun: a day's row is replaced
-- with the full count of its checks. Returns the number of day rows written.
CREATE FUNCTION rollup_uptime_days(p_since DATE)
RETURNS INTEGER
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = public
AS $$
  WITH written AS (
    INSERT INTO uptime_days (domain, day, checks, failures)
    SELECT domain, (checked_at AT TIME ZONE 'UTC')::date, COUNT(*), COUNT(*) FILTER (WHERE NOT ok)
    FROM uptime_checks
    WHERE checked_at >= (p_since::timestamp AT TIME ZONE 'UTC')
    GROUP BY 1, 2
    ON CONFLICT (domain, day) DO UPDATE SET checks = EXCLUDED.checks, failures = EXCLUDED.failures
    RETURNING 1
  )
  SELECT COUNT(*)::int FROM written;
$$;

REVOKE ALL ON FUNCTION rollup_uptime_days(DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION rollup_uptime_days(DATE) TO service_role;

-- Backfill from the checks still kept (about 35 days).
SELECT rollup_uptime_days('2000-01-01');

-- 3. Schedules (need pg_cron, enabled by 016) -------------------------------

-- Hourly: recount yesterday and today, so today's bar knows it was monitored.
SELECT cron.schedule(
  'analytica-uptime-days',
  '7 * * * *',
  $$ SELECT rollup_uptime_days(((NOW() AT TIME ZONE 'UTC')::date) - 1); $$
);

-- Nightly: keep 400 days of rollups.
SELECT cron.schedule(
  'analytica-uptime-days-retention',
  '23 3 * * *',
  $$ DELETE FROM uptime_days WHERE day < ((NOW() AT TIME ZONE 'UTC')::date) - 400; $$
);
