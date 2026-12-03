-- Seed-and-assert checks for 022. Run after the migration, as a superuser:
--   npx -y supabase db query --remote --yes -f supabase/tests/022_markers.sql
-- Everything runs in one DO block that always ends in RAISE EXCEPTION, so the
-- result is reported and every seeded row is rolled back. "022 OK" means all
-- checks passed; "022 FAIL" lists the ones that did not.
DO $$
DECLARE
  a UUID := gen_random_uuid();   -- owner
  b UUID := gen_random_uuid();   -- a stranger
  dom TEXT := '022-test-' || gen_random_uuid() || '.test';
  fails TEXT := '';
  n BIGINT;
BEGIN
  INSERT INTO users (id, email) VALUES (a, a || '@022.test'), (b, b || '@022.test');
  INSERT INTO websites (name, user_id) VALUES (dom, a);
  -- As the service role (the API route): source 'api' is allowed.
  INSERT INTO markers (domain, label, kind, source, link) VALUES (dom, 'v1.2 deployed', 'deploy', 'api', 'https://example.test/c/1');

  -- M1: CHECKs reject a bad kind, an empty label, a long label and a non-http link.
  BEGIN INSERT INTO markers (domain, label, kind) VALUES (dom, 'x', 'party'); fails := fails || ' M1 kind;'; EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN INSERT INTO markers (domain, label) VALUES (dom, ''); fails := fails || ' M1 empty label;'; EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN INSERT INTO markers (domain, label) VALUES (dom, repeat('a', 121)); fails := fails || ' M1 long label;'; EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN INSERT INTO markers (domain, label, link) VALUES (dom, 'x', 'javascript:alert(1)'); fails := fails || ' M1 link;'; EXCEPTION WHEN check_violation THEN NULL; END;

  -- M2: the owner reads, adds (manual only) and deletes.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COUNT(*) INTO n FROM markers WHERE domain = dom;
  IF n <> 1 THEN fails := fails || format(' M2 owner sees %s, want 1;', n); END IF;
  INSERT INTO markers (domain, label, kind) VALUES (dom, 'Spring sale', 'campaign');
  BEGIN
    INSERT INTO markers (domain, label, source) VALUES (dom, 'fake api', 'api');
    fails := fails || ' M2 owner inserted source api;';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  DELETE FROM markers WHERE domain = dom AND label = 'Spring sale';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN fails := fails || ' M2 owner delete;'; END IF;

  -- M3: a stranger sees nothing, can't add to or delete from someone else's site.
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT COUNT(*) INTO n FROM markers WHERE domain = dom;
  IF n <> 0 THEN fails := fails || ' M3 stranger reads;'; END IF;
  BEGIN
    INSERT INTO markers (domain, label) VALUES (dom, 'not mine');
    fails := fails || ' M3 stranger inserted;';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  DELETE FROM markers WHERE domain = dom;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN fails := fails || ' M3 stranger deleted;'; END IF;

  -- M4: anon sees nothing.
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  SELECT COUNT(*) INTO n FROM markers WHERE domain = dom;
  IF n <> 0 THEN fails := fails || ' M4 anon reads;'; END IF;
  RESET ROLE;

  IF fails = '' THEN RAISE EXCEPTION '022 OK'; ELSE RAISE EXCEPTION '022 FAIL:%', fails; END IF;
END $$;
