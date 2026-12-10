-- The Events tab's report on events sent from the browser, computed in the
-- database so the browser no longer downloads the period's browser events and
-- page views. events_report returns the counts eventsReport and countSeries in
-- lib/events-report.ts and lib/report-series.ts add up; event_detail returns
-- those of detailNames, detailValues, eventCountries and eventPages for one
-- event. The browser sorts and divides, as before. e2e/events-report-sql.spec.ts
-- checks them against those functions on the same rows.
--
-- p_from / p_to: the period, [from, to); null for no bound.
-- p_tz / p_hourly: chart buckets start at the viewer's hours or days.
-- p_keys: the events the chart draws a line for; null for the top 5.
--
-- SECURITY INVOKER: row-level security applies.

CREATE OR REPLACE FUNCTION public.events_report(
  p_domain TEXT,
  p_from TIMESTAMPTZ,
  p_to TIMESTAMPTZ,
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
e AS (
  SELECT name, client_session_id AS sid, created_at
  FROM browser_events
  WHERE domain = p_domain
    AND (p_from IS NULL OR created_at >= p_from)
    AND (p_to IS NULL OR created_at < p_to)
),
-- visitsOf: distinct visits, and each event without a visit once.
by_name AS (
  SELECT name, COUNT(*) AS n, COUNT(DISTINCT sid) + COUNT(*) FILTER (WHERE sid IS NULL) AS visits
  FROM e GROUP BY name
),
lines AS (
  SELECT COALESCE(p_keys, ARRAY(SELECT name FROM by_name ORDER BY n DESC, name LIMIT 5)) AS keys
),
bk AS (
  SELECT date_trunc(CASE WHEN p_hourly THEN 'hour' ELSE 'day' END, created_at AT TIME ZONE p_tz) AS b, name, COUNT(*) AS n
  FROM e GROUP BY 1, 2
)
SELECT jsonb_build_object(
  'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', name, 'count', n, 'visits', visits)) FROM by_name), '[]'::jsonb),
  'total', jsonb_build_object(
    'count', (SELECT COUNT(*) FROM e),
    'visits', (SELECT COUNT(DISTINCT sid) + COUNT(*) FILTER (WHERE sid IS NULL) FROM e)
  ),
  'keys', to_jsonb((SELECT keys FROM lines)),
  'buckets', COALESCE((SELECT jsonb_agg(jsonb_build_object('at', at, 'total', total, 'counts', counts) ORDER BY at) FROM (
      SELECT to_char(b, 'YYYY-MM-DD"T"HH24:MI:SS') AS at, SUM(n) AS total,
        COALESCE(jsonb_object_agg(name, n) FILTER (WHERE name = ANY ((SELECT keys FROM lines)::TEXT[])), '{}'::jsonb) AS counts
      FROM bk GROUP BY b
    ) t), '[]'::jsonb),
  'first', (SELECT floor(extract(epoch FROM min(created_at)) * 1000)::BIGINT FROM e)
);
$$;

CREATE OR REPLACE FUNCTION public.event_detail(
  p_domain TEXT,
  p_from TIMESTAMPTZ,
  p_to TIMESTAMPTZ,
  p_name TEXT
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
WITH
e AS (
  SELECT CASE WHEN jsonb_typeof(props) = 'object' THEN props ELSE '{}'::jsonb END AS props,
    page, client_session_id AS sid
  FROM browser_events
  WHERE domain = p_domain
    AND name = p_name
    AND (p_from IS NULL OR created_at >= p_from)
    AND (p_to IS NULL OR created_at < p_to)
),
kv AS (SELECT p.key, p.value FROM e, jsonb_each_text(e.props) AS p),
-- eventCountries: a visit's country is that of its first page view (by id) that has one.
c AS (
  SELECT DISTINCT ON (client_session_id) client_session_id AS sid, country
  FROM page_views
  WHERE domain = p_domain
    AND (p_from IS NULL OR created_at >= p_from)
    AND (p_to IS NULL OR created_at < p_to)
    AND client_session_id IN (SELECT sid FROM e)
    AND country IS NOT NULL AND country <> ''
  ORDER BY client_session_id, id
)
SELECT jsonb_build_object(
  'events', (SELECT COUNT(*) FROM e),
  'names', COALESCE((SELECT jsonb_agg(jsonb_build_object('key', key, 'count', n)) FROM (
      SELECT key, COUNT(*) AS n FROM kv GROUP BY key) t), '[]'::jsonb),
  'values', COALESCE((SELECT jsonb_agg(jsonb_build_object('detail', key, 'key', COALESCE(value, 'null'), 'count', n)) FROM (
      SELECT key, value, COUNT(*) AS n FROM kv GROUP BY key, value) t), '[]'::jsonb),
  'countries', COALESCE((SELECT jsonb_agg(jsonb_build_object('key', key, 'count', n)) FROM (
      SELECT COALESCE(c.country, 'Unknown') AS key, COUNT(*) AS n FROM e LEFT JOIN c ON c.sid = e.sid GROUP BY 1) t), '[]'::jsonb),
  -- eventPages: "/" + pathOf(page), as pages_report.
  'pages', COALESCE((SELECT jsonb_agg(jsonb_build_object('key', key, 'count', n)) FROM (
      SELECT '/' || regexp_replace(split_part(split_part(regexp_replace(page, '^[a-z][a-z0-9+.-]*://[^/?#]*', '', 'i'), '?', 1), '#', 1), '^/+', '') AS key,
        COUNT(*) AS n
      FROM e GROUP BY 1) t), '[]'::jsonb)
);
$$;

GRANT EXECUTE ON FUNCTION public.events_report(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, BOOLEAN, TEXT[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.event_detail(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO authenticated;
