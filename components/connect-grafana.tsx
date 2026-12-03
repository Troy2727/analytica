"use client";

import { Download } from "lucide-react";
import CodePanel from "@/components/code-panel";
import CopyButton from "@/components/copy-button";
import { Button } from "@/components/ui/button";
import { DASHBOARD_FILE, grafanaDashboard, grafanaUrls } from "@/lib/grafana-dashboard";

const card = "rounded-xl border border-blue-400/20 bg-gradient-to-br from-blue-900/20 to-black p-4";

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className={card}>
      <div className="mb-2 flex items-center gap-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-emerald-500 text-xs font-bold text-white">
          {n}
        </span>
        <h3 className="text-sm font-semibold text-neutral-100">{title}</h3>
      </div>
      <div className="space-y-3 text-sm text-neutral-400">{children}</div>
    </li>
  );
}

/** A label, a value in a code box and its copy button, stacked on phones. */
function CopyRow({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-neutral-300">{label}</span>
        <CopyButton text={value} what={label} className="shrink-0 border-navy-700" />
      </div>
      <code data-testid={testId} className="block overflow-x-auto whitespace-nowrap rounded-lg bg-navy-900 px-3 py-2 text-xs text-neutral-200">
        {value}
      </code>
    </div>
  );
}

/** Copy-ready setup for reading Analytica in Grafana with the Infinity data source. */
export default function ConnectGrafana({ apiKey }: { apiKey: string | null }) {
  const origin = window.location.origin;
  const urls = grafanaUrls(origin);

  function download() {
    const blob = new Blob([JSON.stringify(grafanaDashboard(origin), null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = DASHBOARD_FILE;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  return (
    <div className="space-y-4">
      <ol className="space-y-3">
        <Step n={1} title="Install the Infinity plugin">
          <p>
            In Grafana, open <span className="text-neutral-200">Administration → Plugins and data → Plugins</span>, search for
            &ldquo;Infinity&rdquo; and install it. Grafana Cloud has it already.
          </p>
        </Step>
        <Step n={2} title="Add an Infinity data source">
          <p>
            Open <span className="text-neutral-200">Connections → Data sources → Add new data source → Infinity</span>. Under
            Authentication choose <span className="text-neutral-200">Bearer Token</span>, paste your key, and add this site to
            Allowed hosts. Leave the URL empty.
          </p>
          {apiKey ? (
            <CopyRow label="Bearer token (your API key)" value={apiKey} testId="grafana-key" />
          ) : (
            <p data-testid="connect-grafana-no-key" className="text-yellow-400">
              Generate an API key below first, then copy it from here.
            </p>
          )}
          <CopyRow label="Allowed host" value={origin} testId="grafana-host" />
        </Step>
        <Step n={3} title="Import the dashboard">
          <p>
            Download the dashboard, then in Grafana open <span className="text-neutral-200">Dashboards → New → Import</span>, upload
            the file and pick the data source from step 2. It shows totals, a table comparing your sites and page views over time,
            for whatever time range you pick in Grafana.
          </p>
          <Button onClick={download} data-testid="grafana-download" className="w-full bg-blue-600 text-white hover:bg-blue-500 sm:w-auto">
            <Download className="mr-2 h-4 w-4" />
            Download dashboard
          </Button>
        </Step>
      </ol>
      <div className={card}>
        <div className="mb-3 flex items-start justify-between gap-3">
          <h3 className="text-sm font-semibold text-neutral-100">Build your own panels</h3>
          <CopyButton text={`${urls.report}\n${urls.timeseries}`} what="Grafana URLs" className="shrink-0 border-navy-700" />
        </div>
        <p className="mb-3 text-sm text-neutral-400">
          In an Infinity query choose Type JSON, Parser Backend, and leave Root selector empty. Grafana fills in the time range and{" "}
          <code className="rounded bg-navy-800 px-1 py-0.5 text-xs text-neutral-300">{"${site}"}</code> (a dashboard variable
          listing your sites from <code className="rounded bg-navy-800 px-1 py-0.5 text-xs text-neutral-300">/api/v1/sites</code>).
        </p>
        <div data-testid="grafana-urls">
          <CodePanel
            language="bash"
            code={`# One row per site: visitors, page views, change, uptime, errors, LCP, share of views\n${urls.report}\n\n# Page views and visitors per hour (up to 3 days) or per day\n${urls.timeseries}`}
          />
        </div>
      </div>
      <p className="text-xs text-neutral-400">
        <span className="font-semibold text-yellow-400">Read-only:</span> Grafana can see your numbers but can&apos;t change
        anything. The dashboard file has no key in it; regenerating the key stops Grafana until you paste the new one into the data
        source.
      </p>
    </div>
  );
}
