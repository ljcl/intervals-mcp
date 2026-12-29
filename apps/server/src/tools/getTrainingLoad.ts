import { z } from "zod";
import {
  formatTemperatureAverage,
  mostCommonTemperatureSource,
  SOURCE_TEXT,
  type TemperatureAverage,
  type TemperatureComparison,
  temperatureReading,
} from "../activityWeather";
import { getTimeZone } from "../config";
import { RUN_ONLY_RUNWAY_DAYS } from "../fitnessTrend";
import {
  activityDisplayName,
  formatDuration,
  formatSigned,
  round,
} from "../formatters";
import {
  isComparable,
  type LongRunHalf,
  longRunRows,
  longRunTemperatureSource,
  longRunTrend,
} from "../longRunProgress";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import {
  ABOVE_EASY_LIMIT_PCT,
  MAX_LISTED_STEADY_RUNS,
  MIN_LISTED_STEADY_RUNS,
  steadyRunIntensity,
} from "../steadyRunIntensity";
import {
  aggregateWeeks,
  baselineWeeks,
  DEFAULT_LOAD_DAYS,
  type EfficiencyHalf,
  efficiencyTrend,
  getWeekStart,
  hrZoneRunsLeftOut,
  hrZoneSummary,
  pooledEfficiency,
  selectRunWeeks,
  volumeTrend,
  type WeekBucket,
  weekDistanceKm,
  weekIsPartial,
  weekLongRun,
} from "../trainingLoad";
import { loadTrainingLoadInputs } from "../trainingLoadInputs";
import {
  dateInputSchema,
  resolveWindowEnd,
  todayLocal,
} from "../utils/localDate";
import { metersPerSecToPace, paceFromDistanceTime } from "../utils/running";
import { READ_ONLY } from "./_annotations";
import { prefixedErrorText, toolErrorText } from "./_errors";
import { DRIFT_NOT_READ, loadLongRunDrift } from "./_longRunDrift";
import { RESPONSE_BUDGET_CHARS, responseSize } from "./_responseBudget";
import { TrainingLoadOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "get-training-load";

const description = `
Returns weekly running volume (distance, time, elevation, run count) with a
trend and volume-spike warnings, each week's long run, time in HR zones
(easy/moderate/hard), efficiency, weekly intervals.icu training load, and
current CTL/ATL/TSB. Use it for "how is my volume trending?", "am I running
my easy days easy?", "which easy runs were too hard?", "am I faster at the
same HR, or is it the weather?", "how did my long runs progress?" or, with
longRunDrift, "is my HR drift better?". newest reads a past block.

For the day-by-day CTL/ATL/TSB trend, a projection or a taper, use
get-fitness-trend. For plain totals, use get-athlete-stats; for a
chart of weekly volume, view-training-load.

Notes:
- All but load and CTL/ATL/TSB count runs only (Run, TrailRun, VirtualRun).
- Load and CTL/ATL/TSB are whole-body by default, from intervals.icu;
  runOnly's local "computed" figures will not match it.
- days is rounded up to whole weeks (Monday start), and the current week so
  far is added. Averages and trends use complete weeks only.
- Weeks with no runs count as zero.
- Zones 1-2 count as easy, 3 moderate, 4+ hard. Runs with no zone times, or
  another zone count than the newest run's, are left out and counted.
- steady_runs names the runs mostly above zone 2, easy by intent or not.
- Efficiency is whole-run grade-adjusted pace over average HR on steady
  runs of 20+ min, not get-aerobic-analysis's stream figure.
- long_run_trend sets the earlier long runs against the later ones, without
  races and rep sessions. weather_note says when temperature (not humidity)
  may explain a trend.
- A warning fires when a week's distance is over 1.5 times the average of
  the 4 complete weeks before it (needs 3). It marks a sharp rise, not a measured injury risk.
`;

const inputSchema = z.object({
  days: z
    .number()
    .int()
    .positive()
    .max(365)
    .default(DEFAULT_LOAD_DAYS)
    .describe(
      "Number of days to look back (default: 28 for 4 weeks, max: 365)",
    ),
  runOnly: z
    .boolean()
    .default(false)
    .describe(
      "Sum load and compute CTL/ATL/TSB from Run/TrailRun/VirtualRun " +
        "training load only, computed locally (intervals.icu has no " +
        "per-sport CTL/ATL). Default false reads whole-body load and " +
        "CTL/ATL directly from intervals.icu. Weekly volume and warnings " +
        "are always run-based either way.",
    ),
  newest: dateInputSchema
    .optional()
    .describe(
      "Last day of the window (YYYY-MM-DD), today or earlier. Default: " +
        "today. days counts back from it. A past Sunday ends the window " +
        "on a complete week; any other past date ends it on a partial week.",
    ),
  longRunDrift: z
    .boolean()
    .default(false)
    .describe(
      "Also compute each long run's heart rate drift (decoupling, grade-" +
        "adjusted) from its streams, one more read per run, at most 12. " +
        "Slower: set it only for a question about drift.",
    ),
});

type GetTrainingLoadInput = z.input<typeof inputSchema>;

interface ActivitySummary {
  id: string;
  name: string;
  date: string;
  distance_km: number;
}

/** "easy 20% / moderate 30% / hard 50%", the shape both text lines print. */
const intensityText = (i: {
  easy_pct: number;
  moderate_pct: number;
  hard_pct: number;
}) => `easy ${i.easy_pct}% / moderate ${i.moderate_pct}% / hard ${i.hard_pct}%`;

/** The summary snake_cased for the wire: `hr_zone_s` and `intensity`, each null with no run HR data. */
function zoneFields(buckets: WeekBucket[]) {
  const zones = hrZoneSummary(buckets);
  return {
    hr_zone_s: zones?.seconds.map(Math.round) ?? null,
    intensity: zones && {
      easy_pct: zones.intensity.easyPct,
      moderate_pct: zones.intensity.moderatePct,
      hard_pct: zones.intensity.hardPct,
    },
  };
}

const localDay = (isoDateTime: string) => isoDateTime.split("T")[0]!;

const leftOutText = (n: number) =>
  n > 0
    ? ` (${plural(n, "run")} left out: no HR zone times, or a different zone count)`
    : "";

const EFFICIENCY_UNIT = "m/min per beat";
/** What the efficiency figure is, so it is never read as get-aerobic-analysis's stream figure. */
const EFFICIENCY_BASIS = `whole-run grade-adjusted pace over average HR, ${EFFICIENCY_UNIT}, steady runs of 20+ min, higher is better`;

/** A half's temperature on the wire, the efficiency trend's and the long runs' alike. */
const temperatureFields = (t: TemperatureAverage | null) => ({
  temperature_c: t?.temperatureC ?? null,
  temperature_source: t?.source ?? null,
  temperature_runs: t?.runs ?? 0,
});

type Weather = Pick<TemperatureComparison, "changeC" | "notCompared" | "note">;

const weatherFields = (weather: Weather) => ({
  temperature_change_c: weather.changeC,
  temperature_not_compared: weather.notCompared,
  weather_note: weather.note,
});

/** Both halves' temperatures, the change, and the note or why there is none. */
function temperatureText(
  earlier: { temperature: TemperatureAverage | null; runs: number },
  later: { temperature: TemperatureAverage | null; runs: number },
  weather: Weather,
): string {
  const change =
    weather.changeC === null ? "" : `, ${formatSigned(weather.changeC, 1)} °C`;
  const temperatures =
    earlier.temperature || later.temperature
      ? `${formatTemperatureAverage(earlier.temperature, earlier.runs)}, then ${formatTemperatureAverage(later.temperature, later.runs)}${change}.`
      : null;
  return [temperatures, weather.notCompared, weather.note]
    .filter(Boolean)
    .join(" ");
}

const longRunHalf = (h: LongRunHalf) => ({
  runs: h.runs,
  from_date: h.fromDate,
  to_date: h.toDate,
  distance_km: h.km,
  efficiency: h.efficiency?.ef ?? null,
  efficiency_runs: h.efficiency?.runs ?? 0,
  drift_pct: h.driftPct,
  drift_runs: h.driftRuns,
  ...temperatureFields(h.temperature),
});

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const getTrainingLoadTool = {
  name,
  title: "Training load",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: TrainingLoadOutputSchema,
  execute: async (
    {
      days = DEFAULT_LOAD_DAYS,
      runOnly = false,
      newest,
      longRunDrift = false,
    }: GetTrainingLoadInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    try {
      // Refused before any fetch: intervals.icu has no records after today.
      const end = resolveWindowEnd(newest, todayLocal(getTimeZone()));
      if ("error" in end) {
        return {
          content: [
            { type: "text" as const, text: prefixedErrorText(end.error) },
          ],
          isError: true,
        };
      }

      const {
        lookback,
        runs: runActivities,
        baselineRuns,
        loadActivities,
        current,
        source,
        activityTypesIncluded,
        missingLoad,
      } = await loadTrainingLoadInputs(
        apiKey,
        { days, runOnly, end },
        progress,
      );

      // The one shared weekly timeline (trainingLoad.ts's aggregateWeeks):
      // from the first week with a run or load to the window's last week, so
      // this tool and the training-load MCP App feed can never report
      // different weekly or total load for the same activities.
      const buckets = aggregateWeeks(
        runActivities,
        loadActivities,
        lookback.lastWeekStart,
      );

      // Individual run activities per week, for the `activities` list this
      // text tool carries that the app feed does not.
      const activitiesByWeek = new Map<string, ActivitySummary[]>();
      const dateById = new Map<string, string>();
      for (const activity of runActivities) {
        dateById.set(activity.id, localDay(activity.start_date_local));
        const weekKey = getWeekStart(activity.start_date_local);
        const list = activitiesByWeek.get(weekKey) ?? [];
        list.push({
          id: activity.id,
          name: activity.name ?? "",
          date: localDay(activity.start_date_local),
          distance_km: Math.round((activity.distance || 0) / 10) / 100,
        });
        activitiesByWeek.set(weekKey, list);
      }

      const longRuns = longRunRows(
        buckets,
        runActivities,
        lookback.partialWeekStart,
      );
      const drifts = longRunDrift
        ? await loadLongRunDrift(apiKey, longRuns, progress)
        : null;
      const longTrend = longRunTrend(
        longRuns,
        new Map([...(drifts?.byId ?? [])].map(([id, d]) => [id, d.pct])),
      );
      const longRunSource = longRunTemperatureSource(longRuns, longTrend);
      const longRunDetails = longRuns.map((row) => {
        const { activity, efficiency } = row;
        const drift = drifts?.byId.get(row.id);
        return {
          row,
          detail: {
            date: row.date,
            pace_min_per_km: paceFromDistanceTime(
              activity.distance,
              activity.moving_time,
            ),
            gap_min_per_km: metersPerSecToPace(activity.gap)?.minPerKm ?? null,
            avg_hr: activity.average_heartrate ?? null,
            efficiency: efficiency === null ? null : round(efficiency, 3),
            temperature_c:
              longRunSource && row.temperature.temperatures[longRunSource],
            race: row.race,
            rep_session: row.repSession,
            ...(drift && { drift_pct: drift.pct, drift_note: drift.note }),
          },
        };
      });
      type LongRunDetail = (typeof longRunDetails)[number]["detail"];
      const longRunByWeek = new Map(
        longRunDetails.map(({ row, detail }) => [row.weekStarting, detail]),
      );

      const steady = steadyRunIntensity(runActivities);
      const steadyRows = steady.aboveEasy
        .slice(0, MAX_LISTED_STEADY_RUNS)
        .map((row) => ({
          ...row,
          reading: temperatureReading(row.activity, 1),
        }));
      // One source for the whole list, and the long runs' own when they have
      // one, so a run in both never shows two temperatures.
      const steadySource =
        longRunSource ??
        mostCommonTemperatureSource(steadyRows.map((row) => row.reading));

      // Undefined only once the size loop below has dropped it.
      const longRunOf = (week: string): LongRunDetail | null | undefined =>
        longRunByWeek.get(week) ?? null;

      const sortedWeeks = buckets.map((bucket) => {
        const longRun = weekLongRun(bucket);
        const efficiency = pooledEfficiency([bucket]);
        return {
          week_starting: bucket.weekStarting,
          runs: bucket.runs,
          distance_km: weekDistanceKm(bucket),
          time_s: Math.round(bucket.timeS),
          time_hours: Math.round((bucket.timeS / 3600) * 100) / 100,
          time_formatted: formatDuration(bucket.timeS),
          elevation_m: Math.round(bucket.elevationM),
          load: Math.round(bucket.load),
          load_by_type: Object.fromEntries(
            Object.entries(bucket.loadByType).map(([type, load]) => [
              type,
              Math.round(load),
            ]),
          ),
          ...zoneFields([bucket]),
          long_run_km: longRun?.km ?? null,
          long_run_id: longRun?.id ?? null,
          long_run_pct: longRun?.pct ?? null,
          long_run: longRunOf(bucket.weekStarting),
          efficiency: efficiency?.ef ?? null,
          efficiency_runs: efficiency?.runs ?? 0,
          activities: activitiesByWeek.get(bucket.weekStarting) ?? [],
        };
      });

      // Calculate totals
      const totalRuns = sortedWeeks.reduce((sum, w) => sum + w.runs, 0);
      const totalDistanceKm = sortedWeeks.reduce(
        (sum, w) => sum + w.distance_km,
        0,
      );
      const totalTimeSeconds = sortedWeeks.reduce(
        (sum, w) => sum + w.time_s,
        0,
      );
      const totalTimeHours = sortedWeeks.reduce(
        (sum, w) => sum + w.time_hours,
        0,
      );
      const totalElevation = sortedWeeks.reduce(
        (sum, w) => sum + w.elevation_m,
        0,
      );
      const totalLoad = sortedWeeks.reduce((sum, w) => sum + w.load, 0);

      // Averages, the trend verdict and the volume-spike warnings are
      // run-based, over the weeks selectRunWeeks picks: the same call the
      // app feed makes, so the two surfaces can never disagree (#43). The
      // runs before the window are only the warnings' baseline (#60).
      // Averages and the trend read complete weeks only. With no complete
      // week yet, the averages fall back to the partial week.
      const runWeeks = selectRunWeeks(
        buckets,
        lookback.partialWeekStart,
        baselineWeeks(baselineRuns, lookback),
      );
      const averageWeeks =
        runWeeks.complete.length > 0 ? runWeeks.complete : runWeeks.span;
      const numWeeks = averageWeeks.length || 1;
      const averaged = new Set(averageWeeks.map((b) => b.weekStarting));
      const averageRows = sortedWeeks.filter((w) =>
        averaged.has(w.week_starting),
      );
      const sumOf = (pick: (w: (typeof sortedWeeks)[number]) => number) =>
        averageRows.reduce((sum, w) => sum + pick(w), 0);

      const trend = volumeTrend(runWeeks.complete);
      const efTrend = efficiencyTrend(runWeeks.complete);
      const efHalf = (h: EfficiencyHalf) => ({
        ef: h.ef,
        runs: h.runs,
        from_week: h.fromWeek,
        to_week: h.toWeek,
        ...temperatureFields(h.temperature),
      });
      const [earlier1, earlier2, recent1, recent2] = trend.weeks;
      const trendBasis =
        trend.weeks.length === 4
          ? ` (weeks of ${recent1} and ${recent2} vs ${earlier1} and ${earlier2})`
          : "";

      // A past window's last week is not "in progress": it is cut off at
      // newest. Today's week is in progress even on a Sunday.
      const pastWindow = !lookback.endsToday;
      const warnings = pastWindow
        ? [
            `This window ends on ${end.endDate}, before today (${end.today}). ` +
              "It is a past block: CTL/ATL/TSB are as of its last day with data, not today.",
          ]
        : [];
      warnings.push(
        ...runWeeks.warnings.map(
          (w) => `Week of ${w.week_starting}: ${w.reason}`,
        ),
      );
      const partialWeek = sortedWeeks.find((w) =>
        weekIsPartial(w.week_starting, lookback.partialWeekStart),
      );
      if (partialWeek) {
        warnings.push(
          `Week of ${partialWeek.week_starting} is ` +
            (pastWindow
              ? `partial (${lookback.lastWeekDays} of 7 days, to ${lookback.endDate})`
              : `in progress (${lookback.lastWeekDays} of 7 days)`) +
            (runWeeks.complete.length > 0
              ? ": averages and the trend leave it out."
              : "."),
        );
      }
      warnings.push(...missingLoad);
      warnings.push(...(drifts?.warnings ?? []));
      warnings.push(
        "Weekly volume and volume-spike warnings are computed from " +
          "Run/TrailRun/VirtualRun activities only.",
      );
      if (runOnly) {
        warnings.push(
          `Run-only CTL/ATL is computed locally from Run/TrailRun/VirtualRun ` +
            `training load, zero-seeded ${days + RUN_ONLY_RUNWAY_DAYS} days ` +
            `back so the 42-day CTL average has settled; it will not ` +
            `exactly match intervals.icu's own (whole-body) fitness page.`,
        );
      } else {
        warnings.push(
          "Some activity types (e.g. strength/weight training) may count " +
            "toward fatigue (ATL) only, not fitness (CTL), depending on this " +
            "athlete's intervals.icu settings.",
        );
      }

      const result = {
        // The window read, whole weeks plus the partial last week, if any:
        // `days` is its length, so it can be longer than the requested days.
        period: {
          days: lookback.spanDays,
          start_date: lookback.startDate,
          end_date: lookback.endDate,
          ends_today: lookback.endsToday,
        },
        run_only: runOnly,
        source,
        current,
        activity_types_included: activityTypesIncluded,
        totals: {
          runs: totalRuns,
          distance_km: Math.round(totalDistanceKm * 100) / 100,
          time_s: totalTimeSeconds,
          time_hours: Math.round(totalTimeHours * 100) / 100,
          elevation_m: totalElevation,
          load: totalLoad,
          ...zoneFields(buckets),
          hr_zone_runs_left_out: hrZoneRunsLeftOut(buckets),
        },
        averages: {
          runs_per_week:
            Math.round((sumOf((w) => w.runs) / numWeeks) * 10) / 10,
          distance_km_per_week:
            Math.round((sumOf((w) => w.distance_km) / numWeeks) * 100) / 100,
          time_hours_per_week:
            Math.round((sumOf((w) => w.time_hours) / numWeeks) * 100) / 100,
        },
        trend: trend.label,
        efficiency_trend: efTrend && {
          earlier: efHalf(efTrend.earlier),
          later: efHalf(efTrend.later),
          change_pct: efTrend.changePct,
          ...weatherFields(efTrend.weather),
        },
        long_run_trend: longTrend && {
          earlier: longRunHalf(longTrend.earlier),
          later: longRunHalf(longTrend.later),
          distance_change_km: longTrend.changeKm,
          efficiency_change_pct: longTrend.efficiencyChangePct,
          drift_change_pts: longTrend.driftChangePts,
          temperature_basis: longTrend.temperatureBasis,
          ...weatherFields(longTrend.weather),
        },
        long_run_temperature_source: longRunSource,
        steady_runs: {
          judged: steady.judged,
          above_easy: steady.aboveEasy.length,
          limit_pct: ABOVE_EASY_LIMIT_PCT,
          left_out: {
            races: steady.races,
            rep_sessions: steady.repSessions,
            no_zone_times: steady.noZones,
            other_zone_count: steady.otherZoneCount,
            heart_rate_ignored: steady.ignoredHr,
          },
          temperature_source: steadySource,
          runs: steadyRows.map(({ activity, aboveEasyPct, reading }) => {
            return {
              id: activity.id,
              date: localDay(activity.start_date_local),
              name: activityDisplayName(activity),
              distance_km: round((activity.distance ?? 0) / 1000, 2),
              above_easy_pct: aboveEasyPct,
              avg_hr: activity.average_heartrate ?? null,
              pace_min_per_km: paceFromDistanceTime(
                activity.distance,
                activity.moving_time,
              ),
              temperature_c: steadySource && reading.temperatures[steadySource],
            };
          }),
        },
        weekly_breakdown: sortedWeeks,
        warnings,
        units: {
          load: "intervals.icu training load" as const,
          distance: "km" as const,
          time: "s" as const,
          time_hours: "h" as const,
          elevation: "m" as const,
          efficiency: EFFICIENCY_UNIT,
        },
      };

      const longRunTrendText = (): string => {
        if (!longTrend)
          return "Earlier against later: needs 2 long runs in complete weeks that are not races or rep sessions";
        const { earlier, later } = longTrend;
        const side = (h: LongRunHalf) =>
          `${plural(h.runs, "run")}, ${h.fromDate} to ${h.toDate}`;
        const lines = [
          `Earlier (${side(earlier)}) against later (${side(later)}):`,
          ...(longTrend.middleDate === null
            ? []
            : [
                `  The middle run (${longTrend.middleDate}) is in neither half, so that both have the same number of runs.`,
              ]),
          `  Average distance: ${earlier.km} km, then ${later.km} km (${formatSigned(longTrend.changeKm)} km)`,
        ];
        const { efficiency: before } = earlier;
        const { efficiency: after } = later;
        lines.push(
          `  Efficiency: ${
            before && after
              ? `${before.ef} (${plural(before.runs, "run")}), then ${after.ef} (${plural(after.runs, "run")}), ${formatSigned(longTrend.efficiencyChangePct!, 1)}%`
              : "not compared, no steady run with GAP and heart rate in one half"
          }`,
        );
        if (drifts) {
          lines.push(
            `  Drift: ${
              earlier.driftPct !== null && later.driftPct !== null
                ? `${formatSigned(earlier.driftPct, 1)}% (${plural(earlier.driftRuns, "run")}), then ${formatSigned(later.driftPct, 1)}% (${plural(later.driftRuns, "run")}), ${formatSigned(longTrend.driftChangePts!, 1)} points`
                : "not compared, no run with a drift in one half"
            }`,
          );
        }
        const basis = longTrend.temperatureBasis;
        const temperatureOf = (h: LongRunHalf) => ({
          temperature: h.temperature,
          runs: {
            drift: h.driftRuns,
            efficiency: h.efficiency?.runs ?? 0,
            all: h.runs,
          }[basis],
        });
        const ofRuns = {
          drift: " of the runs with a drift",
          efficiency: " of the runs with an efficiency",
          all: "",
        }[basis];
        lines.push(
          `  Temperature${ofRuns}: ${temperatureText(temperatureOf(earlier), temperatureOf(later), longTrend.weather)}`,
        );
        return lines.join("\n");
      };

      // Format as readable text; a function, so the budget loop below can
      // render again after it trims.
      const render = (): string => {
        const weeksRead = plural(lookback.completeWeeks, "complete week");
        const lastWeekRead = !pastWindow
          ? " and this week so far"
          : lookback.partialWeekStart
            ? ` and a partial week of ${plural(lookback.lastWeekDays, "day")}`
            : "";
        let output = `Training Load Summary\n`;
        output += `${result.period.start_date} to ${result.period.end_date} (${weeksRead}${lastWeekRead}, CTL/ATL source: ${source})\n\n`;

        output += `Totals\n`;
        output += `  Runs: ${result.totals.runs}\n`;
        output += `  Distance: ${result.totals.distance_km} km\n`;
        // From the seconds total, in the same h:mm:ss form as the weekly lines.
        // Minutes split out of the rounded hours carried the rounding error
        // (#76).
        output += `  Time: ${formatDuration(result.totals.time_s)}\n`;
        output += `  Elevation: ${result.totals.elevation_m} m\n`;
        output += `  Load: ${result.totals.load} (${activityTypesIncluded.join(", ") || "none"})\n`;
        output += `  Run HR zones: ${
          result.totals.intensity
            ? intensityText(result.totals.intensity)
            : "no run has HR zone times"
        }${leftOutText(result.totals.hr_zone_runs_left_out)}\n\n`;

        if (current) {
          output += `${pastWindow ? "End of window" : "Current"} (as of ${current.date})\n`;
          output += `  Fitness (CTL): ${current.ctl}\n`;
          output += `  Fatigue (ATL): ${current.atl}\n`;
          output += `  Form (TSB): ${formatSigned(current.tsb)}\n\n`;
        }

        const averagedOver =
          runWeeks.complete.length > 0
            ? plural(runWeeks.complete.length, "complete week")
            : runWeeks.span.length > 0
              ? pastWindow
                ? "the partial week"
                : "this week so far"
              : "no runs";
        output += `Weekly Averages (${averagedOver})\n`;
        output += `  Runs/week: ${result.averages.runs_per_week}\n`;
        output += `  Distance/week: ${result.averages.distance_km_per_week} km\n`;
        output += `  Time/week: ${result.averages.time_hours_per_week} hours\n\n`;

        output += `Trend: ${result.trend}${trendBasis}\n`;
        const half = (h: EfficiencyHalf) =>
          `${h.ef} in weeks ${h.fromWeek} to ${h.toWeek} (${plural(h.runs, "run")})`;
        output += `Efficiency (${EFFICIENCY_BASIS}): ${
          efTrend
            ? `${half(efTrend.earlier)}, ${half(efTrend.later)}, ${formatSigned(efTrend.changePct)}%`
            : "needs 2 complete weeks with a steady run"
        }\n`;
        if (efTrend) {
          output += `Temperature on those runs: ${temperatureText(efTrend.earlier, efTrend.later, efTrend.weather)}\n`;
        }
        output += `\n`;

        if (result.warnings.length > 0) {
          output += `Warnings\n`;
          for (const warning of result.warnings) {
            output += `  - ${warning}\n`;
          }
          output += `\n`;
        }

        output += `Weekly Breakdown\n`;
        for (const week of result.weekly_breakdown) {
          const label =
            week === partialWeek
              ? ` (${pastWindow ? "partial" : "in progress"}, ${lookback.lastWeekDays} of 7 days)`
              : "";
          const longRunDate = dateById.get(week.long_run_id ?? "");
          output += `  Week of ${week.week_starting}${label}: ${week.runs} runs, ${week.distance_km} km, ${week.time_formatted}, load ${week.load}`;
          if (week.intensity) output += `, ${intensityText(week.intensity)}`;
          if (week.efficiency !== null) {
            output += `, efficiency ${week.efficiency} (${plural(week.efficiency_runs, "run")})`;
          }
          if (longRunDate) {
            output += `, long run ${week.long_run_km} km on ${longRunDate} (${week.long_run_pct}% of the week, ${week.long_run_id})`;
          }
          output += `\n`;
        }

        const { steady_runs: steadyRuns } = result;
        const { left_out: leftOut } = steadyRuns;
        const notJudged = [
          leftOut.rep_sessions && plural(leftOut.rep_sessions, "rep session"),
          leftOut.races && plural(leftOut.races, "marked race"),
          leftOut.no_zone_times &&
            `${plural(leftOut.no_zone_times, "run")} with too few zone times`,
          leftOut.other_zone_count &&
            `${plural(leftOut.other_zone_count, "run")} with another zone count`,
          leftOut.heart_rate_ignored &&
            `${plural(leftOut.heart_rate_ignored, "run")} with heart rate you marked to ignore`,
        ].filter(Boolean);
        output += `\nSteady Runs Over ${steadyRuns.limit_pct}% Above Zone 2 (by heart rate time)\n`;
        output +=
          steadyRuns.judged === 0
            ? "  No steady run with HR zone times to judge."
            : `  ${steadyRuns.above_easy} of ${plural(steadyRuns.judged, "steady run")}.`;
        output += ` Not judged: ${notJudged.join(", ") || "none"}.\n`;
        // Said beside the rows only: a long window can have none left.
        if (steadyRuns.runs.length > 0) {
          output +=
            "  The data does not say which were meant to be easy. Heat raises heart rate at the same pace.\n";
          if (steadySource)
            output += `  Temperature: ${SOURCE_TEXT[steadySource]}.\n`;
        }
        for (const run of steadyRuns.runs) {
          const parts = [
            `${run.above_easy_pct}% above zone 2`,
            `${run.distance_km} km`,
            run.pace_min_per_km && `${run.pace_min_per_km} /km`,
            run.avg_hr && `${run.avg_hr} bpm`,
            run.temperature_c !== null && `${run.temperature_c} °C`,
          ].filter(Boolean);
          output += `  ${run.date} ${run.name}: ${parts.join(", ")} [${run.id}]\n`;
        }
        if (steadyRuns.above_easy > steadyRuns.runs.length) {
          output += `  (${steadyRuns.above_easy - steadyRuns.runs.length} more with the same or a smaller share: use fewer days, with newest for the older ones.)\n`;
        }

        if (longRuns.length > 0) {
          const source = longRunSource
            ? `; temperature: ${SOURCE_TEXT[longRunSource]}`
            : "";
          output += `\nLong Runs (longest run of each week${source})\n`;
          for (const { row, detail } of longRunDetails) {
            const marks = [
              row.race && "race",
              row.repSession && "rep session",
              row.partialWeek && "partial week",
            ].filter(Boolean);
            const mark = isComparable(row)
              ? ""
              : ` (${marks.join(", ")}: not compared)`;
            const drift =
              detail.drift_pct == null
                ? detail.drift_note &&
                  detail.drift_note !== DRIFT_NOT_READ &&
                  `no drift (${detail.drift_note})`
                : `drift ${formatSigned(detail.drift_pct, 1)}%`;
            const parts = [
              `${row.km} km`,
              detail.pace_min_per_km && `${detail.pace_min_per_km} /km`,
              detail.gap_min_per_km && `GAP ${detail.gap_min_per_km} /km`,
              detail.avg_hr && `${detail.avg_hr} bpm`,
              detail.efficiency && `efficiency ${detail.efficiency}`,
              detail.temperature_c !== null && `${detail.temperature_c} °C`,
              drift,
            ].filter(Boolean);
            output += `  ${row.date}${mark}: ${parts.join(", ")}\n`;
          }
          output += `${longRunTrendText()}\n`;
        }
        return output;
      };

      // A year of weeks outgrows RESPONSE_BUDGET_CHARS with a run list and
      // long run details on every week. Measure the built response, as
      // fitListToBudget does, and empty the oldest weeks of both until it
      // fits, the trim warning included: recent weeks keep both. Totals,
      // long_run_id and the comparison stay; list-activities has the runs.
      let output = render();
      let trimmedWeeks = 0;
      let trimWarningAt: number | null = null;
      const steadyList = result.steady_runs.runs;
      while (responseSize(output, result) > RESPONSE_BUDGET_CHARS) {
        const week = sortedWeeks.find((w) => w.activities.length > 0);
        // The list of runs goes to a few before any week loses its details,
        // and to none only when no week has any left.
        if (steadyList.length > (week ? MIN_LISTED_STEADY_RUNS : 0)) {
          steadyList.pop();
          output = render();
          continue;
        }
        if (!week) break; // Nothing left to trim: the weekly rows alone are over.
        week.activities = [];
        if (longRunDetails[0]?.row.weekStarting === week.week_starting) {
          longRunDetails.shift();
          delete week.long_run;
        }
        trimmedWeeks += 1;
        const text =
          `The run lists and long run details of the first ${plural(trimmedWeeks, "week")} with a run are left out to keep the response small: ` +
          "their long_run_id still names each longest run, and the comparison still counts them. " +
          "Use list-activities for the runs, or a call with fewer days for the details (newest reaches the older weeks).";
        if (trimWarningAt === null) trimWarningAt = warnings.push(text) - 1;
        else warnings[trimWarningAt] = text;
        output = render();
      }

      warnOnSchemaDrift(name, TrainingLoadOutputSchema, result);

      return {
        content: [{ type: "text" as const, text: output }],
        structuredContent: result,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, {
              context: `fetch training load for ${days} days${newest ? ` to ${newest}` : ""}`,
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
