-- The Performance tab's real-user Web Vitals and the Errors tab's error groups,
-- computed in the database so the browser no longer downloads the period's
-- web_vitals and js_errors rows. vitals_report returns what vitalsReport
-- (lib/web-vitals.ts) and errors_report what errorSummaries (lib/js-errors.ts)
-- give over the same rows; e2e/vitals-errors-sql.spec.ts checks both.
--
-- p_from / p_to: the period, [from, to); null for no bound.
--
-- SECURITY INVOKER: row-level security applies.

-- Percentiles are nearest-rank (percentile in lib/web-vitals.ts), which is what
-- percentile_disc computes. Each vital's values come as [p50, p75, p90, p99],
-- or null when nothing was measured.
-- p_tz: the browser's time zone, for the daily line's days.
CREATE OR REPLACE FUNCTION public.vitals_report(
  p_domain TEXT,
  p_from TIMESTAMPTZ,
  p_to TIMESTAMPTZ,
  p_tz TEXT DEFAULT 'UTC'
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
WITH
w AS (
  SELECT wv.id::text COLLATE "C" AS id,
    (extract(epoch FROM (date_trunc('day', wv.created_at AT TIME ZONE p_tz) AT TIME ZONE p_tz)) * 1000)::bigint AS day,
    wv.lcp_ms::numeric AS lcp, wv.inp_ms::numeric AS inp, wv.cls, wv.fcp_ms::numeric AS fcp, wv.ttfb_ms::numeric AS ttfb,
    '/' || regexp_replace(split_part(split_part(regexp_replace(wv.page, '^[a-z][a-z0-9+.-]*://[^/?#]*', '', 'i'), '?', 1), '#', 1), '^/+', '') AS path,
    COALESCE(NULLIF(wv.device_type, ''), 'Unknown') AS device,
    COALESCE(NULLIF(wv.browser_name, ''), 'Unknown') AS browser,
    COALESCE(NULLIF(wv.country, ''), 'Unknown') AS country
  FROM web_vitals wv
  WHERE wv.domain = p_domain
    AND (p_from IS NULL OR wv.created_at >= p_from)
    AND (p_to IS NULL OR wv.created_at < p_to)
),
-- One row per load and vital; value is null when that vital wasn't measured.
v AS (
  SELECT w.id, w.day, k.key, k.value
  FROM w
  CROSS JOIN LATERAL (VALUES ('lcp', w.lcp), ('inp', w.inp), ('cls', w.cls), ('fcp', w.fcp), ('ttfb', w.ttfb)) AS k(key, value)
),
-- Each load's label in the four breakdowns (BREAKDOWN_LABEL in lib/web-vitals.ts).
d AS (
  SELECT w.id, g.dim, g.label
  FROM w
  CROSS JOIN LATERAL (VALUES
    ('pages', w.path),
    ('devices', upper(left(w.device, 1)) || lower(substr(w.device, 2))),
    ('browsers', w.browser),
    ('countries', w.country)
  ) AS g(dim, label)
),
-- The 20 labels with the most loads; ties go to the label first seen in id order, as groupVitals keeps them.
top AS (
  SELECT dim, label, loads, rank
  FROM (
    SELECT dim, label, COUNT(*) AS loads, row_number() OVER (PARTITION BY dim ORDER BY COUNT(*) DESC, MIN(id)) AS rank
    FROM d
    GROUP BY dim, label
  ) ranked
  WHERE rank <= 20
),
top_pct AS (
  SELECT t.dim, t.label, v.key, percentile_disc(ARRAY[0.5, 0.75, 0.9, 0.99]::float8[]) WITHIN GROUP (ORDER BY v.value) AS pct
  FROM top t
  JOIN d ON d.dim = t.dim AND d.label = t.label
  JOIN v ON v.id = d.id
  GROUP BY t.dim, t.label, v.key
),
-- The upper bound of "good" per vital (VITALS in lib/web-vitals.ts).
good (key, bound) AS (VALUES ('lcp', 2500::numeric), ('inp', 200), ('cls', 0.1), ('fcp', 1800), ('ttfb', 800)),
tiles AS (
  SELECT v.key,
    percentile_disc(ARRAY[0.5, 0.75, 0.9, 0.99]::float8[]) WITHIN GROUP (ORDER BY v.value) AS pct,
    COUNT(v.value) AS samples,
    COUNT(*) FILTER (WHERE v.value <= good.bound) AS good
  FROM v
  JOIN good ON good.key = v.key
  GROUP BY v.key
),
days AS (
  SELECT day, jsonb_object_agg(key, to_jsonb(pct)) AS vals
  FROM (
    SELECT day, key, percentile_disc(ARRAY[0.5, 0.75, 0.9, 0.99]::float8[]) WITHIN GROUP (ORDER BY value) AS pct
    FROM v
    GROUP BY day, key
  ) per_day
  GROUP BY day
)
SELECT jsonb_build_object(
  'loads', (SELECT COUNT(*) FROM w),
  'tiles', COALESCE((SELECT jsonb_object_agg(key, jsonb_build_object('values', to_jsonb(pct), 'good', good, 'samples', samples)) FROM tiles), '{}'::jsonb),
  'daily', COALESCE((SELECT jsonb_agg(jsonb_build_object('start', day, 'values', vals) ORDER BY day) FROM days), '[]'::jsonb),
  'breakdowns', COALESCE((
    SELECT jsonb_object_agg(dim, list)
    FROM (
      SELECT t.dim, jsonb_agg(jsonb_build_object(
        'label', t.label,
        'loads', t.loads,
        'values', (SELECT jsonb_object_agg(p.key, to_jsonb(p.pct)) FROM top_pct p WHERE p.dim = t.dim AND p.label = t.label)
      ) ORDER BY t.rank) AS list
      FROM top t
      GROUP BY t.dim
    ) per_dim
  ), '{}'::jsonb)
);
$$;

-- Errors with the same name and message, most frequent first (ties: most
-- recently seen first), each with its sessions and occurrences counted in
-- p_bars equal slices of [start, p_end], where start is the earliest error or
-- p_end if that's earlier (the Errors tab's sparkline). Times are compared in
-- whole milliseconds, as the browser parses them.
CREATE OR REPLACE FUNCTION public.errors_report(
  p_domain TEXT,
  p_from TIMESTAMPTZ,
  p_to TIMESTAMPTZ,
  p_end TIMESTAMPTZ,
  p_bars INT DEFAULT 24
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
WITH
e AS (
  SELECT je.id::text COLLATE "C" AS id, je.created_at, je.name, je.message,
    NULLIF(je.client_session_id, '') AS sid,
    floor(extract(epoch FROM je.created_at) * 1000)::float8 AS at
  FROM js_errors je
  WHERE je.domain = p_domain
    AND (p_from IS NULL OR je.created_at >= p_from)
    AND (p_to IS NULL OR je.created_at < p_to)
),
span AS (
  SELECT LEAST(MIN(e.at), floor(extract(epoch FROM p_end) * 1000)::float8) AS start,
    floor(extract(epoch FROM p_end) * 1000)::float8 AS stop
  FROM e
),
g AS (
  SELECT name, message, COUNT(*) AS n, COUNT(DISTINCT sid) AS sessions, MAX(created_at) AS last,
    (array_agg(id ORDER BY created_at DESC, id))[1] AS newest
  FROM e
  GROUP BY name, message
),
b AS (
  SELECT e.name, e.message,
    LEAST(floor(((e.at - span.start) / GREATEST(span.stop - span.start, 1)) * p_bars), p_bars - 1)::int AS i,
    COUNT(*) AS n
  FROM e, span
  WHERE e.at >= span.start AND e.at <= span.stop
  GROUP BY 1, 2, 3
)
SELECT jsonb_build_object(
  'total', (SELECT COUNT(*) FROM e),
  'sessions', (SELECT COUNT(DISTINCT sid) FROM e),
  'groups', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'name', g.name,
      'message', g.message,
      'count', g.n,
      'sessions', g.sessions,
      'lastSeen', g.last,
      'newest', g.newest,
      'bars', (
        SELECT jsonb_agg(COALESCE(b.n, 0) ORDER BY s.i)
        FROM generate_series(0, p_bars - 1) AS s(i)
        LEFT JOIN b ON b.name = g.name AND b.message = g.message AND b.i = s.i
      )
    ) ORDER BY g.n DESC, date_trunc('milliseconds', g.last) DESC, g.last DESC, g.newest)
    FROM g
  ), '[]'::jsonb)
);
$$;

GRANT EXECUTE ON FUNCTION public.vitals_report(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.errors_report(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, INT) TO authenticated;
