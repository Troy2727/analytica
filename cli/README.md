# analytica-cli

Read your [Analytica](https://analytica-phi.vercel.app) stats from the terminal, from scripts, and from AI assistants. Two commands, no dependencies, Node.js 18.17 or newer:

- `analytica`: the command line. Add `--json` to any command for one JSON object (errors print `{"error": "..."}` and exit with code 1).
- `analytica-mcp`: an MCP server (stdio) for Claude Code, Claude Desktop, Cursor, Codex, Gemini CLI and other MCP apps. Each tool runs the matching CLI command.

Everything is read-only.

## Install

The package is served by Analytica itself:

```bash
npm install -g https://analytica-phi.vercel.app/cli/analytica-cli-0.1.0.tgz
analytica login          # paste the API key from Settings → API Key Management
```

The key can also come from `ANALYTICA_API_KEY`. `ANALYTICA_URL` points the CLI at another Analytica (a self-hosted copy, or `http://localhost:3000` in development). `analytica login` saves both in `%APPDATA%\analytica\config.json` on Windows, `~/.config/analytica/config.json` elsewhere.

## Commands

| Command | What it shows |
|---|---|
| `analytica status` | whether the key and address work |
| `analytica sites` | your sites |
| `analytica stats <domain> [-p 7d] [-n 10]` | visitors, page views, change vs the period before, top pages, sources, countries |
| `analytica live <domain> [--watch]` | visitors in the last 5 minutes and the latest page views |
| `analytica errors <domain> [-p 7d]` | JavaScript errors grouped by message |
| `analytica performance <domain> [-p 7d]` | Core Web Vitals at the 75th percentile |
| `analytica uptime <domain> [-p 7d]` | current status, uptime %, downtime incidents |

Periods: `24h`, `7d`, `30d`, `90d`, `1y`.

## AI apps (MCP)

Analytica's Settings page, under **Connect your AI**, shows the setup for each app with your key filled in. For example, Claude Code:

```bash
claude mcp add --scope user --env ANALYTICA_API_KEY=YOUR_API_KEY analytica -- npx -y --package=https://analytica-phi.vercel.app/cli/analytica-cli-0.1.0.tgz analytica-mcp
```

Tools: `list_sites`, `get_stats`, `get_live_visitors`, `get_errors`, `get_performance`, `get_uptime`.

## The API underneath

`GET /api/v1/sites` and `GET /api/v1/sites/<domain>/<stats|live|errors|performance|uptime>?period=7d&limit=10`, with `Authorization: Bearer <API key>`. About 60 requests a minute per key.
