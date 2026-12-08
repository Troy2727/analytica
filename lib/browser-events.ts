// Events a site sends from the browser with window.your_tracking("name", { props }),
// stored in browser_events (migration 032). Server-sent events (POST /api/events)
// stay in the events table.

export type PropValue = string | number | boolean;

export interface BrowserEvent {
  id: string;
  domain: string;
  name: string;
  props: Record<string, PropValue>;
  page: string;
  client_session_id: string | null;
  created_at: string;
}

const NAME = /^[A-Za-z0-9_ ]{1,40}$/;
const MAX_PROPS = 25;
const MAX_KEY = 40;
const MAX_VALUE = 100;

/** The event's name and kept properties, or null when the name is invalid. Bad or extra properties are dropped. */
export function parseBrowserEvent(body: { name?: unknown; props?: unknown }): { name: string; props: Record<string, PropValue> } | null {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!NAME.test(name)) return null;

  // Keys come from the visitor: collect them in a Map so a key like "__proto__"
  // can't reach an object's prototype; Object.fromEntries makes plain own properties.
  const props = new Map<string, PropValue>();
  if (body.props && typeof body.props === "object" && !Array.isArray(body.props)) {
    for (const [rawKey, value] of Object.entries(body.props)) {
      if (props.size >= MAX_PROPS) break;
      const key = rawKey.trim();
      if (!key || key.length > MAX_KEY) continue;
      if (typeof value === "string") {
        const v = value.trim().slice(0, MAX_VALUE);
        if (v) props.set(key, v);
      } else if ((typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean") {
        props.set(key, value);
      }
    }
  }
  return { name, props: Object.fromEntries(props) };
}
