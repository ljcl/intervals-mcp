/**
 * How each gear item was used over a window (#630), from one activity
 * listing: the `usage` block of `list-gear`. Pure: the tool reads the gear and
 * the activities. It gives counts and dates only, and never says that a pair
 * is worn out.
 */
import { round } from "./formatters";
import { type IntervalsActivity, type IntervalsGear } from "./intervalsClient";
import { isRepSession } from "./repSession";
import { isGearRetired } from "./utils/activityWrite";
import { addDays, daysBetween } from "./utils/localDate";
import { isPaceActivity, PACE_ACTIVITY_TYPES } from "./utils/running";

/** Newest run ids listed for the runs with no gear. */
const MAX_NO_GEAR_IDS = 10;
/** A rate from fewer activities or days than these gives no reminder date. */
const MIN_RATE_ACTIVITIES = 3;
const MIN_RATE_DAYS = 14;
/** A reminder further away than this at the window's rate gets no date. */
const MAX_REMINDER_DAYS = 365;
/** Fewest runs before "every run is on one pair" is worth a check. */
const MIN_RUNS_FOR_CHECK = 3;

export interface GearReminderUsage {
  id: number | null;
  name: string | null;
  /** 0 when it is reached, below 0 when past. */
  km_left: number;
  estimated_date: string | null;
}

export interface GearUsageEntry {
  gear_id: string;
  name: string | null;
  retired: boolean;
  last_worn: string | null;
  distance_km: number;
  activities: number;
  runs: number;
  share_pct: number | null;
  longest_run_km: number | null;
  rep_sessions: number;
  km_per_week: number | null;
  reminders: GearReminderUsage[];
}

export interface GearUsage {
  oldest: string;
  newest: string;
  days: number;
  runs: number;
  runs_without_gear: number;
  /** Newest first. */
  runs_without_gear_ids: string[];
  strava_unchecked: number;
  gear: GearUsageEntry[];
  notes: string[];
}

const dayOf = (a: IntervalsActivity) => a.start_date_local.slice(0, 10);
const isRun = (a: IntervalsActivity) => isPaceActivity(a.type ?? "");
const sumKm = (rows: IntervalsActivity[]) =>
  rows.reduce((sum, a) => sum + (a.distance ?? 0), 0) / 1000;

/**
 * Km per week over the days the item could be used: from its purchase date
 * when that is inside the window. Null when the use is too little for a rate.
 */
function weeklyKm(
  item: IntervalsGear | undefined,
  rows: IntervalsActivity[],
  oldest: string,
  newest: string,
): number | null {
  const purchased = item?.purchased?.slice(0, 10) ?? "";
  const firstWorn = rows.map(dayOf).sort()[0] ?? newest;
  // A purchase date after the first use is wrong, so the use decides.
  const start =
    purchased > oldest
      ? purchased < firstWorn
        ? purchased
        : firstWorn
      : oldest;
  const days = daysBetween(start, newest) + 1;
  if (rows.length < MIN_RATE_ACTIVITIES || days < MIN_RATE_DAYS) return null;
  const km = sumKm(rows);
  return km > 0 ? (km / days) * 7 : null;
}

/** Km left on each distance reminder; one with no usage count is left out. */
function reminderUsage(
  item: IntervalsGear | undefined,
  kmPerWeek: number | null,
  newest: string,
): GearReminderUsage[] {
  return (item?.reminders ?? []).flatMap((r) => {
    if (!r.distance || r.distance <= 0 || r.distance_used == null) return [];
    const left = round((r.distance - r.distance_used) / 1000, 1);
    const days =
      left > 0 && kmPerWeek != null ? Math.ceil((left / kmPerWeek) * 7) : null;
    return [
      {
        id: r.id ?? null,
        name: r.name ?? null,
        km_left: left,
        estimated_date:
          days != null && days <= MAX_REMINDER_DAYS
            ? addDays(newest, days)
            : null,
      },
    ];
  });
}

/** Whether an item's rules can put it on a run. A rule on another field than
 * the type can. */
function canAutoAssignRuns(item: IntervalsGear): boolean {
  const rules = item.activity_filters ?? [];
  return (
    rules.length > 0 &&
    rules.every((rule) => {
      if (rule.field_id !== "type" || !Array.isArray(rule.value)) return true;
      const types = rule.value.map(String);
      return [...PACE_ACTIVITY_TYPES].some(
        (type) => types.includes(type) !== (rule.not === true),
      );
    })
  );
}

/**
 * The check for an auto-assign rule that puts every run on one pair while
 * another pair of the same type gets none. A thing to check, not an error.
 */
function autoAssignNote(
  gear: IntervalsGear[],
  runs: IntervalsActivity[],
): string | null {
  const worn = runs.flatMap((a) => (a.gear?.id ? [a.gear.id] : []));
  const [only] = worn;
  if (worn.length < MIN_RUNS_FOR_CHECK || worn.some((id) => id !== only))
    return null;
  const item = gear.find((g) => g.id === only);
  if (!item || isGearRetired(item.retired) || !canAutoAssignRuns(item))
    return null;
  const idle = gear.filter(
    (g) =>
      g.id !== item.id && g.type === item.type && !isGearRetired(g.retired),
  );
  if (idle.length === 0) return null;
  const names = idle.map((g) => g.name ?? g.id).join(", ");
  return `Every run with gear in this window is on ${item.name ?? item.id}, which has an auto-assign rule, and none is on ${names}. That can be right. If another pair was worn, those runs and the reminders count against the wrong pair, so ask the athlete.`;
}

/**
 * Use per item from `oldest` to `newest`. `gear` is the whole gear list,
 * retired items included. Active items are all listed, used or not; a retired
 * item, or an id that is not in the list, only when it was used. Distance
 * counts every activity with the item, because walks wear shoes too.
 */
export function buildGearUsage(
  gear: IntervalsGear[],
  activities: IntervalsActivity[],
  { oldest, newest }: { oldest: string; newest: string },
): GearUsage {
  const readable = activities.filter((a) => a.source !== "STRAVA");
  const runs = readable
    .filter(isRun)
    .sort((a, b) => b.start_date_local.localeCompare(a.start_date_local));
  const byGear = new Map<string, IntervalsActivity[]>();
  for (const a of readable) {
    const id = a.gear?.id;
    if (id) byGear.set(id, [...(byGear.get(id) ?? []), a]);
  }
  const items = new Map(gear.map((g) => [g.id, g]));
  const typeOf = (id: string) => items.get(id)?.type ?? null;
  const kmByType = new Map<string | null, number>();
  for (const [id, rows] of byGear)
    kmByType.set(typeOf(id), (kmByType.get(typeOf(id)) ?? 0) + sumKm(rows));

  const ids = new Set([
    ...gear.filter((g) => !isGearRetired(g.retired)).map((g) => g.id),
    ...byGear.keys(),
  ]);
  const entries = [...ids].map((id): GearUsageEntry => {
    const item = items.get(id);
    const rows = byGear.get(id) ?? [];
    const itemRuns = rows.filter(isRun);
    const km = sumKm(rows);
    const typeKm = kmByType.get(typeOf(id)) ?? 0;
    const longest = Math.max(0, ...itemRuns.map((a) => a.distance ?? 0)) / 1000;
    const retired = isGearRetired(item?.retired);
    const kmPerWeek = weeklyKm(item, rows, oldest, newest);
    return {
      gear_id: id,
      name: item ? (item.name ?? "Gear") : null,
      retired,
      last_worn: rows.map(dayOf).sort().at(-1) ?? null,
      distance_km: round(km, 1),
      activities: rows.length,
      runs: itemRuns.length,
      share_pct: item && typeKm > 0 ? Math.round((km / typeKm) * 100) : null,
      longest_run_km: longest > 0 ? round(longest, 1) : null,
      rep_sessions: itemRuns.filter(isRepSession).length,
      km_per_week: kmPerWeek != null ? round(kmPerWeek, 1) : null,
      reminders: retired ? [] : reminderUsage(item, kmPerWeek, newest),
    };
  });
  entries.sort((a, b) => b.distance_km - a.distance_km);

  const noGear = runs.filter((a) => !a.gear?.id);
  const strava = activities.length - readable.length;
  const check = autoAssignNote(gear, runs);
  const notes: string[] = [];
  if (strava > 0)
    notes.push(
      `${strava} ${strava === 1 ? "activity" : "activities"} synced from Strava ${strava === 1 ? "is" : "are"} not counted: intervals.icu does not give the gear or distance of ${strava === 1 ? "it" : "them"} here.`,
    );
  if (check) notes.push(check);
  if (noGear.length > 0 || check)
    notes.push(
      "To correct a run, call update-activity with its gearId, one run per call, after the athlete says yes. A write to an old activity can make intervals.icu analyse it again.",
    );

  return {
    oldest,
    newest,
    days: daysBetween(oldest, newest) + 1,
    runs: runs.length,
    runs_without_gear: noGear.length,
    runs_without_gear_ids: noGear.slice(0, MAX_NO_GEAR_IDS).map((a) => a.id),
    strava_unchecked: strava,
    gear: entries,
    notes,
  };
}

function formatReminder(r: GearReminderUsage): string {
  const label = `  reminder${r.name ? ` "${r.name}"` : ""}`;
  if (r.km_left === 0) return `${label}: reached`;
  if (r.km_left < 0) return `${label}: past by ${Math.abs(r.km_left)} km`;
  const date = r.estimated_date
    ? `, reached about ${r.estimated_date} at that rate`
    : "";
  return `${label}: ${r.km_left} km left${date}`;
}

function formatEntry(e: GearUsageEntry): string {
  const label = `${e.name ?? "Gear not in the list"}${e.retired ? " (retired)" : ""} [${e.gear_id}]`;
  const parts: string[] = [];
  if (e.last_worn) {
    parts.push(
      `last worn ${e.last_worn}`,
      `${e.distance_km} km in ${e.activities} ${e.activities === 1 ? "activity" : "activities"} (${e.runs} ${e.runs === 1 ? "run" : "runs"})`,
    );
    if (e.km_per_week != null) parts.push(`${e.km_per_week} km a week`);
    if (e.share_pct != null)
      parts.push(`${e.share_pct}% of the km on gear of this type`);
    if (e.longest_run_km != null)
      parts.push(`longest run ${e.longest_run_km} km`);
    parts.push(
      `${e.rep_sessions} rep ${e.rep_sessions === 1 ? "session" : "sessions"}`,
    );
  } else parts.push("not worn in this window");
  return [
    `${label}: ${parts.join(", ")}`,
    ...e.reminders.map((r) => formatReminder(r)),
  ].join("\n");
}

/** The usage block as text, after the gear list. */
export function formatGearUsage(u: GearUsage): string {
  const ids = u.runs_without_gear_ids;
  const more = ids.length < u.runs_without_gear ? "newest: " : "";
  return [
    `Use from ${u.oldest} to ${u.newest} (${u.days} days, ${u.runs} ${u.runs === 1 ? "run" : "runs"}, ${u.runs_without_gear} with no gear${ids.length > 0 ? `; ${more}${ids.join(", ")}` : ""}):`,
    ...u.gear.map(formatEntry),
    "Rep sessions are runs with repeated intervals. A steady hard run is not one.",
    ...u.notes,
  ].join("\n");
}
