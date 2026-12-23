import { z } from "zod";
import { PLAN_GAP_DAYS } from "../calendarPlan";
import { CallCancelledError } from "../callScope";
import { getTimeZone } from "../config";
import { formatDuration } from "../formatters";
import {
  type IntervalsActivity,
  listActivities,
  listPlannedWorkouts,
} from "../intervalsClient";
import {
  type DoneActivity,
  eventDate,
  type OtherActivity,
  type PlanAgainstDone,
  type PlannedWeek,
  type PlannedWorkout,
  planAgainstDone,
} from "../plannedWorkouts";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import {
  addDays,
  dateInputSchema,
  startOfWeekMonday,
  todayLocal,
  validateRange,
} from "../utils/localDate";
import { READ_ONLY } from "./_annotations";
import { prefixedErrorText, toolErrorText, unavailableReason } from "./_errors";
import { fitListToBudget } from "./_responseBudget";
import { PlannedWorkoutsOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "get-planned-workouts";

const description = `
Shows the athlete's planned workouts from the intervals.icu calendar and what
was done against each. Use it for "what am I running today?", "what's my
workout tomorrow?", "how is this week going against the plan?" or "did I do
last week's sessions?". With no dates it covers this week from Monday to 6
days after today, which answers all but the last in one call.

Each workout has its date, distance, time, planned load, steps with targets,
description, and a status: done, to do or not done. A done workout has the
activity id, the day it was done and what was run. Runs that completed none of
them are listed too, with run totals per week.

For how a completed run went, pass its activity id to get-running-summary or
get-interval-analysis. For where to run a planned run, use suggest-run-route.
For form if the plan is followed, use get-fitness-trend with calendarPlan.

Notes:
- "Not done" means that no activity is paired with the workout in
  intervals.icu. It can have been moved or done unpaired, so do not call it
  missed; check other_activities near that day. The same goes for a workout
  still "to do" today.
- When main steps have no target, it can be in the step text or description.
  Quote that; do not work out a pace.
- load_vs_planned_pct compares training load only. For whether the target
  paces were hit, use get-interval-analysis.
- The calendar can hold less than the full plan: the reply gives its last
  planned day. Races and notes on the calendar are not read.
- It never changes the plan. That is done in the app that writes it, such as
  RunFun.
`;

/** Six weeks: a training block, inside the response budget with every step. */
const MAX_RANGE_DAYS = 42;
/** Days after today the default window reaches. */
const DAYS_AHEAD = 6;

const inputSchema = z.object({
  oldest: dateInputSchema
    .optional()
    .describe(
      "First day, YYYY-MM-DD. Defaults to the Monday of this week, or of newest's week when newest is earlier.",
    ),
  newest: dateInputSchema
    .optional()
    .describe(
      `Last day, YYYY-MM-DD; can be in the future. Defaults to ${DAYS_AHEAD} days after today, or after oldest when oldest is later. At most ${MAX_RANGE_DAYS} days in all.`,
    ),
});

type GetPlannedWorkoutsInput = z.infer<typeof inputSchema>;
type PlannedWorkoutsResponse = z.infer<typeof PlannedWorkoutsOutputSchema>;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Wed 2026-12-23", so a plan reads by weekday. */
const dayLabel = (ymd: string) =>
  `${WEEKDAYS[new Date(`${ymd}T00:00:00Z`).getUTCDay()]} ${ymd}`;

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

const amounts = (parts: (string | null)[]) => parts.filter(Boolean).join(", ");

function doneText(a: DoneActivity): string {
  const numbers = amounts([
    a.distance_km === null ? null : `${a.distance_km} km`,
    a.moving_time_s === null ? null : formatDuration(a.moving_time_s),
    a.pace_min_per_km && `${a.pace_min_per_km} /km`,
    a.pace_min_per_100m && `${a.pace_min_per_100m} /100m`,
    a.speed_kmh === null ? null : `${a.speed_kmh} km/h`,
    a.load === null ? "no training load" : `load ${Math.round(a.load)}`,
  ]);
  return `${numbers} [${a.activity_id}]`;
}

const STATUS_TEXT: Record<PlannedWorkout["status"], string> = {
  done: "done",
  to_do: "to do",
  not_done: "not done",
};

function workoutLines(w: PlannedWorkout): string[] {
  const planned = amounts([
    w.planned_distance_km === null ? null : `${w.planned_distance_km} km`,
    w.planned_time_s === null ? null : formatDuration(w.planned_time_s),
    w.planned_load === null ? null : `load ${Math.round(w.planned_load)}`,
  ]);
  const lines = [
    `${dayLabel(w.date)} ${w.type} "${w.name}": ${STATUS_TEXT[w.status]}${planned ? `; planned ${planned}` : ""}`,
  ];
  if (w.status === "done") {
    const load =
      w.load_vs_planned_pct === null
        ? ""
        : `, load ${w.load_vs_planned_pct}% of planned`;
    lines.push(
      w.done
        ? `  did ${doneText(w.done)}${load}${w.done.date === w.date ? "" : `, on ${dayLabel(w.done.date)}`}`
        : `  did [${w.activity_id}], which is not among the activities read`,
    );
  }
  if (w.steps.length > 0) lines.push(`  steps: ${w.steps.join("; ")}`);
  if (w.target_source === "text")
    lines.push(
      "  no main step has a set target; any target is in the step text or description",
    );
  if (w.target_source === "some_steps")
    lines.push(
      "  some main steps have no set target; look in the step text or description",
    );
  if (w.target_source === "none")
    lines.push("  no target is set for the main steps");
  if (w.description) lines.push(`  description: "${w.description}"`);
  if (w.warning) lines.push(`  ${w.warning}`);
  return lines;
}

const otherLine = (a: OtherActivity) =>
  `${dayLabel(a.date)} ${a.type} "${a.name}": ${
    a.linked_event_id === null
      ? "not linked to a planned workout"
      : "linked to a calendar event, but not as the activity of a workout listed here"
  }; did ${doneText(a)}`;

function weekLine(w: PlannedWeek): string {
  const gaps = amounts([
    w.planned_runs_without_distance > 0
      ? `${plural(w.planned_runs_without_distance, "run")} with no distance`
      : null,
    w.planned_runs_without_load > 0
      ? `${plural(w.planned_runs_without_load, "run")} with no load`
      : null,
  ]);
  const scope = w.whole_week ? "" : ` (${w.from} to ${w.to} only)`;
  const plan =
    w.planned_runs === 0
      ? "no planned runs"
      : `planned ${plural(w.planned_runs, "run")}, ${amounts([`${w.planned_km} km`, formatDuration(w.planned_time_s), `load ${w.planned_load}`])}${gaps ? ` (too low: ${gaps})` : ""} (${amounts(
          [
            `${w.planned_runs_done} done`,
            w.planned_runs_not_done > 0
              ? `${w.planned_runs_not_done} not done`
              : null,
            w.planned_runs_to_do > 0
              ? `${w.planned_runs_to_do} to do, ${w.to_do_km} km, ${formatDuration(w.to_do_time_s)}`
              : null,
          ],
        )})`;
  const missing = w.runs_without_load
    ? ` (too low: ${plural(w.runs_without_load, "run")} with no load)`
    : "";
  const done =
    w.runs_done === null
      ? null
      : w.runs_done === 0
        ? "no runs recorded"
        : `ran ${plural(w.runs_done, "time")}, ${amounts([`${w.done_km} km`, formatDuration(w.done_time_s), `load ${w.done_load}`])}${missing}${w.unplanned_runs ? `, ${w.unplanned_runs} of them unplanned` : ""}`;
  return `Week of ${w.week_starting}${scope}, runs only: ${[plan, done].filter(Boolean).join("; ")}.`;
}

function todayLine(
  response: PlannedWorkoutsResponse,
  { workouts: all, others }: PlanAgainstDone,
) {
  if (response.planned_today === null) return null;
  const label = `Today (${dayLabel(response.today)})`;
  // Also what was recorded today for another day's workout, or for none.
  const extra = [
    ...all.flatMap((w) => (w.done && w.date !== w.done.date ? [w.done] : [])),
    ...(others ?? []),
  ]
    .filter((a) => a.date === response.today)
    .map((a) => `"${a.name}" [${a.activity_id}]`);
  const also =
    extra.length > 0 ? ` Also recorded today: ${extra.join("; ")}.` : "";
  if (response.planned_today === 0)
    return `${label}: nothing is planned.${also}`;
  const list = all
    .filter((w) => w.date === response.today)
    .map((w) => `"${w.name}", ${STATUS_TEXT[w.status]}`);
  return `${label}: ${list.join("; ")}.${also}`;
}

function planEndLine(response: PlannedWorkoutsResponse): string | null {
  const { checked_to, last_planned_date, newest } = response;
  if (checked_to === null) return null;
  const more = "The app that writes the plan may hold later workouts.";
  if (last_planned_date === null)
    return `The calendar has no planned workout in these dates or up to ${checked_to}. ${more}`;
  return last_planned_date > newest
    ? `The calendar has planned workouts after these dates too, the last found on ${last_planned_date} (read to ${checked_to}).`
    : `The last planned workout on the calendar is on ${last_planned_date} (read to ${checked_to}). ${more}`;
}

type Item = PlannedWorkout | OtherActivity;
const isWorkout = (item: Item): item is PlannedWorkout => "status" in item;
const isOther = (item: Item): item is OtherActivity => !isWorkout(item);

/** The reply, with the latest days cut first when it would be too large. */
function buildResponse(
  plan: PlanAgainstDone,
  base: Pick<
    PlannedWorkoutsResponse,
    "oldest" | "newest" | "today" | "last_planned_date" | "checked_to"
  >,
  warnings: string[],
): { text: string; structured: PlannedWorkoutsResponse } {
  const { today, oldest, newest } = base;
  // A stable sort: on one day the planned workout comes before other runs.
  const items: Item[] = [...plan.workouts, ...(plan.others ?? [])].sort(
    (a, b) => a.date.localeCompare(b.date),
  );
  return fitListToBudget(items.length, (n) => {
    const shown = items.slice(0, n);
    const cut = items[n];
    const structured: PlannedWorkoutsResponse = {
      ...base,
      planned_today:
        today >= oldest && today <= newest
          ? plan.workouts.filter((w) => w.date === today).length
          : null,
      count: plan.workouts.length,
      truncated: cut !== undefined,
      workouts: shown.filter(isWorkout),
      other_activities: plan.others && shown.filter(isOther),
      weeks: plan.weeks,
      units: {
        distance: "km",
        time: "s",
        pace: "min/km",
        swim_pace: "min/100m",
        speed: "km/h",
      },
      warnings: cut
        ? [
            ...warnings,
            `The list stops early to stay under the response size limit. For the rest, call ${name} with oldest ${cut.date} and newest ${newest}. The totals per week cover every day.`,
          ]
        : warnings,
    };
    const text = [
      `Plan and runs, ${oldest} to ${newest}`,
      todayLine(structured, plan),
      ...plan.weeks.map(weekLine),
      planEndLine(structured),
      ...structured.warnings,
      "",
      ...shown.flatMap((item) =>
        isWorkout(item) ? workoutLines(item) : [otherLine(item)],
      ),
    ]
      .filter((line) => line !== null)
      .join("\n")
      .trimEnd();
    return { text, structured };
  });
}

export const getPlannedWorkoutsTool = {
  name,
  title: "Planned workouts",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: PlannedWorkoutsOutputSchema,
  execute: async (
    input: GetPlannedWorkoutsInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    const today = todayLocal(getTimeZone());
    const later = (a: string, b: string) => (a > b ? a : b);
    const newest =
      input.newest ?? addDays(later(input.oldest ?? today, today), DAYS_AHEAD);
    const oldest =
      input.oldest ?? startOfWeekMonday(newest < today ? newest : today);
    const rangeError = validateRange(oldest, newest, MAX_RANGE_DAYS);
    if (rangeError) {
      return {
        content: [
          {
            type: "text" as const,
            text: prefixedErrorText(rangeError.message),
          },
        ],
        isError: true,
      };
    }

    try {
      progress(`Reading the plan and runs, ${oldest} to ${newest}`);
      // Past dates need no look ahead for where the plan ends.
      const checkedTo = newest < today ? null : addDays(newest, PLAN_GAP_DAYS);
      const warnings: string[] = [];
      const readActivities = async (): Promise<IntervalsActivity[] | null> => {
        if (oldest > today) return [];
        try {
          return await listActivities(
            apiKey,
            { oldest, newest: newest < today ? newest : today },
            progress,
          );
        } catch (error) {
          if (error instanceof CallCancelledError) throw error;
          const message =
            error instanceof Error ? error.message : String(error);
          console.error(`${name}: activities read failed: ${message}`);
          warnings.push(
            `The activities could not be read (${unavailableReason(error)}), so what was run is left out. "Done" still comes from the calendar.`,
          );
          return null;
        }
      };
      const [events, activities] = await Promise.all([
        listPlannedWorkouts(apiKey, { oldest, newest: checkedTo ?? newest }),
        readActivities(),
      ]);
      const plan = planAgainstDone({
        events,
        activities,
        oldest,
        newest,
        today,
      });
      const { text, structured } = buildResponse(
        plan,
        {
          oldest,
          newest,
          today,
          last_planned_date:
            checkedTo === null
              ? null
              : (events.map(eventDate).sort().at(-1) ?? null),
          checked_to: checkedTo,
        },
        warnings,
      );
      warnOnSchemaDrift(name, PlannedWorkoutsOutputSchema, structured);
      return {
        content: [{ type: "text" as const, text }],
        structuredContent: structured,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, {
              context: "read the planned workouts",
              notFound: "No calendar was found for this athlete.",
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
