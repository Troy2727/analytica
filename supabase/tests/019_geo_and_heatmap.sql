-- Seed-and-assert checks for 019. Run after the migration, as a superuser:
--   npx -y supabase db query --remote --yes -f supabase/tests/019_geo_and_heatmap.sql
-- Everything runs in one DO block that always ends in RAISE EXCEPTION, so the
-- result is reported and every seeded row is rolled back. "019 OK" means all
-- checks passed; "019 FAIL" lists the ones that did not.
DO $$
DECLARE
  a UUID := gen_random_uuid();   -- owner of a.test
  b UUID := gen_random_uuid();   -- a stranger
  dom TEXT := '019-test-' || gen_random_uuid() || '.test';
  fails TEXT := '';
  n BIGINT;
  r RECORD;
BEGIN
  INSERT INTO users (id, email) VALUES (a, a || '@019.test'), (b, b || '@019.test');
  INSERT INTO websites (name, user_id, timezone) VALUES (dom, a, 'America/New_York');

  -- Monday 2026-11-30, 14:00-18:00 UTC = 09:00-13:00 New York (EST, UTC-5).
  INSERT INTO page_views (domain, created_at, country, country_code, client_session_id) VALUES
    (dom, '2026-11-30 15:05Z', 'United States', 'US', 's1'),
    (dom, '2026-11-30 15:10Z', 'United States', 'US', 's1'),
    (dom, '2026-11-30 15:20Z', 'United States', 'US', 's2'),
    (dom, '2026-11-30 16:00Z', 'Germany',       'DE', NULL),
    (dom, '2026-11-30 16:30Z', 'Narnia',        NULL, 's3'),
    (dom, '2026-11-30 14:00Z', 'Spain',         'ES', 's4'),   -- first row: sets the span start
    (dom, '2026-11-30 19:00Z', 'Spain',         'ES', 's5');   -- outside the range below

  -- country_code format
  BEGIN
    INSERT INTO page_views (domain, country_code) VALUES (dom, 'us');
    fails := fails || ' lowercase code accepted;';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- timezone validation
  BEGIN
    UPDATE websites SET timezone = 'Mars/Olympus' WHERE name = dom;
    fails := fails || ' invalid timezone accepted;';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- as the owner
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  SELECT views, sessions INTO r FROM visitor_countries(dom, '2026-11-30 14:00Z', '2026-11-30 18:00Z') WHERE country_code = 'US';
  IF r.views IS DISTINCT FROM 3 OR r.sessions IS DISTINCT FROM 2 THEN
    fails := fails || format(' US views/sessions %s/%s, want 3/2;', r.views, r.sessions);
  END IF;
  SELECT views, sessions INTO r FROM visitor_countries(dom, '2026-11-30 14:00Z', '2026-11-30 18:00Z') WHERE country_code = 'DE';
  IF r.sessions IS DISTINCT FROM 1 THEN
    fails := fails || format(' null session id counted as %s sessions, want 1;', r.sessions);
  END IF;
  SELECT views INTO r FROM visitor_countries(dom, '2026-11-30 14:00Z', '2026-11-30 18:00Z') WHERE country_code IS NULL AND country = 'Narnia';
  IF r.views IS DISTINCT FROM 1 THEN
    fails := fails || ' uncoded row not returned by name;';
  END IF;
  SELECT COALESCE(SUM(views), 0) INTO n FROM visitor_countries(dom, '2026-11-30 14:00Z', '2026-11-30 18:00Z');
  IF n <> 6 THEN fails := fails || format(' range total %s, want 6;', n); END IF;

  SELECT COUNT(*) INTO n FROM traffic_heatmap(dom, '2026-11-30 14:00Z', '2026-11-30 18:00Z');
  IF n <> 168 THEN fails := fails || format(' heatmap has %s rows, want 168;', n); END IF;
  -- 15:xx UTC = Monday 10:00 New York
  SELECT views, sessions INTO r FROM traffic_heatmap(dom, '2026-11-30 14:00Z', '2026-11-30 18:00Z') WHERE dow = 1 AND hour = 10;
  IF r.views IS DISTINCT FROM 3 OR r.sessions IS DISTINCT FROM 2 THEN
    fails := fails || format(' Mon 10:00 = %s/%s, want 3/2;', r.views, r.sessions);
  END IF;
  -- 17:00 UTC (Mon 12:00 local) occurred with no traffic: zero, not no-data
  SELECT views INTO r FROM traffic_heatmap(dom, '2026-11-30 14:00Z', '2026-11-30 18:00Z') WHERE dow = 1 AND hour = 12;
  IF r.views IS DISTINCT FROM 0 THEN fails := fails || format(' Mon 12:00 = %s, want 0;', r.views); END IF;
  -- 18:00 UTC is the exclusive end: Mon 13:00 local has not occurred
  SELECT views INTO r FROM traffic_heatmap(dom, '2026-11-30 14:00Z', '2026-11-30 18:00Z') WHERE dow = 1 AND hour = 13;
  IF r.views IS NOT NULL THEN fails := fails || format(' Mon 13:00 = %s, want NULL;', r.views); END IF;
  -- a slot outside the span is no-data
  SELECT views INTO r FROM traffic_heatmap(dom, '2026-11-30 14:00Z', '2026-11-30 18:00Z') WHERE dow = 3 AND hour = 10;
  IF r.views IS NOT NULL THEN fails := fails || ' Wed 10:00 not NULL;'; END IF;

  -- as a stranger: RLS hides another owner's rows
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COUNT(*) INTO n FROM visitor_countries(dom, '2026-11-30 00:00Z', '2026-12-01 00:00Z');
  IF n <> 0 THEN fails := fails || format(' stranger sees %s country rows;', n); END IF;
  SELECT COUNT(*) INTO n FROM traffic_heatmap(dom, '2026-11-30 00:00Z', '2026-12-01 00:00Z') WHERE views > 0;
  IF n <> 0 THEN fails := fails || ' stranger sees heatmap traffic;'; END IF;

  -- anon cannot call either function
  RESET ROLE;
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM visitor_countries(dom, '2026-11-30 00:00Z', '2026-12-01 00:00Z');
    fails := fails || ' anon can call visitor_countries;';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM traffic_heatmap(dom, '2026-11-30 00:00Z', '2026-12-01 00:00Z');
    fails := fails || ' anon can call traffic_heatmap;';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;

  -- the demo website's timezone is fixed; other websites' are not
  IF EXISTS (SELECT 1 FROM websites w JOIN users u ON u.id = w.user_id
             WHERE w.name = 'analytica-phi.vercel.app' AND u.email = 'demo@example.com') THEN
    BEGIN
      UPDATE websites w SET timezone = 'Europe/Paris' FROM users u
      WHERE u.id = w.user_id AND w.name = 'analytica-phi.vercel.app' AND u.email = 'demo@example.com';
      fails := fails || ' demo timezone changed;';
    EXCEPTION WHEN raise_exception THEN NULL; END;
  ELSE
    fails := fails || ' (demo website absent: demo-timezone check skipped);';
  END IF;
  UPDATE websites SET timezone = 'Europe/Paris' WHERE name = dom;

  IF fails = '' OR fails = ' (demo website absent: demo-timezone check skipped);' THEN
    RAISE EXCEPTION '019 OK%', fails;
  END IF;
  RAISE EXCEPTION '019 FAIL:%', fails;
END $$;
