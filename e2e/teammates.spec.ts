import { test, expect } from "@playwright/test";
import { alertEmail, plain } from "@/lib/alert-email";
import { deliver } from "@/lib/alert-runner";
import { escapeHtml } from "@/lib/email";
import { checkInvite, hashToken, inviteEmail, isToken, maskEmail, newToken, normalizeEmail } from "@/lib/team";

// Pure tests: no browser, no server.

const NOW = Date.UTC(2026, 11, 8, 12);
const invite = (extra: Partial<{ email: string; expires_at: string; accepted_at: string | null }> = {}) => ({
  email: "sam@example.com",
  expires_at: new Date(NOW + 86_400_000).toISOString(),
  accepted_at: null,
  ...extra,
});

test("invite tokens: random, url-safe, stored only as a hash", () => {
  const a = newToken();
  const b = newToken();
  expect(a).not.toBe(b);
  expect(isToken(a)).toBe(true);
  for (const bad of ["", "short", `${a}x`, a.replace(/.$/, "!"), 42, null]) expect(isToken(bad)).toBe(false);
  expect(hashToken(a)).toMatch(/^[0-9a-f]{64}$/);
  expect(hashToken(a)).toBe(hashToken(a));
});

test("invites: email must match, and expired or used ones are refused", () => {
  expect(checkInvite(invite(), "Sam@Example.com", NOW)).toBe("ok");
  expect(checkInvite(invite(), "someone@example.com", NOW)).toBe("wrong_account");
  expect(checkInvite(invite(), null, NOW)).toBe("wrong_account");
  expect(checkInvite(invite({ expires_at: new Date(NOW).toISOString() }), "sam@example.com", NOW)).toBe("expired");
  expect(checkInvite(invite({ accepted_at: new Date(NOW).toISOString() }), "sam@example.com", NOW)).toBe("used");
});

test("addresses are checked, lowercased and masked", () => {
  expect(normalizeEmail("  Sam@Example.COM ")).toBe("sam@example.com");
  for (const bad of ["sam", "sam@", "@example.com", "a b@example.com", "<x>@example.com", `${"a".repeat(250)}@example.com`, 5]) expect(normalizeEmail(bad)).toBeNull();
  expect(maskEmail("sam@example.com")).toBe("s•••@example.com");
});

test("the invite email escapes what it shows", () => {
  const mail = inviteEmail({ owner: "<b>owner</b>@example.com", domain: "site.test", link: "https://app.test/invite/abc" });
  expect(mail.subject).toBe("<b>owner</b>@example.com invited you to view site.test on Analytica");
  expect(mail.html).toContain("&lt;b&gt;owner&lt;/b&gt;@example.com");
  expect(mail.html).not.toContain("<b>owner</b>");
  expect(mail.html).toContain('href="https://app.test/invite/abc"');
  expect(mail.text).toContain("Accept invite: https://app.test/invite/abc");
  expect(escapeHtml(`"'&<>`)).toBe("&quot;&#39;&amp;&lt;&gt;");
});

test("an alert's embed becomes an email with the same text, fields and link", () => {
  const mail = alertEmail({
    title: "🔴 site.test is down",
    description: "**Status 503** since `12:00`\nSee [the status page](https://status.test)",
    fields: [{ name: "Checked from", value: "**iad1**" }],
    url: "https://app.test/site/site.test",
  });
  expect(mail.subject).toBe("🔴 site.test is down");
  expect(mail.text).toContain("Status 503 since 12:00");
  expect(mail.text).toContain("See the status page (https://status.test)");
  expect(mail.text).toContain("Checked from: iad1");
  expect(mail.text).toContain("Open in Analytica: https://app.test/site/site.test");
  expect(plain("__x__")).toBe("x");
});

test("alerts are emailed when the switch is on, and only then", async () => {
  const before = process.env.REPORTS_DRY_RUN;
  process.env.REPORTS_DRY_RUN = "1"; // render, send nothing
  try {
    const owners = [{ userId: "u1", discordId: null, email: "owner@example.com" }];
    const embed = { title: "Traffic is low" };
    expect(await deliver(owners, embed, { email: true })).toBe("sent");
    expect(await deliver(owners, embed, { email: false })).toBe("no_discord");
    expect(await deliver(owners, embed)).toBe("no_discord");
    expect(await deliver([{ userId: "u2", discordId: null, email: null }], embed, { email: true })).toBe("no_discord");
  } finally {
    if (before === undefined) delete process.env.REPORTS_DRY_RUN;
    else process.env.REPORTS_DRY_RUN = before;
  }
});
