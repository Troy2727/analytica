import { test, expect } from "@playwright/test";
import { isDay, matchSite, toRow } from "@/lib/search-console";
import { searchDays } from "@/lib/search-days";
import { cleanCode, needsCode, tokenLevel } from "@/lib/two-step";

// Pure tests: no browser, no server.

const jwt = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

test("the Search Console property: domain property first, then https, www and http", () => {
  const sites = [
    { siteUrl: "http://site.test/", permissionLevel: "siteOwner" },
    { siteUrl: "https://www.site.test/", permissionLevel: "siteFullUser" },
    { siteUrl: "sc-domain:site.test", permissionLevel: "siteOwner" },
  ];
  expect(matchSite("site.test", sites)).toBe("sc-domain:site.test");
  expect(matchSite("www.site.test", sites)).toBe("sc-domain:site.test");
  expect(matchSite("site.test", sites.slice(0, 2))).toBe("https://www.site.test/");
  expect(matchSite("site.test", sites.slice(0, 1))).toBe("http://site.test/");
  expect(matchSite("site.test", [{ siteUrl: "sc-domain:site.test", permissionLevel: "siteUnverifiedUser" }])).toBeNull();
  expect(matchSite("site.test", [{ siteUrl: "sc-domain:other.test", permissionLevel: "siteOwner" }])).toBeNull();
  expect(matchSite("site.test", [{ siteUrl: "https://site.test.evil/", permissionLevel: "siteOwner" }])).toBeNull();
});

test("Search Console rows and dates", () => {
  expect(toRow({ keys: ["analytics"], clicks: 12, impressions: 300, ctr: 0.04, position: 3.25 }, "analytics")).toEqual({
    key: "analytics",
    clicks: 12,
    impressions: 300,
    ctr: 0.04,
    position: 3.25,
  });
  expect(toRow({}, "Total")).toEqual({ key: "Total", clicks: 0, impressions: 0, ctr: null, position: null });
  for (const good of ["2026-12-08", "2024-02-29"]) expect(isDay(good)).toBe(true);
  for (const bad of ["2026-13-01", "2025-02-29", "2026-12-8", "yesterday", null]) expect(isDay(bad)).toBe(false);
});

test("the keywords range follows the dashboard's, at most 16 months", () => {
  const asOf = Date.UTC(2026, 11, 8, 15);
  expect(searchDays("last 7 days", asOf)).toEqual({ start: "2026-12-01", end: "2026-12-08" }); // last 7 days
  const lifetime = searchDays("0", asOf);
  expect(lifetime.end).toBe("2026-12-08");
  expect(lifetime.start).toBe("2025-08-15"); // 480 days back, not 1970
});

test("2-step login: a session owes the code only with a verified app and no aal2", () => {
  expect(tokenLevel(jwt({ aal: "aal2" }))).toBe("aal2");
  expect(tokenLevel("not-a-token")).toBeNull();
  const verified = [{ factor_type: "totp", status: "verified" }];
  expect(needsCode(jwt({ aal: "aal1" }), verified)).toBe(true);
  expect(needsCode(jwt({ aal: "aal2" }), verified)).toBe(false);
  expect(needsCode(jwt({ aal: "aal1" }), [{ factor_type: "totp", status: "unverified" }])).toBe(false);
  expect(needsCode(jwt({ aal: "aal1" }), [])).toBe(false);
  expect(needsCode(jwt({}), verified)).toBe(true);
  expect(cleanCode(" 123 456 ")).toBe("123456");
  expect(cleanCode("123-456")).toBe("123456");
  for (const bad of ["12345", "1234567", "abcdef"]) expect(cleanCode(bad)).toBeNull();
});
