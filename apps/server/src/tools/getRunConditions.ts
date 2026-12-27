import { z } from "zod";
import { formatWeatherLine } from "../activityWeather";
import { airLowText, airText } from "../airQuality";
import { CallCancelledError } from "../callScope";
import { getTimeZone } from "../config";
import { formatSigned } from "../formatters";
import {
  DEFAULT_EARLIEST_START,
  DEFAULT_LATEST_START,
  loadRecentRunComparison,
  loadRunAirQuality,
  loadRunConditions,
  type RecentRunComparison,
} from "../loadRunConditions";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import {
  FORECAST_STEP_HOURS,
  type ForecastDaySummary,
  feelsLikeText,
  heatNote,
  RANKING_RULE,
} from "../runConditions";
import { dateInputSchema, dayLabel, nowLocal } from "../utils/localDate";
import { READ_ONLY } from "./_annotations";
import { prefixedErrorText, toolErrorText, unavailableReason } from "./_errors";
import { RunConditionsOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "get-run-conditions";

const description = `
Finds the best time to run from the weather forecast. Use it for "when should
I run tomorrow to beat the heat?", "will it rain on my long run?", "how hot
will it be this evening?", "is it too smoky to run?" or "do I need sunscreen?".

It ranks the start times of one day for the next planned run that is not done,
or for durationMin. Each time has the worst temperature, feels-like, dew
point, wind, gust and rain over the whole run, so a long run is judged on its
end as well as its start, and whether it is in daylight. The best time is set
beside the weather of one recent run of similar length.

For the weather of a finished run, use get-running-summary. For the plan
itself, use get-planned-workouts, and for where to run, suggest-run-route.

Notes:
- The forecast is for one location set in intervals.icu, which the reply
  names. It does not follow the athlete: say the name, and that it is wrong
  when they are travelling.
- The forecast has one step per 3 hours for about 5 days, so a time is a range
  of starts, not an exact minute. Later days, up to about 13 ahead, have one
  row for the whole day: status is then daily_only, with no ranked times.
- With no forecast location, one that is turned off, or no planned run, the
  status and message say so. That is not an error.
- On a hot or humid day it says to run by effort. It gives no pace for the
  heat, so do not work one out.
- Smoke (PM2.5), ozone and UV come from a coarse model and never change the
  order. air_quality.status off means that this server does not read them: say
  so when asked. Never say that the air is safe.
- It suggests a time and never changes the plan.
`;

const CLOCK_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const clockInput = z
  .string()
  .regex(CLOCK_RE, "must be a 24-hour time in HH:mm format");

const inputSchema = z.object({
  date: dateInputSchema
    .optional()
    .describe("The day to run, YYYY-MM-DD. Defaults to today."),
  earliestStart: clockInput
    .optional()
    .describe(
      `Earliest start, HH:mm, 24-hour, local. Defaults to ${DEFAULT_EARLIEST_START}, or now when that is later today.`,
    ),
  latestStart: clockInput
    .optional()
    .describe(
      `Latest start, HH:mm, 24-hour, local, on the same day. Defaults to ${DEFAULT_LATEST_START}.`,
    ),
  durationMin: z
    .number()
    .int()
    .min(5)
    .max(720)
    .optional()
    .describe(
      "Length of the run in minutes. Defaults to the planned time of the next planned run that is not done.",
    ),
});

type GetRunConditionsInput = z.infer<typeof inputSchema>;
type RunConditionsResponse = z.infer<typeof RunConditionsOutputSchema>;

const present = (parts: (string | null)[]) =>
  parts.filter((part) => part !== null).join(", ");
const value = (label: string, n: number | null, unit: string) =>
  n === null ? null : `${label} ${n} ${unit}`;
const range = (from: string | number | null, to: string | number | null) =>
  from === to ? `${from}` : `${from} to ${to}`;

export const DAYLIGHT_TEXT: Record<string, string> = {
  all: "in daylight",
  part: "partly in the dark",
  none: "in the dark",
};

function windowLine(w: RunConditionsResponse["windows"][number]): string {
  const extremes = feelsLikeText(w);
  const feels =
    extremes &&
    `${extremes} (${range(w.feels_like_start_from_c, w.feels_like_start_to_c)} at the start, ${range(w.feels_like_end_from_c, w.feels_like_end_to_c)} at the end)`;
  const rain =
    w.rain_max_mm_per_3h === null
      ? "rain unknown"
      : w.rain_max_mm_per_3h === 0
        ? "no rain"
        : `rain up to ${w.rain_max_mm_per_3h} mm in 3 hours`;
  return `Start ${range(w.start_from, w.start_to)}, end ${range(w.end_from, w.end_to)}: ${present(
    [
      feels,
      value("temperature up to", w.temp_max_c, "°C"),
      value("dew point up to", w.dew_point_max_c, "°C"),
      rain,
      w.snow_max_mm_per_3h
        ? `snow up to ${w.snow_max_mm_per_3h} mm in 3 hours`
        : null,
      value("wind up to", w.wind_max_kmh, "km/h"),
      value("gusts up to", w.gust_max_kmh, "km/h"),
      w.daylight && (DAYLIGHT_TEXT[w.daylight] ?? null),
      ...airText(w),
    ],
  )}`;
}

function dayLine(day: ForecastDaySummary): string {
  return `Whole day: ${present([
    day.description,
    day.temp_min_c === null || day.temp_max_c === null
      ? null
      : `${day.temp_min_c} to ${day.temp_max_c} °C`,
    value("feels like", day.feels_like_morning_c, "°C in the morning"),
    value("feels like", day.feels_like_day_c, "°C in the day"),
    value("feels like", day.feels_like_evening_c, "°C in the evening"),
    value("rain", day.rain_mm, "mm"),
    day.snow_mm ? `snow ${day.snow_mm} mm` : null,
    value("wind up to", day.wind_max_kmh, "km/h"),
    value("gusts up to", day.gust_max_kmh, "km/h"),
    day.sunrise && `sunrise ${day.sunrise}`,
    day.sunset && `sunset ${day.sunset}`,
  ])}`;
}

function recentRunLines(run: RecentRunComparison): string[] {
  const { difference: d } = run;
  const signed = (label: string, n: number | null, unit: string) =>
    n === null ? null : `${label} ${formatSigned(n, 1)} ${unit}`;
  const against = present([
    signed("temperature", d.temperature_c, "°C"),
    signed("humidity", d.humidity_pct, "points"),
    signed("dew point", d.dew_point_c, "°C"),
  ]);
  return [
    `Recent run of similar length: ${dayLabel(run.date)} "${run.name}" [${run.activity_id}], ${run.duration_min} min. ${formatWeatherLine(run.weather)}.`,
    ...(against
      ? [`The best time against it, on average over the run: ${against}.`]
      : []),
    ...(run.note ? [run.note] : []),
  ];
}

function renderText(r: RunConditionsResponse): string {
  const lines = [
    r.location === null && r.status !== "ok"
      ? `Run conditions, ${dayLabel(r.date)}`
      : `Run conditions, ${dayLabel(r.date)}: forecast for ${r.location ?? "a location with no name"}, in ${FORECAST_STEP_HOURS}-hour steps. This is a fixed intervals.icu setting, so it is wrong when you are elsewhere.`,
  ];
  if (r.message) lines.push(r.message);
  const [best, ...rest] = r.windows;
  if (best) {
    const source = r.planned_run
      ? `, the time planned for "${r.planned_run.name}" on ${dayLabel(r.planned_run.date)}`
      : "";
    lines.push(
      `Judged over ${r.duration_min} min${source}, for starts from ${r.earliest_start} to ${r.latest_start}. Each value is the worst of the ${FORECAST_STEP_HOURS}-hour steps around the whole run; feels-like at the start and end is estimated between steps.`,
      "",
      `Best time. ${windowLine(best)}`,
    );
    if (r.heat_note) lines.push(r.heat_note);
    lines.push(...r.air_quality.notes);
    if (rest.length > 0)
      lines.push(
        "",
        "Other times, best first:",
        ...rest.map((w, i) => `${i + 2}. ${windowLine(w)}`),
      );
    lines.push("", `Order: ${r.ranking}`);
    const { message, caveat, attribution } = r.air_quality;
    lines.push(
      ...[message, airLowText(r.windows), caveat, attribution].filter(
        (line) => line !== null,
      ),
    );
  }
  if (r.day) lines.push(dayLine(r.day));
  if (!best && r.heat_note) lines.push(r.heat_note);
  if (r.recent_run) lines.push(...recentRunLines(r.recent_run));
  lines.push(...r.warnings);
  return lines.join("\n");
}

/** The first argument problem the schema cannot see, or null. */
function argumentError(
  input: GetRunConditionsInput,
  date: string,
  today: string,
): string | null {
  if (date < today)
    return `${date} is before today (${today}), and the forecast starts today. For the weather of a finished run, use get-running-summary.`;
  const earliest = input.earliestStart ?? DEFAULT_EARLIEST_START;
  const latest = input.latestStart ?? DEFAULT_LATEST_START;
  return earliest > latest
    ? `earliestStart (${earliest}) is after latestStart (${latest}). Both are on the same day; pass both when one is outside ${DEFAULT_EARLIEST_START} to ${DEFAULT_LATEST_START}.`
    : null;
}

export const getRunConditionsTool = {
  name,
  title: "Run conditions",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: RunConditionsOutputSchema,
  execute: async (
    input: GetRunConditionsInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    const now = nowLocal(getTimeZone());
    const today = now.slice(0, 10);
    const date = input.date ?? today;
    const invalid = argumentError(input, date, today);
    if (invalid) {
      return {
        content: [{ type: "text" as const, text: prefixedErrorText(invalid) }],
        isError: true,
      };
    }

    try {
      const { area, ...conditions } = await loadRunConditions(
        apiKey,
        { ...input, date, now },
        progress,
      );
      const { windows, day, warnings, duration_min } = conditions;
      const best = windows[0];

      const recentRunRead = async (): Promise<RecentRunComparison | null> => {
        if (!best || duration_min === null) return null;
        try {
          return await loadRecentRunComparison(
            apiKey,
            best,
            duration_min,
            today,
            progress,
          );
        } catch (error) {
          if (error instanceof CallCancelledError) throw error;
          console.error(
            `${name}: recent run read failed: ${error instanceof Error ? error.message : String(error)}`,
          );
          warnings.push(
            `No recent run to compare with: the activities could not be read (${unavailableReason(error)}).`,
          );
          return null;
        }
      };
      const [recentRun, air] = await Promise.all([
        recentRunRead(),
        loadRunAirQuality({ ...conditions, area }, progress),
      ]);

      const structured: RunConditionsResponse = {
        ...conditions,
        step_hours: FORECAST_STEP_HOURS,
        ranking: RANKING_RULE,
        windows: windows.map((w, i) => ({ ...w.window, ...air.values[i]! })),
        heat_note: best
          ? heatNote(
              "The best time",
              best.window.feels_like_max_c,
              best.window.dew_point_max_c,
            )
          : // The daily dew point reads too high, so only the feels-like counts.
            heatNote("The day", day?.feels_like_day_c ?? null, null),
        air_quality: air.report,
        recent_run: recentRun,
        units: {
          temperature: "°C",
          wind: "km/h",
          precipitation: "mm",
          duration: "min",
          air: "µg/m³",
        },
      };
      warnOnSchemaDrift(name, RunConditionsOutputSchema, structured);
      return {
        content: [{ type: "text" as const, text: renderText(structured) }],
        structuredContent: structured,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, {
              context: "read the forecast",
              notFound: "No calendar was found for this athlete.",
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
