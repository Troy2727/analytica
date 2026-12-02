-- Seed-and-assert checks for 020. Run after the migration, as a superuser:
--   npx -y supabase db query --remote --yes -f supabase/tests/020_scheduled_reports.sql
-- Everything runs in one DO block that always ends in RAISE EXCEPTION, so the
-- result is reported and every seeded row is rolled back. "020 OK" means all
-- checks passed; "020 FAIL" lists the ones that did not.
DO $$
DECLARE
  a UUID := gen_random_uuid();   -- owner
  b UUID := gen_random_uuid();   -- a stranger
  dom TEXT := '020-test-' || gen_random_uuid() || '.test';
  site UUID;
  rep UUID;
  run1 UUID;
  run2 UUID;
  att SMALLINT;
  fails TEXT := '';
  n BIGINT;
  j JSONB;
  r RECORD;
BEGIN
  INSERT INTO users (id, email) VALUES (a, a || '@020.test'), (b, b || '@020.test');
  INSERT INTO websites (name, user_id) VALUES (dom, a) RETURNING id INTO site;

  -- shape and timezone checks
  BEGIN
    INSERT INTO scheduled_reports (website_id, frequency, send_hour, weekday, timezone, next_run_at)
    VALUES (site, 'daily', 9, 1, 'UTC', NOW());
    fails := fails || ' daily with a weekday accepted;';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO scheduled_reports (website_id, frequency, send_hour, timezone, next_run_at)
    VALUES (site, 'daily', 9, 'Mars/Olympus', NOW());
    fails := fails || ' invalid timezone accepted;';
  EXCEPTION WHEN check_violation THEN NULL; END;

  INSERT INTO scheduled_reports (website_id, frequency, send_hour, weekday, timezone, next_run_at)
  VALUES (site, 'weekly', 8, 1, 'Europe/Berlin', '2026-11-30 07:00Z') RETURNING id INTO rep;

  -- recipients: address shape and the owner/external shape
  INSERT INTO scheduled_report_recipients (report_id, kind, user_id) VALUES (rep, 'owner', a);
  INSERT INTO scheduled_report_recipients (report_id, kind, email) VALUES (rep, 'external', 'x@020.test');
  BEGIN
    INSERT INTO scheduled_report_recipients (report_id, kind, email) VALUES (rep, 'external', 'X@020.test');
    fails := fails || ' upper-case address accepted;';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO scheduled_report_recipients (report_id, kind, email) VALUES (rep, 'external', E'a@020.test\nbcc: z@x.com');
    fails := fails || ' header-injection address accepted;';
  EXCEPTION WHEN check_violation THEN NULL; END;
  SELECT COUNT(*) INTO n FROM scheduled_report_recipients WHERE report_id = rep AND token ~ '^[0-9a-f]{64}$';
  IF n <> 2 THEN fails := fails || format(' %s tokens are 64 hex, want 2;', n); END IF;

  -- claim: one run per slot, next_run_at advances, a second claim gets NULL
  run1 := start_report_run(rep, '2026-11-30T08', 'schedule', '2026-11-30 07:00Z', '2026-11-23 07:00Z', '2026-11-30 07:00Z', '2026-12-07 07:00Z', 3::SMALLINT);
  run2 := start_report_run(rep, '2026-11-30T08', 'schedule', '2026-11-30 07:00Z', '2026-11-23 07:00Z', '2026-11-30 07:00Z', '2026-12-07 07:00Z', 3::SMALLINT);
  IF run1 IS NULL THEN fails := fails || ' first claim returned NULL;'; END IF;
  IF run2 IS NOT NULL THEN fails := fails || ' second claim of the same slot succeeded;'; END IF;
  IF (SELECT next_run_at FROM scheduled_reports WHERE id = rep) <> '2026-12-07 07:00Z' THEN
    fails := fails || ' next_run_at not advanced;';
  END IF;

  -- retry claim: only when retrying and due, once
  UPDATE scheduled_report_runs SET status = 'retrying', next_attempt_at = NOW() + INTERVAL '1 hour' WHERE id = run1;
  IF claim_report_retry(run1) IS NOT NULL THEN fails := fails || ' retry claimed before it was due;'; END IF;
  UPDATE scheduled_report_runs SET next_attempt_at = NOW() - INTERVAL '1 second' WHERE id = run1;
  att := claim_report_retry(run1);
  IF att IS DISTINCT FROM 2 THEN fails := fails || format(' retry attempt %s, want 2;', att); END IF;
  IF claim_report_retry(run1) IS NOT NULL THEN fails := fails || ' retry claimed twice;'; END IF;

  -- aggregates
  INSERT INTO page_views (domain, created_at, page, country, client_session_id) VALUES
    (dom, '2026-11-24 10:00Z', 'https://' || dom || '/pricing?x=1', 'Spain', 's1'),
    (dom, '2026-11-24 10:05Z', '/pricing#top', 'Spain', 's1'),
    (dom, '2026-11-25 10:00Z', '/', 'Germany', NULL),
    (dom, '2026-11-18 10:00Z', '/', 'Germany', 's9');   -- previous period
  INSERT INTO visits (event, created_at, source, website_id) VALUES
    ('session_start', '2026-11-24 10:00Z', 'google.com', dom),
    ('session_start', '2026-11-25 10:00Z', NULL, dom);
  j := report_period_summary(dom, '2026-11-23 07:00Z', '2026-11-30 07:00Z', '2026-11-16 07:00Z', '2026-11-23 07:00Z');
  IF (j->>'views')::INT <> 3 OR (j->>'prev_views')::INT <> 1 THEN
    fails := fails || format(' views %s/%s, want 3/1;', j->>'views', j->>'prev_views');
  END IF;
  IF (j->>'visitors')::INT <> 2 THEN fails := fails || format(' visitors %s, want 2;', j->>'visitors'); END IF;
  IF j->'top_pages'->0->>'label' <> '/pricing' OR (j->'top_pages'->0->>'count')::INT <> 2 THEN
    fails := fails || format(' top page %s, want /pricing x2;', j->'top_pages'->0);
  END IF;
  IF NOT (j->'top_sources') @> '[{"label": "Direct Traffic", "count": 1}]'::jsonb THEN
    fails := fails || ' null source not counted as Direct Traffic;';
  END IF;

  INSERT INTO uptime_checks (domain, checked_at, ok) VALUES (dom, '2026-11-24 10:00Z', TRUE), (dom, '2026-11-24 10:05Z', FALSE);
  INSERT INTO uptime_events (domain, status, message, created_at) VALUES
    (dom, 'down', 'down', '2026-11-24 10:05Z'), (dom, 'up', 'up', '2026-11-24 10:20Z');
  SELECT * INTO r FROM report_uptime(dom, '2026-11-23 07:00Z', '2026-11-30 07:00Z');
  IF r.total <> 2 OR r.up <> 1 THEN fails := fails || format(' uptime %s/%s, want 1/2;', r.up, r.total); END IF;
  SELECT * INTO r FROM report_incidents(dom, '2026-11-23 07:00Z', '2026-11-30 07:00Z');
  IF r.recovered_at IS DISTINCT FROM '2026-11-24 10:20Z'::TIMESTAMPTZ OR r.total <> 1 THEN
    fails := fails || ' incident recovery not found;';
  END IF;

  -- as the owner: reads work, the token column and the functions do not
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COUNT(*) INTO n FROM scheduled_reports WHERE id = rep;
  IF n <> 1 THEN fails := fails || ' owner cannot read the report;'; END IF;
  SELECT COUNT(*) INTO n FROM scheduled_report_recipients WHERE report_id = rep;
  IF n <> 2 THEN fails := fails || format(' owner reads %s recipients, want 2;', n); END IF;
  BEGIN
    PERFORM token FROM scheduled_report_recipients LIMIT 1;
    fails := fails || ' token column readable by authenticated;';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE scheduled_reports SET enabled = FALSE WHERE id = rep;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN fails := fails || ' owner wrote through the browser role;'; END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM report_period_summary(dom, NOW(), NOW(), NOW(), NOW());
    fails := fails || ' authenticated can call report_period_summary;';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;

  -- as a stranger: nothing visible
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT (SELECT COUNT(*) FROM scheduled_reports WHERE id = rep)
       + (SELECT COUNT(*) FROM scheduled_report_recipients WHERE report_id = rep)
       + (SELECT COUNT(*) FROM scheduled_report_runs WHERE report_id = rep) INTO n;
  IF n <> 0 THEN fails := fails || format(' stranger sees %s rows;', n); END IF;
  RESET ROLE;

  -- anon: nothing at all
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM 1 FROM scheduled_reports LIMIT 1;
    fails := fails || ' anon can read scheduled_reports;';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;

  -- the demo account cannot create a report
  IF EXISTS (SELECT 1 FROM users WHERE email = 'demo@example.com') THEN
    BEGIN
      INSERT INTO scheduled_reports (website_id, frequency, send_hour, timezone, next_run_at)
      SELECT w.id, 'daily', 9, 'UTC', NOW() FROM websites w JOIN users u ON u.id = w.user_id
      WHERE u.email = 'demo@example.com' LIMIT 1;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n > 0 THEN fails := fails || ' demo account created a report;'; END IF;
    EXCEPTION WHEN raise_exception THEN NULL; END;
  ELSE
    fails := fails || ' (demo account not present, trigger not exercised);';
  END IF;

  IF fails = '' THEN RAISE EXCEPTION '020 OK'; END IF;
  RAISE EXCEPTION '020 FAIL:%', fails;
END $$;
