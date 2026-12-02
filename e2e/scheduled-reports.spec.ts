import { expect, test } from "@playwright/test";
import { describeSchedule, nextRunAfter, reportWindow, runKeyFor, type Schedule } from "@/lib/report-schedule";
import { maskEmail, maxAttempts, normalizeEmail, retryDelaySeconds, scrubError, validateRecipients } from "@/lib/report-recipients";
import { renderReportEmail, type ReportData } from "@/lib/report-email";

// Pure-function specs for scheduled email reports (spec 02, section 5.1).

const t = (iso: string) => Date.parse(iso);
const iso = (ms: number) => new Date(ms).toISOString().replace(".000", "");
const daily = (timezone: string, hour: number): Schedule => ({ frequency: "daily", hour, timezone });
const chain = (s: Schedule, after: string, n: number) => {
  const out: string[] = [];
  let at = t(after);
  for (let i = 0; i < n; i++) out.push(iso((at = nextRunAfter(s, at))));
  return out;
};

test("U1 a weekly send lands on the next Monday at 08:00 local", () => {
  const s: Schedule = { frequency: "weekly", hour: 8, weekday: 1, timezone: "America/New_York" };
  expect(iso(nextRunAfter(s, t("2026-12-01T00:00:00Z")))).toBe("2026-12-07T13:00:00Z");
});

test("U2 a missing hour (spring forward) sends when the clock jumps, once", () => {
  expect(chain(daily("America/New_York", 2), "2026-03-07T12:00:00Z", 2)).toEqual(["2026-03-08T07:00:00Z", "2026-03-09T06:00:00Z"]);
});

test("U3 a repeated hour (fall back) sends on the first one only", () => {
  expect(chain(daily("America/New_York", 1), "2026-10-31T12:00:00Z", 2)).toEqual(["2026-11-01T05:00:00Z", "2026-11-02T06:00:00Z"]);
});

test("U4 a missing midnight sends when the clock jumps to 01:00", () => {
  expect(iso(nextRunAfter(daily("America/Sao_Paulo", 0), t("2018-11-03T12:00:00Z")))).toBe("2018-11-04T03:00:00Z");
});

test("U5 southern-hemisphere clock changes", () => {
  const s = daily("Australia/Sydney", 2);
  expect(iso(nextRunAfter(s, t("2026-04-04T00:00:00Z")))).toBe("2026-04-04T15:00:00Z");
  expect(iso(nextRunAfter(s, t("2026-10-03T00:00:00Z")))).toBe("2026-10-03T16:00:00Z");
});

test("U6 half- and quarter-hour zones", () => {
  expect(iso(nextRunAfter(daily("Asia/Kolkata", 8), t("2026-12-01T00:00:00Z")))).toBe("2026-12-01T02:30:00Z");
  expect(iso(nextRunAfter(daily("Asia/Kathmandu", 8), t("2026-12-01T00:00:00Z")))).toBe("2026-12-01T02:15:00Z");
});

test("U7 short months send on their last day", () => {
  const day31: Schedule = { frequency: "monthly", hour: 9, monthDay: 31, timezone: "UTC" };
  expect(chain(day31, "2027-01-31T09:00:00Z", 3)).toEqual(["2027-02-28T09:00:00Z", "2027-03-31T09:00:00Z", "2027-04-30T09:00:00Z"]);
  expect(iso(nextRunAfter(day31, t("2028-02-01T00:00:00Z")))).toBe("2028-02-29T09:00:00Z");
  expect(iso(nextRunAfter({ ...day31, monthDay: 30 }, t("2027-02-01T00:00:00Z")))).toBe("2027-02-28T09:00:00Z");
  expect(iso(nextRunAfter({ ...day31, monthDay: 29 }, t("2027-02-01T00:00:00Z")))).toBe("2027-02-28T09:00:00Z");
});

test("U8 consecutive sends always move forward", () => {
  const zones = ["UTC", "America/New_York", "Europe/Berlin", "Australia/Sydney", "Asia/Kolkata", "Asia/Kathmandu", "America/Sao_Paulo", "Pacific/Auckland", "Europe/London", "America/St_Johns"];
  for (const timezone of zones) {
    for (const s of [
      { frequency: "daily", hour: 2, timezone },
      { frequency: "weekly", hour: 1, weekday: 7, timezone },
      { frequency: "monthly", hour: 0, monthDay: 31, timezone },
    ] as Schedule[]) {
      let at = t("2026-01-01T00:00:00Z");
      for (let i = 0; i < 60; i++) {
        const next = nextRunAfter(s, at);
        expect(next).toBeGreaterThan(at);
        at = next;
      }
    }
  }
});

test("U10 both 01:00s of a fall-back day share one run key", () => {
  const s = daily("America/New_York", 1);
  expect(runKeyFor(s, t("2026-11-01T05:00:00Z"))).toBe("2026-11-01T01");
  expect(runKeyFor(s, t("2026-11-01T06:00:00Z"))).toBe("2026-11-01T01");
  expect(runKeyFor(s, t("2026-11-02T06:00:00Z"))).toBe("2026-11-02T01");
});

test("U11 report windows are whole local days; monthly is the last calendar month", () => {
  const weekly = reportWindow({ frequency: "weekly", hour: 8, weekday: 1, timezone: "America/New_York" }, t("2026-03-09T12:00:00Z"));
  expect([iso(weekly.from), iso(weekly.to)]).toEqual(["2026-03-02T05:00:00Z", "2026-03-09T04:00:00Z"]);
  expect((weekly.to - weekly.from) / 3_600_000).toBe(167);
  expect(weekly.prevTo).toBe(weekly.from);

  const day = reportWindow(daily("America/New_York", 8), t("2026-11-02T13:00:00Z"));
  expect((day.to - day.from) / 3_600_000).toBe(25);

  const month = reportWindow({ frequency: "monthly", hour: 9, monthDay: 1, timezone: "Europe/Berlin" }, t("2026-12-01T08:00:00Z"));
  expect([iso(month.from), iso(month.to), iso(month.prevFrom)]).toEqual(["2026-10-31T23:00:00Z", "2026-11-30T23:00:00Z", "2026-09-30T22:00:00Z"]);
  const january = reportWindow({ frequency: "monthly", hour: 9, monthDay: 1, timezone: "UTC" }, t("2027-01-01T09:00:00Z"));
  expect([iso(january.from), iso(january.prevFrom)]).toEqual(["2026-12-01T00:00:00Z", "2026-11-01T00:00:00Z"]);
});

test("U12 the schedule sentence", () => {
  const now = t("2026-12-01T00:00:00Z");
  expect(describeSchedule({ frequency: "weekly", hour: 8, weekday: 1, timezone: "Europe/Berlin" }, now)).toBe(
    "Sent every Monday at 8:00 AM, Berlin time. Next send: Mon 7 Dec, 8:00 AM CET."
  );
  expect(describeSchedule({ frequency: "monthly", hour: 9, monthDay: 31, timezone: "UTC" }, now)).toContain("On shorter months it's sent on the last day.");
  expect(describeSchedule(daily("America/New_York", 2), t("2026-03-07T12:00:00Z"))).toContain("Clocks change that day, so this send happens at 3:00 AM.");
});


test("U13 addresses are normalized and anything header-like is refused", () => {
  expect(normalizeEmail("  Ana@Example.COM ")).toBe("ana@example.com");
  for (const bad of ["a@b", "a b@c.com", "a@b.com\nbcc: x@y.com", "a,b@c.com", "<a@b.com>", "a@@b.com", "a@b..com", `${"x".repeat(250)}@b.com`]) {
    expect(normalizeEmail(bad), bad).toBeNull();
  }
  expect(validateRecipients(["A@x.com", "a@x.com"])).toEqual({ ok: true, emails: ["a@x.com"] });
  expect(validateRecipients(Array.from({ length: 11 }, (_, i) => `u${i}@x.com`)).ok).toBe(false);
  expect(maskEmail("jane@example.com")).toBe("j***@example.com");
});

test("U14 stored errors carry no addresses or keys", () => {
  const out = scrubError("Resend 422 for jane@example.com with key re_abcdefgh12345678 and token " + "a".repeat(64));
  expect(out).not.toContain("jane@");
  expect(out).not.toContain("re_abcdefgh");
  expect(out).not.toContain("a".repeat(64));
  expect(scrubError("x".repeat(500)).length).toBeLessThanOrEqual(300);
});

test("U15 retries back off 60 s doubling, capped at an hour; attempts clamp to 1-10", () => {
  expect([1, 2, 3, 7, 20].map(retryDelaySeconds)).toEqual([60, 120, 240, 3600, 3600]);
  expect([undefined, "abc", "0", "5", "99"].map(maxAttempts)).toEqual([3, 3, 1, 5, 10]);
});

const sample = (over: Partial<ReportData> = {}): ReportData => ({
  domain: "shop.example",
  frequency: "weekly",
  timezone: "Europe/Berlin",
  from: Date.parse("2026-11-22T23:00:00Z"),
  to: Date.parse("2026-11-29T23:00:00Z"),
  prevFrom: Date.parse("2026-11-15T23:00:00Z"),
  prevTo: Date.parse("2026-11-22T23:00:00Z"),
  views: 1240,
  prevViews: 1100,
  visitors: 300,
  prevVisitors: 320,
  topPages: [{ label: "/pricing", count: 400 }, { label: "/", count: 200 }],
  pagesTotal: 9,
  topSources: [{ label: "Direct Traffic", count: 120 }],
  sourcesTotal: 1,
  topCountries: [{ label: "Germany", count: 210 }],
  countriesTotal: 1,
  vitals: [{ key: "lcp", samples: 50, p75: 1800 }, { key: "inp", samples: 3, p75: 90 }],
  uptime: { up: 2010, total: 2016 },
  incidents: [{ startedAt: Date.parse("2026-11-24T10:05:00Z"), recoveredAt: Date.parse("2026-11-24T10:20:00Z") }],
  incidentsTotal: 1,
  ...over,
});
const links = { dashboard: "https://a.test/dashboard", manage: "https://a.test/manage", unsubscribe: "https://a.test/reports/unsubscribe/" + "f".repeat(64) };

test("U16 subject, period and comparison", () => {
  const e = renderReportEmail(sample(), links);
  expect(e.subject).toBe("shop.example: 1,240 page views, up 13% (Weekly report)");
  expect(e.text).toContain("Mon 23 Nov – Sun 29 Nov 2026");
  expect(e.text).toContain("Visitors: 300 (down 6% vs 320)");
  expect(renderReportEmail(sample({ prevViews: 0 }), links).subject).toBe("shop.example: 1,240 page views (Weekly report)");
});

test("U17 visitor-controlled text is escaped and never linked", () => {
  const evil = '<script>alert(1)</script><a href="https://evil.test">x</a>';
  const e = renderReportEmail(sample({ topPages: [{ label: evil, count: 5 }], topSources: [{ label: "https://evil.test/?q=<b>", count: 3 }] }), links);
  expect(e.html).not.toContain("<script>");
  expect(e.html).not.toContain('href="https://evil.test');
  expect(e.html).toContain("&lt;script&gt;");
  expect(e.html.match(/<a /g)?.length).toBe(3); // dashboard, manage, unsubscribe only
});

test("U18 email-safe markup: no images, SVG, scripts or external CSS", () => {
  const { html } = renderReportEmail(sample(), links);
  for (const banned of ["<img", "<svg", "<script", "<link", "<style", "url("]) expect(html).not.toContain(banned);
  expect(html).toContain('meta name="color-scheme" content="light"');
});

test("U19 thin data says so instead of guessing", () => {
  const e = renderReportEmail(sample({ views: 0, prevViews: 0, visitors: 0, prevVisitors: 0, topPages: [], pagesTotal: 0, uptime: { up: 0, total: 0 }, incidents: [], incidentsTotal: 0 }), links);
  expect(e.text).toContain("Nothing recorded in this period");
  expect(e.text).toContain("No uptime checks in this period");
  expect(e.text).toContain("INP: Not enough data");
  expect(renderReportEmail(sample(), links).text).toContain("+7 more in the dashboard");
});
