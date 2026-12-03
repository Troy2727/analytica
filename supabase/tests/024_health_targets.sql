-- Seed-and-assert checks for 024. Run after the migration, as a superuser:
--   npx -y supabase db query --remote --yes -f supabase/tests/024_health_targets.sql
-- One DO block that always ends in RAISE EXCEPTION, so every seeded row is
-- rolled back. "024 OK" means all checks passed; "024 FAIL" lists the rest.
DO $$
DECLARE
  a UUID := gen_random_uuid();   -- owner
  b UUID := gen_random_uuid();   -- a stranger
  dom TEXT := '024-test-' || gen_random_uuid() || '.test';
  t0 TIMESTAMPTZ := date_trunc('hour', NOW()) - INTERVAL '3 hours';
  fails TEXT := '';
  g BIGINT;
  n BIGINT;
  buckets INT;
BEGIN
  INSERT INTO users (id, email) VALUES (a, a || '@024.test'), (b, b || '@024.test');
  INSERT INTO websites (name, user_id) VALUES (dom, a);

  -- uptime: hour 1 has 3 ok + 1 failed, hour 2 has 2 ok
  INSERT INTO uptime_checks (domain, checked_at, ok) VALUES
    (dom, t0 + INTERVAL '5 minutes', TRUE), (dom, t0 + INTERVAL '10 minutes', TRUE),
    (dom, t0 + INTERVAL '15 minutes', TRUE), (dom, t0 + INTERVAL '20 minutes', FALSE),
    (dom, t0 + INTERVAL '65 minutes', TRUE), (dom, t0 + INTERVAL '70 minutes', TRUE);
  -- fast_pages: 2500 is fast, 2501 is not, a row without LCP is ignored
  INSERT INTO web_vitals (domain, page, lcp_ms, cls, created_at) VALUES
    (dom, '/', 2500, NULL, t0 + INTERVAL '1 minute'),
    (dom, '/', 2501, NULL, t0 + INTERVAL '2 minutes'),
    (dom, '/', 900, NULL, t0 + INTERVAL '61 minutes'),
    (dom, '/', NULL, 0.1, t0 + INTERVAL '3 minutes');
  -- error_free: s1 spans both hours with an error in hour 2; s2 clean; s3 has an error in hour 1; no-id rows ignored
  INSERT INTO page_views (domain, created_at, page, client_session_id) VALUES
    (dom, t0 + INTERVAL '1 minute', '/', 's1'), (dom, t0 + INTERVAL '62 minutes', '/', 's1'),
    (dom, t0 + INTERVAL '2 minutes', '/', 's2'),
    (dom, t0 + INTERVAL '3 minutes', '/', 's3'),
    (dom, t0 + INTERVAL '4 minutes', '/', NULL);
  INSERT INTO js_errors (domain, page, name, message, client_session_id, created_at) VALUES
    (dom, '/', 'TypeError', 'x', 's1', t0 + INTERVAL '63 minutes'),
    (dom, '/', 'TypeError', 'x', 's3', t0 + INTERVAL '5 minutes'),
    (dom, '/', 'TypeError', 'x', 's3', t0 + INTERVAL '6 minutes');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- H1: uptime buckets and totals
  SELECT good, total INTO g, n FROM health_series(dom, 'uptime', t0, t0 + INTERVAL '2 hours', 60) WHERE bucket = t0;
  IF g <> 3 OR n <> 4 THEN fails := fails || format(' H1 uptime hour1 %s/%s, want 3/4;', g, n); END IF;
  SELECT good, total INTO g, n FROM health_totals(dom, 'uptime', t0, t0 + INTERVAL '2 hours');
  IF g <> 5 OR n <> 6 THEN fails := fails || format(' H1 uptime totals %s/%s, want 5/6;', g, n); END IF;

  -- H2: fast pages threshold is inclusive at 2500 ms, rows without LCP don't count
  SELECT good, total INTO g, n FROM health_totals(dom, 'fast_pages', t0, t0 + INTERVAL '2 hours');
  IF g <> 2 OR n <> 3 THEN fails := fails || format(' H2 fast_pages %s/%s, want 2/3;', g, n); END IF;

  -- H3: error-free visits. Totals: s1, s2, s3 = 3 visits, s2 clean.
  SELECT good, total INTO g, n FROM health_totals(dom, 'error_free', t0, t0 + INTERVAL '2 hours');
  IF g <> 1 OR n <> 3 THEN fails := fails || format(' H3 error_free totals %s/%s, want 1/3;', g, n); END IF;
  -- Buckets: hour 1 has s1 (clean there), s2, s3 (bad) = 2/3; hour 2 has s1 (bad) = 0/1
  SELECT good, total INTO g, n FROM health_series(dom, 'error_free', t0, t0 + INTERVAL '2 hours', 60) WHERE bucket = t0;
  IF g <> 2 OR n <> 3 THEN fails := fails || format(' H3 error_free hour1 %s/%s, want 2/3;', g, n); END IF;
  SELECT good, total INTO g, n FROM health_series(dom, 'error_free', t0, t0 + INTERVAL '2 hours', 60) WHERE bucket = t0 + INTERVAL '1 hour';
  IF g <> 0 OR n <> 1 THEN fails := fails || format(' H3 error_free hour2 %s/%s, want 0/1;', g, n); END IF;

  -- H4: 5-minute buckets over 6 h is allowed (72); 2001 buckets is refused; unknown kind is refused
  SELECT COUNT(*) INTO buckets FROM health_series(dom, 'uptime', NOW() - INTERVAL '6 hours', NOW(), 5);
  IF buckets > 72 THEN fails := fails || format(' H4 %s buckets in 6 h;', buckets); END IF;
  BEGIN
    PERFORM health_series(dom, 'uptime', NOW() - INTERVAL '2001 minutes', NOW(), 1);
    fails := fails || ' H4 2001 buckets allowed;';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM health_totals(dom, 'nope', t0, NOW());
    fails := fails || ' H4 unknown kind allowed;';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;

  -- H5: owners create, update, delete; one target per kind; the range check holds
  INSERT INTO health_targets (domain, kind, target) VALUES (dom, 'uptime', 99.9);
  BEGIN
    INSERT INTO health_targets (domain, kind, target) VALUES (dom, 'uptime', 99);
    fails := fails || ' H5 second uptime target allowed;';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO health_targets (domain, kind, target) VALUES (dom, 'fast_pages', 100);
    fails := fails || ' H5 target 100 allowed;';
  EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE health_targets SET alerts_enabled = FALSE WHERE domain = dom AND kind = 'uptime';
  IF NOT EXISTS (SELECT 1 FROM health_targets WHERE domain = dom AND NOT alerts_enabled) THEN
    fails := fails || ' H5 owner update did nothing;';
  END IF;

  -- H6: nobody else can add targets to the demo site
  BEGIN
    INSERT INTO health_targets (domain, kind, target) VALUES ('analytica-phi.vercel.app', 'uptime', 90);
    fails := fails || ' H6 insert on demo site allowed;';
  EXCEPTION WHEN insufficient_privilege OR unique_violation THEN NULL; END;

  -- H7: a stranger sees no targets and no data
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COUNT(*) INTO n FROM health_targets WHERE domain = dom;
  IF n <> 0 THEN fails := fails || ' H7 stranger sees targets;'; END IF;
  SELECT total INTO n FROM health_totals(dom, 'uptime', t0, t0 + INTERVAL '2 hours');
  IF n <> 0 THEN fails := fails || ' H7 stranger sees uptime counts;'; END IF;
  DELETE FROM health_targets WHERE domain = dom;
  RESET ROLE;
  SELECT COUNT(*) INTO n FROM health_targets WHERE domain = dom;
  IF n <> 1 THEN fails := fails || ' H7 stranger deleted a target;'; END IF;

  -- H8: anon cannot call the functions; both run with invoker rights
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM health_totals(dom, 'uptime', t0, NOW());
    fails := fails || ' H8 anon can call health_totals;';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  SELECT COUNT(*) INTO n FROM pg_proc WHERE proname IN ('health_series', 'health_totals') AND prosecdef;
  IF n <> 0 THEN fails := fails || ' H8 a function is SECURITY DEFINER;'; END IF;

  -- H9: demo seeds exist; alert_events accepts budget_burn
  SELECT COUNT(*) INTO n FROM health_targets WHERE domain = 'analytica-phi.vercel.app';
  IF n <> 3 THEN fails := fails || format(' H9 demo has %s targets, want 3;', n); END IF;
  INSERT INTO alert_events (domain, kind, key, title, delivery) VALUES (dom, 'budget_burn', 'x:fast', 't', 'sent');

  IF fails = '' THEN RAISE EXCEPTION '024 OK'; END IF;
  RAISE EXCEPTION '024 FAIL:%', fails;
END $$;
