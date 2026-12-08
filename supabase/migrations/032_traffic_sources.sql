-- Where visits come from and events sent from the browser (Sources tab, Events
-- report). Apply before deploying the matching /api/track route.
--
-- 1. visits gains medium, campaign, the referring host, utm_term/utm_content and
--    the traffic type /api/track works out once per visit (lib/traffic-types.ts).
--    source keeps its meaning: utm_source, ?utm= / ?ref=, the referring host, or
--    'direct'. The CHECKs bound attacker-controlled fields (inserts are public).
-- 2. Older visits only have a source: they get a traffic type from Analytica's site
--    lists (the same lists as lib/traffic-types.ts), else Direct or Other.
-- 3. browser_events: window.your_tracking("name", { props }) calls, which /api/track
--    used to drop.
-- 4. The demo site's example traffic gets varied origins and browser events.
-- 5. Google Analytics imports also bring daily visits per traffic type.

-- 1.
ALTER TABLE visits
  ADD COLUMN medium TEXT CHECK (medium IS NULL OR char_length(medium) <= 100),
  ADD COLUMN campaign TEXT CHECK (campaign IS NULL OR char_length(campaign) <= 100),
  ADD COLUMN referrer TEXT CHECK (referrer IS NULL OR char_length(referrer) <= 253),
  ADD COLUMN utm_term TEXT CHECK (utm_term IS NULL OR char_length(utm_term) <= 100),
  ADD COLUMN utm_content TEXT CHECK (utm_content IS NULL OR char_length(utm_content) <= 100),
  ADD COLUMN traffic_type TEXT CHECK (traffic_type IS NULL OR char_length(traffic_type) <= 30);

-- 2. Same order as trafficType() for a source without medium or campaign.
UPDATE visits SET traffic_type = CASE
  WHEN source IS NULL OR lower(source) IN ('direct', '(direct)') THEN 'Direct'
  WHEN lower(source) ~ '(^|\.)(chatgpt|perplexity|deepseek)(\.|$)|(^|\.)(chat\.openai\.com|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com|grok\.com)$' THEN 'AI chat'
  WHEN lower(source) ~ '(^|\.)(amazon|ebay|etsy|shopify|walmart|aliexpress)(\.|$)' THEN 'Shopping'
  WHEN lower(source) ~ '(^|\.)(facebook|fb|instagram|twitter|linkedin|reddit|tiktok|pinterest|bluesky|discord|mastodon|snapchat|quora)(\.|$)|(^|\.)(x\.com|t\.co|lnkd\.in|threads\.net|bsky\.app|news\.ycombinator\.com)$' THEN 'Social'
  WHEN lower(source) ~ '(^|\.)(youtube|vimeo|twitch|dailymotion)(\.|$)|(^|\.)youtu\.be$' THEN 'Video'
  WHEN lower(source) ~ '(^|\.)(google|bing|duckduckgo|yahoo|baidu|yandex|ecosia|brave|startpage|qwant|naver)(\.|$)' THEN 'Search'
  WHEN lower(source) IN ('email', 'e-mail', 'e_mail', 'e mail') THEN 'Email'
  WHEN lower(source) = 'sms' THEN 'SMS'
  WHEN lower(source) = 'firebase' THEN 'Push'
  ELSE 'Other'
END
WHERE traffic_type IS NULL;

-- The demo site's older example visits used short names the lists don't know.
UPDATE visits SET traffic_type = CASE source
    WHEN 'github' THEN 'Websites' WHEN 'producthunt' THEN 'Websites'
    WHEN 'x' THEN 'Social' WHEN 'hackernews' THEN 'Social'
    WHEN 'newsletter' THEN 'Email' ELSE traffic_type END
WHERE website_id = 'analytica-phi.vercel.app' AND client_session_id LIKE 'seed%';

-- 3.
CREATE TABLE browser_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain TEXT NOT NULL,
  name TEXT NOT NULL CHECK (name ~ '^[A-Za-z0-9_ ]{1,40}$'),
  props JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(props) = 'object' AND pg_column_size(props) <= 8192),
  page TEXT NOT NULL CHECK (char_length(page) <= 2048),
  client_session_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_browser_events_domain_created ON browser_events(domain, created_at);

ALTER TABLE browser_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public insert browser_events" ON browser_events
  FOR INSERT WITH CHECK (true);

CREATE POLICY "Owners read browser_events" ON browser_events
  FOR SELECT USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
  );

-- Same demo-site protection as page_views and visits (see 011).
CREATE POLICY "Owners delete browser_events" ON browser_events
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

-- 4. demo_traffic from 028 with origins and browser events.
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
    sid TEXT, t0 TIMESTAMPTZ, pages INT, entry INT, origin INT, geo INT, device TEXT, browser TEXT, os TEXT
  ) ON COMMIT DROP;
  TRUNCATE demo_sessions;

  -- Sessions per 5-minute slot: busy 9:00-22:59 New York time, quieter at
  -- night and at weekends, about 80 a day.
  INSERT INTO demo_sessions
  SELECT 'seed' || substr(md5(random()::text || clock_timestamp()::text || g::text), 1, 20),
         LEAST(slot + random() * INTERVAL '5 minutes', p_to, now()),
         1 + floor(random() * random() * 5)::int,
         CASE WHEN random() < 0.25 THEN 2 ELSE 1 END,
         floor(random() * 20)::int,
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

  -- Where each example visit came from: referring sites, tagged links and typed URLs.
  CREATE TEMP TABLE IF NOT EXISTS demo_origins (i INT, source TEXT, medium TEXT, campaign TEXT, referrer TEXT, traffic_type TEXT) ON COMMIT DROP;
  TRUNCATE demo_origins;
  INSERT INTO demo_origins VALUES
    (0,'direct',NULL,NULL,NULL,'Direct'),(1,'direct',NULL,NULL,NULL,'Direct'),(2,'direct',NULL,NULL,NULL,'Direct'),
    (3,'direct',NULL,NULL,NULL,'Direct'),(4,'linkedin.com','social',NULL,'linkedin.com','Social'),
    (5,'linkedin','social','dec_launch',NULL,'Social'),(6,'github.com','referral',NULL,'github.com','Websites'),
    (7,'github.com','referral',NULL,'github.com','Websites'),(8,'google.com','organic',NULL,'google.com','Search'),
    (9,'google.com','organic',NULL,'google.com','Search'),(10,'bing.com','organic',NULL,'bing.com','Search'),
    (11,'t.co','social',NULL,'t.co','Social'),(12,'chatgpt.com','ai',NULL,'chatgpt.com','AI chat'),
    (13,'perplexity.ai','ai',NULL,'perplexity.ai','AI chat'),(14,'producthunt.com','referral',NULL,'producthunt.com','Websites'),
    (15,'news.ycombinator.com','social',NULL,'news.ycombinator.com','Social'),(16,'newsletter','email','december_update',NULL,'Email'),
    (17,'newsletter','email','december_update',NULL,'Email'),(18,'youtube.com','referral',NULL,'youtube.com','Video'),
    (19,'google','cpc','analytics_search',NULL,'Paid search');

  INSERT INTO visits (event, created_at, source, medium, campaign, referrer, traffic_type, website_id, client_session_id)
  SELECT 'session_start', s.t0, o.source, o.medium, o.campaign, o.referrer, o.traffic_type, d, s.sid
  FROM demo_sessions s JOIN demo_origins o ON o.i = s.origin;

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
  SELECT ev.name, d, d, ev.message, jsonb_build_object('source', o.source, 'seed', true), LEAST(s.t0 + INTERVAL '90 seconds', now())
  FROM demo_sessions s JOIN demo_origins o ON o.i = s.origin,
  LATERAL (SELECT random() + 0 * length(s.sid) AS r) rr,
  LATERAL (SELECT CASE WHEN rr.r < 0.6 THEN 'signed_in' WHEN rr.r < 0.85 THEN 'export_csv' ELSE 'share_link_copied' END AS name,
                  CASE WHEN rr.r < 0.6 THEN 'Signed in to the demo account'
                       WHEN rr.r < 0.85 THEN 'Downloaded the page views CSV'
                       ELSE 'Copied a share link' END AS message) ev
  WHERE s.entry + s.pages - 1 >= 3 AND random() < 0.5;

  -- Events sent from the browser, with details to break down.
  INSERT INTO browser_events (domain, name, props, page, client_session_id, created_at)
  SELECT d, ev.name, ev.props, base || ev.page, s.sid, LEAST(s.t0 + INTERVAL '40 seconds', now())
  FROM demo_sessions s,
  LATERAL (SELECT random() + 0 * length(s.sid) AS r, random() + 0 * length(s.sid) AS r2) rr,
  LATERAL (SELECT
             CASE WHEN rr.r < 0.45 THEN 'try_demo' WHEN rr.r < 0.75 THEN 'copy_snippet' ELSE 'open_docs' END AS name,
             CASE WHEN rr.r < 0.45 THEN '/'
                  WHEN rr.r < 0.75 THEN '/settings'
                  ELSE '/' END AS page,
             CASE WHEN rr.r < 0.45 THEN jsonb_build_object('place', CASE WHEN rr.r2 < 0.6 THEN 'hero' ELSE 'pricing' END)
                  WHEN rr.r < 0.75 THEN jsonb_build_object('framework', (ARRAY['nextjs','html','react','vue'])[1 + floor(rr.r2 * 4)::int])
                  ELSE jsonb_build_object('section', CASE WHEN rr.r2 < 0.5 THEN 'api' ELSE 'tracking' END) END AS props) ev
  WHERE random() < 0.45;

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
  DELETE FROM browser_events WHERE domain = 'analytica-phi.vercel.app' AND client_session_id LIKE 'seed%' AND created_at < p_before;
$$;

REVOKE ALL ON FUNCTION public.demo_traffic(TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.demo_traffic_remove(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

-- 5. The import's new report (lib/ga-import.ts) stores visits per traffic type.
ALTER TABLE imported_breakdown DROP CONSTRAINT imported_breakdown_dimension_check;
ALTER TABLE imported_breakdown ADD CONSTRAINT imported_breakdown_dimension_check
  CHECK (dimension IN ('page', 'source', 'country', 'city', 'device', 'browser', 'os', 'type'));
