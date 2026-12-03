-- 023: import history from Google Analytics 4.
--
-- An owner connects Google through /api/imports (service role, like 015/020),
-- picks a GA4 property, and a worker called by pg_cron copies the property's
-- daily totals into imported_daily / imported_breakdown. Owners read their own
-- imports and imported rows under RLS; Google tokens are readable by the
-- service role only and are deleted when the import ends. Requires 016's Vault
-- secret cron_secret. Additive only: until the app is deployed with
-- GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET the cron call below gets a 404.
-- Stop it with: select cron.unschedule('analytica-imports'); select cron.unschedule('analytica-imports-retention');

-- 1. One import of one GA4 property into one website.
CREATE TABLE imports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  domain TEXT NOT NULL, -- websites.name, the key every analytics table uses
  status TEXT NOT NULL DEFAULT 'connecting' CHECK (status IN ('connecting', 'queued', 'running', 'done', 'failed')),
  oauth_state_hash TEXT, -- sha256 of the OAuth state while connecting
  property_id TEXT CHECK (property_id IS NULL OR property_id ~ '^[0-9]{1,20}$'),
  property_name TEXT CHECK (property_name IS NULL OR char_length(property_name) <= 200),
  range_start DATE,
  range_end DATE,
  step INTEGER NOT NULL DEFAULT 0 CHECK (step >= 0),
  steps INTEGER CHECK (steps IS NULL OR steps > 0),
  cursor JSONB,
  page_views BIGINT NOT NULL DEFAULT 0 CHECK (page_views >= 0),
  error TEXT CHECK (error IS NULL OR char_length(error) <= 300),
  locked_until TIMESTAMPTZ,
  last_progress_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  CHECK (range_start IS NULL OR range_end IS NULL OR range_start <= range_end)
);
CREATE INDEX idx_imports_domain ON imports (domain);
CREATE INDEX idx_imports_active ON imports (created_at) WHERE status IN ('queued', 'running');
-- At most one import in progress per website.
CREATE UNIQUE INDEX idx_imports_one_active ON imports (website_id) WHERE status IN ('connecting', 'queued', 'running');

-- 2. Google tokens: service role only (RLS on, no policies).
CREATE TABLE import_tokens (
  import_id UUID PRIMARY KEY REFERENCES imports(id) ON DELETE CASCADE,
  refresh_token TEXT NOT NULL,
  access_token TEXT,
  expires_at TIMESTAMPTZ
);

-- 3. Daily totals. UNIQUE (domain, day): a day is imported once, so a second
-- property only fills days no earlier import covers.
CREATE TABLE imported_daily (
  import_id UUID NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  day DATE NOT NULL,
  visitors INTEGER NOT NULL DEFAULT 0 CHECK (visitors >= 0),
  visits INTEGER NOT NULL DEFAULT 0 CHECK (visits >= 0),
  page_views INTEGER NOT NULL DEFAULT 0 CHECK (page_views >= 0),
  bounces INTEGER NOT NULL DEFAULT 0 CHECK (bounces >= 0),
  duration_s BIGINT NOT NULL DEFAULT 0 CHECK (duration_s >= 0),
  PRIMARY KEY (import_id, day),
  UNIQUE (domain, day)
);

-- 4. Daily counts per page, source, country, city ("City|Region|Country"), device, browser and system.
CREATE TABLE imported_breakdown (
  import_id UUID NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  day DATE NOT NULL,
  dimension TEXT NOT NULL CHECK (dimension IN ('page', 'source', 'country', 'city', 'device', 'browser', 'os')),
  value TEXT NOT NULL CHECK (char_length(value) <= 1000),
  count INTEGER NOT NULL CHECK (count >= 0),
  PRIMARY KEY (import_id, day, dimension, value)
);
CREATE INDEX idx_imported_breakdown_domain ON imported_breakdown (domain, dimension, day);

ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE imported_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE imported_breakdown ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owners read imports" ON imports
  FOR SELECT USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners delete imports" ON imports
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );
CREATE POLICY "Owners read imported_daily" ON imported_daily
  FOR SELECT USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners read imported_breakdown" ON imported_breakdown
  FOR SELECT USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));

-- 5. What the General tab needs for a range: finished imports only, summed in
-- the database so years of history don't travel to the browser. p_until is
-- exclusive; NULL bounds mean open-ended.
CREATE OR REPLACE FUNCTION imported_summary(p_domain TEXT, p_since DATE, p_until DATE)
RETURNS JSON
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  WITH done AS (
    SELECT id FROM imports WHERE domain = p_domain AND status = 'done'
  ), d AS (
    SELECT d.day, d.visitors, d.visits, d.page_views, d.bounces, d.duration_s
    FROM imported_daily d
    WHERE d.import_id IN (SELECT id FROM done)
      AND (p_since IS NULL OR d.day >= p_since) AND (p_until IS NULL OR d.day < p_until)
  ), b AS (
    SELECT b.dimension, b.value, SUM(b.count)::BIGINT AS count
    FROM imported_breakdown b
    WHERE b.import_id IN (SELECT id FROM done)
      AND (p_since IS NULL OR b.day >= p_since) AND (p_until IS NULL OR b.day < p_until)
    GROUP BY b.dimension, b.value
  ), ranked AS (
    SELECT dimension, value, count, ROW_NUMBER() OVER (PARTITION BY dimension ORDER BY count DESC, value) AS rn FROM b
  )
  SELECT json_build_object(
    'daily', COALESCE((
      SELECT json_agg(json_build_object(
        'day', day, 'visitors', visitors, 'visits', visits, 'page_views', page_views,
        'bounces', bounces, 'duration_s', duration_s) ORDER BY day)
      FROM d), '[]'::JSON),
    'lists', COALESCE((
      SELECT json_object_agg(dimension, items) FROM (
        SELECT dimension, json_agg(json_build_object('value', value, 'count', count) ORDER BY count DESC, value) AS items
        FROM ranked WHERE rn <= 100 GROUP BY dimension
      ) x), '{}'::JSON)
  );
$$;
REVOKE ALL ON FUNCTION imported_summary(TEXT, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION imported_summary(TEXT, DATE, DATE) TO authenticated, service_role;

-- 6. Schedules: the same Vault secret and pg_net call as 016/020.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

SELECT cron.schedule(
  'analytica-imports',
  '* * * * *',
  $$
  SELECT net.http_post(
    url := 'https://analytica-phi.vercel.app/api/imports/run',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
  $$
);

-- Connections the owner never finished are dropped after a day (their tokens go with them).
SELECT cron.schedule(
  'analytica-imports-retention',
  '41 3 * * *',
  $$ DELETE FROM imports WHERE status = 'connecting' AND created_at < NOW() - INTERVAL '1 day'; $$
);
