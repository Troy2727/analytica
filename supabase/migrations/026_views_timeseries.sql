-- 026: page views and visitors per hour or per day, for the read-only API's
-- `timeseries` resource (Grafana's Infinity data source and other chart tools).
-- Buckets are UTC and a bucket with no traffic is 0, so a chart shows a quiet
-- hour as zero instead of drawing a line across it. Visitors are counted per
-- bucket with the same rule as report_period_summary (020).
-- Re-runnable: CREATE OR REPLACE.
CREATE OR REPLACE FUNCTION views_timeseries(p_domain TEXT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ, p_bucket TEXT)
RETURNS TABLE (bucket TIMESTAMPTZ, views BIGINT, visitors BIGINT)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public
AS $$
BEGIN
  IF p_bucket IS NULL OR p_bucket NOT IN ('hour', 'day') THEN
    RAISE EXCEPTION 'p_bucket must be hour or day, not %', p_bucket USING ERRCODE = '22023';
  END IF;
  -- Column aliases (slot_at, n, v) differ from the OUT names above on purpose:
  -- in PL/pgSQL those names are variables and would clash inside the query.
  RETURN QUERY
  WITH slots AS (
    SELECT g AS slot_at
    FROM generate_series(date_trunc(p_bucket, p_from, 'UTC'), p_to - INTERVAL '1 microsecond',
                         ('1 ' || p_bucket)::INTERVAL) AS g
  ), counts AS (
    SELECT date_trunc(p_bucket, pv.created_at, 'UTC') AS slot_at,
           COUNT(*) AS n,
           COUNT(DISTINCT pv.client_session_id) + COUNT(*) FILTER (WHERE pv.client_session_id IS NULL) AS v
    FROM page_views pv
    WHERE pv.domain = p_domain AND pv.created_at >= p_from AND pv.created_at < p_to
    GROUP BY 1
  )
  SELECT s.slot_at, COALESCE(c.n, 0)::BIGINT, COALESCE(c.v, 0)::BIGINT
  FROM slots s LEFT JOIN counts c ON c.slot_at = s.slot_at
  ORDER BY s.slot_at;
END;
$$;

REVOKE ALL ON FUNCTION views_timeseries(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION views_timeseries(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO service_role;
