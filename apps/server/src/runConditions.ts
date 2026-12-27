/**
 * The best time to run from the intervals.icu forecast (#592), the one home
 * of the window math. Pure: `loadRunConditions.ts` fetches, this judges.
 *
 * A forecast row has no offset: its `id` is local wall-clock time
 * ("2031-03-04 09:00"), so times here are minutes on that wall clock and
 * never pass through a time zone. A 3-hour row is a value at its label, and
 * its rain is most likely the total of the 3 hours before it, which is not
 * verified (docs/api-notes.md). So a run is judged on every row from the last
 * one at or before its start to the first one at or after its end: that holds
 * whichever way the rain is counted.
 */
import {
  type HeatConditions,
  WEATHER_NOTE_THRESHOLD_C,
  type WeatherDifference,
} from "./activityWeather";
import { formatSigned, round } from "./formatters";
import {
  type IntervalsForecastDay,
  type IntervalsForecastStep,
} from "./intervalsClient";
import { addDays } from "./utils/localDate";

/** Hours between two forecast rows. */
export const FORECAST_STEP_HOURS = 3 as const;
/**
 * The most minutes from one row to the next, and from a start to the first
 * row of the forecast. An hour over the step, because a clock change can put
 * 4 wall-clock hours between two rows. Over it a row is missing.
 */
const MAX_ROW_GAP_MIN = (FORECAST_STEP_HOURS + 1) * 60;
/** Less rain and snow than this in every 3-hour step counts as dry, mm. */
const DRY_BELOW_MM = 0.5;
/** Wet times rank by which of these their wettest step stays under, mm. */
const WET_BANDS_MM = [2.5, 7.5];
/**
 * The feels-like temperature the ranking calls ideal, °C: about where
 * endurance races are run best. A rule of thumb, not the athlete's own.
 */
const IDEAL_FEELS_LIKE_C = 10;
/** A smaller gap than this is within the error of a forecast, °C. */
const FEELS_LIKE_TIE_C = 1;
/** From here on a run is by effort, not by pace, °C. Rules of thumb. */
const HOT_FEELS_LIKE_C = 25;
const HUMID_DEW_POINT_C = 18;
/** intervals.icu sends the provider's m/s, whatever the athlete's setting. */
const KMH_PER_MPS = 3.6;

export const RANKING_RULE = `Dry times first (under ${DRY_BELOW_MM} mm of rain or snow in each 3-hour step), then wet times by their wettest step (under ${WET_BANDS_MM.join(" mm, under ")} mm, then more), then those with unknown rain. Within each, the feels-like temperature that stays closest to ${IDEAL_FEELS_LIKE_C} °C through the whole run (the coolest time on a warm day, the mildest on a cold one). Times less than ${FEELS_LIKE_TIE_C} °C further from it than the closest one left count as equal: then the lowest gust in whole km/h, then more daylight, then the closest feels-like, then the earliest. Feels-like leaves out the wind, so read wind and gusts too.`;

export type Daylight = "all" | "part" | "none";

/** One group of start times that the same forecast rows cover. */
export interface RunWindow {
  /** First and last start, HH:mm. */
  start_from: string;
  start_to: string;
  /** When a run from each of those starts ends, HH:mm. */
  end_from: string;
  end_to: string;
  /** First and last forecast row judged, YYYY-MM-DD HH:mm. */
  steps_from: string;
  steps_to: string;
  dry: boolean | null;
  rain_max_mm_per_3h: number | null;
  snow_max_mm_per_3h: number | null;
  temp_max_c: number | null;
  feels_like_max_c: number | null;
  feels_like_min_c: number | null;
  /** Read between the two nearest rows, at the clock time of the same name. */
  feels_like_start_from_c: number | null;
  feels_like_start_to_c: number | null;
  feels_like_end_from_c: number | null;
  feels_like_end_to_c: number | null;
  dew_point_max_c: number | null;
  wind_max_kmh: number | null;
  gust_max_kmh: number | null;
  daylight: Daylight | null;
}

/** Starts next to each other, HH:mm. */
export interface StartRange {
  start_from: string;
  start_to: string;
}

/** A window with what only the server needs: its mean weather. */
export interface JudgedWindow {
  window: RunWindow;
  /** The mean of its rows, to set beside a past run's average. */
  mean: HeatConditions;
}

/** Minutes of a wall-clock "YYYY-MM-DD HH:mm"; null when it is not one. */
export function wallMinutes(label: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(label ?? "");
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  return Date.UTC(year!, month! - 1, day, hour, minute) / 60_000;
}

const wallLabel = (minutes: number) =>
  new Date(minutes * 60_000).toISOString().slice(0, 16).replace("T", " ");
const clock = (minutes: number) => wallLabel(minutes).slice(11);

const toKmh = (mps: number | null | undefined) =>
  mps == null ? null : round(mps * KMH_PER_MPS);
const oneDp = (value: number | null | undefined) =>
  value == null ? null : round(value, 1);

interface Row {
  at: number;
  step: IntervalsForecastStep;
}

/** The rows with a readable time, oldest first. */
const readableRows = (steps: IntervalsForecastStep[]): Row[] =>
  steps
    .flatMap((step) => {
      const at = wallMinutes(step.id);
      return at === null ? [] : [{ at, step }];
    })
    .sort((a, b) => a.at - b.at);

/** The last 3-hour row, YYYY-MM-DD HH:mm; null when there is none. */
export function lastStep(steps: IntervalsForecastStep[]): string | null {
  const last = readableRows(steps).at(-1);
  return last ? wallLabel(last.at) : null;
}

/**
 * The rows that cover a run, or null when the forecast does not. A row leaves
 * the forecast as its time passes, so a run that starts now has no row before
 * it: the first row stands in.
 */
function coveringRows(rows: Row[], start: number, end: number): Row[] | null {
  const first = Math.max(
    rows.findLastIndex((r) => r.at <= start),
    0,
  );
  const last = rows.findIndex((r) => r.at >= end);
  if (last === -1) return null;
  const covering = rows.slice(first, last + 1);
  if (covering[0]!.at - start > MAX_ROW_GAP_MIN) return null;
  return covering.every(
    (r, i) => i === 0 || r.at - covering[i - 1]!.at <= MAX_ROW_GAP_MIN,
  )
    ? covering
    : null;
}

/** The run's share of daylight, from the sunrise and sunset of its days. */
function daylightOf(
  days: IntervalsForecastDay[],
  date: string,
  start: number,
  end: number,
): Daylight | null {
  let light = 0;
  for (const d of [date, addDays(date, 1)]) {
    const day = days.find((row) => row.id === d);
    const sunrise = wallMinutes(`${d} ${day?.sunrise}`);
    const sunset = wallMinutes(`${d} ${day?.sunset}`);
    if (sunrise === null || sunset === null) {
      // Only the days the run touches matter.
      if (end > wallMinutes(`${d} 00:00`)!) return null;
      continue;
    }
    light += Math.max(0, Math.min(end, sunset) - Math.max(start, sunrise));
  }
  return light === 0 ? "none" : light === end - start ? "all" : "part";
}

/**
 * The worst value over the rows. Null when any row lacks it: a worst of the
 * rows that have one could hide the bad hour.
 */
function worst(
  rows: Row[],
  pick: (step: IntervalsForecastStep) => number | null | undefined,
  of: (...values: number[]) => number = Math.max,
): number | null {
  const values = rows.map((r) => pick(r.step));
  return values.every((v) => v != null) ? of(...values) : null;
}

function mean(
  rows: Row[],
  pick: (step: IntervalsForecastStep) => number | null | undefined,
): number | null {
  const sum = worst(rows, pick, (...values) =>
    values.reduce((total, v) => total + v, 0),
  );
  return sum === null ? null : sum / rows.length;
}

const feelsLike = (step: IntervalsForecastStep) => step.feels_like ?? step.temp;

/**
 * Feels-like at a clock time, on the line between the rows on each side. A time
 * before the first row takes that row. `rows` reach to `at` or after it.
 */
function feelsLikeAt(rows: Row[], at: number): number | null {
  const next = rows.findIndex((r) => r.at >= at);
  const after = rows[next]!;
  const before = rows[next - 1];
  const to = feelsLike(after.step) ?? null;
  if (!before || after.at === at) return to;
  const from = feelsLike(before.step);
  if (from == null || to === null) return null;
  return from + ((to - from) * (at - before.at)) / (after.at - before.at);
}

/** 0 when dry, then the band of the wettest step, and unknown last. */
function wetRank(rain: number | null, snow: number | null): number {
  if (rain === null || snow === null) return WET_BANDS_MM.length + 2;
  const wettest = Math.max(rain, snow);
  return [DRY_BELOW_MM, ...WET_BANDS_MM].filter((mm) => wettest >= mm).length;
}

/**
 * What the ranking compares, lower is better: only values the result shows, so
 * a reader can check the order. An unknown value is Infinity.
 */
interface RankKey {
  wet: number;
  /** How far feels-like gets from the ideal during the run, °C. */
  offIdeal: number;
  gust: number;
  dark: number;
  start: number;
}

function rankKey(window: RunWindow, wet: number, start: number): RankKey {
  const { feels_like_max_c: max, feels_like_min_c: min, daylight } = window;
  return {
    wet,
    offIdeal:
      max === null || min === null
        ? Number.POSITIVE_INFINITY
        : round(
            Math.max(max - IDEAL_FEELS_LIKE_C, IDEAL_FEELS_LIKE_C - min),
            1,
          ),
    gust: window.gust_max_kmh ?? Number.POSITIVE_INFINITY,
    dark: daylight === "all" ? 0 : daylight === "part" ? 1 : 2,
    start,
  };
}

/**
 * Best first by {@link RANKING_RULE}, one pick at a time. Not a sort: A can tie
 * with B and B with C while A and C differ, so no comparator can hold the rule.
 */
function bestFirst<T extends { key: RankKey }>(items: T[]): T[] {
  const left = [...items];
  const ranked: T[] = [];
  while (left.length > 0) {
    let tied = left;
    const keepLowest = (place: keyof RankKey, tieBelow = 0) => {
      const best = Math.min(...tied.map(({ key }) => key[place]));
      tied = tied.filter(
        ({ key }) =>
          key[place] === best || round(key[place] - best, 1) < tieBelow,
      );
    };
    keepLowest("wet");
    keepLowest("offIdeal", FEELS_LIKE_TIE_C);
    keepLowest("gust");
    keepLowest("dark");
    keepLowest("offIdeal");
    keepLowest("start");
    const pick = tied[0]!;
    ranked.push(pick);
    left.splice(left.indexOf(pick), 1);
  }
  return ranked;
}

/**
 * The start times from `earliest` to `latest` (HH:mm on `date`), judged over
 * the whole run and ranked best first. Tries `earliest`, each full hour and
 * `latest`. Starts that the same rows cover have the same worst values, so they
 * come back as one window: 3-hour rows cannot tell 06:00 from 07:00. Starts that
 * the rows do not cover come back in `unjudged`, in order.
 */
export function rankRunWindows({
  steps,
  days,
  date,
  earliest,
  latest,
  durationMin,
}: {
  steps: IntervalsForecastStep[];
  days: IntervalsForecastDay[];
  date: string;
  earliest: string;
  latest: string;
  durationMin: number;
}): { windows: JudgedWindow[]; unjudged: StartRange[] } {
  const rows = readableRows(steps);
  const from = wallMinutes(`${date} ${earliest}`)!;
  const to = wallMinutes(`${date} ${latest}`)!;
  const starts = [from];
  for (let t = (Math.floor(from / 60) + 1) * 60; t < to; t += 60)
    starts.push(t);
  if (to > from) starts.push(to);

  const groups = new Map<
    string,
    { rows: Row[]; daylight: Daylight | null; first: number; last: number }
  >();
  const unjudged: StartRange[] = [];
  let inGap = false;
  for (const start of starts) {
    const covering = coveringRows(rows, start, start + durationMin);
    if (!covering) {
      const at = clock(start);
      if (inGap) unjudged.at(-1)!.start_to = at;
      else unjudged.push({ start_from: at, start_to: at });
      inGap = true;
      continue;
    }
    inGap = false;
    const daylight = daylightOf(days, date, start, start + durationMin);
    const key = `${covering[0]!.at} ${covering.at(-1)!.at} ${daylight}`;
    const group = groups.get(key);
    if (group) group.last = start;
    else
      groups.set(key, { rows: covering, daylight, first: start, last: start });
  }

  const judged = [...groups.values()].map(
    ({ rows: covering, daylight, first, last }) => {
      const rain = oneDp(worst(covering, (s) => s.rain));
      const snow = oneDp(worst(covering, (s) => s.snow));
      const wet = wetRank(rain, snow);
      const feelsAt = (at: number) => oneDp(feelsLikeAt(covering, at));
      const window: RunWindow = {
        start_from: clock(first),
        start_to: clock(last),
        end_from: clock(first + durationMin),
        end_to: clock(last + durationMin),
        steps_from: wallLabel(covering[0]!.at),
        steps_to: wallLabel(covering.at(-1)!.at),
        dry: rain === null || snow === null ? null : wet === 0,
        rain_max_mm_per_3h: rain,
        snow_max_mm_per_3h: snow,
        temp_max_c: oneDp(worst(covering, (s) => s.temp)),
        feels_like_max_c: oneDp(worst(covering, feelsLike)),
        feels_like_min_c: oneDp(worst(covering, feelsLike, Math.min)),
        feels_like_start_from_c: feelsAt(first),
        feels_like_start_to_c: feelsAt(last),
        feels_like_end_from_c: feelsAt(first + durationMin),
        feels_like_end_to_c: feelsAt(last + durationMin),
        dew_point_max_c: oneDp(worst(covering, (s) => s.dew_point)),
        wind_max_kmh: toKmh(worst(covering, (s) => s.wind_speed)),
        gust_max_kmh: toKmh(worst(covering, (s) => s.wind_gust)),
        daylight,
      };
      const meanWeather: HeatConditions = {
        temperature_c: oneDp(mean(covering, (s) => s.temp)),
        humidity_pct: oneDp(mean(covering, (s) => s.humidity)),
        dew_point_c: oneDp(mean(covering, (s) => s.dew_point)),
      };
      return {
        window,
        mean: meanWeather,
        key: rankKey(window, wet, first),
      };
    },
  );
  const windows = bestFirst(judged).map(({ window, mean: weather }) => ({
    window,
    mean: weather,
  }));
  return { windows, unjudged };
}

/**
 * Feels-like over a run, as text. The cold end is said too when it is below the
 * ideal, because it can then be what decides the order.
 */
export function feelsLikeText({
  feels_like_min_c: min,
  feels_like_max_c: max,
}: Pick<RunWindow, "feels_like_min_c" | "feels_like_max_c">): string | null {
  if (min === null || max === null) return null;
  if (min >= IDEAL_FEELS_LIKE_C) return `feels like up to ${max} °C`;
  return min === max
    ? `feels like ${max} °C`
    : `feels like between ${min} and ${max} °C`;
}

export interface ForecastDaySummary {
  date: string;
  description: string | null;
  temp_min_c: number | null;
  temp_max_c: number | null;
  feels_like_morning_c: number | null;
  feels_like_day_c: number | null;
  feels_like_evening_c: number | null;
  rain_mm: number | null;
  snow_mm: number | null;
  wind_max_kmh: number | null;
  gust_max_kmh: number | null;
  sunrise: string | null;
  sunset: string | null;
}

/**
 * The daily row of `date`. Its dew point is left out on purpose: it pairs the
 * day's highest temperature with one humidity value and reads too high
 * (docs/api-notes.md).
 */
export function forecastDay(
  days: IntervalsForecastDay[],
  date: string,
): ForecastDaySummary | null {
  const day = days.find((row) => row.id === date);
  if (!day) return null;
  return {
    date,
    description: day.weather?.[0]?.description ?? null,
    temp_min_c: oneDp(day.temp?.min),
    temp_max_c: oneDp(day.temp?.max),
    feels_like_morning_c: oneDp(day.feels_like?.morn),
    feels_like_day_c: oneDp(day.feels_like?.day),
    feels_like_evening_c: oneDp(day.feels_like?.eve),
    rain_mm: oneDp(day.rain),
    snow_mm: oneDp(day.snow),
    wind_max_kmh: toKmh(day.wind_speed),
    gust_max_kmh: toKmh(day.wind_gust),
    sunrise: day.sunrise ?? null,
    sunset: day.sunset ?? null,
  };
}

/**
 * What to do about heat, when `feelsLikeC` or `dewPointC` is high; null
 * otherwise. It gives no pace: heat did not show clearly enough in the
 * runs that were checked to put a number on it (#596).
 */
export function heatNote(
  subject: string,
  feelsLikeC: number | null,
  dewPointC: number | null,
): string | null {
  const parts = [
    feelsLikeC !== null && feelsLikeC >= HOT_FEELS_LIKE_C
      ? `feels like ${feelsLikeC} °C`
      : null,
    dewPointC !== null && dewPointC >= HUMID_DEW_POINT_C
      ? `has a dew point of ${dewPointC} °C`
      : null,
  ].filter((part) => part !== null);
  return parts.length === 0
    ? null
    : `${subject} ${parts.join(" and ")} at its worst: run by effort, not by a target pace.`;
}

/**
 * The forecast against a past run, when they differ by more than the
 * threshold `weatherNote` uses; null otherwise. `difference` is the forecast
 * minus the run.
 */
export function forecastDifferenceNote(
  difference: WeatherDifference,
): string | null {
  const [name, value] =
    difference.dew_point_c !== null
      ? ["dew point", difference.dew_point_c]
      : ["temperature", difference.temperature_c];
  if (value === null || Math.abs(value) <= WEATHER_NOTE_THRESHOLD_C)
    return null;
  return `The forecast ${name} is ${formatSigned(value, 1)} °C against that run: expect a ${value > 0 ? "higher" : "lower"} heart rate at the same pace.`;
}
