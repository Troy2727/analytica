-- Live visitors: one snapshot of who is on a site right now, for the Live now
-- panel on the Audience tab. No new tables, columns or policies: the function
-- only reads page_views. SECURITY INVOKER, so the owner-only RLS on page_views
-- (006) applies and a non-owner gets zeros and empty arrays.
--
-- visitors: distinct sessions with a page view in the last p_window_seconds
-- (rows without a session id count one each, as in 019).
-- feed: the newest page views of the last 60 minutes, without session ids.
CREATE OR REPLACE FUNCTION live_snapshot(p_domain TEXT, p_window_seconds INT DEFAULT 300, p_feed_limit INT DEFAULT 25)
RETURNS JSONB
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  WITH args AS (
    SELECT make_interval(secs => LEAST(GREATEST(COALESCE(p_window_seconds, 300), 60), 900)) AS win,
           LEAST(GREATEST(COALESCE(p_window_seconds, 300), 60), 900) AS win_s,
           LEAST(GREATEST(COALESCE(p_feed_limit, 25), 1), 50) AS lim
  ), recent AS (
    SELECT pv.* FROM page_views pv, args
    WHERE pv.domain = p_domain AND pv.created_at > NOW() - args.win
  ), countries AS (
    SELECT country_code,
           CASE WHEN country_code IS NULL THEN country END AS country,
           COUNT(*) AS views,
           COUNT(DISTINCT client_session_id) + COUNT(*) FILTER (WHERE client_session_id IS NULL) AS sessions
    FROM recent
    GROUP BY country_code, CASE WHEN country_code IS NULL THEN country END
  ), feed AS (
    SELECT pv.id, pv.created_at, pv.page, pv.city, pv.country, pv.country_code, pv.device_type, pv.browser_name
    FROM page_views pv, args
    WHERE pv.domain = p_domain AND pv.created_at > NOW() - INTERVAL '60 minutes'
    ORDER BY pv.created_at DESC, pv.id DESC
    LIMIT (SELECT lim FROM args)
  )
  SELECT jsonb_build_object(
    'now', NOW(),
    'window_seconds', (SELECT win_s FROM args),
    'visitors', (SELECT COUNT(DISTINCT client_session_id) + COUNT(*) FILTER (WHERE client_session_id IS NULL) FROM recent),
    'views', (SELECT COUNT(*) FROM recent),
    'countries', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.sessions DESC, c.views DESC) FROM countries c), '[]'::jsonb),
    'feed', COALESCE((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.created_at DESC, f.id DESC) FROM feed f), '[]'::jsonb)
  );
$$;
REVOKE ALL ON FUNCTION live_snapshot(TEXT, INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION live_snapshot(TEXT, INT, INT) TO authenticated, service_role;
