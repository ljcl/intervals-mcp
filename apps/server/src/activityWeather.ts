/**
 * The weather of one activity, the one home for it: get-activity,
 * get-running-summary and compare-activities all build it here. So is the
 * temperature of one group of runs against another ({@link compareTemperatures}).
 *
 * intervals.icu's activity record has its own weather service's temperature,
 * wind and rain (null when it has none) and the file's average temperature
 * (`average_temp`), but never humidity. The humidity, and so the dew point,
 * comes from the original FIT file (`fitWeather.ts`). Heat and humidity raise
 * heart rate at the same pace, so two runs compared without them can read
 * conditions as fitness.
 *
 * The wind is modelled: buildings and trees change it at street level. So
 * the texts call it that, and no pace cost is given for it.
 */

import { speedDisplayForSport } from "@intervals-mcp/data";
import { type FitWeather, readFitWeather } from "./fitWeather";
import { formatSigned, round } from "./formatters";
import {
  getActivityFile,
  getActivityWeatherSummary,
  type IntervalsActivity,
  type IntervalsWeatherSummary,
} from "./intervalsClient";
import { isIndoor } from "./utils/running";

/** intervals.icu's modelled wind over an activity, or over part of one. */
export interface ActivityWind {
  wind_speed_kmh: number | null;
  wind_gust_kmh: number | null;
  /** Degrees the wind blows from (180 is a south wind). */
  wind_from_deg: number | null;
  /** The same as a compass point, e.g. "SSW". */
  wind_from: string | null;
  /** Share run into the wind, %. What the two shares leave is crosswind. */
  headwind_pct: number | null;
  tailwind_pct: number | null;
}

export interface ActivityWeather extends ActivityWind {
  /** °C. */
  temperature_c: number | null;
  /**
   * intervals.icu: its weather service; file: the uploaded file (the
   * weather an exporter such as HealthFit wrote, or a watch's own sensor,
   * which a wrist warms). Null when there is no temperature.
   */
  temperature_source: "intervals.icu" | "file" | null;
  /** intervals.icu weather service only. */
  feels_like_c: number | null;
  /** Relative humidity, %, from the FIT file. */
  humidity_pct: number | null;
  /** °C, from the file's own temperature and humidity (Magnus formula). */
  dew_point_c: number | null;
  /** The wettest hour's rain, showers included; a rate, not a total. */
  max_rain_mm_per_h: number | null;
}

/** The part of the weather that {@link weatherDifference} compares. */
export type HeatConditions = Pick<
  ActivityWeather,
  "temperature_c" | "humidity_pct" | "dew_point_c"
>;

const NO_WIND: ActivityWind = {
  wind_speed_kmh: null,
  wind_gust_kmh: null,
  wind_from_deg: null,
  wind_from: null,
  headwind_pct: null,
  tailwind_pct: null,
};

/** intervals.icu sends wind in m/s; the one place it becomes km/h. */
const windKmh = (mps: number | null | undefined): number | null => {
  const kmh = speedDisplayForSport("other").fromMps(mps);
  return kmh == null ? null : round(kmh, 1);
};

const COMPASS_POINTS =
  "N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW".split(" ");

const roundOrNull = (value: number | null | undefined): number | null =>
  value == null ? null : round(value);

/**
 * The wind of an activity record or a weather summary, which use the same
 * field names. Null without a wind speed: a summary with no weather still
 * has 0 for the shares and the direction, which is not a reading.
 */
function windOf(source: IntervalsWeatherSummary): ActivityWind | null {
  if (source.average_wind_speed == null) return null;
  const deg = source.prevailing_wind_deg ?? null;
  return {
    wind_speed_kmh: windKmh(source.average_wind_speed),
    wind_gust_kmh: windKmh(source.average_wind_gust),
    wind_from_deg: deg,
    wind_from:
      deg == null
        ? null
        : (COMPASS_POINTS[Math.round(deg / 22.5) % 16] ?? null),
    headwind_pct: roundOrNull(source.headwind_percent),
    tailwind_pct: roundOrNull(source.tailwind_percent),
  };
}

/**
 * Dew point in °C from air temperature (°C) and relative humidity (%), by
 * the Magnus formula with the Alduchov and Eskridge (1996) constants: within
 * about 0.4 °C from -40 to 50 °C.
 */
export function dewPointC(temperatureC: number, humidityPct: number): number {
  const a = 17.625;
  const b = 243.04;
  const gamma =
    Math.log(humidityPct / 100) + (a * temperatureC) / (b + temperatureC);
  return (b * gamma) / (a - gamma);
}

/**
 * The weather from the activity record and, when it was read, the FIT file.
 * The file's humidity comes with its own temperature, so when it has one,
 * that pair gives the temperature and the dew point: a dew point from one
 * source's temperature and another's humidity would mean nothing. Otherwise
 * intervals.icu's weather service comes before the file's average. Null when
 * there is no weather at all, and for an indoor activity: the humidity a
 * watch app writes in its file and intervals.icu's weather service give the
 * conditions outdoors, not the conditions of the run (#517).
 */
export function buildActivityWeather(
  activity: Pick<
    IntervalsActivity,
    | "average_weather_temp"
    | "average_feels_like"
    | "average_temp"
    | "trainer"
    | "max_rain"
    | keyof IntervalsWeatherSummary
  >,
  fit: FitWeather | null,
): ActivityWeather | null {
  if (isIndoor(activity)) return null;
  const fileTemperature = fit?.temperatureC ?? activity.average_temp ?? null;
  const humidity = fit?.humidityPct ?? null;
  let temperature: number | null;
  let source: ActivityWeather["temperature_source"];
  if (humidity != null && fileTemperature != null) {
    temperature = fileTemperature;
    source = "file";
  } else if (activity.average_weather_temp != null) {
    temperature = activity.average_weather_temp;
    source = "intervals.icu";
  } else {
    temperature = activity.average_temp ?? null;
    source = temperature == null ? null : "file";
  }
  const wind = windOf(activity);
  const weather: ActivityWeather = {
    temperature_c: temperature == null ? null : round(temperature, 1),
    temperature_source: source,
    feels_like_c:
      activity.average_feels_like == null
        ? null
        : round(activity.average_feels_like, 1),
    humidity_pct: humidity == null ? null : round(humidity),
    dew_point_c:
      humidity != null && fileTemperature != null
        ? round(dewPointC(fileTemperature, humidity), 1)
        : null,
    ...(wind ?? NO_WIND),
    // Read only beside a wind: a 0 without weather is not a dry run. Two
    // decimals, so that a trace of rain does not become a 0.
    max_rain_mm_per_h:
      wind == null || activity.max_rain == null
        ? null
        : round(activity.max_rain, 2),
  };
  return Object.values(weather).every((v) => v == null) ? null : weather;
}

/** True when intervals.icu holds a FIT file for the activity. */
function hasFitFile(activity: IntervalsActivity): boolean {
  return (
    activity.file_type?.toLowerCase() === "fit" && activity.source !== "STRAVA"
  );
}

/**
 * The activity's weather, reading its FIT file for the humidity. One extra
 * request (`GET /activity/{id}/file`, cached 10 minutes), only for a FIT
 * upload. `id` is the caller's id, so the URL matches its other reads. A
 * failed read is logged and leaves the humidity out: the weather never
 * fails the call it adds to, like get-activity's gear name.
 */
export async function loadActivityWeather(
  apiKey: string,
  id: string,
  activity: IntervalsActivity,
): Promise<ActivityWeather | null> {
  let fit: FitWeather | null = null;
  // An indoor activity has no weather to report, so its file is not read.
  if (!isIndoor(activity) && hasFitFile(activity)) {
    try {
      fit = readFitWeather(await getActivityFile(apiKey, id));
    } catch (error) {
      console.error(
        `Weather file for activity ${activity.id} not read: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return buildActivityWeather(activity, fit);
}

export const SOURCE_TEXT = {
  "intervals.icu": "intervals.icu weather",
  file: "activity file",
} as const;

/** "wind 14.4 km/h from the SSW" and the shares, for one line of text. */
function windParts(wind: ActivityWind): string[] {
  if (wind.wind_speed_kmh == null) return [];
  const from = wind.wind_from ? ` from the ${wind.wind_from}` : "";
  const parts = [`modelled wind ${wind.wind_speed_kmh} km/h${from}`];
  if (wind.wind_gust_kmh != null)
    parts.push(`gusts ${wind.wind_gust_kmh} km/h`);
  const { headwind_pct: head, tailwind_pct: tail } = wind;
  if (head != null && tail != null)
    parts.push(
      `headwind ${head}%, tailwind ${tail}%, crosswind ${Math.max(0, 100 - head - tail)}%`,
    );
  return parts;
}

/** The text line for one activity's weather, or null when it has none. */
export function formatWeatherLine(
  weather: ActivityWeather | null,
): string | null {
  if (!weather) return null;
  const parts: string[] = [];
  if (weather.temperature_c != null) parts.push(`${weather.temperature_c} °C`);
  if (weather.feels_like_c != null)
    parts.push(`feels like ${weather.feels_like_c} °C`);
  if (weather.humidity_pct != null)
    parts.push(`humidity ${weather.humidity_pct}%`);
  if (weather.dew_point_c != null)
    parts.push(`dew point ${weather.dew_point_c} °C`);
  const source = weather.temperature_source
    ? ` (${SOURCE_TEXT[weather.temperature_source]})`
    : "";
  const sky = windParts(weather);
  if (weather.max_rain_mm_per_h != null)
    sky.push(
      weather.max_rain_mm_per_h > 0
        ? `rain up to ${weather.max_rain_mm_per_h} mm/h`
        : "no rain",
    );
  const groups = [`${parts.join(", ")}${source}`, sky.join(", ")];
  return `Weather: ${groups.filter(Boolean).join("; ")}`;
}

/** Activity 2 minus activity 1, for each weather value both sides have. */
export interface WeatherDifference {
  temperature_c: number | null;
  humidity_pct: number | null;
  dew_point_c: number | null;
}

/**
 * A dew point or temperature gap above this many °C changes heart rate at
 * the same pace enough to matter in a comparison.
 */
export const WEATHER_NOTE_THRESHOLD_C = 5;

const diff = (a: number | null | undefined, b: number | null | undefined) =>
  a == null || b == null ? null : round(b - a, 1);

export function weatherDifference(
  weather1: HeatConditions | null,
  weather2: HeatConditions | null,
): WeatherDifference {
  return {
    temperature_c: diff(weather1?.temperature_c, weather2?.temperature_c),
    humidity_pct: diff(weather1?.humidity_pct, weather2?.humidity_pct),
    dew_point_c: diff(weather1?.dew_point_c, weather2?.dew_point_c),
  };
}

/**
 * A note when the conditions differ enough to explain part of a heart rate
 * difference: the dew point by more than 5 °C, or, when either side has no
 * dew point, the temperature by more than 5 °C. Null otherwise.
 */
export function weatherNote(difference: WeatherDifference): string | null {
  const effect =
    "warmer, more humid air raises heart rate at the same pace (often by 5 to 10 bpm), so part of the HR and efficiency difference can be the weather, not fitness";
  if (difference.dew_point_c != null) {
    if (Math.abs(difference.dew_point_c) <= WEATHER_NOTE_THRESHOLD_C)
      return null;
    return `The dew point differs by ${formatSigned(difference.dew_point_c, 1)} °C (activity 2 minus activity 1): ${effect}.`;
  }
  if (
    difference.temperature_c != null &&
    Math.abs(difference.temperature_c) > WEATHER_NOTE_THRESHOLD_C
  )
    return `The temperature differs by ${formatSigned(difference.temperature_c, 1)} °C (activity 2 minus activity 1; no dew point on both sides): ${effect}.`;
  return null;
}

export type TemperatureSource = NonNullable<
  ActivityWeather["temperature_source"]
>;

/** Weather service first, as in {@link buildActivityWeather}. */
const TEMPERATURE_SOURCES: TemperatureSource[] = ["intervals.icu", "file"];

/** One run's temperature from each source, °C, and the seconds that weight it. */
export interface TemperatureReading {
  seconds: number;
  temperatures: Record<TemperatureSource, number | null>;
}

/**
 * The temperatures an activity list row carries, each source apart, so a
 * caller can pick one source for a whole block, rounded as
 * {@link buildActivityWeather} rounds them. No request and no file read.
 * Both are null indoors: the record has the weather outdoors.
 */
export function temperatureReading(
  activity: Pick<
    IntervalsActivity,
    "average_weather_temp" | "average_temp" | "trainer"
  >,
  seconds: number,
): TemperatureReading {
  const indoor = isIndoor(activity);
  const celsius = (value: number | null | undefined) =>
    indoor || value == null ? null : round(value, 1);
  return {
    seconds,
    temperatures: {
      "intervals.icu": celsius(activity.average_weather_temp),
      file: celsius(activity.average_temp),
    },
  };
}

/** The source most of `readings` have, the weather service on a tie; null with none. */
export function mostCommonTemperatureSource(
  readings: TemperatureReading[],
): TemperatureSource | null {
  const count = (source: TemperatureSource) =>
    readings.filter((r) => r.temperatures[source] !== null).length;
  const most = TEMPERATURE_SOURCES.reduce((best, source) =>
    count(source) > count(best) ? source : best,
  );
  return count(most) > 0 ? most : null;
}

/** The time-weighted temperature of a group of runs, from one source. */
export interface TemperatureAverage {
  temperatureC: number;
  source: TemperatureSource;
  /** Runs with a temperature from `source`; the others are left out. */
  runs: number;
}

export interface TemperatureComparison {
  /** Null when no run of the half has a temperature. */
  earlier: TemperatureAverage | null;
  later: TemperatureAverage | null;
  /** `later` minus `earlier`, °C; null when no source covers both halves. */
  changeC: number | null;
  /** Why `changeC` is null; null when it is not. */
  notCompared: string | null;
  /** Set when `changeC` is past {@link WEATHER_NOTE_THRESHOLD_C}. */
  note: string | null;
}

function averageTemperature(
  readings: TemperatureReading[],
  source: TemperatureSource,
): TemperatureAverage | null {
  const known = readings.flatMap(({ seconds, temperatures }) => {
    const celsius = temperatures[source];
    return celsius === null ? [] : [{ seconds, celsius }];
  });
  if (known.length === 0) return null;
  const seconds = known.reduce((sum, r) => sum + r.seconds, 0);
  const weighted = known.reduce((sum, r) => sum + r.celsius * r.seconds, 0);
  return {
    temperatureC: round(weighted / seconds, 1),
    source,
    runs: known.length,
  };
}

/**
 * The later half of a block against the earlier one, on one source for both:
 * a change of source part-way would read as a change in the weather. Of the
 * sources with a run in each half, it takes the one with more runs in its
 * thinner half, the weather service on a tie. With none, each half keeps its
 * own temperature and nothing is compared. `part` is what the text calls a
 * side: the halves of one window, or two blocks.
 */
export function compareTemperatures(
  earlier: TemperatureReading[],
  later: TemperatureReading[],
  part: "half" | "block" = "half",
): TemperatureComparison {
  const candidates = TEMPERATURE_SOURCES.map((source) => ({
    earlier: averageTemperature(earlier, source),
    later: averageTemperature(later, source),
  }));
  const most = (score: (c: (typeof candidates)[number]) => number) =>
    candidates.reduce((best, c) => (score(c) > score(best) ? c : best));
  const shared = most((c) =>
    Math.min(c.earlier?.runs ?? 0, c.later?.runs ?? 0),
  );
  if (shared.earlier && shared.later) {
    const changeC = round(
      shared.later.temperatureC - shared.earlier.temperatureC,
      1,
    );
    return {
      earlier: shared.earlier,
      later: shared.later,
      changeC,
      notCompared: null,
      note: temperatureNote(changeC, part),
    };
  }

  const own = {
    earlier: most((c) => c.earlier?.runs ?? 0).earlier,
    later: most((c) => c.later?.runs ?? 0).later,
  };
  const without =
    !own.earlier && !own.later
      ? "either"
      : !own.earlier
        ? "the earlier"
        : !own.later
          ? "the later"
          : null;
  return {
    ...own,
    changeC: null,
    notCompared: without
      ? `The temperatures cannot be compared: no run in ${without} ${part} has one.`
      : `The temperatures cannot be compared: they come from a different source in each ${part}.`,
    note: null,
  };
}

/** What a warmer or cooler later half does to a fitness comparison. */
function temperatureNote(
  changeC: number,
  part: "half" | "block",
): string | null {
  if (Math.abs(changeC) <= WEATHER_NOTE_THRESHOLD_C) return null;
  const effect =
    changeC > 0
      ? "warmer: heat raises heart rate at the same pace, so this can hide a gain in fitness"
      : "cooler: cooler air lowers heart rate at the same pace, so this can make fitness look better than it is";
  return `The later ${part} was ${Math.abs(changeC)} °C ${effect}. This is temperature only, without humidity.`;
}

/** "18 °C from 3 of 4 runs (activity file)"; `total` counts the half's runs. */
export function formatTemperatureAverage(
  average: TemperatureAverage | null,
  total: number,
): string {
  if (!average) return "unknown";
  return `${average.temperatureC} °C from ${average.runs} of ${total} run${total === 1 ? "" : "s"} (${SOURCE_TEXT[average.source]})`;
}

/**
 * The least average wind worth a sentence, km/h (3 m/s): the shares count
 * directions and ignore how strong the wind was.
 */
export const WIND_NOTE_MIN_KMH = 10.8;
/** Headwind-share gap between two activities worth a sentence, in points. */
export const WIND_NOTE_RUNS_PTS = 20;
/** The same between one run's halves, which swing more (docs/api-notes.md). */
export const WIND_NOTE_HALVES_PTS = 30;

/** True when both sides have a headwind share, at least `points` apart. */
function headwindDiffers(
  a: ActivityWind | null,
  b: ActivityWind | null,
  points: number,
): boolean {
  if (a?.headwind_pct == null || b?.headwind_pct == null) return false;
  return Math.abs(a.headwind_pct - b.headwind_pct) >= points;
}

/**
 * A sentence with both headwind shares when two activities' differ by
 * {@link WIND_NOTE_RUNS_PTS} or more and either had enough wind. It states the shares and names no
 * cause. Separate from {@link weatherNote}, which is about heat and is null
 * when the dew points are close.
 */
export function windNote(
  weather1: ActivityWeather | null,
  weather2: ActivityWeather | null,
): string | null {
  if (!headwindDiffers(weather1, weather2, WIND_NOTE_RUNS_PTS)) return null;
  const strongest = Math.max(
    weather1?.wind_speed_kmh ?? 0,
    weather2?.wind_speed_kmh ?? 0,
  );
  if (strongest < WIND_NOTE_MIN_KMH) return null;
  return `The headwind share differs: ${weather1?.headwind_pct}% of activity 1 (modelled wind ${weather1?.wind_speed_kmh} km/h) and ${weather2?.headwind_pct}% of activity 2 (${weather2?.wind_speed_kmh} km/h). No pace is corrected for wind.`;
}

/** The wind over each half of a run, and a sentence when they differ a lot. */
export interface WindByHalf {
  first_half: ActivityWind;
  second_half: ActivityWind;
  note: string | null;
}

/**
 * The sentence for {@link WindByHalf}: which half was into the wind. That
 * half needs the wind itself: a strong wind in the other half does not make
 * a calm one hard.
 */
export function halvesWindNote(
  first: ActivityWind,
  second: ActivityWind,
): string | null {
  if (!headwindDiffers(first, second, WIND_NOTE_HALVES_PTS)) return null;
  const firstShare = first.headwind_pct ?? 0;
  const secondShare = second.headwind_pct ?? 0;
  const [half, share, speed] =
    firstShare > secondShare
      ? ["first", firstShare, first.wind_speed_kmh]
      : ["second", secondShare, second.wind_speed_kmh];
  if ((speed ?? 0) < WIND_NOTE_MIN_KMH) return null;
  return `The ${half} half was ${share > 50 ? "mostly" : "more"} into the wind: headwind for ${firstShare}% of the first half and ${secondShare}% of the second (modelled wind ${first.wind_speed_kmh} and ${second.wind_speed_kmh} km/h). The verdict is not corrected for wind.`;
}

/**
 * The wind over each half of a run: two requests, and none for a run whose
 * own record has no wind or that was indoors (the invariant on
 * {@link getActivityWeatherSummary}). `halves` are raw stream indexes. Null
 * when either half has no wind; a failed read is logged and is null too, so
 * the wind never fails the call it adds to.
 */
export async function loadWindByHalf(
  apiKey: string,
  id: string,
  activity: IntervalsActivity,
  halves: { mid: number; end: number },
): Promise<WindByHalf | null> {
  if (isIndoor(activity) || activity.average_wind_speed == null) return null;
  try {
    const [first, second] = (
      await Promise.all([
        getActivityWeatherSummary(apiKey, id, { start: 0, end: halves.mid }),
        getActivityWeatherSummary(apiKey, id, {
          start: halves.mid,
          end: halves.end,
        }),
      ])
    ).map(windOf);
    if (!first || !second) return null;
    return {
      first_half: first,
      second_half: second,
      note: halvesWindNote(first, second),
    };
  } catch (error) {
    console.error(
      `Wind by half for activity ${activity.id} not read: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}

/** The text lines for {@link WindByHalf}: both halves, then the sentence. */
export function windByHalfLines(wind: WindByHalf | null): string[] {
  if (!wind) return [];
  const lines = [
    `  First half: ${windParts(wind.first_half).join(", ")}`,
    `  Second half: ${windParts(wind.second_half).join(", ")}`,
  ];
  if (wind.note) lines.push(`  ${wind.note}`);
  return ["Wind by half:", ...lines, ""];
}
