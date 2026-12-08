// A visitor's screen size and browser language: checked by /api/track (the
// values come from any page, so they are bounded) and named for the dashboard.

const SCREEN = /^\d{2,5}x\d{2,5}$/;
// A BCP 47 tag as browsers report it: "en", "en-US", "zh-Hant-TW", "es-419".
const LANGUAGE = /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$/i;

/** "1920x1080", or null when the value isn't a screen size. */
export const parseScreenSize = (value: unknown): string | null =>
  typeof value === "string" && SCREEN.test(value) ? value : null;

/** A language tag with the usual casing ("en-US"), or null when it isn't one. */
export function parseLanguage(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 35 || !LANGUAGE.test(value)) return null;
  try {
    return Intl.getCanonicalLocales(value)[0] ?? null;
  } catch {
    return null;
  }
}

/** "1920 × 1080" for the Screen Sizes card; other values (Unknown) as they are. */
export const screenLabel = (value: string) => (SCREEN.test(value) ? value.replace("x", " × ") : value);

const names = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "language", languageDisplay: "standard" }) : null;

/** "English (United States)" for "en-US"; the tag itself when it has no name. */
export function languageName(tag: string): string {
  if (!LANGUAGE.test(tag)) return tag; // "Unknown"
  try {
    const name = names?.of(tag);
    return name && name !== tag ? name : tag;
  } catch {
    return tag;
  }
}
