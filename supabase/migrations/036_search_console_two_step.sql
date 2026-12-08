-- Batch 5: Search Console keywords and 2-step login.
--
-- 1. search_console_links: one Google Search Console property per website,
--    connected by the owner. Owners and teammates can see the link; only owners
--    remove it. search_console_tokens holds the Google tokens: RLS on and no
--    policies, so only the service role (server routes) reads them.
-- 2. Two-step login: an account with a verified authenticator app must finish
--    the code step (aal2) before it can read or write anything. A restrictive
--    policy on every public table with RLS makes a password-only session (aal1)
--    see nothing. Accounts without 2-step login are unaffected.

BEGIN;

CREATE TABLE IF NOT EXISTS public.search_console_links (
  website_id UUID PRIMARY KEY REFERENCES public.websites(id) ON DELETE CASCADE,
  site_url TEXT CHECK (char_length(site_url) <= 300),
  status TEXT NOT NULL DEFAULT 'connecting' CHECK (status IN ('connecting', 'connected', 'no_site')),
  oauth_state_hash TEXT CHECK (oauth_state_hash ~ '^[0-9a-f]{64}$'),
  connected_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.search_console_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners read their Search Console link" ON public.search_console_links;
CREATE POLICY "Owners read their Search Console link" ON public.search_console_links
  FOR SELECT TO authenticated
  USING (website_id IN (SELECT id FROM public.websites WHERE user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "Owners remove their Search Console link" ON public.search_console_links;
CREATE POLICY "Owners remove their Search Console link" ON public.search_console_links
  FOR DELETE TO authenticated
  USING (website_id IN (SELECT id FROM public.websites WHERE user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "Members read" ON public.search_console_links;
CREATE POLICY "Members read" ON public.search_console_links
  FOR SELECT TO authenticated
  USING (website_id IN (SELECT public.member_site_ids()));

CREATE TABLE IF NOT EXISTS public.search_console_tokens (
  website_id UUID PRIMARY KEY REFERENCES public.search_console_links(website_id) ON DELETE CASCADE,
  refresh_token TEXT NOT NULL,
  access_token TEXT,
  expires_at TIMESTAMPTZ
);
ALTER TABLE public.search_console_tokens ENABLE ROW LEVEL SECURITY;

-- True when the session has done the code step, or the account has no verified factor.
CREATE OR REPLACE FUNCTION public.two_step_satisfied()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      OR NOT EXISTS (
        SELECT 1 FROM auth.mfa_factors f
        WHERE f.user_id = (SELECT auth.uid()) AND f.status = 'verified'
      )
$$;
REVOKE ALL ON FUNCTION public.two_step_satisfied() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.two_step_satisfied() TO authenticated;

DO $$
DECLARE t TEXT;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND rowsecurity LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Two-step login required" ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY "Two-step login required" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING ((SELECT public.two_step_satisfied())) WITH CHECK ((SELECT public.two_step_satisfied()))',
      t
    );
  END LOOP;
END $$;

-- The demo account's password is public: an authenticator app on it would lock
-- every visitor out of the demo. Refuse one at the source.
CREATE OR REPLACE FUNCTION public.block_demo_two_step()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF (SELECT lower(email) FROM auth.users WHERE id = NEW.user_id) = 'demo@example.com' THEN
    RAISE EXCEPTION 'The demo account cannot turn on 2-step login';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.block_demo_two_step() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS block_demo_two_step ON auth.mfa_factors;
CREATE TRIGGER block_demo_two_step BEFORE INSERT ON auth.mfa_factors
  FOR EACH ROW EXECUTE FUNCTION public.block_demo_two_step();

COMMIT;
