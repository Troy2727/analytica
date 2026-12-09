-- The demo site keeps 90 days of example traffic instead of 45, so the
-- Lifetime view (90 days) has data from end to end, including Returning
-- visitors (migration 038). The missing days are filled one day at a time,
-- oldest first, so each day's example visitors can come back on later days.

SELECT cron.schedule(
  'analytica-demo-traffic',
  '2-57/5 * * * *',
  $job$
    SELECT public.demo_traffic(now() - INTERVAL '5 minutes', now());
    SELECT public.demo_traffic_remove(now() - INTERVAL '90 days');
  $job$
);

DO $$
DECLARE
  oldest TIMESTAMPTZ;
  day TIMESTAMPTZ;
BEGIN
  SELECT min(created_at) INTO oldest FROM visits
  WHERE website_id = 'analytica-phi.vercel.app' AND client_session_id LIKE 'seed%';
  oldest := COALESCE(oldest, now());
  day := date_trunc('day', now() - INTERVAL '89 days');
  WHILE day < oldest LOOP
    PERFORM public.demo_traffic(day, LEAST(day + INTERVAL '1 day', oldest));
    day := day + INTERVAL '1 day';
  END LOOP;
END;
$$;
