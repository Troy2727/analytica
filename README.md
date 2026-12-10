<h1><img src="docs/wordmark.svg" width="258" alt="Analytica" /></h1>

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
It also shows who is on your site right now and replays each visit, checks your site every 5 minutes and publishes
a status page, tracks health targets, emails you reports, imports your Google Analytics history, and lets AI
apps, the terminal and Grafana read your numbers.

**Live:** [analytica-phi.vercel.app](https://analytica-phi.vercel.app)

[![Analytica dashboard](./docs/screenshots/dashboard.png)](https://github.com/Troy2727/analytica/raw/main/docs/screenshots/dashboard.png)

## <img src="docs/icons/play.svg" width="24" height="24" alt="" /> Try the demo

Sign in at [analytica-phi.vercel.app/sign-in](https://analytica-phi.vercel.app/sign-in) with:

| Email | Password |
|---|---|
| `demo@example.com` | `AnalyticaDemo2026!` |

The demo account tracks Analytica's own site, so it shows real traffic, events and PageSpeed scores. It can't
change its password, Discord ID or demo website.

## <img src="docs/icons/sparkles.svg" width="24" height="24" alt="" /> Features

[![Visitors, page views and pages per session](./public/product2.png)](https://github.com/Troy2727/analytica/raw/main/public/product2.png)

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/route.svg" width="20" height="20" alt="" /> <b>Page paths</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Pick a page and see where visitors went next, step by step, or pick an end page and see how they got there. Click any page to open the next step; repeat views of the same page can be skipped. On phones the steps are ranked lists. On the Pages tab, under <b>Show: Paths</b>.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/repeat.svg" width="20" height="20" alt="" /> <b>Returning visitors</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      New and returning visitors per day, how many came back the next day and after a week, time on site by first-visit day, and a curve of how many keep coming back. Visitors are recognised by a random id kept in the browser's storage for 13 months; add <code>data-returning="false"</code> to the script tag to keep none. On the Audience tab.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/search.svg" width="20" height="20" alt="" /> <b>Keywords from Search Console</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Connect Google Search Console and see the search terms that brought people to the site, and the pages they landed on, with clicks, impressions, click rate and average position. Teammates can read it too. On the Keywords tab.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/key-round.svg" width="20" height="20" alt="" /> <b>2-step login</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Turn on a code from an authenticator app: scan the QR code (or type the setup key), confirm one code, and every sign-in asks for a fresh one. Until the code is entered, the account can't read any site data, from the dashboard or the API. In Settings.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/users.svg" width="20" height="20" alt="" /> <b>Teammates</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Invite people by email to view a site. The link works once, for that address, for 7 days. Teammates see the report tabs under <b>Shared with you</b>, but not Health, Discuss or Settings, and you can remove them at any time. On the Settings tab.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/mail-warning.svg" width="20" height="20" alt="" /> <b>Email alerts</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Every smart alert can now arrive by email as well as by Discord DM. It's on by default, with one switch to turn it off. On the Settings tab.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/file-text.svg" width="20" height="20" alt="" /> <b>Pages, entry and exit pages</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Every page with its views, plus the page each visit started on (entry pages) and ended on (exit pages, with the exit rate). The General tab also gains Screen Sizes and Languages cards, which you can click to filter. On the Pages tab.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/compass.svg" width="20" height="20" alt="" /> <b>Sources</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Where visits come from, grouped by traffic type (Direct, Search, Social, AI chat, Email and more), source and medium, campaign or referring site. Each row shows visits, engaged visits, time and goal rate, with a chart of the top rows. On the Sources tab.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/mouse-pointer-click.svg" width="20" height="20" alt="" /> <b>Events sent from your pages</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Call <code>your_tracking("signup", { props: { plan: "pro" } })</code> on your page and the event is saved with up to 25 properties. Each one has a chart and a table, and opens to its countries and pages. On the Events tab, beside the events sent from your server.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/calendar-range.svg" width="20" height="20" alt="" /> <b>Date range picker</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Presets or any days on a calendar, in the site's timezone. Compare against the previous period, the same weekdays, last year or days you pick. The range is kept in the URL, and on phones it opens as a sheet.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/eye-off.svg" width="20" height="20" alt="" /> <b>Excluded traffic</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Bots are never counted. List IP addresses or ranges to leave out (your office, say), or open the site once with <code>?analytica=ignore</code> to stop counting your own browser (<code>?analytica=track</code> undoes it). On the Settings tab.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/message-circle.svg" width="20" height="20" alt="" /> <b>Discuss</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Threads about a site, or about a moment on its chart (start one from a marker's <b>Discuss</b>), with Home, Recent and Unread filters. Mention <b>@Analytica</b> and the built-in agent answers with a live card: page views against the day before, the top source, JavaScript errors and uptime. On the Discuss tab, for the site's owner.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/globe.svg" width="20" height="20" alt="" /> <b>Audience: visitor globe and busiest times</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      A WebGL globe of where your visitors come from (drag to turn it, unroll it into a flat map, pick a country to face it) beside a ranked countries table, and a weekday-by-hour heatmap of your busiest times in the site's timezone. On the Audience tab.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/radio.svg" width="20" height="20" alt="" /> <b>Live visitors</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      How many people are on the site right now (a page view in the last 5 minutes), a feed of page views as they arrive, and a Live now globe that rings a country when it gets a new visit. It reconnects on its own and says when its numbers are out of date. At the top of the Audience tab.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/list-tree.svg" width="20" height="20" alt="" /> <b>Sessions</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Every visit in the range with its start time, pages, length, entry page, place, device and any errors or slow loads. Open one to see its pages, clicks, page speed and errors in time order. Each error on the Errors tab links to the visit it happened in.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/flag.svg" width="20" height="20" alt="" /> <b>Markers</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Pins on the traffic chart for deploys, incidents, campaigns and notes, each with its own color and an optional link. Add them on the dashboard, or from CI with one <code>POST /api/markers</code> (Settings has a ready-made GitHub Actions step), so every deploy shows up next to the traffic it changed.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/shield-check.svg" width="20" height="20" alt="" /> <b>Health targets</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Targets for uptime, fast pages (real-user LCP) and error-free visits over 7 or 28 days, with how much room for failure is left, a burndown and the burn rate. A Discord DM goes out when the budget burns 14.4 times too fast over an hour, or 6 times over 6 hours. On the Health tab.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/trending-up.svg" width="20" height="20" alt="" /> <b>Expected traffic</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Page views per hour against the range that's normal for that hour of the week, learned from the last 4 weeks. The traffic alert uses it: it fires when the last 3 hours fall below that range, not on a fixed 50% drop. On the General tab.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/mail.svg" width="20" height="20" alt="" /> <b>Email reports</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Daily, weekly or monthly emails at a local time you pick, to you and up to 10 more addresses: visitors, page views, top pages, referrers, countries, Web Vitals and uptime against the previous period. Send now, preview and pause, plus a one-click unsubscribe in every email. On the Settings tab.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/signal.svg" width="20" height="20" alt="" /> <b>Status page</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      A public page at a secret link that shows whether the site is up, a bar for each of the last 90 days, the uptime, the average response time and past outages. It's built from the uptime checks, so there's nothing to write, and it never shows traffic. On the Settings tab.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/history.svg" width="20" height="20" alt="" /> <b>Import from Google Analytics 4</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Connect Google, pick a GA4 property, and its daily totals and top lists are copied in up to the day before your first Analytica visit, so the dashboard goes back years instead of starting on install day. No day is counted twice, and a switch hides the imported history. On the Settings tab.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/bot.svg" width="20" height="20" alt="" /> <b>AI apps and the terminal</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      Ask Claude, Codex, Gemini, Cursor or a script about your sites: a read-only stats API, an <code>analytica</code> CLI and an <code>analytica-mcp</code> server with six tools. <b>Settings → Connect your AI</b> has the setup for each app with your key filled in. <a href="#-ai-apps-the-terminal-and-grafana">More below.</a>
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="docs/icons/layout-dashboard.svg" width="20" height="20" alt="" /> <b>Grafana</b> <img src="https://img.shields.io/badge/NEW-10B981?style=flat-square" height="18" alt="New" /><br />
      A read-only JSON feed for Grafana's Infinity data source and a dashboard file to import: totals, a table comparing your sites, and page views over time for whatever range you pick in Grafana. <b>Settings → Show in Grafana</b> walks you through it.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/timer.svg" width="20" height="20" alt="" /> <b>Bounce rate and visit duration</b><br />
      The share of sessions that viewed only one page and the average time between a session's first and last page view, plus bounce rate and time on page for each top page.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/git-compare-arrows.svg" width="20" height="20" alt="" /> <b>Compare to previous period</b><br />
      Change badges on every stat tile and a dashed line for the previous period on the traffic chart.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/target.svg" width="20" height="20" alt="" /> <b>Goals and funnels</b><br />
      A goal counts the sessions that reach a page or a set of pages (<code>/pricing</code>, <code>/blog*</code>); a funnel shows how many sessions get through 2 to 8 pages in order, and where they drop off.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/external-link.svg" width="20" height="20" alt="" /> <b>Outbound links and file downloads</b><br />
      The links visitors click to leave your site and the files they download, each in its own card.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/share-2.svg" width="20" height="20" alt="" /> <b>Share link</b><br />
      A public, read-only link to a site's General and Performance tabs. Anyone with the link can view it without signing in; revoking it stops it working at once. Shared pages aren't indexed or tracked.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/list-filter.svg" width="20" height="20" alt="" /> <b>Click to filter</b><br />
      Click any row on the General tab (a page, source, location, operating system, device or browser) to filter the whole dashboard to the sessions that match. Filters stack as removable chips and live in the URL, so a filtered view can be bookmarked or shared, and the back button undoes the last one.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/activity.svg" width="20" height="20" alt="" /> <b>Real-user Web Vitals</b><br />
      LCP, INP, CLS, FCP and TTFB measured in your visitors' browsers, rated against Google's good and poor thresholds at p50, p75, p90 or p99, with a daily trend and a breakdown by page, device, browser and country. On the Performance tab.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/bug.svg" width="20" height="20" alt="" /> <b>JavaScript errors</b><br />
      Uncaught errors and unhandled promise rejections from your visitors' browsers, grouped by message, with how often each happens, how many sessions it hit and a trend, plus every occurrence's stack trace, page, browser, OS and country. On the Errors tab.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/icons/heart-pulse.svg" width="20" height="20" alt="" /> <b>Uptime monitoring</b><br />
      Every site is checked from our servers every 5 minutes: up/down status, a strip of recent checks, response time, uptime over 24 hours, 7 days and 30 days, and every status change. A failed check shows "Checking" until the next one confirms an outage, and a Discord DM goes out when the site goes down and when it's back. On the Performance tab.
    </td>
    <td width="50%" valign="top">
      <img src="docs/icons/bell-ring.svg" width="20" height="20" alt="" /> <b>Smart alerts</b><br />
      Discord DMs when JavaScript errors spike or a new error type appears, when a real-user Web Vital stays poor for 6 hours, when traffic falls below its expected range, or when a health target's budget burns too fast, plus a weekly summary every Monday. Each alert has a cooldown, every site can switch each one off, and the history is on the Settings tab.
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="docs/icons/send.svg" width="20" height="20" alt="" /> <b>Webhooks</b><br />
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

<table>
  <tr>
    <td colspan="2" valign="top">
      <a href="https://github.com/Troy2727/analytica/raw/main/docs/screenshots/visitor-map.gif"><img src="docs/screenshots/visitor-map.gif" alt="The visitor globe turning, facing the United States, then unrolling into a flat map and back" /></a><br />
      <sub>Audience tab: drag the WebGL globe, pick a country to turn it into view, or switch to the flat map.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://github.com/Troy2727/analytica/raw/main/docs/screenshots/audience-heatmap.gif"><img src="docs/screenshots/audience-heatmap.gif" alt="Busiest times heatmap with hover details on five cells" /></a><br />
      <sub>Busiest times: hover any hour for its visitors and share of traffic.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://github.com/Troy2727/analytica/raw/main/docs/screenshots/health-targets.gif"><img src="docs/screenshots/health-targets.gif" alt="Uptime target of 99.5% over 28 days with 90.1% of its budget left" /></a><br />
      <sub>Health targets: hover the charts to see the outage hour and the budget left after it.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://github.com/Troy2727/analytica/raw/main/docs/screenshots/sessions.gif"><img src="docs/screenshots/sessions.gif" alt="Sessions list, then one visit opened with its details and journey" /></a><br />
      <sub>Sessions: open any visit to see where it came from, its page speed and its journey.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://github.com/Troy2727/analytica/raw/main/docs/screenshots/status-page.gif"><img src="docs/screenshots/status-page.gif" alt="Public status page, hovering daily uptime bars to show each day, including the 20-minute outage" /></a><br />
      <sub>The public status page: up now, 90 days of daily bars, past outages.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://github.com/Troy2727/analytica/raw/main/docs/screenshots/markers.gif"><img src="docs/screenshots/markers.gif" alt="Traffic chart, hovering each marker pin to show its card, then turning markers off and on" /></a><br />
      <sub>Markers: deploys, campaigns and incidents pinned on the traffic chart.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://github.com/Troy2727/analytica/raw/main/docs/screenshots/expected-traffic.gif"><img src="docs/screenshots/expected-traffic.gif" alt="Expected traffic chart, hovering hours against their normal range, including the dip below it" /></a><br />
      <sub>Expected traffic: each hour against its normal range, with a 3-hour dip flagged.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://github.com/Troy2727/analytica/raw/main/docs/screenshots/email-reports.gif"><img src="docs/screenshots/email-reports.gif" alt="Email reports panel with a weekly report to three people, then its email preview" /></a><br />
      <sub>Email reports: a weekly summary to three inboxes.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://github.com/Troy2727/analytica/raw/main/docs/screenshots/import-history.png"><img src="docs/screenshots/import-history.png" alt="Import history panel with one finished Google Analytics import" /></a><br />
      <sub>Import history: one Google Analytics 4 property brought in.</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <a href="https://github.com/Troy2727/analytica/raw/main/docs/screenshots/imported-history.gif"><img src="docs/screenshots/imported-history.gif" alt="Lifetime traffic chart with imported history, hovering days, then hiding and showing the imported history" /></a><br />
      <sub>Lifetime view with the imported Google Analytics history before Analytica's own data.</sub>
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
| `data-returning="false"` | Keep no visitor id in the browser (deletes one saved earlier); Returning visitors then has no data for the site |

<p align="center">
  <a href="https://github.com/Troy2727/analytica/raw/main/docs/diagrams/renders/tracking-flow.gif"><img src="docs/diagrams/renders/tracking-flow.gif" alt="How a page view is tracked" width="100%" /></a>
  <br />
  <p align="center"><sub>Click the diagram to see it full size.</sub></p>
</p>

## <img src="docs/icons/send.svg" width="24" height="24" alt="" /> Send custom events

[![Custom events](./public/product1.png)](https://github.com/Troy2727/analytica/raw/main/public/product1.png)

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
  <a href="https://github.com/Troy2727/analytica/raw/main/docs/diagrams/renders/custom-events-flow.gif"><img src="docs/diagrams/renders/custom-events-flow.gif" alt="How a custom event is handled" width="100%" /></a>
  <br />
  <p align="center"><sub>Click the diagram to see it full size.</sub></p>
</p>

### Discord alerts

[![Discord alerts](./public/product3.png)](https://github.com/Troy2727/analytica/raw/main/public/product3.png)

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

## <img src="docs/icons/bot.svg" width="24" height="24" alt="" /> AI apps, the terminal and Grafana

[![Connect your AI](./docs/screenshots/connect-your-ai.png)](https://github.com/Troy2727/analytica/raw/main/docs/screenshots/connect-your-ai.png)

Every one of these uses the API key from **Settings → API Key Management**, is read-only, and only sees the
websites on that key's account. A site on another account answers with the same 404 as a site that doesn't exist.

**Claude Code, Claude Desktop, Cursor, Codex and Gemini CLI.** **Settings → Connect your AI** shows the setup for
each app with your key filled in. For Claude Code it's one command:

```bash
claude mcp add --scope user analytica --env ANALYTICA_API_KEY=YOUR_API_KEY -- npx -y --package=https://analytica-phi.vercel.app/cli/analytica-cli-0.1.0.tgz analytica-mcp
```

Then ask things like "How did example.com do this week?" or "Any new errors?". The MCP server has six tools:
`list_sites`, `get_stats`, `get_live_visitors`, `get_errors`, `get_performance` and `get_uptime`.

**The terminal.** The same package has an `analytica` command. Add `--json` to any command for one JSON object.

```bash
npm install -g https://analytica-phi.vercel.app/cli/analytica-cli-0.1.0.tgz
analytica login                      # paste your API key
analytica stats example.com -p 7d    # visitors, page views, top pages, sources, countries
analytica live example.com --watch   # who's on the site right now
```

The other commands are `status`, `sites`, `errors`, `performance` and `uptime`. See [`cli/README.md`](cli/README.md).

**The API.** `GET /api/v1/sites` and `GET /api/v1/sites/<domain>/<stats|live|errors|performance|uptime|timeseries>`
with `Authorization: Bearer <API key>`. Pick the window with `period=24h|7d|30d|90d|1y`, or with `from` and `to`
(epoch milliseconds or ISO dates, up to 366 days). About 60 requests a minute per key.

**Grafana.** Install the Infinity plugin, add it as a data source with your key as a Bearer token, then download
the dashboard from **Settings → Show in Grafana** and import it. It has four totals, a table comparing your
sites and a page-views chart, all following Grafana's time picker. The dashboard file never contains your key.
`GET /api/v1/grafana/report` returns one row per site for your own panels.

[![Show in Grafana](./docs/screenshots/show-in-grafana.png)](https://github.com/Troy2727/analytica/raw/main/docs/screenshots/show-in-grafana.png)

## <img src="docs/icons/network.svg" width="24" height="24" alt="" /> How it works

<p align="center">
  <a href="https://github.com/Troy2727/analytica/raw/main/docs/diagrams/renders/architecture.gif"><img src="docs/diagrams/renders/architecture.gif" alt="Architecture" width="100%" /></a>
  <br />
  <p align="center"><sub>Click the diagram to see it full size.</sub></p>
</p>

- **Next.js 16 (App Router)** on Vercel serves the dashboard, the public share and status pages, and these API
  routes: `/api/track` (tracking script), `/api/events` (custom events), `/api/share` (data for share links,
  checked against the token on every request), `/api/keepalive` (a daily Vercel Cron that keeps the free Supabase
  project awake), `/api/monitor` (uptime checks and smart alerts), `/api/v1` (the read-only stats API behind the
  CLI, the MCP server and Grafana), `/api/markers` (chart markers from CI), `/api/webhooks` (endpoints, test
  sends and the dispatcher), `/api/reports` (email reports, previews, sending and unsubscribe) and `/api/imports`
  (Google sign-in and the Google Analytics import worker).
- **Supabase pg_cron** calls `/api/monitor` every 5 minutes with a shared secret (`CRON_SECRET`, read from
  Supabase Vault at run time). Each run checks every site's home page (private and internal addresses are never
  requested), updates its up/down state, DMs owners on a change, and every 15 minutes evaluates the alert rules.
  With the same secret it calls the webhook dispatcher and the import worker every minute and the report sender
  every 5 minutes. An hourly job in the database rolls uptime checks into daily totals for status pages, and
  nightly jobs delete old rows.
- **Supabase (Postgres + Auth)** stores `users`, `websites`, `page_views`, `visits`, `page_engagement`,
  `link_events`, `web_vitals`, `js_errors`, `events`, `goals`, `funnels`, `share_links`, and for monitoring
  `uptime_checks`, `uptime_state`, `uptime_events`, `uptime_days`, `alert_settings`, `alert_events`,
  `health_targets` and `status_pages`, plus `markers`, the `webhook_*` tables, the `scheduled_report*` tables and
  the `import*` tables. Row-level security limits every dashboard query to the signed-in user's own websites.
  Requests without a user session (API-key events and stats, PageSpeed server actions, share links, status pages)
  use the service role and check ownership or the token in code.
- Visitor location comes from Vercel's geo headers; no IP addresses are stored.

Tracked rows are linked to a website by its domain, not by a foreign key:

<p align="center">
  <a href="https://github.com/Troy2727/analytica/raw/main/docs/diagrams/renders/data-model.gif"><img src="docs/diagrams/renders/data-model.gif" alt="Database tables" width="100%" /></a>
  <br />
  <p align="center"><sub>Click the diagram to see it full size.</sub></p>
</p>

```
app/                  pages and API routes
  site/[website]/     analytics for one website (tabs live in components/site)
  share/              public read-only dashboard for share links
  status/             public status pages
  api/                track, events, share, keepalive, monitor, v1, markers, webhooks, reports, imports
actions/pagespeed.ts  server actions: run and read PageSpeed results
components/           UI; components/ui holds shadcn/ui and Magic UI primitives
lib/                  Supabase clients, queries, analytics math, formatting, CSV
public/tracking-script.js
supabase/migrations/  schema, RLS policies, demo-account protection
e2e/                  Playwright tests
cli/                  the analytica CLI and analytica-mcp server (no dependencies)
skills/analytica/     a skill that teaches Claude Code to use the CLI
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
   CRON_SECRET=<long random string>                # optional, for uptime monitoring, alerts and scheduled jobs
   WEBHOOK_SECRET_KEY=<openssl rand -base64 32>    # optional, for webhooks
   RESEND_API_KEY=<key>                            # optional, for email reports
   REPORTS_FROM="Analytica <reports@yourdomain.com>"  # optional, a verified Resend sender
   GOOGLE_CLIENT_ID=<id>                           # optional, for the Google Analytics import and Keywords
   GOOGLE_CLIENT_SECRET=<secret>                   # optional, for the Google Analytics import and Keywords
   ```

3. `npm install` and `npm run dev`, then open http://localhost:3000.
4. Optional, uptime monitoring and alerts: store the same `CRON_SECRET` value in Supabase Vault
   (`select vault.create_secret('<value>', 'cron_secret');`, never in a file), set your deployment's URL in
   `supabase/migrations/016_monitor_schedule.sql`, and apply it. Stop the checks with
   `select cron.unschedule('analytica-monitor');`.
5. Optional, the Google Analytics import and the Keywords tab: in Google Cloud, enable the Google Analytics Data
   API and Admin API (import) and the Google Search Console API (Keywords), create a web OAuth client, and add
   both `https://<your deployment>/api/imports/google/callback` and
   `https://<your deployment>/api/search-console/callback` as redirect URIs. While the consent screen is in
   Testing, add each Google account that will connect as a test user.

Every variable after the service role key is optional and only needed for its own feature. `.env.example` lists
them all.

The tracking script always reports to the production API, so point `ENDPOINT` in `public/tracking-script.js` at
your own deployment if you self-host.

## <img src="docs/icons/flask-conical.svg" width="24" height="24" alt="" /> Testing

[Playwright](https://playwright.dev) end-to-end tests run on desktop and mobile viewports against a fresh local
Supabase (every migration, plus the demo account and its example traffic) and a local build of the app, on every
pull request and push to main ([E2E local workflow](https://github.com/Troy2727/analytica/actions/workflows/e2e-local.yml)).
After every production deploy, a short read-only check runs the public-page and API tests against the live site
([E2E Tests workflow](https://github.com/Troy2727/analytica/actions/workflows/e2e.yml)). Among them:

- **Public pages:** the homepage renders and its own tracking calls are stored, no horizontal scroll on mobile,
  logged-out visitors are redirected to sign-in, wrong passwords show an error, and unknown routes return a 404.
- **API:** tracking rejects mismatched domains and allows cross-origin requests, the events endpoint requires a
  valid API key, the keepalive route reaches the database, and the monitor route refuses requests without
  the cron secret.
- **Uptime and alert rules:** the up/down state machine, the private-address guard, uptime percentages, every
  alert threshold, cooldowns and the Discord message limits (pure-function tests, no page).
- **Signed-in flow:** the demo account sees its dashboard, site analytics, custom events, PageSpeed scores and
  settings.

Tests that sign in and change data (threads, markers, reports and so on) only run against the local database,
never production.

```bash
npx playwright install chromium
BASE_URL=http://localhost:3000 npm test   # against a local build on a local Supabase
npx playwright test e2e/public-pages.spec.ts e2e/api.spec.ts   # the read-only check, against production
```

The local stack is `supabase start` with `supabase/config.toml`, seeded by `.github/scripts/e2e-local-seed.sh`.

The homepage tracking test expects production, since the tracking script always reports to the live API.

## <img src="docs/icons/heart.svg" width="24" height="24" alt="" /> Credits

UI primitives in `components/ui` come from [shadcn/ui](https://ui.shadcn.com)
and [Magic UI](https://magicui.design).

### Where the features come from

These features started from studying how another product does the same thing. The ideas come from these
products; Analytica's code is its own.

| Feature | Idea from |
|---|---|
| Markers | [Grafana](https://grafana.com) annotations |
| Sessions | [Grafana](https://grafana.com) Frontend Observability |
| Health targets | [Grafana](https://grafana.com) SLOs |
| Expected traffic | [Grafana](https://grafana.com) machine-learning forecasts |
| Smart alerts | [Grafana](https://grafana.com) alerting |
| Show in Grafana | [Grafana](https://grafana.com) Infinity data source |
| Status page | [Grafana](https://grafana.com) |
| Import from Google Analytics 4 | [Grafana](https://grafana.com) |
| Uptime monitoring | [Uptime Kuma](https://github.com/louislam/uptime-kuma) |
| Webhooks | [n8n](https://n8n.io) |
| Email reports | [Metabase](https://www.metabase.com) and [Apache Superset](https://superset.apache.org) |
| Audience: visitor globe and busiest times | [Apache ECharts](https://echarts.apache.org) |
| Bounce rate and visit duration | [Plausible](https://plausible.io) |
| Compare to previous period | [Plausible](https://plausible.io) |
| Goals and funnels | [Plausible](https://plausible.io) |
| Outbound links and file downloads | [Plausible](https://plausible.io) |
| Click to filter | [Plausible](https://plausible.io) |
| Share link | [Umami](https://umami.is) and [Plausible](https://plausible.io) |
| Real-user Web Vitals | [Rybbit](https://rybbit.com) |
| JavaScript errors | [Rybbit](https://rybbit.com) |
| AI apps and the terminal (API, CLI, MCP server) | [Voxwell](https://github.com/Troy2727/voxwell), Alex's other project |
| Discuss | Kylon |

### Open-source libraries

The visitor globe uses [cobe](https://github.com/shuding/cobe), counting numbers use
[NumberFlow](https://github.com/barvian/number-flow), the Ctrl/⌘K menu uses [cmdk](https://github.com/dip/cmdk)
and the charts use [Recharts](https://recharts.org).

## <img src="docs/icons/user.svg" width="24" height="24" alt="" /> Author

Built and maintained by **Alex Mieses** ([GitHub](https://github.com/Troy2727), [X](https://x.com/AlexMieses27)).

Alex built Analytica as a complete product, not just a tracking script: a one-tag script that follows
client-side navigation, a Next.js 16 dashboard on Vercel backed by Supabase with row-level security, a custom
events API that can DM you on Discord through Analytica Bot, and a Performance tab built on Google PageSpeed.
No visitor IP addresses are stored, and Playwright end-to-end tests check the live site on desktop and mobile
after every production deploy.

Questions and ideas are welcome in [issues](https://github.com/Troy2727/analytica/issues).
