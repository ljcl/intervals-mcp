import { z } from "zod";
import { formatTemperatureAverage } from "../activityWeather";
import { getTimeZone } from "../config";
import { loadWellnessFitnessSeries } from "../fitnessTrendWellness";
import {
  activityDisplayName,
  formatDuration,
  formatSigned,
  round,
} from "../formatters";
import { type IntervalsActivity, listActivities } from "../intervalsClient";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import { localDate } from "../runTotals";
import {
  type BlockSpan,
  buildBlock,
  compareBlocks,
  resolveBlocks,
  type TrainingBlock,
} from "../trainingBlocks";
import { dateInputSchema, todayLocal } from "../utils/localDate";
import { READ_ONLY } from "./_annotations";
import { prefixedErrorText, toolErrorText } from "./_errors";
import {
  CompareTrainingBlocksOutputSchema,
  warnOnSchemaDrift,
} from "./outputs";

const name = "compare-training-blocks";
const DEFAULT_DAYS = 84;
const MAX_DAYS = 182;
/** Races listed per block, newest kept; `race_count` has them all. */
const MAX_RACES = 10;

const description = `
Compares two training blocks of the same length: "how does this build compare
with the one before my last marathon?", "am I where I was at this point before
my last race?" or "did I train more than last spring?". For each block and as
a difference: run distance, time, climb, load, runs per week, long runs, rep
sessions, easy/moderate/hard share, efficiency (pace at the same heart rate)
with its temperature, fitness (CTL) at the start and end, and races, then the
weeks side by side.

Set earlierEnd and laterEnd to the two race days, or to the last day of each
block. To find a past race's date, use list-activities with allHistory true
and minDistanceKm: a race that is not marked as one is missed by its race
filter. For one block and its trend, use get-training-load; for a
month or a year against the one before, get-running-recap; for two single
runs, compare-activities.

Notes:
- Weeks count back from each last day, not from Monday, so the same week
  before each race stands side by side.
- laterEnd can be a race still ahead. Both blocks then stop after the same
  number of days, today included.
- Runs are Run, TrailRun and VirtualRun. load and CTL are whole-body, from
  every sport; run_load is the runs only. Say which one a number is.
- The average long run leaves out runs marked as a race and each block's last
  week, which is race week. The totals keep both.
- The differences are facts about the training. They do not say that the
  athlete is fitter or will race faster.
`;

const inputSchema = z.object({
  earlierEnd: dateInputSchema.describe(
    "Last day of the earlier block (YYYY-MM-DD), usually its race day.",
  ),
  laterEnd: dateInputSchema
    .optional()
    .describe(
      "Last day of the later block (YYYY-MM-DD): a race day, past or still ahead. Default: today.",
    ),
  days: z
    .number()
    .int()
    .positive()
    .max(MAX_DAYS)
    .default(DEFAULT_DAYS)
    .describe(
      `Length of each block in days, rounded up to whole weeks (default: ${DEFAULT_DAYS} for 12 weeks, max: ${MAX_DAYS} for 26).`,
    ),
});

type CompareTrainingBlocksInput = z.input<typeof inputSchema>;

const raceRow = (a: IntervalsActivity) => ({
  id: a.id,
  date: localDate(a),
  name: activityDisplayName(a),
  distance_km: round((a.distance ?? 0) / 1000, 2),
  moving_time_s: Math.round(a.moving_time ?? 0),
});

/** A block on the wire. */
function blockFields(block: TrainingBlock) {
  const { totals, zones, efficiency, fitness, span } = block;
  return {
    start: span.start,
    end: span.end,
    read_through: span.readTo,
    runs: totals.runs,
    runs_per_week: block.runsPerWeek,
    distance_km: totals.distance_km,
    distance_km_per_week: block.kmPerWeek,
    moving_time_s: totals.moving_time_s,
    elevation_gain_m: totals.elevation_gain_m,
    average_pace_min_per_km: totals.average_pace_min_per_km,
    load: block.load,
    run_load: totals.load,
    longest_run: totals.longest_run,
    long_run_avg_km: block.longRunKm,
    long_runs: block.longRuns,
    rep_sessions: block.repSessions,
    intensity: zones && {
      easy_pct: zones.intensity.easyPct,
      moderate_pct: zones.intensity.moderatePct,
      hard_pct: zones.intensity.hardPct,
    },
    hr_zone_runs_left_out: block.zoneRunsLeftOut,
    efficiency: efficiency?.ef ?? null,
    efficiency_runs: efficiency?.runs ?? 0,
    ctl_start: fitness?.start ?? null,
    ctl_end: fitness?.end ?? null,
    race_count: block.races.length,
    races: block.races.slice(-MAX_RACES).map(raceRow),
  };
}

const plural = (n: number, word: string, many = `${word}s`) =>
  `${n} ${n === 1 ? word : many}`;

/** Warnings about one block, each led by which block it is. */
function blockWarnings(label: string, block: TrainingBlock): string[] {
  const warnings = block.missingLoad.map((w) => `${label} block: ${w}`);
  const stubs = block.stravaStubs;
  if (stubs > 0) {
    warnings.push(
      `${label} block: ${plural(stubs, "activity", "activities")} synced from Strava ${stubs === 1 ? "is" : "are"} not counted, because intervals.icu gives no data for them. The numbers of this block are too low.`,
    );
  }
  const empty = block.emptyFirstWeeks;
  if (empty > 0) {
    warnings.push(
      empty === block.weeks.length
        ? `${label} block: no activity with data from ${block.span.start} to ${block.span.readTo}, so there is nothing to compare with.`
        : `${label} block: no activity with data in its first ${plural(empty, "week")}, which count${empty === 1 ? "s" : ""} as 0. If the intervals.icu history starts later than ${block.span.start}, use fewer days.`,
    );
  }
  if (block.races.length > MAX_RACES) {
    warnings.push(
      `${label} block: the newest ${MAX_RACES} of its ${block.races.length} races are listed. For the rest, call list-activities with race true, oldest ${block.span.start} and newest ${block.span.readTo}.`,
    );
  }
  if (empty < block.weeks.length && block.totals.runs === 0) {
    warnings.push(
      `${label} block: no run from ${block.span.start} to ${block.span.readTo}, so the run numbers have nothing to compare with.`,
    );
  }
  return warnings;
}

async function loadBlock(
  apiKey: string,
  span: BlockSpan,
  progress: ReportProgress,
): Promise<TrainingBlock> {
  const range = { oldest: span.start, newest: span.readTo };
  progress(`Reading the block ${range.oldest} to ${range.newest}…`, {
    important: true,
  });
  const [activities, { lookback, series }] = await Promise.all([
    listActivities(apiKey, range, progress),
    loadWellnessFitnessSeries(apiKey, range, { lookbackDays: 1 }),
  ]);
  return buildBlock(activities, [...lookback, ...series], span);
}

export const compareTrainingBlocksTool = {
  name,
  title: "Compare training blocks",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: CompareTrainingBlocksOutputSchema,
  execute: async (
    { earlierEnd, laterEnd, days = DEFAULT_DAYS }: CompareTrainingBlocksInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    try {
      const today = todayLocal(getTimeZone());
      const pair = resolveBlocks({
        earlierEnd,
        laterEnd: laterEnd ?? today,
        weeks: Math.ceil(days / 7),
        today,
      });
      if ("error" in pair) {
        return {
          content: [
            { type: "text" as const, text: prefixedErrorText(pair.error) },
          ],
          isError: true,
        };
      }

      const [earlier, later] = await Promise.all([
        loadBlock(apiKey, pair.earlier, progress),
        loadBlock(apiKey, pair.later, progress),
      ]);
      const { change, temperature, splitLimitsDiffer } = compareBlocks(
        earlier,
        later,
      );

      const warnings: string[] = [];
      if (!pair.finished) {
        warnings.push(
          `The later block ends on ${pair.later.end} and is not over: both blocks are read for their first ${plural(pair.days, "day")} of ${pair.weeks * 7}.`,
        );
      }
      if (laterEnd === undefined) {
        warnings.push(
          "laterEnd was not given, so the later block ends today. If the earlier block ends with a race, its last weeks hold the taper and the race, and the later block has neither. For a build that is still going on, set laterEnd to the day of its race.",
        );
      }
      if (pair.readsToday) {
        warnings.push(
          `Today (${today}) counts in the later block with what is recorded so far.`,
        );
      }
      if (splitLimitsDiffer) {
        const limits = (b: TrainingBlock) =>
          b.splitLimits
            .map(([easy, moderate]) => `${easy} and ${moderate}`)
            .join(", then ") || "none";
        warnings.push(
          `Easy, moderate and hard did not have the same HR limits in all runs (top of easy and top of moderate, bpm; earlier block: ${limits(earlier)}; later block: ${limits(later)}), so their shares are not on one scale.`,
        );
      }
      const ctlApart = (["start", "end"] as const).filter(
        (at) =>
          earlier.fitness &&
          later.fitness &&
          change[at === "start" ? "ctlStart" : "ctlEnd"] === null,
      );
      if (ctlApart.length > 0) {
        warnings.push(
          `Fitness (CTL) at the ${ctlApart.join(" and the ")} is not compared: intervals.icu has no CTL for the same day of both blocks.`,
        );
      }
      warnings.push(
        ...blockWarnings("Earlier", earlier),
        ...blockWarnings("Later", later),
      );

      const result = {
        weeks: pair.weeks,
        days_compared: pair.days,
        finished: pair.finished,
        earlier: blockFields(earlier),
        later: blockFields(later),
        change: {
          runs: change.runs,
          distance_km: change.km,
          distance_pct: change.kmPct,
          moving_time_s: change.timeS,
          moving_time_pct: change.timePct,
          elevation_gain_m: change.elevationM,
          load: change.load,
          load_pct: change.loadPct,
          run_load: change.runLoad,
          run_load_pct: change.runLoadPct,
          long_run_avg_km: change.longRunKm,
          rep_sessions: change.repSessions,
          easy_pts: change.easyPts,
          moderate_pts: change.moderatePts,
          hard_pts: change.hardPts,
          efficiency_pct: change.efficiencyPct,
          ctl_start: change.ctlStart,
          ctl_end: change.ctlEnd,
        },
        efficiency_temperature: {
          earlier_c: temperature.earlier?.temperatureC ?? null,
          earlier_runs: temperature.earlier?.runs ?? 0,
          earlier_source: temperature.earlier?.source ?? null,
          later_c: temperature.later?.temperatureC ?? null,
          later_runs: temperature.later?.runs ?? 0,
          later_source: temperature.later?.source ?? null,
          change_c: temperature.changeC,
          not_compared: temperature.notCompared,
          weather_note: change.efficiencyPct === null ? null : temperature.note,
        },
        weekly: later.weeks.map((week, i) => {
          const side = (w: TrainingBlock["weeks"][number]) => ({
            start: w.start,
            runs: w.runs,
            distance_km: w.km,
            long_run_km: w.longRunKm,
            load: w.load,
          });
          return {
            weeks_to_end: pair.weeks - i,
            days: Math.min(7, pair.days - 7 * i),
            earlier: side(earlier.weeks[i]!),
            later: side(week),
          };
        }),
        warnings,
        units: {
          distance: "km" as const,
          time: "s" as const,
          elevation: "m" as const,
          pace: "min/km" as const,
          load: "intervals.icu training load" as const,
          efficiency: "m/min per beat" as const,
        },
      };

      warnOnSchemaDrift(name, CompareTrainingBlocksOutputSchema, result);
      return {
        content: [{ type: "text" as const, text: render(result, temperature) }],
        structuredContent: result,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, {
              context: `compare the training blocks ending ${earlierEnd} and ${laterEnd ?? "today"}`,
            }),
          },
        ],
        isError: true,
      };
    }
  },
};

type Result = z.infer<typeof CompareTrainingBlocksOutputSchema>;
type Side = Result["earlier"];

function render(
  result: Result,
  temperature: ReturnType<typeof compareBlocks>["temperature"],
): string {
  const { earlier, later, change } = result;
  const span = (s: Side) =>
    `${s.start} to ${s.read_through}${s.read_through === s.end ? "" : ` (ends ${s.end})`}`;
  /** "label: a, then b (difference)"; `of` gives null for an unknown side. */
  const line = (
    label: string,
    of: (s: Side) => string | null,
    difference: string | null,
  ) =>
    `  ${label}: ${of(earlier) ?? "unknown"}, then ${of(later) ?? "unknown"}${difference === null ? "" : ` (${difference})`}`;
  const signed = (n: number | null, unit = "", digits = 0) =>
    n === null ? null : `${formatSigned(n, digits)}${unit}`;
  const withPct = (text: string, pct: number | null) =>
    pct === null ? text : `${text}, ${formatSigned(pct, 1)}%`;
  const duration = (s: number) =>
    `${s < 0 ? "-" : "+"}${formatDuration(Math.abs(s))}`;

  const lines = [
    `Training blocks compared: ${plural(result.weeks, "week")} each${result.finished ? "" : `, the first ${plural(result.days_compared, "day")} of both`}`,
    `Earlier: ${span(earlier)}`,
    `Later: ${span(later)}`,
    "",
    "Runs (earlier, then later)",
    line(
      "Distance",
      (s) => `${s.distance_km} km (${s.distance_km_per_week} km/week)`,
      withPct(signed(change.distance_km, " km", 1)!, change.distance_pct),
    ),
    line(
      "Moving time",
      (s) => formatDuration(s.moving_time_s),
      withPct(duration(change.moving_time_s), change.moving_time_pct),
    ),
    line(
      "Runs",
      (s) => `${s.runs} (${s.runs_per_week}/week)`,
      signed(change.runs),
    ),
    line(
      "Average pace",
      (s) => s.average_pace_min_per_km && `${s.average_pace_min_per_km} /km`,
      null,
    ),
    line(
      "Climb",
      (s) => `${s.elevation_gain_m} m`,
      signed(change.elevation_gain_m, " m"),
    ),
    line(
      "Longest run",
      (s) =>
        s.longest_run &&
        `${s.longest_run.distance_km} km on ${s.longest_run.date}`,
      null,
    ),
    line(
      "Average weekly long run (no marked races, no last week)",
      (s) =>
        s.long_run_avg_km === null
          ? null
          : `${s.long_run_avg_km} km over ${plural(s.long_runs, "week")}`,
      signed(change.long_run_avg_km, " km", 1),
    ),
    line(
      "Rep sessions",
      (s) => `${s.rep_sessions}`,
      signed(change.rep_sessions),
    ),
    line(
      "Time in HR zones",
      (s) =>
        s.intensity &&
        `easy ${s.intensity.easy_pct}% / moderate ${s.intensity.moderate_pct}% / hard ${s.intensity.hard_pct}%${s.hr_zone_runs_left_out > 0 ? ` [${plural(s.hr_zone_runs_left_out, "run")} left out: no HR zone times, or a different zone count]` : ""}`,
      change.easy_pts === null
        ? null
        : `easy ${signed(change.easy_pts, "", 1)}, moderate ${signed(change.moderate_pts, "", 1)}, hard ${signed(change.hard_pts, "", 1)} points`,
    ),
    line(
      "Efficiency (grade-adjusted pace over HR, steady runs of 20+ min, higher is better)",
      (s) =>
        s.efficiency === null
          ? null
          : `${s.efficiency} from ${plural(s.efficiency_runs, "run")}`,
      signed(change.efficiency_pct, "%", 1),
    ),
  ];
  if (temperature.earlier || temperature.later) {
    lines.push(
      `  Temperature on those runs: ${formatTemperatureAverage(temperature.earlier, earlier.efficiency_runs)}, then ${formatTemperatureAverage(temperature.later, later.efficiency_runs)}${temperature.changeC === null ? "" : ` (${formatSigned(temperature.changeC, 1)} °C)`}`,
    );
  }
  const weather =
    result.efficiency_temperature.weather_note ??
    (change.efficiency_pct === null ? null : temperature.notCompared);
  if (weather) lines.push(`  ${weather}`);

  const ctl = (point: Side["ctl_start"]) =>
    point && `${point.ctl} on ${point.date}`;
  lines.push(
    line(
      "Run load",
      (s) => `${s.run_load}`,
      withPct(signed(change.run_load)!, change.run_load_pct),
    ),
    "",
    "Whole body, every sport (earlier, then later)",
    line(
      "Load",
      (s) => `${s.load}`,
      withPct(signed(change.load)!, change.load_pct),
    ),
    line(
      "Fitness (CTL) at the start",
      (s) => ctl(s.ctl_start),
      signed(change.ctl_start, "", 1),
    ),
    line(
      result.finished
        ? "Fitness (CTL) at the end"
        : "Fitness (CTL) at the last day compared",
      (s) => ctl(s.ctl_end),
      signed(change.ctl_end, "", 1),
    ),
  );

  const races = [
    ...earlier.races.map((r) => ({ ...r, block: "earlier" })),
    ...later.races.map((r) => ({ ...r, block: "later" })),
  ];
  if (races.length > 0) {
    lines.push("", "Runs marked as a race");
    for (const r of races) {
      lines.push(
        `  ${r.date} (${r.block} block) ${r.name}: ${r.distance_km} km in ${formatDuration(r.moving_time_s)} moving [${r.id}]`,
      );
    }
  }

  if (result.warnings.length > 0) {
    lines.push("", "Warnings", ...result.warnings.map((w) => `  - ${w}`));
  }

  lines.push(
    "",
    "Weeks (counted back from each block's last day; load is every sport)",
  );
  for (const week of result.weekly) {
    const side = (w: typeof week.later) =>
      `${w.distance_km} km in ${plural(w.runs, "run")}${w.long_run_km === null ? "" : `, longest ${w.long_run_km} km`}, load ${w.load}`;
    const label =
      week.weeks_to_end === 1 ? "Last week" : `Week ${week.weeks_to_end} to go`;
    lines.push(
      `  ${label}${week.days < 7 ? ` (${week.days} of 7 days)` : ""}: ${side(week.earlier)} | ${side(week.later)}`,
    );
  }
  return lines.join("\n");
}
