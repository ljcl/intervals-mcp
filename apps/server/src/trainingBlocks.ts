/**
 * Two training blocks of the same length side by side, for
 * `compare-training-blocks` (#696). Pure functions.
 *
 * A block is a number of 7-day weeks counted back from its last day, usually
 * race day, so week 3 before one race is set against week 3 before the other
 * whatever weekday each race is on. When the later block is not over, both
 * stop after the same number of days.
 *
 * No number here has its own rule: totals are `runTotals.ts`'s, weeks, zones
 * and efficiency `trainingLoad.ts`'s, long runs `longRunProgress.ts`'s.
 */
import {
  compareTemperatures,
  type TemperatureComparison,
} from "./activityWeather";
import { type FitnessTrendDay, RUN_TYPES } from "./fitnessTrend";
import { round } from "./formatters";
import { type IntervalsActivity } from "./intervalsClient";
import { longRunRows } from "./longRunProgress";
import { isRepSession } from "./repSession";
import {
  activitiesInPeriod,
  aggregateRunTotals,
  localDate,
  type RunTotals,
} from "./runTotals";
import {
  aggregateWeeks,
  type Efficiency,
  efficiencyChangePct,
  type HrZoneSummary,
  hrZoneRunsLeftOut,
  hrZoneSummary,
  missingLoadWarnings,
  pooledEfficiency,
  runZoneSeconds,
  type WeekBucket,
  weekDistanceKm,
  weekLongRun,
} from "./trainingLoad";
import { addDays, daysBetween } from "./utils/localDate";

export interface BlockSpan {
  start: string;
  /** The block's last day, which can be after `readTo`. */
  end: string;
  /** Last day compared. */
  readTo: string;
}

export interface BlockPair {
  earlier: BlockSpan;
  later: BlockSpan;
  weeks: number;
  /** Days compared in each block. */
  days: number;
  /** False when `later` ends after today, so both are cut to `days`. */
  finished: boolean;
  /** True when the last day read of `later` is today, which is not over. */
  readsToday: boolean;
}

/** The two spans, or why they cannot be compared. `laterEnd` can be in the future. */
export function resolveBlocks({
  earlierEnd,
  laterEnd,
  weeks,
  today,
}: {
  earlierEnd: string;
  laterEnd: string;
  weeks: number;
  today: string;
}): BlockPair | { error: string } {
  const length = weeks * 7;
  const startOf = (end: string) => addDays(end, 1 - length);
  const laterStart = startOf(laterEnd);
  if (earlierEnd >= laterEnd) {
    return {
      error: `earlierEnd (${earlierEnd}) must be before laterEnd (${laterEnd}).`,
    };
  }
  if (laterStart > today) {
    return {
      error: `The later block has not started: ${weeks} weeks to ${laterEnd} start on ${laterStart}, after today (${today}). Use more days or an earlier laterEnd.`,
    };
  }
  if (earlierEnd >= laterStart) {
    // The longest block that starts after earlierEnd, if it has started by today.
    const longest = Math.floor(daysBetween(earlierEnd, laterEnd) / 7);
    const most = addDays(laterEnd, 1 - longest * 7) <= today ? longest : 0;
    return {
      error: `The blocks overlap: the later one starts on ${laterStart} and the earlier one ends on ${earlierEnd}. ${most > 0 ? `Use days ${most * 7} or fewer, or other dates` : "Use other dates"}.`,
    };
  }
  const finished = laterEnd <= today;
  const readTo = finished ? laterEnd : today;
  const days = daysBetween(laterStart, readTo) + 1;
  const earlierStart = startOf(earlierEnd);
  return {
    earlier: {
      start: earlierStart,
      end: earlierEnd,
      readTo: addDays(earlierStart, days - 1),
    },
    later: { start: laterStart, end: laterEnd, readTo },
    weeks,
    days,
    finished,
    readsToday: readTo === today,
  };
}

/**
 * Days that two CTL readings can be apart in their blocks and still be set
 * against each other: today's value can still be missing.
 */
const MAX_CTL_DAYS_APART = 2;

interface FitnessPoint {
  date: string;
  ctl: number;
}

export interface BlockWeek {
  start: string;
  runs: number;
  km: number;
  longRunKm: number | null;
  /** Every sport. */
  load: number;
}

export interface TrainingBlock {
  span: BlockSpan;
  totals: RunTotals;
  /** Runs and distance per 7 days read. */
  runsPerWeek: number;
  kmPerWeek: number;
  /** Load of every sport. */
  load: number;
  /**
   * Mean of the weeks' longest runs, without races, a cut week and the block's
   * last week. Rep sessions count, unlike in `isComparable`: this is only a
   * distance, and a long run with race-pace blocks is still a long run. That week ends on race day, and a race that is
   * not marked as one would read as the longest long run (#696).
   */
  longRunKm: number | null;
  longRuns: number;
  repSessions: number;
  races: IntervalsActivity[];
  zones: HrZoneSummary | null;
  zoneRunsLeftOut: number;
  /**
   * Tops of zones 2 and 3, bpm, that split easy, moderate and hard in the runs
   * of `zones`: each pair once, oldest first.
   */
  splitLimits: [number, number][];
  /** Strava stubs in the block: they have no data, so no number counts them. */
  stravaStubs: number;
  efficiency: Efficiency | null;
  /** Whole-body CTL the day before the block (else its first day with one), and on its last. */
  fitness: { start: FitnessPoint; end: FitnessPoint } | null;
  /** Every week read, weeks with nothing in them included. */
  weeks: BlockWeek[];
  /** Weeks at the start with no activity of any kind. */
  emptyFirstWeeks: number;
  missingLoad: string[];
  buckets: WeekBucket[];
}

/** One block. `fitness` holds the days from the day before `span.start`, oldest first. */
export function buildBlock(
  activities: IntervalsActivity[],
  fitness: Pick<FitnessTrendDay, "date" | "ctl">[],
  span: BlockSpan,
): TrainingBlock {
  const { start, readTo } = span;
  const days = daysBetween(start, readTo) + 1;
  const weekStartOf = (date: string) =>
    addDays(start, 7 * Math.floor(daysBetween(start, date.split("T")[0]!) / 7));
  const lastWeek = weekStartOf(readTo);
  const inBlock = activitiesInPeriod(activities, start, readTo);
  const runs = inBlock
    .filter((a) => RUN_TYPES.includes(a.type ?? ""))
    .sort((a, b) => a.start_date_local.localeCompare(b.start_date_local));
  const buckets = aggregateWeeks(runs, inBlock, lastWeek, weekStartOf);
  const byStart = new Map(buckets.map((b) => [b.weekStarting, b]));
  const longRuns = longRunRows(
    buckets,
    runs,
    days % 7 === 0 ? null : lastWeek,
  ).filter(
    (r) =>
      !r.race && !r.partialWeek && r.weekStarting !== addDays(span.end, -6),
  );
  const totals = aggregateRunTotals(inBlock, start, readTo);

  const weeks: BlockWeek[] = [];
  for (let week = start; week <= readTo; week = addDays(week, 7)) {
    const bucket = byStart.get(week);
    weeks.push({
      start: week,
      runs: bucket?.runs ?? 0,
      km: bucket ? weekDistanceKm(bucket) : 0,
      longRunKm: (bucket && weekLongRun(bucket)?.km) ?? null,
      load: Math.round(bucket?.load ?? 0),
    });
  }

  // The runs aggregateWeeks sums: those with the newest one's zone count.
  const zoned = runs
    .filter((run) => runZoneSeconds(run) !== null)
    .map((run) => run.icu_hr_zones!);
  const zoneCount = zoned[zoned.length - 1]?.length;
  const splitLimits = new Map<string, [number, number]>();
  for (const limits of zoned) {
    if (limits.length !== zoneCount || limits.length < 3) continue;
    const split: [number, number] = [limits[1]!, limits[2]!];
    splitLimits.set(split.join("/"), split);
  }
  const point = ({ date, ctl }: FitnessPoint) => ({ date, ctl });
  const known = fitness.filter((d) => d.date <= readTo);

  return {
    span,
    totals,
    runsPerWeek: round((totals.runs / days) * 7, 1),
    kmPerWeek: round((totals.distance_km / days) * 7, 1),
    load: Math.round(
      inBlock.reduce((sum, a) => sum + (a.icu_training_load ?? 0), 0),
    ),
    longRunKm:
      longRuns.length > 0
        ? round(longRuns.reduce((sum, r) => sum + r.km, 0) / longRuns.length, 1)
        : null,
    longRuns: longRuns.length,
    repSessions: runs.filter(isRepSession).length,
    races: runs.filter((a) => a.race === true),
    zones: hrZoneSummary(buckets),
    zoneRunsLeftOut: hrZoneRunsLeftOut(buckets),
    splitLimits: [...splitLimits.values()],
    stravaStubs: activities.filter(
      (a) =>
        a.source === "STRAVA" &&
        localDate(a) >= start &&
        localDate(a) <= readTo,
    ).length,
    efficiency: pooledEfficiency(buckets),
    fitness:
      known.length > 0
        ? { start: point(known[0]!), end: point(known[known.length - 1]!) }
        : null,
    weeks,
    emptyFirstWeeks: weeks.length - buckets.length,
    missingLoad: missingLoadWarnings(inBlock, {
      runOnly: false,
      windowStart: start,
    }),
    buckets,
  };
}

/** `later` minus `earlier`; percentages are null when `earlier` is 0. */
export interface BlockChange {
  runs: number;
  km: number;
  kmPct: number | null;
  timeS: number;
  timePct: number | null;
  elevationM: number;
  load: number;
  loadPct: number | null;
  runLoad: number;
  runLoadPct: number | null;
  longRunKm: number | null;
  repSessions: number;
  /** Percentage points. */
  easyPts: number | null;
  moderatePts: number | null;
  hardPts: number | null;
  /** Above 0 is faster at the same HR. */
  efficiencyPct: number | null;
  ctlStart: number | null;
  ctlEnd: number | null;
}

export interface BlockComparison {
  change: BlockChange;
  /** Temperatures of the steady runs behind the efficiency. */
  temperature: TemperatureComparison;
  /** True when easy, moderate and hard did not have the same limits in every run. */
  splitLimitsDiffer: boolean;
}

const both = <T>(
  a: T | null | undefined,
  b: T | null | undefined,
  change: (a: T, b: T) => number,
): number | null => (a == null || b == null ? null : change(a, b));

const pct = (from: number, to: number) =>
  from > 0 ? round(((to - from) / from) * 100, 1) : null;

export function compareBlocks(
  earlier: TrainingBlock,
  later: TrainingBlock,
): BlockComparison {
  const [a, b] = [earlier.totals, later.totals];
  const [zonesA, zonesB] = [earlier.zones?.intensity, later.zones?.intensity];
  const minus = (digits: number) => (x: number, y: number) =>
    round(y - x, digits);
  const temperatures = (block: TrainingBlock) =>
    block.buckets.flatMap((w) => w.efTemperatures);
  const limits = [...earlier.splitLimits, ...later.splitLimits].map(String);
  /** CTL on the same day of each block, or null: another day is another stage of the build. */
  const ctlChange = (at: "start" | "end") => {
    const [from, to] = [earlier.fitness?.[at], later.fitness?.[at]];
    if (!from || !to) return null;
    const apart =
      daysBetween(earlier.span.start, from.date) -
      daysBetween(later.span.start, to.date);
    return Math.abs(apart) <= MAX_CTL_DAYS_APART
      ? round(to.ctl - from.ctl, 1)
      : null;
  };
  return {
    change: {
      runs: b.runs - a.runs,
      km: round(b.distance_km - a.distance_km, 2),
      kmPct: pct(a.distance_km, b.distance_km),
      timeS: b.moving_time_s - a.moving_time_s,
      timePct: pct(a.moving_time_s, b.moving_time_s),
      elevationM: b.elevation_gain_m - a.elevation_gain_m,
      load: later.load - earlier.load,
      loadPct: pct(earlier.load, later.load),
      runLoad: b.load - a.load,
      runLoadPct: pct(a.load, b.load),
      longRunKm: both(earlier.longRunKm, later.longRunKm, minus(1)),
      repSessions: later.repSessions - earlier.repSessions,
      easyPts: both(zonesA?.easyPct, zonesB?.easyPct, minus(1)),
      moderatePts: both(zonesA?.moderatePct, zonesB?.moderatePct, minus(1)),
      hardPts: both(zonesA?.hardPct, zonesB?.hardPct, minus(1)),
      efficiencyPct: both(
        earlier.efficiency,
        later.efficiency,
        efficiencyChangePct,
      ),
      ctlStart: ctlChange("start"),
      ctlEnd: ctlChange("end"),
    },
    temperature: compareTemperatures(
      temperatures(earlier),
      temperatures(later),
      "block",
    ),
    splitLimitsDiffer: new Set(limits).size > 1,
  };
}
