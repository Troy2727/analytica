import type { Metadata } from "next";
import { notFound } from "next/navigation";
import StatusView from "@/components/status/status-view";
import { decodeDomain } from "@/lib/share-access";
import { getStatusPayload, resolveStatusPage } from "@/lib/status-access";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Status - Analytica",
  robots: { index: false, follow: false },
};

/** A website's public status page, open to anyone holding a valid status link. */
export default async function StatusPage({ params }: { params: Promise<{ website: string; token: string }> }) {
  const { website, token } = await params;
  const domain = decodeDomain(website);
  if (domain === null || !(await resolveStatusPage(domain, token))) notFound();
  return <StatusView payload={await getStatusPayload(domain)} />;
}
