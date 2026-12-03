// Setup snippets for "Connect your AI" (Settings): how each AI app starts the
// `analytica-mcp` server, and how to install the `analytica` CLI. The package is
// served by this site itself (public/cli, built by scripts/pack-cli.mjs), so no
// npm registry account or name is involved.

import cliPackage from "@/cli/package.json";

export const CLI_VERSION = cliPackage.version;
export const KEY_PLACEHOLDER = "YOUR_API_KEY";
const DEFAULT_ORIGIN = "https://analytica-phi.vercel.app"; // the CLI's built-in default address

export interface Setup {
  id: string;
  label: string;
  where: string; // where the snippet goes, in plain words
  language: string;
  code: string;
  windows?: string; // what changes on Windows, if anything
}

export const packageUrl = (origin: string) => `${origin}/cli/analytica-cli-${CLI_VERSION}.tgz`;

export function setups(origin: string, apiKey: string | null): Setup[] {
  const key = apiKey || KEY_PLACEHOLDER;
  const pkg = packageUrl(origin);
  const args = ["-y", `--package=${pkg}`, "analytica-mcp"];
  const env = { ANALYTICA_API_KEY: key, ANALYTICA_URL: origin };
  const mcpJson = JSON.stringify({ mcpServers: { analytica: { command: "npx", args, env } } }, null, 2);
  const windowsJson = 'On Windows, if the app can\'t start npx, use "command": "cmd" and put "/c", "npx" at the start of "args".';

  return [
    {
      id: "claude-code",
      label: "Claude Code",
      where: "Run once in a terminal. It's saved for all your projects.",
      language: "bash",
      code: `claude mcp add --scope user --env ANALYTICA_API_KEY=${key} --env ANALYTICA_URL=${origin} analytica -- npx ${args.join(" ")}`,
      windows: "On Windows, put cmd /c before npx.",
    },
    {
      id: "claude-desktop",
      label: "Claude Desktop",
      where: "In Claude Desktop: Settings → Developer → Edit Config. Add this to claude_desktop_config.json, then restart Claude.",
      language: "json",
      code: mcpJson,
      windows: windowsJson,
    },
    {
      id: "cursor",
      label: "Cursor",
      where: "Add to ~/.cursor/mcp.json (your user folder, so the key never lands in a project repo).",
      language: "json",
      code: mcpJson,
      windows: windowsJson,
    },
    {
      id: "codex",
      label: "Codex (OpenAI)",
      where: "Add to ~/.codex/config.toml.",
      language: "toml",
      code: [
        "[mcp_servers.analytica]",
        'command = "npx"',
        `args = [${args.map((a) => JSON.stringify(a)).join(", ")}]`,
        `env = { ANALYTICA_API_KEY = ${JSON.stringify(key)}, ANALYTICA_URL = ${JSON.stringify(origin)} }`,
      ].join("\n"),
    },
    {
      id: "gemini",
      label: "Gemini CLI",
      where: "Add to ~/.gemini/settings.json, then restart Gemini CLI.",
      language: "json",
      code: mcpJson,
      windows: windowsJson,
    },
    {
      id: "terminal",
      label: "Terminal",
      where: "Install the analytica command, save your key, then ask for stats. Add --json to any command for scripts and agents.",
      language: "bash",
      code: [
        `npm install -g ${pkg}`,
        `analytica login${origin === DEFAULT_ORIGIN ? "" : ` --url ${origin}`}`,
        "analytica sites",
        "analytica stats example.com --period 30d",
        "analytica live example.com --watch",
        "",
        "# Optional: teach Claude Code to use it (a skill)",
        `mkdir -p ~/.claude/skills/analytica && curl -fsSL ${origin}/cli/SKILL.md -o ~/.claude/skills/analytica/SKILL.md`,
      ].join("\n"),
    },
  ];
}
