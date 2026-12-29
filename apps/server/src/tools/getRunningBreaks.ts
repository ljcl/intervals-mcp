import { z } from "zod";
import { getTimeZone } from "../config";
import { formatDuration } from "../formatters";
import { listActivities, MAX_WINDOW_DAYS } from "../intervalsClient";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import {
  BREAK_LOOKBACK_DAYS,
  DEFAULT_BREAK_DAYS,
  findBreaks,
  MAX_RETURN_WEEKS,
  NOTE_DAYS_BEFORE,
  type RunningBreak,
} from "../runningBreaks";
import { localDate } from "../runTotals";
import { addDays, daysBetween, todayLocal } from "../utils/localDate";
import { isPaceActivity } from "../utils/running";
import { READ_ONLY } from "./_annotations";
import { toolErrorText } from "./_errors";
import { fitListToBudget } from "./_responseBudget";
import { formatScore } from "./getWellness";
import { RunningBreaksOutputSchema, warnOnSchemaDrift } from "./outputs";
import { readWellnessComments } from "./searchWellnessComments";

const name = "get-running-breaks";
/** With the days read before it, the most that two list requests hold. */
const DEFAULT_DAYS = 2 * MAX_WINDOW_DAYS - BREAK_LOOKBACK_DAYS;
const MAX_DAYS = 3650;
/** Breaks listed, newest first; `break_count` has them all. */
const MAX_BREAKS = 12;

const description = `
Lists each break from running and the return after it: "how long did it take
me to get back after my last break?", "when did I stop running last year, and
for how long?" or "how did I build up again after my injury?". For each break:
its days, the weekly distance in the 4 weeks before, the distance of each week
after, how many weeks passed until the weekly distance was back, the other
training in the break, and the wellness notes around its start.

For a niggle and the training before it, use search-wellness-comments with
episodes; for streaks and totals of a year, get-running-recap; for weekly
volume now, get-training-load.

Notes:
- A break is ${DEFAULT_BREAK_DAYS} or more days in a row with no run (minDays). Runs are Run,
  TrailRun and VirtualRun. Days before the first known run are not a break.
- Weeks back count from the first run after the break, not from Monday. The
  level is back in the first week with at least the weekly distance from
  before. That is one week of distance only: it does not say that pace or
  fitness is back.
- A return that is not back yet says so. With no fair level from before (the
  first runs known, another break in those 4 weeks, or no distances) none is
  counted. A
  break that goes on has no return. Today is not counted as a day without a run.
- Wellness notes are quoted as they stand near the start. They are not a
  known cause.
- State what happened. Do not tell the athlete how fast to come back.
`;

const inputSchema = z.object({
  days: z
    .number()
    .int()
    .positive()
    .max(MAX_DAYS)
    .default(DEFAULT_DAYS)
    .describe(
      `How many days back to look; a break that began earlier but reaches into them counts (default: ${DEFAULT_DAYS}, max: ${MAX_DAYS}).`,
    ),
  minDays: z
    .number()
    .int()
    .min(5)
    .max(90)
    .default(DEFAULT_BREAK_DAYS)
    .describe(
      `Days in a row with no run that count as a break (default: ${DEFAULT_BREAK_DAYS}, 5 to 90).`,
    ),
});

type GetRunningBreaksInput = z.input<typeof inputSchema>;
type Result = z.infer<typeof RunningBreaksOutputSchema>;
type BreakRow = Result["breaks"][number];

const plural = (n: number, word: string, many = `${word}s`) =>
  `${n} ${n === 1 ? word : many}`;

const breakFields = (b: RunningBreak): BreakRow => ({
  last_run_before: b.lastRun,
  start: b.start,
  end: b.end,
  days: b.days,
  first_run_after: b.returnRun,
  before_km_per_week: b.beforeKmPerWeek,
  before_note: b.beforeNote,
  return_status: b.status,
  weeks_to_level: b.weeksToLevel,
  return_weeks: b.returnWeeks.map((w) => ({
    week: w.week,
    start: w.start,
    days: w.days,
    runs: w.runs,
    distance_km: w.km,
  })),
  other_training: {
    activities: b.otherTraining.activities,
    moving_time_s: Math.round(b.otherTraining.seconds),
    load: b.otherTraining.load,
    without_load: b.otherTraining.withoutLoad,
    types: b.otherTraining.types,
  },
  strava_unreadable: b.stravaStubs,
  distance_unknown: b.distanceUnknown,
  wellness_notes: b.notes,
  wellness_notes_left_out: b.notesLeftOut,
});

export const getRunningBreaksTool = {
  name,
  title: "Running breaks",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: RunningBreaksOutputSchema,
  execute: async (
    {
      days = DEFAULT_DAYS,
      minDays = DEFAULT_BREAK_DAYS,
    }: GetRunningBreaksInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    try {
      const today = todayLocal(getTimeZone());
      const oldest = addDays(today, 1 - days);
      const readFrom = addDays(oldest, -BREAK_LOOKBACK_DAYS);
      const activities = await listActivities(
        apiKey,
        { oldest: readFrom, newest: today },
        progress,
      );
      const { rows: wellness } = await readWellnessComments(
        apiKey,
        today,
        addDays(readFrom, -NOTE_DAYS_BEFORE),
        progress,
      );
      const breaks = findBreaks(activities, wellness, {
        oldest,
        today,
        minDays,
      });

      const runDates = activities
        .filter((a) => a.source !== "STRAVA" && isPaceActivity(a.type ?? ""))
        .map(localDate)
        .sort();
      const firstRun = runDates[0] ?? null;
      const warnings: string[] = [];
      if (firstRun && daysBetween(readFrom, firstRun) >= minDays) {
        warnings.push(
          `The first run found is on ${firstRun}. The days before it are not counted as a break. If you ran before ${readFrom}, use more days to see it.`,
        );
      }
      const stubs = activities.filter((a) => a.source === "STRAVA").length;
      if (stubs > 0) {
        warnings.push(
          `${plural(stubs, "activity", "activities")} synced from Strava ${stubs === 1 ? "is" : "are"} left out, because intervals.icu gives no data for them. A break that holds one may not be a break, and a week that holds one can be too low.`,
        );
      }

      const base = {
        oldest,
        newest: today,
        min_days: minDays,
        first_run_found: firstRun,
        break_count: breaks.length,
        warnings,
        units: { distance: "km" as const, time: "s" as const },
      };
      const listed = breaks.slice(0, MAX_BREAKS).map(breakFields);
      warnOnSchemaDrift(name, RunningBreaksOutputSchema, {
        ...base,
        breaks: listed,
      });
      const { text, structured } = fitListToBudget(listed.length, (n) => {
        const result: Result = { ...base, breaks: listed.slice(0, n) };
        return { text: render(result), structured: result };
      });
      return {
        content: [{ type: "text" as const, text }],
        structuredContent: structured,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, { context: "find running breaks" }),
          },
        ],
        isError: true,
      };
    }
  },
};

const BEFORE_NOTES = {
  no_earlier_run:
    "no run was found from before these 4 weeks, so this level can be too low",
  another_break: "another break lies in these 4 weeks, so this level is low",
  no_distance: "the runs in these 4 weeks have no distance",
} as const;

function returnText(b: BreakRow): string {
  switch (b.return_status) {
    case "still_in_break":
      return "Still in the break: no run since.";
    case "reached":
      return `Back to that distance in week ${b.weeks_to_level} after the return.`;
    case "next_break_first":
      return "Not back to that distance before the next break started.";
    case "no_level":
      return "Weeks back to that distance are not counted: it is not a fair level.";
    case "not_yet":
      return "Not back to that distance yet.";
  }
}

function renderBreak(b: BreakRow): string[] {
  const other = b.other_training;
  const lines = [
    "",
    `${b.start} to ${b.return_status === "still_in_break" ? "now" : b.end}: ${plural(b.days, "day")} without a run`,
    `  Before: ${b.before_km_per_week} km a week over the 4 weeks to ${b.last_run_before}${b.before_note ? ` (${BEFORE_NOTES[b.before_note]})` : ""}`,
    other.activities === 0
      ? "  Other training in the break: none recorded"
      : `  Other training in the break: ${plural(other.activities, "activity", "activities")} (${other.types.join(", ")}), ${formatDuration(other.moving_time_s)}, load ${other.load}${other.without_load > 0 ? ` (${other.without_load} with no load, counted as 0)` : ""}`,
  ];
  if (b.strava_unreadable > 0) {
    lines.push(
      `  ${plural(b.strava_unreadable, "Strava activity", "Strava activities")} in the break could not be read: one can be a run.`,
    );
  }
  lines.push(
    `  ${b.first_run_after ? `First run back on ${b.first_run_after}. ` : ""}${returnText(b)}`,
  );
  if (b.return_weeks.length > 0) {
    const weeks = b.return_weeks.map(
      (w) =>
        `week ${w.week}${w.days < 7 ? ` (${w.days} of 7 days)` : ""} ${w.distance_km} km`,
    );
    lines.push(`  Weeks back: ${weeks.join(", ")}`);
  }
  if (b.distance_unknown > 0) {
    lines.push(
      `  ${plural(b.distance_unknown, "activity", "activities")} in the weeks before and after ${b.distance_unknown === 1 ? "has" : "have"} no distance here (a run without one, or a Strava activity that could not be read), so a weekly distance can be too low.`,
    );
  }
  if (b.wellness_notes.length > 0) {
    lines.push("  Wellness notes near the start (not a known cause):");
    for (const n of b.wellness_notes) {
      const parts = [
        n.injury !== null && formatScore("injury", n.injury),
        n.comment,
      ];
      lines.push(`    ${n.date}: ${parts.filter(Boolean).join(". ")}`);
    }
    if (b.wellness_notes_left_out > 0) {
      lines.push(
        `    (${b.wellness_notes_left_out} more: get-wellness has each day)`,
      );
    }
  }
  return lines;
}

function render(result: Result): string {
  const { breaks, break_count: count } = result;
  const lines = [
    `Breaks of ${result.min_days} or more days without a run, ${result.oldest} to ${result.newest}: ${count}`,
    ...breaks.flatMap(renderBreak),
  ];
  if (count > 0) {
    lines.push(
      "",
      `Weeks count from the first run back; the first ${MAX_RETURN_WEEKS} are listed.`,
    );
  } else if (result.first_run_found === null) {
    lines.push("  No run was found in these days.");
  }
  if (count > breaks.length) {
    lines.push(
      `The newest ${breaks.length} of ${count} are listed. For fewer and longer ones, use a larger minDays.`,
    );
  }
  if (result.warnings.length > 0) {
    lines.push("", "Warnings", ...result.warnings.map((w) => `  - ${w}`));
  }
  return lines.join("\n");
}
