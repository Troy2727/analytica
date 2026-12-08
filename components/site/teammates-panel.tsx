"use client";

import { Check, Copy, Crown, Mail, UserRound, UserPlus, Users, X } from "lucide-react";
import { Fragment, useCallback, useEffect, useState } from "react";
import { Panel } from "@/components/site/panel";
import { Button } from "@/components/ui/button";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemSeparator, ItemTitle } from "@/components/ui/item";
import { supabase } from "@/lib/supabase";
import { teamErrorText } from "@/lib/team-client";
import { callWebhookApi } from "@/lib/webhook-client";

const row = "rounded-lg border border-blue-400/30 bg-gradient-to-br from-blue-900/30 to-black/50 p-4";
const outline = "border-navy-800 bg-navy-900/60 text-neutral-100 hover:bg-navy-950/40 hover:text-neutral-100";
const iconButton = "rounded-md p-1.5 text-neutral-400 hover:bg-navy-800 hover:text-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface Member {
  user_id: string;
  email: string;
}
interface Invite {
  id: string;
  email: string;
  expires_at: string;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** Owner view: invite teammates who can view this site, and see or remove who has access. */
export default function TeammatesPanel({ domain }: { domain: string }) {
  const [websiteId, setWebsiteId] = useState<string | null>(null);
  const [ownerEmail, setOwnerEmail] = useState<string | null>(null);
  // null: not loaded, or the tables don't exist yet (before migration 035).
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async (id: string) => {
    const [m, i] = await Promise.all([
      supabase.from("website_members").select("user_id, email").eq("website_id", id).order("created_at"),
      supabase.from("website_invites").select("id, email, expires_at").eq("website_id", id).is("accepted_at", null).gt("expires_at", new Date().toISOString()).order("created_at"),
    ]);
    if (m.error || i.error) return;
    setMembers(m.data);
    setInvites(i.data);
  }, []);

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data: auth }) => {
      if (!auth.user) return;
      setOwnerEmail(auth.user.email ?? null);
      const { data: site } = await supabase.from("websites").select("id").eq("name", domain).eq("user_id", auth.user.id).order("created_at").limit(1).maybeSingle();
      if (!site) return;
      setWebsiteId(site.id);
      load(site.id);
    });
  }, [domain, load]);

  const invite = async () => {
    setSending(true);
    setMessage(null);
    setLink(null);
    const result = await callWebhookApi<{ link: string; emailed: boolean }>("/api/team/invite", { method: "POST", body: JSON.stringify({ domain, email: draft }) });
    setSending(false);
    if (!result.ok) {
      setMessage({ text: teamErrorText(result.error), ok: false });
      return;
    }
    const to = draft.trim();
    setDraft("");
    setLink(result.data.link);
    setCopied(false);
    setMessage({ text: result.data.emailed ? `Invite sent to ${to}.` : `Invite created for ${to}. Email isn't set up, so send them the link below.`, ok: true });
    if (websiteId) load(websiteId);
  };

  const remove = async (member: Member) => {
    const { error } = await supabase.from("website_members").delete().eq("website_id", websiteId!).eq("user_id", member.user_id);
    setMessage(error ? { text: "Couldn't remove them. Try again.", ok: false } : { text: `${member.email} can no longer view ${domain}.`, ok: true });
    if (!error) load(websiteId!);
  };

  const cancel = async (item: Invite) => {
    const { error } = await supabase.from("website_invites").delete().eq("id", item.id);
    setMessage(error ? { text: "Couldn't cancel the invite. Try again.", ok: false } : { text: `Invite to ${item.email} cancelled.`, ok: true });
    if (!error) load(websiteId!);
  };

  if (!members) return null;

  return (
    <Panel>
      <CardHeader className="pb-0">
        <CardTitle className="flex items-center gap-2 text-sm text-neutral-300 md:text-base lg:text-lg">
          <Users className="h-4 w-4 md:h-5 md:w-5" />
          Teammates
        </CardTitle>
        <CardDescription className="mt-2 text-neutral-400">
          People you invite can view every report for {domain}. They can&apos;t change settings, goals or health targets.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 p-4 sm:p-6">
        <form
          className={`${row} flex flex-wrap gap-2`}
          onSubmit={(e) => {
            e.preventDefault();
            invite();
          }}
        >
          <Input
            type="email"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="teammate@example.com"
            aria-label="Teammate's email address"
            className="w-72 max-w-full border-navy-800 bg-navy-900/40 text-neutral-100"
          />
          <Button type="submit" disabled={!draft.trim() || sending} className="bg-gradient-to-r from-blue-500 to-emerald-500 text-white hover:opacity-90">
            <UserPlus className="mr-1.5 h-4 w-4" />
            {sending ? "Sending…" : "Send invite"}
          </Button>
        </form>

        {link && (
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 max-w-full truncate rounded-md border border-navy-800 bg-navy-900/60 px-3 py-2 text-xs text-blue-200">{link}</code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={outline}
              onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true))}
            >
              {copied ? <Check className="mr-1.5 h-4 w-4 text-emerald-400" /> : <Copy className="mr-1.5 h-4 w-4" />}
              {copied ? "Copied" : "Copy invite link"}
            </Button>
          </div>
        )}

        <ItemGroup aria-label="People with access" className="rounded-lg border border-navy-800">
          <Item size="sm" role="listitem">
            <ItemMedia variant="icon" className="border-navy-700 bg-navy-900 text-emerald-300">
              <Crown aria-hidden />
            </ItemMedia>
            <ItemContent className="min-w-0">
              <ItemTitle className="block w-full truncate text-neutral-100">{ownerEmail ?? "You"}</ItemTitle>
              <ItemDescription className="text-xs text-neutral-400">Owner (you)</ItemDescription>
            </ItemContent>
          </Item>
          {members.map((m) => (
            <Fragment key={m.user_id}>
              <ItemSeparator className="bg-navy-800" />
              <Item size="sm" role="listitem">
                <ItemMedia variant="icon" className="border-navy-700 bg-navy-900 text-blue-300">
                  <UserRound aria-hidden />
                </ItemMedia>
                <ItemContent className="min-w-0">
                  <ItemTitle className="block w-full truncate text-neutral-100">{m.email}</ItemTitle>
                  <ItemDescription className="text-xs text-neutral-400">Can view</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <button type="button" aria-label={`Remove ${m.email}`} onClick={() => remove(m)} className={iconButton}>
                    <X className="h-4 w-4" />
                  </button>
                </ItemActions>
              </Item>
            </Fragment>
          ))}
          {invites.map((i) => (
            <Fragment key={i.id}>
              <ItemSeparator className="bg-navy-800" />
              <Item size="sm" role="listitem">
                <ItemMedia variant="icon" className="border-navy-700 bg-navy-900 text-blue-300">
                  <Mail aria-hidden />
                </ItemMedia>
                <ItemContent className="min-w-0">
                  <ItemTitle className="block w-full truncate text-neutral-300">{i.email}</ItemTitle>
                  <ItemDescription className="text-xs text-neutral-400">Invited · until {day(i.expires_at)}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <button type="button" aria-label={`Cancel invite to ${i.email}`} onClick={() => cancel(i)} className={iconButton}>
                    <X className="h-4 w-4" />
                  </button>
                </ItemActions>
              </Item>
            </Fragment>
          ))}
        </ItemGroup>

        {message && (
          <p role="status" className={`text-sm ${message.ok ? "text-emerald-400" : "text-red-400"}`}>
            {message.text}
          </p>
        )}
      </CardContent>
    </Panel>
  );
}
