-- Markers: moments an owner wants to see on the traffic chart, such as a deploy.
-- They come from POST /api/markers (an API key, e.g. a CI step after each
-- deploy; that route checks ownership and inserts with the service role) or
-- from the "Add marker" dialog (the signed-in owner, through these policies).
-- No UPDATE: a wrong marker is deleted and added again.

CREATE TABLE markers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  label TEXT NOT NULL CHECK (char_length(label) BETWEEN 1 AND 120),
  kind TEXT NOT NULL DEFAULT 'deploy' CHECK (kind IN ('deploy', 'incident', 'campaign', 'note')),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'api')),
  link TEXT CHECK (link IS NULL OR (char_length(link) <= 500 AND link ~ '^https?://')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_markers_domain_at ON markers(domain, at DESC);

ALTER TABLE markers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owners read markers" ON markers
  FOR SELECT USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
  );

-- Same demo-site protection as the other tables (see 011 and 013).
CREATE POLICY "Owners insert markers" ON markers
  FOR INSERT WITH CHECK (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
    AND source = 'manual'
  );

CREATE POLICY "Owners delete markers" ON markers
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );
