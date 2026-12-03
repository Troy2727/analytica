"use client";

import { Activity, ArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import CopyButton from "@/components/copy-button";
import { Panel } from "@/components/site/panel";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { createStatusToken, getStatusToken, revokeStatusToken, statusUrl } from "@/lib/status-links";
import { isMissingTable, supabase } from "@/lib/supabase";
import { isCheckableHost } from "@/lib/uptime";

type State =
  | { status: "loading" }
  | { status: "not_set_up" }
  | { status: "none"; websiteId: string }
  | { status: "active"; websiteId: string; token: string }
  | { status: "error" };

const NOTE = "Anyone with the link sees this site's uptime and outages only, never its traffic.";

/** Settings panel to create, copy, open and turn off the website's public status page. */
export default function StatusPagePanel({ domain }: { domain: string }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [busy, setBusy] = useState<"creating" | "revoking" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    (async () => {
      const { data: site, error } = await supabase.from("websites").select("id").eq("name", domain).maybeSingle();
      if (error || !site) throw error ?? new Error("Website not found");
      const token = await getStatusToken(site.id);
      if (current) setState(token ? { status: "active", websiteId: site.id, token } : { status: "none", websiteId: site.id });
    })().catch((error) => {
      if (!current) return;
      if (isMissingTable(error)) return setState({ status: "not_set_up" });
      console.error("Loading the status page link failed:", error);
      setState({ status: "error" });
    });
    return () => {
      current = false;
    };
  }, [domain]);

  async function create(websiteId: string) {
    setBusy("creating");
    setActionError(null);
    try {
      setState({ status: "active", websiteId, token: await createStatusToken(websiteId) });
    } catch (error) {
      console.error("Creating the status page failed:", error);
      setActionError("Could not create the status page. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function revoke(websiteId: string) {
    setBusy("revoking");
    setActionError(null);
    try {
      await revokeStatusToken(websiteId);
      setState({ status: "none", websiteId });
    } catch (error) {
      console.error("Turning off the status page failed:", error);
      setActionError("Could not turn off the status page. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const url = state.status === "active" ? statusUrl(window.location.origin, domain, state.token) : "";

  return (
    <Panel data-testid="status-page-panel">
      <CardHeader className="pb-0">
        <CardTitle className="flex items-center gap-2 text-sm text-neutral-300 md:text-base lg:text-lg">
          <Activity className="h-4 w-4 md:h-5 md:w-5" />
          Status Page
        </CardTitle>
        <p className="mt-2 text-sm text-neutral-400">{NOTE}</p>
      </CardHeader>
      <CardContent className="p-4 sm:p-6">
        <div className="rounded-lg border border-blue-400/30 bg-gradient-to-br from-blue-900/30 to-black/50 p-4">
          {state.status === "loading" && <div aria-label="Loading status page" className="h-9 animate-pulse rounded-md bg-navy-800/60" />}

          {state.status === "not_set_up" && <p className="text-sm text-neutral-500">Status pages aren&apos;t set up on this server yet.</p>}

          {state.status === "error" && <p className="text-sm text-red-400">Could not load the status page.</p>}

          {state.status === "none" && (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-neutral-400 md:text-sm">
                {isCheckableHost(domain)
                  ? "No status page yet. Publish one to show visitors whether the site is up."
                  : "This address can't be checked automatically, so its status page would stay empty."}
              </p>
              <Button
                onClick={() => create(state.websiteId)}
                disabled={busy !== null || !isCheckableHost(domain)}
                className="bg-gradient-to-r from-blue-400 to-emerald-400 text-navy-950 hover:opacity-90"
              >
                {busy === "creating" ? "Creating..." : "Create status page"}
              </Button>
            </div>
          )}

          {state.status === "active" && (
            <div className="flex flex-col gap-3 md:flex-row md:items-center">
              <input
                readOnly
                value={url}
                aria-label="Status page link"
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1 truncate rounded-md border border-navy-800 bg-navy-900/60 px-3 py-2 font-mono text-xs text-neutral-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <div className="flex flex-wrap gap-2">
                <CopyButton text={url} what="Status page link" />
                <Button asChild variant="ghost" size="sm" className="border border-navy-800 text-neutral-400 hover:bg-navy-800 hover:text-neutral-100">
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    <ArrowUpRight className="mr-2 h-4 w-4" />
                    Open
                  </a>
                </Button>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button variant="outline" size="sm" disabled={busy !== null} className="border-red-900/40 bg-transparent text-red-300 hover:bg-red-900/30 hover:text-red-200">
                      {busy === "revoking" ? "Turning off..." : "Turn off"}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent className="border-navy-800 bg-navy-900">
                    <AlertDialogHeader>
                      <AlertDialogTitle className="text-neutral-100">Turn off the status page?</AlertDialogTitle>
                      <AlertDialogDescription className="text-neutral-400">
                        The link stops working immediately. You can publish a new one later; it will have a different address.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel className="border-navy-700 bg-navy-800 text-neutral-100 hover:bg-navy-700">Keep it</AlertDialogCancel>
                      <AlertDialogAction onClick={() => revoke(state.websiteId)} className="bg-red-900 text-red-100 hover:bg-red-900/80">
                        Turn off
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </div>
          )}

          {actionError && <p className="mt-3 text-sm text-red-400">{actionError}</p>}
        </div>
      </CardContent>
    </Panel>
  );
}
