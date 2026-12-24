/**
 * Run totals over a period, and the text of one totals line. The one home
 * for both, so `get-athlete-stats` and `get-running-recap` give the same
 * numbers for the same dates.
 */
import { formatDuration, round } from "./formatters";
import { type IntervalsActivity } from "./intervalsClient";
import { isLoadMissing } from "./trainingLoad";
import { isPaceActivity, paceFromDistanceTime } from "./utils/running";

export interface RunTotals {
  runs: number;
  distance_km: number;
  moving_time_s: number;
  moving_time: string;
  elevation_gain_m: number;
  load: number;
  /** Runs with no training load, which `load` counts as 0. */
  load_missing: number;
  average_pace_min_per_km: string | null;
  /** kcal over the runs that report calories; calories_missing counts the rest. */
  calories: number;
  calories_missing: number;
  /** The period's run with the most distance; null when no run has one. */
  longest_run: { id: string; date: string; distance_km: number } | null;
}

/** The athlete's local calendar day of an activity, YYYY-MM-DD. */
export function localDate(activity: IntervalsActivity): string {
  return activity.start_date_local.split("T")[0] ?? activity.start_date_local;
}

/**
 * The activities a period counts: local date in `[start, end]` (both
 * inclusive), Strava stubs left out. aggregateRunTotals and
 * aggregateSportTotals both read through it, so the run rows' count, moving
 * time and load add up to the run totals. Loads and times are whole numbers,
 * as the spec types them; distance can differ by rounding.
 */
export function activitiesInPeriod(
  activities: IntervalsActivity[],
  start: string,
  end: string,
): IntervalsActivity[] {
  return activities.filter((activity) => {
    // Strava stub entries carry no real distance/time/load data through
    // this API (see formatters.ts's STRAVA_STUB_NOTE); counting them would
    // silently understate pace and overstate counts.
    if (activity.source === "STRAVA") return false;
    const date = localDate(activity);
    return date >= start && date <= end;
  });
}

/**
 * Sums Run/TrailRun/VirtualRun activities whose local date falls in
 * `[start, end]` (both inclusive) into one totals bucket. Exported for direct
 * testing. Average pace comes from total distance / total moving time, not
 * an average of per-activity paces: a bucket's headline pace should reflect
 * its aggregate effort, not be skewed by a handful of short, fast reps.
 */
export function aggregateRunTotals(
  activities: IntervalsActivity[],
  start: string,
  end: string,
): RunTotals {
  let runs = 0;
  let distanceM = 0;
  let movingTimeS = 0;
  let elevationM = 0;
  let load = 0;
  let loadMissing = 0;
  let calories = 0;
  let caloriesMissing = 0;
  let longest: IntervalsActivity | undefined;

  for (const activity of activitiesInPeriod(activities, start, end)) {
    if (!isPaceActivity(activity.type ?? "")) continue;
    if ((activity.distance ?? 0) > (longest?.distance ?? 0)) longest = activity;

    runs += 1;
    distanceM += activity.distance ?? 0;
    movingTimeS += activity.moving_time ?? 0;
    elevationM += activity.total_elevation_gain ?? 0;
    if (activity.icu_training_load != null) load += activity.icu_training_load;
    if (isLoadMissing(activity)) loadMissing += 1;
    if (activity.calories != null) calories += activity.calories;
    else caloriesMissing += 1;
  }

  return {
    runs,
    distance_km: round(distanceM / 1000, 2),
    moving_time_s: movingTimeS,
    moving_time: formatDuration(movingTimeS),
    elevation_gain_m: Math.round(elevationM),
    load: Math.round(load),
    load_missing: loadMissing,
    average_pace_min_per_km: paceFromDistanceTime(distanceM, movingTimeS),
    calories: Math.round(calories),
    calories_missing: caloriesMissing,
    longest_run: longest
      ? {
          id: longest.id,
          date: localDate(longest),
          distance_km: round((longest.distance ?? 0) / 1000, 2),
        }
      : null,
  };
}

export function formatBucketLine(label: string, totals: RunTotals): string {
  const parts = [
    `${totals.runs} ${totals.runs === 1 ? "run" : "runs"}`,
    `${totals.distance_km.toFixed(2)} km`,
    totals.moving_time,
  ];
  if (totals.average_pace_min_per_km) {
    parts.push(`${totals.average_pace_min_per_km} /km avg`);
  }
  parts.push(`+${totals.elevation_gain_m} m`);
  parts.push(loadText(totals), caloriesText(totals, totals.runs));
  const longest = totals.longest_run;
  if (longest) {
    parts.push(
      `longest ${longest.distance_km.toFixed(2)} km on ${longest.date} [${longest.id}]`,
    );
  }
  return `${label}: ${parts.join(", ")}`;
}

/** "load 88", plus how many activities it is too low by. */
export function loadText(t: { load: number; load_missing: number }) {
  const missing =
    t.load_missing > 0
      ? ` (too low: ${activityCount(t.load_missing)} with no load)`
      : "";
  return `load ${t.load}${missing}`;
}

/** "576 kcal", plus how many activities lacked calories when any did. */
export function caloriesText(
  t: { calories: number; calories_missing: number },
  count: number,
) {
  if (count > 0 && t.calories_missing === count) return "no calories";
  const missing =
    t.calories_missing > 0 ? ` (${t.calories_missing} missing)` : "";
  return `${t.calories} kcal${missing}`;
}

export function activityCount(count: number): string {
  return `${count} ${count === 1 ? "activity" : "activities"}`;
}

function signed(n: number): string {
  return `${n > 0 ? "+" : n < 0 ? "-" : ""}${Math.abs(n)}`;
}

/** One line with the change in each total, opened by `title`. */
export function formatChangeLine(
  title: string,
  label: string,
  now: { count: number; distanceKm?: number; timeS: number; load: number },
  before: { count: number; distanceKm?: number; timeS: number; load: number },
): string {
  const parts = [`${label} ${signed(now.count - before.count)}`];
  if (now.distanceKm != null && before.distanceKm != null) {
    const km = round(now.distanceKm - before.distanceKm, 2);
    const pct =
      before.distanceKm > 0
        ? ` (${signed(Math.round((km / before.distanceKm) * 100))}%)`
        : "";
    parts.push(`distance ${signed(km)} km${pct}`);
  }
  const dt = now.timeS - before.timeS;
  parts.push(
    `time ${dt < 0 ? "-" : "+"}${formatDuration(Math.abs(dt))}`,
    `load ${signed(now.load - before.load)}`,
  );
  return `${title}: ${parts.join(", ")}`;
}
