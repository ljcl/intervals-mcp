/**
 * Reads what `runConditions.ts` judges: the forecast, the planned run the
 * duration comes from, the recent run a window is set beside, and the air
 * quality and UV of the windows. Three entry points, so a caller that wants
 * only the best window (a daily brief) pays for no activity, FIT file or
 * Open-Meteo read.
 */
import {
  type ActivityWeather,
  loadActivityWeather,
  type WeatherDifference,
  weatherDifference,
} from "./activityWeather";
import {
  AIR_CAVEAT,
  airAttribution,
  airNotes,
  airOfWindow,
  airZoneNote,
  missingAirNote,
  NO_AIR,
  type WindowAir,
} from "./airQuality";
import { airQualityEnabled, getTimeZone } from "./config";
import { HttpError } from "./fetchClient";
import {
  type ForecastArea,
  getForecastLocations,
  getWeatherForecasts,
  type IntervalsEvent,
  type IntervalsForecast,
  listActivities,
  listPlannedWorkouts,
} from "./intervalsClient";
import {
  AirQualityUnavailableError,
  getHourlyAir,
  type HourlyAir,
} from "./openMeteoClient";
import { NO_PROGRESS, type ReportProgress } from "./progress";
import {
  FORECAST_STEP_HOURS,
  type ForecastDaySummary,
  forecastDay,
  forecastDifferenceNote,
  type JudgedWindow,
  lastStep,
  rankRunWindows,
} from "./runConditions";
import { OUTDOOR_RUN_TYPES } from "./startClusters";
import { addDays } from "./utils/localDate";
import { isIndoor } from "./utils/running";

/** Start times considered when the caller gives none. */
export const DEFAULT_EARLIEST_START = "05:00";
export const DEFAULT_LATEST_START = "21:00";
/** Days read for the next planned run, the asked day included. */
export const PLAN_LOOKAHEAD_DAYS = 14;
/** The recent run is from these last days and within this share of the duration. */
const RECENT_RUN_DAYS = 42;
const RECENT_RUN_TOLERANCE = 0.2;

export type RunConditionsStatus =
  | "ok"
  | "daily_only"
  | "beyond_forecast"
  | "no_duration"
  | "no_time_left"
  | "no_location"
  | "location_disabled"
  | "no_forecast";

/** The planned run the duration comes from. */
interface PlannedRunRef {
  event_id: number;
  date: string;
  name: string;
}

export interface RunConditions {
  status: RunConditionsStatus;
  /** Why there are no windows; null with status "ok". */
  message: string | null;
  date: string;
  /** The forecast location's label, never its coordinates or full place text. */
  location: string | null;
  /** For `loadRunAirQuality` only: a tool must take it out of its result. */
  area: ForecastArea | null;
  earliest_start: string;
  latest_start: string;
  duration_min: number | null;
  duration_source: "argument" | "planned_run" | null;
  planned_run: PlannedRunRef | null;
  /** Best first. */
  windows: JudgedWindow[];
  day: ForecastDaySummary | null;
  warnings: string[];
}

const placeName = (label: string | null | undefined) =>
  label?.trim() || "a location with no name";

/** A 404 as null: how an account with no location answers is not verified. */
async function orNullOn404<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof HttpError && error.response.status === 404)
      return null;
    throw error;
  }
}

/** Why no forecast came back, from the athlete's weather settings. */
async function missingForecast(
  apiKey: string,
): Promise<Pick<RunConditions, "status" | "message" | "location">> {
  const locations = (await orNullOn404(getForecastLocations(apiKey))) ?? [];
  if (locations.length === 0)
    return {
      status: "no_location",
      message:
        "No forecast location is set in intervals.icu, so there is no forecast. Add one in the intervals.icu settings, under weather.",
      location: null,
    };
  const on = locations.find((l) => l.enabled !== false);
  const location = (on ?? locations[0]!).label ?? null;
  return on
    ? {
        status: "no_forecast",
        message: `intervals.icu has the forecast location ${placeName(location)}, but gave no forecast for it now. Try again in 10 minutes.`,
        location,
      }
    : {
        status: "location_disabled",
        message: `The forecast location ${placeName(location)} is turned off in intervals.icu, so there is no forecast. Turn it on in the intervals.icu settings, under weather.`,
        location,
      };
}

const hasRows = (f: IntervalsForecast) =>
  (f.hourly?.length ?? 0) > 0 || (f.daily?.length ?? 0) > 0;

const eventDay = (event: IntervalsEvent) => event.start_date_local.slice(0, 10);

/** The first outdoor planned run from `date` on with no paired activity. */
async function nextPlannedRun(
  apiKey: string,
  date: string,
): Promise<IntervalsEvent | null> {
  const events = await listPlannedWorkouts(apiKey, {
    oldest: date,
    newest: addDays(date, PLAN_LOOKAHEAD_DAYS - 1),
  });
  return (
    events.find(
      (e) =>
        OUTDOOR_RUN_TYPES.has(e.type ?? "") && e.paired_activity_id == null,
    ) ?? null
  );
}

/**
 * The start times on `date`, best first, for `durationMin` or, without it,
 * for the next planned run that is not done. `now` is the athlete's wall
 * clock ("YYYY-MM-DD HH:mm"): today's earlier starts are left out. Anything
 * that leaves no answer is a `status` with a `message`, not an error.
 */
export async function loadRunConditions(
  apiKey: string,
  options: {
    date: string;
    now: string;
    earliestStart?: string;
    latestStart?: string;
    durationMin?: number;
  },
  progress: ReportProgress = NO_PROGRESS,
): Promise<RunConditions> {
  const { date, now } = options;
  const time = now.slice(11);
  const asked = options.earliestStart ?? DEFAULT_EARLIEST_START;
  const isToday = date === now.slice(0, 10);
  const earliest = isToday && time > asked ? time : asked;
  const latest = options.latestStart ?? DEFAULT_LATEST_START;
  const result: RunConditions = {
    status: "ok",
    message: null,
    date,
    location: null,
    area: null,
    earliest_start: earliest,
    latest_start: latest,
    duration_min: options.durationMin ?? null,
    duration_source: options.durationMin === undefined ? null : "argument",
    planned_run: null,
    windows: [],
    day: null,
    warnings: [],
  };
  const stop = (status: RunConditionsStatus, message: string) => ({
    ...result,
    status,
    message,
  });

  progress("Reading the weather forecast");
  const forecasts = (
    (await orNullOn404(getWeatherForecasts(apiKey))) ?? []
  ).filter(hasRows);
  const forecast = forecasts.find((f) => f.error == null) ?? forecasts[0];
  if (!forecast) return { ...result, ...(await missingForecast(apiKey)) };

  const steps = forecast.hourly ?? [];
  const days = forecast.daily ?? [];
  result.location = forecast.label ?? null;
  if (forecast.lat != null && forecast.lon != null)
    result.area = { lat: forecast.lat, lon: forecast.lon };
  result.day = forecastDay(days, date);
  if (forecast.error != null)
    result.warnings.push(
      "intervals.icu reported an error for this forecast, so it can be out of date.",
    );
  const others = forecasts.filter((f) => f !== forecast);
  if (others.length > 0)
    result.warnings.push(
      `intervals.icu has more than one forecast location. This is the first; not used: ${others.map((f) => placeName(f.label)).join(", ")}.`,
    );

  const stepsEnd = lastStep(steps);
  if (stepsEnd === null || stepsEnd.slice(0, 10) < date) {
    if (result.day)
      return stop(
        "daily_only",
        `${stepsEnd === null ? "The forecast has no 3-hour steps now" : `The 3-hour steps end at ${stepsEnd}`}, so ${date} has one row for the whole day. It has less detail and cannot rank start times.`,
      );
    const lastDay = days
      .flatMap((d) => d.id ?? [])
      .sort()
      .at(-1);
    return stop(
      "beyond_forecast",
      `The forecast has nothing for ${date}${lastDay ? `; its last day is ${lastDay}` : ""}.`,
    );
  }
  if (isToday && time > latest)
    return stop(
      "no_time_left",
      `It is ${time}, after the latest start of ${latest}. Pass a later latestStart, or date ${addDays(date, 1)} for tomorrow.`,
    );

  if (options.durationMin === undefined) {
    progress("Reading the next planned run");
    const event = await nextPlannedRun(apiKey, date);
    if (!event)
      return stop(
        "no_duration",
        `No planned run is still to do from ${date} to ${addDays(date, PLAN_LOOKAHEAD_DAYS - 1)}, so the length of the run is unknown. Pass durationMin.`,
      );
    result.planned_run = {
      event_id: event.id,
      date: eventDay(event),
      name: event.name ?? "Planned run",
    };
    const minutes = Math.round((event.moving_time ?? 0) / 60);
    if (minutes <= 0)
      return stop(
        "no_duration",
        `The next planned run, "${result.planned_run.name}" on ${result.planned_run.date}, has no planned time. Pass durationMin.`,
      );
    result.duration_min = minutes;
    result.duration_source = "planned_run";
    if (result.planned_run.date !== date)
      result.warnings.push(
        `No run is still to do on ${date}. The length is from the next planned run, "${result.planned_run.name}" on ${result.planned_run.date}: pass that date for its own day.`,
      );
  }

  const { windows, unjudged } = rankRunWindows({
    steps,
    days,
    date,
    earliest,
    latest,
    durationMin: result.duration_min!,
  });
  if (windows.length === 0)
    return stop(
      result.day ? "daily_only" : "no_forecast",
      `The forecast has no ${FORECAST_STEP_HOURS}-hour steps for a whole run of ${result.duration_min} min in these start times; they end at ${stepsEnd}.${result.day ? " The row for the whole day has less detail." : ""}`,
    );
  if (windows.every(({ window: w }) => w.dry === false))
    result.warnings.push(
      "No judged time is dry: the best time is only the best of the wet ones.",
    );
  if (unjudged.length > 0)
    result.warnings.push(
      `Not judged, because the ${FORECAST_STEP_HOURS}-hour steps do not cover the whole run: starts ${unjudged.map((u) => (u.start_from === u.start_to ? `at ${u.start_from}` : `from ${u.start_from} to ${u.start_to}`)).join(", and ")}.`,
    );
  const early = windows.find(
    ({ window: w }) => w.steps_from > `${date} ${w.start_from}`,
  );
  if (early)
    result.warnings.push(
      `The forecast now starts at ${early.window.steps_from}, so a run that starts before then is judged from that row on.`,
    );
  return { ...result, windows };
}

/** What the air quality and UV values of the windows mean, or why there are none. */
export interface RunAirQuality {
  status: "off" | "no_windows" | "ok" | "unavailable";
  /** Why every value, or some, is null, or can be beside the wrong time. */
  message: string | null;
  /** What to do about the best time; empty when no value matters. */
  notes: string[];
  caveat: string | null;
  attribution: string | null;
}

/**
 * The air quality and UV of each window, in the order of
 * `conditions.windows`, from Open-Meteo. Sends nothing while AIR_QUALITY is off
 * or when there is no window. A failed read gives nulls and a message, never an
 * error; only a cancelled call throws.
 */
export async function loadRunAirQuality(
  { windows, date, duration_min, area }: RunConditions,
  progress: ReportProgress = NO_PROGRESS,
): Promise<{ report: RunAirQuality; values: WindowAir[] }> {
  const without = (
    status: RunAirQuality["status"],
    message: string | null = null,
  ) => ({
    report: { status, message, notes: [], caveat: null, attribution: null },
    values: windows.map(() => NO_AIR),
  });
  if (!airQualityEnabled()) return without("off");
  if (windows.length === 0 || duration_min === null)
    return without("no_windows");
  if (!area)
    return without(
      "unavailable",
      "Air quality and UV were not read: intervals.icu gave no coordinates for the forecast location.",
    );
  progress("Reading the air quality and UV");
  let air: HourlyAir;
  try {
    air = await getHourlyAir(area);
  } catch (error) {
    if (!(error instanceof AirQualityUnavailableError)) throw error;
    return without(
      "unavailable",
      `Air quality and UV could not be read: ${error.message}.`,
    );
  }
  const values = windows.map(({ window }) =>
    airOfWindow(air, window, date, duration_min),
  );
  const starts = windows.map(({ window }) => window);
  const missing = missingAirNote(values, air, starts, date, duration_min);
  if (values.every((v) => Object.values(v).every((n) => n === null)))
    return without("unavailable", missing);
  const notes = [missing, airZoneNote(air, getTimeZone(), date)];
  return {
    report: {
      status: "ok",
      message: notes.filter((note) => note !== null).join(" ") || null,
      notes: airNotes(starts.map((w, i) => ({ ...w, ...values[i]! }))),
      caveat: AIR_CAVEAT,
      attribution: airAttribution(date.slice(0, 4)),
    },
    values,
  };
}

export interface RecentRunComparison {
  activity_id: string;
  date: string;
  name: string;
  duration_min: number;
  weather: ActivityWeather;
  /** The window's mean minus the run's weather. */
  difference: WeatherDifference;
  note: string | null;
}

/**
 * The newest outdoor run of about `durationMin` beside `best`, by its weather;
 * null when no recent run has a similar length and a temperature. Costs the
 * activity list and one FIT file.
 */
export async function loadRecentRunComparison(
  apiKey: string,
  best: JudgedWindow,
  durationMin: number,
  today: string,
  progress: ReportProgress = NO_PROGRESS,
): Promise<RecentRunComparison | null> {
  progress("Reading a recent run of similar length");
  const activities = await listActivities(
    apiKey,
    { oldest: addDays(today, 1 - RECENT_RUN_DAYS), newest: today },
    progress,
  );
  const minutes = (a: { moving_time?: number | null }) =>
    (a.moving_time ?? 0) / 60;
  const run = activities.find(
    (a) =>
      OUTDOOR_RUN_TYPES.has(a.type ?? "") &&
      !isIndoor(a) &&
      (a.average_temp ?? a.average_weather_temp) != null &&
      Math.abs(minutes(a) - durationMin) <= durationMin * RECENT_RUN_TOLERANCE,
  );
  if (!run) return null;
  const weather = await loadActivityWeather(apiKey, run.id, run);
  if (!weather) return null;
  const difference = weatherDifference(weather, best.mean);
  return {
    activity_id: run.id,
    date: run.start_date_local.slice(0, 10),
    name: run.name ?? "Run",
    duration_min: Math.round(minutes(run)),
    weather,
    difference,
    note: forecastDifferenceNote(difference),
  };
}
