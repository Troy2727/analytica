-- The Goals tab's numbers, computed in the database so the browser no longer
-- downloads the period's page views. goals_report returns the counts that
-- goalStats and funnelStats in lib/goals.ts add up over tracked sessions; the
-- browser divides, as before. e2e/goals-report-sql.spec.ts checks it against
-- them on the same rows.
--
-- p_from / p_to: the period, [from, to); null for no bound.
-- p_goals: goal patterns as LIKE patterns (likePattern in lib/goals.ts).
-- p_funnel: the shown funnel's steps as LIKE patterns, in order; empty for none.
--
-- SECURITY INVOKER: row-level security applies.

-- funnelStats' walk over one session: pages oldest first, a page matching the
-- next step moves it on, one page advances at most one step. Returns the number
-- of steps reached.
CREATE OR REPLACE FUNCTION public.funnel_reached(paths TEXT[], steps TEXT[])
RETURNS INT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  reached INT := 0;
  n INT := cardinality(steps);
  p TEXT;
BEGIN
  IF n = 0 THEN RETURN 0; END IF;
  FOREACH p IN ARRAY paths LOOP
    IF reached < n AND p LIKE steps[reached + 1] THEN reached := reached + 1; END IF;
  END LOOP;
  RETURN reached;
END
$$;

CREATE OR REPLACE FUNCTION public.goals_report(
  p_domain TEXT,
  p_from TIMESTAMPTZ,
  p_to TIMESTAMPTZ,
  p_goals TEXT[] DEFAULT '{}',
  p_funnel TEXT[] DEFAULT '{}'
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
WITH
-- Tracked page views of the period as comparablePath(`/${pathOf(page)}`), as in pages_report.
v AS (
  SELECT pv.id, pv.created_at, pv.client_session_id AS sid,
    lower(regexp_replace(regexp_replace(regexp_replace(
      '/' || regexp_replace(split_part(split_part(regexp_replace(pv.page, '^[a-z][a-z0-9+.-]*://[^/?#]*', '', 'i'), '?', 1), '#', 1), '^/+', ''),
      '/{2,}', '/', 'g'), '(.)/$', '\1'), '\*{2,}', '*', 'g')) AS raw
  FROM page_views pv
  WHERE pv.domain = p_domain
    AND pv.client_session_id IS NOT NULL
    AND (p_from IS NULL OR pv.created_at >= p_from)
    AND (p_to IS NULL OR pv.created_at < p_to)
),
p AS (SELECT id, created_at, sid, lower(COALESCE(decode_uri_component(raw), raw)) AS path FROM v),
-- goalStats: sessions with a matching page view, and matching page views.
g AS (
  SELECT i, COUNT(DISTINCT p.sid) AS uniques, COUNT(p.sid) AS total
  FROM generate_subscripts(p_goals, 1) AS i
  LEFT JOIN p ON p.path LIKE p_goals[i]
  GROUP BY i
),
-- funnelStats: how far each session got.
walked AS (
  SELECT funnel_reached(array_agg(path ORDER BY created_at, id::text COLLATE "C"), p_funnel) AS reached
  FROM p
  WHERE cardinality(p_funnel) > 0
  GROUP BY sid
)
SELECT jsonb_build_object(
  'sessions', (SELECT COUNT(DISTINCT sid) FROM v),
  'goals', COALESCE((SELECT jsonb_agg(jsonb_build_object('uniques', uniques, 'total', total) ORDER BY i) FROM g), '[]'::jsonb),
  'funnel', COALESCE((
    SELECT jsonb_agg((SELECT COUNT(*) FROM walked WHERE reached >= k) ORDER BY k)
    FROM generate_series(1, cardinality(p_funnel)) AS k
  ), '[]'::jsonb)
);
$$;

GRANT EXECUTE ON FUNCTION public.goals_report(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT[], TEXT[]) TO authenticated;
