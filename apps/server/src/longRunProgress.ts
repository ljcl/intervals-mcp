/**
 * A block's long runs side by side, for `get-training-load` (#599): each
 * week's longest run from its list row, and the earlier half against the
 * later one. Pure functions: drift, when asked for, comes in from
 * `tools/_longRunDrift.ts`, the only part that reads streams.
 *
 * The long run is `weekLongRun`'s, its efficiency the weekly rule's
 * (`steadyRunEfficiency`), and the temperatures `activityWeather.ts`'s.
 */
import {
  compareTemperatures,
  mostCommonTemperatureSource,
  type TemperatureAverage,
  type TemperatureComparison,
  type TemperatureReading,
  type TemperatureSource,
  temperatureReading,
} from "./activityWeather";
import { round } from "./formatters";
import { isRepSession } from "./repSession";
import {
  type Efficiency,
  efficiencyChangePct,
  pooledEfficiency,
  steadyRunEfficiency,
  type TrainingLoadActivity,
  type WeekBucket,
  weekIsPartial,
  weekLongRun,
} from "./trainingLoad";

/** One week's long run. `A` keeps the caller's own activity type. */
export interface LongRunRow<A extends TrainingLoadActivity> {
  weekStarting: string;
  id: string;
  date: string;
  km: number;
  activity: A;
  race: boolean;
  repSession: boolean;
  /** Its week is in progress or cut off, so a longer run may still come. */
  partialWeek: boolean;
  /** Unrounded; null when the weekly efficiency leaves the run out. */
  efficiency: number | null;
  temperature: TemperatureReading;
}

/** The long run of each week that has one, oldest first. */
export function longRunRows<
  A extends TrainingLoadActivity & { race?: boolean | null },
>(
  buckets: WeekBucket[],
  runs: A[],
  partialWeekStart: string | null,
): LongRunRow<A>[] {
  const byId = new Map(runs.map((a) => [a.id, a]));
  return buckets.flatMap((bucket) => {
    const longRun = weekLongRun(bucket);
    const activity = longRun && byId.get(longRun.id);
    if (!activity) return [];
    return [
      {
        weekStarting: bucket.weekStarting,
        id: longRun.id,
        date: activity.start_date_local.split("T")[0]!,
        km: longRun.km,
        activity,
        race: activity.race === true,
        repSession: isRepSession(activity),
        partialWeek: weekIsPartial(bucket.weekStarting, partialWeekStart),
        efficiency: steadyRunEfficiency(activity),
        // A row with no moving time still weighs something, so no average is NaN.
        temperature: temperatureReading(activity, activity.moving_time || 1),
      },
    ];
  });
}

/**
 * Whether the halves read this run. A race or a rep session is another kind
 * of effort, and a partial week's longest run may not be its long run.
 */
export function isComparable(
  row: Pick<
    LongRunRow<TrainingLoadActivity>,
    "race" | "repSession" | "partialWeek"
  >,
): boolean {
  return !row.race && !row.repSession && !row.partialWeek;
}

type Rows = LongRunRow<TrainingLoadActivity>[];

export interface LongRunHalf {
  runs: number;
  /** Dates of its first and last run. */
  fromDate: string;
  toDate: string;
  /** Mean distance. */
  km: number;
  /** Over the runs that have one, weighted by moving time as the weekly figure. */
  efficiency: Efficiency | null;
  /** Mean decoupling, over the runs that have one. */
  driftPct: number | null;
  driftRuns: number;
  /** Of the runs `LongRunTrend.temperatureBasis` names. */
  temperature: TemperatureAverage | null;
}

/** The runs a trend's temperatures are read from: see {@link longRunTrend}. */
export type TemperatureBasis = "drift" | "efficiency" | "all";

export interface LongRunTrend {
  earlier: LongRunHalf;
  later: LongRunHalf;
  /** Date of the run that an odd count leaves out of both halves, else null. */
  middleDate: string | null;
  /** `later` minus `earlier`. */
  changeKm: number;
  /** `later` against `earlier`, %; null when a half has no efficiency. */
  efficiencyChangePct: number | null;
  /** `later` minus `earlier`, percentage points; null when a half has no drift. */
  driftChangePts: number | null;
  temperatureBasis: TemperatureBasis;
  /** `note` is null too when there is no efficiency or drift for it to explain. */
  weather: Pick<TemperatureComparison, "changeC" | "notCompared" | "note">;
}

/**
 * The comparable long runs ({@link isComparable}) in an earlier and a later
 * half; an odd count leaves `middle` out of both. Null with fewer than 2.
 */
export function longRunHalves<A extends TrainingLoadActivity>(
  rows: LongRunRow<A>[],
): {
  earlier: LongRunRow<A>[];
  later: LongRunRow<A>[];
  middle: LongRunRow<A> | null;
} | null {
  const comparable = rows.filter(isComparable);
  const count = Math.floor(comparable.length / 2);
  if (count === 0) return null;
  return {
    earlier: comparable.slice(0, count),
    later: comparable.slice(-count),
    middle: comparable.length % 2 === 1 ? comparable[count]! : null,
  };
}

/**
 * The earlier half of the long runs ({@link longRunHalves}) against the
 * later half. `drift` is each run's decoupling, %, by activity id.
 *
 * The temperatures come only from the runs behind the change they may
 * explain: those with a drift when drift is compared, since it is there only
 * when asked for, else those with an efficiency. Another run's heat would
 * explain a figure it is not in.
 */
export function longRunTrend(
  rows: Rows,
  drift: ReadonlyMap<string, number | null> = new Map(),
): LongRunTrend | null {
  const halves = longRunHalves(rows);
  if (!halves) return null;
  const earlier = half(halves.earlier, drift);
  const later = half(halves.later, drift);
  const efChange =
    earlier.efficiency && later.efficiency
      ? efficiencyChangePct(earlier.efficiency, later.efficiency)
      : null;
  const driftChange =
    earlier.driftPct !== null && later.driftPct !== null
      ? round(later.driftPct - earlier.driftPct, 1)
      : null;
  const temperatureBasis: TemperatureBasis =
    driftChange !== null ? "drift" : efChange !== null ? "efficiency" : "all";
  const readings = (side: Rows) =>
    side
      .filter(
        (r) =>
          temperatureBasis === "all" ||
          (temperatureBasis === "drift" ? drift.get(r.id) : r.efficiency) !=
            null,
      )
      .map((r) => r.temperature);
  const { changeC, notCompared, note, ...temperatures } = compareTemperatures(
    readings(halves.earlier),
    readings(halves.later),
  );
  return {
    earlier: { ...earlier, temperature: temperatures.earlier },
    later: { ...later, temperature: temperatures.later },
    middleDate: halves.middle?.date ?? null,
    changeKm: round(later.km - earlier.km, 2),
    efficiencyChangePct: efChange,
    driftChangePts: driftChange,
    temperatureBasis,
    weather: {
      changeC,
      notCompared,
      note: temperatureBasis === "all" ? null : note,
    },
  };
}

function half(
  rows: Rows,
  drift: ReadonlyMap<string, number | null>,
): Omit<LongRunHalf, "temperature"> {
  const mean = (values: number[]) =>
    values.reduce((sum, v) => sum + v, 0) / values.length;
  const drifts = rows.flatMap((r) => drift.get(r.id) ?? []);
  return {
    runs: rows.length,
    fromDate: rows[0]!.date,
    toDate: rows[rows.length - 1]!.date,
    km: round(mean(rows.map((r) => r.km)), 2),
    efficiency: pooledEfficiency(
      rows.flatMap(({ efficiency, temperature: { seconds } }) =>
        efficiency === null
          ? []
          : [
              {
                efRuns: 1,
                efWeighted: efficiency * seconds,
                efSeconds: seconds,
              },
            ],
      ),
    ),
    driftPct: drifts.length > 0 ? round(mean(drifts), 1) : null,
    driftRuns: drifts.length,
  };
}

/**
 * The one source the rows' temperatures are listed from: the source the
 * halves were compared on, else the one most long runs have.
 */
export function longRunTemperatureSource(
  rows: Rows,
  trend: LongRunTrend | null,
): TemperatureSource | null {
  if (trend && trend.weather.changeC !== null)
    return trend.earlier.temperature!.source;
  return mostCommonTemperatureSource(rows.map((r) => r.temperature));
}

/**
 * At most `limit` runs to read streams for, oldest first. The comparable
 * ones come first, spread evenly when there are more, so both halves of a
 * long block get a drift; then the newest of the others. A rep session is
 * never read: decoupling means nothing there (#582).
 */
export function longRunsToRead<A extends TrainingLoadActivity>(
  rows: LongRunRow<A>[],
  limit: number,
): LongRunRow<A>[] {
  const comparable = rows.filter(isComparable);
  if (comparable.length > limit) {
    const step = (comparable.length - 1) / (limit - 1);
    return Array.from(
      { length: limit },
      (_, i) => comparable[Math.round(i * step)]!,
    );
  }
  const others = rows.filter((r) => !isComparable(r) && !r.repSession);
  const room = limit - comparable.length;
  const chosen = new Set([
    ...comparable,
    ...others.slice(Math.max(0, others.length - room)),
  ]);
  return rows.filter((r) => chosen.has(r));
}
