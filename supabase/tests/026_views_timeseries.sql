-- Seed-and-assert checks for 026. Run after the migration, as a superuser:
--   npx -y supabase db query --remote --yes -f supabase/tests/026_views_timeseries.sql
-- Everything runs in one DO block that always ends in RAISE EXCEPTION, so the
-- result is reported and every seeded row is rolled back. "026 OK" means all
-- checks passed; "026 FAIL" lists the ones that did not.
DO $$
DECLARE
  dom TEXT := '026-test-' || gen_random_uuid() || '.test';
  fails TEXT := '';
  n BIGINT;
  r RECORD;
BEGIN
  INSERT INTO page_views (domain, page, created_at, client_session_id) VALUES
    (dom, '/', '2026-11-22 00:10:00+00', 's1'),
    (dom, '/a', '2026-11-22 00:50:00+00', 's1'),   -- same visitor, same hour
    (dom, '/', '2026-11-22 00:55:00+00', NULL),    -- no session id: counts as its own visitor
    (dom, '/', '2026-11-22 02:05:00+00', 's2'),    -- 01:00 stays empty
    (dom, '/', '2026-11-23 10:00:00+00', 's3'),
    (dom, '/', '2026-11-21 23:59:59+00', 's9'),    -- before the window
    ('other-' || dom, '/', '2026-11-22 00:20:00+00', 's1'); -- another site

  -- hourly: 00:00 to 02:59 is three buckets, the empty hour is 0
  SELECT COUNT(*) INTO n FROM views_timeseries(dom, '2026-11-22 00:00+00', '2026-11-22 03:00+00', 'hour');
  IF n <> 3 THEN fails := fails || format(' hour bucket count %s, want 3;', n); END IF;
  SELECT * INTO r FROM views_timeseries(dom, '2026-11-22 00:00+00', '2026-11-22 03:00+00', 'hour') ORDER BY bucket LIMIT 1;
  IF r.bucket <> '2026-11-22 00:00+00' OR r.views <> 3 OR r.visitors <> 2 THEN
    fails := fails || format(' first hour %s/%s/%s, want 00:00/3/2;', r.bucket, r.views, r.visitors);
  END IF;
  SELECT * INTO r FROM views_timeseries(dom, '2026-11-22 00:00+00', '2026-11-22 03:00+00', 'hour') ORDER BY bucket OFFSET 1 LIMIT 1;
  IF r.views <> 0 OR r.visitors <> 0 THEN fails := fails || ' empty hour is not 0;'; END IF;

  -- a window that starts mid-hour still starts its first bucket on the hour
  SELECT MIN(bucket) AS first INTO r FROM views_timeseries(dom, '2026-11-22 00:30+00', '2026-11-22 01:00+00', 'hour');
  IF r.first <> '2026-11-22 00:00+00' THEN fails := fails || format(' mid-hour window starts at %s;', r.first); END IF;
  SELECT SUM(views) INTO n FROM views_timeseries(dom, '2026-11-22 00:30+00', '2026-11-22 01:00+00', 'hour');
  IF n <> 2 THEN fails := fails || format(' mid-hour window counted %s views, want 2;', n); END IF;

  -- daily: two days, the earlier row and the other site are not counted
  SELECT COUNT(*), SUM(views) INTO r FROM views_timeseries(dom, '2026-11-22 00:00+00', '2026-11-24 00:00+00', 'day');
  IF r.count <> 2 OR r.sum <> 5 THEN fails := fails || format(' days %s with %s views, want 2 with 5;', r.count, r.sum); END IF;

  -- a bad bucket name is refused
  BEGIN
    PERFORM views_timeseries(dom, '2026-11-22 00:00+00', '2026-11-23 00:00+00', 'week');
    fails := fails || ' bucket "week" accepted;';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- only the service role may call it
  IF has_function_privilege('anon', 'views_timeseries(text, timestamptz, timestamptz, text)', 'EXECUTE') THEN
    fails := fails || ' anon can execute;';
  END IF;
  IF has_function_privilege('authenticated', 'views_timeseries(text, timestamptz, timestamptz, text)', 'EXECUTE') THEN
    fails := fails || ' authenticated can execute;';
  END IF;
  IF NOT has_function_privilege('service_role', 'views_timeseries(text, timestamptz, timestamptz, text)', 'EXECUTE') THEN
    fails := fails || ' service_role cannot execute;';
  END IF;

  IF fails = '' THEN RAISE EXCEPTION '026 OK'; END IF;
  RAISE EXCEPTION '026 FAIL:%', fails;
END $$;
