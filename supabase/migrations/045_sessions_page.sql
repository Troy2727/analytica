-- One page of the Sessions tab's list, picked in the database so the browser no
-- longer downloads every row of the period. sessions_page returns the ids of
-- one page of sessions, in the order sessionSummaries (lib/sessions.ts) sorts
-- them; the browser then reads only those sessions' rows and builds their
-- summaries as before. e2e/sessions-page-sql.spec.ts checks it against
-- sessionSummaries, matchPage and withoutSession on the same rows.
--
-- p_from / p_to: the period, [from, to); null for no bound.
-- p_query: matchPage's query, already trimmed; '' for every session.
-- Returns {total, matching, without, ids}: sessions in the period, those that
-- viewed a page whose path contains p_query (case-insensitive), page views
-- without a session, and the ids of matching sessions p_offset + 1 to
-- p_offset + p_limit, newest first.
--
-- SECURITY INVOKER: row-level security applies.

CREATE OR REPLACE FUNCTION public.sessions_page(
  p_domain TEXT,
  p_from TIMESTAMPTZ,
  p_to TIMESTAMPTZ,
  p_query TEXT DEFAULT '',
  p_limit INT DEFAULT 50,
  p_offset INT DEFAULT 0
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
WITH
-- The period's page views; sid is null for rows sent before session ids existed.
v AS (
  SELECT NULLIF(pv.client_session_id, '') AS sid, pv.created_at,
    COALESCE('/' || regexp_replace(split_part(split_part(regexp_replace(pv.page, '^[a-z][a-z0-9+.-]*://[^/?#]*', '', 'i'), '?', 1), '#', 1), '^/+', ''), '/') AS path
  FROM page_views pv
  WHERE pv.domain = p_domain
    AND (p_from IS NULL OR pv.created_at >= p_from)
    AND (p_to IS NULL OR pv.created_at < p_to)
),
-- Each session's start (to the millisecond, as the browser compares) and whether it matches.
s AS (
  SELECT sid, date_trunc('milliseconds', MIN(created_at)) AS started,
    bool_or(strpos(lower(path), lower(p_query)) > 0) AS hit
  FROM v
  WHERE sid IS NOT NULL
  GROUP BY sid
),
shown AS (
  SELECT sid, started
  FROM s
  WHERE hit
  ORDER BY started DESC, sid COLLATE "C" DESC
  LIMIT p_limit OFFSET p_offset
)
SELECT jsonb_build_object(
  'total', (SELECT COUNT(*) FROM s),
  'matching', (SELECT COUNT(*) FROM s WHERE hit),
  'without', (SELECT COUNT(*) FROM v WHERE sid IS NULL),
  'ids', COALESCE((SELECT jsonb_agg(sid ORDER BY started DESC, sid COLLATE "C" DESC) FROM shown), '[]'::jsonb)
);
$$;

GRANT EXECUTE ON FUNCTION public.sessions_page(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INT, INT) TO authenticated;
