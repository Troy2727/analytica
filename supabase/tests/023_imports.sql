-- Seed-and-assert checks for 023. Run after the migration, as a superuser:
--   npx -y supabase db query --remote --yes -f supabase/tests/023_imports.sql
-- Everything runs in one DO block that always ends in RAISE EXCEPTION, so the
-- result is reported and every seeded row is rolled back. "023 OK" means all
-- checks passed; "023 FAIL" lists the ones that did not.
DO $$
DECLARE
  a UUID := gen_random_uuid();   -- owner
  b UUID := gen_random_uuid();   -- a stranger
  dom TEXT := '023-test-' || gen_random_uuid() || '.test';
  site UUID;
  imp_done UUID;
  imp_run UUID;
  fails TEXT := '';
  n BIGINT;
  s JSON;
BEGIN
  INSERT INTO users (id, email) VALUES (a, a || '@023.test'), (b, b || '@023.test');
  INSERT INTO websites (name, user_id) VALUES (dom, a) RETURNING id INTO site;

  -- As the service role (the API and the worker).
  INSERT INTO imports (website_id, domain, status, property_id, property_name, range_start, range_end, page_views)
    VALUES (site, dom, 'done', '123', 'Old site', '2024-01-01', '2024-01-03', 30) RETURNING id INTO imp_done;
  INSERT INTO import_tokens (import_id, refresh_token) VALUES (imp_done, 'secret-refresh');
  INSERT INTO imported_daily (import_id, domain, day, visitors, visits, page_views, bounces, duration_s) VALUES
    (imp_done, dom, '2024-01-01', 5, 6, 10, 3, 300),
    (imp_done, dom, '2024-01-02', 7, 8, 20, 4, 400);
  INSERT INTO imported_breakdown (import_id, domain, day, dimension, value, count) VALUES
    (imp_done, dom, '2024-01-01', 'page', '/', 6), (imp_done, dom, '2024-01-01', 'page', '/pricing', 4),
    (imp_done, dom, '2024-01-02', 'page', '/', 12), (imp_done, dom, '2024-01-02', 'page', '/blog', 8),
    (imp_done, dom, '2024-01-02', 'source', 'google.com', 8);
  INSERT INTO imports (website_id, domain, status, property_id) VALUES (site, dom, 'running', '456') RETURNING id INTO imp_run;

  -- I1: CHECKs reject a bad status, property id and dimension.
  BEGIN INSERT INTO imports (website_id, domain, status) VALUES (site, dom, 'paused'); fails := fails || ' I1 status;'; EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN UPDATE imports SET property_id = 'properties/1' WHERE id = imp_done; fails := fails || ' I1 property id;'; EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN INSERT INTO imported_breakdown (import_id, domain, day, dimension, value, count) VALUES (imp_done, dom, '2024-01-01', 'referrer', 'x', 1); fails := fails || ' I1 dimension;'; EXCEPTION WHEN check_violation THEN NULL; END;

  -- I2: one import in progress per website.
  BEGIN INSERT INTO imports (website_id, domain) VALUES (site, dom); fails := fails || ' I2 second active import;'; EXCEPTION WHEN unique_violation THEN NULL; END;

  -- I3: a later import can't take a day an earlier one holds (the worker's ON CONFLICT DO NOTHING).
  INSERT INTO imported_daily (import_id, domain, day, visits, page_views) VALUES
    (imp_run, dom, '2024-01-02', 99, 99), (imp_run, dom, '2024-01-03', 1, 2)
    ON CONFLICT (domain, day) DO NOTHING;
  SELECT page_views INTO n FROM imported_daily WHERE domain = dom AND day = '2024-01-02';
  IF n <> 20 THEN fails := fails || format(' I3 overlap overwrote (%s);', n); END IF;
  SELECT COUNT(*) INTO n FROM imported_daily WHERE import_id = imp_run;
  IF n <> 1 THEN fails := fails || format(' I3 free day kept %s, want 1;', n); END IF;

  -- I4: the owner reads imports and imported rows, never tokens; summary sums finished imports only.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COUNT(*) INTO n FROM imports WHERE domain = dom;
  IF n <> 2 THEN fails := fails || format(' I4 owner sees %s imports, want 2;', n); END IF;
  SELECT COUNT(*) INTO n FROM imported_breakdown WHERE domain = dom;
  IF n <> 5 THEN fails := fails || format(' I4 owner sees %s breakdown rows, want 5;', n); END IF;
  BEGIN
    SELECT COUNT(*) INTO n FROM import_tokens;
    IF n <> 0 THEN fails := fails || ' I4 owner reads tokens;'; END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  s := imported_summary(dom, NULL, NULL);
  IF json_array_length(s->'daily') <> 2 THEN fails := fails || format(' I4 summary days %s, want 2 (running import left out);', json_array_length(s->'daily')); END IF;
  IF (s->'lists'->'page'->0->>'value') <> '/' OR (s->'lists'->'page'->0->>'count')::INT <> 18 THEN fails := fails || ' I4 top page;'; END IF;
  IF json_array_length(s->'lists'->'page') <> 3 THEN fails := fails || ' I4 page list length;'; END IF;
  s := imported_summary(dom, '2024-01-02', '2024-01-03');
  IF json_array_length(s->'daily') <> 1 OR (s->'daily'->0->>'page_views')::INT <> 20 THEN fails := fails || ' I4 summary range;'; END IF;

  -- I5: the owner can't create or change imports directly (only the API can).
  BEGIN
    INSERT INTO imports (website_id, domain, status) VALUES (site, dom, 'done');
    fails := fails || ' I5 owner inserted an import;';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  UPDATE imports SET status = 'done' WHERE id = imp_run;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN fails := fails || ' I5 owner updated an import;'; END IF;
  BEGIN
    INSERT INTO imported_daily (import_id, domain, day) VALUES (imp_done, dom, '2023-12-31');
    fails := fails || ' I5 owner inserted a day;';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- I6: a stranger sees nothing and can't delete.
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COUNT(*) INTO n FROM imports WHERE domain = dom;
  IF n <> 0 THEN fails := fails || ' I6 stranger reads imports;'; END IF;
  SELECT COUNT(*) INTO n FROM imported_daily WHERE domain = dom;
  IF n <> 0 THEN fails := fails || ' I6 stranger reads days;'; END IF;
  s := imported_summary(dom, NULL, NULL);
  IF json_array_length(s->'daily') <> 0 THEN fails := fails || ' I6 stranger summary;'; END IF;
  DELETE FROM imports WHERE domain = dom;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN fails := fails || ' I6 stranger deleted;'; END IF;

  -- I7: anon sees nothing and can't call the summary.
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  SET LOCAL ROLE anon;
  SELECT COUNT(*) INTO n FROM imports WHERE domain = dom;
  IF n <> 0 THEN fails := fails || ' I7 anon reads;'; END IF;
  BEGIN
    PERFORM imported_summary(dom, NULL, NULL);
    fails := fails || ' I7 anon ran the summary;';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- I8: the owner deletes an import; its days, breakdown and tokens go with it.
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  DELETE FROM imports WHERE id = imp_done;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN fails := fails || ' I8 owner delete;'; END IF;
  RESET ROLE;
  SELECT (SELECT COUNT(*) FROM imported_daily WHERE import_id = imp_done)
       + (SELECT COUNT(*) FROM imported_breakdown WHERE import_id = imp_done)
       + (SELECT COUNT(*) FROM import_tokens WHERE import_id = imp_done) INTO n;
  IF n <> 0 THEN fails := fails || format(' I8 %s rows left after delete;', n); END IF;

  IF fails = '' THEN RAISE EXCEPTION '023 OK'; END IF;
  RAISE EXCEPTION '023 FAIL:%', fails;
END $$;
