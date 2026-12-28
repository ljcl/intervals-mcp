import { z } from "zod";
import { restStretchesText } from "../calendarPlan";
import { getTimeZone } from "../config";
import {
  type FitnessTrendDay,
  MAX_TAPER_DAYS,
  type PlannedLoad,
  type TaperWeek,
  taperTargetDateError,
} from "../fitnessTrend";
import { formatSigned } from "../formatters";
import { loadFitnessTrend } from "../loadFitnessTrend";
import {
  DEFAULT_CALENDAR_PROJECT_DAYS,
  projectionParts,
  resolveProjectDays,
} from "../plannedLoads";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import {
  addDays,
  dateInputSchema,
  resolveWindowEnd,
  todayLocal,
} from "../utils/localDate";
import { READ_ONLY } from "./_annotations";
import { prefixedErrorText, toolErrorText } from "./_errors";
import { FitnessTrendOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "get-fitness-trend";

const description = `
Returns fitness (CTL, a 42-day load average), fatigue (ATL, 7-day) and form
(TSB, CTL minus ATL: negative is carrying fatigue, positive is fresh) day by
day, and can project them forward or solve a taper. Use it for "am I fresh
for Saturday?", "when does my form turn positive?", taper planning, or
whether a block is digging too deep.

get-wellness and get-training-load report only recorded CTL/ATL/TSB. Use
view-fitness-trend to show this as a chart.

Notes:
- By default CTL/ATL come straight from intervals.icu's daily wellness
  record, matching its fitness page, and cover every activity type (some
  may count toward fatigue only, per the athlete's settings; the response
  notes this). A day with no record is a gap, not a zero-load day.
- runOnly computes CTL/ATL locally from Run, TrailRun and VirtualRun load
  only. It is labelled "computed" and will not match the whole-body numbers.
- targetDate returns a week-by-week training-load plan (reduced load, not
  rest) that lands on targetTsb, plus the daily CTL/ATL/TSB it produces. It
  says how much load to spend, not which sessions. If even complete rest
  cannot reach the target, the response says so and gives the form rest
  would reach.
- Projections assume rest unless plannedLoads is given.
- calendarPlan projects projectDays (default 14) from the athlete's
  intervals.icu calendar plan, using intervals.icu's own future CTL/ATL:
  "fresh if I follow my plan?". Whole-body only. When the synced workouts
  stop before race day, add plannedLoads for the days after the last one.
- as_of is the latest date CTL/ATL is known for; it can lag today until
  wellness syncs.
- newest reviews a past block such as a race build, with no projection or
  taper (a warning says so).
`;

const plannedLoadEntrySchema = z.object({
  date: dateInputSchema,
  load: z.number().nonnegative(),
});

const inputSchema = z.object({
  days: z
    .number()
    .int()
    .positive()
    .max(365)
    .default(90)
    .describe("Days to look back and display (default 90, max 365)"),
  runOnly: z
    .boolean()
    .default(false)
    .describe(
      "Compute CTL/ATL/TSB from Run/TrailRun/VirtualRun training load only, " +
        "computed locally (intervals.icu has no per-sport CTL/ATL). Default " +
        "false reads whole-body CTL/ATL directly from intervals.icu wellness.",
    ),
  newest: dateInputSchema
    .optional()
    .describe(
      "Last day of the window (YYYY-MM-DD), today or earlier. Default: " +
        "today. days counts back from it. When newest is before today, " +
        "there is no projection and no taper: projectDays, plannedLoads " +
        "and targetDate are ignored.",
    ),
  projectDays: z
    .number()
    .int()
    .min(0)
    .max(60)
    .optional()
    .describe(
      "Project TSB this many days past today (default 0, or when " +
        "plannedLoads is given, the days out to its latest date, capped at 60)",
    ),
  plannedLoads: z
    .array(plannedLoadEntrySchema)
    .max(60)
    .optional()
    .describe(
      "Planned future training load to project with instead of rest: " +
        "[{ date: YYYY-MM-DD, load }], dates after today. Dates inside the " +
        "projection window that are not listed count as rest (zero). With " +
        "calendarPlan, they carry on after the last planned day; earlier " +
        "entries are ignored.",
    ),
  calendarPlan: z
    .boolean()
    .optional()
    .describe(
      "Project over projectDays from the planned workouts on the " +
        "intervals.icu calendar (its own future CTL/ATL), not rest; " +
        "plannedLoads carry on where it ends. Whole-body only; ignored with runOnly or a past newest.",
    ),
  targetDate: dateInputSchema
    .optional()
    .describe(
      `Race or peak date (YYYY-MM-DD) to solve a load taper for: after today, at most ${MAX_TAPER_DAYS} days ahead. Omit for no taper plan.`,
    ),
  targetTsb: z
    .number()
    .min(-40)
    .max(40)
    .default(10)
    .describe(
      "Form (TSB) to arrive at on targetDate (default +10; +5 to +15 is the usual race window)",
    ),
});

type GetFitnessTrendInput = z.infer<typeof inputSchema>;

const formatForm = (day: FitnessTrendDay) =>
  `CTL ${day.ctl}, ATL ${day.atl}, TSB ${formatSigned(day.tsb)}`;

function formatDay(day: FitnessTrendDay): string {
  return `  ${day.date}: load ${day.load}, ${formatForm(day)}`;
}

/** "calendar 2026-01-02 to 2026-01-09": which projected days one source covers. */
function partText(part: ReturnType<typeof projectionParts>[number]): string {
  const { source, from, to } = part;
  return `${source} ${from}${to === from ? "" : ` to ${to}`}`;
}

/** One line per planned week: what to spend, and how that compares to recent. */
function formatTaperWeek(week: TaperWeek): string {
  const span =
    week.days === 1
      ? week.start_date
      : `${week.start_date} to ${week.end_date}`;
  const recent =
    week.pct_of_recent === null
      ? ""
      : `, ${week.pct_of_recent}% of recent weekly load`;
  return `  Week ${week.week} (${span}): ${week.daily_load}/day, ${week.week_load} total${recent}`;
}

export const getFitnessTrendTool = {
  name,
  title: "Fitness trend",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: FitnessTrendOutputSchema,
  execute: async (
    {
      days,
      runOnly,
      newest,
      projectDays,
      plannedLoads,
      calendarPlan,
      targetDate,
      targetTsb,
    }: GetFitnessTrendInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    const typedPlannedLoads = plannedLoads as PlannedLoad[] | undefined;

    try {
      const tz = getTimeZone();
      // Refused before any fetch: wellness past today is a projection.
      const end = resolveWindowEnd(newest, todayLocal(tz));
      if ("error" in end) {
        return {
          content: [
            { type: "text" as const, text: prefixedErrorText(end.error) },
          ],
          isError: true,
        };
      }
      const { endDate, endsToday } = end;
      const windowStart = addDays(endDate, -(days - 1));
      // A past window solves no taper, so its targetDate is ignored, not
      // checked: the series already shows form on that day.
      const targetError =
        endsToday && targetDate
          ? taperTargetDateError(targetDate, endDate)
          : null;
      if (targetError) {
        return {
          content: [
            { type: "text" as const, text: prefixedErrorText(targetError) },
          ],
          isError: true,
        };
      }
      const resolvedProjectDays = endsToday
        ? resolveProjectDays(
            projectDays,
            typedPlannedLoads,
            endDate,
            // runOnly ignores calendarPlan, so it gets no rest projection either.
            calendarPlan && !runOnly ? DEFAULT_CALENDAR_PROJECT_DAYS : 0,
          )
        : 0;

      const loaded = await loadFitnessTrend(
        apiKey,
        {
          days,
          end,
          runOnly,
          projectDays: resolvedProjectDays,
          plannedLoads: typedPlannedLoads,
          calendarPlan,
          taper: targetDate ? { targetDate, targetTsb } : undefined,
        },
        progress,
      );

      const {
        source,
        series: displaySeries,
        current,
        projection,
        tsbPositiveDate,
        calendarPlanEnd,
        restPositiveDate,
        projectionSource,
        taper,
        activityTypesIncluded,
        activitiesIncluded,
        activitiesMissingLoad,
        bands,
        flags,
        ctl7dDelta: ctl7d,
        tsb7dDelta: tsb7d,
      } = loaded;

      const { warnings, plannedLoadsAfter, tsbPositiveSource } = loaded;
      const parts = projectionParts(projection);

      // The loader's `ctlDelta`, by date over its 7-day lookback; the app
      // narrates the same value.
      const trendSummary =
        ctl7d !== null && tsb7d !== null
          ? { ctl_7d_delta: ctl7d, tsb_7d_delta: tsb7d }
          : null;

      const result = {
        period: {
          days,
          start_date: windowStart,
          end_date: endDate,
          ends_today: endsToday,
        },
        source,
        as_of: current?.date ?? null,
        current: current
          ? {
              date: current.date,
              ctl: current.ctl,
              atl: current.atl,
              tsb: current.tsb,
              form_percent: current.form_percent,
            }
          : null,
        form_display: loaded.formDisplay,
        trend: trendSummary,
        flags,
        bands,
        warnings,
        daily: displaySeries,
        projection: projection.map(({ load_source: _source, ...day }) => day),
        projection_parts: parts,
        projection_source: projectionSource,
        planned_loads_after: plannedLoadsAfter,
        // Null when form turns positive only after the calendar plan ends:
        // the warning then gives that date and says that it takes rest (#579).
        tsb_positive_date: tsbPositiveDate,
        tsb_positive_source: tsbPositiveSource,
        taper,
        activity_types_included: activityTypesIncluded,
        activities_included: activitiesIncluded,
        activities_missing_load: activitiesMissingLoad,
        units: {
          load: "intervals.icu training load",
        },
      };

      // A past window is history: its labels name the window's end, not
      // "current" or "last" days.
      const pastWindow = !endsToday;
      let output = `**Fitness Trend (CTL/ATL/TSB)**\n`;
      output += `${result.period.start_date} to ${result.period.end_date} (${days} days${pastWindow ? ", a past window" : ""}, source: ${source})\n\n`;

      if (current) {
        output += `**${pastWindow ? "End of window" : "Current"} (as of ${current.date})**\n`;
        output += `  Fitness (CTL): ${current.ctl}\n`;
        output += `  Fatigue (ATL): ${current.atl}\n`;
        output += `  Form (TSB): ${formatSigned(current.tsb)}\n`;
        // Only for an athlete whose intervals.icu shows the percentage, so
        // the number they see there is the number they read here.
        if (loaded.formDisplay === "percent" && current.form_percent !== null)
          output += `  Form as a percentage of fitness: ${formatSigned(Math.round(current.form_percent))}% (the number intervals.icu shows for this athlete)\n`;
        output += "\n";
      }

      if (trendSummary) {
        // The delta runs to the last series day, so a past window names it.
        const lastWeek =
          pastWindow && current ? `7 days to ${current.date}` : "Last 7 days";
        output += `**${lastWeek}**: CTL ${formatSigned(trendSummary.ctl_7d_delta)}, TSB ${formatSigned(trendSummary.tsb_7d_delta)}\n\n`;
      }

      if (flags.length > 0) {
        output += `**Flags**\n`;
        for (const flag of flags) {
          output += `  - ${flag}\n`;
        }
        output += `\n`;
      }

      if (resolvedProjectDays > 0 && projection.length > 0) {
        const nextPlanned = calendarPlanEnd?.nextDate ?? null;
        const resumes =
          nextPlanned !== null && nextPlanned <= projection.at(-1)!.date;
        output += `**Projection (${resolvedProjectDays} days${plannedLoadsAfter ? `, load from ${parts.map(partText).join(", ")}` : projectionSource ? `, ${projectionSource}: ${calendarPlanEnd?.date === null ? `no planned load ${resumes ? `before ${calendarPlanEnd.nextDate}, so rest until then` : "found, so all rest"}` : "intervals.icu's projection from the planned workouts"}` : typedPlannedLoads ? ", planned load" : ", zero load"})**\n`;
        if (tsbPositiveDate === endDate) {
          output += `  TSB is already positive today (${endDate})\n`;
        } else if (tsbPositiveDate) {
          // Said only where the projection has more than one part.
          let part = "";
          if (tsbPositiveSource === "rest" && typedPlannedLoads?.length)
            part = ", only by resting: no load is given that late";
          else if (plannedLoadsAfter)
            part =
              tsbPositiveSource === "calendar"
                ? ", in the calendar plan"
                : ", in the plannedLoads part";
          output += `  TSB returns positive on ${tsbPositiveDate}${part}\n`;
        } else if (restPositiveDate) {
          output += `  TSB returns positive on ${restPositiveDate}, but only by resting: the plan has a gap or ends before that day\n`;
        } else {
          output += `  TSB stays negative for the whole projection\n`;
        }
        const planEnd = projection.find(
          (day) => day.date === (plannedLoadsAfter ?? calendarPlanEnd?.date),
        );
        if (planEnd) {
          output += `  ${(plannedLoadsAfter ? loaded.plannedLoadsAfterCertain : calendarPlanEnd?.certain) ? "Last planned day" : `Last day with a planned load${parts.filter((p) => p.source === "calendar").length > 1 ? " before a gap" : ""}`} (${planEnd.date}): CTL ${planEnd.ctl}, TSB ${formatSigned(planEnd.tsb)}\n`;
        }
        const last = projection[projection.length - 1];
        if (last) {
          const rest = calendarPlanEnd
            ? ` (all rest ${restStretchesText(calendarPlanEnd, endDate, last.date)})`
            : "";
          output += `  End of projection (${last.date}): CTL ${last.ctl}, TSB ${formatSigned(last.tsb)}${rest}\n`;
        }
        output += `\n`;
      }

      if (taper) {
        output += `**Taper plan to ${taper.target_date} (target TSB ${formatSigned(taper.target_tsb)})**\n`;
        if (taper.weeks.length > 0) {
          for (const week of taper.weeks) {
            output += `${formatTaperWeek(week)}\n`;
          }
          const landing = taper.days[taper.days.length - 1]!;
          output += `  Lands ${landing.date}: CTL ${landing.ctl}, ATL ${landing.atl}, TSB ${formatSigned(landing.tsb)}\n`;
          output += `  Total planned load ${taper.total_load}`;
          output +=
            taper.recent_daily_load > 0
              ? ` (recent average ${taper.recent_daily_load}/day)\n`
              : `\n`;
        }
        if (!taper.feasible) {
          output += `  Note: ${taper.note}\n`;
        }
        output += `\n`;
      }

      // Some hosts pass only this text to the model, so the days before the
      // last 14 are listed too, one per week counting back from the most
      // recent, rather than left to structuredContent alone. A window over
      // half a year lists one per four weeks, to stay in the response budget.
      const recent = displaySeries.slice(-14);
      const earlier = displaySeries.slice(0, -14);
      const step = displaySeries.length > 183 ? 28 : 7;
      const weekly = earlier.filter(
        (_, i) => (earlier.length - 1 - i) % step === 0,
      );
      if (weekly.length > 0) {
        output += `**Earlier, ${step === 7 ? "weekly" : "every 4 weeks"}** (every ${step}th day)\n`;
        // One day's load says nothing about the days around it.
        for (const day of weekly) {
          output += `  ${day.date}: ${formatForm(day)}\n`;
        }
        output += `\n`;
      }
      if (recent.length > 0) {
        output += `**Last ${recent.length} days${pastWindow ? " of the window" : ""}**\n`;
        for (const day of recent) {
          output += `${formatDay(day)}\n`;
        }
        output += `\n`;
      }

      for (const warning of warnings) {
        output += `Note: ${warning}\n`;
      }

      warnOnSchemaDrift(name, FitnessTrendOutputSchema, result);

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
              context: `compute fitness trend for ${days} days${newest ? ` to ${newest}` : ""}`,
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
