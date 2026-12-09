-- The demo site shows example teammates so visitors can see the Teammates
-- panel filled. The demo account's password is public, so it must not be able
-- to remove them (or the example invite) for everyone. Other sites, and every
-- other account, keep the 035 behaviour.

DROP POLICY IF EXISTS "Owners remove members" ON website_members;
CREATE POLICY "Owners remove members" ON website_members
  FOR DELETE USING (
    website_id IN (
      SELECT id FROM websites
      WHERE user_id = (SELECT auth.uid())
        AND (name <> 'analytica-phi.vercel.app' OR COALESCE((SELECT auth.jwt() ->> 'email'), '') <> 'demo@example.com')
    )
  );

DROP POLICY IF EXISTS "Owners cancel invites" ON website_invites;
CREATE POLICY "Owners cancel invites" ON website_invites
  FOR DELETE USING (
    website_id IN (
      SELECT id FROM websites
      WHERE user_id = (SELECT auth.uid())
        AND (name <> 'analytica-phi.vercel.app' OR COALESCE((SELECT auth.jwt() ->> 'email'), '') <> 'demo@example.com')
    )
  );
