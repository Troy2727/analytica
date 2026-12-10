-- The Sources tab's table and chart, computed in the database so the browser no
-- longer downloads the period's visits, page views, time on page and browser
-- events. sources_report returns the sums that lib/sources-report.ts adds up
-- over those rows (sessionFacts, summarize, countSeries); the browser sorts the
-- rows and divides, as before. e2e/sources-report.spec.ts checks it against
-- sourcesReport on the same rows.
--
-- p_from / p_to: the period, [from, to); null for no bound.
-- p_dimension: type, source_medium, medium, source, campaign or referrer.
-- p_goals: the site's goal patterns as LIKE patterns over comparable paths
--   (likePattern in lib/goals.ts): `*` is `%`, everything else literal.
-- p_tz / p_hourly: chart buckets start at the viewer's hours or days.
-- p_keys: the keys the chart draws a line for; null for the 5 with most visits.
--
-- SECURITY INVOKER: row-level security applies, so a caller only reads sites
-- they may read, exactly as the table reads it replaces.

-- decodeURIComponent: null when the text is not valid percent-encoded UTF-8.
CREATE OR REPLACE FUNCTION public.decode_uri_component(t TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  buf BYTEA := ''::bytea;
  i INT := 1;
  n INT := length(t);
  c TEXT;
BEGIN
  IF position('%' IN t) = 0 THEN RETURN t; END IF;
  WHILE i <= n LOOP
    c := substr(t, i, 1);
    IF c = '%' THEN
      IF substr(t, i + 1, 2) !~ '^[0-9A-Fa-f]{2}$' THEN RETURN NULL; END IF;
      buf := buf || decode(substr(t, i + 1, 2), 'hex');
      i := i + 3;
    ELSE
      buf := buf || convert_to(c, 'UTF8');
      i := i + 1;
    END IF;
  END LOOP;
  RETURN convert_from(buf, 'UTF8');
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.sources_report(
  p_domain TEXT,
  p_from TIMESTAMPTZ,
  p_to TIMESTAMPTZ,
  p_dimension TEXT,
  p_goals TEXT[] DEFAULT '{}',
  p_tz TEXT DEFAULT 'UTC',
  p_hourly BOOLEAN DEFAULT false,
  p_keys TEXT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
WITH
-- Visits of the period with the dimension's value (dimensionValue).
s AS (
  SELECT
    vi.created_at, vi.client_session_id AS sid,
    CASE p_dimension
      WHEN 'type' THEN COALESCE(NULLIF(vi.traffic_type, ''), '(not set)')
      WHEN 'source' THEN COALESCE(NULLIF(vi.source, ''), 'direct')
      WHEN 'medium' THEN COALESCE(NULLIF(vi.medium, ''), '(none)')
      WHEN 'source_medium' THEN COALESCE(NULLIF(vi.source, ''), 'direct') || ' / ' || COALESCE(NULLIF(vi.medium, ''), '(none)')
      WHEN 'campaign' THEN COALESCE(NULLIF(vi.campaign, ''), '(none)')
      WHEN 'referrer' THEN COALESCE(NULLIF(vi.referrer, ''), '(none)')
    END AS key
  FROM visits vi
  WHERE vi.website_id = p_domain
    AND (p_from IS NULL OR vi.created_at >= p_from)
    AND (p_to IS NULL OR vi.created_at < p_to)
),
-- sessionFacts: each session's page views, and whether one reached a goal.
pv AS (
  SELECT
    pv.client_session_id AS sid,
    -- normalizePath("/" + pathOf(page)): one leading slash, no repeated or trailing slashes, lower case.
    CASE WHEN cardinality(p_goals) > 0 THEN lower(regexp_replace(regexp_replace(regexp_replace(
      '/' || regexp_replace(split_part(split_part(regexp_replace(pv.page, '^[a-z][a-z0-9+.-]*://[^/?#]*', '', 'i'), '?', 1), '#', 1), '^/+', ''),
      '/{2,}', '/', 'g'), '(.)/$', '\1'), '\*{2,}', '*', 'g')) END AS path
  FROM page_views pv
  WHERE pv.domain = p_domain
    AND pv.client_session_id IS NOT NULL
    AND (p_from IS NULL OR pv.created_at >= p_from)
    AND (p_to IS NULL OR pv.created_at < p_to)
),
views AS (
  SELECT sid, COUNT(*) AS views,
    -- comparable(): decoded when it decodes, then lower case.
    COALESCE(bool_or(lower(COALESCE(decode_uri_component(path), path)) LIKE ANY (p_goals)), false) AS goal
  FROM pv GROUP BY sid
),
engaged AS (
  SELECT client_session_id AS sid, SUM(engaged_ms) AS ms
  FROM page_engagement
  WHERE domain = p_domain
    AND client_session_id IS NOT NULL
    AND (p_from IS NULL OR created_at >= p_from)
    AND (p_to IS NULL OR created_at < p_to)
  GROUP BY 1
),
ev AS (
  SELECT client_session_id AS sid, COUNT(*) AS n
  FROM browser_events
  WHERE domain = p_domain
    AND client_session_id IS NOT NULL
    AND (p_from IS NULL OR created_at >= p_from)
    AND (p_to IS NULL OR created_at < p_to)
  GROUP BY 1
),
-- Each visit with its session's facts (none without a session id).
sv AS (
  SELECT s.key, s.created_at,
    COALESCE(e.ms, 0) AS ms, COALESCE(v.views, 0) AS views, COALESCE(ev.n, 0) AS events, COALESCE(v.goal, false) AS goal
  FROM s
  LEFT JOIN views v ON v.sid = s.sid
  LEFT JOIN engaged e ON e.sid = s.sid
  LEFT JOIN ev ON ev.sid = s.sid
),
-- summarize's sums per key; an engaged visit has 10 s or more, 2+ pages, or a goal.
grouped AS (
  SELECT key, COUNT(*) AS visits,
    COUNT(*) FILTER (WHERE ms >= 10000 OR views >= 2 OR goal) AS engaged,
    COUNT(*) FILTER (WHERE goal) AS goal_visits,
    SUM(ms) AS ms, SUM(views) AS views, SUM(events) AS events
  FROM sv GROUP BY key
),
lines AS (
  SELECT COALESCE(p_keys, ARRAY(SELECT key FROM grouped ORDER BY visits DESC, key LIMIT 5)) AS keys
),
-- countSeries: visits per bucket in the viewer's timezone, in total and per drawn key.
bk AS (
  SELECT date_trunc(CASE WHEN p_hourly THEN 'hour' ELSE 'day' END, created_at AT TIME ZONE p_tz) AS b, key, COUNT(*) AS n
  FROM s GROUP BY 1, 2
)
SELECT jsonb_build_object(
  'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'key', key, 'visits', visits, 'engaged', engaged, 'goalVisits', goal_visits, 'ms', ms, 'views', views, 'events', events
    )) FROM grouped), '[]'::jsonb),
  'keys', to_jsonb((SELECT keys FROM lines)),
  'buckets', COALESCE((SELECT jsonb_agg(jsonb_build_object('at', at, 'total', total, 'counts', counts) ORDER BY at) FROM (
      SELECT to_char(b, 'YYYY-MM-DD"T"HH24:MI:SS') AS at, SUM(n) AS total,
        COALESCE(jsonb_object_agg(key, n) FILTER (WHERE key = ANY ((SELECT keys FROM lines)::TEXT[])), '{}'::jsonb) AS counts
      FROM bk GROUP BY b
    ) t), '[]'::jsonb),
  'first', (SELECT floor(extract(epoch FROM min(created_at)) * 1000)::BIGINT FROM s)
);
$$;

GRANT EXECUTE ON FUNCTION public.sources_report(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT[], TEXT, BOOLEAN, TEXT[]) TO authenticated;
