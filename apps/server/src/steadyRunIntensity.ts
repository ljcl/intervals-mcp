/**
 * The steady runs of a window that were mostly not easy, for
 * `get-training-load` (#697): which run is behind a week with too much time
 * above zone 2. Pure functions over the activity rows that are already read.
 *
 * Nothing in a row says that a run was meant to be easy, so the answer names
 * runs to look at and never calls one wrong.
 */
import { intensitySeconds } from "@intervals-mcp/data";
import { hasIgnoredHr, type IgnoreMarks } from "./activityIgnore";
import { round } from "./formatters";
import { isRepSession } from "./repSession";
import {
  newestZoneCount,
  runZoneSeconds,
  type TrainingLoadActivity,
} from "./trainingLoad";

/**
 * Share of its heart rate time above zone 2, %, past which a run is listed:
 * more time above the easy zones than in them. On a real 12-week window a
 * limit of 20% listed all but the very easiest runs (docs/tools.md).
 */
export const ABOVE_EASY_LIMIT_PCT = 50;
/** Zone times that cover less of the moving time than this do not judge a run. */
const MIN_HR_COVERAGE = 0.5;
/** Runs listed, those with the largest share first. */
export const MAX_LISTED_STEADY_RUNS = 15;
/** Runs a long window still lists when the response has to shrink. */
export const MIN_LISTED_STEADY_RUNS = 5;

type Run = TrainingLoadActivity & IgnoreMarks & { race?: boolean | null };

export interface AboveEasyRun<A extends Run> {
  activity: A;
  /** Share of heart rate time in zones 3 and up, 0-100, one decimal. */
  aboveEasyPct: number;
}

export interface SteadyRunIntensity<A extends Run> {
  /** Steady runs with usable zone times. */
  judged: number;
  /** Those past {@link ABOVE_EASY_LIMIT_PCT}, largest share first. */
  aboveEasy: AboveEasyRun<A>[];
  /** Left out: races and rep sessions, which are meant to be hard. */
  races: number;
  repSessions: number;
  /** Left out: no zone times, or for under half of the run. */
  noZones: number;
  /** Left out, as from the zone split: not the newest run's zone count. */
  otherZoneCount: number;
  /** Left out: the athlete marked the heart rate, or a part, to ignore. */
  ignoredHr: number;
}

export function steadyRunIntensity<A extends Run>(
  runs: A[],
): SteadyRunIntensity<A> {
  const result: SteadyRunIntensity<A> = {
    judged: 0,
    aboveEasy: [],
    races: 0,
    repSessions: 0,
    noZones: 0,
    otherZoneCount: 0,
    ignoredHr: 0,
  };
  const zoneCount = newestZoneCount(runs);
  for (const activity of runs) {
    if (activity.race === true) {
      result.races += 1;
      continue;
    }
    if (isRepSession(activity)) {
      result.repSessions += 1;
      continue;
    }
    if (hasIgnoredHr(activity)) {
      result.ignoredHr += 1;
      continue;
    }
    const zones = runZoneSeconds(activity);
    const covered = zones?.reduce((sum, s) => sum + s, 0) ?? 0;
    if (!zones || covered < MIN_HR_COVERAGE * (activity.moving_time ?? 0)) {
      result.noZones += 1;
      continue;
    }
    if (zones.length !== zoneCount) {
      result.otherZoneCount += 1;
      continue;
    }
    result.judged += 1;
    const { moderate, hard } = intensitySeconds(zones);
    const pct = ((moderate + hard) / covered) * 100;
    if (pct > ABOVE_EASY_LIMIT_PCT) {
      result.aboveEasy.push({ activity, aboveEasyPct: round(pct, 1) });
    }
  }
  result.aboveEasy.sort((a, b) => b.aboveEasyPct - a.aboveEasyPct);
  return result;
}
