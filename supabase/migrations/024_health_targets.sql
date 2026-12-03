-- Site health targets: the owner says what "healthy" means for a site (up 99.5%
-- of the time, 75% of page loads fast, 99% of visits without a JavaScript
-- error) and the Health tab shows how much room for failure is left. All three
-- are measured from tables we already fill: uptime_checks (015), web_vitals
-- (013), page_views + js_errors (007/014). /api/monitor alerts when that room
-- is being used up fast (alert_events kind 'budget_burn').

-- 1. One row per target; at most one target of each kind per site.
CREATE TABLE health_targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain TEXT NOT NULL, -- websites.name, no FK (same as 013/014/015)
  kind TEXT NOT NULL CHECK (kind IN ('uptime', 'fast_pages', 'error_free')),
  target NUMERIC(5, 2) NOT NULL CHECK (target >= 50 AND target <= 99.99),
  window_days INT NOT NULL DEFAULT 28 CHECK (window_days IN (7, 28)),
  alerts_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (domain, kind)
);

ALTER TABLE health_targets ENABLE ROW LEVEL SECURITY;

-- Owners manage their own targets; the demo site's are read-only.
CREATE POLICY "Owners read health_targets" ON health_targets
  FOR SELECT USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners insert health_targets" ON health_targets
  FOR INSERT WITH CHECK (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );
CREATE POLICY "Owners update health_targets" ON health_targets
  FOR UPDATE
  USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  )
  WITH CHECK (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );
CREATE POLICY "Owners delete health_targets" ON health_targets
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

-- The demo site shows all three.
INSERT INTO health_targets (domain, kind, target) VALUES
  ('analytica-phi.vercel.app', 'uptime', 99.5),
  ('analytica-phi.vercel.app', 'fast_pages', 75),
  ('analytica-phi.vercel.app', 'error_free', 99)
ON CONFLICT (domain, kind) DO NOTHING;

-- 2. Burn alerts are recorded like every other smart alert. key = '<target id>:fast' | '<target id>:slow'.
ALTER TABLE alert_events DROP CONSTRAINT alert_events_kind_check;
ALTER TABLE alert_events ADD CONSTRAINT alert_events_kind_check
  CHECK (kind IN ('error_spike', 'new_error', 'poor_vital', 'traffic_drop', 'weekly_summary', 'budget_burn'));

-- 3. Good and total events per bucket, for the charts and the alert windows.
--   uptime:     good = a check that succeeded, total = every check
--   fast_pages: good = a page load with LCP <= 2500 ms, total = page loads with an LCP value
--   error_free: good = a visit (session) with no JS error in the bucket, total = visits in the bucket
-- A visit that spans two buckets counts in both; health_totals counts true visits.
-- SECURITY INVOKER: the owner-only RLS on the source tables applies.
CREATE FUNCTION health_series(p_domain TEXT, p_kind TEXT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ, p_bucket_minutes INT)
RETURNS TABLE (bucket TIMESTAMPTZ, good BIGINT, total BIGINT)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  step INTERVAL;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from OR p_bucket_minutes IS NULL OR p_bucket_minutes < 1 THEN
    RAISE EXCEPTION 'health_series: invalid range' USING ERRCODE = '22023';
  END IF;
  IF EXTRACT(EPOCH FROM (p_to - p_from)) / (p_bucket_minutes * 60) > 2000 THEN
    RAISE EXCEPTION 'health_series: more than 2000 buckets' USING ERRCODE = '22023';
  END IF;
  step := make_interval(mins => p_bucket_minutes);

  IF p_kind = 'uptime' THEN
    RETURN QUERY
      SELECT date_bin(step, c.checked_at, p_from), COUNT(*) FILTER (WHERE c.ok), COUNT(*)
      FROM uptime_checks c
      WHERE c.domain = p_domain AND c.checked_at >= p_from AND c.checked_at < p_to
      GROUP BY 1 ORDER BY 1;
  ELSIF p_kind = 'fast_pages' THEN
    RETURN QUERY
      SELECT date_bin(step, v.created_at, p_from), COUNT(*) FILTER (WHERE v.lcp_ms <= 2500), COUNT(*)
      FROM web_vitals v
      WHERE v.domain = p_domain AND v.created_at >= p_from AND v.created_at < p_to AND v.lcp_ms IS NOT NULL
      GROUP BY 1 ORDER BY 1;
  ELSIF p_kind = 'error_free' THEN
    RETURN QUERY
      WITH visits AS (
        SELECT DISTINCT date_bin(step, pv.created_at, p_from) AS b, pv.client_session_id AS sid
        FROM page_views pv
        WHERE pv.domain = p_domain AND pv.created_at >= p_from AND pv.created_at < p_to AND pv.client_session_id IS NOT NULL
      ), bad AS (
        SELECT DISTINCT date_bin(step, e.created_at, p_from) AS b, e.client_session_id AS sid
        FROM js_errors e
        WHERE e.domain = p_domain AND e.created_at >= p_from AND e.created_at < p_to AND e.client_session_id IS NOT NULL
      )
      SELECT s.b, COUNT(*) FILTER (WHERE bad.sid IS NULL), COUNT(*)
      FROM visits s LEFT JOIN bad ON bad.b = s.b AND bad.sid = s.sid
      GROUP BY s.b ORDER BY s.b;
  ELSE
    RAISE EXCEPTION 'health_series: unknown kind %', p_kind USING ERRCODE = '22023';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION health_series(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION health_series(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INT) TO authenticated, service_role;

-- 4. Good and total over a whole window (true distinct visits for error_free).
CREATE FUNCTION health_totals(p_domain TEXT, p_kind TEXT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS TABLE (good BIGINT, total BIGINT)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN
    RAISE EXCEPTION 'health_totals: invalid range' USING ERRCODE = '22023';
  END IF;

  IF p_kind = 'uptime' THEN
    RETURN QUERY
      SELECT COUNT(*) FILTER (WHERE c.ok), COUNT(*)
      FROM uptime_checks c
      WHERE c.domain = p_domain AND c.checked_at >= p_from AND c.checked_at < p_to;
  ELSIF p_kind = 'fast_pages' THEN
    RETURN QUERY
      SELECT COUNT(*) FILTER (WHERE v.lcp_ms <= 2500), COUNT(*)
      FROM web_vitals v
      WHERE v.domain = p_domain AND v.created_at >= p_from AND v.created_at < p_to AND v.lcp_ms IS NOT NULL;
  ELSIF p_kind = 'error_free' THEN
    RETURN QUERY
      WITH visits AS (
        SELECT DISTINCT pv.client_session_id AS sid
        FROM page_views pv
        WHERE pv.domain = p_domain AND pv.created_at >= p_from AND pv.created_at < p_to AND pv.client_session_id IS NOT NULL
      ), bad AS (
        SELECT DISTINCT e.client_session_id AS sid
        FROM js_errors e
        WHERE e.domain = p_domain AND e.created_at >= p_from AND e.created_at < p_to AND e.client_session_id IS NOT NULL
      )
      SELECT COUNT(*) FILTER (WHERE bad.sid IS NULL), COUNT(*)
      FROM visits s LEFT JOIN bad ON bad.sid = s.sid;
  ELSE
    RAISE EXCEPTION 'health_totals: unknown kind %', p_kind USING ERRCODE = '22023';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION health_totals(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION health_totals(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated, service_role;
