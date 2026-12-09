-- Returning visitors (Audience tab). The tracking script now keeps an anonymous
-- random visitor id in the browser (localStorage, replaced after 13 months) and
-- sends it with session_start, so a visit can be told apart as a visitor's first
-- or a return. No cookie and nothing personal: the id is random.
--
-- visitor_first_seen(domain, ids) gives each visitor's first visit, so a visit
-- counts as returning even when the first one was before the picked period.
-- It runs as the caller, so the visits policies decide what it can read.
--
-- The demo site's example visits get visitor ids from a trigger: about one in
-- four is a visitor from the last two weeks coming back. Existing example visits
-- are filled the same way, oldest first.

ALTER TABLE visits ADD COLUMN IF NOT EXISTS visitor_id TEXT
  CHECK (visitor_id IS NULL OR visitor_id ~ '^visitor-[0-9a-f]{16}$');

CREATE INDEX IF NOT EXISTS visits_visitor_idx ON visits (website_id, visitor_id, created_at)
  WHERE visitor_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.visitor_first_seen(p_domain TEXT, p_ids TEXT[])
RETURNS TABLE (visitor_id TEXT, first_seen TIMESTAMPTZ)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT v.visitor_id, min(v.created_at)
  FROM visits v
  WHERE v.website_id = p_domain AND v.visitor_id = ANY (p_ids)
  GROUP BY v.visitor_id;
$$;

GRANT EXECUTE ON FUNCTION public.visitor_first_seen(TEXT, TEXT[]) TO authenticated, anon;

-- One visitor id for an example visit starting at p_at: a recent example visitor
-- a quarter of the time, otherwise a new one.
CREATE OR REPLACE FUNCTION public.demo_visitor_id(p_at TIMESTAMPTZ)
RETURNS TEXT
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v TEXT;
BEGIN
  IF random() < 0.25 THEN
    SELECT visitor_id INTO v
    FROM visits
    WHERE website_id = 'analytica-phi.vercel.app'
      AND client_session_id LIKE 'seed%'
      AND visitor_id IS NOT NULL
      AND created_at >= p_at - INTERVAL '14 days'
      AND created_at < p_at
    ORDER BY random()
    LIMIT 1;
  END IF;
  RETURN COALESCE(v, 'visitor-' || substr(md5(random()::text || clock_timestamp()::text), 1, 16));
END;
$$;

CREATE OR REPLACE FUNCTION public.demo_visits_visitor()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.website_id = 'analytica-phi.vercel.app' AND NEW.client_session_id LIKE 'seed%' AND NEW.visitor_id IS NULL THEN
    NEW.visitor_id := public.demo_visitor_id(COALESCE(NEW.created_at, now()));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS demo_visits_visitor ON visits;
CREATE TRIGGER demo_visits_visitor
  BEFORE INSERT ON visits
  FOR EACH ROW EXECUTE FUNCTION public.demo_visits_visitor();

-- Fill the example visits already there, oldest first, so returns point back.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT session_id, created_at FROM visits
    WHERE website_id = 'analytica-phi.vercel.app' AND client_session_id LIKE 'seed%' AND visitor_id IS NULL
    ORDER BY created_at
  LOOP
    UPDATE visits SET visitor_id = public.demo_visitor_id(r.created_at) WHERE session_id = r.session_id;
  END LOOP;
END;
$$;
