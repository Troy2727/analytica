-- Example traffic for the demo site, so people trying the public demo account
-- see every feature with data in it: sessions from several sources and
-- countries, page journeys a funnel can follow, time on page, Web Vitals,
-- outbound clicks and downloads, a rare JavaScript error and custom events.
--
-- demo_traffic(from, to) adds visits whose sessions start in [from, to).
-- Run once over the past weeks to fill the history, then every 5 minutes by
-- pg_cron so the last hour, the live view and the expected-traffic band stay
-- current. Every row it writes has a client_session_id starting with 'seed'
-- (custom events carry fields.seed = true), and rows older than 45 days are
-- removed by the same job, so it can be told apart from real traffic and
-- taken out with demo_traffic_remove().

CREATE OR REPLACE FUNCTION public.demo_traffic(p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  d CONSTANT TEXT := 'analytica-phi.vercel.app';
  base CONSTANT TEXT := 'https://analytica-phi.vercel.app';
  journey CONSTANT TEXT[] := ARRAY['/', '/sign-in', '/dashboard', '/site/analytica-phi.vercel.app', '/settings'];
  sessions INTEGER;
BEGIN
  IF p_to <= p_from OR p_to - p_from > INTERVAL '60 days' THEN
    RAISE EXCEPTION 'demo_traffic: invalid range' USING ERRCODE = '22023';
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS demo_sessions (
    sid TEXT, t0 TIMESTAMPTZ, pages INT, entry INT, source TEXT, geo INT, device TEXT, browser TEXT, os TEXT
  ) ON COMMIT DROP;
  TRUNCATE demo_sessions;

  -- Sessions per 5-minute slot: busy 9:00-22:59 New York time, quieter at
  -- night and at weekends, about 80 a day.
  INSERT INTO demo_sessions
  SELECT 'seed' || substr(md5(random()::text || clock_timestamp()::text || g::text), 1, 20),
         LEAST(slot + random() * INTERVAL '5 minutes', p_to, now()),
         1 + floor(random() * random() * 5)::int,
         CASE WHEN random() < 0.25 THEN 2 ELSE 1 END,
         (ARRAY['direct','direct','direct','direct','linkedin','linkedin','linkedin','github','github','github','x','producthunt','hackernews','newsletter'])[1 + floor(random() * 14)::int],
         floor(random() * 24)::int,
         dev, br,
         CASE dev WHEN 'mobile' THEN (CASE WHEN br = 'Safari' THEN 'iOS' ELSE 'Android' END)
                  WHEN 'tablet' THEN 'iOS'
                  ELSE (CASE WHEN br = 'Safari' THEN 'MacOS' WHEN random() < 0.2 THEN 'Linux' ELSE 'Windows' END) END
  FROM generate_series(date_trunc('minute', p_from), p_to - INTERVAL '1 second', INTERVAL '5 minutes') slot,
  LATERAL (SELECT
             (CASE WHEN extract(hour FROM slot AT TIME ZONE 'America/New_York') BETWEEN 9 AND 22 THEN 5.0
                   WHEN extract(hour FROM slot AT TIME ZONE 'America/New_York') BETWEEN 6 AND 8 THEN 2.0 ELSE 1.0 END)
           * (CASE WHEN extract(isodow FROM slot AT TIME ZONE 'America/New_York') IN (6, 7) THEN 0.7 ELSE 1 END)
           / 12.0 AS rate) r,
  LATERAL generate_series(1, floor(r.rate + random())::int) g,
  LATERAL (SELECT (ARRAY['desktop','desktop','desktop','mobile','mobile','tablet'])[1 + floor(random() * 6 + 0 * g)::int] AS dev,
                  (ARRAY['Chrome','Chrome','Chrome','Safari','Safari','Firefox','Edge'])[1 + floor(random() * 7 + 0 * g)::int] AS br) x;

  GET DIAGNOSTICS sessions = ROW_COUNT;

  CREATE TEMP TABLE IF NOT EXISTS demo_geo (i INT, city TEXT, region TEXT, country TEXT, cc TEXT) ON COMMIT DROP;
  TRUNCATE demo_geo;
  INSERT INTO demo_geo VALUES
    (0,'New York','NY','United States','US'),(1,'Boston','MA','United States','US'),(2,'San Francisco','CA','United States','US'),
    (3,'Austin','TX','United States','US'),(4,'Seattle','WA','United States','US'),(5,'Chicago','IL','United States','US'),
    (6,'Miami','FL','United States','US'),(7,'New York','NY','United States','US'),(8,'London','ENG','United Kingdom','GB'),
    (9,'Manchester','ENG','United Kingdom','GB'),(10,'Berlin','BE','Germany','DE'),(11,'Toronto','ON','Canada','CA'),
    (12,'Bengaluru','KA','India','IN'),(13,'Mumbai','MH','India','IN'),(14,'São Paulo','SP','Brazil','BR'),
    (15,'Paris','IDF','France','FR'),(16,'Amsterdam','NH','Netherlands','NL'),(17,'Madrid','MD','Spain','ES'),
    (18,'Santo Domingo','01','Dominican Republic','DO'),(19,'Mexico City','CMX','Mexico','MX'),(20,'Tokyo','13','Japan','JP'),
    (21,'Sydney','NSW','Australia','AU'),(22,'Dublin','L','Ireland','IE'),(23,'Stockholm','AB','Sweden','SE');

  INSERT INTO visits (event, created_at, source, website_id, client_session_id)
  SELECT 'session_start', t0, source, d, sid FROM demo_sessions;

  CREATE TEMP TABLE IF NOT EXISTS demo_views (sid TEXT, page TEXT, at TIMESTAMPTZ, step INT) ON COMMIT DROP;
  TRUNCATE demo_views;
  INSERT INTO demo_views
  SELECT s.sid, journey[s.entry + p - 1],
         LEAST(s.t0 + (p - 1) * INTERVAL '45 seconds' + random() * INTERVAL '30 seconds', now()), p
  FROM demo_sessions s, generate_series(1, LEAST(s.pages, 6 - s.entry)) p;

  INSERT INTO page_views (domain, page, created_at, city, region, country, country_code, operating_system, device_type, browser_name, client_session_id)
  SELECT d, base || v.page,
         v.at, g.city, g.region, g.country, g.cc, s.os, s.device, s.browser, s.sid
  FROM demo_views v JOIN demo_sessions s USING (sid) JOIN demo_geo g ON g.i = s.geo;

  INSERT INTO page_engagement (domain, page, client_session_id, engaged_ms, created_at)
  SELECT d, base || v.page, v.sid, (4000 + random() * 110000)::int, LEAST(v.at + INTERVAL '20 seconds', now())
  FROM demo_views v WHERE random() < 0.8;

  INSERT INTO web_vitals (domain, page, lcp_ms, inp_ms, cls, fcp_ms, ttfb_ms, created_at, client_session_id)
  SELECT d, base || v.page,
         CASE WHEN random() < 0.86 THEN 500 + (random() * 1700)::int ELSE 2600 + (random() * 1800)::int END,
         (40 + random() * 200)::int,
         CASE WHEN random() < 0.93 THEN round((random() * 0.09)::numeric, 3) ELSE round((0.11 + random() * 0.2)::numeric, 3) END,
         (300 + random() * 1100)::int, (50 + random() * 350)::int,
         LEAST(v.at + INTERVAL '8 seconds', now()), v.sid
  FROM demo_views v WHERE random() < 0.4;

  INSERT INTO link_events (domain, kind, url, page, client_session_id, created_at)
  SELECT d, l.kind, l.url, base || '/', s.sid, LEAST(s.t0 + INTERVAL '25 seconds', now())
  FROM demo_sessions s,
  LATERAL (SELECT random() + 0 * length(s.sid) AS r) rr,
  LATERAL (SELECT CASE WHEN rr.r < 0.75 THEN 'outbound' ELSE 'download' END AS kind,
                  CASE WHEN rr.r < 0.45 THEN 'https://github.com/Troy2727/analytica'
                       WHEN rr.r < 0.6 THEN 'https://github.com/Troy2727/analytica/pulls'
                       WHEN rr.r < 0.75 THEN 'https://vercel.com/'
                       ELSE base || '/cli/analytica-cli-0.1.0.tgz' END AS url) l
  WHERE random() < 0.06;

  -- A rare error on the site page, mostly in Safari: enough for the Errors
  -- tab and the error-free health target, far below the spike alert.
  INSERT INTO js_errors (domain, page, name, message, stack, file, line, col, country, operating_system, device_type, browser_name, client_session_id, created_at)
  SELECT d, base || '/site/analytica-phi.vercel.app', e.name, e.message, e.stack, e.file, e.line, e.col,
         g.country, s.os, s.device, s.browser, s.sid, LEAST(s.t0 + INTERVAL '70 seconds', now())
  FROM demo_sessions s JOIN demo_geo g ON g.i = s.geo,
  LATERAL (SELECT CASE WHEN s.browser = 'Safari' AND random() < 0.7 THEN 1 ELSE 2 END AS k) kk,
  LATERAL (SELECT
             CASE kk.k WHEN 1 THEN 'TypeError' ELSE 'Error' END AS name,
             CASE kk.k WHEN 1 THEN 'undefined is not an object (evaluating ''point.views'')'
                       ELSE 'ResizeObserver loop completed with undelivered notifications.' END AS message,
             CASE kk.k WHEN 1 THEN E'TypeError: undefined is not an object (evaluating ''point.views'')\n    at tooltipFor (traffic-chart.js:2:18341)\n    at onMouseMove (traffic-chart.js:2:19022)'
                       ELSE NULL END AS stack,
             base || '/_next/static/chunks/traffic-chart.js' AS file,
             CASE kk.k WHEN 1 THEN 2 ELSE NULL END AS line,
             CASE kk.k WHEN 1 THEN 18341 ELSE NULL END AS col) e
  WHERE s.pages >= 4 AND random() < 0.08;

  INSERT INTO events (event_name, website_id, domain, message, fields, created_at)
  SELECT ev.name, d, d, ev.message, jsonb_build_object('source', s.source, 'seed', true), LEAST(s.t0 + INTERVAL '90 seconds', now())
  FROM demo_sessions s,
  LATERAL (SELECT random() + 0 * length(s.sid) AS r) rr,
  LATERAL (SELECT CASE WHEN rr.r < 0.6 THEN 'signed_in' WHEN rr.r < 0.85 THEN 'export_csv' ELSE 'share_link_copied' END AS name,
                  CASE WHEN rr.r < 0.6 THEN 'Signed in to the demo account'
                       WHEN rr.r < 0.85 THEN 'Downloaded the page views CSV'
                       ELSE 'Copied a share link' END AS message) ev
  WHERE s.entry + s.pages - 1 >= 3 AND random() < 0.5;

  RETURN sessions;
END;
$$;

-- Take the example traffic out again (real rows are never touched).
CREATE OR REPLACE FUNCTION public.demo_traffic_remove(p_before TIMESTAMPTZ DEFAULT 'infinity')
RETURNS VOID
LANGUAGE sql
SET search_path = public, pg_temp
AS $$
  DELETE FROM page_views WHERE domain = 'analytica-phi.vercel.app' AND client_session_id LIKE 'seed%' AND created_at < p_before;
  DELETE FROM visits WHERE website_id = 'analytica-phi.vercel.app' AND client_session_id LIKE 'seed%' AND created_at < p_before;
  DELETE FROM page_engagement WHERE domain = 'analytica-phi.vercel.app' AND client_session_id LIKE 'seed%' AND created_at < p_before;
  DELETE FROM web_vitals WHERE domain = 'analytica-phi.vercel.app' AND client_session_id LIKE 'seed%' AND created_at < p_before;
  DELETE FROM link_events WHERE domain = 'analytica-phi.vercel.app' AND client_session_id LIKE 'seed%' AND created_at < p_before;
  DELETE FROM js_errors WHERE domain = 'analytica-phi.vercel.app' AND client_session_id LIKE 'seed%' AND created_at < p_before;
  DELETE FROM events WHERE website_id = 'analytica-phi.vercel.app' AND fields ->> 'seed' = 'true' AND created_at < p_before;
$$;

REVOKE ALL ON FUNCTION public.demo_traffic(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.demo_traffic_remove(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

-- Every 5 minutes: the last 5 minutes of example visits, and nothing older
-- than 45 days, so the Lifetime view stays quick to load.
SELECT cron.schedule(
  'analytica-demo-traffic',
  '2-57/5 * * * *',
  $job$
    SELECT public.demo_traffic(now() - INTERVAL '5 minutes', now());
    SELECT public.demo_traffic_remove(now() - INTERVAL '45 days');
  $job$
);
