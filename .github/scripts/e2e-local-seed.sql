-- Seeds the local Supabase the E2E tests run against (never production).
-- Migrations have already run, including 039's 90 days of example traffic.

-- Scheduled jobs that call the deployed app over HTTP (uptime checks, webhooks,
-- reports, imports, status pages) must not run from a test database. The
-- example-traffic job stays, so the last hour and the live view keep data.
SELECT cron.unschedule(jobname) FROM cron.job WHERE command ILIKE '%net.http%';

-- The demo account (created by e2e-local-seed.sh) owns the demo site and,
-- as on production, has an API key.
INSERT INTO websites (name, user_id)
SELECT 'analytica-phi.vercel.app', id FROM users WHERE email = 'demo@example.com';
UPDATE users SET api = 'local-' || md5(random()::text) WHERE email = 'demo@example.com';
