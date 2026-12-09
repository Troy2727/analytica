// Returning visitors (Audience tab), worked out from visits that carry the
// tracking script's visitor id (migration 038). A visitor is "new" on the day of
// their first visit ever and "returning" on any later visit, as in Google
// Analytics: a returning visitor "has had at least one previous session".
// Days are calendar days in the site's timezone.

const DAY_MS = 86_400_000;

export interface VisitorVisit {
  visitor_id: string | null;
  client_session_id?: string | null;
  created_at: string;
}

export interface EngagementPiece {
  client_session_id: string | null;
  engaged_ms: number;
  created_at: string;
}

// One formatter per timezone: making a new one costs ~50x a format() call, and
// dayKey runs for every visit and engagement row.
const formatters = new Map<string, Intl.DateTimeFormat>();

/** "YYYY-MM-DD" of an instant in a timezone. */
export function dayKey(ms: number, timezone: string): string {
  let format = formatters.get(timezone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
    formatters.set(timezone, format);
  }
  return format.format(ms);
}

/** Days between two day keys (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round(
    (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS,
  );
}

/** The day key n days after another. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** Every day key from `from` through `to`, both included. */
export function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Each visitor's set of active days, from visits with a visitor id. */
function activeDays(
  visits: VisitorVisit[],
  timezone: string,
): Map<string, Set<string>> {
  const days = new Map<string, Set<string>>();
  for (const v of visits) {
    if (!v.visitor_id) continue;
    const day = dayKey(Date.parse(v.created_at), timezone);
    const set = days.get(v.visitor_id);
    if (set) set.add(day);
    else days.set(v.visitor_id, new Set([day]));
  }
  return days;
}

/** First-visit day per visitor: the earlier of `firstSeen` (all history) and the visits given. */
export function firstDays(
  visits: VisitorVisit[],
  firstSeen: Map<string, string>,
  timezone: string,
): Map<string, string> {
  const first = new Map<string, number>();
  for (const v of visits) {
    if (!v.visitor_id) continue;
    const ms = Date.parse(v.created_at);
    const known = first.get(v.visitor_id);
    if (known === undefined || ms < known) first.set(v.visitor_id, ms);
  }
  for (const [id, iso] of firstSeen) {
    const ms = Date.parse(iso);
    const known = first.get(id);
    if (known === undefined || ms < known) first.set(id, ms);
  }
  return new Map([...first].map(([id, ms]) => [id, dayKey(ms, timezone)]));
}

export interface NewReturningDay {
  day: string;
  new: number;
  returning: number;
}

export interface NewReturning {
  newVisitors: number;
  returningVisitors: number;
  days: NewReturningDay[];
}

/**
 * New and returning visitors on each day in `days`, and over the whole period.
 * New: the visitor's first visit ever is on that day. Returning: they visited
 * that day and their first visit was on an earlier day.
 */
export function newVsReturning(
  visits: VisitorVisit[],
  firstSeen: Map<string, string>,
  timezone: string,
  days: string[],
): NewReturning {
  const active = activeDays(visits, timezone);
  const first = firstDays(visits, firstSeen, timezone);
  const inPeriod = new Set(days);
  const rows = new Map(days.map((day) => [day, { day, new: 0, returning: 0 }]));
  const newIds = new Set<string>();
  const returningIds = new Set<string>();
  for (const [id, set] of active) {
    const firstDay = first.get(id)!;
    for (const day of set) {
      const row = rows.get(day);
      if (!row || !inPeriod.has(day)) continue;
      if (day === firstDay) {
        row.new += 1;
        newIds.add(id);
      } else {
        row.returning += 1;
        returningIds.add(id);
      }
    }
  }
  return {
    newVisitors: newIds.size,
    returningVisitors: returningIds.size,
    days: [...rows.values()],
  };
}

export interface CohortDay {
  day: string;
  visitors: number; // first visit on this day
  day1: number | null; // percent back the next day; null while that day hasn't ended
  day7: number | null; // percent back seven days later
}

/**
 * For each first-visit day, the share of its visitors who came back the next
 * day and seven days later. A share is null until that day is over.
 */
export function cameBack(
  visits: VisitorVisit[],
  firstSeen: Map<string, string>,
  timezone: string,
  days: string[],
  today: string,
): CohortDay[] {
  const active = activeDays(visits, timezone);
  const first = firstDays(visits, firstSeen, timezone);
  const cohorts = new Map<string, string[]>();
  for (const [id, day] of first) {
    if (!active.has(id)) continue;
    const list = cohorts.get(day);
    if (list) list.push(id);
    else cohorts.set(day, [id]);
  }
  const share = (ids: string[], day: string, n: number) => {
    const target = addDays(day, n);
    if (target >= today) return null; // not over yet
    if (ids.length === 0) return null;
    const back = ids.filter((id) => active.get(id)!.has(target)).length;
    return (back / ids.length) * 100;
  };
  return days.map((day) => {
    const ids = cohorts.get(day) ?? [];
    return {
      day,
      visitors: ids.length,
      day1: share(ids, day, 1),
      day7: share(ids, day, 7),
    };
  });
}

export interface CohortTime {
  day: string;
  day1: number | null; // average engaged seconds per returning visitor the next day
  day7: number | null;
}

/**
 * For each first-visit day, the average engaged time of its visitors who came
 * back the next day, and of those back seven days later.
 */
export function timeByCohort(
  visits: VisitorVisit[],
  engagement: EngagementPiece[],
  firstSeen: Map<string, string>,
  timezone: string,
  days: string[],
  today: string,
): CohortTime[] {
  const first = firstDays(visits, firstSeen, timezone);
  const visitorOf = new Map<string, string>();
  for (const v of visits)
    if (v.visitor_id && v.client_session_id)
      visitorOf.set(v.client_session_id, v.visitor_id);
  // engaged ms per visitor per day
  const time = new Map<string, number>();
  for (const e of engagement) {
    const id = e.client_session_id
      ? visitorOf.get(e.client_session_id)
      : undefined;
    if (!id) continue;
    const k = `${id} ${dayKey(Date.parse(e.created_at), timezone)}`;
    time.set(k, (time.get(k) ?? 0) + e.engaged_ms);
  }
  const cohorts = new Map<string, string[]>();
  for (const [id, day] of first) {
    const list = cohorts.get(day);
    if (list) list.push(id);
    else cohorts.set(day, [id]);
  }
  const avg = (ids: string[], day: string, n: number) => {
    const target = addDays(day, n);
    if (target >= today) return null;
    const spent = ids
      .map((id) => time.get(`${id} ${target}`))
      .filter((ms): ms is number => ms !== undefined);
    return spent.length
      ? spent.reduce((a, b) => a + b, 0) / spent.length / 1000
      : null;
  };
  return days.map((day) => {
    const ids = cohorts.get(day) ?? [];
    return { day, day1: avg(ids, day, 1), day7: avg(ids, day, 7) };
  });
}

export interface CurvePoint {
  day: number; // days since the first visit
  active: number | null; // percent of visitors active that day
}

/**
 * Of the visitors whose first visit was in the last `span` days, the share
 * active on each day since their first visit (day 0 is 100%). Day n only
 * counts visitors whose first visit is at least n days before today.
 */
export function stillComingBack(
  visits: VisitorVisit[],
  firstSeen: Map<string, string>,
  timezone: string,
  today: string,
  span = 42,
): CurvePoint[] {
  const active = activeDays(visits, timezone);
  const first = firstDays(visits, firstSeen, timezone);
  const start = addDays(today, -span);
  const cohort = [...first].filter(
    ([id, day]) => day >= start && day <= today && active.has(id),
  );
  return Array.from({ length: span + 1 }, (_, n) => {
    const eligible = cohort.filter(([, day]) => daysBetween(day, today) >= n);
    if (eligible.length === 0) return { day: n, active: null };
    const on = eligible.filter(([id, day]) =>
      active.get(id)!.has(addDays(day, n)),
    ).length;
    return { day: n, active: (on / eligible.length) * 100 };
  });
}
