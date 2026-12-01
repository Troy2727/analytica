-- Uptime monitoring and smart alerts. /api/monitor (called every 5 minutes by
-- pg_cron, see 016) checks each site, records the result, tracks up/down
-- state, and evaluates alert rules on the site's own analytics. Only the
-- service role writes these tables (no insert/update policies); owners read
-- their own domains, like js_errors in 014. Apply before deploying /api/monitor.

CREATE TABLE uptime_checks (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  domain TEXT NOT NULL,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ok BOOLEAN NOT NULL,
  status_code INTEGER CHECK (status_code IS NULL OR status_code BETWEEN 100 AND 599),
  response_ms INTEGER CHECK (response_ms IS NULL OR response_ms BETWEEN 0 AND 600000),
  error TEXT CHECK (error IS NULL OR char_length(error) <= 200)
);
CREATE INDEX idx_uptime_checks_domain_checked ON uptime_checks(domain, checked_at DESC);

-- One row per domain: the current status and the failure streak that confirms "down".
CREATE TABLE uptime_state (
  domain TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('up', 'down')),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  since TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Status changes only (not every check).
CREATE TABLE uptime_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('up', 'down')),
  message TEXT NOT NULL CHECK (char_length(message) <= 200),
  delivery TEXT CHECK (delivery IS NULL OR delivery IN ('sent', 'no_discord', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_uptime_events_domain_created ON uptime_events(domain, created_at DESC);

-- No row means every alert is on.
CREATE TABLE alert_settings (
  domain TEXT PRIMARY KEY,
  uptime_alerts BOOLEAN NOT NULL DEFAULT TRUE,
  error_alerts BOOLEAN NOT NULL DEFAULT TRUE,
  vitals_alerts BOOLEAN NOT NULL DEFAULT TRUE,
  traffic_alerts BOOLEAN NOT NULL DEFAULT TRUE,
  weekly_summary BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Every fired smart alert, delivered or not; also the cooldown record.
CREATE TABLE alert_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('error_spike', 'new_error', 'poor_vital', 'traffic_drop', 'weekly_summary')),
  key TEXT CHECK (key IS NULL OR char_length(key) <= 300), -- metric or error fingerprint
  title TEXT NOT NULL CHECK (char_length(title) <= 200),
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  delivery TEXT NOT NULL CHECK (delivery IN ('sent', 'no_discord', 'failed', 'capped')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_alert_events_domain_created ON alert_events(domain, created_at DESC);
CREATE INDEX idx_alert_events_domain_kind_key ON alert_events(domain, kind, key, created_at DESC);

ALTER TABLE uptime_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE uptime_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE uptime_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE alert_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE alert_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owners read uptime_checks" ON uptime_checks
  FOR SELECT USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners delete uptime_checks" ON uptime_checks
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

CREATE POLICY "Owners read uptime_state" ON uptime_state
  FOR SELECT USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners delete uptime_state" ON uptime_state
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

CREATE POLICY "Owners read uptime_events" ON uptime_events
  FOR SELECT USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners delete uptime_events" ON uptime_events
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

CREATE POLICY "Owners read alert_events" ON alert_events
  FOR SELECT USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners delete alert_events" ON alert_events
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

-- Owners choose their own alert toggles.
CREATE POLICY "Owners read alert_settings" ON alert_settings
  FOR SELECT USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners insert alert_settings" ON alert_settings
  FOR INSERT WITH CHECK (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners update alert_settings" ON alert_settings
  FOR UPDATE
  USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())))
  WITH CHECK (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners delete alert_settings" ON alert_settings
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

-- Uptime % for 24 h / 7 d / 30 d in one scan. 30 days is up to 8640 rows per
-- site, past the API's 1000-row limit, so the counting happens here. SECURITY
-- INVOKER: RLS still limits owners to their own domains.
CREATE FUNCTION uptime_summary(p_domain TEXT)
RETURNS TABLE (window_hours INT, total BIGINT, up BIGINT, avg_ms NUMERIC)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  WITH c AS (
    SELECT checked_at, ok, response_ms FROM uptime_checks
    WHERE domain = p_domain AND checked_at >= NOW() - INTERVAL '30 days'
  ), w(window_hours) AS (VALUES (24), (168), (720))
  SELECT w.window_hours,
         COUNT(c.checked_at),
         COUNT(c.checked_at) FILTER (WHERE c.ok),
         ROUND(AVG(c.response_ms) FILTER (WHERE c.ok), 2)
  FROM w LEFT JOIN c ON c.checked_at >= NOW() - make_interval(hours => w.window_hours)
  GROUP BY w.window_hours
  ORDER BY w.window_hours;
$$;
REVOKE ALL ON FUNCTION uptime_summary(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION uptime_summary(TEXT) TO authenticated, service_role;

-- Error counts per name+message for the alert rules (server only).
CREATE FUNCTION js_error_groups(p_domain TEXT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS TABLE (name TEXT, message TEXT, occurrences BIGINT, sessions BIGINT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  SELECT e.name, e.message, COUNT(*),
         -- rows without a session id count as one session each
         COUNT(DISTINCT e.client_session_id) + COUNT(*) FILTER (WHERE e.client_session_id IS NULL)
  FROM js_errors e
  WHERE e.domain = p_domain AND e.created_at >= p_from AND e.created_at < p_to
  GROUP BY e.name, e.message
  ORDER BY COUNT(*) DESC
  LIMIT 1000;
$$;
REVOKE ALL ON FUNCTION js_error_groups(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION js_error_groups(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
