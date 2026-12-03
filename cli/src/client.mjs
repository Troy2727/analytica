// HTTP client for Analytica's read-only stats API (/api/v1).

export class CliError extends Error {}

const TIMEOUT_MS = 15_000;

const isLocal = (host) => host === "localhost" || host === "127.0.0.1" || host === "[::1]";

export function createClient({ apiKey, url }, fetchImpl = globalThis.fetch) {
  if (!apiKey) {
    throw new CliError("No API key. Run `analytica login` or set ANALYTICA_API_KEY (find the key in Analytica under Settings).");
  }
  let base;
  try {
    base = new URL(url);
  } catch {
    throw new CliError(`Not a valid Analytica address: ${url}`);
  }
  if (base.protocol !== "https:" && !(base.protocol === "http:" && isLocal(base.hostname))) {
    throw new CliError(`Refusing to send your API key over ${base.protocol}//${base.host}. Use an https:// address.`);
  }

  async function get(path, query = {}) {
    const target = new URL(`/api/v1/${path}`, base);
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== "") target.searchParams.set(k, String(v));
    let response;
    try {
      response = await fetchImpl(target, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json", "User-Agent": "analytica-cli" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const why = error?.name === "TimeoutError" ? "it took longer than 15 s" : error?.cause?.code || error?.message || "network error";
      throw new CliError(`Couldn't reach Analytica at ${base.origin} (${why}).`);
    }
    let body = null;
    try {
      body = await response.json();
    } catch {
      // fall through: a non-JSON reply is reported below
    }
    if (!response.ok) throw new CliError(body?.error || `Analytica answered ${response.status} ${response.statusText}.`);
    if (body === null) throw new CliError("Analytica sent a reply that isn't JSON. Is the address right?");
    return body;
  }

  const site = (domain) => `sites/${encodeURIComponent(domain)}`;
  return {
    origin: base.origin,
    sites: () => get("sites"),
    stats: (domain, o = {}) => get(`${site(domain)}/stats`, { period: o.period, limit: o.limit }),
    live: (domain, o = {}) => get(`${site(domain)}/live`, { limit: o.limit }),
    errors: (domain, o = {}) => get(`${site(domain)}/errors`, { period: o.period, limit: o.limit }),
    performance: (domain, o = {}) => get(`${site(domain)}/performance`, { period: o.period }),
    uptime: (domain, o = {}) => get(`${site(domain)}/uptime`, { period: o.period }),
  };
}
