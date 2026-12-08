import { test, expect } from "@playwright/test";
import { choiceFromUrl, daysOf, resolveCompare, resolveTimeframe, writeChoiceToUrl } from "@/lib/date-range";
import { isBot, parseIpRule } from "@/lib/excluded-traffic";
import { comparisonWindows, isHourly, rangeTimeframe, withinTimeframe } from "@/lib/timeframe";

// Pure functions only. Monday Dec 7, 2026, 10:00 in New York (UTC-5; daylight time ended Nov 1).
const ZONE = "America/New_York";
const NOW = Date.UTC(2026, 11, 7, 15);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const midnight = (m: number, d: number, y = 2026, offset = 5) => Date.UTC(y, m - 1, d, offset); // NY midnight in UTC
const resolve = (preset: string, from?: string, to?: string) => resolveTimeframe({ preset, from, to }, ZONE, NOW);

test("calendar presets follow the site's timezone", () => {
  expect(resolve("today")).toBe(rangeTimeframe(midnight(12, 7), null));
  expect(resolve("yesterday")).toBe(rangeTimeframe(midnight(12, 6), midnight(12, 7)));
  expect(resolve("this-week")).toBe(rangeTimeframe(midnight(12, 6), null)); // weeks start on Sunday
  expect(resolve("last-week")).toBe(rangeTimeframe(midnight(11, 29), midnight(12, 6)));
  expect(resolve("this-month")).toBe(rangeTimeframe(midnight(12, 1), null));
  expect(resolve("last-month")).toBe(rangeTimeframe(midnight(11, 1, 2026, 4), midnight(12, 1))); // Nov 1 began in daylight time
  expect(resolve("this-year")).toBe(rangeTimeframe(midnight(1, 1), null));
  // Custom: both days included, earlier first.
  expect(resolve("custom", "2026-11-20", "2026-11-10")).toBe(rangeTimeframe(midnight(11, 10), midnight(11, 21)));
  // Rolling presets keep the old values; anything unknown is Lifetime.
  expect(resolve("last-7-days")).toBe("last 7 days");
  expect(resolve("last-24-hours")).toBe("last 1 day");
  expect(resolve("lifetime")).toBe("0");
  expect(resolve("custom", "2026-02-30", "2026-03-01")).toBe("0");
  expect(resolve("next-decade")).toBe("0");
});

test("a range with an end keeps later rows out", () => {
  const rows = ["2026-12-06T04:59:59Z", "2026-12-06T10:00:00Z", "2026-12-07T04:59:59Z", "2026-12-07T05:00:00Z"].map((created_at) => ({ created_at }));
  expect(withinTimeframe(rows, resolve("yesterday"), NOW).map((r) => r.created_at)).toEqual(["2026-12-06T10:00:00Z", "2026-12-07T04:59:59Z"]);
  expect(isHourly(resolve("yesterday"))).toBe(true);
  expect(isHourly(resolve("last-week"))).toBe(false);
  expect(daysOf(resolve("last-week"), ZONE, NOW)).toEqual({ from: "2026-11-29", to: "2026-12-05" });
  expect(daysOf(resolve("today"), ZONE, NOW)).toEqual({ from: "2026-12-07", to: "2026-12-07" });
});

test("compare with the previous period, the same weekdays, last year or picked days", () => {
  const yesterday = resolve("yesterday");
  expect(comparisonWindows(yesterday, NOW)).toMatchObject({ previousStart: midnight(12, 5), previousEnd: midnight(12, 6), windowMs: DAY });
  expect(comparisonWindows(yesterday, NOW, "weekday")).toMatchObject({ previousStart: midnight(11, 29), previousEnd: midnight(11, 30), windowMs: 7 * DAY });
  expect(comparisonWindows(yesterday, NOW, "year")).toMatchObject({ previousStart: midnight(12, 6, 2025), previousEnd: midnight(12, 7, 2025) });
  // Today so far meets yesterday up to the same time.
  expect(comparisonWindows(resolve("today"), NOW)).toEqual({
    currentStart: midnight(12, 7),
    currentEnd: NOW,
    previousStart: midnight(12, 6),
    previousEnd: NOW - DAY,
    windowMs: DAY,
  });
  // Last month is 30 days and an hour long (clock change): it moves back 30 whole days.
  expect(comparisonWindows(resolve("last-month"), NOW)?.windowMs).toBe(30 * DAY);
  const picked = resolveCompare({ mode: "custom", from: "2026-10-01", to: "2026-10-07" }, ZONE)!;
  expect(comparisonWindows(resolve("last-week"), NOW, picked)).toMatchObject({ previousStart: midnight(10, 1, 2026, 4), previousEnd: midnight(10, 8, 2026, 4) });
  expect(resolveCompare({ mode: "custom", from: "2026-10-01" }, ZONE)).toBeNull();
  expect(comparisonWindows("0", NOW, "year")).toBeNull();
});

test("the choice round-trips through the address", () => {
  const url = writeChoiceToUrl(new URL("https://x.test/site/a?tab=discuss"), { preset: "custom", from: "2026-11-01", to: "2026-11-15" }, { mode: "custom", from: "2026-10-01", to: "2026-10-15" });
  expect(url.search).toBe("?tab=discuss&range=custom&from=2026-11-01&to=2026-11-15&compare=custom&cfrom=2026-10-01&cto=2026-10-15");
  expect(choiceFromUrl(url.searchParams)).toEqual({
    choice: { preset: "custom", from: "2026-11-01", to: "2026-11-15" },
    compare: { mode: "custom", from: "2026-10-01", to: "2026-10-15" },
  });
  expect(writeChoiceToUrl(new URL("https://x.test/?range=today&compare=year"), { preset: "lifetime" }, null).search).toBe("");
  expect(choiceFromUrl(new URLSearchParams("range=bogus&compare=never"))).toEqual({ choice: { preset: "lifetime" }, compare: null });
});

// --- Excluded traffic ---

test("known bots are recognised, real browsers are not", () => {
  const bots = [
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36",
    "facebookexternalhit/1.1",
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    "curl/8.4.0",
    "python-requests/2.31",
    "Mozilla/5.0 (compatible; UptimeRobot/2.0; http://www.uptimerobot.com/)",
    "",
    null,
  ];
  for (const ua of bots) expect(isBot(ua), String(ua)).toBe(true);
  const browsers = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
    "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 DuckDuckGo/5",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.1; rv:132.0) Gecko/20100101 Firefox/132.0",
  ];
  for (const ua of browsers) expect(isBot(ua), ua).toBe(false);
});

test("IP addresses and ranges are checked and tidied", () => {
  expect(parseIpRule(" 203.0.113.7 ")).toBe("203.0.113.7");
  expect(parseIpRule("203.0.113.0/24")).toBe("203.0.113.0/24");
  expect(parseIpRule("2001:DB8::/32")).toBe("2001:db8::/32");
  expect(parseIpRule("::1")).toBe("::1");
  expect(parseIpRule("::ffff:192.0.2.1")).toBe("::ffff:192.0.2.1");
  expect(parseIpRule("2001:db8:0:0:0:0:0:1")).toBe("2001:db8:0:0:0:0:0:1");
  for (const bad of ["256.1.1.1", "1.2.3", "1.2.3.4/33", "2001:db8::/129", "abc", "1::2::3", "1.2.3.4/24/1", "1.2.3.4/", "", "01.2.3.4"]) {
    expect(parseIpRule(bad), bad).toBeNull();
  }
});
