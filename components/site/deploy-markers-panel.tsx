"use client";

import { Flag } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import CodePanel from "@/components/code-panel";
import CopyButton from "@/components/copy-button";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Panel } from "@/components/site/panel";
import { curlSnippet, githubActionsSnippet, MAX_PER_HOUR } from "@/lib/markers";

/** Settings card: copy a CI step that adds a marker to the chart after every deploy. */
export default function DeployMarkersPanel({ domain }: { domain: string }) {
  const [origin, setOrigin] = useState("https://analytica-phi.vercel.app");
  useEffect(() => setOrigin(window.location.origin), []);

  const examples = [
    { id: "github", label: "GitHub Actions", language: "yaml", code: githubActionsSnippet(origin, domain) },
    { id: "curl", label: "Any CI (curl)", language: "bash", code: curlSnippet(origin, domain) },
  ];

  return (
    <Panel data-testid="deploy-markers-panel">
      <CardHeader className="pb-1">
        <CardTitle className="flex items-center gap-2 text-sm text-neutral-300 md:text-base lg:text-lg">
          <Flag className="h-4 w-4 md:h-5 md:w-5" />
          Deploy markers
        </CardTitle>
        <CardDescription className="mt-2 text-neutral-400">
          Add this step to the end of your deploy so every release shows up as a line on the traffic chart. Store your API
          key (from{" "}
          <Link href="/settings" className="text-blue-400 underline hover:text-blue-300">
            account settings
          </Link>
          ) as a secret named <code className="text-neutral-200">ANALYTICA_API_KEY</code>. Fields: <code>label</code>{" "}
          (required), <code>kind</code> (deploy, incident, campaign or note), <code>at</code> (ISO time, up to 7 days back)
          and <code>link</code>. Up to {MAX_PER_HOUR} markers per hour.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-4 sm:p-6">
        <Tabs defaultValue="github" className="w-full">
          <TabsList className="mb-4 grid w-full grid-cols-2 bg-navy-800">
            {examples.map((e) => (
              <TabsTrigger key={e.id} value={e.id} className="data-[state=active]:bg-navy-700 data-[state=active]:text-neutral-100">
                {e.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {examples.map((e) => (
            <TabsContent key={e.id} value={e.id} className="min-w-0 space-y-3">
              <div className="flex justify-end">
                <CopyButton text={e.code} what="Snippet" className="border-navy-700" />
              </div>
              <CodePanel code={e.code} language={e.language} />
            </TabsContent>
          ))}
        </Tabs>
      </CardContent>
    </Panel>
  );
}
