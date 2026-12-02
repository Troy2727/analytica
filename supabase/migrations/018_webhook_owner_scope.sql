-- Owner-scope the webhook tables.
--
-- 017 authorized on the `domain` string, following the pattern 015 used for
-- alert history. But `websites.name` has no unique constraint and the "Users
-- manage own websites" policy has no WITH CHECK, so a name identifies a domain,
-- not an owner: two accounts can hold rows with the same name, and
-- analytica-phi.vercel.app already does. Anyone who adds another owner's domain
-- as their own website therefore satisfies
-- `domain IN (SELECT name FROM websites WHERE user_id = auth.uid())`.
--
-- For the analytics tables that pattern leaks nothing new, because page views,
-- errors, vitals and uptime are domain-keyed by design and already shared by
-- every owner of the domain. For webhooks it does leak, and what it leaks is
-- sensitive: `webhook_endpoints.url` is a credential for a Slack, Zapier or n8n
-- receiver, `webhook_deliveries.response_excerpt` holds up to 1 KB of the
-- receiver's own response body, and the delete policy would let a stranger
-- remove the endpoints and cascade away their secrets.
--
-- The fix is the pattern 009 already uses for goals and funnels: authorize on
-- `website_id`, which belongs to exactly one owner. `domain` stays, because the
-- dispatcher, the detectors and the panel all query by it; it is no longer what
-- grants access.
--
-- This also fixes the goal leak the owner-scoped detectors needed: an event now
-- belongs to one website, so `goal_completed` can only ever carry the goals of
-- the owner whose endpoint subscribed.
--
-- A plain ALTER with NOT NULL and no backfill is safe here: all three tables are
-- empty, because the feature has never been deployed and no endpoint has ever
-- been created. Verified immediately before writing this.

BEGIN;

ALTER TABLE webhook_endpoints
  ADD COLUMN website_id UUID NOT NULL REFERENCES websites(id) ON DELETE CASCADE;
ALTER TABLE webhook_events
  ADD COLUMN website_id UUID NOT NULL REFERENCES websites(id) ON DELETE CASCADE;
ALTER TABLE webhook_deliveries
  ADD COLUMN website_id UUID NOT NULL REFERENCES websites(id) ON DELETE CASCADE;

-- The RLS predicates below filter on website_id, and the panel still lists by
-- domain, so both columns are worth an index.
CREATE INDEX idx_webhook_endpoints_website ON webhook_endpoints(website_id, created_at);
CREATE INDEX idx_webhook_events_website ON webhook_events(website_id, created_at DESC);
CREATE INDEX idx_webhook_deliveries_website ON webhook_deliveries(website_id, created_at DESC);

-- Names and URLs are unique per owner, not per domain: two owners of one domain
-- each keep their own set, and neither can see or collide with the other's.
DROP INDEX webhook_endpoints_domain_name;
DROP INDEX webhook_endpoints_domain_url;
CREATE UNIQUE INDEX webhook_endpoints_website_name ON webhook_endpoints(website_id, lower(name));
CREATE UNIQUE INDEX webhook_endpoints_website_url ON webhook_endpoints(website_id, url);

-- Dedupe is per owner too, so one owner's event can never suppress another's.
DROP INDEX webhook_events_dedupe;
CREATE UNIQUE INDEX webhook_events_dedupe ON webhook_events(website_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

-- Same shape as 017, with website_id in place of domain. Still no insert or
-- update policies: every write goes through the API routes, because URL safety
-- has to be enforced server side. Deletes keep the 015 demo-domain guard.
DROP POLICY "Owners read webhook_endpoints" ON webhook_endpoints;
DROP POLICY "Owners delete webhook_endpoints" ON webhook_endpoints;
DROP POLICY "Owners read webhook_events" ON webhook_events;
DROP POLICY "Owners delete webhook_events" ON webhook_events;
DROP POLICY "Owners read webhook_deliveries" ON webhook_deliveries;
DROP POLICY "Owners delete webhook_deliveries" ON webhook_deliveries;

CREATE POLICY "Owners read webhook_endpoints" ON webhook_endpoints
  FOR SELECT USING (website_id IN (SELECT id FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners delete webhook_endpoints" ON webhook_endpoints
  FOR DELETE USING (
    website_id IN (SELECT id FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

CREATE POLICY "Owners read webhook_events" ON webhook_events
  FOR SELECT USING (website_id IN (SELECT id FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners delete webhook_events" ON webhook_events
  FOR DELETE USING (
    website_id IN (SELECT id FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

CREATE POLICY "Owners read webhook_deliveries" ON webhook_deliveries
  FOR SELECT USING (website_id IN (SELECT id FROM websites WHERE user_id = (SELECT auth.uid())));
CREATE POLICY "Owners delete webhook_deliveries" ON webhook_deliveries
  FOR DELETE USING (
    website_id IN (SELECT id FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

COMMIT;
