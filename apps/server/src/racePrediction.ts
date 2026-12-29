/**
 * Equivalent-performance and goal-pace math for `get-race-prediction`.
 * Pure functions over recorded best efforts, unit-tested next to
 * `fitnessTrend.ts`.
 *
 * The model is Riegel's: `T2 = T1 × (D2/D1)^1.06`. One best effort per run
 * is extrapolated to the target distance, then combined into one consensus
 * time weighted by how recent the effort is, how far it has to be
 * extrapolated, and whether it was a race — a 10K from last month says far
 * more about half-marathon fitness than a 1-mile PR from two years ago.
 * Easy runs are left out first, and a time run at the distance in the last 90
 * days caps the prediction.
 *
 * Riegel is an extrapolation, not a measurement, so the honest part of the
 * output is the spread and the confidence gate: the caller is told which
 * effort drives the estimate, how much the individual estimates disagree, and
 * why the prediction is or is not trustworthy.
 */

import { round } from "./formatters";
import { type IntervalsAthletePaceCurves } from "./intervalsClient";
import { daysBetween, isValidCalendarDate } from "./utils/localDate";
import { paceFromDistanceTime } from "./utils/running";

/** Riegel's fatigue exponent. 1.06 is the value from the original paper. */
export const RIEGEL_EXPONENT = 1.06;

/**
 * Efforts shorter than this are excluded as prediction sources. Riegel's fit
 * covers roughly 3:30 to 4 hours of running; extrapolating a marathon from a
 * 400m repeat is arithmetic, not evidence.
 */
export const MIN_SOURCE_DISTANCE_M = 1500;

/** Recency weight halves every this many days. */
export const RECENCY_HALF_LIFE_DAYS = 90;

/** Floor on the recency weight so a lone stale effort still predicts. */
const MIN_RECENCY_WEIGHT = 0.05;

/**
 * Scale for the extrapolation weight, `exp(-|ln(target/source)| / scale)`.
 * At 1.0 a same-distance source weighs 1.0, 10K→half ≈ 0.47, 5K→marathon
 * ≈ 0.12 — steep enough that a nearby effort dominates without silencing the
 * others.
 */
const EXTRAPOLATION_SCALE = 1.0;

/**
 * Weight multiplier for an activity intervals.icu marks as a race. A race is
 * a maximal effort; a training run's best segment usually is not, so it
 * predicts slower than the athlete can race. Doubling is the same boost as
 * being one recency half-life newer: a recent race leads, and training runs
 * still count.
 */
export const RACE_WEIGHT = 2;

/** An effort in the last this-many days counts as a current-form sample. */
export const RECENT_WINDOW_DAYS = 90;

/**
 * A run is left out as easy when its Riegel score is worse than the best
 * recent one by more than this ratio (#578). Tuned on invented efforts, not a
 * sourced value: easy pace beside a hard 5 km scores 15 to 30% worse, and two
 * hard efforts at nearby distances rarely differ by 10%.
 */
const EASY_SCORE_RATIO = 1.1;

/**
 * The steepest fade with distance still read as a hard effort. An athlete
 * weak at endurance slows more than Riegel's 1.06 allows, so a longer run
 * gets the wider of this and {@link EASY_SCORE_RATIO}: 15% for a half
 * marathon beside a 5 km, 24% for a marathon. Tuned like the ratio.
 */
const WEAK_ENDURANCE_EXPONENT = 1.16;

/**
 * Under this training load per hour a run was easy. intervals.icu's load is
 * 100 for an hour at threshold and grows with the square of the intensity,
 * so 65 is about 80% of threshold. There is no opposite limit: with a
 * threshold set low, or an athlete whose heart rate runs high, easy long runs
 * score as high as hard ones, so a high load never proves a hard effort.
 */
const EASY_LOAD_PER_HOUR = 65;

/** With an easy load, a run this much worse than the best one was easy. */
const EASY_LOAD_SCORE_RATIO = 1.05;

/** A run's load describes an effort only when the effort is this much of it. */
const LOAD_COVERS_SHARE = 0.8;

/**
 * World-record level, as a time for 5 km: the men's records from 1500 m to the
 * marathon all come to about this by Riegel's formula. A faster effort is a
 * GPS error. Nothing slower is judged: a hard 5 km really can be 1.5 times
 * better than an athlete's easy runs, so other runs are no test of it.
 */
const RECORD_5K_SECONDS = 755;

/** Default first-half/second-half offset for the negative-split variant. */
export const NEGATIVE_SPLIT_PCT = 0.01;

/**
 * Standard distances in metres, the one table get-best-efforts and
 * get-race-prediction both pick from. The labels are the input naming scheme
 * (lowercase, explicit units); the dispatcher's enum matching still accepts
 * "5K" or "Half Marathon". Each is a point on intervals.icu's pace-curve
 * distance grid (1609.34 m and 16093.4 m included, verified 2026-11-10). The
 * pool distances (50m to 1500m) are for swim bests; races never pick them.
 */
const STANDARD_DISTANCES_M = {
  "50m": 50,
  "100m": 100,
  "200m": 200,
  "400m": 400,
  "800m": 800,
  "1500m": 1500,
  "1km": 1000,
  "1 mile": 1609.34,
  "3km": 3000,
  "5km": 5000,
  "10km": 10000,
  "15km": 15000,
  "10 mile": 16093.4,
  "half marathon": 21097.5,
  marathon: 42195,
  "50km": 50000,
} as const;

type StandardDistances = typeof STANDARD_DISTANCES_M;

/** The named subset of {@link STANDARD_DISTANCES_M}, in the order given. */
export function pickDistances<const K extends keyof StandardDistances>(
  names: readonly K[],
): { [P in K]: StandardDistances[P] } {
  return Object.fromEntries(names.map((n) => [n, STANDARD_DISTANCES_M[n]])) as {
    [P in K]: StandardDistances[P];
  };
}

/** Named race distances the tool can predict and split. */
export const RACE_DISTANCES = pickDistances([
  "5km",
  "10km",
  "15km",
  "10 mile",
  "half marathon",
  "marathon",
  "50km",
]);

export type RaceDistanceName = keyof typeof RACE_DISTANCES;

/** Distances always present in the equivalent-performance table. */
export const STANDARD_TARGETS: RaceDistanceName[] = [
  "5km",
  "10km",
  "half marathon",
  "marathon",
];

/** One recorded best effort, normalised out of intervals.icu's pace curves. */
export interface SourceEffort {
  /** A label for the effort, e.g. "5000 m" or a curve activity's name. */
  name: string;
  distanceMeters: number;
  elapsedSeconds: number;
  /** Local calendar date (YYYY-MM-DD) the effort was run. */
  date: string;
  activityId: string;
  activityName: string;
  /** True when intervals.icu marks the activity as a race. */
  race?: boolean;
  /**
   * The longest effort the same activity recorded, metres. Set by
   * {@link selectSourceEfforts}, which keeps one point per activity: a long
   * run can be represented by a faster 27 km segment although it went 42 km,
   * and the confidence grade must measure a stretch against the 42 km.
   */
  longestMeters?: number;
  /** The whole activity's training load per moving hour, when it has one. */
  loadPerHour?: number;
  /** The whole activity's moving time, seconds. */
  activitySeconds?: number;
}

/** A source effort extrapolated to one target distance. */
export interface Contribution {
  source: SourceEffort;
  /** Riegel time at the target distance, seconds. */
  predictedSeconds: number;
  /** Age of the source in days, relative to the prediction's reference date. */
  ageDays: number;
  recencyWeight: number;
  extrapolationWeight: number;
  /** {@link RACE_WEIGHT} for a race, else 1. */
  raceWeight: number;
  /** recencyWeight × extrapolationWeight × raceWeight. */
  weight: number;
}

export type Confidence = "high" | "medium" | "low";

export interface Prediction {
  label: string;
  distanceMeters: number;
  predictedSeconds: number;
  paceSecPerKm: number;
  confidence: Confidence;
  /** Plain-English reasons the confidence is what it is. */
  confidenceNotes: string[];
  /**
   * The effort driving the estimate: the highest-weighted contribution, or
   * the recent time at this distance when that sets the prediction.
   */
  primary: Contribution;
  /** Every contribution, highest weight first. */
  contributions: Contribution[];
  /** Disagreement across contributions; null when there is only one. */
  spread: {
    fastestSeconds: number;
    slowestSeconds: number;
    rangeSeconds: number;
    /** Range as a share of the consensus time. */
    rangePct: number;
  } | null;
}

export type SplitUnit = "km";

export interface Split {
  /** 1-based split number. */
  index: number;
  /** Cumulative distance at the end of this split, metres. */
  cumulativeMeters: number;
  /** Length of this split, metres — the last one may be partial. */
  segmentMeters: number;
  splitSeconds: number;
  cumulativeSeconds: number;
  /** Pace over this split, seconds per full km or per full mile. */
  paceSecPerUnit: number;
}

export interface SplitPlan {
  unit: SplitUnit;
  /** 0 for even pacing; 0.01 means first half 1% slower, second 1% faster. */
  negativeSplitPct: number;
  totalSeconds: number;
  splits: Split[];
}

/**
 * Riegel's equivalent time at `targetMeters` for an effort of
 * `sourceSeconds` over `sourceMeters`. Returns null for a degenerate source.
 */
export function riegelPredict(
  sourceSeconds: number,
  sourceMeters: number,
  targetMeters: number,
  exponent: number = RIEGEL_EXPONENT,
): number | null {
  if (
    !(sourceSeconds > 0) ||
    !(sourceMeters > 0) ||
    !(targetMeters > 0) ||
    !Number.isFinite(sourceSeconds) ||
    !Number.isFinite(sourceMeters) ||
    !Number.isFinite(targetMeters)
  ) {
    return null;
  }
  return sourceSeconds * (targetMeters / sourceMeters) ** exponent;
}

/**
 * An effort's time scaled to a common distance by Riegel's formula, up to a
 * constant factor: lower is the stronger performance, whatever the distance.
 */
function riegelScore(
  effort: Pick<SourceEffort, "distanceMeters" | "elapsedSeconds">,
): number {
  return effort.elapsedSeconds / effort.distanceMeters ** RIEGEL_EXPONENT;
}

/**
 * Reduce a pile of recorded efforts to the candidates worth predicting from.
 *
 * Per distance this keeps at most two: the fastest effort ever recorded, and
 * the fastest of the last `RECENT_WINDOW_DAYS` if that is a different run.
 * Keeping both is what stops a two-year-old PR speaking for current fitness
 * on its own while still letting it contribute — the recency weight decides
 * how loudly each one speaks.
 *
 * Then one effort per activity: the one with the best Riegel score. A pace
 * curve holds each run's best time at every distance it covered, so one
 * marathon-length run holds 40 points. They are sub-segments of one run, not
 * 40 independent efforts: kept apart, they swamp the consensus and fake the
 * cross-checks the confidence grade relies on. Each kept effort records the
 * longest distance its activity covered (`longestMeters`).
 *
 * Efforts under `MIN_SOURCE_DISTANCE_M` are dropped: outside Riegel's range.
 */
export function selectSourceEfforts(
  efforts: readonly SourceEffort[],
  referenceDate: string,
  options: { minDistanceMeters?: number; recentWindowDays?: number } = {},
): SourceEffort[] {
  const minDistance = options.minDistanceMeters ?? MIN_SOURCE_DISTANCE_M;
  const recentWindow = options.recentWindowDays ?? RECENT_WINDOW_DAYS;

  const usable = efforts.filter(
    (effort) =>
      effort.distanceMeters >= minDistance &&
      effort.elapsedSeconds > 0 &&
      Number.isFinite(effort.distanceMeters),
  );

  // Bucket by rounded distance so "10K" efforts recorded as 10000 and 10000.1
  // do not become two separate distances.
  const buckets = new Map<number, SourceEffort[]>();
  for (const effort of usable) {
    const key = Math.round(effort.distanceMeters);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(effort);
    else buckets.set(key, [effort]);
  }

  const selected: SourceEffort[] = [];
  for (const bucket of buckets.values()) {
    const byTime = [...bucket].sort(
      (a, b) => a.elapsedSeconds - b.elapsedSeconds,
    );
    const fastest = byTime[0];
    if (!fastest) continue;
    selected.push(fastest);

    const fastestRecent = byTime.find(
      (effort) =>
        effort !== fastest &&
        daysBetween(effort.date, referenceDate) <= recentWindow,
    );
    // Only when the outright best is itself stale — otherwise the recent
    // candidate is the same run, or slower and more recent by a margin the
    // recency weight would already have applied to the faster one.
    if (
      fastestRecent &&
      daysBetween(fastest.date, referenceDate) > recentWindow
    ) {
      selected.push(fastestRecent);
    }
  }

  const longest = new Map<string, number>();
  for (const effort of usable) {
    longest.set(
      effort.activityId,
      Math.max(longest.get(effort.activityId) ?? 0, effort.distanceMeters),
    );
  }
  const bestPerActivity = new Map<string, SourceEffort>();
  for (const effort of selected) {
    const current = bestPerActivity.get(effort.activityId);
    if (!current || riegelScore(effort) < riegelScore(current)) {
      bestPerActivity.set(effort.activityId, effort);
    }
  }

  return [...bestPerActivity.values()]
    .map((effort) => ({
      ...effort,
      longestMeters: longest.get(effort.activityId) ?? effort.distanceMeters,
    }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
}

/** True for a time faster than world-record level for its distance (Riegel). */
export function isImpossibleTime(
  effort: Pick<SourceEffort, "distanceMeters" | "elapsedSeconds">,
): boolean {
  return riegelScore(effort) < RECORD_5K_SECONDS / 5000 ** RIEGEL_EXPONENT;
}

/**
 * Takes out every activity with an effort faster than world-record level. As
 * the best effort, one such GPS error would make every real run look easy. The
 * whole activity goes, since its other times come from the same track.
 */
export function dropImpossibleEfforts(efforts: readonly SourceEffort[]): {
  efforts: SourceEffort[];
  /** The fastest impossible effort of each activity taken out. */
  impossible: SourceEffort[];
} {
  const worst = new Map<string, SourceEffort>();
  for (const effort of efforts) {
    if (
      effort.distanceMeters < MIN_SOURCE_DISTANCE_M ||
      effort.elapsedSeconds <= 0 ||
      !isImpossibleTime(effort)
    )
      continue;
    const current = worst.get(effort.activityId);
    if (!current || riegelScore(effort) < riegelScore(current)) {
      worst.set(effort.activityId, effort);
    }
  }
  return {
    efforts: efforts.filter((effort) => !worst.has(effort.activityId)),
    impossible: [...worst.values()],
  };
}

/** What {@link leaveOutEasyRuns} decided about a set of sources. */
export interface JudgedSources {
  /** The sources to predict from. */
  used: SourceEffort[];
  /** Runs too slow to say anything about race fitness, newest first. */
  leftOut: SourceEffort[];
  /** The best recent effort, which the others were judged against. */
  reference: SourceEffort | null;
  /** Set when the recent efforts themselves look easy. */
  slowSideNote: string | null;
  /** The best older effort, null when there is none or it looks easy itself. */
  olderBest: SourceEffort | null;
}

/** The load per hour, when the effort is most of the activity it is from. */
function effortLoad(effort: SourceEffort): number | null {
  const { loadPerHour, activitySeconds, elapsedSeconds } = effort;
  if (loadPerHour === undefined) return null;
  const covers =
    activitySeconds === undefined ||
    elapsedSeconds >= LOAD_COVERS_SHARE * activitySeconds;
  return covers ? loadPerHour : null;
}

const hasEasyLoad = (effort: SourceEffort): boolean => {
  const load = effortLoad(effort);
  return load !== null && load < EASY_LOAD_PER_HOUR;
};

/** True when `effort` is too slow beside `reference` to have been hard. */
function looksEasyBeside(
  effort: SourceEffort,
  reference: SourceEffort,
): boolean {
  const ratio = riegelScore(effort) / riegelScore(reference);
  // Pace alone cannot tell a weak long effort from a brisk easy run. An easy
  // load can, when the activity has one.
  if (hasEasyLoad(effort)) return ratio > EASY_LOAD_SCORE_RATIO;
  const fade =
    (effort.distanceMeters / reference.distanceMeters) **
    (WEAK_ENDURANCE_EXPONENT - RIEGEL_EXPONENT);
  return ratio > Math.max(EASY_SCORE_RATIO, fade);
}

const strongest = (efforts: readonly SourceEffort[]): SourceEffort | null =>
  efforts.reduce<SourceEffort | null>(
    (best, effort) =>
      best === null || riegelScore(effort) < riegelScore(best) ? effort : best,
    null,
  );

/**
 * Take the easy runs out of the sources. An easy run shows that the athlete
 * can run at least that fast; averaged in as if raced, a few easy long runs
 * predicted a 5 km minutes slower than one run last week (#578).
 *
 * A run is judged against the best effort of the last `RECENT_WINDOW_DAYS`,
 * never against an older one: a PR from two years ago would make all current
 * running look easy. After a layoff longer than that, the window ends at the
 * newest run instead. A race is never left out.
 *
 * The best recent effort always stays, so there is always something to
 * predict from. When it looks easy itself, `slowSideNote` says so.
 */
export function leaveOutEasyRuns(
  sources: readonly SourceEffort[],
  referenceDate: string,
): JudgedSources {
  const age = (effort: SourceEffort) => daysBetween(effort.date, referenceDate);
  const newestAge = Math.min(...sources.map(age));
  const laidOff = newestAge > RECENT_WINDOW_DAYS;
  const maxAge = RECENT_WINDOW_DAYS + (laidOff ? newestAge : 0);
  const isRecent = (effort: SourceEffort) => age(effort) <= maxAge;

  const recent = sources.filter(isRecent);
  const reference = strongest(recent);
  if (!reference) {
    return {
      used: [],
      leftOut: [],
      reference: null,
      slowSideNote: null,
      olderBest: null,
    };
  }

  const isEasy = (effort: SourceEffort) =>
    effort.race !== true && looksEasyBeside(effort, reference);
  const used = sources.filter((effort) => !isEasy(effort));
  const leftOut = sources
    .filter(isEasy)
    .sort((a, b) => b.date.localeCompare(a.date));

  let slowSideNote: string | null = null;
  const older = strongest(used.filter((effort) => !isRecent(effort)));
  // After a layoff the stale-effort note already covers the doubt.
  if (!laidOff && !recent.some((effort) => effort.race === true)) {
    const allEasy = recent.every(
      (effort) => effortLoad(effort) === null || hasEasyLoad(effort),
    );
    if (hasEasyLoad(reference) && allEasy) {
      slowSideNote = `By training load, your best run of the last ${RECENT_WINDOW_DAYS} days was an easy one, so this is a slow-side estimate.`;
    } else if (older && looksEasyBeside(reference, older)) {
      const pct = (riegelScore(reference) / riegelScore(older) - 1) * 100;
      slowSideNote = `Your best run of the last ${RECENT_WINDOW_DAYS} days is ${Math.round(pct)}% slower than your best from ${older.date}, allowing for distance. If you have only run easy since, this is a slow-side estimate.`;
    }
  }

  return {
    used,
    leftOut,
    reference,
    slowSideNote,
    olderBest: older && !hasEasyLoad(older) ? older : null,
  };
}

/** Weight halving every `RECENCY_HALF_LIFE_DAYS`, floored so nothing vanishes. */
export function recencyWeight(
  ageDays: number,
  halfLifeDays: number = RECENCY_HALF_LIFE_DAYS,
): number {
  const age = Math.max(0, ageDays);
  return Math.max(MIN_RECENCY_WEIGHT, 0.5 ** (age / halfLifeDays));
}

/** Weight falling off with the log-distance gap being extrapolated across. */
export function extrapolationWeight(
  sourceMeters: number,
  targetMeters: number,
): number {
  if (!(sourceMeters > 0) || !(targetMeters > 0)) return 0;
  return Math.exp(
    -Math.abs(Math.log(targetMeters / sourceMeters)) / EXTRAPOLATION_SCALE,
  );
}

/**
 * Grade the prediction. Starts optimistic and demotes on each way the
 * estimate can be wrong: extrapolating well past anything actually run,
 * stale evidence, a single source, or sources that disagree with each other.
 *
 * Sources are counted by activity, not by contribution: points from one run
 * are not independent evidence, so they can neither pass the single-source
 * check nor agree with each other.
 *
 * `leftOut` runs are not evidence of race fitness, so a distance only they
 * covered counts as extrapolated, but the notes still say how far they went.
 */
export function gradeConfidence(
  contributions: readonly Contribution[],
  targetMeters: number,
  consensusSeconds: number,
  context: {
    /** The contribution driving the estimate; the heaviest one if not set. */
    primary?: Contribution;
    leftOut?: readonly SourceEffort[];
    slowSideNote?: string | null;
  } = {},
): { confidence: Confidence; notes: string[] } {
  const notes: string[] = [];
  if (contributions.length === 0) {
    return { confidence: "low", notes: ["No usable efforts to predict from."] };
  }

  let confidence: Confidence = "high";
  const demoteTo = (level: Confidence) => {
    if (level === "low") confidence = "low";
    else if (confidence === "high") confidence = "medium";
  };

  const activityCount = new Set(contributions.map((c) => c.source.activityId))
    .size;

  const covered = (source: SourceEffort) =>
    source.longestMeters ?? source.distanceMeters;
  const km = (meters: number) => `${round(meters / 1000, 1)} km`;
  const leftOut = context.leftOut ?? [];
  const longestSource = Math.max(
    ...contributions.map((c) => covered(c.source)),
  );
  const longestLeftOut = Math.max(0, ...leftOut.map(covered));
  const stretch = targetMeters / longestSource;
  const beyond =
    longestLeftOut > longestSource
      ? `beyond your longest effort counted as hard (${km(longestSource)}); your longest run (${km(longestLeftOut)}) was left out as easy`
      : `beyond your longest recorded effort (${km(longestSource)})`;
  if (stretch > 2) {
    demoteTo("low");
    notes.push(
      `Extrapolated ${stretch.toFixed(1)}× ${beyond}: Riegel over-predicts across gaps this wide.`,
    );
  } else if (stretch > 1.3) {
    demoteTo("medium");
    notes.push(`Extrapolated ${stretch.toFixed(1)}× ${beyond}.`);
  }

  const shortestSource = Math.min(
    ...contributions.map((c) => c.source.distanceMeters),
  );
  if (shortestSource / targetMeters > 2) {
    demoteTo("medium");
    notes.push(
      `No hard effort near this distance: the shortest one used is ${km(shortestSource)}.`,
    );
  }

  const primary = context.primary ?? contributions[0]!;
  if (primary.ageDays > 180) {
    demoteTo("low");
    notes.push(
      `The effort driving this estimate is ${primary.ageDays} days old: it reflects fitness from ${primary.source.date}, not today.`,
    );
  } else if (primary.ageDays > RECENT_WINDOW_DAYS) {
    demoteTo("medium");
    notes.push(
      `The effort driving this estimate is ${primary.ageDays} days old.`,
    );
  }

  if (activityCount === 1) {
    demoteTo("medium");
    notes.push(
      "Only one usable effort, so there is nothing to cross-check it against.",
    );
  }

  if (activityCount > 1 && consensusSeconds > 0) {
    const times = contributions.map((c) => c.predictedSeconds);
    const rangePct =
      ((Math.max(...times) - Math.min(...times)) / consensusSeconds) * 100;
    if (rangePct > 25) {
      demoteTo("low");
      notes.push(
        `Your efforts disagree by ${Math.round(rangePct)}% at this distance: speed and endurance are out of step, so the consensus hides a real range.`,
      );
    } else if (rangePct > 12) {
      demoteTo("medium");
      notes.push(
        `Your efforts disagree by ${Math.round(rangePct)}% at this distance.`,
      );
    }
  }

  if (context.slowSideNote) {
    demoteTo("medium");
    notes.push(context.slowSideNote);
  }

  if (notes.length === 0) {
    notes.push(
      "Recent efforts at nearby distances agree, so this is a well-supported estimate.",
    );
  }

  return { confidence, notes };
}

/**
 * The fastest time run at `targetMeters` in the last `RECENT_WINDOW_DAYS`.
 * Takes the raw curve efforts: `selectSourceEfforts` keeps one point per run,
 * and a run's best point is often at another distance.
 */
function recentTimeAt(
  efforts: readonly SourceEffort[],
  targetMeters: number,
  referenceDate: string,
): SourceEffort | null {
  return strongest(
    efforts.filter(
      (effort) =>
        Math.round(effort.distanceMeters) === Math.round(targetMeters) &&
        effort.elapsedSeconds > 0 &&
        daysBetween(effort.date, referenceDate) <= RECENT_WINDOW_DAYS,
    ),
  );
}

/**
 * Predict `targetMeters` from the selected sources. Returns null when no
 * source can produce a finite estimate.
 *
 * With `context.efforts`, the raw curve efforts, the prediction is never
 * slower than a time run at that distance in the last `RECENT_WINDOW_DAYS`.
 * When that time sets the prediction, it is the primary source too.
 */
export function predictRace(
  sources: readonly SourceEffort[],
  targetMeters: number,
  label: string,
  referenceDate: string,
  context: {
    efforts?: readonly SourceEffort[];
    leftOut?: readonly SourceEffort[];
    slowSideNote?: string | null;
  } = {},
): Prediction | null {
  const contribute = (source: SourceEffort): Contribution | null => {
    const predictedSeconds = riegelPredict(
      source.elapsedSeconds,
      source.distanceMeters,
      targetMeters,
    );
    if (predictedSeconds === null) return null;

    const ageDays = Math.max(0, daysBetween(source.date, referenceDate));
    const recency = recencyWeight(ageDays);
    const extrapolation = extrapolationWeight(
      source.distanceMeters,
      targetMeters,
    );
    const race = source.race === true ? RACE_WEIGHT : 1;
    return {
      source,
      predictedSeconds: Math.round(predictedSeconds),
      ageDays,
      recencyWeight: Math.round(recency * 1000) / 1000,
      extrapolationWeight: Math.round(extrapolation * 1000) / 1000,
      raceWeight: race,
      weight: Math.round(recency * extrapolation * race * 1000) / 1000,
    };
  };

  const contributions = sources.map(contribute).filter((c) => c !== null);
  if (contributions.length === 0) return null;

  contributions.sort((a, b) => b.weight - a.weight);

  const totalWeight = contributions.reduce((sum, c) => sum + c.weight, 0);
  // Every weight can round to zero for an ancient, wildly-extrapolated
  // source; fall back to an unweighted mean rather than dividing by zero.
  const consensus =
    totalWeight > 0
      ? contributions.reduce(
          (sum, c) => sum + c.predictedSeconds * c.weight,
          0,
        ) / totalWeight
      : contributions.reduce((sum, c) => sum + c.predictedSeconds, 0) /
        contributions.length;

  const averaged = Math.round(consensus);
  const floor = recentTimeAt(
    context.efforts ?? [],
    targetMeters,
    referenceDate,
  );
  const held =
    floor && floor.elapsedSeconds < averaged ? contribute(floor) : null;
  const predictedSeconds = held ? held.predictedSeconds : averaged;
  const primary = held ?? contributions[0]!;
  const times = contributions.map((c) => c.predictedSeconds);
  const fastestSeconds = Math.min(...times);
  const slowestSeconds = Math.max(...times);

  const { confidence, notes } = gradeConfidence(
    contributions,
    targetMeters,
    predictedSeconds,
    { ...context, primary },
  );
  if (held) {
    const leftOutIds = new Set(context.leftOut?.map((e) => e.activityId));
    notes.unshift(
      `You ran this distance in ${formatRaceTime(predictedSeconds)} on ${held.source.date}. Your efforts average out slower, so the prediction is that time.${leftOutIds.has(held.source.activityId) ? " That run was left out of the average as easy." : ""}`,
    );
  }

  return {
    label,
    distanceMeters: targetMeters,
    predictedSeconds,
    paceSecPerKm: Math.round((predictedSeconds / targetMeters) * 1000),
    confidence,
    confidenceNotes: notes,
    primary,
    contributions,
    spread:
      contributions.length > 1
        ? {
            fastestSeconds,
            slowestSeconds,
            rangeSeconds: slowestSeconds - fastestSeconds,
            rangePct:
              predictedSeconds > 0
                ? round(
                    ((slowestSeconds - fastestSeconds) / predictedSeconds) *
                      100,
                  )
                : 0,
          }
        : null,
  };
}

/**
 * Cumulative time at `meters` into a race run to `plan`.
 *
 * The negative-split variant runs the first half at `basePace × (1 + pct)`
 * and the second at `basePace × (1 - pct)`, which preserves the total exactly
 * and stays correct for a split that straddles halfway.
 */
function cumulativeSecondsAt(
  meters: number,
  totalSeconds: number,
  distanceMeters: number,
  negativeSplitPct: number,
): number {
  const basePace = totalSeconds / distanceMeters;
  const half = distanceMeters / 2;
  if (meters <= half) {
    return meters * basePace * (1 + negativeSplitPct);
  }
  return (
    half * basePace * (1 + negativeSplitPct) +
    (meters - half) * basePace * (1 - negativeSplitPct)
  );
}

/**
 * Per-km split table for a target time. The final split is the partial
 * remainder (a marathon ends with 195 m), and its pace is stated per full km
 * so it stays comparable with the rows above it.
 */
export function buildSplits(
  totalSeconds: number,
  distanceMeters: number,
  unit: SplitUnit = "km",
  negativeSplitPct = 0,
  /**
   * Share (0-1) of the total time spent by a distance, for a pace that
   * follows the course (`raceCourse.ts`); default even or negative pacing.
   */
  shareAt?: (meters: number) => number,
): SplitPlan {
  const unitMeters = 1000;
  const splits: Split[] = [];

  if (totalSeconds > 0 && distanceMeters > 0) {
    let covered = 0;
    let previousCumulative = 0;
    let index = 0;
    // Guard against a pathological distance producing an unbounded table.
    while (covered < distanceMeters - 0.5 && index < 200) {
      index += 1;
      const cumulativeMeters = Math.min(covered + unitMeters, distanceMeters);
      const segmentMeters = cumulativeMeters - covered;
      const cumulativeSeconds = shareAt
        ? totalSeconds * shareAt(cumulativeMeters)
        : cumulativeSecondsAt(
            cumulativeMeters,
            totalSeconds,
            distanceMeters,
            negativeSplitPct,
          );
      const splitSeconds = cumulativeSeconds - previousCumulative;
      splits.push({
        index,
        cumulativeMeters: Math.round(cumulativeMeters * 10) / 10,
        segmentMeters: Math.round(segmentMeters * 10) / 10,
        splitSeconds: Math.round(splitSeconds * 10) / 10,
        cumulativeSeconds: Math.round(cumulativeSeconds * 10) / 10,
        paceSecPerUnit:
          segmentMeters > 0
            ? Math.round((splitSeconds / segmentMeters) * unitMeters)
            : 0,
      });
      covered = cumulativeMeters;
      previousCumulative = cumulativeSeconds;
    }
  }

  return {
    unit,
    negativeSplitPct,
    totalSeconds: Math.round(totalSeconds),
    splits,
  };
}

/**
 * Parse a goal time written the way runners write it: "1:45:00", "45:30",
 * "1h45m", or a bare number of seconds. Returns null if it is not a time,
 * or is a zero time ("0:00", "0h"), which no race has.
 */
export function parseGoalTime(input: string): number | null {
  const trimmed = input.trim().toLowerCase();
  if (trimmed === "") return null;

  // Without an hours part the minutes may run past 59: "75:30" is a
  // 1:15:30 half marathon written as MM:SS (#226).
  const hms = trimmed.match(/^(?:(\d+):)?(\d+):(\d{1,2})$/);
  if (hms) {
    const hasHours = hms[1] !== undefined;
    const hours = hasHours ? Number(hms[1]) : 0;
    const minutes = Number(hms[2]);
    const seconds = Number(hms[3]);
    if (hasHours && (hms[2]!.length > 2 || minutes > 59)) return null;
    if (seconds > 59) return null;
    const total = hours * 3600 + minutes * 60 + seconds;
    return total > 0 ? total : null;
  }

  const human = trimmed.match(
    /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?$/,
  );
  if (human && (human[1] || human[2] || human[3])) {
    const total =
      Number(human[1] ?? 0) * 3600 +
      Number(human[2] ?? 0) * 60 +
      Number(human[3] ?? 0);
    return total > 0 ? total : null;
  }

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return seconds > 0 ? Math.round(seconds) : null;
  }

  return null;
}

/** Faster than this per km (beyond world-record pace) cannot be a runner's M:SS. */
export const MIN_PLAUSIBLE_GOAL_PACE_SEC_PER_KM = 150;

/**
 * `parseGoalTime` for a known race distance. A two-part time is M:SS, unless
 * that reading is faster than world-record pace: "1:45" for a half marathon
 * is then 1h45, not 1m45s (#301). `readAsHmm` lets the caller say so. A
 * distance of 0 (none known) never reinterprets.
 */
export function parseGoalTimeForDistance(
  input: string,
  distanceMeters: number,
): { seconds: number; readAsHmm: boolean } | null {
  const seconds = parseGoalTime(input);
  if (seconds === null) return null;
  const twoPart = input.trim().match(/^(\d+):(\d{1,2})$/);
  if (
    twoPart &&
    distanceMeters > 0 &&
    seconds / (distanceMeters / 1000) < MIN_PLAUSIBLE_GOAL_PACE_SEC_PER_KM
  ) {
    return {
      seconds: Number(twoPart[1]) * 3600 + Number(twoPart[2]) * 60,
      readAsHmm: true,
    };
  }
  return { seconds, readAsHmm: false };
}

/** M:SS or H:MM:SS, always zero-padded — split tables need aligned columns. */
export function formatRaceTime(seconds: number): string {
  const total = Math.round(Math.max(0, seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(secs)}`
    : `${minutes}:${pad(secs)}`;
}

/** Pace (km only) for a race time, via the shared distance/time converter
 * (`paceFromDistanceTime`) rather than its own m/s-and-formatting logic. */
export function racePace(
  seconds: number,
  distanceMeters: number,
): { minPerKm: string } | null {
  const minPerKm = paceFromDistanceTime(distanceMeters, seconds);
  return minPerKm ? { minPerKm } : null;
}

/**
 * intervals.icu's `type: "CS"` critical-speed model off a pace-curve list
 * item's `paceModels`: `criticalSpeed` (m/s) and `dPrime` (m) fit an
 * exponential-decay curve to the athlete's own points, alongside Riegel.
 */
export interface CriticalSpeedModel {
  criticalSpeedMetersPerSec: number;
  dPrimeMeters: number;
  r2: number;
}

/** intervals.icu's stated validity window for the critical-speed model:
 * roughly 3 to 60 minutes of racing. A prediction outside this range is
 * still returned by {@link criticalSpeedPredict}, so the caller flags it
 * rather than hiding it. */
export const CS_MODEL_MIN_SECONDS = 180;
export const CS_MODEL_MAX_SECONDS = 3600;

/** `true` when `seconds` falls inside the critical-speed model's stated
 * validity window ({@link CS_MODEL_MIN_SECONDS}-{@link CS_MODEL_MAX_SECONDS}). */
export function isWithinCriticalSpeedValidity(seconds: number): boolean {
  return seconds >= CS_MODEL_MIN_SECONDS && seconds <= CS_MODEL_MAX_SECONDS;
}

/**
 * Reads the `type: "CS"` model off one pace-curve list item's `paceModels`,
 * or `null` when the item is absent or carries no usable CS fit.
 */
export function criticalSpeedModel(
  item: IntervalsAthletePaceCurves["list"][number] | undefined,
): CriticalSpeedModel | null {
  const model = item?.paceModels?.find((m) => m.type === "CS");
  if (
    !model ||
    model.criticalSpeed == null ||
    model.dPrime == null ||
    model.r2 == null ||
    !(model.criticalSpeed > 0) ||
    !(model.dPrime >= 0)
  ) {
    return null;
  }
  return {
    criticalSpeedMetersPerSec: model.criticalSpeed,
    dPrimeMeters: model.dPrime,
    r2: model.r2,
  };
}

/**
 * intervals.icu's critical-speed prediction at `targetMeters`:
 * `(distance - dPrime) / criticalSpeed`. `null` when the target does not
 * exceed `dPrime` (the model has no positive time there), or the result is
 * not finite.
 */
export function criticalSpeedPredict(
  model: CriticalSpeedModel,
  targetMeters: number,
): number | null {
  if (!(targetMeters > model.dPrimeMeters)) return null;
  const seconds =
    (targetMeters - model.dPrimeMeters) / model.criticalSpeedMetersPerSec;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/** One list item's index-aligned `distance`/`values`/`activity_id` arrays,
 * turned into {@link SourceEffort}s. Points under `minDistanceMeters`, or
 * with no recorded value or owning activity at that index, are skipped, and
 * so are points whose activity is missing from `activities` or has no date:
 * an undated effort read as 0 days old and outranked a dated recent one
 * (#225). */
function sourceEffortsFromCurve(
  item: IntervalsAthletePaceCurves["list"][number] | undefined,
  activities: IntervalsAthletePaceCurves["activities"],
  minDistanceMeters: number,
): SourceEffort[] {
  if (!item) return [];
  const efforts: SourceEffort[] = [];
  for (let i = 0; i < item.distance.length; i += 1) {
    const distanceMeters = item.distance[i];
    const elapsedSeconds = item.values[i];
    const activityId = item.activity_id[i];
    if (
      distanceMeters == null ||
      distanceMeters < minDistanceMeters ||
      elapsedSeconds == null ||
      !activityId
    ) {
      continue;
    }
    const activity = activities[activityId];
    const date = activity?.start_date_local?.split("T")[0];
    if (!activity || !date || !isValidCalendarDate(date)) continue;
    const { training_load: load, moving_time: movingTime } = activity;
    efforts.push({
      name: `${Math.round(distanceMeters)} m`,
      distanceMeters,
      elapsedSeconds,
      date,
      activityId,
      activityName: activity.name ?? "Unknown activity",
      race: activity.race === true,
      ...(load && movingTime
        ? {
            loadPerHour: (load / movingTime) * 3600,
            activitySeconds: movingTime,
          }
        : {}),
    });
  }
  return efforts;
}

/**
 * Adapts intervals.icu's `all`/`90d` athlete pace curves into
 * {@link SourceEffort}s for {@link selectSourceEfforts}: one entry per
 * distance-grid point on each curve, the `all` curve giving the fastest ever
 * at that distance and the `90d` curve the fastest of the last 90 days.
 * `selectSourceEfforts` then keeps, per distance, the fastest of the two
 * (and both when the outright fastest is itself stale), and then one point
 * per activity, exactly as it does for any other pile of recorded efforts.
 * Each entry carries the activity's `race` flag from the `activities` map.
 *
 * Takes the already-found `all`/`90d` list items rather than the whole
 * `curves` payload plus a `curves.list.find` of its own, so a caller that
 * also needs {@link criticalSpeedModel} finds each curve once and threads
 * it to both.
 */
export function paceCurveSourceEfforts(
  activities: IntervalsAthletePaceCurves["activities"],
  allCurve: IntervalsAthletePaceCurves["list"][number] | undefined,
  recentCurve: IntervalsAthletePaceCurves["list"][number] | undefined,
  options: { minDistanceMeters?: number } = {},
): SourceEffort[] {
  const minDistance = options.minDistanceMeters ?? MIN_SOURCE_DISTANCE_M;
  return [
    ...sourceEffortsFromCurve(allCurve, activities, minDistance),
    ...sourceEffortsFromCurve(recentCurve, activities, minDistance),
  ];
}

/**
 * The efforts a prediction made on `referenceDate` uses, from an all-time
 * and a 90-day curve: impossible ones out, one point per run, easy runs out.
 * `get-race-prediction` and `check-race-predictions` both read them here, so
 * a past prediction follows the rules of today's.
 */
export function predictionSources(
  activities: IntervalsAthletePaceCurves["activities"],
  allCurve: IntervalsAthletePaceCurves["list"][number] | undefined,
  recentCurve: IntervalsAthletePaceCurves["list"][number] | undefined,
  referenceDate: string,
) {
  const { efforts, impossible } = dropImpossibleEfforts(
    paceCurveSourceEfforts(activities, allCurve, recentCurve),
  );
  return {
    efforts,
    impossible,
    ...leaveOutEasyRuns(
      selectSourceEfforts(efforts, referenceDate),
      referenceDate,
    ),
  };
}
