import { z } from "zod";
import { CallCancelledError } from "../callScope";
import { getTimeZone } from "../config";
import { activityDisplayName, formatDuration, round } from "../formatters";
import {
  getAthletePaceCurves,
  type IntervalsActivity,
  listActivities,
} from "../intervalsClient";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import {
  buildRecap,
  MAX_RECAP_DAYS,
  type Recap,
  type RecapPeriod,
  resolveRecapPeriod,
  type Streak,
} from "../runningRecap";
import {
  aggregateRunTotals,
  formatBucketLine,
  formatChangeLine,
  localDate,
  type RunTotals,
} from "../runTotals";
import { weekDistanceKm } from "../trainingLoad";
import { dateInputSchema, todayLocal } from "../utils/localDate";
import { READ_ONLY } from "./_annotations";
import { prefixedErrorText, toolErrorText, unavailableReason } from "./_errors";
import { fitListToBudget } from "./_responseBudget";
import { curveEfforts, DEFAULT_DISTANCES } from "./getBestEfforts";
import {
  type RunningRecapOutput,
  RunningRecapOutputSchema,
  warnOnSchemaDrift,
} from "./outputs";

const name = "get-running-recap";

const description = `
Recaps a month, a year or any range of running in one call: "how was my
year of running?", "what was my biggest month?", "how did this month
compare with last month?", "what is my longest running streak this year?".
Returns the totals and the change on the period before, one row per calendar
month, the biggest month and week, active days, the longest day and week
streaks, the longest and hilliest run, runs marked as a race, and the best
times set in the period from 400 m to marathon, each marked when it is still
the all-time best.

For totals of every sport, or a range over ${MAX_RECAP_DAYS} days, use get-athlete-stats.
For weekly volume trends and volume-spike warnings, use get-training-load.
For best times month by month, use get-best-efforts with progression.

Notes:
- The default is this year so far. For a past month or year give oldest and
  newest, for example its first and last day.
- Whole calendar months are compared with as many months before them (a year
  with the year before), any other range with the same number of days before it.
- An unfinished period is marked in progress, and is compared with the same
  number of days from the start of the period before, or all of it when that is
  shorter. Say so, and do not compare it with a full month or year.
- Weeks are Monday to Sunday. Every number counts only days inside the
  period, so a week across its edge counts its days inside and is marked, and
  a streak is cut there too.
- Runs only (Run, TrailRun, VirtualRun), with run-only load. Runs with no
  training load are counted in load_missing, and that load is too low.
- A month with no runs is a row of zeros. Activities synced from Strava are
  left out: intervals.icu gives no data for them here.
- Month distance and climb are rounded: sums can differ from the total.
`;

const GetRunningRecapInputSchema = z.object({
  period: z
    .enum(["month", "year"])
    .optional()
    .describe(
      "The current calendar month or year so far. Default: year. Do not send it with oldest.",
    ),
  oldest: dateInputSchema
    .optional()
    .describe(
      `First day (YYYY-MM-DD) of another period, such as a past month or year. At most ${MAX_RECAP_DAYS} days.`,
    ),
  newest: dateInputSchema
    .optional()
    .describe(
      "Last day (YYYY-MM-DD) of that period. Defaults to today; needs oldest.",
    ),
});

type GetRunningRecapInput = z.infer<typeof GetRunningRecapInputSchema>;

type RecapBest = NonNullable<RunningRecapOutput["bests"]>["efforts"][number];

/**
 * The best times set in the period, beside the period before and the all-time
 * best, from one pace-curve request with three ranges (docs/api-notes.md,
 * #400). A failed read returns the reason instead of failing the recap, whose
 * totals need no curve.
 */
async function readBests(
  apiKey: string,
  { oldest, through, previous }: RecapPeriod,
): Promise<Pick<RunningRecapOutput, "bests" | "warnings">> {
  const current = `r.${oldest}.${through}`;
  const before = `r.${previous.oldest}.${previous.newest}`;
  try {
    const curves = await getAthletePaceCurves(apiKey, {
      type: "Run",
      curves: ["all", current, before],
    });
    const read = (id: string) =>
      curveEfforts(
        curves,
        curves.list.find((c) => c.id === id),
        DEFAULT_DISTANCES,
        1,
        false,
      );
    const now = read(current);
    const allTime = read("all").best_efforts;
    const earlier = read(before).best_efforts;
    const efforts = DEFAULT_DISTANCES.flatMap((distance): RecapBest[] => {
      const best = now.best_efforts[distance]?.[0];
      if (!best) return [];
      const record = allTime[distance]?.[0];
      return [
        {
          distance,
          time_seconds: best.time_seconds,
          time_formatted: best.time_formatted,
          pace_min_per_km: best.pace_min_per_km,
          date: best.date,
          activity_id: best.activity_id,
          activity_name: best.activity_name,
          race: best.race,
          all_time_best:
            record !== undefined && best.time_seconds <= record.time_seconds,
          previous_time_seconds: earlier[distance]?.[0]?.time_seconds ?? null,
        },
      ];
    });
    return { bests: { efforts, missing: now.missing }, warnings: [] };
  } catch (error) {
    // A cancelled call must stop here, not report missing bests.
    if (error instanceof CallCancelledError) throw error;
    console.error(
      `${name}: pace curve read failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return {
      bests: null,
      warnings: [
        `The best times could not be read: ${unavailableReason(error)}.`,
      ],
    };
  }
}

function runRef(a: IntervalsActivity) {
  return {
    id: a.id,
    date: localDate(a),
    name: activityDisplayName(a),
    distance_km: round((a.distance ?? 0) / 1000, 2),
    moving_time_s: a.moving_time ?? 0,
    elevation_gain_m: Math.round(a.total_elevation_gain ?? 0),
  };
}

function buildResponse(
  period: RecapPeriod,
  recap: Recap,
  previous: RunTotals,
  best: Awaited<ReturnType<typeof readBests>>,
  shownRaces: number,
): RunningRecapOutput {
  const week = recap.biggestWeek;
  return {
    period: {
      oldest: period.oldest,
      newest: period.newest,
      read_through: period.through,
      finished: period.finished,
      days: period.days,
      total_days: period.totalDays,
    },
    totals: recap.totals,
    previous: { ...period.previous, totals: previous },
    months: recap.months,
    biggest_month: {
      by_distance: recap.biggestMonthByDistance,
      by_time: recap.biggestMonthByTime,
    },
    active_days: recap.activeDays,
    longest_day_streak: recap.longestDayStreak,
    longest_week_streak: recap.longestWeekStreak,
    biggest_week: week && {
      week_starting: week.bucket.weekStarting,
      runs: week.bucket.runs,
      distance_km: weekDistanceKm(week.bucket),
      moving_time_s: week.bucket.timeS,
      complete: week.complete,
    },
    longest_run: recap.longestRun && runRef(recap.longestRun),
    hilliest_run: recap.hilliestRun && runRef(recap.hilliestRun),
    race_count: recap.races.length,
    races: recap.races.slice(0, shownRaces).map(runRef),
    ...best,
    units: { distance: "km", pace: "min/km", time: "s", elevation: "m" },
  };
}

type RunRef = RunningRecapOutput["races"][number];

const runLine = (r: RunRef) =>
  `${r.distance_km.toFixed(2)} km, ${formatDuration(r.moving_time_s)}, +${r.elevation_gain_m} m, ${r.date}, ${r.name} [${r.id}]`;

const dayCount = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** "5 days (2026-03-02 to 2026-03-06)", or the Mondays of the weeks. */
function streakText(streak: Streak, unit: "day" | "week"): string {
  const count = `${streak.length} ${unit}${streak.length === 1 ? "" : "s"}`;
  return unit === "day"
    ? `${count} (${streak.first} to ${streak.last})`
    : `${count} (weeks of ${streak.first} to ${streak.last})`;
}

function biggestMonthText({
  by_distance,
  by_time,
}: RunningRecapOutput["biggest_month"]): string {
  return by_distance === by_time
    ? `Biggest month: ${by_distance}, by distance and by time`
    : `Biggest month: ${by_distance ?? "none"} by distance, ${by_time ?? "none"} by time`;
}

function bestLines(r: RunningRecapOutput): string[] {
  if (!r.bests) return [];
  const lines = ["", "Best times set in the period (elapsed time)"];
  for (const b of r.bests.efforts) {
    const notes = [
      b.race ? "race" : null,
      b.all_time_best ? "all-time best" : null,
      b.previous_time_seconds != null
        ? `${formatDuration(b.previous_time_seconds)} in the period before`
        : null,
    ].filter(Boolean);
    lines.push(
      `${b.distance}: ${b.time_formatted} (${b.pace_min_per_km ?? "n/a"} /km), ${b.date}, ${b.activity_name} [${b.activity_id}]${notes.length > 0 ? ` (${notes.join("; ")})` : ""}`,
    );
  }
  if (r.bests.missing.length > 0) {
    lines.push(`No time at: ${r.bests.missing.join(", ")}`);
  }
  return lines;
}

/** Builds the tool's text response. Exported for direct testing. */
export function formatRecapText(r: RunningRecapOutput): string {
  const { period, previous, totals } = r;
  const state = period.finished
    ? dayCount(period.days)
    : `in progress, ${period.days} of ${dayCount(period.total_days)} through ${period.read_through}`;
  const before = `${previous.oldest} to ${previous.newest}`;
  // A shorter month before is read whole, so its days are not the first of it.
  const beforeDays = period.finished
    ? dayCount(previous.days)
    : `${previous.days < period.days ? "all" : "first"} ${dayCount(previous.days)}`;
  const asTotals = (t: RunTotals) => ({
    count: t.runs,
    distanceKm: t.distance_km,
    timeS: t.moving_time_s,
    load: t.load,
  });

  const lines = [
    `Running recap ${period.oldest} to ${period.newest} (${state}), run-only load`,
    formatBucketLine("Total", totals),
    formatBucketLine(
      `Period before, ${before} (${beforeDays})`,
      previous.totals,
    ),
    formatChangeLine(
      "Change on the period before",
      "runs",
      asTotals(totals),
      asTotals(previous.totals),
    ),
    `Active days: ${r.active_days} of ${period.days}`,
  ];
  if (r.longest_day_streak) {
    lines.push(
      `Longest day streak: ${streakText(r.longest_day_streak, "day")}`,
    );
  }
  if (r.longest_week_streak) {
    lines.push(
      `Longest week streak: ${streakText(r.longest_week_streak, "week")}`,
    );
  }
  const { by_distance, by_time } = r.biggest_month;
  if (r.months.length > 1 && (by_distance || by_time)) {
    lines.push(biggestMonthText(r.biggest_month));
  }
  const week = r.biggest_week;
  if (week) {
    lines.push(
      `Biggest week: week of ${week.week_starting}, ${week.distance_km.toFixed(2)} km, ${week.runs} ${week.runs === 1 ? "run" : "runs"}, ${formatDuration(week.moving_time_s)}${week.complete ? "" : " (only its days inside the period so far)"}`,
    );
  }
  if (r.longest_run) lines.push(`Longest run: ${runLine(r.longest_run)}`);
  if (r.hilliest_run) lines.push(`Hilliest run: ${runLine(r.hilliest_run)}`);

  if (r.race_count > 0) {
    lines.push("", `Races (${r.race_count})`, ...r.races.map(runLine));
    if (r.races.length < r.race_count) {
      lines.push(
        `Showing the newest ${r.races.length}. For the rest, call list-activities with type "runs", race true, oldest ${period.oldest}, newest ${period.read_through} and limit 200; its text names the next page.`,
      );
    }
  } else if (totals.runs > 0) {
    lines.push(
      "Races: none marked as a race in intervals.icu. A race that was not marked there is not counted.",
    );
  }
  lines.push(...bestLines(r));

  lines.push("", "By month");
  for (const month of r.months) {
    const cut = month.complete
      ? ""
      : ` (${month.oldest} to ${month.newest} only)`;
    lines.push(formatBucketLine(`${month.month}${cut}`, month));
  }
  if (r.warnings.length > 0) lines.push("", ...r.warnings);
  return lines.join("\n");
}

export const getRunningRecapTool = {
  name,
  title: "Running recap",
  description,
  inputSchema: GetRunningRecapInputSchema,
  outputSchema: RunningRecapOutputSchema,
  annotations: READ_ONLY,
  execute: async (
    input: GetRunningRecapInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    const period = resolveRecapPeriod(input, todayLocal(getTimeZone()));
    if ("error" in period) {
      return {
        content: [
          { type: "text" as const, text: prefixedErrorText(period.error) },
        ],
        isError: true,
      };
    }
    const { previous } = period;

    try {
      progress(`Fetching activities ${previous.oldest} to ${period.through}`);
      const activities = await listActivities(
        apiKey,
        { oldest: previous.oldest, newest: period.through },
        progress,
      );
      const recap = buildRecap(activities, period);
      const previousTotals = aggregateRunTotals(
        activities,
        previous.oldest,
        previous.newest,
      );

      // A period with no runs has no curve, so there is nothing to ask for.
      let best: Awaited<ReturnType<typeof readBests>> = {
        bests: { efforts: [], missing: [...DEFAULT_DISTANCES] },
        warnings: [],
      };
      if (recap.totals.runs > 0) {
        progress("Fetching the pace curves", { important: true });
        best = await readBests(apiKey, period);
      }

      // Races are the one list with no small limit: a year has at most 13
      // month rows and 10 distances.
      const { text, structured } = fitListToBudget(recap.races.length, (n) => {
        const response = buildResponse(period, recap, previousTotals, best, n);
        return { text: formatRecapText(response), structured: response };
      });
      warnOnSchemaDrift(name, RunningRecapOutputSchema, structured);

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
              context: `fetch the runs from ${period.oldest} to ${period.through}`,
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
