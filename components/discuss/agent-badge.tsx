import { Bot } from "lucide-react";
import Image from "next/image";
import { AGENT_NAME } from "@/lib/discussions";
import { cn } from "@/lib/utils";

/** The @Analytica agent's avatar: the logo in a gradient ring, with a pulsing dot while it answers. */
export function AgentAvatar({ working = false, className }: { working?: boolean; className?: string }) {
  return (
    <span className={cn("relative inline-flex size-8 shrink-0 rounded-full bg-gradient-to-br from-blue-400 to-emerald-400 p-px", className)}>
      <span className="flex size-full items-center justify-center rounded-full bg-navy-950">
        <Image src="/logo.svg" alt="" width={18} height={18} />
      </span>
      {working && (
        <span aria-hidden className="absolute -right-0.5 -top-0.5 flex size-2.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75 motion-reduce:animate-none" />
          <span className="relative inline-flex size-2.5 rounded-full bg-emerald-400" />
        </span>
      )}
    </span>
  );
}

/** Name line for agent messages: "Analytica · Built-in agent" with a bot glyph. */
export function AgentName() {
  return (
    <span data-testid="agent-badge" className="flex items-center gap-1.5">
      <span className="text-sm font-semibold text-white">{AGENT_NAME}</span>
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-400/20">
        <Bot className="size-3" aria-hidden />
        Built-in agent
      </span>
    </span>
  );
}
