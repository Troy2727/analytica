// `analytica` command line: one sentence-style answer for people, or one JSON
// object with --json (for scripts and AI agents). Failures print
// {"error": "..."} with --json, or the message on stderr, and exit with code 1.

import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { CliError, createClient } from "./client.mjs";
import { COMMANDS } from "./commands.mjs";
import { clearConfig, configPath, DEFAULT_URL, loadConfig, saveConfig } from "./config.mjs";

export const VERSION = "0.1.0";
const WATCH_MS = 5000;

const common = { json: { type: "boolean", help: "print one JSON object instead of text" } };

const ACCOUNT = {
  login: {
    summary: "save your API key on this computer",
    usage: "analytica login [api-key] [--url https://...]",
    options: { url: { type: "string", help: `Analytica address (default ${DEFAULT_URL})` } },
  },
  logout: { summary: "remove the saved API key", usage: "analytica logout" },
};

function usage() {
  const all = { ...ACCOUNT, ...COMMANDS };
  const width = Math.max(...Object.keys(all).map((k) => k.length));
  return [
    "Read your Analytica stats from the terminal.",
    "",
    "Usage: analytica <command> [options]",
    "",
    "Commands:",
    ...Object.entries(all).map(([name, c]) => `  ${name.padEnd(width)}  ${c.summary}`),
    "",
    "Add --json to any command for machine-readable output.",
    "Run `analytica <command> --help` for a command's options.",
    "The API key comes from ANALYTICA_API_KEY or `analytica login`; ANALYTICA_URL overrides the address.",
  ].join("\n");
}

function commandHelp(name, c) {
  const options = { ...c.options, ...common };
  const flags = Object.entries(options).map(([k, o]) => [`${o.short ? `-${o.short}, ` : "    "}--${k}${o.type === "string" ? " <value>" : ""}`, o.help]);
  const width = Math.max(...flags.map(([f]) => f.length));
  const lines = flags.map(([f, help]) => `  ${f.padEnd(width)}  ${help}`);
  return [`analytica ${name}: ${c.summary}`, "", `Usage: ${c.usage}`, "", "Options:", ...lines].join("\n");
}

/** parseArgs wants only its own keys in each option. */
const parseOptions = (options) =>
  Object.fromEntries(Object.entries(options).map(([k, { type, short }]) => [k, short ? { type, short } : { type }]));

async function readKey(io) {
  if (!io.stdin.isTTY) {
    let text = "";
    for await (const chunk of io.stdin) text += chunk;
    return text.trim();
  }
  const rl = createInterface({ input: io.stdin, output: io.stderr });
  try {
    return (await rl.question("Paste your Analytica API key (Settings → API Key Management): ")).trim();
  } finally {
    rl.close();
  }
}

async function login(values, positionals, io) {
  const apiKey = positionals[0] || (await readKey(io));
  if (!apiKey) throw new CliError("No API key given.");
  const url = (values.url || io.env.ANALYTICA_URL || DEFAULT_URL).replace(/\/+$/, "");
  const client = createClient({ apiKey, url }, io.fetch);
  const { sites } = await client.sites(); // proves the key works before saving it
  const path = saveConfig({ apiKey, url }, io.env);
  return {
    data: { ok: true, url: client.origin, saved_to: path, sites: sites.length },
    text: `Logged in to ${client.origin}. ${sites.length} ${sites.length === 1 ? "site" : "sites"} on this account. Key saved to ${path}.`,
  };
}

function logout(io) {
  const { path, had } = clearConfig(io.env);
  return { data: { ok: true, removed: had ? path : null }, text: had ? `Removed the saved key (${path}).` : `No saved key at ${configPath(io.env)}.` };
}

/** Runs one command. Returns the exit code; output goes through io.stdout / io.stderr. */
export async function main(argv, io) {
  const name = argv[0];
  const wantsJson = argv.includes("--json");
  const print = (s) => io.stdout.write(s + "\n");

  if (!name || name === "--help" || name === "-h" || name === "help") {
    print(usage());
    return 0;
  }
  if (name === "--version" || name === "-v") {
    print(VERSION);
    return 0;
  }

  const command = ACCOUNT[name] ?? COMMANDS[name];
  try {
    if (!command) throw new CliError(`Unknown command "${name}". Run \`analytica --help\` to see the commands.`);
    if (argv.includes("--help") || argv.includes("-h")) {
      print(commandHelp(name, command));
      return 0;
    }
    let parsed;
    try {
      parsed = parseArgs({ args: argv.slice(1), options: parseOptions({ ...command.options, ...common }), allowPositionals: true, strict: true });
    } catch (error) {
      throw new CliError(`${error.message}. Run \`analytica ${name} --help\`.`);
    }
    const { values, positionals } = parsed;

    let result;
    if (name === "login") result = await login(values, positionals, io);
    else if (name === "logout") result = logout(io);
    else {
      const config = loadConfig(io.env);
      const client = createClient(config, io.fetch);
      const run = () => command.run({ client, config }, values, positionals);
      if (values.watch) return await watch(run, values.json, io);
      result = await run();
    }
    print(values.json ? JSON.stringify(result.data) : result.text);
    return 0;
  } catch (error) {
    const message = error instanceof CliError ? error.message : `Unexpected error: ${error?.message ?? error}`;
    if (wantsJson) print(JSON.stringify({ error: message }));
    else io.stderr.write(message + "\n");
    return 1;
  }
}

/** `live --watch`: redraw every 5 s (one JSON line per refresh with --json) until Ctrl+C. */
async function watch(run, json, io) {
  for (;;) {
    try {
      const result = await run();
      if (json) io.stdout.write(JSON.stringify(result.data) + "\n");
      else io.stdout.write(`\x1b[2J\x1b[H${result.text}\n\nRefreshing every 5 s. Ctrl+C to stop.\n`);
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      // A dropped connection shouldn't end the watch: say so and try again next round.
      if (json) io.stdout.write(JSON.stringify({ error: error.message }) + "\n");
      else io.stderr.write(`${error.message} Retrying in 5 s.\n`);
    }
    await new Promise((r) => setTimeout(r, WATCH_MS));
  }
}
