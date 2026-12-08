import { test, expect } from "@playwright/test";
import {
  alertSummary,
  buildAlertEmbed,
  buildDownEmbed,
  buildUpEmbed,
  buildWeeklyEmbed,
  countsAgainstCap,
  detectErrorSpike,
  detectNewErrors,
  detectPoorVitals,
  errorFingerprint,
  fingerprintGroups,
  isCoolingDown,
  resolveSettings,
} from "@/lib/alerts";
import type { WebVital } from "@/types";

// --- Smart-alert rules (pure functions, no page) ---

test("settings default to on, stored values win", () => {
  expect(resolveSettings(null)).toEqual({
    uptime_alerts: true,
    error_alerts: true,
    vitals_alerts: true,
    traffic_alerts: true,
    weekly_summary: true,
    email_alerts: true,
  });
  expect(resolveSettings({ traffic_alerts: false })).toMatchObject({ traffic_alerts: false, error_alerts: true });
});

test("an error spike needs volume, several sessions and 3x the usual rate", () => {
  expect(detectErrorSpike({ occurrences: 9, sessions: 9 }, 0).fire).toBe(false);
  expect(detectErrorSpike({ occurrences: 10, sessions: 2 }, 0).fire).toBe(false);
  expect(detectErrorSpike({ occurrences: 10, sessions: 3 }, 120).fire).toBe(false); // usual 5/h: only 2x
  expect(detectErrorSpike({ occurrences: 10, sessions: 3 }, 24).fire).toBe(true); // usual 1/h
  const quiet = detectErrorSpike({ occurrences: 10, sessions: 3 }, 0); // no baseline: floor of 1/h
  expect(quiet.fire).toBe(true);
  expect(quiet.ratio).toBe(10);
});

test("error types are identified without their ids and numbers", () => {
  expect(errorFingerprint("TypeError", "Failed chunk 123")).toBe(errorFingerprint("TypeError", "Failed chunk 456"));
  expect(errorFingerprint("Error", "order 3fa85f64-5717-4562-b3fc-2c963f66afa6 missing")).toBe("error: order <id> missing");
  expect(errorFingerprint("Error", "token a1b2c3d4e5f6 expired")).toBe("error: token <id> expired");
  expect(errorFingerprint("TypeError", "x is undefined")).not.toBe(errorFingerprint("TypeError", "y is undefined"));
});

test("new error types: seen twice this hour, never in the previous 7 days", () => {
  const current = fingerprintGroups([
    { name: "TypeError", message: "chunk 1 failed", occurrences: 2, sessions: 2 },
    { name: "TypeError", message: "chunk 2 failed", occurrences: 3, sessions: 1 },
    { name: "Error", message: "once", occurrences: 1, sessions: 1 },
    { name: "Error", message: "old", occurrences: 7, sessions: 4 },
  ]);
  expect(current.map((g) => g.occurrences)).toEqual([7, 5, 1]); // most frequent first
  expect(current[1]).toMatchObject({ fingerprint: "typeerror: chunk # failed", occurrences: 5, sessions: 3, message: "chunk 2 failed" });
  const fresh = detectNewErrors(current, new Set([errorFingerprint("Error", "old")]));
  expect(fresh.map((g) => g.fingerprint)).toEqual(["typeerror: chunk # failed"]);
});

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const vital = (minutesAgo: number, lcp: number): WebVital => ({
  id: String(minutesAgo),
  domain: "site.test",
  page: "https://site.test/",
  lcp_ms: lcp,
  inp_ms: null,
  cls: null,
  fcp_ms: null,
  ttfb_ms: null,
  country: null,
  device_type: null,
  browser_name: null,
  client_session_id: null,
  created_at: new Date(NOW - minutesAgo * 60_000).toISOString(),
});
/** `perBucket` loads of `lcp` in each of the three 2-hour buckets of the last 6 h. */
const loads = (perBucket: [number, number][]) =>
  perBucket.flatMap(([count, lcp], bucket) => Array.from({ length: count }, (_, i) => vital(300 - bucket * 120 + i, lcp)));

test("poor Web Vitals must hold in every 2-hour bucket with enough samples", () => {
  expect(detectPoorVitals(loads([[5, 4500], [5, 5000], [5, 4200]]), "lcp", NOW)).toMatchObject({ fire: true, samples: 15 });
  expect(detectPoorVitals(loads([[4, 4500], [5, 5000], [5, 4200]]), "lcp", NOW).fire).toBe(false); // too few in one bucket
  expect(detectPoorVitals(loads([[5, 4500], [5, 1200], [5, 4200]]), "lcp", NOW).fire).toBe(false); // one good bucket
  expect(detectPoorVitals(loads([[5, 4000], [5, 4000], [5, 4000]]), "lcp", NOW).fire).toBe(false); // equal to the threshold isn't poor
  const old = [...loads([[5, 4500], [5, 5000], [5, 4200]]), ...Array.from({ length: 20 }, (_, i) => vital(400 + i, 100))];
  expect(detectPoorVitals(old, "lcp", NOW).samples).toBe(15); // rows older than 6 h ignored
});

test("CLS uses its own poor threshold", () => {
  const cls = (minutesAgo: number, value: number): WebVital => ({ ...vital(minutesAgo, 0), lcp_ms: null, cls: String(value) });
  const rows = [0, 1, 2].flatMap((b) => Array.from({ length: 5 }, (_, i) => cls(300 - b * 120 + i, 0.3)));
  expect(detectPoorVitals(rows, "cls", NOW).fire).toBe(true);
  expect(detectPoorVitals(rows.map((r) => ({ ...r, cls: "0.2" })), "cls", NOW).fire).toBe(false);
});

test("cooldowns and the daily cap", () => {
  expect(isCoolingDown(null, HOUR, NOW)).toBe(false);
  expect(isCoolingDown(new Date(NOW - HOUR + 1000).toISOString(), HOUR, NOW)).toBe(true);
  expect(isCoolingDown(new Date(NOW - HOUR).toISOString(), HOUR, NOW)).toBe(false);

  const recent = (n: number, kind: "error_spike" | "weekly_summary") =>
    Array.from({ length: n }, (_, i) => ({ kind, created_at: new Date(NOW - i * HOUR).toISOString() }));
  expect(countsAgainstCap(recent(10, "error_spike"), NOW)).toBe(true);
  expect(countsAgainstCap(recent(9, "error_spike"), NOW)).toBe(false);
  expect(countsAgainstCap([...recent(9, "error_spike"), ...recent(5, "weekly_summary")], NOW)).toBe(false);
  expect(countsAgainstCap(recent(10, "error_spike").map((e) => ({ ...e, created_at: new Date(NOW - 25 * HOUR).toISOString() })), NOW)).toBe(false);
});

test("Discord messages: titles, fields and length limits", () => {
  const at = new Date(NOW).toISOString();
  const down = buildDownEmbed({ domain: "site.test", message: "HTTP 503", at });
  expect(down.title).toBe("Site down: site.test");
  expect(down.fields?.map((f) => f.name)).toEqual(["Domain", "Reason", "Down since"]);
  expect(buildUpEmbed({ domain: "site.test", downtimeMs: 12 * 60_000, at }).fields?.[1]).toMatchObject({ name: "Downtime", value: "12 min" });

  const long = "x".repeat(5000);
  const spike = buildAlertEmbed(
    { kind: "error_spike", domain: "site.test", occurrences: 40, baselinePerHour: 2, sessions: 12, top: { name: "TypeError", message: long } },
    at
  );
  expect(spike.title).toBe("Error spike on site.test");
  for (const f of spike.fields ?? []) {
    expect(f.name.length).toBeLessThanOrEqual(256);
    expect(f.value.length).toBeLessThanOrEqual(1024);
  }
  expect(spike.fields?.find((f) => f.name === "Most common")?.value.length).toBeLessThanOrEqual(200);

  const phishing = buildAlertEmbed(
    { kind: "error_spike", domain: "site.test", occurrences: 40, baselinePerHour: 2, sessions: 12, top: { name: "Error", message: "[Log in](https://evil.test) **now**" } },
    at
  );
  expect(phishing.fields?.find((f) => f.name === "Most common")?.value).toBe("Error: \\[Log in\\]\\(https://evil.test\\) \\*\\*now\\*\\*");
  // The dashboard history shows the text as written, without escapes.
  expect(alertSummary({ kind: "new_error", domain: "site.test", groups: [{ fingerprint: "f", name: "TypeError", message: "foo() failed", occurrences: 2, sessions: 1 }] })).toBe(
    "TypeError: foo() failed"
  );

  const groups = Array.from({ length: 7 }, (_, i) => ({ fingerprint: `f${i}`, name: "Error", message: `m${i}`, occurrences: 3, sessions: 2 }));
  const fresh = buildAlertEmbed({ kind: "new_error", domain: "site.test", groups }, at);
  expect(fresh.fields).toHaveLength(6); // domain + 5 listed
  expect(fresh.footer?.text).toBe("+2 more");

  const lcp = buildAlertEmbed({ kind: "poor_vital", domain: "site.test", key: "lcp", p75: 4800, samples: 30, worst: 5200 }, at);
  expect(lcp.title).toBe("LCP is poor on site.test");
  expect(lcp.fields?.find((f) => f.name === "Poor above")?.value).toBe("4.00 s");

  const traffic = { kind: "traffic_drop", domain: "site.test", actual: 41, expected: 120, lower: 85, upper: 155, hours: 3 } as const;
  expect(alertSummary(traffic)).toBe("41 page views in 3 h; expected about 120 (normal 85–155)");
  const trafficEmbed = buildAlertEmbed(traffic, at);
  expect(trafficEmbed.title).toBe("Traffic below normal on site.test");
  expect(trafficEmbed.fields?.map((f) => f.name)).toEqual(["Domain", "Last 3 h", "Expected", "Normal range"]);

  const burn = {
    kind: "budget_burn",
    domain: "site.test",
    targetKind: "uptime",
    level: "fast",
    target: 99.5,
    windowDays: 28,
    burn: 16.6,
    remaining: 0.5,
  } as const;
  expect(alertSummary(burn)).toBe("Uptime budget burning 17× too fast (last hour); 50.0% left");
  const burnEmbed = buildAlertEmbed(burn, at);
  expect(burnEmbed.title).toBe("Uptime target at risk on site.test");
  // 50% of 28 days' budget at 16.6× ≈ 20 h left
  expect(burnEmbed.fields?.find((f) => f.name === "Gone at this pace in")?.value).toBe("20 h 14 min");
  expect(buildAlertEmbed({ ...burn, remaining: -0.1 }, at).fields?.some((f) => f.name === "Gone at this pace in")).toBe(false);

  const sites = Array.from({ length: 10 }, (_, i) => ({
    domain: `s${i}.test`,
    views: 100,
    viewsChange: 12,
    uptime: "99.9%",
    incidents: 1,
    errors: 3,
    newErrorAlerts: 0,
    vitals: ["LCP 2.10 s"],
    alerts: 1,
  }));
  const weekly = buildWeeklyEmbed(sites, at);
  expect(weekly.fields).toHaveLength(8);
  expect(weekly.footer?.text).toBe("+2 more sites");
  expect(weekly.fields?.[0].value).toContain("Views: 100 (+12%)");
});
