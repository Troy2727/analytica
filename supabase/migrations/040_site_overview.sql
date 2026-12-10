-- The General tab's numbers, computed in the database so the browser no longer
-- downloads every page view and visit of the period (a big site's year is
-- hundreds of thousands of rows). site_overview returns what the dashboard's
-- pure functions return over those rows (lib/analytics.ts, lib/filters.ts,
-- lib/buckets.ts): totals, chart buckets, every breakdown's counts, per-page
-- bounce rate and time on page, and the top links. e2e/site-overview.spec.ts
-- checks it against them on the same rows.
--
-- p_from / p_to: the period, [from, to); null for no bound.
-- p_filters: [{"dimension": "page", "value": "pricing"}, ...] as lib/filters.ts
--   writes them. A filter keeps whole sessions that have a matching row.
-- p_tz: the viewer's IANA timezone; chart buckets start at its hours or days.
-- p_hourly: hour buckets instead of day buckets.
--
-- SECURITY INVOKER: row-level security applies, so a caller only reads sites
-- they may read, exactly as the table reads it replaces.

CREATE OR REPLACE FUNCTION public.site_overview(
  p_domain TEXT,
  p_from TIMESTAMPTZ,
  p_to TIMESTAMPTZ,
  p_filters JSONB DEFAULT '[]'::jsonb,
  p_tz TEXT DEFAULT 'UTC',
  p_hourly BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
WITH
f AS (
  SELECT e->>'dimension' AS d, e->>'value' AS val
  FROM jsonb_array_elements(COALESCE(p_filters, '[]'::jsonb)) e
),
view_f AS (SELECT * FROM f WHERE d IN ('page', 'country', 'city', 'os', 'device', 'browser', 'screen', 'language')),
visit_f AS (SELECT * FROM f WHERE d IN ('source', 'type', 'medium', 'campaign', 'referrer')),

-- Page views of the period with each filter dimension's value, as viewValue in lib/filters.ts.
v AS (
  SELECT
    pv.id, pv.created_at, pv.client_session_id AS sid,
    -- pathOf: the URL's path without the leading slash, no query or fragment.
    regexp_replace(split_part(split_part(regexp_replace(pv.page, '^[a-z][a-z0-9+.-]*://[^/?#]*', '', 'i'), '?', 1), '#', 1), '^/+', '') AS page,
    COALESCE(NULLIF(pv.country, ''), 'Unknown') AS country,
    COALESCE(NULLIF(pv.city, ''), 'Unknown') AS city_name,
    COALESCE(NULLIF(pv.region, ''), 'Unknown') AS region,
    COALESCE(NULLIF(pv.city, ''), 'Unknown') || '|' || COALESCE(NULLIF(pv.region, ''), 'Unknown') || '|' || COALESCE(NULLIF(pv.country, ''), 'Unknown') AS city,
    COALESCE(NULLIF(pv.operating_system, ''), 'Unknown') AS os,
    COALESCE(NULLIF(pv.device_type, ''), 'Unknown') AS device,
    COALESCE(NULLIF(pv.browser_name, ''), 'Unknown') AS browser,
    COALESCE(NULLIF(pv.screen_size, ''), 'Unknown') AS screen,
    COALESCE(NULLIF(pv.language, ''), 'Unknown') AS language
  FROM page_views pv
  WHERE pv.domain = p_domain
    AND (p_from IS NULL OR pv.created_at >= p_from)
    AND (p_to IS NULL OR pv.created_at < p_to)
),
-- Visits of the period, as visitValue / dimensionValue in lib/filters.ts and lib/sources-report.ts.
s AS (
  SELECT
    vi.session_id, vi.created_at, vi.client_session_id AS sid,
    CASE WHEN vi.source IS NOT NULL AND vi.source <> '' AND vi.source <> 'direct' THEN vi.source ELSE 'Direct Traffic' END AS source,
    COALESCE(NULLIF(vi.traffic_type, ''), '(not set)') AS type,
    COALESCE(NULLIF(vi.medium, ''), '(none)') AS medium,
    COALESCE(NULLIF(vi.campaign, ''), '(none)') AS campaign,
    COALESCE(NULLIF(vi.referrer, ''), '(none)') AS referrer
  FROM visits vi
  WHERE vi.website_id = p_domain
    AND (p_from IS NULL OR vi.created_at >= p_from)
    AND (p_to IS NULL OR vi.created_at < p_to)
),
v_val AS (
  SELECT v.*, x.d, x.value
  FROM v CROSS JOIN LATERAL (VALUES
    ('page', v.page), ('country', v.country), ('city', v.city), ('os', v.os), ('device', v.device),
    ('browser', v.browser), ('screen', v.screen), ('language', v.language)
  ) AS x(d, value)
),
s_val AS (
  SELECT s.*, x.d, x.value
  FROM s CROSS JOIN LATERAL (VALUES
    ('source', s.source), ('type', s.type), ('medium', s.medium), ('campaign', s.campaign), ('referrer', s.referrer)
  ) AS x(d, value)
),
-- Sessions with a matching row for every filter (applyFilters).
matched AS (
  SELECT sid FROM (SELECT sid FROM v WHERE sid IS NOT NULL UNION SELECT sid FROM s WHERE sid IS NOT NULL) ids
  WHERE NOT EXISTS (
    SELECT 1 FROM view_f WHERE NOT EXISTS (SELECT 1 FROM v_val WHERE v_val.sid = ids.sid AND v_val.d = view_f.d AND v_val.value = view_f.val)
  ) AND NOT EXISTS (
    SELECT 1 FROM visit_f WHERE NOT EXISTS (SELECT 1 FROM s_val WHERE s_val.sid = ids.sid AND s_val.d = visit_f.d AND s_val.value = visit_f.val)
  )
),
fv AS (
  SELECT v.* FROM v
  WHERE NOT EXISTS (SELECT 1 FROM f)
     OR (v.sid IS NOT NULL AND v.sid IN (SELECT sid FROM matched))
     OR (v.sid IS NULL AND NOT EXISTS (SELECT 1 FROM visit_f) AND NOT EXISTS (
          SELECT 1 FROM view_f WHERE NOT EXISTS (SELECT 1 FROM v_val WHERE v_val.id = v.id AND v_val.d = view_f.d AND v_val.value = view_f.val)))
),
fs AS (
  SELECT s.* FROM s
  WHERE NOT EXISTS (SELECT 1 FROM f)
     OR (s.sid IS NOT NULL AND s.sid IN (SELECT sid FROM matched))
     OR (s.sid IS NULL AND NOT EXISTS (SELECT 1 FROM view_f) AND NOT EXISTS (
          SELECT 1 FROM visit_f WHERE NOT EXISTS (SELECT 1 FROM s_val WHERE s_val.session_id = s.session_id AND s_val.d = visit_f.d AND s_val.value = visit_f.val)))
),
-- buildSessions: the filtered page views of each session id, oldest first.
sess AS (
  SELECT
    sid,
    count(*) AS views,
    min(created_at) AS first_at,
    EXTRACT(EPOCH FROM max(created_at) - min(created_at)) AS seconds,
    (array_agg(page ORDER BY created_at, id))[1] AS entry_page
  FROM fv WHERE sid IS NOT NULL GROUP BY sid
),
-- Engagement and link clicks of the sessions left (inSessionsOf); all of them without filters.
fe AS (
  SELECT e.client_session_id AS sid, e.engaged_ms,
    regexp_replace(split_part(split_part(regexp_replace(e.page, '^[a-z][a-z0-9+.-]*://[^/?#]*', '', 'i'), '?', 1), '#', 1), '^/+', '') AS page
  FROM page_engagement e
  WHERE e.domain = p_domain
    AND (p_from IS NULL OR e.created_at >= p_from)
    AND (p_to IS NULL OR e.created_at < p_to)
    AND (NOT EXISTS (SELECT 1 FROM f) OR e.client_session_id IN (SELECT sid FROM fv WHERE sid IS NOT NULL))
),
fl AS (
  SELECT l.id, l.kind, l.url, l.created_at
  FROM link_events l
  WHERE l.domain = p_domain
    AND (p_from IS NULL OR l.created_at >= p_from)
    AND (p_to IS NULL OR l.created_at < p_to)
    AND (NOT EXISTS (SELECT 1 FROM f) OR l.client_session_id IN (SELECT sid FROM fv WHERE sid IS NOT NULL))
),
-- Chart buckets in the viewer's timezone (buildBuckets); a session counts in its first view's bucket.
bucket_rows AS (
  SELECT date_trunc(CASE WHEN p_hourly THEN 'hour' ELSE 'day' END, created_at AT TIME ZONE p_tz) AS b, 1 AS pv, 0 AS vi FROM fv
  UNION ALL
  SELECT date_trunc(CASE WHEN p_hourly THEN 'hour' ELSE 'day' END, created_at AT TIME ZONE p_tz), 0, 1 FROM fs
),
bucket_sess AS (
  SELECT date_trunc(CASE WHEN p_hourly THEN 'hour' ELSE 'day' END, first_at AT TIME ZONE p_tz) AS b,
    round(100.0 * count(*) FILTER (WHERE views = 1) / count(*)) AS bounce_rate,
    round(sum(CASE WHEN views = 1 THEN 0 ELSE seconds END) / count(*)) AS visit_duration
  FROM sess GROUP BY 1
),
buckets AS (
  SELECT r.b, sum(r.pv) AS page_views, sum(r.vi) AS visits, bs.bounce_rate, bs.visit_duration
  FROM bucket_rows r LEFT JOIN bucket_sess bs ON bs.b = r.b
  GROUP BY r.b, bs.bounce_rate, bs.visit_duration
),
-- A breakdown: label and count, most first; ties keep the order rows were read in (by id).
tallies AS (
  SELECT 'page' AS list, page AS label, count(*) AS n, min(id::text) AS ord FROM fv GROUP BY page
  UNION ALL SELECT 'country', country, count(*), min(id::text) FROM fv GROUP BY country
  UNION ALL SELECT 'city', city, count(*), min(id::text) FROM fv GROUP BY city
  UNION ALL SELECT 'os', os, count(*), min(id::text) FROM fv GROUP BY os
  UNION ALL SELECT 'device', device, count(*), min(id::text) FROM fv GROUP BY device
  UNION ALL SELECT 'browser', browser, count(*), min(id::text) FROM fv GROUP BY browser
  UNION ALL SELECT 'screen', screen, count(*), min(id::text) FROM fv GROUP BY screen
  UNION ALL SELECT 'language', language, count(*), min(id::text) FROM fv GROUP BY language
  UNION ALL SELECT 'source', source, count(*), min(session_id::text) FROM fs GROUP BY source
  UNION ALL SELECT 'type', type, count(*), min(session_id::text) FROM fs GROUP BY type
),
page_stats AS (
  SELECT coalesce(en.page, eg.page) AS page, en.bounce_rate, eg.time_on_page
  FROM (
    SELECT entry_page AS page, round(100.0 * count(*) FILTER (WHERE views = 1) / count(*)) AS bounce_rate
    FROM sess GROUP BY entry_page
  ) en
  FULL JOIN (
    SELECT page, round(avg(ms) / 1000.0) AS time_on_page
    FROM (SELECT page, sid, sum(engaged_ms) AS ms FROM fe GROUP BY page, sid) per_session
    GROUP BY page
  ) eg ON eg.page = en.page
),
link_tallies AS (
  SELECT kind, url, count(*) AS n, max(created_at) AS last_at
  FROM fl GROUP BY kind, url
)
SELECT jsonb_build_object(
  'pageViews', (SELECT count(*) FROM fv),
  'visits', (SELECT count(*) FROM fs),
  'bounceRate', (SELECT round(100.0 * count(*) FILTER (WHERE views = 1) / NULLIF(count(*), 0)) FROM sess),
  'visitDuration', (SELECT round(sum(CASE WHEN views = 1 THEN 0 ELSE seconds END) / NULLIF(count(*), 0)) FROM sess),
  'sessions', (SELECT count(*) FROM sess),
  -- Raw sums, so imported daily totals can be added before the rates are taken (lib/imported.ts).
  'bounces', (SELECT count(*) FILTER (WHERE views = 1) FROM sess),
  'seconds', (SELECT COALESCE(sum(seconds), 0) FROM sess),
  'buckets', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'start', to_char(b, 'YYYY-MM-DD"T"HH24:MI:SS'),
      'pageViews', page_views, 'visits', visits, 'bounceRate', bounce_rate, 'visitDuration', visit_duration
    ) ORDER BY b) FROM buckets), '[]'::jsonb),
  'lists', COALESCE((
    SELECT jsonb_object_agg(list, rows) FROM (
      SELECT list, jsonb_agg(jsonb_build_array(label, n) ORDER BY n DESC, ord) AS rows FROM tallies GROUP BY list
    ) l), '{}'::jsonb),
  'pageStats', COALESCE((
    SELECT jsonb_object_agg(page, jsonb_build_array(bounce_rate, time_on_page)) FROM page_stats), '{}'::jsonb),
  'links', jsonb_build_object(
    'outbound', COALESCE((SELECT jsonb_agg(jsonb_build_array(url, n) ORDER BY n DESC) FROM (
      SELECT url, n FROM link_tallies WHERE kind = 'outbound' ORDER BY n DESC, last_at DESC LIMIT 50) o), '[]'::jsonb),
    'download', COALESCE((SELECT jsonb_agg(jsonb_build_array(url, n) ORDER BY n DESC) FROM (
      SELECT url, n FROM link_tallies WHERE kind = 'download' ORDER BY n DESC, last_at DESC LIMIT 50) d), '[]'::jsonb)
  )
);
$$;

GRANT EXECUTE ON FUNCTION public.site_overview(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, JSONB, TEXT, BOOLEAN) TO authenticated;
