// Markers: moments on the traffic chart (a deploy, an incident, a campaign).
// Pure rules shared by the API route, the dialog and the chart (migration 022).

export const MARKER_KINDS = ["deploy", "incident", "campaign", "note"] as const;
export type MarkerKind = (typeof MARKER_KINDS)[number];

export interface Marker {
  id: string;
  at: string;
  label: string;
  kind: MarkerKind;
  source: "manual" | "api";
  link: string | null;
}

/** What a share link may see: no id, source or link (links can point at private repos). */
export type SharedMarker = Pick<Marker, "at" | "label" | "kind">;

export const KIND_STYLE: Record<MarkerKind, { label: string; color: string }> = {
  deploy: { label: "Deploy", color: "#34d399" },
  incident: { label: "Incident", color: "#fb7185" },
  campaign: { label: "Campaign", color: "#60a5fa" },
  note: { label: "Note", color: "#94a3b8" },
};

export const LABEL_MAX = 120;
export const LINK_MAX = 500;
export const MAX_PER_HOUR = 60;
const PAST_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;
const FUTURE_LIMIT_MS = 5 * 60 * 1000;

export type ParsedMarker =
  | { ok: true; value: { label: string; kind: MarkerKind; at: string; link: string | null } }
  | { ok: false; error: string };

/** Check a marker from the API or the dialog. `at` may be omitted (now), up to 7 days back and 5 minutes ahead. */
export function parseMarker(body: { label?: unknown; kind?: unknown; at?: unknown; link?: unknown }, now: number): ParsedMarker {
  const label = typeof body.label === "string" ? body.label.trim() : "";
  if (!label) return { ok: false, error: "label is required." };
  if (label.length > LABEL_MAX) return { ok: false, error: `label must be at most ${LABEL_MAX} characters.` };

  const kind = body.kind ?? "deploy";
  if (!MARKER_KINDS.includes(kind as MarkerKind)) {
    return { ok: false, error: `kind must be one of: ${MARKER_KINDS.join(", ")}.` };
  }

  let at = now;
  if (body.at !== undefined && body.at !== null && body.at !== "") {
    at = typeof body.at === "string" ? Date.parse(body.at) : NaN;
    if (Number.isNaN(at)) return { ok: false, error: "at must be an ISO 8601 time." };
    if (at < now - PAST_LIMIT_MS) return { ok: false, error: "at can be at most 7 days ago." };
    if (at > now + FUTURE_LIMIT_MS) return { ok: false, error: "at can't be in the future." };
  }

  let link: string | null = null;
  if (body.link !== undefined && body.link !== null && body.link !== "") {
    if (typeof body.link !== "string" || body.link.length > LINK_MAX || !/^https?:\/\//.test(body.link)) {
      return { ok: false, error: `link must be an http(s) URL of at most ${LINK_MAX} characters.` };
    }
    try {
      new URL(body.link);
    } catch {
      return { ok: false, error: `link must be an http(s) URL of at most ${LINK_MAX} characters.` };
    }
    link = body.link;
  }

  return { ok: true, value: { label, kind: kind as MarkerKind, at: new Date(at).toISOString(), link } };
}

/** Markers that fall in the same chart bucket share one pin. */
export interface MarkerPin<M extends SharedMarker = SharedMarker> {
  start: number;
  markers: M[];
}

/** Group markers by the bucket (hour or day start, from `bucketOf`) they fall in, oldest first. */
export function pinsOf<M extends SharedMarker>(markers: M[], bucketOf: (iso: string) => number): MarkerPin<M>[] {
  const pins = new Map<number, M[]>();
  for (const marker of [...markers].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const start = bucketOf(marker.at);
    pins.set(start, [...(pins.get(start) ?? []), marker]);
  }
  return [...pins.entries()].sort(([a], [b]) => a - b).map(([start, group]) => ({ start, markers: group }));
}

/**
 * Merge pins that would be drawn closer than `minGapPx` apart (a long range on a
 * phone), so each stays tappable. `indexOf` is a pin's position among the chart's
 * points and `stepPx` the distance between two points; a merged pin sits where
 * its first member is.
 */
export function crowdPins<M extends SharedMarker>(
  pins: MarkerPin<M>[],
  indexOf: (start: number) => number,
  stepPx: number,
  minGapPx: number
): MarkerPin<M>[] {
  const merged: MarkerPin<M>[] = [];
  let anchor = -Infinity;
  for (const pin of pins) {
    const i = indexOf(pin.start);
    const last = merged[merged.length - 1];
    if (last && (i - anchor) * stepPx < minGapPx) {
      last.markers = [...last.markers, ...pin.markers];
    } else {
      merged.push({ start: pin.start, markers: [...pin.markers] });
      anchor = i;
    }
  }
  return merged;
}

/** The CI step shown in Settings: one curl call after a deploy. */
export function curlSnippet(origin: string, domain: string): string {
  return [
    `curl -X POST ${origin}/api/markers \\`,
    `  -H "Authorization: Bearer $ANALYTICA_API_KEY" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"domain": "${domain}", "label": "Deployed '"$GIT_SHA"'", "kind": "deploy"}'`,
  ].join("\n");
}

export function githubActionsSnippet(origin: string, domain: string): string {
  return [
    "- name: Add a deploy marker to Analytica",
    "  if: success()",
    "  run: |",
    `    curl -fsS -X POST ${origin}/api/markers \\`,
    '      -H "Authorization: Bearer ${{ secrets.ANALYTICA_API_KEY }}" \\',
    '      -H "Content-Type: application/json" \\',
    `      -d "{\\"domain\\": \\"${domain}\\", \\"label\\": \\"Deployed \${GITHUB_SHA::7}\\", \\"kind\\": \\"deploy\\", \\"link\\": \\"\${{ github.server_url }}/\${{ github.repository }}/commit/\${{ github.sha }}\\"}"`,
  ].join("\n");
}
