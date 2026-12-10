-- The Pages tab's tables and chart (All, Entry and Exit pages), computed in the
-- database so the browser no longer downloads the period's page views, time on
-- page and browser events. pages_report returns the counts and sums that
-- lib/pages-report.ts adds up over those rows (allPagesReport, entryPagesReport,
-- exitPagesReport, countSeries); the browser sorts and divides, as before.
-- e2e/pages-report-sql.spec.ts checks it against them on the same rows. The Paths
-- view still reads the page views it lists.
--
-- p_from / p_to: the period, [from, to); null for no bound.
-- p_show: all, entry or exit: which page views the chart counts.
-- p_goals: goal patterns as LIKE patterns (likePattern in lib/goals.ts), for Entry pages.
-- p_tz / p_hourly: chart buckets start at the viewer's hours or days.
-- p_keys: the pages the chart draws a line for; null for the top 5 of the shown table.
--
-- SECURITY INVOKER: row-level security applies.

CREATE OR REPLACE FUNCTION public.pages_report(
  p_domain TEXT,
  p_from TIMESTAMPTZ,
  p_to TIMESTAMPTZ,
  p_show TEXT,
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
-- Page views of the period with pageKey ("/" + pathOf(page)).
v AS (
  SELECT
    pv.id, pv.created_at, pv.client_session_id AS sid,
    '/' || regexp_replace(split_part(split_part(regexp_replace(pv.page, '^[a-z][a-z0-9+.-]*://[^/?#]*', '', 'i'), '?', 1), '#', 1), '^/+', '') AS key
  FROM page_views pv
  WHERE pv.domain = p_domain
    AND (p_from IS NULL OR pv.created_at >= p_from)
    AND (p_to IS NULL OR pv.created_at < p_to)
),
-- entriesAndExits: a visit's first page view is its entry, its last its exit.
vf AS (
  SELECT key, sid, created_at,
    sid IS NOT NULL AND row_number() OVER (PARTITION BY sid ORDER BY created_at, id::text COLLATE "C") = 1 AS is_entry,
    sid IS NOT NULL AND row_number() OVER (PARTITION BY sid ORDER BY created_at DESC, id::text COLLATE "C" DESC) = 1 AS is_exit
  FROM v
),
eg AS (
  SELECT
    '/' || regexp_replace(split_part(split_part(regexp_replace(pe.page, '^[a-z][a-z0-9+.-]*://[^/?#]*', '', 'i'), '?', 1), '#', 1), '^/+', '') AS key,
    pe.client_session_id AS sid, pe.engaged_ms
  FROM page_engagement pe
  WHERE pe.domain = p_domain
    AND (p_from IS NULL OR pe.created_at >= p_from)
    AND (p_to IS NULL OR pe.created_at < p_to)
),
-- All pages: views, visits that saw the page, time on page, entries and exits.
all_rows AS (
  SELECT vf.key, COUNT(*) AS views, COUNT(DISTINCT vf.sid) AS visits,
    COUNT(*) FILTER (WHERE is_entry) AS entries, COUNT(*) FILTER (WHERE is_exit) AS exits
  FROM vf GROUP BY vf.key
),
ms AS (SELECT key, SUM(engaged_ms) AS ms FROM eg GROUP BY key),
-- sessionFacts, as in sources_report: each session's page views, time, events, and whether one reached a goal.
views AS (
  SELECT sid, COUNT(*) AS views,
    COALESCE(bool_or(CASE WHEN cardinality(p_goals) > 0 THEN
      lower(COALESCE(decode_uri_component(path), path)) LIKE ANY (p_goals) END), false) AS goal
  FROM (
    SELECT sid, lower(regexp_replace(regexp_replace(regexp_replace(key, '/{2,}', '/', 'g'), '(.)/$', '\1'), '\*{2,}', '*', 'g')) AS path
    FROM v WHERE sid IS NOT NULL
  ) p
  GROUP BY sid
),
engaged AS (SELECT sid, SUM(engaged_ms) AS ms FROM eg WHERE sid IS NOT NULL GROUP BY sid),
ev AS (
  SELECT client_session_id AS sid, COUNT(*) AS n
  FROM browser_events
  WHERE domain = p_domain
    AND client_session_id IS NOT NULL
    AND (p_from IS NULL OR created_at >= p_from)
    AND (p_to IS NULL OR created_at < p_to)
  GROUP BY 1
),
-- Entry pages: visits grouped by the page they started on, with summarize's sums.
entry_rows AS (
  SELECT vf.key, COUNT(*) AS visits,
    COUNT(*) FILTER (WHERE COALESCE(e.ms, 0) >= 10000 OR COALESCE(w.views, 0) >= 2 OR COALESCE(w.goal, false)) AS engaged,
    COUNT(*) FILTER (WHERE COALESCE(w.goal, false)) AS goal_visits,
    COALESCE(SUM(e.ms), 0) AS ms, COALESCE(SUM(w.views), 0) AS views, COALESCE(SUM(x.n), 0) AS events
  FROM vf
  LEFT JOIN views w ON w.sid = vf.sid
  LEFT JOIN engaged e ON e.sid = vf.sid
  LEFT JOIN ev x ON x.sid = vf.sid
  WHERE vf.is_entry
  GROUP BY vf.key
),
-- The chart counts the shown table's page views: every view, entries or exits.
charted AS (
  SELECT key, created_at FROM vf
  WHERE p_show = 'all' OR (p_show = 'entry' AND is_entry) OR (p_show = 'exit' AND is_exit)
),
lines AS (
  SELECT COALESCE(p_keys, CASE p_show
    WHEN 'entry' THEN ARRAY(SELECT key FROM entry_rows ORDER BY visits DESC, key LIMIT 5)
    WHEN 'exit' THEN ARRAY(SELECT key FROM all_rows WHERE exits > 0 ORDER BY exits DESC, key LIMIT 5)
    ELSE ARRAY(SELECT key FROM all_rows ORDER BY views DESC, key LIMIT 5)
  END) AS keys
),
bk AS (
  SELECT date_trunc(CASE WHEN p_hourly THEN 'hour' ELSE 'day' END, created_at AT TIME ZONE p_tz) AS b, key, COUNT(*) AS n
  FROM charted GROUP BY 1, 2
)
SELECT jsonb_build_object(
  'all', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'key', a.key, 'views', a.views, 'visits', a.visits, 'ms', COALESCE(m.ms, 0), 'entries', a.entries, 'exits', a.exits
    )) FROM all_rows a LEFT JOIN ms m ON m.key = a.key), '[]'::jsonb),
  'total', jsonb_build_object(
    'views', (SELECT COUNT(*) FROM v),
    'visits', (SELECT COUNT(DISTINCT sid) FROM v),
    'ms', (SELECT COALESCE(SUM(engaged_ms), 0) FROM eg),
    'entries', (SELECT COUNT(*) FROM vf WHERE is_entry),
    'exits', (SELECT COUNT(*) FROM vf WHERE is_exit)
  ),
  'entry', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'key', key, 'visits', visits, 'engaged', engaged, 'goalVisits', goal_visits, 'ms', ms, 'views', views, 'events', events
    )) FROM entry_rows), '[]'::jsonb),
  'unlinked', (SELECT COUNT(*) FROM v WHERE sid IS NULL),
  'keys', to_jsonb((SELECT keys FROM lines)),
  'buckets', COALESCE((SELECT jsonb_agg(jsonb_build_object('at', at, 'total', total, 'counts', counts) ORDER BY at) FROM (
      SELECT to_char(b, 'YYYY-MM-DD"T"HH24:MI:SS') AS at, SUM(n) AS total,
        COALESCE(jsonb_object_agg(key, n) FILTER (WHERE key = ANY ((SELECT keys FROM lines)::TEXT[])), '{}'::jsonb) AS counts
      FROM bk GROUP BY b
    ) t), '[]'::jsonb),
  'first', (SELECT floor(extract(epoch FROM min(created_at)) * 1000)::BIGINT FROM charted)
);
$$;

GRANT EXECUTE ON FUNCTION public.pages_report(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, TEXT[], TEXT, BOOLEAN, TEXT[]) TO authenticated;
