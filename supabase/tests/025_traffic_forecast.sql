-- Seed-and-assert checks for 025. Run after the migration, as a superuser:
--   npx -y supabase db query --remote --yes -f supabase/tests/025_traffic_forecast.sql
-- Always ends in RAISE EXCEPTION, so seeded rows roll back. "025 OK" or "025 FAIL: ...".
DO $$
DECLARE
  a UUID := gen_random_uuid();
  b UUID := gen_random_uuid();
  dom TEXT := '025-test-' || gen_random_uuid() || '.test';
  t0 TIMESTAMPTZ := date_trunc('hour', NOW(), 'UTC') - INTERVAL '5 hours';
  fails TEXT := '';
  n BIGINT;
BEGIN
  INSERT INTO users (id, email) VALUES (a, a || '@025.test'), (b, b || '@025.test');
  INSERT INTO websites (name, user_id) VALUES (dom, a);
  INSERT INTO page_views (domain, created_at, page) VALUES
    (dom, t0, '/'), (dom, t0 + INTERVAL '59 minutes', '/'), (dom, t0 + INTERVAL '30 minutes', '/'),
    (dom, t0 + INTERVAL '2 hours 10 minutes', '/'),
    (dom, t0 - INTERVAL '1 minute', '/');  -- before the range

  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- F1: grouped by hour, empty hours omitted, range start inclusive
  SELECT COUNT(*) INTO n FROM hourly_page_views(dom, t0, t0 + INTERVAL '4 hours');
  IF n <> 2 THEN fails := fails || format(' F1 %s hours returned, want 2;', n); END IF;
  SELECT views INTO n FROM hourly_page_views(dom, t0, t0 + INTERVAL '4 hours') WHERE hour = t0;
  IF n <> 3 THEN fails := fails || format(' F1 first hour %s views, want 3;', n); END IF;

  -- F2: over 36 days is refused
  BEGIN
    PERFORM hourly_page_views(dom, NOW() - INTERVAL '37 days', NOW());
    fails := fails || ' F2 37 days allowed;';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- F3: a stranger gets nothing
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COUNT(*) INTO n FROM hourly_page_views(dom, t0, t0 + INTERVAL '4 hours');
  IF n <> 0 THEN fails := fails || ' F3 stranger sees traffic;'; END IF;

  -- F4: anon cannot call it; invoker rights
  RESET ROLE;
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM hourly_page_views(dom, t0, NOW());
    fails := fails || ' F4 anon can call hourly_page_views;';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  SELECT COUNT(*) INTO n FROM pg_proc WHERE proname = 'hourly_page_views' AND prosecdef;
  IF n <> 0 THEN fails := fails || ' F4 SECURITY DEFINER;'; END IF;

  IF fails = '' THEN RAISE EXCEPTION '025 OK'; END IF;
  RAISE EXCEPTION '025 FAIL:%', fails;
END $$;
