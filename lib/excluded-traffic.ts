// Traffic the tracking endpoint drops before saving: known bots, and visitors whose IP
// address the site owner excluded (websites.excluded_ips, migration 033).

// Crawlers, headless browsers, uptime checkers, link previewers and HTTP libraries. Real
// browsers always send a user agent, so a missing one counts as a bot too. Names that real
// browsers carry (DuckDuckGo's browser, Cubot phones) are left out or excluded.
const BOT =
  /(?<!cu)bot\b|crawl|spider|slurp|archiver|headlesschrome|phantomjs|lighthouse|pagespeed|gtmetrix|pingdom|uptimerobot|statuscake|site24x7|betteruptime|facebookexternalhit|facebookcatalog|embedly|quora link preview|whatsapp|skypeuripreview|vkshare|curl\/|wget\/|python-requests|python-urllib|aiohttp|go-http-client|okhttp|java\/|libwww-perl|httpclient|axios\/|node-fetch|undici|postmanruntime|insomnia|scrapy|feedfetcher|mediapartners|apis-google|google-inspectiontool|bingpreview|google web preview|semrush|ahrefs|mj12|bytespider|perplexity|cohere-ai|diffbot/i;

export function isBot(userAgent: string | null | undefined): boolean {
  return !userAgent?.trim() || BOT.test(userAgent);
}

/** The visitor's IP address: Vercel's x-real-ip, else the first x-forwarded-for hop. */
export function clientIp(headers: Headers): string | null {
  const ip = headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0];
  return ip?.trim() || null;
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

function isIpv6(text: string): boolean {
  if (!/^[0-9a-f:.]+$/i.test(text) || !text.includes(":")) return false;
  const halves = text.split("::");
  if (halves.length > 2) return false;
  const groups = halves.flatMap((h) => (h ? h.split(":") : []));
  const last = groups[groups.length - 1];
  const v4Tail = last !== undefined && last.includes(".");
  if (v4Tail && !IPV4.test(last)) return false;
  const hex = v4Tail ? groups.slice(0, -1) : groups;
  if (!hex.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return false;
  const count = hex.length + (v4Tail ? 2 : 0);
  return halves.length === 2 ? count < 8 : count === 8;
}

/**
 * An address or range as typed in Settings, tidied ("203.0.113.0/24", "2001:db8::/32"), or
 * null when it isn't one. The database checks the same thing (inet).
 */
export function parseIpRule(text: string): string | null {
  const [address, bits, extra] = text.trim().toLowerCase().split("/");
  if (extra !== undefined || !address) return null;
  const v4 = IPV4.test(address);
  if (!v4 && !isIpv6(address)) return null;
  if (bits === undefined) return address;
  const max = v4 ? 32 : 128;
  if (!/^\d{1,3}$/.test(bits) || Number(bits) > max) return null;
  return `${address}/${Number(bits)}`;
}
