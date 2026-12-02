// Send whatever is due: `POST /api/webhooks/dispatch` with
// `Authorization: Bearer <CRON_SECRET>`, called every minute by Supabase
// pg_cron (migration 017). A minute is the finest step in the retry schedule,
// and Vercel Hobby crons only run once a day, which is why the schedule lives
// in the database like the monitor's.

import { NextResponse, type NextRequest } from "next/server";
import { authorizedCron } from "@/lib/webhook-auth";
import { dispatchDue } from "@/lib/webhook-dispatch";
import { isSigningConfigured } from "@/lib/webhook-crypto";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Leaves ~15 s of the 60 s for the sends already in flight and the response. */
const BUDGET_MS = 45_000;
const CLAIM_LIMIT = 50;

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "not configured" }, { status: 500 });
  if (!authorizedCron(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isSigningConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 500 });

  try {
    const started = Date.now();
    return NextResponse.json(await dispatchDue(supabaseAdmin(), started + BUDGET_MS, CLAIM_LIMIT));
  } catch (error) {
    console.error("Webhook dispatch failed:", error);
    return NextResponse.json({ error: "Dispatch failed" }, { status: 500 });
  }
}
