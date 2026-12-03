import { test, expect, type Page } from "@playwright/test";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError, bearerKey, createRateLimiter, handleV1, parseLimit, periodWindow } from "@/lib/api-v1";
import { CLI_VERSION, KEY_PLACEHOLDER, packageUrl, setups } from "@/lib/connect-ai";
import { main, VERSION } from "../cli/src/cli.mjs";
import { createClient } from "../cli/src/client.mjs";
import { handleMessage, TOOLS } from "../cli/src/mcp.mjs";

// --- An in-memory stand-in for the service-role Supabase client ---------------

type Row = Record<string, unknown>;
type Rpc = (args: Row) => unknown;

function fakeDb(tables: Record<string, Row[]>, rpcs: Record<string, Rpc> = {}) {
  const calls: { rpc: string; args: Row }[] = [];
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let limit = Infinity;
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] === v)), q),
      gte: (k: string, v: string) => ((rows = rows.filter((r) => String(r[k]) >= v)), q),
      lt: (k: string, v: string) => ((rows = rows.filter((r) => String(r[k]) < v)), q),
      order: (k: string, o?: { ascending?: boolean }) => {
        rows.sort((a, b) => String(a[k]).localeCompare(String(b[k])) * (o?.ascending === false ? -1 : 1));
        return q;
      },
      limit: (n: number) => ((limit = n), q),
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: rows.slice(0, limit), error: null, count: rows.length }),
    };
    return q;
  };
  const rpc = (name: string, args: Row) => {
    calls.push({ rpc: name, args });
    return Promise.resolve({ data: rpcs[name]?.(args) ?? null, error: null });
  };
  return { db: { from, rpc } as unknown as SupabaseClient, calls };
}

const NOW = Date.parse("2026-12-02T12:00:00Z");
const TABLES = {
  users: [
    { id: "u1", api: "key-one" },
    { id: "u2", api: "key-two" },
  ],
  websites: [
    { name: "one.test", user_id: "u1", created_at: "2026-01-01T00:00:00Z" },
    { name: "shared.test", user_id: "u1", created_at: "2026-02-01T00:00:00Z" },
    { name: "two.test", user_id: "u2", created_at: "2026-01-05T00:00:00Z" },
  ],
  js_errors: [
    { domain: "one.test", name: "TypeError", message: "x is undefined", page: "https://one.test/a", created_at: "2026-12-02T10:00:00Z" },
    { domain: "one.test", name: "TypeError", message: "x is undefined", page: "https://one.test/b", created_at: "2026-12-02T11:00:00Z" },
    { domain: "one.test", name: "Error", message: "boom", page: "https://one.test/a", created_at: "2026-12-01T09:00:00Z" },
    { domain: "one.test", name: "Error", message: "too old", page: "https://one.test/a", created_at: "2026-10-01T09:00:00Z" },
    { domain: "two.test", name: "Error", message: "not yours", page: "https://two.test/", created_at: "2026-12-02T10:00:00Z" },
  ],
  uptime_state: [{ domain: "one.test", status: "up", since: "2026-11-30T00:00:00Z", last_checked_at: "2026-12-02T11:59:00Z" }],
};
const RPCS: Record<string, Rpc> = {
  report_period_summary: () => ({
    views: 300,
    prev_views: 200,
    visitors: 120,
    prev_visitors: 0,
    top_pages: [{ label: "/", count: 200 }],
    pages_total: 4,
    top_sources: [{ label: "Direct Traffic", count: 90 }],
    sources_total: 2,
    top_countries: [{ label: "Canada", count: 50 }],
    countries_total: 3,
  }),
  live_snapshot: () => ({ now: "2026-12-02T12:00:00Z", window_seconds: 300, visitors: 3, views: 5, countries: [], feed: [] }),
  report_vitals: () => [
    { metric: "lcp", samples: 10, p75: 2100 },
    { metric: "cls", samples: 10, p75: 0.04 },
    { metric: "inp", samples: 0, p75: null },
  ],
  report_uptime: () => [{ total: 400, up: 399 }],
  report_incidents: () => [{ started_at: "2026-12-01T03:00:00Z", recovered_at: "2026-12-01T03:05:00Z", total: 1 }],
};

const v1 = (path: string, key: string | null = "key-one", query = "", db = fakeDb(TABLES, RPCS).db) =>
  handleV1(path.split("/"), new URLSearchParams(query), key, db, NOW);

async function apiError(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return { status: e.status, message: e.message };
    throw e;
  }
  throw new Error("expected an ApiError");
}

// --- Stats API rules (no network) --------------------------------------------

test.describe("stats API rules", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");

  test("A1 periods end now and compare with the window of the same length before", () => {
    const w = periodWindow(null, NOW);
    expect(w.period).toBe("7d");
    expect(Date.parse(w.to) - 1 - Date.parse(w.from)).toBe(7 * 24 * 3_600_000);
    expect(w.prevTo).toBe(w.from);
    expect(Date.parse(w.prevTo) - Date.parse(w.prevFrom)).toBe(7 * 24 * 3_600_000);
    expect(periodWindow("24h", NOW).from).toBe("2026-12-01T12:00:00.000Z");
    expect(() => periodWindow("2w", NOW)).toThrow(/period must be one of 24h, 7d, 30d, 90d, 1y/);
  });

  test("A2 limit is a whole number from 1 to 50, default 10", () => {
    expect(parseLimit(null)).toBe(10);
    expect(parseLimit("")).toBe(10);
    expect(parseLimit("50")).toBe(50);
    for (const bad of ["0", "51", "2.5", "abc", "-1"]) expect(() => parseLimit(bad)).toThrow(/limit must be/);
  });

  test("A3 the key comes only from a Bearer header", () => {
    expect(bearerKey("Bearer abc123")).toBe("abc123");
    expect(bearerKey("bearer abc123 ")).toBe("abc123");
    for (const bad of [null, "", "abc123", "Basic abc", "Bearer", "Bearer a b"]) expect(bearerKey(bad)).toBeNull();
  });

  test("A4 the rate limiter allows 60 a minute per key, then says when to retry", () => {
    const limit = createRateLimiter(60, 60_000);
    for (let i = 0; i < 60; i++) expect(limit("k", NOW + i).ok).toBe(true);
    const blocked = limit("k", NOW + 1000);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfter).toBe(59);
    expect(limit("other", NOW + 1000).ok).toBe(true); // per key
    expect(limit("k", NOW + 60_000).ok).toBe(true); // the oldest hit has aged out
  });

  test("A5 a missing or unknown key is 401, before anything is read", async () => {
    expect(await apiError(v1("sites", null))).toMatchObject({ status: 401, message: /Missing API key/ });
    expect(await apiError(v1("sites", "nope"))).toMatchObject({ status: 401, message: /Invalid API key/ });
    expect(await apiError(v1("sites/one.test/stats", "nope"))).toMatchObject({ status: 401 });
  });

  test("A6 sites lists only the key owner's websites, oldest first", async () => {
    expect((await v1("sites")).body).toEqual({
      sites: [
        { domain: "one.test", created_at: "2026-01-01T00:00:00Z" },
        { domain: "shared.test", created_at: "2026-02-01T00:00:00Z" },
      ],
    });
    expect((await v1("sites", "key-two")).body).toEqual({ sites: [{ domain: "two.test", created_at: "2026-01-05T00:00:00Z" }] });
  });

  test("A7 another account's site and a missing site get the same 404, and no data is read", async () => {
    const { db, calls } = fakeDb(TABLES, RPCS);
    const other = await apiError(v1("sites/two.test/stats", "key-one", "", db));
    const missing = await apiError(v1("sites/nowhere.test/stats", "key-one", "", db));
    expect(other.status).toBe(404);
    expect(other.message.replace("two.test", "X")).toBe(missing.message.replace("nowhere.test", "X"));
    expect(calls).toEqual([]);
  });

  test("A8 unknown endpoints and bad parameters are client errors", async () => {
    expect(await apiError(v1("sites/one.test/secrets"))).toMatchObject({ status: 404, message: /Unknown resource "secrets"/ });
    expect(await apiError(v1("nope"))).toMatchObject({ status: 404, message: /Unknown endpoint/ });
    expect(await apiError(v1("sites/one.test"))).toMatchObject({ status: 404 });
    expect(await apiError(v1("sites/one.test/stats", "key-one", "period=forever"))).toMatchObject({ status: 400 });
    expect(await apiError(v1("sites/one.test/errors", "key-one", "limit=500"))).toMatchObject({ status: 400 });
  });

  test("A9 stats passes the window and limit to the database and reports the change", async () => {
    const { db, calls } = fakeDb(TABLES, RPCS);
    const { body } = await v1("sites/one.test/stats", "key-one", "period=30d&limit=3", db);
    expect(calls[0]).toEqual({
      rpc: "report_period_summary",
      args: expect.objectContaining({ p_domain: "one.test", p_limit: 3, p_from: "2026-11-02T12:00:00.000Z" }),
    });
    expect(body).toMatchObject({
      domain: "one.test",
      period: "30d",
      visitors: 120,
      page_views: 300,
      previous: { visitors: 0, page_views: 200 },
      change_percent: { visitors: null, page_views: 50 },
      top_pages: [{ label: "/", count: 200 }],
      pages_total: 4,
    });
  });

  test("A10 errors groups the period's errors by message, most frequent first", async () => {
    const { body } = await v1("sites/one.test/errors");
    expect(body).toMatchObject({
      total: 3,
      top_errors: [
        { name: "TypeError", message: "x is undefined", count: 2, last_seen: "2026-12-02T11:00:00Z", pages: ["https://one.test/b", "https://one.test/a"] },
        { name: "Error", message: "boom", count: 1 },
      ],
    });
  });

  test("A11 live, performance and uptime shape the database answers", async () => {
    expect((await v1("sites/one.test/live")).body).toMatchObject({ visitors: 3, page_views: 5, window_seconds: 300, recent_page_views: [] });
    expect((await v1("sites/one.test/performance")).body).toMatchObject({
      web_vitals: [
        { metric: "lcp", p75: 2100, unit: "ms" },
        { metric: "cls", p75: 0.04, unit: "score" },
        { metric: "inp", p75: null, samples: 0 },
      ],
    });
    expect((await v1("sites/one.test/uptime")).body).toMatchObject({
      current: { status: "up" },
      checks: 400,
      uptime_percent: 99.75,
      incidents_total: 1,
      incidents: [{ started_at: "2026-12-01T03:00:00Z", recovered_at: "2026-12-01T03:05:00Z" }],
    });
    const { body } = await v1("sites/shared.test/uptime");
    expect(body).toMatchObject({ current: null });
  });
});

// --- CLI (fake network, temp config) -----------------------------------------

function fakeIo(env: Record<string, string> = {}, responses: Record<string, { status: number; body: unknown }> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const requests: { url: string; auth: string | null }[] = [];
  const fetch = async (url: URL, init: { headers: Record<string, string> }) => {
    requests.push({ url: url.toString(), auth: init.headers.Authorization ?? null });
    const hit = Object.entries(responses).find(([path]) => url.pathname === path);
    const { status, body } = hit ? hit[1] : { status: 404, body: { error: "Unknown endpoint." } };
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
  const config = join(mkdtempSync(join(tmpdir(), "analytica-cli-")), "config.json");
  const io = {
    stdin: { isTTY: true },
    stdout: { write: (s: string) => out.push(s) },
    stderr: { write: (s: string) => err.push(s) },
    env: { ANALYTICA_CONFIG: config, ...env },
    fetch,
  };
  return { io, out, err, requests, config };
}

const STATS_BODY = {
  domain: "one.test",
  period: "7d",
  visitors: 1234,
  page_views: 5000,
  change_percent: { visitors: 12.5, page_views: null },
  top_pages: [{ label: "/", count: 4000 }],
  pages_total: 3,
  top_sources: [],
  sources_total: 0,
  top_countries: [{ label: "Canada", count: 10 }],
  countries_total: 1,
};

test.describe("analytica CLI", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");

  test("C1 --json prints exactly one JSON object with the API's answer", async () => {
    const { io, out, requests } = fakeIo({ ANALYTICA_API_KEY: "k1" }, { "/api/v1/sites/one.test/stats": { status: 200, body: STATS_BODY } });
    expect(await main(["stats", "one.test", "--period", "7d", "-n", "5", "--json"], io)).toBe(0);
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0])).toEqual(STATS_BODY);
    expect(requests).toEqual([{ url: "https://analytica-phi.vercel.app/api/v1/sites/one.test/stats?period=7d&limit=5", auth: "Bearer k1" }]);
  });

  test("C2 text output reads as sentences and tables", async () => {
    const { io, out } = fakeIo({ ANALYTICA_API_KEY: "k1" }, { "/api/v1/sites/one.test/stats": { status: 200, body: STATS_BODY } });
    expect(await main(["stats", "one.test"], io)).toBe(0);
    expect(out[0]).toContain("one.test, last 7 days");
    expect(out[0]).toMatch(/Visitors\s+1,234\s+\(\+12\.5% vs the period before\)/);
    expect(out[0]).toContain("(no earlier data)");
    expect(out[0]).toContain("…and 2 more");
    expect(out[0]).toContain("(no sources yet)");
  });

  test("C3 failures print {error} with --json, or a message on stderr, and exit 1", async () => {
    const answer = { "/api/v1/sites": { status: 401, body: { error: "Invalid API key. Find yours in Analytica under Settings." } } };
    let t = fakeIo({ ANALYTICA_API_KEY: "bad" }, answer);
    expect(await main(["sites", "--json"], t.io)).toBe(1);
    expect(JSON.parse(t.out[0])).toEqual({ error: "Invalid API key. Find yours in Analytica under Settings." });

    t = fakeIo({ ANALYTICA_API_KEY: "bad" }, answer);
    expect(await main(["sites"], t.io)).toBe(1);
    expect(t.out).toEqual([]);
    expect(t.err.join("")).toContain("Invalid API key");

    t = fakeIo({});
    expect(await main(["sites", "--json"], t.io)).toBe(1);
    expect(JSON.parse(t.out[0]).error).toMatch(/No API key/);
    expect(t.requests).toEqual([]);

    for (const argv of [["stats", "--json"], ["stats", "x", "--period", "2w", "--json"], ["stats", "x", "--limit", "0", "--json"], ["frobnicate", "--json"], ["stats", "x", "--bogus", "--json"]]) {
      t = fakeIo({ ANALYTICA_API_KEY: "k1" });
      expect(await main(argv, t.io), argv.join(" ")).toBe(1);
      expect(Object.keys(JSON.parse(t.out[0]))).toEqual(["error"]);
      expect(t.requests).toEqual([]);
    }
  });

  test("C4 login checks the key before saving it; logout removes it", async () => {
    const ok = { "/api/v1/sites": { status: 200, body: { sites: [{ domain: "one.test" }] } } };
    let t = fakeIo({}, { "/api/v1/sites": { status: 401, body: { error: "Invalid API key." } } });
    expect(await main(["login", "wrong-key"], t.io)).toBe(1);
    expect(existsSync(t.config)).toBe(false);

    t = fakeIo({}, ok);
    expect(await main(["login", "good-key", "--url", "http://localhost:3939/"], t.io)).toBe(0);
    expect(JSON.parse(readFileSync(t.config, "utf8"))).toEqual({ apiKey: "good-key", url: "http://localhost:3939" });
    expect(t.out[0]).toContain("1 site on this account");

    const later = { ...t.io, fetch: t.io.fetch };
    const out2: string[] = [];
    later.stdout = { write: (s: string) => out2.push(s) };
    expect(await main(["status", "--json"], later)).toBe(0);
    expect(JSON.parse(out2[0])).toMatchObject({ ok: true, url: "http://localhost:3939", sites: 1 });
    expect(t.requests.at(-1)).toEqual({ url: "http://localhost:3939/api/v1/sites", auth: "Bearer good-key" });

    expect(await main(["logout"], t.io)).toBe(0);
    expect(existsSync(t.config)).toBe(false);
  });

  test("C5 the key is never sent over plain http to another computer", () => {
    expect(() => createClient({ apiKey: "k", url: "http://analytica.example" })).toThrow(/Refusing to send your API key/);
    expect(() => createClient({ apiKey: "k", url: "http://localhost:3000" })).not.toThrow();
    expect(() => createClient({ apiKey: "k", url: "https://analytica.example" })).not.toThrow();
  });

  test("C6 help lists every command; versions agree everywhere", async () => {
    const { io, out } = fakeIo();
    expect(await main(["--help"], io)).toBe(0);
    for (const c of ["login", "logout", "status", "sites", "stats", "live", "errors", "performance", "uptime"]) expect(out[0]).toContain(`  ${c} `);
    const pkg = JSON.parse(readFileSync("cli/package.json", "utf8"));
    expect(VERSION).toBe(pkg.version);
    expect(CLI_VERSION).toBe(pkg.version);
    expect(readFileSync("skills/analytica/SKILL.md", "utf8")).toContain(`analytica-cli-${pkg.version}.tgz`);
  });
});

// --- MCP server ---------------------------------------------------------------

interface McpReply {
  id: unknown;
  result?: {
    protocolVersion?: string;
    tools?: { name: string; annotations: Record<string, unknown>; inputSchema: { type: string; required?: string[] } }[];
    content?: { type: string; text: string }[];
    structuredContent?: unknown;
    isError?: boolean;
  };
  error?: { code: number; message: string };
}
const send = (message: object, deps: object = {}) => handleMessage(message, deps) as Promise<McpReply | null>;

test.describe("analytica MCP server", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");

  const rpc = (id: number, method: string, params?: unknown) => ({ jsonrpc: "2.0", id, method, params });

  test("M1 initialize agrees on a protocol version and offers tools", async () => {
    const reply = await send(rpc(1, "initialize", { protocolVersion: "2025-03-26", capabilities: {} }), {});
    expect(reply).toMatchObject({ id: 1, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "analytica" } } });
    const newer = await send(rpc(2, "initialize", { protocolVersion: "2099-01-01" }), {});
    expect(newer?.result?.protocolVersion).toBe("2025-06-18");
    expect(await send({ jsonrpc: "2.0", method: "notifications/initialized" }, {})).toBeNull();
    expect(await send(rpc(3, "ping"), {})).toEqual({ jsonrpc: "2.0", id: 3, result: {} });
    expect((await send(rpc(4, "resources/list"), {}))?.error?.code).toBe(-32601);
  });

  test("M2 every tool is read-only, has a schema, and maps to a CLI command", async () => {
    const reply = await send(rpc(1, "tools/list"), {});
    const tools = reply?.result?.tools ?? [];
    expect(tools.map((t) => t.name)).toEqual(["list_sites", "get_stats", "get_live_visitors", "get_errors", "get_performance", "get_uptime"]);
    for (const t of tools) {
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      expect(t.inputSchema.type).toBe("object");
      expect(t).not.toHaveProperty("command");
    }
    for (const t of TOOLS.slice(1)) expect(t.inputSchema.required).toEqual(["domain"]);
  });

  test("M3 a tool call runs the CLI command and returns its JSON", async () => {
    const { io, requests } = fakeIo({ ANALYTICA_API_KEY: "k9" }, { "/api/v1/sites/one.test/stats": { status: 200, body: STATS_BODY } });
    const reply = await send(rpc(5, "tools/call", { name: "get_stats", arguments: { domain: "one.test", period: "30d", limit: 3 } }), io);
    expect(reply?.result?.isError).toBeUndefined();
    expect(reply?.result?.structuredContent).toEqual(STATS_BODY);
    expect(JSON.parse(reply?.result?.content?.[0].text ?? "")).toEqual(STATS_BODY);
    expect(requests).toEqual([{ url: "https://analytica-phi.vercel.app/api/v1/sites/one.test/stats?period=30d&limit=3", auth: "Bearer k9" }]);
  });

  test("M4 tool failures come back as tool errors the model can read", async () => {
    let reply = await send(rpc(6, "tools/call", { name: "get_stats", arguments: {} }), fakeIo({ ANALYTICA_API_KEY: "k" }).io);
    expect(reply?.result).toMatchObject({ isError: true, content: [{ type: "text", text: expect.stringMatching(/Which site\?/) }] });
    reply = await send(rpc(7, "tools/call", { name: "list_sites", arguments: {} }), fakeIo({}).io);
    expect(reply?.result?.content?.[0].text).toMatch(/No API key/);
    reply = await send(rpc(8, "tools/call", { name: "drop_tables", arguments: {} }), fakeIo({ ANALYTICA_API_KEY: "k" }).io);
    expect(reply?.result).toMatchObject({ isError: true, content: [{ text: "Unknown tool: drop_tables" }] });
  });
});

// --- Settings setup snippets --------------------------------------------------

test.describe("connect your AI snippets", () => {
  test.skip(({ isMobile }) => isMobile, "pure logic: desktop project only");

  test("S1 every setup starts analytica-mcp from this site's package with the user's key", () => {
    const origin = "https://analytica-phi.vercel.app";
    const all = setups(origin, "abc123");
    expect(all.map((s) => s.id)).toEqual(["claude-code", "claude-desktop", "cursor", "codex", "gemini", "terminal"]);
    for (const s of all) expect(s.code).toContain(packageUrl(origin));
    for (const s of all.filter((s) => s.id !== "terminal")) {
      expect(s.code).toContain("abc123");
      expect(s.code).toContain("analytica-mcp");
    }
    const desktop = JSON.parse(all[1].code);
    expect(desktop.mcpServers.analytica).toEqual({
      command: "npx",
      args: ["-y", `--package=${origin}/cli/analytica-cli-${CLI_VERSION}.tgz`, "analytica-mcp"],
      env: { ANALYTICA_API_KEY: "abc123", ANALYTICA_URL: origin },
    });
    expect(all[0].code).toBe(
      `claude mcp add --scope user --env ANALYTICA_API_KEY=abc123 --env ANALYTICA_URL=${origin} analytica -- npx -y --package=${origin}/cli/analytica-cli-${CLI_VERSION}.tgz analytica-mcp`
    );
    expect(all[3].code).toContain('env = { ANALYTICA_API_KEY = "abc123", ANALYTICA_URL = "https://analytica-phi.vercel.app" }');
    expect(all[5].code).toContain("analytica login\n"); // default address: no --url
    expect(all[5].code).not.toContain("abc123"); // the terminal flow asks for the key instead
  });

  test("S2 without a key the setups show a placeholder; another address is passed through", () => {
    const all = setups("http://localhost:3000", null);
    for (const s of all.filter((s) => s.id !== "terminal")) expect(s.code).toContain(KEY_PLACEHOLDER);
    expect(all[5].code).toContain("analytica login --url http://localhost:3000");
  });
});

// --- Live site (read-only) ----------------------------------------------------

test.describe("stats API on the server", () => {
  test.skip(({ isMobile }) => isMobile, "API checks: desktop project only");

  test("P1 asks for a key and never caches", async ({ request }) => {
    for (const [path, headers] of [
      ["/api/v1/sites", {}],
      ["/api/v1/sites/example.com/stats", {}],
      ["/api/v1/sites", { Authorization: "Bearer not-a-real-key-e2e" }],
    ] as const) {
      const res = await request.get(path, { headers });
      expect(res.status(), path).toBe(401);
      expect(res.headers()["cache-control"]).toContain("no-store");
      expect(Object.keys(await res.json())).toEqual(["error"]);
    }
  });

  test("P2 serves the CLI package and the skill it documents", async ({ request }) => {
    const pkg = await request.get(`/cli/analytica-cli-${CLI_VERSION}.tgz`);
    expect(pkg.status()).toBe(200);
    const bytes = await pkg.body();
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]); // gzip
    const skill = await request.get("/cli/SKILL.md");
    expect(skill.status()).toBe(200);
    expect(await skill.text()).toContain("name: analytica");
  });
});

const DEMO_EMAIL = "demo@example.com";
const DEMO_PASSWORD = "AnalyticaDemo2026!";
const DEMO_SITE = "analytica-phi.vercel.app";

async function openSettings(page: Page) {
  await page.goto("/sign-in");
  await page.locator('input[type="email"]').fill(DEMO_EMAIL);
  await page.locator('input[type="password"]').fill(DEMO_PASSWORD);
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15_000 });
  await page.goto("/settings");
  await expect(page.getByText("Connect your AI")).toBeVisible({ timeout: 15_000 });
}

test("P3 settings shows the setup for each AI app, filled in for this site", async ({ page, baseURL }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openSettings(page);
  const origin = new URL(baseURL!).origin;

  await expect(page.getByTestId("connect-ai-claude-code")).toContainText(`claude mcp add --scope user`);
  await expect(page.getByTestId("connect-ai-claude-code")).toContainText(packageUrl(origin));
  for (const [tab, text] of [
    ["Claude Desktop", '"mcpServers"'],
    ["Codex (OpenAI)", "[mcp_servers.analytica]"],
    ["Gemini CLI", "~/.gemini/settings.json"],
    ["Terminal", "npm install -g"],
  ]) {
    await page.getByRole("tab", { name: tab }).click();
    await expect(page.locator('[role="tabpanel"][data-state="active"]').filter({ hasText: text })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("P4 the demo account's key reads its own site through the API", async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.use.isMobile === true, "API checks: desktop project only");
  await openSettings(page);
  const key = page.locator("#api-key");
  test.skip((await key.count()) === 0, "the demo account has no API key");
  const apiKey = await key.inputValue();
  const auth = { Authorization: `Bearer ${apiKey}` };

  const sites = await request.get("/api/v1/sites", { headers: auth });
  expect(sites.status()).toBe(200);
  expect((await sites.json()).sites.map((s: { domain: string }) => s.domain)).toContain(DEMO_SITE);

  const stats = await request.get(`/api/v1/sites/${DEMO_SITE}/stats?period=30d&limit=3`, { headers: auth });
  expect(stats.status()).toBe(200);
  const body = await stats.json();
  expect(body).toMatchObject({ domain: DEMO_SITE, period: "30d" });
  expect(typeof body.visitors).toBe("number");
  expect(body.top_pages.length).toBeLessThanOrEqual(3);

  for (const resource of ["live", "errors", "performance", "uptime"]) {
    const res = await request.get(`/api/v1/sites/${DEMO_SITE}/${resource}`, { headers: auth });
    expect(res.status(), resource).toBe(200);
  }
  const other = await request.get("/api/v1/sites/not-the-demo-site.example/stats", { headers: auth });
  expect(other.status()).toBe(404);
});
