<h1><img src="docs/wordmark.png" width="258" alt="Analytica" /></h1>

[![E2E Tests](https://github.com/Troy2727/analytica/actions/workflows/e2e.yml/badge.svg)](https://github.com/Troy2727/analytica/actions/workflows/e2e.yml)
[![Next.js 16](https://img.shields.io/badge/Next.js%2016-000000?style=flat-square&logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![React 18](https://img.shields.io/badge/React%2018-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![TypeScript 5.9](https://img.shields.io/badge/TypeScript%205.9-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS 3](https://img.shields.io/badge/Tailwind%20CSS%203-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Radix UI](https://img.shields.io/badge/Radix%20UI-161618?style=flat-square&logo=radixui&logoColor=white)](https://www.radix-ui.com)
[![shadcn/ui](https://img.shields.io/badge/shadcn%2Fui-000000?style=flat-square&logo=shadcnui&logoColor=white)](https://ui.shadcn.com)
[![Framer Motion 11](https://img.shields.io/badge/Framer%20Motion%2011-0055FF?style=flat-square&logo=framer&logoColor=white)](https://motion.dev)
[![Recharts 2](https://img.shields.io/badge/Recharts%202-1074B6?style=flat-square)](https://recharts.org)
[![Lucide](https://img.shields.io/badge/Lucide-F56565?style=flat-square&logo=lucide&logoColor=white)](https://lucide.dev)
[![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?style=flat-square&logo=supabase&logoColor=black)](https://supabase.com)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Discord](https://img.shields.io/badge/Discord-5865F2?style=flat-square&logo=discord&logoColor=white)](https://discord.com/developers)
[![PageSpeed Insights](https://img.shields.io/badge/PageSpeed%20Insights-4285F4?style=flat-square&logo=pagespeedinsights&logoColor=white)](https://developers.google.com/speed/docs/insights/v5/about)
[![Vercel](https://img.shields.io/badge/Vercel-000000?style=flat-square&logo=vercel&logoColor=white)](https://vercel.com)
[![GitHub Actions](https://img.shields.io/badge/GitHub%20Actions-2088FF?style=flat-square&logo=githubactions&logoColor=white)](https://github.com/features/actions)
[![Playwright](https://img.shields.io/badge/Playwright-2EAD33?style=flat-square)](https://playwright.dev)
[![ESLint](https://img.shields.io/badge/ESLint-4B32C3?style=flat-square&logo=eslint&logoColor=white)](https://eslint.org)

Free website analytics you install with one script tag. Analytica records page views, visits, traffic sources,
locations, devices and browsers, measures your real visitors' Core Web Vitals, catches JavaScript errors in their
browsers, runs Google PageSpeed on your site, and DMs you on Discord when your backend sends a custom event.

**Live:** [analytica-phi.vercel.app](https://analytica-phi.vercel.app)

![Analytica dashboard](./public/hero-dashboard-v5.jpg)

## <img src="docs/icons/play.svg" width="24" height="24" alt="" /> Try the demo

Sign in at [analytica-phi.vercel.app/sign-in](https://analytica-phi.vercel.app/sign-in) with:

| Email | Password |
|---|---|
| `demo@example.com` | `AnalyticaDemo2026!` |

The demo account tracks Analytica's own site, so it shows real traffic, events and PageSpeed scores. It can't
change its password, Discord ID or demo website.

## <img src="docs/icons/sparkles.svg" width="24" height="24" alt="" /> Features

![Visitors, page views and pages per session](./public/product2.png)

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/timer.svg" width="20" height="20" alt="" /> <b>Bounce rate and visit duration</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      The share of sessions that viewed only one page and the average time between a session's first and last page view, plus bounce rate and time on page for each top page.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/git-compare-arrows.svg" width="20" height="20" alt="" /> <b>Compare to previous period</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Change badges on every stat tile and a dashed line for the previous period on the traffic chart.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/target.svg" width="20" height="20" alt="" /> <b>Goals and funnels</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      A goal counts the sessions that reach a page or a set of pages (<code>/pricing</code>, <code>/blog*</code>); a funnel shows how many sessions get through 2 to 8 pages in order, and where they drop off.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/external-link.svg" width="20" height="20" alt="" /> <b>Outbound links and file downloads</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      The links visitors click to leave your site and the files they download, each in its own card.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/share-2.svg" width="20" height="20" alt="" /> <b>Share link</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      A public, read-only link to a site's General and Performance tabs. Anyone with the link can view it without signing in; revoking it stops it working at once. Shared pages aren't indexed or tracked.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/list-filter.svg" width="20" height="20" alt="" /> <b>Click to filter</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Click any row on the General tab (a page, source, location, operating system, device or browser) to filter the whole dashboard to the sessions that match. Filters stack as removable chips and live in the URL, so a filtered view can be bookmarked or shared, and the back button undoes the last one.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/activity.svg" width="20" height="20" alt="" /> <b>Real-user Web Vitals</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      LCP, INP, CLS, FCP and TTFB measured in your visitors' browsers, rated against Google's good and poor thresholds at p50, p75, p90 or p99, with a daily trend and a breakdown by page, device, browser and country. On the Performance tab.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/bug.svg" width="20" height="20" alt="" /> <b>JavaScript errors</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Uncaught errors and unhandled promise rejections from your visitors' browsers, grouped by message, with how often each happens, how many sessions it hit and a trend, plus every occurrence's stack trace, page, browser, OS and country. On the Errors tab.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/heart-pulse.svg" width="20" height="20" alt="" /> <b>Uptime monitoring</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Every site is checked from our servers every 5 minutes: up/down status, a strip of recent checks, response time, uptime over 24 hours, 7 days and 30 days, and every status change. A failed check shows "Checking" until the next one confirms an outage, and a Discord DM goes out when the site goes down and when it's back. On the Performance tab.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/bell-ring.svg" width="20" height="20" alt="" /> <b>Smart alerts</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Discord DMs when JavaScript errors spike or a new error type appears, when a real-user Web Vital stays poor for 6 hours, or when page views drop by half against the same time last week, plus a weekly summary every Monday. Each alert has a cooldown, every site can switch each one off, and the history is on the Settings tab.
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="docs/icons/send.svg" width="20" height="20" alt="" /> <b>Webhooks</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Analytica POSTs an event to a server you own when a site goes down or comes back up, when JavaScript errors burst, or when a Web Vital stays poor. Every payload is signed with HMAC-SHA256 so you can prove it came from Analytica, a failed delivery retries up to 6 times with exponential backoff, and every attempt is logged with its status, latency and the response your server sent back. Endpoints that fail 10 times in a row turn themselves off and tell you why. On the Settings tab.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/chart-line.svg" width="20" height="20" alt="" /> <b>Traffic</b><br />
      Visits, page views, pages per session, people on the site in the last 10 minutes, and a chart by hour or day for any timeframe from the last hour to lifetime.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/chart-pie.svg" width="20" height="20" alt="" /> <b>Breakdowns</b><br />
      Top pages, traffic sources (<code>?utm=</code> / <code>?ref=</code>), countries and cities, operating systems, device types and browsers.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/zap.svg" width="20" height="20" alt="" /> <b>Custom events</b><br />
      Send any event from your backend with one HTTP request and browse them per event name.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/message-circle.svg" width="20" height="20" alt="" /> <b>Discord alerts</b><br />
      Each custom event can arrive as a Discord DM from Analytica Bot.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/gauge.svg" width="20" height="20" alt="" /> <b>Performance</b><br />
      Lighthouse scores (performance, accessibility, best practices, SEO) and lab timings from the PageSpeed API, with suggestions for anything below Google's thresholds.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/download.svg" width="20" height="20" alt="" /> <b>Export</b><br />
      Download page views, visits and events as CSV.
    </td>
  </tr>
</table>

## <img src="docs/icons/code-xml.svg" width="24" height="24" alt="" /> Install the tracking script

Add it to every page you want to track, with your domain exactly as you added it on the dashboard (no
`https://`, no `www`):

```html
<script defer data-domain="example.com" src="https://analytica-phi.vercel.app/tracking-script.js"></script>
```

In Next.js, use `next/script` in `app/layout.tsx`:

```tsx
import Script from "next/script";

<Script defer data-domain="example.com" src="https://analytica-phi.vercel.app/tracking-script.js" />
```

The script sends a `session_start` when a visitor's session begins (sessions last 10 minutes), a `pageview` on
load and on every client-side navigation, an `engagement` with the time each page was visible and focused, and
keeps nothing in the browser except a random session ID.

**Outbound links and file downloads** are tracked automatically: clicks on links to other sites and on links to
files (PDF, ZIP, DMG and other common types) are recorded with the link's URL, without the query string or
fragment. Navigation is never delayed.

**Core Web Vitals and JavaScript errors** are recorded automatically too: the page load's LCP, INP, CLS, FCP and
TTFB are sent once when the page is first hidden, and each distinct uncaught error or unhandled promise rejection
is sent once with its stack trace (at most 10 per page load).

Optional attributes on the script tag:

| Attribute | Effect |
| --- | --- |
| `data-outbound-links="false"` | Don't record outbound link clicks |
| `data-file-downloads="false"` | Don't record file downloads |
| `data-file-types="zip,dmg"` | Replace the list of file extensions that count as downloads |
| `data-add-file-types="xyz"` | Add extensions to that list |
| `data-web-vitals="false"` | Don't record Core Web Vitals |
| `data-errors="false"` | Don't record JavaScript errors |

<p align="center">
  <a href="https://github.com/Troy2727/analytica/blob/main/docs/diagrams/renders/tracking-flow.gif" title="Click to see full size">
    <img src="docs/diagrams/renders/tracking-flow.gif" alt="How a page view is tracked" width="100%" />
  </a>
  <br />
  <p align="center"><sub>Click the diagram to see it full size.</sub></p>
</p>

## <img src="docs/icons/send.svg" width="24" height="24" alt="" /> Send custom events

![Custom events](./public/product1.png)

Create an API key under **Settings & API Keys**, then `POST` to `/api/events`:

```bash
curl -X POST https://analytica-phi.vercel.app/api/events \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
        "name": "new_signup",
        "domain": "example.com",
        "description": "A user signed up",
        "emoji": "🎉",
        "fields": [{ "name": "Plan", "value": "Pro", "inline": true }]
      }'
```

| Field | Required | Notes |
|---|---|---|
| `name` | yes | Events are grouped by name on the dashboard |
| `domain` | yes | Must be one of the websites on your account |
| `description` | yes | The message body |
| `emoji` | no | Shown in the Discord title (default 🔔) |
| `fields` | no | Extra `{ name, value, inline? }` rows in the Discord message |

| Status | Meaning |
|---|---|
| `200` | Recorded. `message` says whether a Discord DM was sent |
| `400` | A required field is empty |
| `401` | No `Authorization: Bearer` header |
| `403` | Unknown API key, or the domain isn't registered to it |

The settings page has the same request as copy-ready JavaScript and Python.

<p align="center">
  <a href="https://github.com/Troy2727/analytica/blob/main/docs/diagrams/renders/custom-events-flow.gif" title="Click to see full size">
    <img src="docs/diagrams/renders/custom-events-flow.gif" alt="How a custom event is handled" width="100%" />
  </a>
  <br />
  <p align="center"><sub>Click the diagram to see it full size.</sub></p>
</p>

### Discord alerts

![Discord alerts](./public/product3.png)

1. In Discord, turn on Developer Mode (User Settings → Advanced).
2. Right-click your name, choose **Copy User ID**, and paste it under **Discord Integration** in settings.
3. [Invite Analytica Bot](https://discord.com/oauth2/authorize?client_id=1365847380309704714&scope=bot&permissions=0)
   to any server you're in. Discord only delivers DMs from bots you share a server with.

## <img src="docs/icons/send.svg" width="24" height="24" alt="" /> Webhooks

Send Analytica events to your own server. Each site can have up to five HTTPS
endpoints, and every request is signed so you can prove it came from us.

**Setup**

1. Apply `supabase/migrations/017_webhooks.sql`, then
   `supabase/migrations/018_webhook_owner_scope.sql`.
2. Set `WEBHOOK_SECRET_KEY` to a 32-byte base64 key (`openssl rand -base64 32`).
   It encrypts endpoint secrets at rest. Losing it means every endpoint has to
   rotate its secret.
3. Confirm the Vault secret `cron_secret` exists (it already does if uptime
   monitoring works): migration 017 schedules the dispatcher through it.
4. In a site's **Settings → Webhooks**, add an endpoint and copy the signing
   secret. It is shown once and is never retrievable again.

**Events:** `site_down`, `site_up`, `traffic_spike`, `error_burst`,
`goal_completed`, `web_vital_degraded`.

`traffic_spike` fires when page views in the last 6 hours are at least 3x the
6 hours before them, and the earlier window had at least 50 views; it respects
the site's traffic-alert toggle and then waits 24 hours. `goal_completed` fires
once per goal per 15-minute window, carrying how many sessions converted in
that window — not one event per conversion. Both are evaluated by
`lib/webhook-signals.ts` in the monitor's 15-minute block.

**The request**

```http
POST /your-endpoint HTTP/1.1
Content-Type: application/json; charset=utf-8
User-Agent: AnalyticaWebhooks/1.0 (+https://analytica-phi.vercel.app)
Analytica-Webhook-Id: evt_0123456789abcdef0123456789abcdef
Analytica-Webhook-Timestamp: 1764547200
Analytica-Webhook-Signature: v1=<64 hex characters>
Analytica-Webhook-Event: site_down
Analytica-Webhook-Attempt: 1
```

```json
{
  "id": "evt_0123456789abcdef0123456789abcdef",
  "object": "event",
  "api_version": "1",
  "type": "site_down",
  "created_at": "2026-12-01T00:00:00.000Z",
  "test": false,
  "site": { "domain": "example.com" },
  "data": { "status": "down", "reason": "HTTP 503", "since": "2026-12-01T00:00:00.000Z" }
}
```

**Verifying a request**

1. Read the body as **raw bytes**, before any JSON parsing. Parsing and
   re-encoding changes the bytes and breaks the signature.
2. Read the timestamp and signature headers. Reject with 400 if either is missing.
3. Reject if the timestamp is more than 5 minutes from your clock, either way.
4. Build the signed string: the timestamp digits, a period, then the raw body.
5. Compute HMAC-SHA256 over it with your endpoint secret — the whole string,
   `whsec_` prefix included — and hex-encode it in lowercase.
6. Compare against every `v1=` entry in the signature header using a
   constant-time comparison. Accept if any matches, and ignore entries with any
   other prefix, so a future scheme won't break your verifier.
7. De-duplicate on `Analytica-Webhook-Id`. Delivery is at-least-once, so the
   same event can arrive twice. Keep processed ids for at least 24 hours.
8. Answer with any 2xx quickly, well under 10 seconds, and do slow work
   afterwards.
9. During a secret rotation, accept both secrets for 24 hours. The header
   carries two entries for that window.

**Retries.** A 5xx, a timeout, a network error, 408, 425 or 429 is retried up to
six attempts total: after about 1 minute, 5 minutes, 30 minutes, 2 hours and
6 hours, each with a little jitter. A `Retry-After` header is honoured up to six
hours. Any other 4xx and any 3xx is final — we never follow redirects, so save
the final URL. After ten consecutive failed events an endpoint turns itself off
and the owner is told.

**Safety.** Only public `https` addresses are accepted. Every attempt re-resolves
the host, refuses the attempt if any address is private, and then connects to the
vetted address with the resolver pinned, so DNS rebinding can't reach anything
internal. Requests time out after 10 seconds and we read at most 4 KB of your
response.

## <img src="docs/icons/network.svg" width="24" height="24" alt="" /> How it works

<p align="center">
  <a href="https://github.com/Troy2727/analytica/blob/main/docs/diagrams/renders/architecture.gif" title="Click to see full size">
    <img src="docs/diagrams/renders/architecture.gif" alt="Architecture" width="100%" />
  </a>
  <br />
  <p align="center"><sub>Click the diagram to see it full size.</sub></p>
</p>

- **Next.js 16 (App Router)** on Vercel serves the dashboard and five API routes:
  `/api/track` (tracking script), `/api/events` (custom events), `/api/share` (data for share links, checked
  against the token on every request), `/api/keepalive` (a daily Vercel Cron that keeps the free Supabase
  project awake) and `/api/monitor` (uptime checks and smart alerts).
- **Supabase pg_cron** calls `/api/monitor` every 5 minutes with a shared secret (`CRON_SECRET`, read from
  Supabase Vault at run time). Each run checks every site's home page (private and internal addresses are never
  requested), updates its up/down state, DMs owners on a change, and every 15 minutes evaluates the alert rules.
- **Supabase (Postgres + Auth)** stores `users`, `websites`, `page_views`, `visits`, `page_engagement`,
  `link_events`, `web_vitals`, `js_errors`, `events`, `goals`, `funnels`, `share_links`, and for monitoring
  `uptime_checks`, `uptime_state`, `uptime_events`, `alert_settings` and `alert_events`. Row-level security limits every dashboard query
  to the signed-in user's own websites. Requests without a user session (API-key events, PageSpeed server
  actions, share links) use the service role and check ownership or the share token in code.
- Visitor location comes from Vercel's geo headers; no IP addresses are stored.

Tracked rows are linked to a website by its domain, not by a foreign key:

<p align="center">
  <a href="https://github.com/Troy2727/analytica/blob/main/docs/diagrams/renders/data-model.gif" title="Click to see full size">
    <img src="docs/diagrams/renders/data-model.gif" alt="Database tables" width="100%" />
  </a>
  <br />
  <p align="center"><sub>Click the diagram to see it full size.</sub></p>
</p>

```
app/                  pages and API routes
  site/[website]/     analytics for one website (tabs live in components/site)
  share/              public read-only dashboard for share links
  api/                track, events, share, keepalive, monitor
actions/pagespeed.ts  server actions: run and read PageSpeed results
components/           UI; components/ui holds shadcn/ui and Magic UI primitives
lib/                  Supabase clients, queries, analytics math, formatting, CSV
public/tracking-script.js
supabase/migrations/  schema, RLS policies, demo-account protection
e2e/                  Playwright tests
```

## <img src="docs/icons/layers.svg" width="24" height="24" alt="" /> Tech stack

**Frontend**<br/>
[![Next.js 16](https://img.shields.io/badge/Next.js%2016-000000?style=flat-square&logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![React 18](https://img.shields.io/badge/React%2018-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![TypeScript 5.9](https://img.shields.io/badge/TypeScript%205.9-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS 3](https://img.shields.io/badge/Tailwind%20CSS%203-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Radix UI](https://img.shields.io/badge/Radix%20UI-161618?style=flat-square&logo=radixui&logoColor=white)](https://www.radix-ui.com)
[![shadcn/ui](https://img.shields.io/badge/shadcn%2Fui-000000?style=flat-square&logo=shadcnui&logoColor=white)](https://ui.shadcn.com)
[![Framer Motion 11](https://img.shields.io/badge/Framer%20Motion%2011-0055FF?style=flat-square&logo=framer&logoColor=white)](https://motion.dev)
[![Recharts 2](https://img.shields.io/badge/Recharts%202-1074B6?style=flat-square)](https://recharts.org)
[![Lucide](https://img.shields.io/badge/Lucide-F56565?style=flat-square&logo=lucide&logoColor=white)](https://lucide.dev)

**Backend & data**<br/>
[![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?style=flat-square&logo=supabase&logoColor=black)](https://supabase.com)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Discord](https://img.shields.io/badge/Discord-5865F2?style=flat-square&logo=discord&logoColor=white)](https://discord.com/developers)
[![PageSpeed Insights](https://img.shields.io/badge/PageSpeed%20Insights-4285F4?style=flat-square&logo=pagespeedinsights&logoColor=white)](https://developers.google.com/speed/docs/insights/v5/about)

**Infrastructure & testing**<br/>
[![Vercel](https://img.shields.io/badge/Vercel-000000?style=flat-square&logo=vercel&logoColor=white)](https://vercel.com)
[![GitHub Actions](https://img.shields.io/badge/GitHub%20Actions-2088FF?style=flat-square&logo=githubactions&logoColor=white)](https://github.com/features/actions)
[![Playwright](https://img.shields.io/badge/Playwright-2EAD33?style=flat-square)](https://playwright.dev)
[![ESLint](https://img.shields.io/badge/ESLint-4B32C3?style=flat-square&logo=eslint&logoColor=white)](https://eslint.org)

## <img src="docs/icons/square-terminal.svg" width="24" height="24" alt="" /> Run it locally

You need Node 20+ and a Supabase project.

1. Apply the SQL files in `supabase/migrations/` in order (Supabase SQL editor or `supabase db push`).
2. Create `.env.local`:

   ```bash
   NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key>
   SUPABASE_SERVICE_ROLE_KEY=<service role key>    # server only
   GOOGLE_PAGESPEED_API_KEY=<key>                  # optional, for the Performance tab
   DISCORD_BOT_TOKEN=<token>                       # optional, for event and alert DMs
   CRON_SECRET=<long random string>                # optional, for uptime monitoring and alerts
   ```

3. `npm install` and `npm run dev`, then open http://localhost:3000.
4. Optional, uptime monitoring and alerts: store the same `CRON_SECRET` value in Supabase Vault
   (`select vault.create_secret('<value>', 'cron_secret');`, never in a file), set your deployment's URL in
   `supabase/migrations/016_monitor_schedule.sql`, and apply it. Stop the checks with
   `select cron.unschedule('analytica-monitor');`.

The tracking script always reports to the production API, so point `ENDPOINT` in `public/tracking-script.js` at
your own deployment if you self-host.

## <img src="docs/icons/flask-conical.svg" width="24" height="24" alt="" /> Testing

[Playwright](https://playwright.dev) end-to-end tests run against the live site on desktop and mobile viewports
after every production deploy ([E2E Tests workflow](https://github.com/Troy2727/analytica/actions/workflows/e2e.yml)):

- **Public pages:** the homepage renders and its own tracking calls are stored, no horizontal scroll on mobile,
  logged-out visitors are redirected to sign-in, wrong passwords show an error, and unknown routes return a 404.
- **API:** tracking rejects mismatched domains and allows cross-origin requests, the events endpoint requires a
  valid API key, the keepalive route reaches the database, and the monitor route refuses requests without
  the cron secret.
- **Uptime and alert rules:** the up/down state machine, the private-address guard, uptime percentages, every
  alert threshold, cooldowns and the Discord message limits (pure-function tests, no page).
- **Signed-in flow:** the demo account sees its dashboard, site analytics, custom events, PageSpeed scores and
  settings.

None of the tests write to the database.

```bash
npx playwright install chromium
npm test                                  # against production
BASE_URL=https://<deployment> npm test    # against another deployment
```

The homepage tracking test expects production, since the tracking script always reports to the live API.

## <img src="docs/icons/heart.svg" width="24" height="24" alt="" /> Credits

UI primitives in `components/ui` come from [shadcn/ui](https://ui.shadcn.com)
and [Magic UI](https://magicui.design).

## <img src="docs/icons/user.svg" width="24" height="24" alt="" /> Author

Built and maintained by **Alex Mieses** ([GitHub](https://github.com/Troy2727), [X](https://x.com/AlexMieses27)).

Alex built Analytica as a complete product, not just a tracking script: a one-tag script that follows
client-side navigation, a Next.js 16 dashboard on Vercel backed by Supabase with row-level security, a custom
events API that can DM you on Discord through Analytica Bot, and a Performance tab built on Google PageSpeed.
No visitor IP addresses are stored, and Playwright end-to-end tests check the live site on desktop and mobile
after every production deploy.

Questions and ideas are welcome in [issues](https://github.com/Troy2727/analytica/issues).
