-- Discussions: threads about a site (its "room"), optionally about one moment
-- on the traffic chart or one marker. The owner posts messages; the built-in
-- @Analytica agent replies through POST /api/threads/[id]/agent, which checks
-- ownership and inserts with the service role. Owner-only for now: author_id
-- is stored on every message so teammates can be added later without a data
-- migration. No UPDATE on messages: a wrong one is deleted and posted again.

CREATE TABLE threads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain TEXT NOT NULL,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  anchor_at TIMESTAMPTZ,
  marker_id UUID REFERENCES markers(id) ON DELETE SET NULL,
  created_by UUID NOT NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_threads_domain_last ON threads(domain, last_message_at DESC);
-- One thread per marker: "Discuss" on a marker opens the same thread every time.
CREATE UNIQUE INDEX idx_threads_marker ON threads(marker_id) WHERE marker_id IS NOT NULL;

CREATE TABLE thread_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id UUID NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  author_kind TEXT NOT NULL CHECK (author_kind IN ('user', 'agent')),
  author_id UUID,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  -- Agent replies: which window the live card shows ({"from","to"} or {"hours"}), never the numbers.
  card JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((author_kind = 'user') = (author_id IS NOT NULL))
);

CREATE INDEX idx_thread_messages_thread ON thread_messages(thread_id, created_at);

CREATE TABLE thread_reads (
  user_id UUID NOT NULL DEFAULT auth.uid(),
  thread_id UUID NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, thread_id)
);

-- A new message moves its thread to the top of the list. Definer rights:
-- owners have no UPDATE policy on threads.
CREATE FUNCTION touch_thread() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE threads SET last_message_at = NEW.created_at WHERE id = NEW.thread_id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER thread_messages_touch AFTER INSERT ON thread_messages
  FOR EACH ROW EXECUTE FUNCTION touch_thread();

ALTER TABLE threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE thread_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE thread_reads ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owners read threads" ON threads
  FOR SELECT USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
  );

-- Same demo-site protection as the other tables (see 011, 013 and 022).
CREATE POLICY "Owners insert threads" ON threads
  FOR INSERT WITH CHECK (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
    AND created_by = (SELECT auth.uid())
  );

CREATE POLICY "Owners delete threads" ON threads
  FOR DELETE USING (
    domain IN (SELECT name FROM websites WHERE user_id = (SELECT auth.uid()))
    AND domain <> 'analytica-phi.vercel.app'
  );

-- Messages follow their thread: the subquery only sees threads the caller may read.
CREATE POLICY "Owners read messages" ON thread_messages
  FOR SELECT USING (thread_id IN (SELECT id FROM threads));

CREATE POLICY "Owners post messages" ON thread_messages
  FOR INSERT WITH CHECK (
    author_kind = 'user'
    AND author_id = (SELECT auth.uid())
    AND card IS NULL
    AND thread_id IN (SELECT id FROM threads WHERE domain <> 'analytica-phi.vercel.app')
  );

CREATE POLICY "Authors delete messages" ON thread_messages
  FOR DELETE USING (author_id = (SELECT auth.uid()) AND thread_id IN (SELECT id FROM threads));

CREATE POLICY "Readers manage their reads" ON thread_reads
  FOR ALL USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND thread_id IN (SELECT id FROM threads));

-- Unread messages per thread for the caller: messages by someone else (or the
-- agent) newer than the caller's last read. Invoker rights, so RLS applies.
CREATE FUNCTION thread_unread_counts()
RETURNS TABLE (thread_id UUID, unread BIGINT)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT m.thread_id, COUNT(*)
  FROM thread_messages m
  LEFT JOIN thread_reads r ON r.thread_id = m.thread_id AND r.user_id = auth.uid()
  WHERE m.author_id IS DISTINCT FROM auth.uid()
    AND (r.read_at IS NULL OR m.created_at > r.read_at)
  GROUP BY m.thread_id;
$$;
