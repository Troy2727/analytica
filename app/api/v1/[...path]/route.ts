// Read-only stats API: `GET /api/v1/sites`, `GET /api/v1/grafana/report` and
// `GET /api/v1/sites/<domain>/<stats|live|errors|performance|uptime|timeseries>`,
// with `Authorization: Bearer <API key>`. See lib/api-v1.ts.

import { NextRequest, NextResponse } from "next/server";
import { ApiError, bearerKey, createRateLimiter, handleV1 } from "@/lib/api-v1";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const limiter = createRateLimiter();
const HEADERS = { "Cache-Control": "no-store" };

/** Path segments may arrive encoded or not; a stray "%" must not crash the request. */
const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export async function GET(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const key = bearerKey(request.headers.get("authorization"));
  if (key) {
    const rate = limiter(key, Date.now());
    if (!rate.ok) {
      return NextResponse.json(
        { error: `Too many requests. Try again in ${rate.retryAfter} s.` },
        { status: 429, headers: { ...HEADERS, "Retry-After": String(rate.retryAfter) } }
      );
    }
  }
  try {
    const reply = await handleV1(path.map(safeDecode), request.nextUrl.searchParams, key, supabaseAdmin(), Date.now());
    return NextResponse.json(reply.body, { status: reply.status, headers: HEADERS });
  } catch (error) {
    if (error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status, headers: HEADERS });
    console.error("Stats API failed:", error);
    return NextResponse.json({ error: "Something went wrong on our side. Try again shortly." }, { status: 500, headers: HEADERS });
  }
}
