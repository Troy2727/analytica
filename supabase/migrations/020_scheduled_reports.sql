-- 020: scheduled email reports.
--
-- Owners read their own reports, recipients and run log; every write goes
-- through /api/reports with the service role (like 015): the API computes
-- next_run_at, validates addresses and never hands out tokens. Inert until the
-- app is deployed with RESEND_API_KEY and REPORTS_FROM. Requires 016's Vault
-- secret cron_secret, and 019 (is_valid_timezone, websites.timezone).
-- Additive only, so it is safe to apply before the matching deploy: until then
-- the cron call below just gets a 404.

-- 1. Reports: one schedule for one website.
CREATE TABLE scheduled_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL REFERENCES websites(id) ON DELETE CASCADE,
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly')),
  send_hour SMALLINT NOT NULL CHECK (send_hour BETWEEN 0 AND 23),
  weekday SMALLINT CHECK (weekday BETWEEN 1 AND 7),        -- ISO: 1 = Monday
  month_day SMALLINT CHECK (month_day BETWEEN 1 AND 31),   -- clamped to the month's last day
  timezone TEXT NOT NULL CONSTRAINT scheduled_reports_timezone_valid CHECK (public.is_valid_timezone(timezone)),
  skip_if_empty BOOLEAN NOT NULL DEFAULT FALSE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  next_run_at TIMESTAMPTZ NOT NULL,                        -- set by the API, advanced by start_report_run
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT scheduled_reports_shape CHECK (
    (frequency = 'daily'   AND weekday IS NULL     AND month_day IS NULL) OR
    (frequency = 'weekly'  AND weekday IS NOT NULL AND month_day IS NULL) OR
    (frequency = 'monthly' AND month_day IS NOT NULL AND weekday IS NULL)
  )
);
CREATE INDEX idx_scheduled_reports_website ON scheduled_reports(website_id);
CREATE INDEX idx_scheduled_reports_due ON scheduled_reports(next_run_at) WHERE enabled;

-- 2. Recipients. The owner row stores no address (it is read from users.email
-- at send time, so an email change is honoured); external rows hold theirs.
-- token: 64 lowercase hex, generated here, never sent to the browser.
CREATE TABLE scheduled_report_recipients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES scheduled_reports(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('owner', 'external')),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  email TEXT CHECK (email IS NULL OR (char_length(email) <= 254 AND email = lower(email)
        AND email ~ '^[^@[:space:],<>]+@[^@[:space:],<>]+\.[^@[:space:],<>]+$')),
  token TEXT NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  unsubscribed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT recipient_shape CHECK (
    (kind = 'owner'    AND user_id IS NOT NULL AND email IS NULL) OR
    (kind = 'external' AND user_id IS NULL     AND email IS NOT NULL)
  )
);
CREATE UNIQUE INDEX uq_report_recipient_email ON scheduled_report_recipients(report_id, email) WHERE kind = 'external';
CREATE UNIQUE INDEX uq_report_recipient_owner ON scheduled_report_recipients(report_id) WHERE kind = 'owner';

-- 3. Opt-out list shared by every owner: SHA-256 hex of the lower-cased address.
CREATE TABLE report_suppressions (
  email_hash TEXT PRIMARY KEY CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. One row per run (a slot plus its retries). No addresses: recipient ids only.
CREATE TABLE scheduled_report_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES scheduled_reports(id) ON DELETE CASCADE,
  run_key TEXT NOT NULL CHECK (char_length(run_key) <= 64),   -- 'YYYY-MM-DDTHH' (local slot) or 'manual:<uuid>'
  trigger TEXT NOT NULL CHECK (trigger IN ('schedule', 'manual')),
  scheduled_for TIMESTAMPTZ,                                   -- the slot (schedule only)
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'working' CHECK (status IN ('working', 'retrying', 'success', 'error', 'skipped')),
  stage TEXT NOT NULL DEFAULT 'render' CHECK (stage IN ('render', 'delivery')),
  skip_reason TEXT CHECK (skip_reason IS NULL OR skip_reason IN ('no_data', 'missed_window', 'no_recipients')),
  attempt SMALLINT NOT NULL DEFAULT 1 CHECK (attempt >= 1),
  max_attempts SMALLINT NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  next_attempt_at TIMESTAMPTZ,
  error TEXT CHECK (error IS NULL OR char_length(error) <= 300),
  recipient_count INTEGER NOT NULL DEFAULT 0,
  delivered_count INTEGER NOT NULL DEFAULT 0,
  results JSONB NOT NULL DEFAULT '[]'::jsonb,                  -- [{recipient_id, outcome, provider_id}]
  stats JSONB NOT NULL DEFAULT '{}'::jsonb,                    -- {views, visitors, incidents, dry_run?}
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  UNIQUE (report_id, run_key)
);
CREATE INDEX idx_report_runs_report_created ON scheduled_report_runs(report_id, created_at DESC);
CREATE INDEX idx_report_runs_retry ON scheduled_report_runs(next_attempt_at) WHERE status = 'retrying';
CREATE INDEX idx_report_runs_working ON scheduled_report_runs(started_at) WHERE status = 'working';

-- 5. RLS: owners read; there are no write policies, so only the service role writes.
ALTER TABLE scheduled_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduled_report_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduled_report_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_suppressions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owners read scheduled_reports" ON scheduled_reports
  FOR SELECT USING (website_id IN (SELECT id FROM websites WHERE user_id = (SELECT auth.uid())));

CREATE POLICY "Owners read scheduled_report_recipients" ON scheduled_report_recipients
  FOR SELECT USING (report_id IN (
    SELECT r.id FROM scheduled_reports r JOIN websites w ON w.id = r.website_id
    WHERE w.user_id = (SELECT auth.uid())));

CREATE POLICY "Owners read scheduled_report_runs" ON scheduled_report_runs
  FOR SELECT USING (report_id IN (
    SELECT r.id FROM scheduled_reports r JOIN websites w ON w.id = r.website_id
    WHERE w.user_id = (SELECT auth.uid())));

-- Browsers read only, and the token column never leaves the server.
REVOKE ALL ON scheduled_reports, scheduled_report_recipients, scheduled_report_runs, report_suppressions FROM anon, authenticated;
GRANT SELECT ON scheduled_reports, scheduled_report_runs TO authenticated;
GRANT SELECT (id, report_id, kind, email, unsubscribed_at, created_at) ON scheduled_report_recipients TO authenticated;

-- 6. The demo account's password is public (see 005): it must not be able to email anyone.
CREATE FUNCTION public.protect_demo_reports()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.websites w JOIN public.users u ON u.id = w.user_id
    WHERE w.id = NEW.website_id AND u.email = 'demo@example.com'
  ) THEN
    RAISE EXCEPTION 'The demo account cannot schedule reports';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_demo_reports
  BEFORE INSERT ON scheduled_reports
  FOR EACH ROW EXECUTE FUNCTION public.protect_demo_reports();

-- 7. Claim a scheduled or manual run and, for a schedule, advance next_run_at in
-- the same transaction. NULL means that slot already has a run: skip it.
CREATE FUNCTION start_report_run(
  p_report_id UUID, p_run_key TEXT, p_trigger TEXT, p_scheduled_for TIMESTAMPTZ,
  p_period_start TIMESTAMPTZ, p_period_end TIMESTAMPTZ, p_next_run_at TIMESTAMPTZ, p_max_attempts SMALLINT
)
RETURNS UUID
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE v_id UUID;
BEGIN
  INSERT INTO scheduled_report_runs (report_id, run_key, trigger, scheduled_for, period_start, period_end, max_attempts)
  VALUES (p_report_id, p_run_key, p_trigger, p_scheduled_for, p_period_start, p_period_end, p_max_attempts)
  ON CONFLICT (report_id, run_key) DO NOTHING
  RETURNING id INTO v_id;

  IF p_trigger = 'schedule' THEN
    -- Only ever moves forward, so a concurrent edit that set a later time is kept.
    UPDATE scheduled_reports SET next_run_at = p_next_run_at, updated_at = NOW()
    WHERE id = p_report_id AND next_run_at <= p_scheduled_for;
  END IF;
  RETURN v_id;
END;
$$;

-- Flip retrying -> working exactly once per due retry. Returns the new attempt number, or NULL.
CREATE FUNCTION claim_report_retry(p_run_id UUID)
RETURNS SMALLINT
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
DECLARE v_attempt SMALLINT;
BEGIN
  UPDATE scheduled_report_runs
  SET status = 'working', stage = 'render', attempt = attempt + 1, started_at = NOW(), next_attempt_at = NULL
  WHERE id = p_run_id AND status = 'retrying' AND next_attempt_at <= NOW()
  RETURNING attempt INTO v_attempt;
  RETURN v_attempt;
END;
$$;

-- 8. Period aggregates, counted in the database (the API returns at most 1000 rows).
CREATE FUNCTION report_period_summary(
  p_domain TEXT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ,
  p_prev_from TIMESTAMPTZ, p_prev_to TIMESTAMPTZ, p_limit INT DEFAULT 5
)
RETURNS JSONB
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  WITH cur AS (
    SELECT page, country, client_session_id FROM page_views
    WHERE domain = p_domain AND created_at >= p_from AND created_at < p_to
  ), prev AS (
    SELECT client_session_id FROM page_views
    WHERE domain = p_domain AND created_at >= p_prev_from AND created_at < p_prev_to
  ), src AS (
    SELECT CASE WHEN source IS NULL OR source = 'direct' THEN 'Direct Traffic' ELSE source END AS label
    FROM visits WHERE website_id = p_domain AND created_at >= p_from AND created_at < p_to
  ), pages AS (
    SELECT COALESCE(NULLIF(regexp_replace(split_part(split_part(page, '#', 1), '?', 1),
             '^[a-zA-Z][a-zA-Z0-9+.-]*://[^/]*', ''), ''), '/') AS label FROM cur
  ), countries AS (
    SELECT COALESCE(NULLIF(country, ''), 'Unknown') AS label FROM cur
  )
  SELECT jsonb_build_object(
    'views', (SELECT COUNT(*) FROM cur),
    'prev_views', (SELECT COUNT(*) FROM prev),
    'visitors', (SELECT COUNT(DISTINCT client_session_id) + COUNT(*) FILTER (WHERE client_session_id IS NULL) FROM cur),
    'prev_visitors', (SELECT COUNT(DISTINCT client_session_id) + COUNT(*) FILTER (WHERE client_session_id IS NULL) FROM prev),
    'top_pages', (SELECT COALESCE(jsonb_agg(jsonb_build_object('label', label, 'count', n) ORDER BY n DESC, label), '[]'::jsonb)
                  FROM (SELECT label, COUNT(*) AS n FROM pages GROUP BY label ORDER BY n DESC, label LIMIT p_limit) t),
    'pages_total', (SELECT COUNT(DISTINCT label) FROM pages),
    'top_sources', (SELECT COALESCE(jsonb_agg(jsonb_build_object('label', label, 'count', n) ORDER BY n DESC, label), '[]'::jsonb)
                    FROM (SELECT label, COUNT(*) AS n FROM src GROUP BY label ORDER BY n DESC, label LIMIT p_limit) t),
    'sources_total', (SELECT COUNT(DISTINCT label) FROM src),
    'top_countries', (SELECT COALESCE(jsonb_agg(jsonb_build_object('label', label, 'count', n) ORDER BY n DESC, label), '[]'::jsonb)
                      FROM (SELECT label, COUNT(*) AS n FROM countries GROUP BY label ORDER BY n DESC, label LIMIT p_limit) t),
    'countries_total', (SELECT COUNT(DISTINCT label) FROM countries)
  );
$$;

CREATE FUNCTION report_vitals(p_domain TEXT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS TABLE (metric TEXT, samples BIGINT, p75 DOUBLE PRECISION)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  -- percentile_disc is nearest-rank, the same rule as percentile() in lib/web-vitals.ts.
  WITH v AS (SELECT * FROM web_vitals WHERE domain = p_domain AND created_at >= p_from AND created_at < p_to)
  SELECT 'lcp', COUNT(lcp_ms), percentile_disc(0.75) WITHIN GROUP (ORDER BY lcp_ms)::DOUBLE PRECISION FROM v
  UNION ALL SELECT 'inp', COUNT(inp_ms), percentile_disc(0.75) WITHIN GROUP (ORDER BY inp_ms)::DOUBLE PRECISION FROM v
  UNION ALL SELECT 'cls', COUNT(cls), percentile_disc(0.75) WITHIN GROUP (ORDER BY cls)::DOUBLE PRECISION FROM v
  UNION ALL SELECT 'fcp', COUNT(fcp_ms), percentile_disc(0.75) WITHIN GROUP (ORDER BY fcp_ms)::DOUBLE PRECISION FROM v
  UNION ALL SELECT 'ttfb', COUNT(ttfb_ms), percentile_disc(0.75) WITHIN GROUP (ORDER BY ttfb_ms)::DOUBLE PRECISION FROM v;
$$;

CREATE FUNCTION report_uptime(p_domain TEXT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS TABLE (total BIGINT, up BIGINT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  SELECT COUNT(*), COUNT(*) FILTER (WHERE ok) FROM uptime_checks
  WHERE domain = p_domain AND checked_at >= p_from AND checked_at < p_to;
$$;

CREATE FUNCTION report_incidents(p_domain TEXT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ, p_limit INT DEFAULT 5)
RETURNS TABLE (started_at TIMESTAMPTZ, recovered_at TIMESTAMPTZ, total BIGINT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  SELECT d.created_at,
         (SELECT MIN(u.created_at) FROM uptime_events u
          WHERE u.domain = d.domain AND u.status = 'up' AND u.created_at > d.created_at),
         COUNT(*) OVER ()
  FROM uptime_events d
  WHERE d.domain = p_domain AND d.status = 'down' AND d.created_at >= p_from AND d.created_at < p_to
  ORDER BY d.created_at
  LIMIT p_limit;
$$;

REVOKE ALL ON FUNCTION start_report_run(UUID, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, SMALLINT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION claim_report_retry(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION report_period_summary(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION report_vitals(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION report_uptime(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION report_incidents(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION start_report_run(UUID, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, SMALLINT) TO service_role;
GRANT EXECUTE ON FUNCTION claim_report_retry(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION report_period_summary(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, INT) TO service_role;
GRANT EXECUTE ON FUNCTION report_vitals(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION report_uptime(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION report_incidents(TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INT) TO service_role;

-- 9. Schedules: the same Vault secret and pg_net call as 016. Re-running replaces both jobs.
-- Stop them with: select cron.unschedule('analytica-reports'); select cron.unschedule('analytica-reports-retention');
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

SELECT cron.schedule(
  'analytica-reports',
  '*/5 * * * *',
  $$
  SELECT net.http_post(
    url := 'https://analytica-phi.vercel.app/api/reports/run',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
  $$
);

-- Finished runs kept 90 days and at most 100 per report. Opt-outs are never pruned.
SELECT cron.schedule(
  'analytica-reports-retention',
  '27 3 * * *',
  $$
  DELETE FROM scheduled_report_runs WHERE created_at < NOW() - INTERVAL '90 days' AND status NOT IN ('working', 'retrying');
  DELETE FROM scheduled_report_runs r USING (
    SELECT id, ROW_NUMBER() OVER (PARTITION BY report_id ORDER BY created_at DESC) AS rn FROM scheduled_report_runs
  ) x WHERE r.id = x.id AND x.rn > 100 AND r.status NOT IN ('working', 'retrying');
  $$
);
