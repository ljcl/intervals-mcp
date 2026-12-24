/**
 * The plan against what was done (#585): the planned workouts of the
 * intervals.icu calendar, each joined to the activity that completed it, the
 * runs no planned workout covers, and totals per week. Pure: the tool
 * fetches, this maps. intervals.icu does the pairing (`paired_activity_id`);
 * nothing here pairs by date or by distance.
 */
import { round } from "./formatters";
import { type IntervalsActivity, type IntervalsEvent } from "./intervalsClient";
import { isLoadMissing } from "./trainingLoad";
import { addDays, startOfWeekMonday } from "./utils/localDate";
import {
  isPaceActivity,
  paceFromDistanceTime,
  sportSpeed,
} from "./utils/running";
import {
  hasStepText,
  readWorkoutSteps,
  stepTargets,
  workoutStepLine,
} from "./workoutSteps";

/** A planned run's name may give a distance this far from its stored one before a warning. */
const NAME_DISTANCE_TOLERANCE = 0.15;
/** Step lines kept per workout; the rest are counted in one last line. */
const MAX_STEP_LINES = 20;
/** Characters of a workout's description kept when every main step has a target. */
const DESCRIPTION_CHARS = 400;
/** The same when the target can only be in the text. */
const TARGET_DESCRIPTION_CHARS = 1200;

/**
 * The first distance a planned run's name gives ("6.5 km", "10K", "5 mi"),
 * in m; null with none. A rep's distance ("6x1km") is not the run's, and
 * "10K pace" is a pace.
 */
export function nameDistanceM(name: string): number | null {
  const m =
    /(?<![\d.]|[x×]\s*)(\d+(?:\.\d+)?)\s*(km|k|mi|miles?)\b(?![\s-]*(?:race[\s-]*)?(?:pace|effort))/i.exec(
      name,
    );
  if (!m) return null;
  return Number(m[1]) * (m[2]!.toLowerCase().startsWith("m") ? 1609.344 : 1000);
}

/**
 * The distance (m) `name` gives when it disagrees with the stored
 * `distanceM`; null when they agree or either is missing. The one rule
 * behind this tool's warning and route suggestions'.
 */
export function nameDistanceMismatchM(
  name: string,
  distanceM: number,
): number | null {
  const named = nameDistanceM(name);
  return named !== null &&
    distanceM > 0 &&
    Math.abs(named - distanceM) > named * NAME_DISTANCE_TOLERANCE
    ? named
    : null;
}

/** What was recorded, in the units every list in this server uses. */
export interface DoneActivity {
  activity_id: string;
  /** The day it was recorded, which can differ from the planned day. */
  date: string;
  type: string;
  name: string;
  distance_km: number | null;
  moving_time_s: number | null;
  pace_min_per_km: string | null;
  pace_min_per_100m: string | null;
  speed_kmh: number | null;
  load: number | null;
}

export type PlannedStatus = "done" | "to_do" | "not_done";

export interface PlannedWorkout {
  event_id: number;
  date: string;
  type: string;
  name: string;
  status: PlannedStatus;
  planned_distance_km: number | null;
  planned_time_s: number | null;
  planned_load: number | null;
  steps: string[];
  target_source: "steps" | "some_steps" | "text" | "none";
  description: string | null;
  /** Set when `status` is "done", even when the activity itself was not read. */
  activity_id: string | null;
  done: DoneActivity | null;
  load_vs_planned_pct: number | null;
  warning: string | null;
}

/** An activity that completed none of the listed workouts. */
export interface OtherActivity extends DoneActivity {
  /** The calendar event it is linked to, when that is not a listed workout it completed. */
  linked_event_id: number | null;
}

export interface PlannedWeek {
  week_starting: string;
  from: string;
  to: string;
  whole_week: boolean;
  planned_runs: number;
  planned_km: number;
  planned_time_s: number;
  planned_load: number;
  planned_runs_without_distance: number;
  planned_runs_without_load: number;
  planned_runs_done: number;
  planned_runs_not_done: number;
  planned_runs_to_do: number;
  to_do_km: number;
  to_do_time_s: number;
  runs_done: number | null;
  unplanned_runs: number | null;
  done_km: number | null;
  done_time_s: number | null;
  done_load: number | null;
  runs_without_load: number | null;
}

export interface PlanAgainstDone {
  workouts: PlannedWorkout[];
  /** Null when the activities could not be read. */
  others: OtherActivity[] | null;
  weeks: PlannedWeek[];
}

export const eventDate = (event: IntervalsEvent) =>
  event.start_date_local.slice(0, 10);
const activityDate = (activity: IntervalsActivity) =>
  activity.start_date_local.slice(0, 10);
const km = (m: number) => round(m / 1000, 2);
const orNull = (value: number | null | undefined) =>
  value != null && value > 0 ? value : null;
const isRunType = (item: { type?: string | null }) =>
  isPaceActivity(item.type ?? "");
const sum = <T>(items: T[], pick: (item: T) => number | null | undefined) =>
  items.reduce((total, item) => total + (pick(item) ?? 0), 0);

/** `a` as every list of recorded activities beside the plan shows it. */
export function doneActivity(a: IntervalsActivity): DoneActivity {
  const type = a.type ?? "Workout";
  const distance = orNull(a.distance);
  const time = orNull(a.moving_time);
  return {
    activity_id: a.id,
    date: activityDate(a),
    type,
    name: a.name ?? type,
    distance_km: distance === null ? null : km(distance),
    moving_time_s: time,
    pace_min_per_km: isPaceActivity(type)
      ? paceFromDistanceTime(distance, time)
      : null,
    ...sportSpeed(type, distance, time),
    load: a.icu_training_load ?? null,
  };
}

/** One line of at most `max` characters, marked when it was cut. */
export function shortenText(
  text: string | null | undefined,
  max: number,
): string | null {
  const flat = text?.replace(/\s+/g, " ").trim();
  if (!flat) return null;
  return flat.length > max ? `${flat.slice(0, max).trimEnd()}... (cut)` : flat;
}

function mapWorkout(
  event: IntervalsEvent,
  pairedId: string | null,
  activity: IntervalsActivity | undefined,
  today: string,
): PlannedWorkout {
  const date = eventDate(event);
  const type = event.type ?? "Workout";
  const name = event.name ?? `Planned ${type}`;
  const distance = orNull(event.distance);
  const steps = readWorkoutSteps(event.workout_doc);
  const lines = steps.map(workoutStepLine);
  const targets = stepTargets(steps);
  const description = shortenText(
    event.description,
    targets === "all" ? DESCRIPTION_CHARS : TARGET_DESCRIPTION_CHARS,
  );
  const named =
    distance === null ? null : nameDistanceMismatchM(name, distance);
  const done = activity ? doneActivity(activity) : null;
  return {
    event_id: event.id,
    date,
    type,
    name,
    status: pairedId !== null ? "done" : date < today ? "not_done" : "to_do",
    planned_distance_km: distance === null ? null : km(distance),
    planned_time_s: orNull(event.moving_time),
    planned_load: orNull(event.icu_training_load),
    steps:
      lines.length > MAX_STEP_LINES
        ? [
            ...lines.slice(0, MAX_STEP_LINES),
            `and ${lines.length - MAX_STEP_LINES} more steps`,
          ]
        : lines,
    target_source:
      targets === "all"
        ? "steps"
        : targets === "some"
          ? "some_steps"
          : description || hasStepText(steps)
            ? "text"
            : "none",
    description,
    activity_id: pairedId,
    done,
    // With no load on either side, intervals.icu's figure has nothing behind it (#580).
    load_vs_planned_pct:
      done?.load != null &&
      orNull(event.icu_training_load) !== null &&
      activity?.compliance != null
        ? round(activity.compliance)
        : null,
    warning:
      named !== null && distance !== null
        ? `The name says ${km(named)} km, but intervals.icu stores ${km(distance)} km for this workout. The planned totals use the stored distance.`
        : null,
  };
}

/** The parts of a planned workout that say what one run was meant to be. */
export type WorkoutPlan = Pick<
  PlannedWorkout,
  | "event_id"
  | "date"
  | "name"
  | "planned_distance_km"
  | "planned_time_s"
  | "planned_load"
  | "steps"
  | "target_source"
  | "description"
  | "load_vs_planned_pct"
  | "warning"
>;

/** `event` as the plan of `activity`, the run that completed it (#587). */
export function planOfActivity(
  event: IntervalsEvent,
  activity: IntervalsActivity,
): WorkoutPlan {
  const {
    type: _type,
    status: _status,
    activity_id: _id,
    done: _done,
    ...plan
  } = mapWorkout(event, activity.id, activity, eventDate(event));
  // With a target on every main step the steps say it all.
  return plan.target_source === "steps" ? { ...plan, description: null } : plan;
}

/** Joins `events` and `activities` over `oldest` to `newest` (inclusive). */
export function planAgainstDone({
  events,
  activities,
  oldest,
  newest,
  today,
}: {
  events: IntervalsEvent[];
  /** Null when they could not be read: statuses still stand, totals do not. */
  activities: IntervalsActivity[] | null;
  oldest: string;
  newest: string;
  today: string;
}): PlanAgainstDone {
  const planned = events
    .filter((e) => eventDate(e) >= oldest && eventDate(e) <= newest)
    .sort((a, b) => a.start_date_local.localeCompare(b.start_date_local));
  const recorded =
    activities &&
    [...activities].sort((a, b) =>
      a.start_date_local.localeCompare(b.start_date_local),
    );
  const byId = new Map(recorded?.map((a) => [a.id, a]));
  // intervals.icu writes the pair on both records; either one is enough.
  const pairOf = new Map<number, string>();
  for (const e of planned) {
    const id =
      e.paired_activity_id ??
      recorded?.find((a) => a.paired_event_id === e.id)?.id;
    if (id != null) pairOf.set(e.id, String(id));
  }
  const paired = new Set(pairOf.values());
  const runs = recorded?.filter(isRunType) ?? null;
  // Every run, and another sport only where it can explain an open workout.
  const openTypes = new Set(
    planned
      .filter((e) => !pairOf.has(e.id) && eventDate(e) <= today)
      .map((e) => e.type ?? ""),
  );
  const others =
    recorded?.filter(
      (a) =>
        !paired.has(a.id) &&
        (isRunType(a) ||
          a.paired_event_id != null ||
          openTypes.has(a.type ?? "")),
    ) ?? null;

  const weeks: PlannedWeek[] = [];
  for (
    let monday = startOfWeekMonday(oldest);
    monday <= newest;
    monday = addDays(monday, 7)
  ) {
    const sunday = addDays(monday, 6);
    const inWeek = (date: string) => date >= monday && date <= sunday;
    const weekPlan = planned.filter(
      (e) => isRunType(e) && inWeek(eventDate(e)),
    );
    const open = weekPlan.filter((e) => !pairOf.has(e.id));
    const toDo = open.filter((e) => eventDate(e) >= today);
    // A week that has not started has nothing done yet, which is not "0 km done".
    const weekRuns =
      monday > today
        ? null
        : (runs?.filter((a) => inWeek(activityDate(a))) ?? null);
    weeks.push({
      week_starting: monday,
      from: monday < oldest ? oldest : monday,
      to: sunday > newest ? newest : sunday,
      whole_week: monday >= oldest && sunday <= newest,
      planned_runs: weekPlan.length,
      planned_km: km(sum(weekPlan, (e) => e.distance)),
      planned_time_s: sum(weekPlan, (e) => e.moving_time),
      planned_load: round(sum(weekPlan, (e) => e.icu_training_load)),
      planned_runs_without_distance: weekPlan.filter(
        (e) => orNull(e.distance) === null,
      ).length,
      planned_runs_without_load: weekPlan.filter(
        (e) => orNull(e.icu_training_load) === null,
      ).length,
      planned_runs_done: weekPlan.length - open.length,
      planned_runs_not_done: open.length - toDo.length,
      planned_runs_to_do: toDo.length,
      to_do_km: km(sum(toDo, (e) => e.distance)),
      to_do_time_s: sum(toDo, (e) => e.moving_time),
      runs_done: weekRuns?.length ?? null,
      unplanned_runs:
        weekRuns?.filter((a) => !paired.has(a.id) && a.paired_event_id == null)
          .length ?? null,
      done_km: weekRuns && km(sum(weekRuns, (a) => a.distance)),
      done_time_s: weekRuns && sum(weekRuns, (a) => a.moving_time),
      done_load: weekRuns && round(sum(weekRuns, (a) => a.icu_training_load)),
      runs_without_load: weekRuns?.filter(isLoadMissing).length ?? null,
    });
  }

  return {
    workouts: planned.map((e) => {
      const id = pairOf.get(e.id) ?? null;
      return mapWorkout(e, id, id === null ? undefined : byId.get(id), today);
    }),
    others:
      others?.map((a) => ({
        ...doneActivity(a),
        linked_event_id: a.paired_event_id ?? null,
      })) ?? null,
    weeks,
  };
}
