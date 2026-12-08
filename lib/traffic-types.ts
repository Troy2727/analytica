// How a visit reached the site: its source, medium and campaign (from the link's
// utm_ tags, else from the referring site) and the traffic type they add up to.
// Shared by /api/track (written once per visit) and the Sources tab.

export const TRAFFIC_TYPES = [
  "Direct",
  "Search",
  "Paid search",
  "Social",
  "Paid social",
  "Video",
  "Paid video",
  "Shopping",
  "Paid shopping",
  "AI chat",
  "Email",
  "Websites",
  "Partners",
  "Ads",
  "SMS",
  "Push",
  "Audio",
  "Other",
] as const;

export type TrafficType = (typeof TRAFFIC_TYPES)[number];

// Analytica's own site lists. An entry with a dot matches that host and its
// subdomains (t.co, mail.t.co); one without matches a host label (google →
// google.com, news.google.co.uk) or a bare source name ("google").
const SITES = {
  search: ["google", "bing", "duckduckgo", "yahoo", "baidu", "yandex", "ecosia", "brave", "startpage", "qwant", "naver"],
  social: [
    "facebook", "fb", "instagram", "twitter", "x.com", "t.co", "linkedin", "lnkd.in", "reddit", "tiktok",
    "pinterest", "threads.net", "bsky.app", "bluesky", "discord", "mastodon", "snapchat", "quora", "news.ycombinator.com",
  ],
  video: ["youtube", "youtu.be", "vimeo", "twitch", "dailymotion"],
  shopping: ["amazon", "ebay", "etsy", "shopify", "walmart", "aliexpress"],
  ai: ["chatgpt", "chat.openai.com", "perplexity", "claude.ai", "gemini.google.com", "copilot.microsoft.com", "deepseek", "grok.com"],
} as const;

type SiteKind = keyof typeof SITES;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MATCHERS = Object.fromEntries(
  Object.entries(SITES).map(([kind, entries]) => [
    kind,
    entries.map((e) => new RegExp(e.includes(".") ? `(^|\\.)${escape(e)}$` : `(^|\\.)${escape(e)}(\\.|$)`)),
  ])
) as Record<SiteKind, RegExp[]>;

const isSite = (kind: SiteKind, source: string) => MATCHERS[kind].some((re) => re.test(source));

/** Which list a source is on. AI is checked first: gemini.google.com is not a search. */
export function siteKind(source: string): SiteKind | null {
  const s = source.toLowerCase();
  return (["ai", "search", "social", "video", "shopping"] as const).find((kind) => isSite(kind, s)) ?? null;
}

const PAID = /^(.*cp.*|ppc|retargeting|paid.*)$/;
const SHOP_CAMPAIGN = /^(.*(([^a-df-z]|^)shop|shopping).*)$/;
const DISPLAY = ["display", "banner", "expandable", "interstitial", "cpm"];
const SOCIAL_MEDIUMS = ["social", "social-network", "social-media", "sm", "social network", "social media"];
const EMAIL = ["email", "e-mail", "e_mail", "e mail"];

export interface VisitOrigin {
  source: string; // "direct" when nothing says where the visit came from
  medium: string | null;
  campaign: string | null;
}

/** The traffic type for a visit's source, medium and campaign. */
export function trafficType({ source, medium, campaign }: VisitOrigin): TrafficType {
  const s = source.trim().toLowerCase();
  const m = (medium ?? "").trim().toLowerCase();
  const c = (campaign ?? "").trim().toLowerCase();
  const paid = PAID.test(m);

  if ((s === "direct" || s === "(direct)") && (!m || m === "(none)" || m === "(not set)") && !c) return "Direct";
  if (c.includes("cross-network")) return "Ads";
  if (paid && (isSite("shopping", s) || SHOP_CAMPAIGN.test(c))) return "Paid shopping";
  if (paid && isSite("search", s) && !isSite("ai", s)) return "Paid search";
  if (paid && isSite("social", s)) return "Paid social";
  if (paid && isSite("video", s)) return "Paid video";
  if (DISPLAY.includes(m) || paid) return "Ads";
  if (m === "ai" || m === "ai-assistant" || isSite("ai", s)) return "AI chat";
  if (isSite("shopping", s) || SHOP_CAMPAIGN.test(c)) return "Shopping";
  if (isSite("social", s) || SOCIAL_MEDIUMS.includes(m)) return "Social";
  if (isSite("video", s) || m.includes("video")) return "Video";
  if (isSite("search", s) || m === "organic") return "Search";
  if (["referral", "app", "link"].includes(m)) return "Websites";
  if (EMAIL.includes(s) || EMAIL.includes(m)) return "Email";
  if (m === "affiliate") return "Partners";
  if (m === "audio") return "Audio";
  if (s === "sms" || m === "sms") return "SMS";
  if (m.endsWith("push") || m.includes("mobile") || m.includes("notification") || s === "firebase") return "Push";
  return "Other";
}

/** A referrer's host without www./m., or null when missing, invalid or the site itself. */
export function referrerHost(referrer: unknown, pageHost: string): string | null {
  if (typeof referrer !== "string" || !referrer) return null;
  let host: string;
  try {
    host = new URL(referrer.includes("://") ? referrer : `https://${referrer}`).hostname.toLowerCase();
  } catch {
    return null;
  }
  const bare = (h: string) => h.replace(/^(www|m)\./, "");
  host = bare(host);
  return host && host !== bare(pageHost.toLowerCase()) ? host.slice(0, 253) : null;
}

/** The medium an untagged referral gets from the referring site's list. */
export function referralMedium(host: string): string {
  const kind = siteKind(host);
  if (kind === "search") return "organic";
  if (kind === "ai") return "ai";
  if (kind === "social") return "social";
  return "referral";
}

const TAG_MAX = 100;
/** A utm_ value as stored: trimmed, at most 100 characters, null when empty or not text. */
export function tag(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().slice(0, TAG_MAX);
  return v || null;
}

export interface VisitTags {
  referrer: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_term: string | null;
  utm_content: string | null;
}

/**
 * Source, medium, campaign and traffic type for a new visit. utm_ tags win; a
 * legacy ?utm= / ?ref= value (`legacySource`) is a source without a medium; an
 * untagged referral takes its source from the referring host.
 */
export function visitOrigin(tags: VisitTags, legacySource: string | null): VisitOrigin & { type: TrafficType } {
  let origin: VisitOrigin;
  if (tags.utm_source || tags.utm_medium || tags.utm_campaign) {
    origin = { source: tags.utm_source ?? legacySource ?? tags.referrer ?? "direct", medium: tags.utm_medium, campaign: tags.utm_campaign };
  } else if (legacySource) {
    origin = { source: legacySource, medium: null, campaign: null };
  } else if (tags.referrer) {
    origin = { source: tags.referrer, medium: referralMedium(tags.referrer), campaign: null };
  } else {
    origin = { source: "direct", medium: null, campaign: null };
  }
  return { ...origin, type: trafficType(origin) };
}
