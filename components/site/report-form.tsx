"use client";

import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { MAX_EXTERNAL_RECIPIENTS, normalizeEmail } from "@/lib/report-recipients";
import { describeSchedule, hourText, WEEKDAY_NAMES, type Frequency } from "@/lib/report-schedule";
import { timezones } from "@/lib/timezone";

export interface ReportFormValue {
  frequency: Frequency;
  send_hour: number;
  weekday: number;
  month_day: number;
  timezone: string;
  skip_if_empty: boolean;
  include_owner: boolean;
  recipients: string[];
}

const field = "h-10 w-full rounded-md border border-navy-800 bg-navy-900/40 px-3 text-sm text-neutral-100";
const label = "block text-sm font-medium text-neutral-300";

/** Create or edit one report. The parent does the saving and shows server errors. */
export function ReportForm({
  initial,
  ownerEmail,
  saving,
  error,
  onSave,
  onCancel,
}: {
  initial: ReportFormValue;
  ownerEmail: string | null;
  saving: boolean;
  error: string | null;
  onSave: (value: ReportFormValue) => void;
  onCancel: () => void;
}) {
  const [v, setV] = useState(initial);
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);
  const zones = useMemo(() => timezones(), []);
  const set = <K extends keyof ReportFormValue>(key: K, value: ReportFormValue[K]) => setV((old) => ({ ...old, [key]: value }));

  const sentence = describeSchedule(
    { frequency: v.frequency, hour: v.send_hour, weekday: v.weekday, monthDay: v.month_day, timezone: v.timezone },
    Date.now()
  );

  const addDraft = () => {
    const parts = draft.split(/[\s,;]+/).filter(Boolean);
    if (!parts.length) return;
    const next = [...v.recipients];
    for (const part of parts) {
      const email = normalizeEmail(part);
      if (!email) return setDraftError(`"${part}" doesn't look like an email address`);
      if (!next.includes(email)) next.push(email);
    }
    if (next.length > MAX_EXTERNAL_RECIPIENTS) return setDraftError(`Up to ${MAX_EXTERNAL_RECIPIENTS} outside recipients`);
    set("recipients", next);
    setDraft("");
    setDraftError(null);
  };

  const noRecipients = !v.include_owner && v.recipients.length === 0;

  return (
    <form
      className="space-y-4 rounded-lg border border-blue-400/30 bg-gradient-to-br from-blue-900/30 to-black/50 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft.trim()) return addDraft();
        if (!noRecipients) onSave(v);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-2">
          <label htmlFor="report-frequency" className={label}>Frequency</label>
          <select id="report-frequency" className={field} value={v.frequency} onChange={(e) => set("frequency", e.target.value as Frequency)}>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>
        </div>
        {v.frequency === "weekly" ? (
          <div className="space-y-2">
            <label htmlFor="report-weekday" className={label}>Day</label>
            <select id="report-weekday" className={field} value={v.weekday} onChange={(e) => set("weekday", Number(e.target.value))}>
              {WEEKDAY_NAMES.map((name, i) => (
                <option key={name} value={i + 1}>{name}</option>
              ))}
            </select>
          </div>
        ) : v.frequency === "monthly" ? (
          <div className="space-y-2">
            <label htmlFor="report-month-day" className={label}>Day of month</label>
            <select id="report-month-day" className={field} value={v.month_day} onChange={(e) => set("month_day", Number(e.target.value))}>
              {Array.from({ length: 31 }, (_, i) => (
                <option key={i} value={i + 1}>{i + 1}</option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="space-y-2">
          <label htmlFor="report-hour" className={label}>Time</label>
          <select id="report-hour" className={field} value={v.send_hour} onChange={(e) => set("send_hour", Number(e.target.value))}>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>{hourText(h)}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="space-y-2">
        <label htmlFor="report-timezone" className={label}>Timezone</label>
        <select id="report-timezone" className={`${field} sm:w-80`} value={v.timezone} onChange={(e) => set("timezone", e.target.value)}>
          {(zones.includes(v.timezone) ? zones : [v.timezone, ...zones]).map((z) => (
            <option key={z} value={z}>{z}</option>
          ))}
        </select>
        <p className="text-xs text-neutral-400 md:text-sm" aria-live="polite">{sentence}</p>
      </div>

      <fieldset className="space-y-2">
        <legend className={label}>Recipients</legend>
        <label className="flex items-center gap-2 text-sm text-neutral-200">
          <input type="checkbox" className="size-4 accent-blue-400" checked={v.include_owner} onChange={(e) => set("include_owner", e.target.checked)} />
          Me{ownerEmail ? <span className="break-all text-neutral-400">({ownerEmail})</span> : null}
        </label>
        {v.recipients.length ? (
          <ul className="flex flex-wrap gap-2">
            {v.recipients.map((email) => (
              <li key={email} className="flex items-center gap-1 rounded-full border border-navy-800 bg-navy-900/60 py-1 pl-3 pr-1 text-sm text-neutral-100">
                <span className="break-all">{email}</span>
                <button
                  type="button"
                  aria-label={`Remove ${email}`}
                  onClick={() => set("recipients", v.recipients.filter((x) => x !== email))}
                  className="flex size-7 items-center justify-center rounded-full text-neutral-400 hover:bg-navy-800 hover:text-white"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex gap-2">
          <Input
            aria-label="Add an email address"
            type="email"
            inputMode="email"
            autoComplete="off"
            placeholder="teammate@example.com"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setDraftError(null);
            }}
            className="h-10"
          />
          <button type="button" onClick={addDraft} className="h-10 shrink-0 rounded-md border border-navy-800 bg-navy-900/60 px-4 text-sm text-neutral-100 hover:bg-navy-800">
            Add
          </button>
        </div>
        <p className="text-xs text-neutral-500">Each person gets their own email with an unsubscribe link. Up to {MAX_EXTERNAL_RECIPIENTS} besides you.</p>
        {draftError ? <p className="text-sm text-red-400">{draftError}</p> : null}
        {noRecipients ? <p className="text-sm text-amber-300">Add at least one recipient.</p> : null}
      </fieldset>

      <label className="flex items-center gap-2 text-sm text-neutral-200">
        <input type="checkbox" className="size-4 accent-blue-400" checked={v.skip_if_empty} onChange={(e) => set("skip_if_empty", e.target.checked)} />
        Don&apos;t send when there were no visits and no uptime checks
      </label>

      {error ? <p className="text-sm text-red-400">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={saving || noRecipients}
          className="h-10 rounded-xl bg-gradient-to-r from-blue-400 to-emerald-400 px-4 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save report"}
        </button>
        <button type="button" onClick={onCancel} className="h-10 rounded-xl border border-navy-800 px-4 text-sm text-neutral-200 hover:bg-navy-800">
          Cancel
        </button>
      </div>
    </form>
  );
}
