import { test, expect } from "@playwright/test";
import type { BrowserEvent } from "@/lib/browser-events";
import { parseBrowserEvent } from "@/lib/browser-events";
import { detailNames, detailValues, eventCountries, eventPages, eventsReport } from "@/lib/events-report";
import { applyFilters } from "@/lib/filters";
import { dimensionValue as gaValue, GA_REPORTS } from "@/lib/ga-import";
import { countSeries, lineKey } from "@/lib/report-series";
import { sourcesReport } from "@/lib/sources-report";
import { referrerHost, trafficType, visitOrigin, type VisitTags } from "@/lib/traffic-types";
import type { Engagement, PageView, Visit } from "@/types";

// --- Traffic types (pure functions, no page) ---

const none: VisitTags = { referrer: null, utm_source: null, utm_medium: null, utm_campaign: null, utm_term: null, utm_content: null };

test("traffic types follow source, medium and campaign", () => {
  const type = (source: string, medium: string | null = null, campaign: string | null = null) => trafficType({ source, medium, campaign });
  expect(type("direct")).toBe("Direct");
  expect(type("google.com", "organic")).toBe("Search");
  expect(type("google", "cpc")).toBe("Paid search");
  expect(type("facebook.com", "paid_social")).toBe("Paid social");
  expect(type("t.co", "referral")).toBe("Social");
  expect(type("youtube.com")).toBe("Video");
  expect(type("chatgpt.com", "referral")).toBe("AI chat");
  expect(type("newsletter", "email")).toBe("Email");
  expect(type("github.com", "referral")).toBe("Websites");
  expect(type("partner", "affiliate")).toBe("Partners");
  expect(type("network", "display")).toBe("Ads");
  expect(type("someone")).toBe("Other");
  // A dotted site name matches whole labels only: "notgoogle.com" is not Google.
  expect(type("notgoogle.com", "referral")).toBe("Websites");
});

test("referrer host drops www and same-site links", () => {
  expect(referrerHost("https://www.google.com/search?q=x", "site.test")).toBe("google.com");
  expect(referrerHost("https://site.test/pricing", "site.test")).toBeNull();
  expect(referrerHost("not a url", "site.test")).toBeNull();
  expect(referrerHost(42, "site.test")).toBeNull();
});

test("a visit's origin: tags win, then ?ref, then the referrer, else direct", () => {
  expect(visitOrigin({ ...none, utm_source: "newsletter", utm_medium: "email", utm_campaign: "dec", referrer: "mail.google.com" }, null)).toMatchObject({
    source: "newsletter",
    medium: "email",
    campaign: "dec",
    type: "Email",
  });
  expect(visitOrigin(none, "producthunt")).toMatchObject({ source: "producthunt", medium: null, type: "Other" });
  expect(visitOrigin({ ...none, referrer: "google.com" }, null)).toMatchObject({ source: "google.com", medium: "organic", type: "Search" });
  expect(visitOrigin({ ...none, referrer: "chatgpt.com" }, null)).toMatchObject({ medium: "ai", type: "AI chat" });
  expect(visitOrigin(none, null)).toMatchObject({ source: "direct", type: "Direct" });
});

// --- Events sent from pages ---

test("browser event names and details are checked", () => {
  expect(parseBrowserEvent({ name: "signup", props: { plan: "pro", seats: 3, trial: true, nested: { a: 1 } } })).toEqual({
    name: "signup",
    props: { plan: "pro", seats: 3, trial: true },
  });
  expect(parseBrowserEvent({ name: "bad-name!" })).toBeNull();
  expect(parseBrowserEvent({ name: "" })).toBeNull();
  expect(parseBrowserEvent({ name: "x".repeat(41) })).toBeNull();
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}`, i]));
  expect(Object.keys(parseBrowserEvent({ name: "many", props: many })!.props)).toHaveLength(25);
  expect(parseBrowserEvent({ name: "long", props: { v: "y".repeat(300) } })!.props.v).toHaveLength(100);
  // A "__proto__" detail is kept as a plain value and never changes the object's prototype.
  const sneaky = parseBrowserEvent({ name: "sneaky", props: JSON.parse('{"__proto__": {"admin": true}, "plan": "pro"}') })!;
  expect(Object.getPrototypeOf(sneaky.props)).toBe(Object.prototype);
  expect(sneaky.props).toEqual({ plan: "pro" });
  expect((sneaky.props as Record<string, unknown>).admin).toBeUndefined();
});

const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 12, minutes)).toISOString();
const event = (name: string, session: string | null, props: BrowserEvent["props"] = {}, page = "https://site.test/"): BrowserEvent => ({
  id: `${name}-${session}-${Math.random()}`,
  domain: "site.test",
  name,
  props,
  page,
  client_session_id: session,
  created_at: at(0),
});

const events = [
  event("signup", "A", { plan: "pro" }, "https://site.test/pricing"),
  event("signup", "A", { plan: "free" }, "https://site.test/pricing"),
  event("signup", "B", {}),
  event("copy_snippet", null, { framework: "next" }),
];

test("events report counts events and visits per name", () => {
  const { rows, total } = eventsReport(events);
  expect(rows.map((r) => [r.name, r.count, r.visits])).toEqual([
    ["signup", 3, 2],
    ["copy_snippet", 1, 1],
  ]);
  expect(rows[0].perVisit).toBe(1.5);
  expect(total).toMatchObject({ count: 4, visits: 3 });
});

test("event details, pages and countries", () => {
  const signups = events.filter((e) => e.name === "signup");
  expect(detailNames(signups)).toEqual(["plan"]);
  expect(detailValues(signups, "plan").map((r) => [r.key, r.count])).toEqual([
    ["(not set)", 1],
    ["free", 1],
    ["pro", 1],
  ]);
  expect(eventPages(signups).map((r) => [r.key, r.count])).toEqual([
    ["/pricing", 2],
    ["/", 1],
  ]);
  const views: PageView[] = [{ id: "1", domain: "site.test", page: "https://site.test/", created_at: at(0), client_session_id: "A", country: "US" }];
  expect(eventCountries(signups, views).map((r) => [r.key, r.count])).toEqual([
    ["US", 2],
    ["Unknown", 1],
  ]);
});

// --- Sources report ---

const visit = (session: string, source: string, type: string, medium: string | null = null): Visit => ({
  session_id: `visit-${session}`,
  event: "session_start",
  created_at: at(0),
  source,
  medium,
  traffic_type: type,
  client_session_id: session,
});
const view = (session: string, page: string): PageView => ({ id: `${session}-${page}`, domain: "site.test", page: `https://site.test/${page}`, created_at: at(0), client_session_id: session });
const engaged = (session: string, ms: number): Engagement => ({ id: session, domain: "site.test", page: "https://site.test/", client_session_id: session, engaged_ms: ms, created_at: at(0) });

const visits = [visit("A", "google.com", "Search", "organic"), visit("B", "google.com", "Search", "organic"), visit("C", "direct", "Direct")];
const pageViews = [view("A", ""), view("A", "pricing"), view("B", ""), view("C", "thanks")];
const engagement = [engaged("A", 4000), engaged("B", 12000), engaged("C", 2000)];

test("sources report groups visits and measures engagement and goals", () => {
  const { rows, total } = sourcesReport({ visits, pageViews, engagement, browserEvents: [] }, "type", ["/thanks"]);
  const search = rows.find((r) => r.key === "Search")!;
  expect(search).toMatchObject({ visits: 2, engaged: 2, engagedRate: 100, viewsPerVisit: 1.5, goalVisits: 0 });
  expect(search.avgTimeS).toBe(8);
  // C stayed 2 s on one page, but reached the goal page, so it counts as engaged.
  expect(rows.find((r) => r.key === "Direct")).toMatchObject({ visits: 1, engaged: 1, goalVisits: 1, goalRate: 100 });
  expect(total).toMatchObject({ visits: 3, engaged: 3, goalVisits: 1 });
  expect(sourcesReport({ visits, pageViews, engagement, browserEvents: [] }, "source_medium", []).rows.map((r) => r.key)).toEqual([
    "google.com / organic",
    "direct / (none)",
  ]);
});

test("a traffic type filter keeps that type's visits and their page views", () => {
  const result = applyFilters(pageViews, visits, [{ dimension: "type", value: "Direct" }]);
  expect(result.visits.map((v) => v.client_session_id)).toEqual(["C"]);
  expect(result.pageViews.map((v) => v.client_session_id)).toEqual(["C"]);
});

// --- Chart series ---

test("series count each chosen line apart from the total, whatever the line is called", () => {
  const rows = [
    { created_at: at(0), name: "total" },
    { created_at: at(1), name: "at" },
    { created_at: at(2), name: "other" },
  ];
  const asOf = Date.UTC(2026, 0, 1, 13, 0);
  const points = countSeries(rows, (r) => r.name, ["total", "at"], "last 1 day", asOf);
  const sum = (field: string) => points.reduce((n, p) => n + p[field], 0);
  expect(sum("total")).toBe(3);
  expect(sum(lineKey(0))).toBe(1);
  expect(sum(lineKey(1))).toBe(1);
  expect(points.every((p) => typeof p.at === "number" && p.at > 1e12)).toBe(true);
});

// --- Google Analytics import ---

test("imported sessions get our traffic types, GA's (placeholders) read as missing", () => {
  const ga = (source: string, medium: string, campaign: string) => ({ dimensionValues: [{ value: "20240101" }, { value: source }, { value: medium }, { value: campaign }] });
  expect(gaValue("type", ga("(direct)", "(none)", "(direct)"))).toBe("Direct");
  expect(gaValue("type", ga("google", "organic", "(organic)"))).toBe("Search");
  expect(gaValue("type", ga("google", "cpc", "brand"))).toBe("Paid search");
  expect(gaValue("type", ga("chatgpt.com", "referral", "(referral)"))).toBe("AI chat");
  expect(gaValue("type", ga("(not set)", "(not set)", "(not set)"))).toBe("Direct");
  // The new report comes last, so an import already under way keeps its place.
  expect(GA_REPORTS[GA_REPORTS.length - 1].key).toBe("type");
});
