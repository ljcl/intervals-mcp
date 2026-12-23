/**
 * A run's laps against the steps of the planned workout it is paired with
 * (#586): which lap ran which step, and whether it met the step's target.
 * Pure: `get-interval-analysis` fetches, this maps. It reads the raw
 * `icu_intervals`, not the reps of `intervalAnalysis.ts`, which merge and drop
 * laps. `workoutSteps.ts` reads the steps.
 */
import { round } from "./formatters";
import { type IntervalsActivity, type IntervalsEvent } from "./intervalsClient";
import { shortenText } from "./plannedWorkouts";
import { formatPaceSeconds, gapPace, isPaceActivity } from "./utils/running";
import {
  expandWorkoutSteps,
  hasStepText,
  isMainStep,
  readWorkoutSteps,
  type SingleStep,
  type StepTarget,
  stepTargets,
  workoutStepLine,
} from "./workoutSteps";

/**
 * A pace over less than this is not judged. A watch places a lap within about
 * 10 m, which at 4:00 /km is 10 s/km over 60 s: as wide as a usual target
 * range. It leaves out strides and hill sprints.
 */
export const MIN_PACE_JUDGED_S = 60;
/** Heart rate needs about this long to settle after a change of pace. */
export const MIN_HR_JUDGED_S = 180;
/** A lap within this fraction of a step's goal, or this much of it, ran it. */
const GOAL_TOLERANCE = 0.05;
const GOAL_TOLERANCE_M = 20;
const GOAL_TOLERANCE_S = 5;
/** A lap further from the goal than this cannot be that step at all. */
const MIN_GOAL_SHARE = 0.1;
const MAX_GOAL_SHARE = 3;
/** A single-value target counts as met within these. */
const SINGLE_PACE_MARGIN_S = 5;
const SINGLE_HR_MARGIN_BPM = 3;
/** Least share of the steps with a goal that a lap must meet, or nothing is matched. */
const MIN_MATCHED_SHARE = 0.5;
/** Metres over the goal that show another step in the lap; GPS alone gives less. */
const MIN_EXTRA_M = 10;
/** A lap no step took that is longer than this leaves its neighbours unsure. */
const MIN_UNUSED_S = 10;
/** Share of full laps at an auto-lap length that marks them all as auto-laps. */
const AUTO_LAP_SHARE = 0.7;
/** A lap, or a whole run, this many times its step holds more than the step. */
const MAX_JUDGED_SHARE = 1.25;
/** Steps listed in the result; the rest are counted. */
export const MAX_PLAN_STEPS = 60;
const DESCRIPTION_CHARS = 1200;
/** Metres in one unit of a `secs/<unit>` pace target. */
const PACE_UNIT_M: Record<string, number> = {
  km: 1000,
  mi: 1609.344,
  mile: 1609.344,
};

export type StepResult =
  | "in_range"
  | "faster"
  | "slower"
  | "higher"
  | "lower"
  | "not_judged"
  | "no_lap";

export interface PlannedStepResult {
  step: number;
  /** Its number among the work steps; null for a warm-up, recovery or cool-down. */
  work_step: number | null;
  planned: string;
  lap_index: number | null;
  /** Set when the step ran over several laps in a row, which are added up. */
  last_lap_index: number | null;
  /** Whether the lap reached the step's distance or time; null when the step has neither, or has no lap. */
  goal: "met" | "short" | "long" | null;
  distance_m: number | null;
  time_s: number | null;
  pace_min_per_km: string | null;
  gap_min_per_km: string | null;
  avg_hr: number | null;
  result: StepResult;
  outside_sec_per_km: number | null;
  outside_bpm: number | null;
  /** Why a step with a lap was not judged. */
  reason: string | null;
}

export type PlanStatus =
  "matched" | "not_matched" | "no_steps" | "not_paired" | "unavailable";

export interface PlanComparison {
  status: PlanStatus;
  /** Why there is no comparison; null when `status` is "matched". */
  reason: string | null;
  event_id: number | null;
  name: string | null;
  planned_date: string | null;
  /** The workout's text, kept when some main step has no set target: it may be there. */
  description: string | null;
  match_basis: "index" | "goal_order" | "whole_run" | null;
  work_steps: number;
  work_steps_judged: number;
  work_steps_in_range: number;
  verdict: string | null;
  steps: PlannedStepResult[];
  steps_left_out: number;
}

/** One recorded lap, or the whole activity for a one-step workout. */
interface Lap {
  index: number | null;
  /** The last lap of several added up; else the same as `index`. */
  last: number | null;
  distanceM: number;
  movingS: number;
  elapsedS: number;
  hr: number | null;
  gapMps: number | null;
  type: string | null;
}

export function noPlanComparison(
  status: Exclude<PlanStatus, "matched">,
  reason: string,
  event?: IntervalsEvent,
): PlanComparison {
  return {
    status,
    reason,
    event_id: event?.id ?? null,
    name: event?.name ?? null,
    planned_date: event?.start_date_local.slice(0, 10) ?? null,
    description: shortenText(event?.description, DESCRIPTION_CHARS),
    match_basis: null,
    work_steps: 0,
    work_steps_judged: 0,
    work_steps_in_range: 0,
    verdict: null,
    steps: [],
    steps_left_out: 0,
  };
}

function readLaps(activity: IntervalsActivity): Lap[] {
  return (
    (activity.icu_intervals ?? [])
      .map((lap, i) => ({
        index: i + 1,
        last: i + 1,
        distanceM: lap.distance ?? 0,
        movingS: lap.moving_time ?? 0,
        elapsedS: lap.elapsed_time ?? lap.moving_time ?? 0,
        hr: lap.average_heartrate ?? null,
        gapMps: lap.gap ?? null,
        type: lap.type ?? null,
      }))
      // The 0 m, few-second lap a watch often adds when it stops.
      .filter((lap) => lap.distanceM > 0 || lap.elapsedS > GOAL_TOLERANCE_S)
  );
}

/** How far a lap got against the step's goal; null when the step has none. */
function goalOf(step: SingleStep, lap: Lap): PlannedStepResult["goal"] {
  // A step with both is a distance step: its time is intervals.icu's estimate.
  if (step.distance_m !== null) {
    const off = lap.distanceM - step.distance_m;
    const margin = Math.max(GOAL_TOLERANCE_M, step.distance_m * GOAL_TOLERANCE);
    // On a goal of a few metres the fixed margin would accept no distance at all.
    if (Math.abs(off) <= Math.min(margin, step.distance_m / 2)) return "met";
    return off < 0 ? "short" : "long";
  }
  if (step.duration_s !== null) {
    const goal = step.duration_s;
    const margin = Math.min(
      Math.max(GOAL_TOLERANCE_S, goal * GOAL_TOLERANCE),
      goal / 2,
    );
    // The watch counts a standing rest, so elapsed time can be the one that fits.
    if ([lap.movingS, lap.elapsedS].some((s) => Math.abs(s - goal) <= margin))
      return "met";
    return lap.elapsedS < goal ? "short" : "long";
  }
  return null;
}

/** The lap's distance or time as a fraction of the step's goal. */
function goalShare(step: SingleStep, lap: Lap): number {
  if (step.distance_m !== null) return lap.distanceM / step.distance_m;
  return step.duration_s === null ? 1 : lap.elapsedS / step.duration_s;
}

const hasGoal = (step: SingleStep) =>
  (step.distance_m !== null || step.duration_s !== null) &&
  !step.until_lap_press;

/**
 * How well a lap fits a step; null when it cannot be that step. A reached
 * goal counts most. A lap that missed it still fits a little, so a rep that
 * was cut short stays in its place and does not shift the ones after it.
 */
function lapFit(step: SingleStep, lap: Lap): number | null {
  // Reps and rests of the same length differ only by intervals.icu's label.
  // A warm-up or cool-down can have either label, and it wins a lap that a
  // work step of the same length would take after a rep was missed.
  const label =
    step.intensity === "warmup" || step.intensity === "cooldown"
      ? 4
      : lap.type === null
        ? 0
        : (lap.type === "WORK") === isMainStep(step)
          ? 3
          : -3;
  if (goalOf(step, lap) === "met") return 10 + label;
  if (!hasGoal(step)) return 5 + label;
  const share = goalShare(step, lap);
  if (label < 0 || share < MIN_GOAL_SHARE || share > MAX_GOAL_SHARE)
    return null;
  return 1;
}

/** Several laps in a row as one: distance and time added, the rest averaged. */
function addLaps(laps: Lap[]): Lap {
  const total = (pick: (lap: Lap) => number) =>
    laps.reduce((sum, lap) => sum + pick(lap), 0);
  const mean = (pick: (lap: Lap) => number | null) => {
    const known = laps.filter((lap) => pick(lap) !== null && lap.movingS > 0);
    const seconds = known.reduce((sum, lap) => sum + lap.movingS, 0);
    return seconds > 0
      ? known.reduce((sum, lap) => sum + pick(lap)! * lap.movingS, 0) / seconds
      : null;
  };
  return {
    index: laps[0]!.index,
    last: laps[laps.length - 1]!.index,
    distanceM: total((lap) => lap.distanceM),
    movingS: total((lap) => lap.movingS),
    elapsedS: total((lap) => lap.elapsedS),
    hr: mean((lap) => lap.hr),
    gapMps: mean((lap) => lap.gapMps),
    type: null,
  };
}

/** Steps one lap may hold after missed button presses: rep, jog, rep, jog. */
const MAX_STEPS_IN_LAP = 4;
/** A runner's speed on the part of a lap whose length is not known, m/s. */
const MAX_REST_SPEED = 5;
/** And the slowest pace of a planned distance, s per m (10:00 /km). */
const MAX_REP_S_PER_M = 0.6;
const MIN_REP_S_PER_M = 0.15;

/**
 * Whether one lap can hold all of `steps`, because a button press was missed:
 * its distance and time cover theirs, with what is left over possible at a
 * run or a walk.
 */
function holdsAll(steps: SingleStep[], lap: Lap): boolean {
  if (!steps.every(hasGoal)) return false;
  const metres = steps.reduce((sum, s) => sum + (s.distance_m ?? 0), 0);
  const seconds = steps.reduce(
    (sum, s) => sum + (s.distance_m === null ? (s.duration_s ?? 0) : 0),
    0,
  );
  const off = (value: number, goal: number, least: number) =>
    Math.abs(value - goal) <= Math.max(least, goal * GOAL_TOLERANCE);
  if (seconds === 0) return off(lap.distanceM, metres, GOAL_TOLERANCE_M);
  if (metres === 0) return off(lap.elapsedS, seconds, GOAL_TOLERANCE_S);
  const restM = lap.distanceM - metres;
  const repS = lap.elapsedS - seconds;
  return (
    restM >= -GOAL_TOLERANCE_M &&
    restM <= seconds * MAX_REST_SPEED &&
    repS >= metres * MIN_REP_S_PER_M &&
    repS <= metres * MAX_REP_S_PER_M
  );
}

/**
 * Whether a lap that met the goal of `step` also holds `other`, a step with no
 * lap: a short rest inside a long rep's lap is within the tolerance. The lap
 * has to show the extra, or a rest that was only left out would count.
 */
function hidesStep(step: SingleStep, other: SingleStep, lap: Lap): boolean {
  if (!holdsAll([step, other], lap)) return false;
  const least = (other.duration_s ?? 0) / 2;
  if (step.distance_m === null)
    return lap.elapsedS - (step.duration_s ?? 0) >= least;
  return (
    lap.distanceM - step.distance_m >= MIN_EXTRA_M ||
    (least > 0 && lap.elapsedS - lap.movingS >= least)
  );
}

/** What ran one step. */
interface Placed {
  lap: Lap | null;
  /** The lap holds other steps too, so nothing in it is this step's alone. */
  shared: boolean;
  /** A lap no step took is next to it, so where the step ended is not known. */
  unsure: boolean;
}

/**
 * The lap that ran each step, in order: the alignment of the two lists with
 * the best total fit. A step can take several laps in a row (auto-laps, a
 * stray press) and a lap several steps (missed presses), each worth less than
 * a plain match. A long lap costs more to leave out than a sliver.
 */
function align(steps: SingleStep[], recorded: Lap[]): Placed[] {
  // Labels tell reps from rests only when the laps carry both.
  const laps =
    new Set(recorded.map((lap) => lap.type)).size > 1
      ? recorded
      : recorded.map((lap) => ({ ...lap, type: null }));
  interface Move {
    score: number;
    steps: number;
    laps: number;
  }
  const best: Move[][] = Array.from({ length: steps.length + 1 }, () =>
    new Array<Move>(laps.length + 1).fill({ score: 0, steps: 0, laps: 0 }),
  );
  for (let i = steps.length; i >= 0; i--)
    for (let j = laps.length; j >= 0; j--) {
      if (i === steps.length && j === laps.length) continue;
      let top: Move = { score: Number.NEGATIVE_INFINITY, steps: 0, laps: 0 };
      const offer = (value: number | null, di: number, dj: number) => {
        if (value === null) return;
        const score = value + best[i + di]![j + dj]!.score;
        if (score > top.score) top = { score, steps: di, laps: dj };
      };
      const step = steps[i];
      const lap = laps[j];
      if (step && lap) {
        offer(lapFit(step, lap), 1, 1);
        if (hasGoal(step)) {
          let distanceM = lap.distanceM;
          let elapsedS = lap.elapsedS;
          let movingS = lap.movingS;
          for (let n = 2; j + n <= laps.length; n++) {
            const next = laps[j + n - 1]!;
            distanceM += next.distanceM;
            elapsedS += next.elapsedS;
            movingS += next.movingS;
            const sum = { ...lap, distanceM, elapsedS, movingS };
            const goal = goalOf(step, sum);
            if (goal === "met") offer(8, 1, n);
            if (goal === "long") break;
          }
        }
        for (let n = 2; n <= MAX_STEPS_IN_LAP && i + n <= steps.length; n++)
          if (holdsAll(steps.slice(i, i + n), lap)) offer(3, n, 1);
      }
      if (lap) offer(-1 - Math.min(1, lap.elapsedS / 600), 0, 1);
      if (step) offer(-1, 1, 0);
      best[i]![j] = top;
    }

  const placed: Placed[] = [];
  const unused = new Set<number>();
  const at: { step: number; from: number; to: number }[] = [];
  for (let i = 0, j = 0; i < steps.length || j < laps.length; ) {
    const move = best[i]![j]!;
    if (move.steps === 0) {
      if (laps[j]!.elapsedS > MIN_UNUSED_S) unused.add(j);
    } else {
      const taken = laps.slice(j, j + move.laps);
      const lap =
        taken.length === 0
          ? null
          : taken.length === 1
            ? taken[0]!
            : addLaps(taken);
      for (let n = 0; n < move.steps; n++) {
        if (lap) at.push({ step: i + n, from: j, to: j + move.laps - 1 });
        placed.push({ lap, shared: move.steps > 1, unsure: false });
      }
    }
    i += move.steps;
    j += move.laps;
  }
  const noLap = (i: number) => placed[i] !== undefined && !placed[i]!.lap;
  for (const { step: i, from, to } of at) {
    const step = steps[i]!;
    const own = placed[i]!;
    if (!hasGoal(step) || own.shared) continue;
    const several = to > from;
    // A step whose own lap met its goal stands, whatever is beside it.
    if (several || goalOf(step, own.lap!) !== "met")
      own.unsure =
        unused.has(from - 1) ||
        unused.has(to + 1) ||
        // The sum may have taken the lap of the step beside it.
        (several && (noLap(i - 1) || noLap(i + 1)));
    else
      for (const other of [i + 1, i - 1])
        if (noLap(other) && hidesStep(step, steps[other]!, own.lap!)) {
          own.shared = true;
          placed[other] = { ...own };
          break;
        }
  }
  markUnplaced(steps, placed);
  return placed;
}

/**
 * Steps of one length and different targets, as in a progression run, when one
 * of them has no lap: which one is not known, so none is sure of its lap. A
 * run that ended early is sure, since no later step has a lap.
 */
function markUnplaced(steps: SingleStep[], placed: Placed[]): void {
  const last = placed.findLastIndex(({ lap }) => lap !== null);
  const groups = new Map<string, number[]>();
  steps.forEach((step, i) => {
    if (i > last || !isMainStep(step) || !hasGoal(step)) return;
    const key = `${step.distance_m}|${step.duration_s}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  for (const group of groups.values()) {
    const targets = new Set(
      group.map((i) => JSON.stringify(steps[i]!.targets)),
    );
    if (targets.size > 1 && group.some((i) => !placed[i]!.lap))
      for (const i of group) if (placed[i]!.lap) placed[i]!.unsure = true;
  }
}

/** At least `share` of the full laps are 1 km, or 1 mile: split by distance. */
function areAutoLaps(laps: Lap[], share: number): boolean {
  const full = laps.slice(0, -1);
  return (
    full.length >= 3 &&
    [1000, 1609.344].some(
      (length) =>
        full.filter((lap) => Math.abs(lap.distanceM - length) <= length * 0.03)
          .length >=
        full.length * share,
    )
  );
}

type Judgement = Pick<
  PlannedStepResult,
  "result" | "outside_sec_per_km" | "outside_bpm" | "reason"
>;

const notJudged = (reason: string): Judgement => ({
  result: "not_judged",
  outside_sec_per_km: null,
  outside_bpm: null,
  reason,
});

/** How far `value` is outside the target: below 0 under it, 0 inside. */
function outside(
  value: number,
  target: StepTarget,
  scale: number,
  margin: number,
) {
  const single = target.low !== null && target.low === target.high ? margin : 0;
  const low =
    target.low === null ? null : Math.round(target.low * scale) - single;
  const high =
    target.high === null ? null : Math.round(target.high * scale) + single;
  if (low !== null && value < low) return value - low;
  return high !== null && value > high ? value - high : 0;
}

/** Metres in the unit of a pace target; null when it is not a time per km or mile. */
export function paceUnitM(target: StepTarget): number | null {
  const unit = /^secs?\/(\w+)$/.exec(target.units?.toLowerCase() ?? "")?.[1];
  return (unit && PACE_UNIT_M[unit]) || null;
}

/** What one unit of a heart rate target is in bpm; null when it is not known. */
function hrUnitBpm(target: StepTarget, activity: IntervalsActivity) {
  const units = target.units?.toLowerCase();
  if (units === "bpm") return 1;
  const base =
    units === "%lthr"
      ? activity.lthr
      : units === "%hr"
        ? activity.athlete_max_hr
        : null;
  return base ? base / 100 : null;
}

const targetOf = (step: SingleStep, kind: StepTarget["kind"]) =>
  step.targets.find((target) => target.kind === kind);

/** Whether every target of the step is one this module can compare. */
function canCompare(step: SingleStep, activity: IntervalsActivity): boolean {
  return (
    step.targets.length > 0 &&
    step.targets.every((target) =>
      target.kind === "pace"
        ? paceUnitM(target) !== null && isPaceActivity(activity.type ?? "")
        : target.kind === "heart_rate" && hrUnitBpm(target, activity) !== null,
    )
  );
}

function judgePace(
  target: StepTarget,
  lap: Lap,
  activity: IntervalsActivity,
): Judgement {
  const metres = paceUnitM(target);
  if (metres === null || !isPaceActivity(activity.type ?? ""))
    return notJudged("this pace target is not in time per km or mile");
  if (lap.movingS < MIN_PACE_JUDGED_S)
    return notJudged(
      `under ${MIN_PACE_JUDGED_S} s is too short to judge a pace`,
    );
  if (lap.distanceM <= 0) return notJudged("the lap has no distance");
  const secPerKm = Math.round((lap.movingS / lap.distanceM) * 1000);
  const off = outside(secPerKm, target, 1000 / metres, SINGLE_PACE_MARGIN_S);
  return {
    result: off === 0 ? "in_range" : off < 0 ? "faster" : "slower",
    outside_sec_per_km: Math.abs(off),
    outside_bpm: null,
    reason: null,
  };
}

function judgeHr(
  target: StepTarget,
  lap: Lap,
  activity: IntervalsActivity,
): Judgement {
  const bpm = hrUnitBpm(target, activity);
  if (bpm === null)
    return notJudged("this heart rate target could not be read as bpm");
  if (lap.movingS < MIN_HR_JUDGED_S)
    return notJudged(
      `under ${MIN_HR_JUDGED_S / 60} min is too short to judge heart rate`,
    );
  if (lap.hr === null) return notJudged("the lap has no heart rate");
  const off = outside(Math.round(lap.hr), target, bpm, SINGLE_HR_MARGIN_BPM);
  return {
    result: off === 0 ? "in_range" : off > 0 ? "higher" : "lower",
    outside_sec_per_km: null,
    outside_bpm: Math.abs(off),
    reason: null,
  };
}

/**
 * The step's targets against its lap. With a pace and a heart rate target the
 * step is in range only when each one that could be judged is; the pace gives
 * the result when it is outside, and `reason` names one that was not judged.
 */
function judge(
  step: SingleStep,
  lap: Lap,
  activity: IntervalsActivity,
): Judgement {
  const pace = targetOf(step, "pace");
  const hr = targetOf(step, "heart_rate");
  const byPace = pace && judgePace(pace, lap, activity);
  const byHr = hr && judgeHr(hr, lap, activity);
  if (!byPace || !byHr)
    return (
      byPace ??
      byHr ??
      notJudged(
        step.targets.length > 0
          ? "a power target is not compared"
          : "no target is set",
      )
    );
  if (byPace.reason !== null && byHr.reason !== null)
    return notJudged(`${byPace.reason}; ${byHr.reason}`);
  const main =
    byPace.reason !== null ||
    (byPace.result === "in_range" && byHr.reason === null)
      ? byHr
      : byPace;
  return {
    result: main.result,
    outside_sec_per_km: byPace.outside_sec_per_km,
    outside_bpm: byHr.outside_bpm,
    reason: byPace.reason ?? byHr.reason,
  };
}

const SHARED_REASON = "its lap also holds the step before or after it";
const LONG_REASON = "what was run is much longer than this step";
const UNSURE_REASON = "the laps do not show where this step started or ended";

const RESULT_WORD: [StepResult, string][] = [
  ["faster", "faster than the range"],
  ["slower", "slower than the range"],
  ["higher", "above the heart rate range"],
  ["lower", "below the heart rate range"],
];

/** "1, 2": which work steps, so the pattern across them shows. */
const numbers = (steps: PlannedStepResult[]) =>
  steps.map((s) => s.work_step).join(", ");

function verdictOf(work: PlannedStepResult[]): string {
  const judged = work.filter(
    (s) => s.outside_sec_per_km !== null || s.outside_bpm !== null,
  );
  const parts: string[] = [];
  if (judged.length > 0) {
    const inRange = judged.filter((s) => s.result === "in_range").length;
    parts.push(
      `${inRange} of ${judged.length} judged work steps in the target range`,
      ...RESULT_WORD.flatMap(([result, words]) => {
        const hit = judged.filter((s) => s.result === result);
        return hit.length > 0
          ? [`${hit.length} ${words} (work step ${numbers(hit)})`]
          : [];
      }),
    );
  } else {
    parts.push("no work step could be judged against a target");
  }
  const rest: [string, PlannedStepResult[]][] = [
    ["cut short", work.filter((s) => s.goal === "short")],
    ["longer than planned", work.filter((s) => s.goal === "long")],
    [
      "in a lap with other steps, so not judged",
      work.filter((s) => s.reason === SHARED_REASON),
    ],
    [
      "start or end not clear from the laps, so not judged",
      work.filter((s) => s.reason === UNSURE_REASON),
    ],
    ["no lap found for", work.filter((s) => s.result === "no_lap")],
  ];
  for (const [words, hit] of rest)
    if (hit.length > 0) parts.push(`${words}: work step ${numbers(hit)}`);
  return parts.join("; ");
}

/** The whole activity as one lap. */
const wholeRun = (activity: IntervalsActivity): Lap => ({
  index: null,
  last: null,
  distanceM: activity.distance ?? 0,
  movingS: activity.moving_time ?? 0,
  elapsedS: activity.elapsed_time ?? activity.moving_time ?? 0,
  hr: activity.average_heartrate ?? null,
  gapMps: activity.gap ?? null,
  type: null,
});

/** The run of `activity` against the steps of `event`, its paired workout. */
export function comparePlanWithLaps(
  event: IntervalsEvent,
  activity: IntervalsActivity,
  maxSteps = MAX_PLAN_STEPS,
): PlanComparison {
  const tree = readWorkoutSteps(event.workout_doc);
  const steps = expandWorkoutSteps(tree);
  if (steps.length === 0)
    return noPlanComparison(
      "no_steps",
      "The planned workout has no steps to compare.",
      event,
    );

  const laps = readLaps(activity);

  let placed = align(steps, laps);
  const met = (step: SingleStep, i: number) => {
    const { lap, shared } = placed[i]!;
    return lap !== null && !shared && goalOf(step, lap) === "met";
  };
  const onePerStep = () =>
    laps.length === steps.length &&
    placed.every(({ lap }, i) => lap?.index === laps[i]!.index);
  let basis: PlanComparison["match_basis"] =
    onePerStep() && steps.every((step, i) => !hasGoal(step) || met(step, i))
      ? "index"
      : "goal_order";
  // One lap per step with every goal met is 1 km reps, not auto-laps, when a
  // lap of another length or a goal on every step shows it.
  const autoLaps = areAutoLaps(
    laps,
    basis === "goal_order" ? AUTO_LAP_SHARE : 1,
  );
  if (basis === "goal_order" || (autoLaps && !steps.every(hasGoal))) {
    const goals = steps.filter(hasGoal);
    const enough =
      goals.length > 0 &&
      steps.filter((step, i) => hasGoal(step) && met(step, i)).length >=
        goals.length * MIN_MATCHED_SHARE;
    if (steps.length === 1 && (autoLaps || !enough || placed[0]!.unsure)) {
      // One steady step that no lap shows by itself: compare the whole run.
      placed = [{ lap: wholeRun(activity), shared: false, unsure: false }];
      basis = "whole_run";
    } else if (autoLaps || !enough) {
      return noPlanComparison(
        "not_matched",
        autoLaps
          ? "The laps are 1 km or 1 mile auto-laps, which do not show where a step started, so no step was compared."
          : `The ${laps.length} recorded laps do not follow the ${steps.length} planned steps, so no step was compared.`,
        event,
      );
    }
  }

  // A rep cut short is still on its own lap.
  if (basis === "goal_order" && onePerStep()) basis = "index";

  let work = 0;
  const type = activity.type ?? "";
  const results = steps.map((step, i): PlannedStepResult => {
    const { lap, shared, unsure } = placed[i]!;
    const tooLong =
      lap !== null && hasGoal(step) && goalShare(step, lap) > MAX_JUDGED_SHARE;
    // A shared lap's numbers are not this step's, so they are left out.
    const own = shared ? null : lap;
    const judgement: Judgement = !lap
      ? { ...notJudged(""), result: "no_lap", reason: null }
      : shared
        ? notJudged(SHARED_REASON)
        : unsure
          ? notJudged(UNSURE_REASON)
          : tooLong
            ? notJudged(LONG_REASON)
            : judge(step, lap, activity);
    return {
      step: i + 1,
      work_step: isMainStep(step) ? ++work : null,
      planned: workoutStepLine(step),
      lap_index: lap?.index ?? null,
      last_lap_index: lap && lap.last !== lap.index ? lap.last : null,
      goal: !own || unsure || step.until_lap_press ? null : goalOf(step, own),
      distance_m: own ? Math.round(own.distanceM) : null,
      time_s: own ? Math.round(own.movingS) : null,
      pace_min_per_km:
        own && own.distanceM > 0 && own.movingS > 0 && isPaceActivity(type)
          ? formatPaceSeconds((own.movingS / own.distanceM) * 1000)
          : null,
      gap_min_per_km: gapPace(own?.gapMps, type),
      avg_hr: own?.hr == null ? null : round(own.hr),
      ...judgement,
    };
  });
  const workSteps = results.filter((s) => s.work_step !== null);
  const judged = workSteps.filter(
    (s) => s.result !== "not_judged" && s.result !== "no_lap",
  );
  const textTarget =
    stepTargets(tree) !== "all" && (event.description || hasStepText(tree));
  return {
    ...noPlanComparison("not_matched", "", event),
    status: "matched",
    reason: null,
    description: steps.every(
      (step) => !isMainStep(step) || canCompare(step, activity),
    )
      ? null
      : shortenText(event.description, DESCRIPTION_CHARS),
    match_basis: basis,
    work_steps: workSteps.length,
    work_steps_judged: judged.length,
    work_steps_in_range: judged.filter((s) => s.result === "in_range").length,
    verdict: `${verdictOf(workSteps)}${textTarget ? "; some work steps have no set target, which can be in the step text or description" : ""}`,
    steps: results.slice(0, maxSteps),
    steps_left_out: Math.max(0, results.length - maxSteps),
  };
}
