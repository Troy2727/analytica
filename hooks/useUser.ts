"use client";

import type { Session, User } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { needsCode } from "@/lib/two-step";

/**
 * The signed-in Supabase user, kept in sync with sign-in and sign-out.
 * With `{ required: true }`, logged-out visitors are sent to /sign-in, and
 * someone who signs out here is sent to the landing page.
 */
export default function useUser({ required = false } = {}) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [codeNeeded, setCodeNeeded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [signedOut, setSignedOut] = useState(false);

  useEffect(() => {
    let active = true;
    // A session that still owes the 2-step code counts as signed out, except
    // that the sign-in page asks for the code (codeNeeded).
    const apply = (next: User | null, session: Session | null) => {
      const owed = !!next && !!session && needsCode(session.access_token, next.factors);
      setCodeNeeded(owed);
      setUser(owed ? null : next);
    };
    supabase.auth
      .getUser()
      .then(async ({ data }) => {
        const { data: current } = await supabase.auth.getSession();
        if (active) apply(data.user, current.session);
      })
      .finally(() => active && setLoading(false));

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") setSignedOut(true);
      apply(session?.user ?? null, session);
      setLoading(false);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (required && !loading && !user) router.push(signedOut ? "/" : "/sign-in");
  }, [required, loading, user, signedOut, router]);

  return { user, loading, codeNeeded };
}
