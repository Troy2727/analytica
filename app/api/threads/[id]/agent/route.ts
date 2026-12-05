import { type NextRequest, NextResponse } from "next/server";
import { agentIntro } from "@/lib/agent-card";
import { agentCardFor, agentShouldReply, type Thread, type ThreadMessage } from "@/lib/discussions";
import { requireSiteOwner, resolveCaller } from "@/lib/webhook-auth";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The built-in @Analytica agent answers a thread: a short note and a live card
 * for the thread's moment. It only answers when the newest user message
 * mentions it and it hasn't answered since, so repeated calls add nothing.
 * Not the owner, or no such thread: 404, so the route never confirms a thread exists.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const caller = await resolveCaller(request);
  if (!caller.ok) return NextResponse.json({ error: caller.error }, { status: caller.status });
  if (!UUID.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const { data: thread, error: threadError } = await caller.db.from("threads").select("*").eq("id", id).maybeSingle();
  if (threadError) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  if (!thread) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const owner = await requireSiteOwner(request, (thread as Thread).domain);
  if (!owner.ok) return NextResponse.json({ error: owner.error }, { status: owner.status });

  const { data: messages, error: messagesError } = await owner.db
    .from("thread_messages")
    .select("author_kind, body")
    .eq("thread_id", id)
    .order("created_at", { ascending: true })
    .limit(1000);
  if (messagesError) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  if (!agentShouldReply((messages ?? []) as Pick<ThreadMessage, "author_kind" | "body">[])) {
    return NextResponse.json({ error: "not_mentioned" }, { status: 409 });
  }

  const card = agentCardFor(thread as Thread);
  const { data: reply, error: insertError } = await owner.db
    .from("thread_messages")
    .insert({ thread_id: id, author_kind: "agent", author_id: null, body: agentIntro(card), card })
    .select()
    .single();
  if (insertError) return NextResponse.json({ error: "bad_request" }, { status: 500 });
  return NextResponse.json(reply, { status: 201 });
}
