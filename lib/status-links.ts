// Owner-side status page links, run in the browser under the owner's session
// (RLS limits every call to their own websites).

import { supabase } from "@/lib/supabase";

/** The public URL of a website's status page. */
export const statusUrl = (origin: string, domain: string, token: string) =>
  `${origin}/status/${encodeURIComponent(domain)}/${token}`;

/** The website's status page token, or null when it has none. */
export async function getStatusToken(websiteId: string): Promise<string | null> {
  const { data, error } = await supabase.from("status_pages").select("token").eq("website_id", websiteId).maybeSingle();
  if (error) throw error;
  return data?.token ?? null;
}

/** Create the website's link; if one already exists (double click, another tab), return that one. */
export async function createStatusToken(websiteId: string): Promise<string> {
  const { data, error } = await supabase.from("status_pages").insert({ website_id: websiteId }).select("token").single();
  if (error?.code === "23505") {
    const existing = await getStatusToken(websiteId);
    if (existing) return existing;
  }
  if (error) throw error;
  return data.token;
}

/** Delete the website's link; its URL stops working immediately. */
export async function revokeStatusToken(websiteId: string): Promise<void> {
  const { error } = await supabase.from("status_pages").delete().eq("website_id", websiteId);
  if (error) throw error;
}
