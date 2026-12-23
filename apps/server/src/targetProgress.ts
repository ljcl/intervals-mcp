/**
 * One kind of session across a block (#588): earlier sessions planned at this
 * session's target pace, whatever their rep length, each with what was run.
 * Pure: `get-interval-analysis` reads the calendar and the activities. Which
 * sessions belong together is `planTargets`/`sameTarget` in
 * `intervalSimilarity.ts`; which lap ran which step is `planVsLaps.ts`.
 */
import {
  buildActivityWeather,
  WEATHER_NOTE_THRESHOLD_C,
} from "./activityWeather";
import { speedEfficiencyFactor } from "./aerobicAnalysis";
import { activityDisplayName, formatSigned, round } from "./formatters";
import { type PlanTarget } from "./intervalSimilarity";
import { type IntervalsActivity, type IntervalsEvent } from "./intervalsClient";
import { shortenText } from "./plannedWorkouts";
import { comparePlanWithLaps, MIN_HR_JUDGED_S } from "./planVsLaps";
import { formatPaceSeconds, isIndoor } from "./utils/running";
import { stepAmount } from "./workoutSteps";

/** Heart rates this close (bpm) let two sessions be compared on pace alone. */
const SIMILAR_HR_BPM = 3;
/** Reps longer or shorter by more than this fraction move the average heart rate. */
const REP_LENGTH_GAP = 0.25;
/** A pace change that differs from the grade-adjusted one by more is the hills (s/km). */
const HILL_GAP_S = 3;

/** Longest list of unequal reps kept in a session's structure. */
const STRUCTURE_CHARS = 120;

export interface TargetSession {
  activity_id: string;
  name: string;
  date: string;
  /** "3 x 2 km", or each rep in order when they differ. */
  structure: string;
  /** The planned recovery between reps; "varied" when they differ, null with none. */
  rest: string | null;
  target_low_sec_per_km: number;
  target_high_sec_per_km: number;
  /** Reps with a lap of their own; every number below is over these. */
  reps_judged: number;
  reps_planned: number;
  reps_in_range: number;
  work_time_s: number;
  work_pace_sec_per_km: number;
  work_pace_min_per_km: string;
  /** Grade-adjusted; null when a rep has none. */
  work_gap_sec_per_km: number | null;
  /** Null when a judged rep has no heart rate: the rest would not match the pace. */
  avg_hr: number | null;
  /** m/min per beat. */
  efficiency_factor: number | null;
  temperature_c: number | null;
  indoor: boolean;
}

function structureText(target: PlanTarget): string {
  const amounts = target.steps.map(({ step }) => stepAmount(step) ?? "open");
  const first = amounts[0]!;
  if (amounts.length === 1) return first;
  return amounts.every((amount) => amount === first)
    ? `${amounts.length} x ${first}`
    : (shortenText(amounts.join(", "), STRUCTURE_CHARS) ?? "");
}

/** Seconds of an "m:ss" pace. */
function paceSeconds(pace: string | null): number | null {
  const m = pace && /^(\d+):(\d\d)$/.exec(pace);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** This session against its target; null when no rep has a pace of its own. */
export function summariseTargetSession(
  event: IntervalsEvent,
  activity: IntervalsActivity,
  target: PlanTarget,
): TargetSession | null {
  const numbers = new Set(target.steps.map(({ number }) => number));
  const reps = comparePlanWithLaps(
    event,
    activity,
    Number.POSITIVE_INFINITY,
  ).steps.filter(
    (step) =>
      numbers.has(step.step) &&
      step.outside_sec_per_km !== null &&
      step.distance_m &&
      step.time_s,
  );
  if (reps.length === 0) return null;
  const total = (pick: (step: (typeof reps)[number]) => number) =>
    reps.reduce((sum, step) => sum + pick(step), 0);
  const seconds = total((r) => r.time_s!);
  const metres = total((r) => r.distance_m!);
  const pace = Math.round((seconds / metres) * 1000);
  const hr = reps.every((r) => r.avg_hr !== null)
    ? total((r) => r.avg_hr! * r.time_s!) / seconds
    : null;
  const gaps = reps.map((r) => paceSeconds(r.gap_min_per_km));
  const gapKm = gaps.every((gap) => gap !== null)
    ? reps.reduce((sum, r, i) => sum + r.time_s! / gaps[i]!, 0)
    : null;
  return {
    activity_id: activity.id,
    name: activityDisplayName(activity),
    date: activity.start_date_local.slice(0, 10),
    structure: structureText(target),
    rest: target.rest,
    target_low_sec_per_km: target.low,
    target_high_sec_per_km: target.high,
    reps_judged: reps.length,
    reps_planned: target.steps.length,
    reps_in_range: reps.filter((r) => r.outside_sec_per_km === 0).length,
    work_time_s: seconds,
    work_pace_sec_per_km: pace,
    work_pace_min_per_km: formatPaceSeconds(pace),
    work_gap_sec_per_km: gapKm === null ? null : Math.round(seconds / gapKm),
    avg_hr: hr === null ? null : Math.round(hr),
    efficiency_factor:
      hr === null
        ? null
        : round(speedEfficiencyFactor(metres / seconds, hr), 3),
    temperature_c: buildActivityWeather(activity, null)?.temperature_c ?? null,
    indoor: isIndoor(activity),
  };
}

/** Heart rate needs minutes to settle, so short reps read as too efficient. */
const hrSettled = (session: TargetSession) =>
  session.avg_hr !== null &&
  session.efficiency_factor !== null &&
  session.work_time_s / session.reps_judged >= MIN_HR_JUDGED_S;

/**
 * This session against the earliest one it can be compared with: pace, heart
 * rate and m/min per beat together, since pace alone can improve while the
 * effort rose more. Then each difference in the conditions that moves those
 * numbers by itself. Two sessions are not a trend, so it states a change,
 * never a cause.
 */
export function targetProgressText(
  sessions: TargetSession[],
  current: TargetSession,
): string {
  const first = sessions.find(hrSettled);
  if (!hrSettled(current) || !first)
    return `No change is given: it needs heart rate on every rep and reps of ${MIN_HR_JUDGED_S / 60} min or more in this session and an earlier one, because heart rate takes minutes to settle.`;
  const paceChange = current.work_pace_sec_per_km - first.work_pace_sec_per_km;
  const hrChange = current.avg_hr! - first.avg_hr!;
  const pace =
    paceChange === 0
      ? "the same work pace"
      : `work pace ${Math.abs(paceChange)} s/km ${paceChange < 0 ? "faster" : "slower"}`;
  const hr =
    Math.abs(hrChange) <= SIMILAR_HR_BPM
      ? `at a similar heart rate (${first.avg_hr} then, ${current.avg_hr} now)`
      : `at ${Math.abs(hrChange)} bpm ${hrChange > 0 ? "higher" : "lower"}`;
  const change = round(
    (current.efficiency_factor! / first.efficiency_factor! - 1) * 100,
    1,
  );
  const repLength = (s: TargetSession) => s.work_time_s / s.reps_judged;
  const lengthRatio = repLength(current) / repLength(first);
  const longer = lengthRatio > 1 + REP_LENGTH_GAP;
  const shorter = lengthRatio < 1 / (1 + REP_LENGTH_GAP);
  const warmer =
    current.temperature_c !== null && first.temperature_c !== null
      ? round(current.temperature_c - first.temperature_c)
      : 0;
  const gapChange =
    current.work_gap_sec_per_km !== null && first.work_gap_sec_per_km !== null
      ? current.work_gap_sec_per_km - first.work_gap_sec_per_km
      : null;
  return [
    `Against ${first.date}: ${pace}, ${hr}; ${first.efficiency_factor} m/min per beat then, ${current.efficiency_factor} now (${formatSigned(change, 1)}%; higher is better).`,
    longer || shorter
      ? `The reps were ${longer ? "longer" : "shorter"} this time, which alone ${longer ? "raises" : "lowers"} average heart rate.`
      : null,
    current.indoor === first.indoor
      ? null
      : `${current.indoor ? "This session" : "The earlier session"} was on a treadmill and the other was not, so the paces do not compare well.`,
    gapChange !== null && Math.abs(gapChange - paceChange) > HILL_GAP_S
      ? `The hills differ: grade-adjusted, the work pace was ${gapChange === 0 ? "the same" : `${Math.abs(gapChange)} s/km ${gapChange < 0 ? "faster" : "slower"}`}.`
      : null,
    Math.abs(warmer) > WEATHER_NOTE_THRESHOLD_C
      ? `It was ${Math.abs(warmer)} °C ${warmer > 0 ? "warmer" : "cooler"} this time, which alone changes heart rate and pace.`
      : null,
  ]
    .filter(Boolean)
    .join(" ");
}
