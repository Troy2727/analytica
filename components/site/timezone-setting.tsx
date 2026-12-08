"use client";

import { Clock } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Panel } from "@/components/site/panel";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/lib/supabase";
import { saveTimezone, timezones } from "@/lib/timezone";

/** The website's timezone: the date range picker's days and the Audience heatmap's local hours. */
export default function TimezoneSetting({ domain }: { domain: string }) {
  const [zone, setZone] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const zones = useMemo(() => timezones(), []);

  useEffect(() => {
    supabase
      .from("websites")
      .select("timezone")
      .eq("name", domain)
      .limit(1)
      .maybeSingle()
      .then(({ data, error }) => {
        // before migration 019 the column doesn't exist; hide the setting
        if (!error) setZone(data?.timezone ?? "UTC");
      });
  }, [domain]);

  if (zone === null) return null;

  const change = async (next: string) => {
    const previous = zone;
    setZone(next);
    setMessage(null);
    const error = await saveTimezone(domain, next);
    if (error) {
      setZone(previous);
      setMessage(error);
    } else setMessage("Saved.");
  };

  return (
    <Panel>
      <CardHeader className="pb-0">
        <CardTitle className="flex items-center gap-2 text-sm text-neutral-300 md:text-base lg:text-lg">
          <Clock className="h-4 w-4 md:h-5 md:w-5" />
          Timezone
        </CardTitle>
        <CardDescription className="mt-2 text-neutral-400">Used for the days in the date range picker and the Busiest times heatmap on the Audience tab.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3 p-4 sm:p-6">
        <Select value={zone} onValueChange={change}>
          <SelectTrigger aria-label="Timezone" className="w-72 max-w-full border-navy-800 bg-navy-900/40 text-neutral-100">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            {zones.map((z) => (
              <SelectItem key={z} value={z}>
                {z}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {message && <p className={`text-sm ${message === "Saved." ? "text-emerald-400" : "text-red-400"}`}>{message}</p>}
      </CardContent>
    </Panel>
  );
}
