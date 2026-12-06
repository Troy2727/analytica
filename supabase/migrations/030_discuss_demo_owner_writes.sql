-- The demo site (analytica-phi.vercel.app) has two owners: the real owner and the
-- public demo account. 029 blocked writes on it for everyone; only the demo account
-- (whose password is public) needs to be blocked. Same checks otherwise.
-- The caller is identified by the email in their sign-in token.

DROP POLICY "Owners insert threads" ON threads;
CREATE POLICY "Owners insert threads" ON threads
  FOR INSERT WITH CHECK (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND (domain <> 'analytica-phi.vercel.app' OR COALESCE((SELECT auth.jwt() ->> 'email'), '') <> 'demo@example.com')
    AND created_by = (SELECT auth.uid())
  );

DROP POLICY "Owners delete threads" ON threads;
CREATE POLICY "Owners delete threads" ON threads
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND (domain <> 'analytica-phi.vercel.app' OR COALESCE((SELECT auth.jwt() ->> 'email'), '') <> 'demo@example.com')
  );

DROP POLICY "Owners post messages" ON thread_messages;
CREATE POLICY "Owners post messages" ON thread_messages
  FOR INSERT WITH CHECK (
    author_kind = 'user'
    AND author_id = (SELECT auth.uid())
    AND card IS NULL
    AND thread_id IN (
      SELECT id FROM threads
      WHERE domain <> 'analytica-phi.vercel.app' OR COALESCE((SELECT auth.jwt() ->> 'email'), '') <> 'demo@example.com'
    )
  );
