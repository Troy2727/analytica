import type { Metadata } from "next";
import { lookupToken } from "@/lib/report-unsubscribe";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Unsubscribe | Analytica", robots: { index: false, follow: false } };

/** Public page behind every report's Unsubscribe link. Opening it changes nothing; the button does. */
export default async function UnsubscribePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ done?: string }> }) {
  const { token } = await params;
  const { done } = await searchParams;
  let info: Awaited<ReturnType<typeof lookupToken>> = null;
  try {
    info = await lookupToken(supabaseAdmin(), token);
  } catch {
    info = null;
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-navy-950 px-4 text-white">
      <div className="w-full max-w-md rounded-2xl border border-navy-800 bg-navy-900/70 p-6 text-center sm:p-8">
        <p className="text-sm font-semibold tracking-wide text-blue-300">ANALYTICA REPORTS</p>
        {!info ? (
          <>
            <h1 className="mt-3 text-2xl font-bold">This link doesn&apos;t work</h1>
            <p className="mt-2 text-neutral-400">It may have been removed. If you keep getting emails, reply to one and ask to be taken off.</p>
          </>
        ) : info.unsubscribed || done ? (
          <>
            <h1 className="mt-3 text-2xl font-bold">You&apos;re unsubscribed</h1>
            <p className="mt-2 text-neutral-400">
              {info.maskedEmail ? `${info.maskedEmail} won't` : "You won't"} get the {info.domain} report any more.
            </p>
          </>
        ) : (
          <>
            <h1 className="mt-3 text-2xl font-bold">Unsubscribe from this report?</h1>
            <p className="mt-2 break-all text-neutral-400">
              {info.maskedEmail ? `${info.maskedEmail} gets` : "You get"} the scheduled report for {info.domain}.
            </p>
            <form method="post" action={`/api/reports/unsubscribe/${token}`} className="mt-6">
              <button type="submit" className="h-11 w-full rounded-xl bg-gradient-to-r from-blue-400 to-emerald-400 px-4 font-medium text-white hover:opacity-90">
                Unsubscribe
              </button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
