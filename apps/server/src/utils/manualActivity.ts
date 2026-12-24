import {
  type IntervalsActivity,
  type IntervalsManualActivity,
} from "../intervalsClient";
import { addDays, localInstants, todayLocal } from "./localDate";

/** The longest run `log-activity` takes. */
export const MAX_MOVING_TIME_SEC = 172_800;

/** How long before the run an activity with no stored time can have started
 * and still be in doubt. */
const UNKNOWN_DURATION_WINDOW_MS = 6 * 3_600_000;

/** Two instants, in ms. */
export interface Span {
  start: number;
  end: number;
}

/** The entry's start and end in `tz`: none when a clock change skips the
 * start, two when it repeats it. The entry sends no elapsed time, so
 * intervals.icu stores the moving time as both (docs/api-notes.md). */
export function entrySpans(entry: IntervalsManualActivity, tz: string): Span[] {
  return localInstants(entry.start_date_local, tz).map((start) => ({
    start,
    end: start + entry.moving_time * 1000,
  }));
}

/** An activity's seconds by elapsed time, so a paused run still covers its
 * stops. 0 when it has no stored time. */
export function activitySeconds(activity: IntervalsActivity): number {
  return Math.max(activity.elapsed_time ?? 0, activity.moving_time ?? 0);
}

/** When an activity can have started: `start_date` (UTC). The local time in
 * `tz` counts too when there is no `start_date`, or when the two disagree
 * because the activity was recorded in another time zone. */
function activityStarts(activity: IntervalsActivity, tz: string): number[] {
  const local = localInstants(activity.start_date_local, tz);
  const utc = Date.parse(activity.start_date ?? "");
  if (Number.isNaN(utc)) return local;
  return local.includes(utc) ? [utc] : [utc, ...local];
}

/** The days to list: from two before the start, so that an activity as long as
 * {@link MAX_MOVING_TIME_SEC} is seen, to the day the run ends. */
export function overlapRange(
  entry: IntervalsManualActivity,
  spans: readonly Span[],
  tz: string,
): { oldest: string; newest: string } {
  const end = Math.max(...spans.map((span) => span.end));
  return {
    oldest: addDays(entry.start_date_local.slice(0, 10), -2),
    newest: todayLocal(tz, new Date(end)),
  };
}

/**
 * The listed activities that share time with the entry. One that ends as the
 * entry starts, or starts as it ends, does not. `unknown` holds those that may
 * or may not: one with no stored time that started shortly before, or one that
 * overlaps only one of the two readings of a repeated clock time.
 */
export function findOverlaps(
  spans: readonly Span[],
  listed: readonly IntervalsActivity[],
  tz: string,
): { overlaps: IntervalsActivity[]; unknown: IntervalsActivity[] } {
  const overlaps: IntervalsActivity[] = [];
  const unknown: IntervalsActivity[] = [];
  for (const activity of listed) {
    const length = activitySeconds(activity) * 1000;
    const starts = activityStarts(activity, tz);
    const shared = spans.filter(({ start, end }) =>
      starts.some((s) => s < end && (s >= start || s + length > start)),
    );
    const inDoubt =
      length === 0 &&
      spans.some(({ start }) =>
        starts.some(
          (s) => s < start && start - s <= UNKNOWN_DURATION_WINDOW_MS,
        ),
      );
    if (shared.length === spans.length) overlaps.push(activity);
    else if (shared.length > 0 || inDoubt) unknown.push(activity);
  }
  return { overlaps, unknown };
}

/** A warning for each field intervals.icu did not store as the entry sent it. */
export function diffManualActivity(
  entry: IntervalsManualActivity,
  stored: IntervalsActivity,
): string[] {
  const show = (value: string | number | null | undefined) =>
    value === null || value === undefined ? "nothing" : `"${value}"`;
  const pairs: [
    string,
    string | number | undefined,
    string | number | null | undefined,
  ][] = [
    ["start", entry.start_date_local, stored.start_date_local.slice(0, 19)],
    ["type", entry.type, stored.type],
    ["name", entry.name, stored.name],
    ["moving time (s)", entry.moving_time, stored.moving_time],
    ["description", entry.description, stored.description],
    ["rpe", entry.icu_rpe, stored.icu_rpe],
    ["feel", entry.feel, stored.feel],
  ];
  const warnings = pairs
    .filter(([, sent, now]) => sent !== undefined && sent !== now)
    .map(
      ([field, sent, now]) =>
        `${field} was not stored as sent: sent ${show(sent)}, the activity now shows ${show(now)}.`,
    );
  if (Math.abs((stored.distance ?? 0) - entry.distance) > 1) {
    warnings.push(
      `distance (m) was not stored as sent: sent ${show(entry.distance)}, the activity now shows ${show(stored.distance)}.`,
    );
  }
  return warnings;
}
