-- The owner chose to let the public demo account post on the demo site
-- (analytica-phi.vercel.app): it may start threads and post messages there.
-- Deleting threads stays blocked for it (030), so a visitor can't remove the
-- owner's threads. Messages: authors can still delete only their own.

DROP POLICY "Owners insert threads" ON threads;
CREATE POLICY "Owners insert threads" ON threads
  FOR INSERT WITH CHECK (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND created_by = (SELECT auth.uid())
  );

DROP POLICY "Owners post messages" ON thread_messages;
CREATE POLICY "Owners post messages" ON thread_messages
  FOR INSERT WITH CHECK (
    author_kind = 'user'
    AND author_id = (SELECT auth.uid())
    AND card IS NULL
    AND thread_id IN (SELECT id FROM threads)
  );
