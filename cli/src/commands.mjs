// The CLI commands. Each returns { data, text }: `data` is what --json prints
// (and what the MCP tools return), `text` is the sentence-style output for people.

import { CliError } from "./client.mjs";

export const PERIODS = ["24h", "7d", "30d", "90d", "1y"];

const num = (n) => Number(n ?? 0).toLocaleString("en-US");
const pct = (p) => (p === null || p === undefined ? "no earlier data" : `${p > 0 ? "+" : ""}${p}% vs the period before`);
const PERIOD_TEXT = { "24h": "last 24 hours", "7d": "last 7 days", "30d": "last 30 days", "90d": "last 90 days", "1y": "last year" };

function table(rows, total, noun) {
  if (!rows.length) return `  (no ${noun} yet)`;
  const width = Math.max(...rows.map((r) => String(r.label).length), 4);
  const lines = rows.map((r) => `  ${String(r.label).padEnd(width)}  ${num(r.count).padStart(8)}`);
  if (total > rows.length) lines.push(`  …and ${num(total - rows.length)} more`);
  return lines.join("\n");
}

function ago(iso, now = Date.now()) {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const path = (url) => {
  try {
    return new URL(url).pathname || "/";
  } catch {
    return String(url ?? "/").split(/[?#]/)[0] || "/";
  }
};

function requireDomain(positionals, command) {
  const domain = positionals[0];
  if (!domain) throw new CliError(`Which site? Usage: analytica ${command} <domain>. List your sites with: analytica sites`);
  return domain;
}

function checkPeriod(period) {
  if (period !== undefined && !PERIODS.includes(period)) throw new CliError(`--period must be one of: ${PERIODS.join(", ")}`);
  return period;
}

function checkLimit(limit) {
  if (limit === undefined) return undefined;
  const n = Number(limit);
  if (!Number.isInteger(n) || n < 1 || n > 50) throw new CliError("--limit must be a whole number from 1 to 50");
  return n;
}

const periodOption = { period: { type: "string", short: "p", help: `time range: ${PERIODS.join(", ")} (default 7d)` } };
const limitOption = { limit: { type: "string", short: "n", help: "how many rows to list, 1-50 (default 10)" } };

export const COMMANDS = {
  status: {
    summary: "check the API key and the connection",
    usage: "analytica status",
    async run({ client, config }) {
      const { sites } = await client.sites();
      const data = { ok: true, url: client.origin, key_source: config.source, sites: sites.length };
      return { data, text: `Connected to ${client.origin} (key from ${config.source}). ${sites.length} ${sites.length === 1 ? "site" : "sites"} on this account.` };
    },
  },

  sites: {
    summary: "list the sites on your account",
    usage: "analytica sites",
    async run({ client }) {
      const data = await client.sites();
      const text = data.sites.length ? data.sites.map((s) => `  ${s.domain}`).join("\n") : "No sites yet. Add one in Analytica first.";
      return { data, text };
    },
  },

  stats: {
    summary: "visitors, page views, top pages, sources and countries",
    usage: "analytica stats <domain> [--period 7d] [--limit 10]",
    options: { ...periodOption, ...limitOption },
    async run({ client }, values, positionals) {
      const domain = requireDomain(positionals, "stats");
      const d = await client.stats(domain, { period: checkPeriod(values.period), limit: checkLimit(values.limit) });
      const text = [
        `${d.domain}, ${PERIOD_TEXT[d.period]}`,
        `  Visitors    ${num(d.visitors).padStart(10)}  (${pct(d.change_percent.visitors)})`,
        `  Page views  ${num(d.page_views).padStart(10)}  (${pct(d.change_percent.page_views)})`,
        "",
        "Top pages",
        table(d.top_pages, d.pages_total, "pages"),
        "",
        "Top sources",
        table(d.top_sources, d.sources_total, "sources"),
        "",
        "Top countries",
        table(d.top_countries, d.countries_total, "countries"),
      ].join("\n");
      return { data: d, text };
    },
  },

  live: {
    summary: "who is on the site right now (last 5 minutes)",
    usage: "analytica live <domain> [--limit 10] [--watch]",
    options: { ...limitOption, watch: { type: "boolean", short: "w", help: "keep refreshing every 5 seconds (Ctrl+C to stop)" } },
    async run({ client }, values, positionals) {
      const domain = requireDomain(positionals, "live");
      const d = await client.live(domain, { limit: checkLimit(values.limit) });
      const now = d.now ? Date.parse(d.now) : Date.now();
      const feed = d.recent_page_views.length
        ? d.recent_page_views
            .map((r) => {
              const where = [r.city, r.country].filter((p) => p && p !== "Unknown").join(", ");
              return `  ${ago(r.created_at, now).padEnd(11)} ${path(r.page)}${where ? `  (${where})` : ""}`;
            })
            .join("\n")
        : "  (no page views in the last hour)";
      const text = [
        `${d.domain}: ${num(d.visitors)} ${d.visitors === 1 ? "visitor" : "visitors"} right now (${num(d.page_views)} page views in the last ${d.window_seconds / 60} minutes)`,
        "",
        "Latest page views",
        feed,
      ].join("\n");
      return { data: d, text };
    },
  },

  errors: {
    summary: "JavaScript errors on the site, grouped by message",
    usage: "analytica errors <domain> [--period 7d] [--limit 10]",
    options: { ...periodOption, ...limitOption },
    async run({ client }, values, positionals) {
      const domain = requireDomain(positionals, "errors");
      const d = await client.errors(domain, { period: checkPeriod(values.period), limit: checkLimit(values.limit) });
      const list = d.top_errors.length
        ? d.top_errors.map((e) => `  ${String(e.count).padStart(5)}×  ${e.name}: ${e.message}\n         last ${ago(e.last_seen)} on ${e.pages.map(path).join(", ")}`).join("\n")
        : "  No errors. Nice.";
      return { data: d, text: `${d.domain}: ${num(d.total)} JavaScript ${d.total === 1 ? "error" : "errors"}, ${PERIOD_TEXT[d.period]}\n\n${list}` };
    },
  },

  performance: {
    summary: "Core Web Vitals (75th percentile)",
    usage: "analytica performance <domain> [--period 7d]",
    options: { ...periodOption },
    async run({ client }, values, positionals) {
      const domain = requireDomain(positionals, "performance");
      const d = await client.performance(domain, { period: checkPeriod(values.period) });
      const label = { lcp: "Largest Contentful Paint", inp: "Interaction to Next Paint", cls: "Cumulative Layout Shift", fcp: "First Contentful Paint", ttfb: "Time to First Byte" };
      const rows = d.web_vitals.map((v) => {
        const value = v.p75 === null ? "no data" : v.unit === "score" ? v.p75.toFixed(3) : `${num(Math.round(v.p75))} ms`;
        return `  ${(label[v.metric] ?? v.metric).padEnd(26)} ${value.padStart(10)}   (${num(v.samples)} page loads)`;
      });
      return { data: d, text: `${d.domain}: Web Vitals at the 75th percentile, ${PERIOD_TEXT[d.period]}\n\n${rows.join("\n")}` };
    },
  },

  uptime: {
    summary: "uptime percentage, current status and downtime incidents",
    usage: "analytica uptime <domain> [--period 7d]",
    options: { ...periodOption },
    async run({ client }, values, positionals) {
      const domain = requireDomain(positionals, "uptime");
      const d = await client.uptime(domain, { period: checkPeriod(values.period) });
      const current = d.current ? `${d.current.status === "up" ? "Up" : "DOWN"} since ${new Date(d.current.since).toLocaleString()}` : "not checked yet";
      const share = d.uptime_percent === null ? "no checks in this period" : `${d.uptime_percent}% (${num(d.checks_up)} of ${num(d.checks)} checks)`;
      const incidents = d.incidents.length
        ? d.incidents
            .map((i) => `  down ${new Date(i.started_at).toLocaleString()} → ${i.recovered_at ? `back ${new Date(i.recovered_at).toLocaleString()}` : "still down"}`)
            .join("\n")
        : "  No downtime.";
      return { data: d, text: `${d.domain}: ${current}\n  Uptime, ${PERIOD_TEXT[d.period]}: ${share}\n\nIncidents (${num(d.incidents_total)})\n${incidents}` };
    },
  },
};
