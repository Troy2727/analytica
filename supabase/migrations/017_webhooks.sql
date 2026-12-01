-- Outbound webhooks. Owners create endpoints through /api/webhooks (service role,
-- so URLs are validated server side) and read their own endpoints and delivery
-- log under RLS, like alert_events in 015. Secrets are encrypted by the app and
-- readable by the service role only. Requires 015/016 (the Vault secret
-- cron_secret and the pg_cron / pg_net extensions). Apply before deploying
-- /api/webhooks, and set WEBHOOK_SECRET_KEY in Vercel first.
-- Stop dispatching with: select cron.unschedule('analytica-webhooks-dispatch');

CREATE TABLE webhook_endpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain TEXT NOT NULL,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  url TEXT NOT NULL CHECK (char_length(url) BETWEEN 9 AND 2048 AND url LIKE 'https://%'),
  event_types TEXT[] NOT NULL CHECK (
    cardinality(event_types) BETWEEN 1 AND 6
    AND event_types <@ ARRAY['site_down', 'site_up', 'traffic_spike', 'error_burst', 'goal_completed', 'web_vital_degraded']
  ),
  api_version TEXT NOT NULL DEFAULT '1' CHECK (api_version IN ('1')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  disabled_reason TEXT CHECK (disabled_reason IS NULL OR disabled_reason IN ('manual', 'consecutive_failures')),
  disabled_at TIMESTAMPTZ,
  consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  -- Last 4 characters of the secret, so the UI can say "ends in 7Kq2".
  secret_hint TEXT NOT NULL CHECK (char_length(secret_hint) = 4),
  secret_rotated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_success_at TIMESTAMPTZ,
  last_failure_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- A disabled endpoint always says why.
  CHECK (enabled OR disabled_reason IS NOT NULL)
);
CREATE UNIQUE INDEX webhook_endpoints_domain_name ON webhook_endpoints(domain, lower(name));
CREATE UNIQUE INDEX webhook_endpoints_domain_url ON webhook_endpoints(domain, url);
CREATE INDEX idx_webhook_endpoints_domain_created ON webhook_endpoints(domain, created_at);

-- Signing secrets. RLS on with no policies at all: only the service role reads
-- these, and the app holds the AES-256-GCM key, so a leaked anon key reveals nothing.
CREATE TABLE webhook_endpoint_secrets (
  endpoint_id UUID PRIMARY KEY REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  secret_ciphertext TEXT NOT NULL, -- v1.<iv>.<tag>.<data>, base64url parts
  previous_ciphertext TEXT,        -- still signs until previous_expires_at
  previous_expires_at TIMESTAMPTZ,
  key_version SMALLINT NOT NULL DEFAULT 1,
  CHECK ((previous_ciphertext IS NULL) = (previous_expires_at IS NULL))
);

-- One row per event, shared by every endpoint that receives it.
CREATE TABLE webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN (
    'site_down', 'site_up', 'traffic_spike', 'error_burst', 'goal_completed', 'web_vital_degraded', 'webhook.test')),
  payload JSONB NOT NULL CHECK (octet_length(payload::text) <= 65536), -- the envelope's `data` object
  dedupe_key TEXT CHECK (dedupe_key IS NULL OR char_length(dedupe_key) <= 300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Lets an emitter insert the same logical event twice without producing two events.
CREATE UNIQUE INDEX webhook_events_dedupe ON webhook_events(domain, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX idx_webhook_events_domain_created ON webhook_events(domain, created_at DESC);

-- One row per endpoint per event per attempt. A retry inserts a new row and never
-- edits the attempt that failed, so the log keeps the whole history.
CREATE TABLE webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  endpoint_id UUID NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  event_id UUID NOT NULL REFERENCES webhook_events(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,     -- denormalised so the RLS policy matches 015
  event_type TEXT NOT NULL, -- denormalised for the log list
  -- The chain root: the first attempt for this endpoint and event.
  retry_of UUID REFERENCES webhook_deliveries(id) ON DELETE SET NULL,
  attempt INTEGER NOT NULL CHECK (attempt BETWEEN 1 AND 50),
  -- `trigger` is a reserved word in Postgres, which the Supabase client can't quote.
  trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('event', 'retry', 'manual', 'test')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'delivered', 'failed', 'cancelled')),
  scheduled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  http_status INTEGER CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
  response_ms INTEGER CHECK (response_ms IS NULL OR response_ms BETWEEN 0 AND 600000),
  response_excerpt TEXT CHECK (response_excerpt IS NULL OR char_length(response_excerpt) <= 1024),
  error TEXT CHECK (error IS NULL OR char_length(error) <= 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Makes a double enqueue harmless.
  UNIQUE (endpoint_id, event_id, attempt)
);
CREATE INDEX idx_webhook_deliveries_due ON webhook_deliveries(scheduled_at) WHERE status IN ('pending', 'sending');
CREATE INDEX idx_webhook_deliveries_domain_created ON webhook_deliveries(domain, created_at DESC);
CREATE INDEX idx_webhook_deliveries_endpoint_created ON webhook_deliveries(endpoint_id, created_at DESC);
CREATE INDEX idx_webhook_deliveries_event ON webhook_deliveries(event_id);

ALTER TABLE webhook_endpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_endpoint_secrets ENABLE ROW LEVEL SECURITY; -- no policies on purpose
ALTER TABLE webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_deliveries ENABLE ROW LEVEL SECURITY;

-- Owners read their own rows. No insert or update policies: every write goes
-- through the API routes, because URL safety has to be enforced server side.
-- Deletes keep the 015 demo-domain guard.
CREATE POLICY "Owners read webhook_endpoints" ON webhook_endpoints
  FOR SELECT USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners delete webhook_endpoints" ON webhook_endpoints
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

CREATE POLICY "Owners read webhook_events" ON webhook_events
  FOR SELECT USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners delete webhook_events" ON webhook_events
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

CREATE POLICY "Owners read webhook_deliveries" ON webhook_deliveries
  FOR SELECT USING (domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners delete webhook_deliveries" ON webhook_deliveries
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

-- Hand out due attempts to one worker. SKIP LOCKED keeps two ticks from taking
-- the same row; an attempt stuck "sending" for 2 minutes (a worker that died
-- mid-send) is handed out again, which is why delivery is at-least-once.
CREATE FUNCTION claim_webhook_deliveries(p_limit INT)
RETURNS SETOF webhook_deliveries
LANGUAGE sql SECURITY INVOKER SET search_path = public
AS $$
  WITH due AS (
    SELECT id FROM webhook_deliveries
    WHERE (status = 'pending' AND scheduled_at <= NOW())
       OR (status = 'sending' AND locked_at < NOW() - INTERVAL '2 minutes')
    ORDER BY scheduled_at
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE webhook_deliveries d
  SET status = 'sending', locked_at = NOW(), started_at = NOW()
  FROM due WHERE d.id = due.id
  RETURNING d.*;
$$;
REVOKE ALL ON FUNCTION claim_webhook_deliveries(INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION claim_webhook_deliveries(INT) TO service_role;

-- Record the end of one event's retry chain. Returns TRUE only on the call that
-- disabled the endpoint, so exactly one worker sends the owner a notice. The
-- row lock makes the read-then-write atomic under concurrent dispatch.
CREATE FUNCTION webhook_record_outcome(p_endpoint UUID, p_success BOOLEAN, p_threshold INT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE
  was_enabled BOOLEAN;
  now_enabled BOOLEAN;
BEGIN
  IF p_success THEN
    UPDATE webhook_endpoints SET consecutive_failures = 0, last_success_at = NOW() WHERE id = p_endpoint;
    RETURN FALSE;
  END IF;

  SELECT enabled INTO was_enabled FROM webhook_endpoints WHERE id = p_endpoint FOR UPDATE;
  IF was_enabled IS NULL THEN
    RETURN FALSE; -- endpoint deleted while its attempt was in flight
  END IF;

  UPDATE webhook_endpoints
  SET consecutive_failures = consecutive_failures + 1,
      last_failure_at = NOW(),
      enabled = CASE WHEN enabled AND consecutive_failures + 1 >= p_threshold THEN FALSE ELSE enabled END,
      disabled_reason = CASE
        WHEN enabled AND consecutive_failures + 1 >= p_threshold THEN 'consecutive_failures'
        ELSE disabled_reason END,
      disabled_at = CASE
        WHEN enabled AND consecutive_failures + 1 >= p_threshold THEN NOW()
        ELSE disabled_at END
  WHERE id = p_endpoint
  RETURNING enabled INTO now_enabled;

  RETURN was_enabled AND NOT now_enabled;
END $$;
REVOKE ALL ON FUNCTION webhook_record_outcome(UUID, BOOLEAN, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION webhook_record_outcome(UUID, BOOLEAN, INT) TO service_role;

-- Dispatch every minute (the retry schedule's finest step is 1 minute, and
-- Vercel Hobby crons only run daily), same pg_net + Vault pattern as 016.
SELECT cron.schedule(
  'analytica-webhooks-dispatch',
  '* * * * *',
  $$
  SELECT net.http_post(
    url := 'https://analytica-phi.vercel.app/api/webhooks/dispatch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
  $$
);

-- Deliveries cascade from events, so one statement prunes both.
SELECT cron.schedule(
  'analytica-webhooks-retention',
  '23 3 * * *',
  $$ DELETE FROM webhook_events WHERE created_at < NOW() - INTERVAL '30 days'; $$
);
