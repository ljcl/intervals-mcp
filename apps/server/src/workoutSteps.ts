/**
 * The one reader of a planned workout's structure (#585): the `workout_doc`
 * of an intervals.icu calendar event, as steps and as one text line per step.
 *
 * `workout_doc` has no schema in the OpenAPI file, and one odd workout must
 * not fail a whole week, so every field is read defensively: what is missing
 * or has an unknown shape is left out, and no target is ever guessed. The
 * shapes seen on a real account are in docs/api-notes.md ("Planned workout
 * steps").
 */
import { round } from "./formatters";
import { formatPaceSeconds } from "./utils/running";

export type StepTargetKind = "pace" | "heart_rate" | "power";

export interface StepTarget {
  kind: StepTargetKind;
  /** The smaller number, so the faster pace for `secs/km`; null when that side is open. */
  low: number | null;
  /** The larger number; equal to `low` for a single value, null when that side is open. */
  high: number | null;
  /** intervals.icu's own unit, such as `secs/km` or `%lthr`; null when it sent none. */
  units: string | null;
}

/** One step to run. */
export interface SingleStep {
  distance_m: number | null;
  duration_s: number | null;
  until_lap_press: boolean;
  /** `warmup`, `active`, `interval`, `recovery` or `cooldown`; null when not set. */
  intensity: string | null;
  text: string | null;
  targets: StepTarget[];
}

/** A block of steps run `reps` times. */
export interface RepeatStep {
  reps: number;
  steps: WorkoutStep[];
}

export type WorkoutStep = SingleStep | RepeatStep;

/** Repeats inside repeats are read this deep; a real workout has one or two. */
const MAX_DEPTH = 5;
/** Longest step text kept in a line. */
const STEP_TEXT_CHARS = 80;
/** Longest line: a repeat is one line however many steps it holds. */
const STEP_LINE_CHARS = 400;

type Raw = Record<string, unknown>;

const isObject = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const positive = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;

const nonEmpty = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== ""
    ? value.replace(/\s+/g, " ").trim()
    : null;

function readTarget(kind: StepTargetKind, raw: unknown): StepTarget | null {
  if (!isObject(raw)) return null;
  const value = positive(raw.value);
  const start = positive(raw.start) ?? value;
  const end = positive(raw.end) ?? value;
  if (start === null && end === null) return null;
  const units = nonEmpty(raw.units);
  if (start !== null && end !== null)
    return {
      kind,
      low: Math.min(start, end),
      high: Math.max(start, end),
      units,
    };
  // A side that is 0 is the open lower one, whichever field holds it.
  return raw.end === 0 || start === null
    ? { kind, low: null, high: start ?? end, units }
    : { kind, low: start, high: null, units };
}

function readStep(raw: unknown, depth: number): WorkoutStep[] {
  if (!isObject(raw)) return [];
  if (Array.isArray(raw.steps)) {
    if (depth >= MAX_DEPTH) return [];
    const steps = raw.steps.flatMap((step) => readStep(step, depth + 1));
    if (steps.length === 0) return [];
    // A block with no usable count is run once: its steps still show.
    const reps = positive(raw.reps);
    return reps !== null && reps > 1 ? [{ reps, steps }] : steps;
  }
  const intensity =
    nonEmpty(raw.intensity)?.toLowerCase() ??
    (raw.warmup === true
      ? "warmup"
      : raw.cooldown === true
        ? "cooldown"
        : null);
  const step: SingleStep = {
    distance_m: positive(raw.distance),
    duration_s: positive(raw.duration),
    until_lap_press: raw.until_lap_press === true,
    intensity,
    text: nonEmpty(raw.text),
    targets: [
      readTarget("pace", raw.pace),
      readTarget("heart_rate", raw.hr),
      readTarget("power", raw.power),
    ].filter((target) => target !== null),
  };
  const empty =
    step.distance_m === null &&
    step.duration_s === null &&
    !step.until_lap_press &&
    step.text === null &&
    step.targets.length === 0;
  return empty ? [] : [step];
}

/** The steps of a `workout_doc`, in order; empty when it has none that can be read. */
export function readWorkoutSteps(workoutDoc: unknown): WorkoutStep[] {
  if (!isObject(workoutDoc) || !Array.isArray(workoutDoc.steps)) return [];
  return workoutDoc.steps.flatMap((step) => readStep(step, 0));
}

const EASY_INTENSITIES = new Set(["warmup", "cooldown", "recovery", "rest"]);

/** Every step at any depth, each once. */
const flatten = (steps: WorkoutStep[]): SingleStep[] =>
  steps.flatMap((step) => ("reps" in step ? flatten(step.steps) : [step]));

/** Steps a repeat may expand to in all; a longer list is not a real workout. */
const MAX_EXPANDED_STEPS = 500;

/** Every step in the order it is run, each repeat written out. */
export function expandWorkoutSteps(steps: WorkoutStep[]): SingleStep[] {
  const out: SingleStep[] = [];
  const add = (list: WorkoutStep[]) => {
    for (const step of list) {
      if (!("reps" in step)) {
        if (out.length < MAX_EXPANDED_STEPS) out.push(step);
        continue;
      }
      for (let i = 0; i < step.reps && out.length < MAX_EXPANDED_STEPS; i++)
        add(step.steps);
    }
  };
  add(steps);
  return out;
}

/** True for a step that is the session's own work, not a warm-up, cool-down or recovery. */
export const isMainStep = (step: SingleStep): boolean =>
  !EASY_INTENSITIES.has(step.intensity ?? "");

/**
 * How many of the main steps have a pace, heart rate or power target. A
 * warm-up, cool-down or recovery does not count: its target says nothing
 * about the session's own.
 */
export function stepTargets(steps: WorkoutStep[]): "all" | "some" | "none" {
  const main = flatten(steps).filter(isMainStep);
  const withTarget = main.filter((step) => step.targets.length > 0).length;
  if (withTarget === 0) return "none";
  return withTarget === main.length ? "all" : "some";
}

/** True when any step carries free text, which can hold a target. */
export const hasStepText = (steps: WorkoutStep[]): boolean =>
  flatten(steps).some((step) => step.text !== null);

function stepDistance(m: number): string {
  return m >= 1000 ? `${round(m / 1000, 2)} km` : `${round(m)} m`;
}

/** "45 s", "10 min", "2:30 min", "1 h 10 min". */
function stepDuration(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const minutes = Math.floor(s / 60);
  const rest = s % 60;
  if (minutes < 60)
    return rest === 0
      ? `${minutes} min`
      : `${minutes}:${String(rest).padStart(2, "0")} min`;
  const tail = [
    minutes % 60 > 0 ? `${minutes % 60} min` : "",
    rest > 0 ? `${rest} s` : "",
  ].filter(Boolean);
  return [`${Math.floor(minutes / 60)} h`, ...tail].join(" ");
}

const span = (low: string, high: string) =>
  low === high ? low : `${low} to ${high}`;

const KIND_LABEL: Record<StepTargetKind, string> = {
  pace: "pace",
  heart_rate: "HR",
  power: "power",
};

/** What each percentage or absolute unit is, after the numbers. */
const UNIT_SUFFIX: Record<string, string> = {
  "%lthr": "% of LTHR",
  "%hr": "% of max HR",
  "%pace": "% of threshold pace",
  "%ftp": "% of FTP",
  bpm: " bpm",
  w: " W",
};

/** A target in words. A unit this code does not know is shown as it came. */
function targetText({ kind, low, high, units }: StepTarget): string {
  const unit = units?.toLowerCase() ?? null;
  // Seconds per unit of distance: the smaller number is the faster pace.
  const per = unit === null ? null : /^secs?\/(\w+)$/.exec(unit)?.[1];
  if (kind === "pace" && per) {
    if (low === null)
      return `at ${formatPaceSeconds(high ?? 0)} /${per} or faster`;
    if (high === null) return `at ${formatPaceSeconds(low)} /${per} or slower`;
    return `at ${span(formatPaceSeconds(low), formatPaceSeconds(high))} /${per}`;
  }
  const number = (value: number | null) => String(round(value ?? 0, 1));
  const range =
    low === null
      ? `up to ${number(high)}`
      : high === null
        ? `at least ${number(low)}`
        : span(number(low), number(high));
  if (unit?.endsWith("_zone")) return `in ${KIND_LABEL[kind]} zone ${range}`;
  const at = low === null || high === null ? "" : "at ";
  const suffix = unit === null ? undefined : UNIT_SUFFIX[unit];
  if (suffix) return `${at}${range}${suffix}`;
  return `${at}${KIND_LABEL[kind]} ${range}${units ? ` ${units}` : ""}`;
}

const INTENSITY_LABEL: Record<string, string> = {
  warmup: "warm-up",
  cooldown: "cool-down",
  recovery: "recovery",
  rest: "rest",
};

/** "2 km" or "2:30 min"; null for a step with neither. */
export function stepAmount(step: SingleStep): string | null {
  // A step with both is a distance step: its duration is intervals.icu's estimate.
  return step.distance_m !== null
    ? stepDistance(step.distance_m)
    : step.duration_s !== null
      ? stepDuration(step.duration_s)
      : null;
}

function singleStepText(step: SingleStep): string {
  const amount = stepAmount(step);
  const text =
    step.text && step.text.length > STEP_TEXT_CHARS
      ? `${step.text.slice(0, STEP_TEXT_CHARS).trimEnd()}...`
      : step.text;
  return [
    amount,
    step.until_lap_press
      ? amount === null
        ? "until lap press"
        : "(or until lap press)"
      : null,
    step.intensity ? INTENSITY_LABEL[step.intensity] : null,
    ...step.targets.map(targetText),
    text ? `"${text}"` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

function stepText(step: WorkoutStep): string {
  if (!("reps" in step)) return singleStepText(step);
  const inner = step.steps.map(stepText).join(", ");
  return step.steps.length === 1 && !("reps" in step.steps[0]!)
    ? `${step.reps} x ${inner}`
    : `${step.reps} x (${inner})`;
}

/** One step as text; a repeat, nested or not, stays one line with its count. */
export function workoutStepLine(step: WorkoutStep): string {
  const line = stepText(step);
  return line.length > STEP_LINE_CHARS
    ? `${line.slice(0, STEP_LINE_CHARS).trimEnd()}... (cut)`
    : line;
}
