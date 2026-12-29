/**
 * Past races against the prediction from the day before each one (#698), for
 * `check-race-predictions`. Pure: the tool reads the runs and the curves.
 *
 * The prediction has no rule of its own here: `predictionSources` and
 * `predictRace` make it, as they do for `get-race-prediction`. Only the
 * curves differ: both end on the day before the race.
 */
import { intensitySeconds } from "@intervals-mcp/data";
import {
  type IntervalsActivity,
  type IntervalsAthletePaceCurves,
} from "./intervalsClient";
import {
  isImpossibleTime,
  MIN_SOURCE_DISTANCE_M,
  type Prediction,
  predictionSources,
  predictRace,
  RACE_DISTANCES,
  RECENT_WINDOW_DAYS,
  RIEGEL_EXPONENT,
  riegelPredict,
} from "./racePrediction";
import { isRepSession } from "./repSession";
import { localDate } from "./runTotals";
import { runZoneSeconds } from "./trainingLoad";
import { addDays, daysBetween } from "./utils/localDate";
import { isPaceActivity } from "./utils/running";

/** Fewer races than this say nothing about how good the predictions are. */
export const MIN_RACES_TO_JUDGE = 3;
/** intervals.icu holds no effort from before this day. */
const HISTORY_START = "2000-01-01";
/** A run that looks like a race is the best of this many days on each side. */
export const CANDIDATE_WINDOW_DAYS = 42;
/** Shorter runs are not offered as a race. */
const CANDIDATE_MIN_M = 4900;
/** A run this long is offered whatever its effort: few run it in training. */
const MARATHON_CANDIDATE_M = RACE_DISTANCES.marathon * 0.97;
/** Share of heart rate time in zones 4 and up that a race has, when known. */
const CANDIDATE_MIN_HARD_SHARE = 0.5;

/** The two curve ids that hold only efforts from before `raceDate`. */
export function curveIdsBefore(raceDate: string): {
  all: string;
  recent: string;
} {
  const dayBefore = addDays(raceDate, -1);
  return {
    all: `r.${HISTORY_START}.${dayBefore}`,
    recent: `r.${addDays(raceDate, -RECENT_WINDOW_DAYS)}.${dayBefore}`,
  };
}

/** A run long enough to predict, with a time and readable data. */
export const canBeJudged = (a: IntervalsActivity): boolean =>
  isPaceActivity(a.type ?? "") &&
  a.source !== "STRAVA" &&
  (a.distance ?? 0) >= MIN_SOURCE_DISTANCE_M &&
  (a.elapsed_time ?? a.moving_time ?? 0) > 0;

/** Start to finish, stops included, as a race is timed. */
export const raceSeconds = (a: IntervalsActivity): number =>
  a.elapsed_time ?? a.moving_time ?? 0;

/** A recorded distance this close to another is taken as the same race. */
const SAME_DISTANCE_SHARE = 0.03;

/**
 * The distance to predict for a race of `meters`. `get-race-prediction` never
 * predicts slower than a recent time at the distance, and finds that time
 * only on the curves' own grid (10000, 21097.5 m), where a watch's 10,070 m
 * never is. So: the standard distance within 3%, which is what the athlete
 * would have asked for, else the nearest grid distance within 3%.
 */
export function predictionDistance(meters: number, grid: number[]): number {
  const nearest = (distances: number[]) => {
    const best = distances.reduce<number | null>(
      (a, b) =>
        a === null || Math.abs(b - meters) < Math.abs(a - meters) ? b : a,
      null,
    );
    return best !== null &&
      Math.abs(best - meters) <= SAME_DISTANCE_SHARE * meters
      ? best
      : null;
  };
  return nearest(Object.values(RACE_DISTANCES)) ?? nearest(grid) ?? meters;
}

export interface PastPrediction {
  /** What `get-race-prediction`'s rules gave for `prediction.distanceMeters`. */
  prediction: Prediction;
  /** That time brought to the distance the race recorded (Riegel), s. */
  seconds: number;
  /** Runs left out as easy, as `get-race-prediction` names them. */
  easyRunsLeftOut: number;
  /** Activities left out for a time faster than world-record level. */
  impossibleLeftOut: number;
}

/**
 * The prediction from the day before a race, for its distance. The race is
 * not in the curves; a curve that still holds an effort of that day or later
 * (a wrong range) must not reach the prediction, so those are dropped too.
 * Null with no earlier effort to predict from.
 */
export function predictBefore(
  race: IntervalsActivity,
  curves: IntervalsAthletePaceCurves,
): PastPrediction | null {
  const raceDate = localDate(race);
  const ids = curveIdsBefore(raceDate);
  const find = (id: string) => curves.list.find((c) => c.id === id);
  const [all, recent] = [find(ids.all), find(ids.recent)];
  if (!all && !recent) {
    throw new Error(
      `intervals.icu did not return the pace curves asked for (${ids.all}, ${ids.recent})`,
    );
  }
  const early = Object.fromEntries(
    Object.entries(curves.activities).filter(
      ([id, a]) =>
        id !== race.id &&
        a.start_date_local != null &&
        a.start_date_local.slice(0, 10) < raceDate,
    ),
  );
  const { efforts, impossible, used, leftOut, slowSideNote } =
    predictionSources(early, all, recent, raceDate);
  const meters = race.distance ?? 0;
  const target = predictionDistance(
    meters,
    efforts.map((e) => e.distanceMeters),
  );
  const prediction = predictRace(used, target, "race", raceDate, {
    efforts,
    leftOut,
    slowSideNote,
  });
  const seconds =
    prediction && riegelPredict(prediction.predictedSeconds, target, meters);
  if (!prediction || !seconds) return null;
  return {
    prediction,
    seconds: Math.round(seconds),
    easyRunsLeftOut: leftOut.length,
    impossibleLeftOut: impossible.length,
  };
}

/** How far the results were from the predictions, over the judged races. */
export interface PredictionRecord {
  races: number;
  /** Mean of the differences, %: above 0, the races were slower. */
  meanPct: number;
  /** Mean size of the differences, %, whatever their direction. */
  meanAbsPct: number;
  slower: number;
  faster: number;
}

/** Null under {@link MIN_RACES_TO_JUDGE} races. */
export function predictionRecord(
  differencesPct: number[],
): PredictionRecord | null {
  const races = differencesPct.length;
  if (races < MIN_RACES_TO_JUDGE) return null;
  const mean = (values: number[]) =>
    values.reduce((sum, v) => sum + v, 0) / races;
  return {
    races,
    meanPct: mean(differencesPct),
    meanAbsPct: mean(differencesPct.map(Math.abs)),
    slower: differencesPct.filter((d) => d > 0).length,
    faster: differencesPct.filter((d) => d < 0).length,
  };
}

const score = (a: IntervalsActivity) =>
  raceSeconds(a) / (a.distance ?? 0) ** RIEGEL_EXPONENT;

function wasHard(a: IntervalsActivity): boolean {
  const zones = runZoneSeconds(a);
  // Unknown, so the pace alone decides.
  if (!zones) return true;
  const { easy, moderate, hard } = intensitySeconds(zones);
  return hard / (easy + moderate + hard) >= CANDIDATE_MIN_HARD_SHARE;
}

/**
 * Runs from `oldest` on that look like a race but are not marked as one,
 * newest first: the fastest for its distance (Riegel) of the 6 weeks before
 * and after it, 5 km or more and hard by heart rate when that is known, and
 * any run of marathon length, which Riegel's formula rates too low. Rep
 * sessions are out, and so are times faster than world-record level. `runs`
 * must reach {@link CANDIDATE_WINDOW_DAYS} before `oldest`. A guess, to ask
 * the athlete about, and never judged: picking each block's best run would
 * make the predictions look too slow.
 */
export function raceCandidates(
  runs: IntervalsActivity[],
  oldest: string,
): IntervalsActivity[] {
  const usable = runs.filter(
    (a) =>
      canBeJudged(a) &&
      (a.distance ?? 0) >= CANDIDATE_MIN_M &&
      !isImpossibleTime({
        distanceMeters: a.distance ?? 0,
        elapsedSeconds: raceSeconds(a),
      }),
  );
  return usable
    .filter((a) => {
      if (localDate(a) < oldest || a.race === true || isRepSession(a))
        return false;
      if ((a.distance ?? 0) >= MARATHON_CANDIDATE_M) return true;
      return (
        wasHard(a) &&
        usable.every(
          (other) =>
            other.id === a.id ||
            Math.abs(daysBetween(localDate(a), localDate(other))) >
              CANDIDATE_WINDOW_DAYS ||
            score(other) >= score(a),
        )
      );
    })
    .sort((a, b) => b.start_date_local.localeCompare(a.start_date_local));
}
