// The caller's own IP address, for Settings → Excluded traffic → "Add my IP".

import { NextRequest, NextResponse } from "next/server";
import { clientIp } from "@/lib/excluded-traffic";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  return NextResponse.json({ ip: clientIp(request.headers) }, { headers: { "Cache-Control": "no-store" } });
}
