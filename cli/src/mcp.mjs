// Analytica MCP server: lets AI assistants (Claude Code, Claude Desktop, Cursor,
// Codex, Gemini CLI, ...) read your Analytica stats. It speaks the Model Context
// Protocol over stdio (JSON-RPC 2.0, one message per line). Each tool runs the
// matching `analytica` CLI command (commands.mjs), so the CLI and the tools
// always agree. Standard library only. Every tool is read-only.

import { createClient } from "./client.mjs";
import { COMMANDS, PERIODS } from "./commands.mjs";
import { loadConfig } from "./config.mjs";
import { VERSION } from "./cli.mjs";

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const DOMAIN = { type: "string", description: "The site's domain exactly as list_sites returns it, e.g. example.com." };
const PERIOD = { type: "string", enum: PERIODS, description: "Time range ending now. Default 7d." };
const LIMIT = { type: "integer", minimum: 1, maximum: 50, description: "How many rows to list. Default 10." };
const schema = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const TOOLS = [
  {
    name: "list_sites",
    command: "sites",
    description: "List the websites on the user's Analytica account. Call this first to get the domain the other tools need.",
    inputSchema: schema({}),
  },
  {
    name: "get_stats",
    command: "stats",
    description:
      "Traffic for one site over a period: visitors, page views, change versus the previous period of the same length, and top pages, traffic sources and countries. Visitors are distinct browser sessions; page views count every page load. change_percent is null when the previous period had no traffic, which is not the same as 0% change.",
    inputSchema: schema({ domain: DOMAIN, period: PERIOD, limit: LIMIT }, ["domain"]),
  },
  {
    name: "get_live_visitors",
    command: "live",
    description: "Who is on the site right now: visitors and page views in the last 5 minutes, their countries, and the latest page views of the last hour.",
    inputSchema: schema({ domain: DOMAIN, limit: LIMIT }, ["domain"]),
  },
  {
    name: "get_errors",
    command: "errors",
    description:
      "JavaScript errors visitors hit on the site, grouped by error name and message, with counts, last seen time and up to 5 pages each. total counts every error in the period; the groups are built from only the newest 1000 (grouped_from), so group counts can add up to less than total.",
    inputSchema: schema({ domain: DOMAIN, period: PERIOD, limit: LIMIT }, ["domain"]),
  },
  {
    name: "get_performance",
    command: "performance",
    description:
      "Core Web Vitals at the 75th percentile (LCP, INP, CLS, FCP, TTFB) for the site, with the sample count behind each. Google's 'good' thresholds: LCP ≤ 2500 ms, INP ≤ 200 ms, CLS ≤ 0.1. p75 is null for a metric no page load reported.",
    inputSchema: schema({ domain: DOMAIN, period: PERIOD }, ["domain"]),
  },
  {
    name: "get_uptime",
    command: "uptime",
    description:
      "Whether the site is up right now, its uptime percentage over the period, and its downtime incidents. uptime_percent is null when the site had no checks in the period, and current is null until the first check. incidents lists at most the first 20 in the period, oldest first; incidents_total gives the full count.",
    inputSchema: schema({ domain: DOMAIN, period: PERIOD }, ["domain"]),
  },
].map((t) => ({ ...t, annotations: { title: t.name.replace(/_/g, " "), ...READ_ONLY } }));

/** Runs one tool through its CLI command and returns the MCP tool result. */
export async function callTool(name, args, { env = process.env, fetch = globalThis.fetch } = {}) {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
  try {
    const config = loadConfig(env);
    const client = createClient(config, fetch);
    const values = {
      period: args?.period,
      limit: args?.limit === undefined ? undefined : String(args.limit),
    };
    const positionals = args?.domain ? [String(args.domain)] : [];
    const { data } = await COMMANDS[tool.command].run({ client, config }, values, positionals);
    return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data };
  } catch (error) {
    return { content: [{ type: "text", text: error?.message ?? String(error) }], isError: true };
  }
}

/** A tool as clients see it: everything but the CLI command it runs. */
const publicTool = (t) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== "command"));

/** Handles one JSON-RPC message. Returns the response, or null for notifications. */
export async function handleMessage(message, deps) {
  const { id, method, params } = message ?? {};
  const isRequest = id !== undefined && id !== null;
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  const err = (code, text) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message: text } });

  if (typeof method !== "string") return err(-32600, "Invalid request");
  if (!isRequest) return null; // notifications/initialized, notifications/cancelled, ...

  switch (method) {
    case "initialize": {
      const asked = params?.protocolVersion;
      return ok({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "analytica", title: "Analytica", version: VERSION },
        instructions:
          "Read-only access to the user's Analytica website analytics. Start with list_sites, then pass a domain to the other tools. Periods: 24h, 7d, 30d, 90d, 1y, each ending now. The API allows about 60 requests a minute per key.",
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS.map(publicTool) });
    case "tools/call":
      return ok(await callTool(params?.name, params?.arguments ?? {}, deps));
    default:
      return err(-32601, `Method not found: ${method}`);
  }
}

/** Reads newline-delimited JSON-RPC from `input` and writes replies to `output`. */
export function serve({ input = process.stdin, output = process.stdout, ...deps } = {}) {
  let buffer = "";
  const send = (reply) => reply && output.write(JSON.stringify(reply) + "\n");
  input.setEncoding?.("utf8");
  input.on("data", (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
        continue;
      }
      handleMessage(message, deps).then(send, (e) => send({ jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32603, message: String(e?.message ?? e) } }));
    }
  });
}
