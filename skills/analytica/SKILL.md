---
name: analytica
description: Website analytics from the user's Analytica account, through the `analytica` CLI. Use when the user asks about their site's traffic, visitors, page views, top pages, referrers or traffic sources, countries, who is on the site right now, JavaScript errors, Core Web Vitals or page speed, uptime or downtime, or wants a traffic summary or report.
---

# Analytica

Analytica records traffic, errors, Web Vitals and uptime for the user's websites. The `analytica` CLI reads them (read-only) through Analytica's stats API.

1. **Find the command.** `analytica` if it is on PATH, otherwise `npx -y --package=<analytica>/cli/analytica-cli-0.1.0.tgz analytica`, where `<analytica>` is the user's Analytica address (default https://analytica-phi.vercel.app). The setup in Analytica's Settings → Connect your AI shows the exact command.
2. **Check the connection.** `analytica status --json`. If it says there is no API key, ask the user to run `analytica login` (or set `ANALYTICA_API_KEY`); the key is in Analytica under Settings. Never ask the user to paste the key into the chat.
3. **Find the site.** `analytica sites --json` lists the domains. Use a domain exactly as listed.
4. **Run the command with `--json`.** `analytica --help` lists the commands and `analytica <command> --help` their options; read them instead of guessing flags. With `--json` each command prints one JSON object; a failure prints `{"error": "..."}` with exit code 1.
5. **Answer with the numbers.** Quote the figures and the period they cover.

## Facts --help does not state

- Periods are `24h`, `7d` (default), `30d`, `90d` and `1y`, each ending now. `stats` compares with the period of the same length just before it; `change_percent` is null when that earlier period had no traffic.
- Visitors are distinct browser sessions; page views are every page load.
- `live` covers the last 5 minutes; its `recent_page_views` covers the last hour, newest first. It ignores `--period`.
- `errors` groups by error name and message. `total` counts every error in the period; groups are built from at most the newest 1000.
- `performance` gives the 75th percentile, the figure Google uses. Good: LCP ≤ 2500 ms, INP ≤ 200 ms, CLS ≤ 0.1. `p75` is null when no page load reported that metric.
- `uptime_percent` is null when the site had no checks in the period. `current` is null until the first check.
- The API allows about 60 requests a minute per key; on "Too many requests", wait the seconds it says.
- Everything is read-only: the CLI cannot change settings, sites or data.
