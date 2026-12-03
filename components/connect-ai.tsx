"use client";

import { Bot } from "lucide-react";
import CodePanel from "@/components/code-panel";
import CopyButton from "@/components/copy-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { setups } from "@/lib/connect-ai";

const TOOLS = ["list_sites", "get_stats", "get_live_visitors", "get_errors", "get_performance", "get_uptime"];

/** Copy-ready setup for using Analytica from AI apps (MCP) and the terminal (CLI). */
export default function ConnectAi({ apiKey }: { apiKey: string | null }) {
  const origin = window.location.origin;
  const all = setups(origin, apiKey);

  return (
    <div className="space-y-4">
      <p className="text-sm text-neutral-400">
        Ask your AI assistant about your sites (&ldquo;How did example.com do this week?&rdquo;, &ldquo;Any new errors?&rdquo;). It gets
        read-only tools: {TOOLS.map((t, i) => (
          <span key={t}>
            <code className="rounded bg-navy-800 px-1 py-0.5 text-xs text-neutral-300">{t}</code>
            {i < TOOLS.length - 1 ? " " : ""}
          </span>
        ))}
        . It can&apos;t change anything. Needs Node.js 18 or newer on your computer.
      </p>
      {!apiKey && (
        <p data-testid="connect-ai-no-key" className="text-sm text-yellow-400">
          Generate an API key below first; the setup fills it in for you.
        </p>
      )}
      <Tabs defaultValue={all[0].id} className="w-full">
        <TabsList className="mb-4 flex h-auto w-full flex-wrap justify-start gap-1 bg-navy-800 p-1">
          {all.map((s) => (
            <TabsTrigger key={s.id} value={s.id} className="data-[state=active]:bg-navy-700 data-[state=active]:text-neutral-100">
              {s.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {all.map((s) => (
          <TabsContent
            key={s.id}
            value={s.id}
            data-testid={`connect-ai-${s.id}`}
            className="overflow-hidden rounded-xl border border-blue-400/20 bg-gradient-to-br from-blue-900/20 to-black p-4"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <span className="flex items-start gap-2 text-sm text-neutral-300">
                <Bot className="mt-0.5 h-4 w-4 shrink-0 text-neutral-400" />
                {s.where}
              </span>
              <CopyButton text={s.code} what={`${s.label} setup`} className="shrink-0 border-navy-700" />
            </div>
            <CodePanel code={s.code} language={s.language} />
            {s.windows && <p className="mt-3 text-xs text-neutral-500">{s.windows}</p>}
          </TabsContent>
        ))}
      </Tabs>
      <p className="text-xs text-neutral-400">
        <span className="font-semibold text-yellow-400">Keep it private:</span> the setup contains your API key. Regenerating the
        key disconnects every AI app until you paste the new setup. ChatGPT and claude.ai in the browser need a hosted connection,
        which isn&apos;t available yet; their desktop and command-line apps above work now.
      </p>
    </div>
  );
}
