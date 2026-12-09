// Receives events from public/tracking-script.js running on customers' sites.

import { NextRequest, NextResponse } from "next/server";
import { parseBrowserEvent } from "@/lib/browser-events";
import { CORS_HEADERS } from "@/lib/cors";
import { clientIp, isBot } from "@/lib/excluded-traffic";
import { parseJsError } from "@/lib/js-errors";
import { normalizeLinkUrl } from "@/lib/link-url";
import { parseLanguage, parseScreenSize } from "@/lib/screen-language";
import { supabase } from "@/lib/supabase";
import { referrerHost, tag, visitOrigin } from "@/lib/traffic-types";
import { parseVitals } from "@/lib/web-vitals";

export const dynamic = "force-dynamic";

const EVENTS = ["session_start", "pageview", "session_end", "engagement", "outbound_click", "file_download", "web_vitals", "js_error", "custom"] as const;

interface TrackRequest {
  event: (typeof EVENTS)[number];
  domain: string;
  url: string;
  sessionId?: string;
  visitorId?: unknown;
  engagedMs?: unknown;
  targetUrl?: unknown;
  lcp?: unknown;
  inp?: unknown;
  cls?: unknown;
  fcp?: unknown;
  ttfb?: unknown;
  name?: unknown;
  message?: unknown;
  stack?: unknown;
  file?: unknown;
  line?: unknown;
  col?: unknown;
  source?: string;
  referrer?: unknown;
  utm_source?: unknown;
  utm_medium?: unknown;
  utm_campaign?: unknown;
  utm_term?: unknown;
  utm_content?: unknown;
  props?: unknown;
  operatingSystem?: string;
  deviceType?: string;
  browserName?: string;
  screenSize?: unknown;
  language?: unknown;
}

const SESSION_ID = /^session-[0-9a-f]{16}$/;
const VISITOR_ID = /^visitor-[0-9a-f]{16}$/;
const MAX_ENGAGED_MS = 30 * 60 * 1000;

/** The script's session id, or null when it is missing or malformed (older cached scripts send none). */
const sessionOf = (body: TrackRequest) =>
  typeof body.sessionId === "string" && SESSION_ID.test(body.sessionId) ? body.sessionId : null;

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

/** Visitor location from the geo headers Vercel adds to every request. */
function locate(request: NextRequest) {
  const header = (name: string) => request.headers.get(`x-vercel-ip-${name}`);
  const city = header("city");
  const country = header("country");
  const code = country?.toUpperCase();
  return {
    city: city ? decodeURIComponent(city) : "Unknown",
    region: header("country-region") || "Unknown",
    country: (country && regionNames.of(country)) || "Unknown",
    // ISO alpha-2 for the Audience map (migration 019); page_views only
    country_code: code && /^[A-Z]{2}$/.test(code) ? code : null,
  };
}

const reply = (body: object, status: number) =>
  NextResponse.json(body, { status, headers: CORS_HEADERS });

/** Accepted and not saved: a bot or an excluded address. */
const dropped = () => new NextResponse(null, { status: 204, headers: CORS_HEADERS });

export function OPTIONS() {
  return reply({}, 200);
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as TrackRequest;

    // Only record events for the page's own domain, so a site can't post
    // traffic in another site's name.
    if (!body.url?.includes(body.domain)) {
      return reply({ error: "Domain mismatch" }, 400);
    }

    // Unknown types used to get a 201 and be dropped; say so instead.
    if (!EVENTS.includes(body.event)) {
      return reply({ error: "Unknown event type" }, 400);
    }

    // Known bots and the owner's excluded addresses are dropped without saving
    // (Settings → Excluded traffic). The address is only compared, never stored.
    if (isBot(request.headers.get("user-agent"))) return dropped();
    const ip = clientIp(request.headers);
    if (ip) {
      const { data: excluded, error } = await supabase.rpc("ip_is_excluded", { p_domain: body.domain, p_ip: ip });
      if (error) console.error("Excluded address check failed:", error.message); // before migration 033: record as before
      else if (excluded === true) return dropped();
    }

    const sessionId = sessionOf(body);

    if (body.event === "pageview") {
      const { error } = await supabase.from("page_views").insert({
        domain: body.domain,
        page: body.url,
        ...locate(request),
        operating_system: body.operatingSystem || "Unknown",
        device_type: body.deviceType || "Unknown",
        browser_name: body.browserName || "Unknown",
        // A bad value is left out, not a reason to lose the view.
        screen_size: parseScreenSize(body.screenSize),
        language: parseLanguage(body.language),
        client_session_id: sessionId,
      });
      if (error) throw error;
    } else if (body.event === "session_start") {
      let pageHost = "";
      try {
        pageHost = new URL(body.url).hostname;
      } catch {
        // an unparsable URL just means no same-site check
      }
      const tags = {
        referrer: referrerHost(body.referrer, pageHost),
        utm_source: tag(body.utm_source),
        utm_medium: tag(body.utm_medium),
        utm_campaign: tag(body.utm_campaign),
        utm_term: tag(body.utm_term),
        utm_content: tag(body.utm_content),
      };
      const origin = visitOrigin(tags, tag(body.source));
      const { error } = await supabase.from("visits").insert({
        website_id: body.domain,
        event: "session_start",
        source: origin.source,
        medium: origin.medium,
        campaign: origin.campaign,
        traffic_type: origin.type,
        referrer: tags.referrer,
        utm_term: tags.utm_term,
        utm_content: tags.utm_content,
        client_session_id: sessionId,
        // A bad value is left out, not a reason to lose the visit (migration 038).
        visitor_id: typeof body.visitorId === "string" && VISITOR_ID.test(body.visitorId) ? body.visitorId : null,
      });
      if (error) throw error;
    } else if (body.event === "engagement") {
      if (!sessionId) return reply({ error: "Invalid session" }, 400);
      const ms = body.engagedMs;
      if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) {
        return reply({ error: "Invalid engagement" }, 400);
      }
      const { error } = await supabase.from("page_engagement").insert({
        domain: body.domain,
        page: body.url,
        client_session_id: sessionId,
        engaged_ms: Math.min(Math.max(1, Math.round(ms)), MAX_ENGAGED_MS), // the column requires 1..30 min
      });
      if (error) throw error;
    } else if (body.event === "outbound_click" || body.event === "file_download") {
      const url = normalizeLinkUrl(body.targetUrl);
      if (!url) return reply({ error: "Invalid link URL" }, 400);
      const { error } = await supabase.from("link_events").insert({
        domain: body.domain,
        kind: body.event === "outbound_click" ? "outbound" : "download",
        url,
        page: body.url.slice(0, 2048),
        client_session_id: sessionId,
      });
      if (error) throw error;
    } else if (body.event === "web_vitals") {
      const vitals = parseVitals(body);
      if (!vitals) return reply({ error: "Invalid web vitals" }, 400);
      const { error } = await supabase.from("web_vitals").insert({
        domain: body.domain,
        page: body.url.slice(0, 2048),
        ...vitals,
        country: locate(request).country,
        device_type: (body.deviceType || "Unknown").slice(0, 50),
        browser_name: (body.browserName || "Unknown").slice(0, 50),
        client_session_id: sessionId,
      });
      if (error) throw error;
    } else if (body.event === "js_error") {
      const jsError = parseJsError(body);
      if (!jsError) return reply({ error: "Invalid error" }, 400);
      const { error } = await supabase.from("js_errors").insert({
        domain: body.domain,
        page: body.url.slice(0, 2048),
        ...jsError,
        country: locate(request).country,
        operating_system: (body.operatingSystem || "Unknown").slice(0, 50),
        device_type: (body.deviceType || "Unknown").slice(0, 50),
        browser_name: (body.browserName || "Unknown").slice(0, 50),
        client_session_id: sessionId,
      });
      if (error) throw error;
    } else if (body.event === "custom") {
      const event = parseBrowserEvent(body);
      if (!event) return reply({ error: "Invalid event name" }, 400);
      const { error } = await supabase.from("browser_events").insert({
        domain: body.domain,
        name: event.name,
        props: event.props,
        page: body.url.slice(0, 2048),
        client_session_id: sessionId,
      });
      if (error) throw error;
    }

    return reply({ success: true, data: body }, 201);
  } catch (error) {
    console.error("Tracking request failed:", error);
    return reply({ error: "Failed to process tracking request" }, 500);
  }
}
