import { supabase } from "@/lib/supabase";

/** Every IANA zone the browser knows, plus UTC (some runtimes omit it). */
export function timezones(): string[] {
  const zones = Intl.supportedValuesOf?.("timeZone") ?? [];
  return zones.includes("UTC") ? zones : ["UTC", ...zones];
}

/**
 * Store a website's timezone. RLS limits the update to the signed-in owner's
 * rows. Returns a message to show, or null on success.
 */
export async function saveTimezone(domain: string, zone: string): Promise<string | null> {
  const { error } = await supabase.from("websites").update({ timezone: zone }).eq("name", domain);
  if (!error) return null;
  if (error.code === "23514") return "That timezone isn't recognised.";
  if (error.message?.includes("demo website")) return "The demo site's timezone can't be changed.";
  console.error("Saving the timezone failed:", error);
  return "Couldn't save the timezone.";
}
