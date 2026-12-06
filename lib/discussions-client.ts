// Browser side of discussions: row-level security limits every call to the owner's sites.

import { type Thread, type ThreadMessage, TITLE_MAX } from "@/lib/discussions";
import { supabase } from "@/lib/supabase";
import { callWebhookApi } from "@/lib/webhook-client";

export async function listThreads(domains: string[]): Promise<Thread[]> {
  if (domains.length === 0) return [];
  const { data, error } = await supabase
    .from("threads")
    .select("*")
    .in("domain", domains)
    .order("last_message_at", { ascending: false })
    .limit(500);
  if (error) throw error;
  return (data ?? []) as Thread[];
}

export async function unreadCounts(): Promise<Record<string, number>> {
  const { data, error } = await supabase.rpc("thread_unread_counts");
  if (error) throw error;
  return Object.fromEntries(((data ?? []) as { thread_id: string; unread: number }[]).map((r) => [r.thread_id, Number(r.unread)]));
}

/** The newest message of each thread, for the sidebar's preview line. Threads not in the last 300 messages are left out. */
export async function lastMessages(threadIds: string[]): Promise<Record<string, ThreadMessage>> {
  if (threadIds.length === 0) return {};
  const { data, error } = await supabase
    .from("thread_messages")
    .select("*")
    .in("thread_id", threadIds)
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) throw error;
  const latest: Record<string, ThreadMessage> = {};
  for (const m of (data ?? []) as ThreadMessage[]) {
    const seen = latest[m.thread_id];
    if (!seen || m.created_at > seen.created_at) latest[m.thread_id] = m;
  }
  return latest;
}

export async function listMessages(threadId: string): Promise<ThreadMessage[]> {
  const { data, error } = await supabase
    .from("thread_messages")
    .select("*")
    .eq("thread_id", threadId)
    .order("created_at", { ascending: true })
    .limit(1000);
  if (error) throw error;
  return (data ?? []) as ThreadMessage[];
}

export async function createThread(input: {
  domain: string;
  title: string;
  anchor_at?: string | null;
  marker_id?: string | null;
}): Promise<Thread> {
  const { data, error } = await supabase
    .from("threads")
    .insert({ domain: input.domain, title: input.title, anchor_at: input.anchor_at ?? null, marker_id: input.marker_id ?? null })
    .select()
    .single();
  if (error) throw error;
  return data as Thread;
}

/** The marker's thread if there is one, else a new one named after the marker. */
export async function threadForMarker(domain: string, marker: { id: string; label: string; at: string }): Promise<Thread> {
  const { data, error } = await supabase.from("threads").select("*").eq("marker_id", marker.id).maybeSingle();
  if (error) throw error;
  if (data) return data as Thread;
  return createThread({ domain, title: marker.label.slice(0, TITLE_MAX), anchor_at: marker.at, marker_id: marker.id });
}

export async function postMessage(threadId: string, authorId: string, body: string): Promise<ThreadMessage> {
  const { data, error } = await supabase
    .from("thread_messages")
    .insert({ thread_id: threadId, author_kind: "user", author_id: authorId, body })
    .select()
    .single();
  if (error) throw error;
  return data as ThreadMessage;
}

export async function deleteThread(id: string): Promise<void> {
  const { error } = await supabase.from("threads").delete().eq("id", id);
  if (error) throw error;
}

export async function markRead(threadId: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from("thread_reads")
    .upsert({ user_id: userId, thread_id: threadId, read_at: new Date().toISOString() }, { onConflict: "user_id,thread_id" });
  if (error) throw error;
}

/** Ask the agent to answer the thread; the route checks that it was mentioned and hasn't answered yet. */
export function askAgent(threadId: string) {
  return callWebhookApi<ThreadMessage>(`/api/threads/${encodeURIComponent(threadId)}/agent`, { method: "POST" });
}
