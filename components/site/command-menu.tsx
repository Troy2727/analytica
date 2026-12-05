"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { CalendarRange, Globe, LayoutDashboard, PanelTop, RefreshCcw, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { TIMEFRAMES } from "@/lib/timeframe";

const itemClass =
  "flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm text-neutral-300 data-[selected=true]:bg-blue-500/15 data-[selected=true]:text-white";
const groupClass =
  "px-2 pb-2 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-neutral-500";

/**
 * A ⌘K / Ctrl+K menu for the site page (cmdk, MIT): jump to a tab, change the
 * period, open another of the user's sites, or refresh.
 */
export default function CommandMenu({
  userId,
  domain,
  tabs,
  onTab,
  onTimeframe,
  onRefresh,
}: {
  userId: string;
  domain: string;
  tabs: { value: string; label: string }[];
  onTab: (tab: string) => void;
  onTimeframe: (timeframe: string) => void;
  onRefresh: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [sites, setSites] = useState<string[] | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The site list is only needed once the menu has been opened.
  useEffect(() => {
    if (!open || sites) return;
    supabase
      .from("websites")
      .select("name")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .then(({ data }) => setSites((data ?? []).map((s) => s.name).filter((name) => name !== domain)));
  }, [open, sites, userId, domain]);

  const run = (action: () => void) => {
    setOpen(false);
    action();
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Trigger
        className="flex h-10 items-center gap-2 rounded-md border border-navy-800 bg-navy-900/20 px-3 text-sm text-neutral-400 backdrop-blur-sm transition-colors hover:bg-navy-900/80 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="Open the command menu"
      >
        <Search className="size-4" />
        <span className="hidden lg:inline">Jump to…</span>
        <kbd className="hidden rounded border border-white/10 bg-white/5 px-1.5 font-sans text-[11px] text-neutral-400 lg:inline">Ctrl K</kbd>
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[15%] z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 overflow-hidden rounded-2xl border border-blue-400/20 bg-slate-950/95 shadow-2xl shadow-black/60 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <DialogPrimitive.Title className="sr-only">Command menu</DialogPrimitive.Title>
          <Command loop className="text-white">
            <div className="flex items-center gap-3 border-b border-white/10 px-4">
              <Search className="size-4 shrink-0 text-blue-300" />
              <Command.Input
                autoFocus
                placeholder="Search tabs, periods, sites…"
                className="h-12 w-full bg-transparent text-sm text-white outline-none placeholder:text-neutral-500"
              />
              <kbd className="rounded border border-white/10 bg-white/5 px-1.5 text-[11px] text-neutral-400">Esc</kbd>
            </div>
            <Command.List className="max-h-[min(60vh,380px)] overflow-y-auto py-2">
              <Command.Empty className="py-8 text-center text-sm text-neutral-500">Nothing matches.</Command.Empty>
              <Command.Group heading="Tabs" className={groupClass}>
                {tabs.map((t) => (
                  <Command.Item key={t.value} value={`tab ${t.label}`} onSelect={() => run(() => onTab(t.value))} className={itemClass}>
                    <PanelTop className="size-4 text-blue-300" />
                    {t.label}
                  </Command.Item>
                ))}
              </Command.Group>
              <Command.Group heading="Period" className={groupClass}>
                {TIMEFRAMES.map((t) => (
                  <Command.Item key={t.value} value={`period ${t.label}`} onSelect={() => run(() => onTimeframe(t.value))} className={itemClass}>
                    <CalendarRange className="size-4 text-emerald-300" />
                    {t.label}
                  </Command.Item>
                ))}
              </Command.Group>
              {sites && sites.length > 0 && (
                <Command.Group heading="Your sites" className={groupClass}>
                  {sites.map((name) => (
                    <Command.Item key={name} value={`site ${name}`} onSelect={() => run(() => router.push(`/site/${name}`))} className={itemClass}>
                      <Globe className="size-4 text-cyan-300" />
                      {name}
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              <Command.Group heading="Actions" className={groupClass}>
                <Command.Item value="refresh analytics" onSelect={() => run(onRefresh)} className={itemClass}>
                  <RefreshCcw className="size-4 text-violet-300" />
                  Refresh analytics
                </Command.Item>
                <Command.Item value="all sites dashboard" onSelect={() => run(() => router.push("/dashboard"))} className={itemClass}>
                  <LayoutDashboard className="size-4 text-violet-300" />
                  All sites
                </Command.Item>
              </Command.Group>
            </Command.List>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
