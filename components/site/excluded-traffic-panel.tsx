"use client";

import { Bot, Check, Copy, ExternalLink, Plus, ShieldOff, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Panel } from "@/components/site/panel";
import { Button } from "@/components/ui/button";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { parseIpRule } from "@/lib/excluded-traffic";
import { supabase } from "@/lib/supabase";

const MAX_RULES = 100;
const row = "rounded-lg border border-blue-400/30 bg-gradient-to-br from-blue-900/30 to-black/50 p-4";
const outline = "border-navy-800 bg-navy-900/60 text-neutral-100 hover:bg-navy-950/40 hover:text-neutral-100";

/** Visits that are never counted: bots, the owner's own browser, and excluded IP addresses. */
export default function ExcludedTrafficPanel({ domain }: { domain: string }) {
  // null: not loaded, or the column doesn't exist yet (before migration 033).
  const [rules, setRules] = useState<string[] | null>(null);
  const [draft, setDraft] = useState("");
  const [myIp, setMyIp] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const ignoreLink = `https://${domain}/?analytica=ignore`;

  useEffect(() => {
    supabase
      .from("websites")
      .select("excluded_ips")
      .eq("name", domain)
      .limit(1)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!error) setRules((data?.excluded_ips as string[] | null) ?? []);
      });
    fetch("/api/my-ip", { cache: "no-store" })
      .then((r) => r.json())
      .then((body: { ip?: string | null }) => setMyIp(body.ip ? parseIpRule(body.ip) : null))
      .catch(() => {});
  }, [domain]);

  const save = async (next: string[], done: string) => {
    if (!rules) return;
    const previous = rules;
    setRules(next);
    setMessage(null);
    const { error } = await supabase.from("websites").update({ excluded_ips: next }).eq("name", domain);
    if (error) {
      setRules(previous);
      setMessage({ text: error.message.includes("demo") ? "The demo site's excluded addresses can't be changed." : "Could not save. Try again.", ok: false });
    } else setMessage({ text: done, ok: true });
  };

  const add = (text: string) => {
    const rule = parseIpRule(text);
    if (!rule) return setMessage({ text: `"${text.trim()}" isn't an IP address or range (like 203.0.113.7 or 203.0.113.0/24).`, ok: false });
    if (rules?.includes(rule)) return setMessage({ text: `${rule} is already excluded.`, ok: false });
    if ((rules?.length ?? 0) >= MAX_RULES) return setMessage({ text: `You can exclude up to ${MAX_RULES} addresses.`, ok: false });
    setDraft("");
    save([...(rules ?? []), rule], `Visits from ${rule} won't be counted.`);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ignoreLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard blocked: the link is on screen to copy by hand
    }
  };

  return (
    <Panel>
      <CardHeader className="pb-0">
        <CardTitle className="flex items-center gap-2 text-sm text-neutral-300 md:text-base lg:text-lg">
          <ShieldOff className="h-4 w-4 md:h-5 md:w-5" />
          Excluded traffic
        </CardTitle>
        <CardDescription className="mt-2 text-neutral-400">Visits that are never counted. Visits already recorded stay as they are.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 p-4 sm:p-6">
        <div className={`${row} flex items-start gap-3`}>
          <Bot className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
          <div className="space-y-1">
            <p className="text-xs font-medium text-neutral-100 md:text-sm">Bots</p>
            <p className="text-xs text-neutral-400 md:text-sm">Known bots and crawlers are never counted.</p>
          </div>
        </div>

        <div className={`${row} space-y-3`}>
          <div className="space-y-1">
            <p className="text-xs font-medium text-neutral-100 md:text-sm">Ignore this browser</p>
            <p className="text-xs text-neutral-400 md:text-sm">
              Open this link once in each browser you use, and its visits to {domain} stop being counted. To count it again, open the same link with{" "}
              <code className="rounded bg-navy-900 px-1 text-blue-200">?analytica=track</code>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 max-w-full truncate rounded-md border border-navy-800 bg-navy-900/60 px-3 py-2 text-xs text-blue-200">{ignoreLink}</code>
            <Button type="button" variant="outline" size="sm" onClick={copy} className={outline}>
              {copied ? <Check className="mr-1.5 h-4 w-4 text-emerald-400" /> : <Copy className="mr-1.5 h-4 w-4" />}
              {copied ? "Copied" : "Copy link"}
            </Button>
            <Button asChild variant="outline" size="sm" className={outline}>
              <a href={ignoreLink} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="mr-1.5 h-4 w-4" />
                Open
              </a>
            </Button>
          </div>
        </div>

        {rules && (
          <div className={`${row} space-y-3`}>
            <div className="space-y-1">
              <p className="text-xs font-medium text-neutral-100 md:text-sm">Excluded IP addresses</p>
              <p className="text-xs text-neutral-400 md:text-sm">Visits from these addresses or ranges aren&apos;t counted. Addresses are only compared, never stored with visits.</p>
            </div>
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                add(draft);
              }}
            >
              <Input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="203.0.113.7 or 203.0.113.0/24"
                aria-label="IP address or range"
                className="w-72 max-w-full border-navy-800 bg-navy-900/40 text-neutral-100"
              />
              <Button type="submit" variant="outline" disabled={!draft.trim()} className={outline}>
                <Plus className="mr-1.5 h-4 w-4" />
                Add
              </Button>
              {myIp && !rules.includes(myIp) && (
                <Button type="button" onClick={() => add(myIp)} className="bg-gradient-to-r from-blue-500 to-emerald-500 text-white hover:opacity-90">
                  Add my IP ({myIp})
                </Button>
              )}
            </form>
            {rules.length === 0 ? (
              <p className="text-xs text-neutral-500 md:text-sm">No addresses excluded.</p>
            ) : (
              <ul aria-label="Excluded IP addresses" className="flex flex-wrap gap-2">
                {rules.map((rule) => (
                  <li key={rule} className="flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/10 py-1 pl-3 pr-1 text-xs text-emerald-100">
                    {rule}
                    {rule === myIp && <span className="text-emerald-300/70">(you)</span>}
                    <button
                      type="button"
                      aria-label={`Stop excluding ${rule}`}
                      onClick={() => save(rules.filter((r) => r !== rule), `Visits from ${rule} are counted again.`)}
                      className="rounded-full p-1 hover:bg-emerald-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {message && (
          <p role="status" className={`text-sm ${message.ok ? "text-emerald-400" : "text-red-400"}`}>
            {message.text}
          </p>
        )}
      </CardContent>
    </Panel>
  );
}
