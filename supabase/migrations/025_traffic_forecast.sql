-- Expected traffic: page views per UTC hour, the input for the normal-range
-- band on the General tab and the "traffic below normal" alert (both computed
-- in lib/traffic-forecast.ts). No new tables. Hours without views are omitted;
-- the caller fills them with 0. At most 36 days (864 rows), under the API's
-- 1000-row limit. SECURITY INVOKER: the owner-only RLS on page_views applies.
CREATE FUNCTION hourly_page_views(p_domain TEXT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS TABLE (hour TIMESTAMPTZ, views BIGINT)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from OR p_to - p_from > INTERVAL '36 days' THEN
    RAISE EXCEPTION 'hourly_page_views: range must be under 36 days' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT date_trunc('hour', pv.created_at, 'UTC'), COUNT(*)
    FROM page_views pv
    WHERE pv.domain = p_domain AND pv.created_at >= p_from AND pv.created_at < p_to
    GROUP BY 1 ORDER BY 1;
END
$$;
REVOKE ALL ON FUNCTION hourly_page_views(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION hourly_page_views(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated, service_role;
