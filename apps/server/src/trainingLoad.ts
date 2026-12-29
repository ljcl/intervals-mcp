/**
 * Pure training-load aggregation shared by the `get-training-load` text tool
 * and the `get-training-load-data` MCP App feed. The week window, the weeks
 * the run-based rules read, and the volume-spike warning rule live here
 * once, so the chart's per-week flags can never drift from the text tool's
 * prose warnings.
 */
import { type IntensitySplit, intensitySplit } from "@intervals-mcp/data";
import {
  compareTemperatures,
  type TemperatureAverage,
  type TemperatureComparison,
  type TemperatureReading,
  temperatureReading,
} from "./activityWeather";
import { speedEfficiencyFactor } from "./aerobicAnalysis";
import { RUN_TYPES } from "./fitnessTrend";
import { activityDisplayName } from "./formatters";
import { isRepSession } from "./repSession";
import { addDays, daysBetween, startOfWeekMonday } from "./utils/localDate";

/** Days get-training-load looks back when the caller gives none. */
export const DEFAULT_LOAD_DAYS = 28;
/** Complete weeks before a week that its recent (chronic) average reads. */
const CHRONIC_WEEKS = 4;
/** Fewest complete weeks a recent average needs: fewer is not a baseline. */
const MIN_CHRONIC_WEEKS = 3;
/** Acute:chronic ratio above which a week is a volume spike. */
const SPIKE_RATIO = 1.5;
/** Shortest moving time a run needs for its whole-run efficiency to count. */
const MIN_EFFICIENCY_RUN_S = 20 * 60;
/** Most activities with no load a warning names; the rest are counted. */
const MAX_NAMED_MISSING = 5;

/**
 * The window both training-load surfaces read: `days` rounded up to whole
 * Monday-to-Sunday weeks, to the week that holds `endDate` (today, or the
 * caller's `newest`). Only the last week can be partial, so the rules can
 * treat it apart instead of reading a few days as a full week (#43). When
 * the window ends today, the last week is the current week so far, and a
 * 28-day request reads 4 complete weeks plus this week on every weekday,
 * Sunday included, so the trend always has its 4 complete weeks. When it
 * ends on a past Sunday, the last week is complete and is one of the `days`
 * weeks, so `days: 84` reads exactly 12 weeks (#80). Any other past
 * `endDate` cuts its week off after that day, and that partial week is
 * read like the current week.
 */
export interface TrainingLoadWindow {
  /**
   * Monday 4 weeks before `startDate`. Runs from here to `startDate` are
   * only the recent average the first weeks of the window are compared
   * with (#60); they are not reported.
   */
  baselineStartDate: string;
  /** Monday of the first complete week. */
  startDate: string;
  /** The last day read: today, or the caller's `newest`. */
  endDate: string;
  /** False for a past window (`newest` before today). */
  endsToday: boolean;
  /** Monday of the last week read, the week holding `endDate`. The timeline runs to it. */
  lastWeekStart: string;
  /** Days of the last week read, `endDate` included: 1 on Monday, 7 on Sunday. */
  lastWeekDays: number;
  /**
   * Monday of the partial week, or null when every week read is complete.
   * The partial week is always the last one: in progress when the window
   * ends today (Sunday included, as today is not over), or cut off at a past
   * `endDate` that is not a Sunday.
   */
  partialWeekStart: string | null;
  /** Complete weeks read: `days` rounded up to whole weeks. */
  completeWeeks: number;
  /** Calendar days from `startDate` to `endDate`, both included. */
  spanDays: number;
}

export function trainingLoadWindow(
  days: number,
  endDate: string,
  endsToday = true,
): TrainingLoadWindow {
  const completeWeeks = Math.ceil(days / 7);
  const lastWeekStart = startOfWeekMonday(endDate);
  const lastWeekDays = daysBetween(lastWeekStart, endDate) + 1;
  // A past week that reaches its Sunday is over, so it is one of the
  // complete weeks; today's week is still in progress even on a Sunday.
  const partial = endsToday || lastWeekDays < 7;
  const startDate = addDays(
    lastWeekStart,
    -7 * (partial ? completeWeeks : completeWeeks - 1),
  );
  return {
    baselineStartDate: addDays(startDate, -7 * CHRONIC_WEEKS),
    startDate,
    endDate,
    endsToday,
    lastWeekStart,
    lastWeekDays,
    partialWeekStart: partial ? lastWeekStart : null,
    completeWeeks,
    spanDays: 7 * completeWeeks + (partial ? lastWeekDays : 0),
  };
}

/**
 * Monday-start week key (YYYY-MM-DD) for a local calendar date. `localDate`
 * is a plain `YYYY-MM-DD` date, or an ISO datetime string whose date portion
 * is used (e.g. an intervals.icu `start_date_local`), never re-interpreted
 * through a `Date` object's own time zone, so the week boundary matches the
 * athlete's local calendar day exactly as intervals.icu reported it.
 */
export function getWeekStart(localDate: string): string {
  return startOfWeekMonday(localDate.split("T")[0]!);
}

export interface WeeklyVolume {
  week_starting: string;
  distance_km: number;
  /** The partial last week: its volume is only the days read so far. */
  in_progress?: boolean;
}

export interface WeekWarning {
  week_starting: string;
  reason: string;
}

/**
 * Volume-spike warnings per week (#60): a week whose distance is over 1.5
 * times the average of the 4 complete weeks before it (the acute:chronic
 * ratio). The average needs at least 3 weeks, and one of 0 km gives no
 * ratio. It is the one rule: a rise on the previous week alone flagged a
 * normal week after a recovery or taper week, and a separate "high week"
 * rule flagged the same weeks twice. The average never looks ahead, so a
 * layoff after a normal week does not make that week look high. A week in
 * progress is never part of an average, because its volume is only the
 * days so far. It is flagged only when that partial volume is already a
 * spike, which the rest of the week cannot undo. The text tool prefixes each
 * reason with "Week of <date>: "; the app feed attaches them to the week's
 * row.
 */
export function computeWeekWarnings(weeks: WeeklyVolume[]): WeekWarning[] {
  const warnings: WeekWarning[] = [];

  weeks.forEach((week, i) => {
    const previous = weeks
      .slice(Math.max(0, i - CHRONIC_WEEKS), i)
      .filter((w) => !w.in_progress);
    if (previous.length < MIN_CHRONIC_WEEKS) return;

    const chronic =
      previous.reduce((sum, w) => sum + w.distance_km, 0) / previous.length;
    if (chronic <= 0) return;
    // Compared as shown, so the reason never reads "1.5 times".
    const ratio = Math.round((week.distance_km / chronic) * 100) / 100;
    if (ratio <= SPIKE_RATIO) return;

    const average = `${Math.round(chronic * 10) / 10} km average of the previous ${previous.length} weeks`;
    warnings.push({
      week_starting: week.week_starting,
      reason: week.in_progress
        ? `Volume spike so far: ${week.distance_km} km is already ${ratio} times the ${average}`
        : `Volume spike: ${week.distance_km} km is ${ratio} times the ${average}`,
    });
  });

  return warnings;
}

/**
 * Centered rolling average over a weekly series. Zero weeks count toward the
 * average — a skipped week genuinely lowers the volume trend.
 */
export function rollingTrend(values: number[], window = 3): number[] {
  const half = Math.floor(window / 2);
  return values.map((_, i) => {
    const lo = Math.max(0, i - half);
    const hi = Math.min(values.length - 1, i + half);
    let sum = 0;
    for (let j = lo; j <= hi; j += 1) sum += values[j]!;
    return sum / (hi - lo + 1);
  });
}

/** Minimal slice of an intervals.icu activity the aggregation needs. */
export interface TrainingLoadActivity {
  id?: string;
  name?: string | null;
  /** "STRAVA" marks a stub the API gives no data for. */
  source?: string | null;
  start_date_local: string;
  start_date?: string | null;
  distance?: number | null;
  moving_time?: number | null;
  total_elevation_gain?: number | null;
  type?: string | null;
  icu_training_load?: number | null;
  /** The part loads intervals.icu computes; it picks the training load from them. */
  hr_load?: number | null;
  pace_load?: number | null;
  power_load?: number | null;
  /** Ascending HR zone upper bounds recorded with the run. */
  icu_hr_zones?: number[] | null;
  /** Seconds in each HR zone, one per bound. */
  icu_hr_zone_times?: number[] | null;
  /** Whole-run grade-adjusted speed, m/s. */
  gap?: number | null;
  average_heartrate?: number | null;
  /** intervals.icu's detected work intervals, e.g. "5x 4m51s 164bpm". */
  interval_summary?: string[] | null;
  /** °C from the uploaded file, and from intervals.icu's weather service. */
  average_temp?: number | null;
  average_weather_temp?: number | null;
  /** True for an indoor activity. */
  trainer?: boolean | null;
}

/**
 * Distinct activity types carrying nonzero `icu_training_load`, sorted. The
 * one home `get-training-load`, the training-load app feed, and
 * `get-fitness-trend`'s whole-body path all classify "what load was summed
 * over" through, so the three surfaces can never list different types for
 * the same activities.
 */
export function typesWithLoad(
  activities: Pick<TrainingLoadActivity, "type" | "icu_training_load">[],
): string[] {
  return Array.from(
    new Set(
      activities
        .filter((a) => a.icu_training_load != null && a.icu_training_load !== 0)
        .map((a) => a.type ?? "Unknown"),
    ),
  ).sort();
}

type LoadFields = Pick<
  TrainingLoadActivity,
  | "type"
  | "source"
  | "icu_training_load"
  | "hr_load"
  | "pace_load"
  | "power_load"
>;

/** No training load at all (null, not 0), Strava stubs left out. */
const hasNoLoad = (a: LoadFields) =>
  a.icu_training_load == null && a.source !== "STRAVA";

/** The part loads above 0, as text: "pace load 71". */
function partLoads(a: LoadFields): string[] {
  const parts: [string, number | null | undefined][] = [
    ["pace load", a.pace_load],
    ["heart rate load", a.hr_load],
    ["power load", a.power_load],
  ];
  return parts.flatMap(([label, load]) =>
    load != null && load > 0 ? [`${label} ${Math.round(load)}`] : [],
  );
}

/**
 * True for an activity that should have a training load and has none (#580):
 * a run, or any sport intervals.icu computed a part load for. A walk or a
 * strength session with no heart rate has nothing to compute a load from, so
 * it is not missing one. A load of 0 is a load. The one rule behind the
 * trend tools' warnings, the training-load card's week reason and the load
 * line of `get-activity` and `get-running-summary`, which do not read the
 * power load.
 */
export function isLoadMissing(activity: LoadFields): boolean {
  return (
    hasNoLoad(activity) &&
    (RUN_TYPES.includes(activity.type ?? "") || partLoads(activity).length > 0)
  );
}

const activityDay = (a: TrainingLoadActivity) =>
  a.start_date_local.split("T")[0]!;

/** `2026-06-10 "Tempo"`, newest five first, then "and 2 earlier". */
function nameMissing(
  missing: TrainingLoadActivity[],
  detail: (a: TrainingLoadActivity) => string = () => "",
): string {
  const named = [...missing]
    .sort((a, b) => b.start_date_local.localeCompare(a.start_date_local))
    .slice(0, MAX_NAMED_MISSING)
    .map(
      (a) =>
        `${activityDay(a)} ${a.name ? `"${a.name}"` : "unnamed"}${detail(a)}`,
    );
  const rest = missing.length - named.length;
  return named.join("; ") + (rest > 0 ? `, and ${rest} earlier` : "");
}

/**
 * Warnings for activities with no training load, for `get-training-load`,
 * `get-fitness-trend` and the fitness-trend card (#580). Each sum counts such
 * an activity as 0, so without them a hard day reads as a rest day. The first
 * warning names those that should have a load ({@link isLoadMissing}) and says
 * what is too low; the second only counts the others by type.
 *
 * `activities` is every activity the numbers read. With `runOnly` that is the
 * runs from the runway before `windowStart` too, because the locally computed
 * CTL is built from them. No warning gives a cause or a repair: neither is
 * known. The part loads are shown, never added in.
 */
export function missingLoadWarnings(
  activities: TrainingLoadActivity[],
  { runOnly, windowStart }: { runOnly: boolean; windowStart: string },
): string[] {
  const warnings: string[] = [];
  const missing = activities.filter(isLoadMissing);
  if (missing.length > 0) {
    const one = missing.length === 1;
    const before = missing.filter((a) => activityDay(a) < windowStart).length;
    const list = nameMissing(missing, (a) => {
      const facts = [a.id, a.type ?? "Unknown", ...partLoads(a)];
      return ` (${facts.filter(Boolean).join(", ")})`;
    });
    const sentences = [
      `${one ? "1 activity has" : `${missing.length} activities have`} no training load in intervals.icu and ${one ? "counts" : "count"} as 0: ${list}.`,
    ];
    if (before < missing.length) {
      sentences.push(
        `Load totals that cover ${one ? "it" : "them"} are too low.`,
      );
    }
    const from = one ? "From that date on" : "From each date on";
    sentences.push(
      runOnly
        ? `${from}, the fatigue (ATL) and fitness (CTL) computed here are too low, by less as time passes.`
        : `${from}, fatigue (ATL) is too low, and so is fitness (CTL) for types that count toward it, by less as time passes.`,
    );
    if (before > 0) {
      sentences.push(
        `${one ? "It is" : `${before} of them ${before === 1 ? "is" : "are"}`} before the window (from ${windowStart}), in the earlier runs that fitness is built from.`,
      );
    }
    if (missing.some((a) => partLoads(a).length > 0)) {
      sentences.push(
        "The part loads shown are intervals.icu's own and are not added in.",
      );
    }
    warnings.push(sentences.join(" "));
  }

  const others = new Map<string, number>();
  for (const a of activities) {
    if (!hasNoLoad(a) || isLoadMissing(a)) continue;
    const type = a.type ?? "Unknown";
    others.set(type, (others.get(type) ?? 0) + 1);
  }
  if (others.size > 0) {
    const count = [...others.values()].reduce((sum, n) => sum + n, 0);
    const byType = [...others]
      .sort(([a, n], [b, m]) => m - n || a.localeCompare(b))
      .map(([type, n]) => `${type} ${n}`)
      .join(", ");
    warnings.push(
      `${count === 1 ? "1 activity of another type has" : `${count} activities of other types have`} no training load and no heart rate, pace or power load, and ${count === 1 ? "counts" : "count"} as 0: ${byType}.`,
    );
  }
  return warnings;
}

export interface TrainingLoadWeek {
  weekStarting: string;
  runs: number;
  distanceKm: number;
  timeHours: number;
  elevationM: number;
  /**
   * Rolling-average volume for the trend line, in km, over complete weeks.
   * Null for the week in progress, so the line ends at the last complete
   * week instead of dipping on a partial one.
   */
  trendKm: number | null;
  /**
   * The partial last week: in progress when the window ends today, else cut
   * off at `endDate`. Its volume is only the days read.
   */
  inProgress: boolean;
  /** True for a volume spike only. */
  warning: boolean;
  /** The spike reasons, then the week's activities with a missing load. */
  warningReasons: string[];
  /** Sum of `icu_training_load` over the included types this week. */
  load: number;
  /** `load` split by activity type. */
  loadByType: Record<string, number>;
  /** Run seconds per HR zone (zone 1 first); null with no run HR data. */
  hrZoneS: number[] | null;
  /** Easy/moderate/hard share of `hrZoneS`; null with no run HR data. */
  intensity: IntensitySplit | null;
  /** The week's longest run; null for a week with no run distance. */
  longRun: LongRun | null;
  /** Time-weighted efficiency factor of the week's steady runs; null with none. */
  efficiency: number | null;
  /** Steady runs `efficiency` is computed from. */
  efficiencyRuns: number;
  /** The runs `runs` and `distanceKm` count, oldest first. */
  runList: TrainingLoadRun[];
}

export interface TrainingLoadRun {
  id: string | null;
  name: string;
  /** Local start timestamp. */
  date: string;
  km: number;
}

export interface TrainingLoadAppData {
  /** Calendar days read: whole weeks plus the partial last week, if any. */
  days: number;
  /** First day read (a Monday) and the last (today, or newest). */
  startDate: string;
  endDate: string;
  /**
   * False for a past window (newest before today): a partial last week is
   * cut off at endDate, not in progress.
   */
  endsToday: boolean;
  totals: {
    runs: number;
    distanceKm: number;
    timeHours: number;
    elevationM: number;
    load: number;
    hrZoneS: number[] | null;
    intensity: IntensitySplit | null;
    /** Runs left out of `hrZoneS`: no zone times, or a different zone count. */
    hrZoneRunsLeftOut: number;
  };
  weeks: TrainingLoadWeek[];
  /** Activity types `load`/`loadByType` are summed over. */
  activityTypesIncluded: string[];
  /** True when load is run-only rather than whole-body. */
  runOnly: boolean;
  /** Most recent CTL/ATL/TSB, when supplied by the caller. */
  current: { date: string; ctl: number; atl: number; tsb: number } | null;
  /** Where `current` came from: intervals.icu wellness, or computed locally (run-only). */
  source: "intervals.icu" | "computed" | null;
  /** Warnings for activities with no training load, as the text tool words them. */
  missingLoad: string[];
}

/** One week's raw (unrounded) totals, keyed by Monday-start date. */
export interface WeekBucket {
  weekStarting: string;
  runs: number;
  distanceM: number;
  timeS: number;
  elevationM: number;
  load: number;
  loadByType: Record<string, number>;
  /** Run seconds per HR zone; null until a run with usable zone times is added. */
  hrZoneS: number[] | null;
  /** Runs summed into `hrZoneS`. */
  hrZoneRuns: number;
  /** Distance and id of the week's longest run (null before one with distance). */
  longestRunM: number;
  longestRunId: string | null;
  /** Steady runs' efficiency times moving seconds, their seconds, and their count. */
  efWeighted: number;
  efSeconds: number;
  efRuns: number;
  /** Temperatures of the same steady runs, one reading per run. */
  efTemperatures: TemperatureReading[];
}

const emptyBucket = (weekStarting: string): WeekBucket => ({
  weekStarting,
  runs: 0,
  distanceM: 0,
  timeS: 0,
  elevationM: 0,
  load: 0,
  loadByType: {},
  hrZoneS: null,
  hrZoneRuns: 0,
  longestRunM: 0,
  longestRunId: null,
  efWeighted: 0,
  efSeconds: 0,
  efRuns: 0,
  efTemperatures: [],
});

/**
 * The run's efficiency factor from its whole-run GAP and average HR, or null
 * when it is not a steady run of 20 minutes or more: a rep session
 * ({@link isRepSession}) averages work and recovery HR together.
 */
export function steadyRunEfficiency(
  activity: TrainingLoadActivity,
): number | null {
  const { gap, average_heartrate: hr } = activity;
  if ((activity.moving_time ?? 0) < MIN_EFFICIENCY_RUN_S) return null;
  if (!gap || gap <= 0 || !hr || hr <= 0) return null;
  return isRepSession(activity) ? null : speedEfficiencyFactor(gap, hr);
}

export interface Efficiency {
  /** Efficiency factor, m/min per beat, 3 decimals. */
  ef: number;
  runs: number;
}

/**
 * Efficiency factor over the steady runs in `buckets`, weighted by moving
 * time. Null when none has one: unknown, not 0.
 */
export function pooledEfficiency(
  buckets: Pick<WeekBucket, "efRuns" | "efWeighted" | "efSeconds">[],
): Efficiency | null {
  const runs = buckets.reduce((n, b) => n + b.efRuns, 0);
  if (runs === 0) return null;
  const weighted = buckets.reduce((n, b) => n + b.efWeighted, 0);
  const seconds = buckets.reduce((n, b) => n + b.efSeconds, 0);
  return { ef: Math.round((weighted / seconds) * 1000) / 1000, runs };
}

/** `later` against `earlier`, %, one decimal: above 0 is faster at the same HR. */
export function efficiencyChangePct(
  earlier: Efficiency,
  later: Efficiency,
): number {
  return Math.round(((later.ef - earlier.ef) / earlier.ef) * 1000) / 10;
}

export interface EfficiencyHalf extends Efficiency {
  /** Mondays of the first and last week pooled. */
  fromWeek: string;
  toWeek: string;
  /** Over the runs of `ef` that have one; null with none. */
  temperature: TemperatureAverage | null;
}

export interface EfficiencyTrend {
  earlier: EfficiencyHalf;
  later: EfficiencyHalf;
  /** `later` against `earlier`, %, one decimal: above 0 is faster at the same HR. */
  changePct: number;
  /** The halves' temperatures compared: see `compareTemperatures`. */
  weather: Pick<TemperatureComparison, "changeC" | "notCompared" | "note">;
}

/**
 * Efficiency across the window: the complete weeks with a steady run, the
 * earlier half pooled against the later half (an odd count leaves the middle
 * week out). Null with fewer than 2 such weeks. The temperatures only say
 * how to read the change; they never correct it.
 */
export function efficiencyTrend(
  complete: WeekBucket[],
): EfficiencyTrend | null {
  const weeks = complete.filter((b) => b.efRuns > 0);
  const half = Math.floor(weeks.length / 2);
  if (half === 0) return null;
  const earlierWeeks = weeks.slice(0, half);
  const laterWeeks = weeks.slice(-half);
  const { changeC, notCompared, note, ...temperatures } = compareTemperatures(
    earlierWeeks.flatMap((b) => b.efTemperatures),
    laterWeeks.flatMap((b) => b.efTemperatures),
  );
  const pool = (
    slice: WeekBucket[],
    temperature: TemperatureAverage | null,
  ): EfficiencyHalf => ({
    ...pooledEfficiency(slice)!,
    fromWeek: slice[0]!.weekStarting,
    toWeek: slice[slice.length - 1]!.weekStarting,
    temperature,
  });
  const earlier = pool(earlierWeeks, temperatures.earlier);
  const later = pool(laterWeeks, temperatures.later);
  return {
    earlier,
    later,
    changePct: efficiencyChangePct(earlier, later),
    weather: { changeC, notCompared, note },
  };
}

/**
 * The run's seconds per HR zone, or null when it has none to use: no zone
 * times, times that do not pair with the recorded bounds (the settings
 * changed after the run), or no time in any zone. Same trust rule as
 * `buildZoneSet` in activityZones.ts.
 */
export function runZoneSeconds(
  activity: Pick<TrainingLoadActivity, "icu_hr_zones" | "icu_hr_zone_times">,
): number[] | null {
  const bounds = activity.icu_hr_zones;
  const times = activity.icu_hr_zone_times;
  if (!bounds?.length || !times || times.length !== bounds.length) return null;
  return times.some((t) => t > 0) ? times : null;
}

/**
 * The zone count that a set of runs is read in: zone seconds add up by index
 * only across one count, so the newest run with usable zone times sets it,
 * and a run recorded under another count (the athlete's zones changed) is
 * left out. Undefined with no such run.
 */
export function newestZoneCount(
  runs: TrainingLoadActivity[],
): number | undefined {
  return runs
    .filter((a) => runZoneSeconds(a) !== null)
    .reduce<TrainingLoadActivity | null>(
      (newest, a) =>
        !newest || a.start_date_local > newest.start_date_local ? a : newest,
      null,
    )?.icu_hr_zones?.length;
}

/** The longest run of a week, as the tools report it. */
export interface LongRun {
  km: number;
  id: string;
  /** Its share of the week's run distance, 0-100 with one decimal. */
  pct: number;
}

/** A week's longest run, or null for a week with no run distance. */
export function weekLongRun(bucket: WeekBucket): LongRun | null {
  if (bucket.longestRunId === null || bucket.distanceM <= 0) return null;
  return {
    km: Math.round(bucket.longestRunM / 10) / 100,
    id: bucket.longestRunId,
    pct: Math.round((bucket.longestRunM / bucket.distanceM) * 1000) / 10,
  };
}

export interface HrZoneSummary {
  seconds: number[];
  intensity: IntensitySplit;
}

/**
 * Run HR zone seconds and the easy/moderate/hard split over `buckets`, from
 * the one rule in packages/data. Null when none of them has run HR data: a
 * week without it is unknown, not 0% easy.
 */
export function hrZoneSummary(buckets: WeekBucket[]): HrZoneSummary | null {
  const seconds = sumZones(buckets.map((b) => b.hrZoneS));
  return seconds ? { seconds, intensity: intensitySplit(seconds) } : null;
}

/** Runs in `buckets` that `hrZoneSummary` leaves out. */
export function hrZoneRunsLeftOut(buckets: WeekBucket[]): number {
  return buckets.reduce((sum, b) => sum + b.runs - b.hrZoneRuns, 0);
}

function sumZones(zones: (number[] | null)[]): number[] | null {
  let sum: number[] | null = null;
  for (const z of zones) {
    if (z === null) continue;
    sum = sum ? sum.map((s, i) => s + z[i]!) : [...z];
  }
  return sum;
}

/**
 * Builds the weekly timeline both `get-training-load` and
 * `get-training-load-data` read from: a continuous Monday-to-Monday run,
 * from the earliest week that has either a run activity (`runs`) or a load
 * activity (`loadActivities`) to the window's last week (`lastWeekStart`,
 * from {@link trainingLoadWindow}). A load-only week (e.g. a strength-only
 * week, or a window with no runs at all) is not dropped, it just carries
 * zeroed run fields, and a run-only week carries zeroed load fields. Every
 * week after the earliest active one with neither is zero-filled too, up to
 * and including the last week, so a skipped week and a layoff that is
 * still going on are both visible. Weeks before the earliest active one are
 * left out: they may be missing data (a new account, say), and with no
 * activity at all the timeline is empty. The one home this timeline is
 * built through, so the text tool and the app feed can never disagree on a
 * week's load or volume (see AGENTS.md's "derived numbers have exactly one
 * home"). `weekStartOf` names the first day of a date's week: Monday, or for
 * `trainingBlocks.ts` the weeks counted back from a block's last day.
 */
export function aggregateWeeks(
  runs: TrainingLoadActivity[],
  loadActivities: TrainingLoadActivity[],
  lastWeekStart: string,
  weekStartOf: (localDate: string) => string = getWeekStart,
): WeekBucket[] {
  const buckets = new Map<string, WeekBucket>();

  const zoneCount = newestZoneCount(runs);

  for (const activity of runs) {
    const weekKey = weekStartOf(activity.start_date_local);
    const bucket = buckets.get(weekKey) ?? emptyBucket(weekKey);
    bucket.runs += 1;
    bucket.distanceM += activity.distance || 0;
    bucket.timeS += activity.moving_time || 0;
    bucket.elevationM += activity.total_elevation_gain || 0;
    const distance = activity.distance || 0;
    if (distance > bucket.longestRunM && activity.id !== undefined) {
      bucket.longestRunM = distance;
      bucket.longestRunId = activity.id;
    }
    const zones = runZoneSeconds(activity);
    if (zones && activity.icu_hr_zones!.length === zoneCount) {
      bucket.hrZoneS = sumZones([bucket.hrZoneS, zones]);
      bucket.hrZoneRuns += 1;
    }
    const ef = steadyRunEfficiency(activity);
    if (ef !== null) {
      bucket.efWeighted += ef * activity.moving_time!;
      bucket.efSeconds += activity.moving_time!;
      bucket.efRuns += 1;
      bucket.efTemperatures.push(
        temperatureReading(activity, activity.moving_time!),
      );
    }
    buckets.set(weekKey, bucket);
  }

  for (const activity of loadActivities) {
    const weekKey = weekStartOf(activity.start_date_local);
    const bucket = buckets.get(weekKey) ?? emptyBucket(weekKey);
    const load = activity.icu_training_load ?? 0;
    const type = activity.type ?? "Unknown";
    bucket.load += load;
    bucket.loadByType[type] = (bucket.loadByType[type] ?? 0) + load;
    buckets.set(weekKey, bucket);
  }

  const sortedKeys = [...buckets.keys()].sort();
  if (sortedKeys.length === 0) return [];

  // A later active week than the last one only comes from a time-zone
  // mismatch; the timeline still reaches it rather than dropping activity.
  const latestActive = sortedKeys[sortedKeys.length - 1]!;
  const last = latestActive > lastWeekStart ? latestActive : lastWeekStart;
  const weekKeys: string[] = [];
  for (let key = sortedKeys[0]!; key <= last; key = addDays(key, 7)) {
    weekKeys.push(key);
  }

  return weekKeys.map((key) => buckets.get(key) ?? emptyBucket(key));
}

/** A week's run distance in km, rounded to 10 m: the one rounding every weekly figure uses. */
export function weekDistanceKm(bucket: WeekBucket): number {
  return Math.round(bucket.distanceM / 10) / 100;
}

/**
 * True for the partial week, `partialWeekStart` from
 * {@link trainingLoadWindow} (or a later one, which only a time-zone
 * mismatch could produce): its volume is only the days read so far. Never
 * true when every week read is complete (`partialWeekStart` null).
 */
export function weekIsPartial(
  weekStarting: string,
  partialWeekStart: string | null,
): boolean {
  return partialWeekStart !== null && weekStarting >= partialWeekStart;
}

/** The weeks the run-based rules read; see {@link selectRunWeeks}. */
export interface RunWeeks {
  /** First week with a run to the end of the timeline, zero-run weeks kept. */
  span: WeekBucket[];
  /** `span` without the partial week. Averages and the trend read these. */
  complete: WeekBucket[];
  /** Volume-spike warnings over `span`. */
  warnings: WeekWarning[];
}

/**
 * The run weeks before the window that the first weeks' recent average
 * reads (#60): from the first run in `baselineRuns` (the runs from
 * `lookback.baselineStartDate` up to `lookback.startDate`) to the week before
 * the window, zero-run weeks kept. Weeks before that first run are left out,
 * as in {@link selectRunWeeks}. Without it, a 28-day request could compare
 * only its last complete week and the current one with an average.
 */
export function baselineWeeks(
  baselineRuns: TrainingLoadActivity[],
  lookback: Pick<TrainingLoadWindow, "startDate">,
): WeekBucket[] {
  return aggregateWeeks(baselineRuns, [], addDays(lookback.startDate, -7));
}

/**
 * Selects the weeks the run-based rules read, and computes the warnings over
 * them. The one home for this choice: `get-training-load` and the app feed
 * both call it, so their warnings can never differ (#43).
 *
 * The span runs from the first week with a run to the end of the timeline,
 * which {@link aggregateWeeks} carries to the window's last week. Zero-run weeks
 * in it are kept, those after the last run included: a layoff is a real gap
 * the averages, the trend and the warnings must see, whether or not it has
 * ended, and dropping it would compare two weeks that are not adjacent as if
 * they were. Weeks before the first run are left out: they may be missing
 * data, and in whole-body mode they can hold load only (for example a bike
 * week), so counting them would change the run numbers with `runOnly`.
 * Neither end depends on load-only activities. The week starting on or after
 * `partialWeekStart` is partial (in progress today, or cut off at a past
 * `newest`): it can be flagged, but only on the volume it already has (see
 * {@link computeWeekWarnings}), and it is left out of `complete`. With
 * `partialWeekStart` null (a window that ends on a past Sunday) every week
 * is complete.
 *
 * `before` ({@link baselineWeeks}) is only a baseline: the warnings compare
 * the span's first weeks with it, and the weeks from its end to the span's
 * first run count as zero weeks, but it adds no week to `span` and gets no
 * warning.
 */
export function selectRunWeeks(
  buckets: WeekBucket[],
  partialWeekStart: string | null,
  before: WeekBucket[] = [],
): RunWeeks {
  const first = buckets.findIndex((b) => b.runs > 0);
  const span = first === -1 ? [] : buckets.slice(first);
  const inProgress = (b: WeekBucket) =>
    weekIsPartial(b.weekStarting, partialWeekStart);

  return {
    span,
    complete: span.filter((b) => !inProgress(b)),
    warnings: spikeWarnings(span, before, inProgress),
  };
}

/** {@link computeWeekWarnings} over `span`, with `before` as the first weeks' baseline. */
function spikeWarnings(
  span: WeekBucket[],
  before: WeekBucket[],
  inProgress: (b: WeekBucket) => boolean,
): WeekWarning[] {
  const spanStart = span[0]?.weekStarting;
  if (spanStart === undefined) return [];

  const firstRun = before.findIndex((b) => b.runs > 0);
  const baseline = firstRun === -1 ? [] : before.slice(firstRun);
  const gap: WeekBucket[] = [];
  const lastBaseline = baseline[baseline.length - 1]?.weekStarting;
  if (lastBaseline !== undefined) {
    for (
      let key = addDays(lastBaseline, 7);
      key < spanStart;
      key = addDays(key, 7)
    ) {
      gap.push(emptyBucket(key));
    }
  }

  return computeWeekWarnings(
    [...baseline, ...gap, ...span].map((b) => ({
      week_starting: b.weekStarting,
      distance_km: weekDistanceKm(b),
      in_progress: inProgress(b),
    })),
  ).filter((w) => w.week_starting >= spanStart);
}

export interface VolumeTrend {
  /** The verdict ("stable", "increasing", ...) or why there is none. */
  label: string;
  /** Mondays of the weeks compared, oldest first: 2 earlier, then 2 recent. Empty with no verdict. */
  weeks: string[];
}

/**
 * Volume trend over complete weeks: the distance of the last 2 against the 2
 * before. Needs 4 complete weeks, so the partial week never counts.
 */
export function volumeTrend(complete: WeekBucket[]): VolumeTrend {
  const none = (label: string): VolumeTrend => ({ label, weeks: [] });
  if (complete.length < 2) return none("insufficient data");
  if (complete.length < 4) {
    return none("limited data - need 4+ complete weeks for trend");
  }

  const compared = complete.slice(-4);
  const km = compared.map(weekDistanceKm);
  const previous = km[0]! + km[1]!;
  const recent = km[2]! + km[3]!;
  if (previous <= 0) {
    // A layoff of 4 weeks or more is an answer, not missing data.
    return none(
      recent <= 0
        ? "no running volume in the last 4 complete weeks"
        : "insufficient data",
    );
  }

  return {
    label: trendLabel(((recent - previous) / previous) * 100),
    weeks: compared.map((b) => b.weekStarting),
  };
}

function trendLabel(changePct: number): string {
  if (changePct > 15) return "increasing significantly";
  if (changePct > 5) return "increasing";
  if (changePct < -15) return "decreasing significantly";
  if (changePct < -5) return "decreasing";
  return "stable";
}

export interface BuildTrainingLoadDataOptions {
  /**
   * Activities to sum `icu_training_load` over, per week: all fetched
   * activity types for whole-body load, or the same run activities for
   * run-only load. Defaults to `runs` (run-only), so an omitted option is a
   * run-only call. A week outside the run timeline (e.g. a load-only
   * cross-training week) still appears; see `aggregateWeeks`.
   */
  loadActivities?: TrainingLoadActivity[];
  /**
   * Runs in the 4 weeks before the window, the recent average the first
   * weeks' warnings compare with; see {@link baselineWeeks}. Not reported.
   */
  baselineRuns?: TrainingLoadActivity[];
  /** True when `loadActivities` is a run-only set rather than whole-body. */
  runOnly?: boolean;
  /** Most recent CTL/ATL/TSB, computed by the caller (async, off wellness or a run-only fitness trend). */
  current?: { date: string; ctl: number; atl: number; tsb: number } | null;
  source?: "intervals.icu" | "computed";
  /** `missingLoadWarnings` over everything the numbers were built from. */
  missingLoad?: string[];
}

/**
 * Aggregate activities into the chart-ready weekly payload for `lookback`
 * (from {@link trainingLoadWindow}): per-week volume and load from
 * {@link aggregateWeeks} (gap weeks and load-only weeks zero-filled either
 * way, so the timeline is continuous and a skipped week is visible), a
 * rolling-average trend value per complete week, and the warning flags.
 * Warnings come from {@link selectRunWeeks}, the same call the text tool
 * makes, so both surfaces always agree. `runs` drives volume and the
 * warning rules always (they are run-based regardless of
 * `options.runOnly`); `options.loadActivities` (default `runs`) drives
 * `load`/`loadByType`.
 */
export function buildTrainingLoadData(
  runs: TrainingLoadActivity[],
  lookback: TrainingLoadWindow,
  options: BuildTrainingLoadDataOptions = {},
): TrainingLoadAppData {
  const loadActivities = options.loadActivities ?? runs;
  const runOnly = options.runOnly ?? true;

  const buckets = aggregateWeeks(runs, loadActivities, lookback.lastWeekStart);
  const { warnings } = selectRunWeeks(
    buckets,
    lookback.partialWeekStart,
    baselineWeeks(options.baselineRuns ?? [], lookback),
  );
  const inProgress = (b: WeekBucket) =>
    weekIsPartial(b.weekStarting, lookback.partialWeekStart);

  const reasonsByWeek = new Map<string, string[]>();
  for (const warning of warnings) {
    const reasons = reasonsByWeek.get(warning.week_starting) ?? [];
    reasons.push(warning.reason);
    reasonsByWeek.set(warning.week_starting, reasons);
  }

  const distances = buckets.map(weekDistanceKm);
  // The trend line smooths complete weeks only: a partial week would drag
  // it down at the right edge. Buckets are sorted and only the last one can
  // be partial, so trend[i] belongs to buckets[i] and the partial week gets
  // none.
  const trend = rollingTrend(
    buckets.filter((b) => !inProgress(b)).map(weekDistanceKm),
  );

  const activityTypesIncluded = runOnly
    ? [...RUN_TYPES]
    : typesWithLoad(loadActivities);

  const weeks: TrainingLoadWeek[] = buckets.map((bucket, i) => {
    const spikeReasons = reasonsByWeek.get(bucket.weekStarting) ?? [];
    const missing = loadActivities.filter(
      (a) =>
        isLoadMissing(a) &&
        getWeekStart(a.start_date_local) === bucket.weekStarting,
    );
    const zones = hrZoneSummary([bucket]);
    const efficiency = pooledEfficiency([bucket]);
    return {
      weekStarting: bucket.weekStarting,
      runs: bucket.runs,
      distanceKm: distances[i]!,
      timeHours: Math.round((bucket.timeS / 3600) * 100) / 100,
      elevationM: Math.round(bucket.elevationM),
      trendKm: i < trend.length ? Math.round(trend[i]! * 100) / 100 : null,
      inProgress: inProgress(bucket),
      warning: spikeReasons.length > 0,
      warningReasons:
        missing.length > 0
          ? [
              ...spikeReasons,
              `No training load for ${nameMissing(missing)}: the load of this week is too low.`,
            ]
          : spikeReasons,
      load: Math.round(bucket.load),
      loadByType: Object.fromEntries(
        Object.entries(bucket.loadByType).map(([type, load]) => [
          type,
          Math.round(load),
        ]),
      ),
      hrZoneS: zones?.seconds.map(Math.round) ?? null,
      intensity: zones?.intensity ?? null,
      longRun: weekLongRun(bucket),
      efficiency: efficiency?.ef ?? null,
      efficiencyRuns: efficiency?.runs ?? 0,
      runList: runs
        .filter((a) => getWeekStart(a.start_date_local) === bucket.weekStarting)
        .sort((a, b) => a.start_date_local.localeCompare(b.start_date_local))
        .map((a) => ({
          id: a.id ?? null,
          name: activityDisplayName(a),
          date: a.start_date_local,
          km: Math.round((a.distance || 0) / 10) / 100,
        })),
    };
  });
  const zoneTotals = hrZoneSummary(buckets);

  return {
    days: lookback.spanDays,
    startDate: lookback.startDate,
    endDate: lookback.endDate,
    endsToday: lookback.endsToday,
    activityTypesIncluded,
    runOnly,
    current: options.current ?? null,
    source: options.source ?? null,
    missingLoad: options.missingLoad ?? [],
    totals: {
      load: Math.round(weeks.reduce((sum, w) => sum + w.load, 0)),
      runs: weeks.reduce((sum, w) => sum + w.runs, 0),
      distanceKm:
        Math.round(weeks.reduce((sum, w) => sum + w.distanceKm, 0) * 100) / 100,
      timeHours:
        Math.round(weeks.reduce((sum, w) => sum + w.timeHours, 0) * 100) / 100,
      elevationM: weeks.reduce((sum, w) => sum + w.elevationM, 0),
      hrZoneS: zoneTotals?.seconds.map(Math.round) ?? null,
      intensity: zoneTotals?.intensity ?? null,
      hrZoneRunsLeftOut: hrZoneRunsLeftOut(buckets),
    },
    weeks,
  };
}
