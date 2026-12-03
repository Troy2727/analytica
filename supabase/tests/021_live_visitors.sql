-- Seed-and-assert checks for 021. Run after the migration, as a superuser:
--   npx -y supabase db query --remote --yes -f supabase/tests/021_live_visitors.sql
-- Everything runs in one DO block that always ends in RAISE EXCEPTION, so the
-- result is reported and every seeded row is rolled back. "021 OK" means all
-- checks passed; "021 FAIL" lists the ones that did not. Seed times are
-- relative to now(), so the test never goes stale.
DO $$
DECLARE
  a UUID := gen_random_uuid();   -- owner
  b UUID := gen_random_uuid();   -- a stranger
  dom TEXT := '021-test-' || gen_random_uuid() || '.test';
  other TEXT := '021-other-' || gen_random_uuid() || '.test';
  fails TEXT := '';
  s JSONB;
  n BIGINT;
BEGIN
  INSERT INTO users (id, email) VALUES (a, a || '@021.test'), (b, b || '@021.test');
  INSERT INTO websites (name, user_id) VALUES (dom, a), (other, a);

  INSERT INTO page_views (domain, created_at, page, country, country_code, client_session_id) VALUES
    (dom, NOW() - INTERVAL '30 seconds',  'https://x.test/a?q=1', 'United States', 'US', 's1'),
    (dom, NOW() - INTERVAL '31 seconds',  'https://x.test/b',     'United States', 'US', 's1'),
    (dom, NOW() - INTERVAL '100 seconds', 'https://x.test/c',     'Germany',       'DE', 's2'),
    (dom, NOW() - INTERVAL '299 seconds', 'https://x.test/d',     'Narnia',        NULL, 's3'),
    (dom, NOW() - INTERVAL '301 seconds', 'https://x.test/e',     'Spain',         'ES', 's4'),
    (dom, NOW() - INTERVAL '2 hours',     'https://x.test/f',     'Spain',         'ES', 's5'),
    (other, NOW() - INTERVAL '10 seconds', 'https://y.test/',     'France',        'FR', 's9');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- S1/S3: window boundary and domain scope
  s := live_snapshot(dom);
  IF (s->>'visitors')::INT <> 3 OR (s->>'views')::INT <> 4 THEN
    fails := fails || format(' S1 visitors/views %s/%s, want 3/4;', s->>'visitors', s->>'views');
  END IF;
  IF (s->>'window_seconds')::INT <> 300 THEN fails := fails || ' default window not 300;'; END IF;

  -- S4: countries grouped by code, uncoded by name, sums match views
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(s->'countries') c
                 WHERE c->>'country_code' = 'US' AND (c->>'views')::INT = 2 AND (c->>'sessions')::INT = 1) THEN
    fails := fails || ' S4 US row wrong;';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(s->'countries') c
                 WHERE c->'country_code' = 'null'::jsonb AND c->>'country' = 'Narnia') THEN
    fails := fails || ' S4 uncoded row not returned by name;';
  END IF;
  SELECT COALESCE(SUM((c->>'views')::INT), 0) INTO n FROM jsonb_array_elements(s->'countries') c;
  IF n <> 4 THEN fails := fails || format(' S4 country views sum %s, want 4;', n); END IF;

  -- feed: last 60 minutes only (5 rows; the 2 h row is absent), newest first
  IF jsonb_array_length(s->'feed') <> 5 THEN
    fails := fails || format(' feed has %s rows, want 5;', jsonb_array_length(s->'feed'));
  END IF;
  IF s->'feed'->0->>'page' <> 'https://x.test/a?q=1' THEN fails := fails || ' feed not newest first;'; END IF;
  -- S6: no session ids leave the database
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(s->'feed') f WHERE f ? 'client_session_id') THEN
    fails := fails || ' S6 feed exposes client_session_id;';
  END IF;

  -- S2: a row with no session id adds exactly one visitor
  RESET ROLE;
  INSERT INTO page_views (domain, created_at, page, client_session_id) VALUES (dom, NOW() - INTERVAL '10 seconds', 'https://x.test/n', NULL);
  -- S5: 30 more rows in the last hour; the feed caps at 25
  INSERT INTO page_views (domain, created_at, page, client_session_id)
    SELECT dom, NOW() - make_interval(mins => 10 + g), 'https://x.test/bulk', 'bulk' || g FROM generate_series(1, 30) g;
  INSERT INTO page_views (domain, created_at, page) VALUES (dom, NOW() - INTERVAL '61 minutes', 'https://x.test/old');
  SET LOCAL ROLE authenticated;
  s := live_snapshot(dom);
  IF (s->>'visitors')::INT <> 4 THEN fails := fails || format(' S2 visitors %s, want 4;', s->>'visitors'); END IF;
  IF jsonb_array_length(s->'feed') <> 25 THEN
    fails := fails || format(' S5 feed has %s rows, want 25;', jsonb_array_length(s->'feed'));
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(s->'feed') f WHERE f->>'page' = 'https://x.test/old') THEN
    fails := fails || ' S5 61-minute-old row in feed;';
  END IF;

  -- S7: arguments are clamped, never an error
  IF (live_snapshot(dom, 5)->>'window_seconds')::INT <> 60 THEN fails := fails || ' S7 window 5 not clamped to 60;'; END IF;
  IF (live_snapshot(dom, 100000)->>'window_seconds')::INT <> 900 THEN fails := fails || ' S7 window not clamped to 900;'; END IF;
  IF (live_snapshot(dom, NULL)->>'window_seconds')::INT <> 300 THEN fails := fails || ' S7 null window not 300;'; END IF;
  IF jsonb_array_length(live_snapshot(dom, 300, 0)->'feed') <> 1 THEN fails := fails || ' S7 limit 0 not clamped to 1;'; END IF;
  IF jsonb_array_length(live_snapshot(dom, 300, 500)->'feed') <> 36 THEN
    fails := fails || format(' S7 limit 500 gave %s rows, want all 36 (cap 50);', jsonb_array_length(live_snapshot(dom, 300, 500)->'feed'));
  END IF;

  -- S11: an unknown domain returns zeros and non-null empty arrays
  s := live_snapshot('nobody-' || gen_random_uuid() || '.test');
  IF (s->>'visitors')::INT <> 0 OR s->'countries' <> '[]'::jsonb OR s->'feed' <> '[]'::jsonb THEN
    fails := fails || ' S11 unknown domain not empty;';
  END IF;

  -- S8: a stranger sees nothing
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  s := live_snapshot(dom);
  IF (s->>'visitors')::INT <> 0 OR (s->>'views')::INT <> 0 OR s->'countries' <> '[]'::jsonb OR s->'feed' <> '[]'::jsonb THEN
    fails := fails || ' S8 stranger sees live data;';
  END IF;

  -- S9: anon cannot call it
  RESET ROLE;
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM live_snapshot(dom);
    fails := fails || ' S9 anon can call live_snapshot;';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;

  -- S10: invoker rights, so RLS applies inside
  SELECT COUNT(*) INTO n FROM pg_proc WHERE proname = 'live_snapshot' AND prosecdef;
  IF n <> 0 THEN fails := fails || ' S10 live_snapshot is SECURITY DEFINER;'; END IF;

  IF fails = '' THEN RAISE EXCEPTION '021 OK'; END IF;
  RAISE EXCEPTION '021 FAIL:%', fails;
END $$;
