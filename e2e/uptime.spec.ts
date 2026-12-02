import { test, expect } from "@playwright/test";
import {
  classifyResponse,
  describeError,
  displayStatus,
  formatDuration,
  formatUptime,
  isCheckableHost,
  isPrivateAddress,
  nextState,
  stripCells,
  toWindows,
} from "@/lib/uptime";

// --- Uptime logic (pure functions, no page) ---

test("only plain public hostnames are checked", () => {
  for (const host of ["example.com", "www.sub.example.co.uk", "analytica-phi.vercel.app", "xn--bcher-kva.example"]) {
    expect(isCheckableHost(host), host).toBe(true);
  }
  for (const host of [
    "",
    "localhost",
    "intranet",
    "127.0.0.1",
    "[::1]",
    "10.0.0.5",
    "example.com:8080",
    "a.local",
    "db.internal",
    "app.localhost",
    "user@example.com",
    "https://example.com",
    "example.com/path",
    "-bad.example.com",
    `${"a".repeat(250)}.com`,
  ]) {
    expect(isCheckableHost(host), host).toBe(false);
  }
});

test("private, loopback, link-local and metadata addresses are refused", () => {
  for (const ip of [
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "239.255.255.255", // top of multicast
    "255.255.255.255", // broadcast: caught by the a >= 224 branch, not a rule of its own
    "::",
    "::1",
    "fe80::1",
    "fc00::1",
    "fd00:ec2::254",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::a9fe:a9fe", // NAT64 of 169.254.169.254
    "64:ff9b::10.0.0.1",
    "64:ff9b:1::1",
    "2002:7f00:1::", // 6to4 of 127.0.0.1
    "2002:c0a8:101::1", // 6to4 of 192.168.1.1
    "2001:0:4136:e378::1", // Teredo
    "fec0::1",
    "not-an-ip",
  ]) {
    expect(isPrivateAddress(ip), ip).toBe(true);
  }
  for (const ip of ["93.184.216.34", "172.32.0.1", "8.8.8.8", "2606:2800:220:1::1", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1"]) {
    expect(isPrivateAddress(ip), ip).toBe(false);
  }
});

test("only server errors count as down; bot blocks and redirects are up", () => {
  for (const status of [200, 204, 301, 302, 401, 403, 404, 429]) expect(classifyResponse(status), String(status)).toBe(true);
  for (const status of [500, 502, 503, 599]) expect(classifyResponse(status), String(status)).toBe(false);
});

test("failed requests are described with fixed phrases", () => {
  expect(describeError(Object.assign(new Error("x"), { name: "TimeoutError" }))).toBe("Timed out after 10 s");
  expect(describeError(Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }))).toBe("DNS lookup failed");
  expect(describeError(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }))).toBe("Connection refused");
  expect(describeError(Object.assign(new TypeError("fetch failed"), { cause: { code: "CERT_HAS_EXPIRED" } }))).toBe("TLS error");
  expect(describeError(new Error("something private /etc/secret"))).toBe("Network error");
});

test("a site goes down after two failed runs and recovers on the first success", () => {
  const t0 = "2026-12-01T10:00:00.000Z";
  const t1 = "2026-12-01T10:05:00.000Z";
  const t2 = "2026-12-01T10:10:00.000Z";
  const t3 = "2026-12-01T10:15:00.000Z";

  expect(nextState(null, true, t0)).toEqual({ state: { status: "up", consecutiveFailures: 0, since: t0 }, event: "started" });
  expect(nextState(null, false, t0)).toEqual({ state: { status: "up", consecutiveFailures: 1, since: t0 }, event: null });

  const up = { status: "up" as const, consecutiveFailures: 0, since: t0 };
  const once = nextState(up, false, t1);
  expect(once).toEqual({ state: { status: "up", consecutiveFailures: 1, since: t0 }, event: null });
  expect(nextState(once.state, true, t2)).toEqual({ state: { status: "up", consecutiveFailures: 0, since: t0 }, event: null });

  const down = nextState(once.state, false, t2);
  expect(down).toEqual({ state: { status: "down", consecutiveFailures: 2, since: t2 }, event: "down" });
  expect(nextState(down.state, false, t3).event).toBeNull();
  expect(nextState(down.state, false, t3).state.status).toBe("down");
  expect(nextState(down.state, true, t3)).toEqual({ state: { status: "up", consecutiveFailures: 0, since: t3 }, event: "up" });
});

test("the pill shows Checking between the first failure and a confirmed outage", () => {
  expect(displayStatus(null)).toBe("none");
  expect(displayStatus({ status: "up", consecutive_failures: 0 })).toBe("up");
  expect(displayStatus({ status: "up", consecutive_failures: 1 })).toBe("checking");
  expect(displayStatus({ status: "down", consecutive_failures: 2 })).toBe("down");
});

test("uptime is truncated, never rounded up to 100%", () => {
  expect(formatUptime(1000, 1000)).toBe("100%");
  expect(formatUptime(9999, 10000)).toBe("99.99%");
  expect(formatUptime(99999, 100000)).toBe("99.99%");
  expect(formatUptime(1, 3)).toBe("33.33%");
  expect(formatUptime(1, 2)).toBe("50%");
  expect(formatUptime(999, 1000)).toBe("99.9%");
  expect(formatUptime(0, 0)).toBeNull();
});

test("durations use the two largest units", () => {
  expect(formatDuration(30_000)).toBe("under 1 min");
  expect(formatDuration(90_000)).toBe("1 min");
  expect(formatDuration(3_900_000)).toBe("1 h 5 min");
  expect(formatDuration(3_600_000)).toBe("1 h");
  expect(formatDuration((2 * 1440 + 4 * 60 + 7) * 60_000)).toBe("2 d 4 h");
});

test("the strip keeps the newest checks, oldest first, padded on the left", () => {
  const at = (m: number) => `2026-12-01T10:${String(m).padStart(2, "0")}:00.000Z`;
  const checks = [
    { checked_at: at(10), ok: false },
    { checked_at: at(0), ok: true },
    { checked_at: at(5), ok: true },
  ];
  expect(stripCells(checks, 5)).toEqual(["none", "none", "up", "up", "down"]);
  expect(stripCells(checks, 2)).toEqual(["up", "down"]);
});

test("summary rows map to 24 h / 7 d / 30 d windows", () => {
  const windows = toWindows([
    { window_hours: 24, total: "288", up: "287", avg_ms: "182.5" },
    { window_hours: 720, total: 100, up: 100, avg_ms: null },
  ]);
  expect(windows).toEqual([
    { windowHours: 24, total: 288, up: 287, avgMs: 182.5 },
    { windowHours: 168, total: 0, up: 0, avgMs: null },
    { windowHours: 720, total: 100, up: 100, avgMs: null },
  ]);
});
