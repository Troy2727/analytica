"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import AddWebsite from "@/components/add-website";
import Loading from "@/components/loading";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { WebsiteCard } from "@/components/website-card";
import useUser from "@/hooks/useUser";
import { getSharedWebsiteSummaries, getWebsiteSummaries, type WebsiteSummary } from "@/lib/queries";
import { PENDING_INVITE_KEY } from "@/lib/team-client";

/** The signed-in user's websites, with an "Add Website" dialog, and sites shared with them. */
export default function DashboardPage() {
  const { user } = useUser({ required: true });
  const router = useRouter();
  const [sites, setSites] = useState<WebsiteSummary[] | null>(null);
  const [shared, setShared] = useState<WebsiteSummary[]>([]);

  useEffect(() => {
    if (!user) return;
    // Signed in from an invite link (sign-in always lands here): go back and accept it.
    const pending = localStorage.getItem(PENDING_INVITE_KEY);
    if (pending) {
      localStorage.removeItem(PENDING_INVITE_KEY);
      router.push(`/invite/${pending}`);
      return;
    }
    getWebsiteSummaries(user.id).then(setSites);
    getSharedWebsiteSummaries(user.id).then(setShared);
  }, [user, router]);

  if (!sites) return <Loading text="Getting your websites..." />;

  return (
    <main className="min-h-screen bg-navy-900/10 p-4 sm:p-6 lg:p-8">
      <div className="mx-auto max-w-7xl">
        <div className="mb-6 flex items-center justify-between">
          <h1 className="text-2xl font-bold text-neutral-100">Your Websites</h1>
          <Dialog>
            <DialogTrigger asChild>
              <Button className="rounded-xl bg-gradient-to-r from-blue-400 to-emerald-400 text-white shadow-lg shadow-blue-900/30 hover:opacity-90">
                <Plus className="mr-2 h-4 w-4" />
                Add Website
              </Button>
            </DialogTrigger>
            <DialogContent className="mx-auto max-w-lg border-blue-400/20 bg-gradient-to-br from-navy-900 to-black p-4 sm:max-w-xl">
              <DialogTitle className="sr-only">Add a new website</DialogTitle>
              <AddWebsite />
            </DialogContent>
          </Dialog>
        </div>
        {sites.length === 0 ? (
          <p className="py-12 text-center text-neutral-400">No websites added yet.</p>
        ) : (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {sites.map((site) => (
              <WebsiteCard key={site.id} site={site} />
            ))}
          </div>
        )}
        {shared.length > 0 && (
          <section aria-labelledby="shared-heading" className="mt-10">
            <h2 id="shared-heading" className="mb-4 text-xl font-bold text-neutral-100">
              Shared with you
            </h2>
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {shared.map((site) => (
                <WebsiteCard key={site.id} site={site} shared />
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
