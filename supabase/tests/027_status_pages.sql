-- Seed-and-assert checks for 027. Run after the migration, as a superuser:
--   npx -y supabase db query --remote --yes -f supabase/tests/027_status_pages.sql
-- Everything runs in one DO block that always ends in RAISE EXCEPTION, so the
-- result is reported and every seeded row is rolled back. "027 OK" means all
-- checks passed; "027 FAIL" lists the ones that did not.
DO $$
DECLARE
  a UUID := gen_random_uuid();
  b UUID := gen_random_uuid();
  dom TEXT := '027-test-' || gen_random_uuid() || '.test';
  site UUID;
  fails TEXT := '';
  n BIGINT;
  r RECORD;
  t TEXT;
BEGIN
  INSERT INTO users (id, email) VALUES (a, a || '@027.test'), (b, b || '@027.test');
  INSERT INTO websites (name, user_id) VALUES (dom, a) RETURNING id INTO site;
  INSERT INTO uptime_checks (domain, checked_at, ok) VALUES
    (dom, '2026-11-20 00:00:00+00', true),
    (dom, '2026-11-20 12:00:00+00', false),
    (dom, '2026-11-20 23:59:59+00', true),
    (dom, '2026-11-21 00:00:00+00', true),   -- next UTC day
    (dom, '2026-11-18 10:00:00+00', false),  -- before p_since below
    ('other-' || dom, '2026-11-20 06:00:00+00', true);

  -- R1 one row per UTC day from p_since, failures counted
  PERFORM rollup_uptime_days('2026-11-19');
  SELECT * INTO r FROM uptime_days WHERE domain = dom AND day = '2026-11-20';
  IF r.checks IS DISTINCT FROM 3 OR r.failures IS DISTINCT FROM 1 THEN
    fails := fails || format(' R1 Nov 20 %s/%s, want 3/1;', r.checks, r.failures);
  END IF;
  SELECT COUNT(*) INTO n FROM uptime_days WHERE domain = dom;
  IF n <> 2 THEN fails := fails || format(' R1 days %s, want 2;', n); END IF;

  -- R2 rerunning recounts instead of adding
  INSERT INTO uptime_checks (domain, checked_at, ok) VALUES (dom, '2026-11-21 05:00:00+00', false);
  PERFORM rollup_uptime_days('2026-11-19');
  SELECT * INTO r FROM uptime_days WHERE domain = dom AND day = '2026-11-21';
  IF r.checks IS DISTINCT FROM 2 OR r.failures IS DISTINCT FROM 1 THEN
    fails := fails || format(' R2 Nov 21 %s/%s, want 2/1;', r.checks, r.failures);
  END IF;
  SELECT checks INTO n FROM uptime_days WHERE domain = dom AND day = '2026-11-20';
  IF n <> 3 THEN fails := fails || format(' R2 Nov 20 recounted to %s, want 3;', n); END IF;

  -- S1 the owner creates a link by website id; the token is 64 hex
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  INSERT INTO status_pages (website_id) VALUES (site);
  SELECT token INTO t FROM status_pages WHERE website_id = site;
  IF t IS NULL OR t !~ '^[0-9a-f]{64}$' THEN fails := fails || format(' S1 token %s;', t); END IF;
  SELECT COUNT(*) INTO n FROM uptime_days WHERE domain = dom;
  IF n <> 2 THEN fails := fails || format(' S1 owner sees %s days, want 2;', n); END IF;

  -- S2 the owner can't choose the token
  BEGIN
    UPDATE status_pages SET token = repeat('a', 64) WHERE website_id = site;
    fails := fails || ' S2 owner updated the token;';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- S3 the owner can't run the rollup or write days
  BEGIN
    PERFORM rollup_uptime_days('2026-11-19');
    fails := fails || ' S3 owner ran the rollup;';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO uptime_days (domain, day, checks, failures) VALUES (dom, '2026-11-22', 1, 0);
    fails := fails || ' S3 owner wrote a day;';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  -- S4 a stranger sees neither the link nor the days, and can't add a link
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COUNT(*) INTO n FROM status_pages WHERE website_id = site;
  IF n <> 0 THEN fails := fails || ' S4 stranger sees the link;'; END IF;
  SELECT COUNT(*) INTO n FROM uptime_days WHERE domain = dom;
  IF n <> 0 THEN fails := fails || ' S4 stranger sees days;'; END IF;
  BEGIN
    INSERT INTO status_pages (website_id) VALUES (site);
    fails := fails || ' S4 stranger added a link;';
  EXCEPTION WHEN insufficient_privilege OR unique_violation THEN NULL;
  END;
  RESET ROLE;

  -- S5 anon reads nothing
  SET LOCAL ROLE anon;
  BEGIN
    SELECT COUNT(*) INTO n FROM status_pages;
    fails := fails || ' S5 anon read status_pages;';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;

  -- S6 deleting the website removes its link
  DELETE FROM websites WHERE id = site;
  SELECT COUNT(*) INTO n FROM status_pages WHERE website_id = site;
  IF n <> 0 THEN fails := fails || ' S6 link outlived the website;'; END IF;

  IF fails = '' THEN RAISE EXCEPTION '027 OK'; END IF;
  RAISE EXCEPTION '027 FAIL:%', fails;
END $$;
