-- Runs /api/monitor every 5 minutes (Vercel Hobby crons only run daily) and
-- prunes old monitoring rows once a day. Requires 015, and a Vault secret named
-- cron_secret holding the same value as CRON_SECRET in Vercel. Create that
-- secret once by hand; it never goes in this file:
--   select vault.create_secret('<value>', 'cron_secret');
-- The job reads it at run time, so it isn't stored in cron.job either. If it is
-- missing the header is NULL and the route answers 401: nothing happens.
-- cron.schedule with an existing job name replaces that job, so re-running is safe.
-- Stop it with: select cron.unschedule('analytica-monitor');

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

SELECT cron.schedule(
  'analytica-monitor',
  '*/5 * * * *',
  $$
  SELECT net.http_post(
    url := 'https://analytica-phi.vercel.app/api/monitor',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
  $$
);

-- 35 days of checks covers the 30-day uptime window.
SELECT cron.schedule(
  'analytica-monitor-retention',
  '17 3 * * *',
  $$
  DELETE FROM uptime_checks WHERE checked_at < NOW() - INTERVAL '35 days';
  DELETE FROM uptime_events WHERE created_at < NOW() - INTERVAL '180 days';
  DELETE FROM alert_events WHERE created_at < NOW() - INTERVAL '180 days';
  $$
);
