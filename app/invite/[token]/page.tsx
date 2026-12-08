"use client";

import { Users } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import useUser from "@/hooks/useUser";
import { PENDING_INVITE_KEY, teamErrorText } from "@/lib/team-client";
import { callWebhookApi } from "@/lib/webhook-client";

interface InviteInfo {
  domain: string;
  email: string; // masked
  expired: boolean;
  used: boolean;
}

const primary = "w-full rounded-xl bg-gradient-to-r from-blue-400 to-emerald-400 text-white hover:opacity-90";

/** A teammate invite: sign in with the invited address, then accept it. */
export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const { user, loading } = useUser();
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);

  useEffect(() => {
    fetch(`/api/team/invite?token=${encodeURIComponent(token)}`)
      .then(async (r) => (r.ok ? setInfo(await r.json()) : setError(teamErrorText("not_found"))))
      .catch(() => setError(teamErrorText("network")));
  }, [token]);

  const signIn = () => {
    localStorage.setItem(PENDING_INVITE_KEY, token);
    router.push("/sign-in");
  };

  const accept = async () => {
    setAccepting(true);
    setError(null);
    const result = await callWebhookApi<{ domain: string }>("/api/team/accept", { method: "POST", body: JSON.stringify({ token }) });
    if (result.ok) {
      router.push(`/site/${result.data.domain}`);
      return;
    }
    setAccepting(false);
    setError(teamErrorText(result.error));
  };

  const closed = info && (info.expired || info.used);

  return (
    <main className="dark flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md rounded-2xl border-blue-400/20 bg-gradient-to-br from-blue-900/20 to-black shadow-2xl shadow-blue-950/50 backdrop-blur-xl">
        <CardHeader className="space-y-2 text-center">
          <Users aria-hidden className="mx-auto size-8 text-emerald-300" />
          <CardTitle className="text-2xl">{info ? `View ${info.domain}` : "Teammate invite"}</CardTitle>
          {info && !closed && (
            <p className="text-sm text-neutral-400">
              You&apos;ve been invited to see every report for {info.domain} on Analytica. The invite is for {info.email}.
            </p>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {closed && <p className="text-center text-sm text-neutral-300">{teamErrorText(info.used ? "used" : "expired")}</p>}
          {info && !closed && !loading && (user ? (
            <>
              <p className="text-center text-xs text-neutral-500">Signed in as {user.email}</p>
              <Button className={primary} onClick={accept} disabled={accepting}>
                {accepting ? "Accepting…" : "Accept invite"}
              </Button>
            </>
          ) : (
            <Button className={primary} onClick={signIn}>
              Sign in to accept
            </Button>
          ))}
          {error && (
            <p role="alert" className="text-center text-sm text-red-400">
              {error}
            </p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
