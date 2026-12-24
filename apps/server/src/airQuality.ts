/**
 * Smoke (PM2.5), ozone and UV beside the start times of `get-run-conditions`
 * (#597), the one home of their bands and words. Pure: `openMeteoClient.ts`
 * fetches. They never change the order of the times: the model is coarse
 * (about 45 km and 3-hourly outside Europe). No text here says that the air
 * is safe, because the model can miss local smoke.
 */
import { round } from "./formatters";
import { type HourlyAir } from "./openMeteoClient";
import { type RunWindow, wallMinutes } from "./runConditions";
import { nowLocal } from "./utils/localDate";

interface Band {
  from: number;
  name: string;
  advice: string;
  /** What to do when no time is in a lower band. Not for sun. */
  noLower?: string;
}

const NO_LOWER = "No other time here is in a lower band";
/** For a band whose advice is only for people at risk. */
const OPTION_AT_RISK = `${NO_LOWER}, so for people at risk a treadmill or another day is an option.`;
/** For a band whose advice is for everyone. */
const INDOORS = `${NO_LOWER}, so a treadmill or another day is the choice.`;

/**
 * Where each value starts to matter, lowest first. Sources, all for hourly
 * values (docs/tools.md): PM2.5, EPA Victoria's 1-hour categories; ozone, the
 * 1-hour information and alert thresholds of Directive (EU) 2024/2881; UV,
 * the WHO UV index.
 */
const PM2_5_BANDS: Band[] = [
  {
    from: 25,
    name: "poor",
    advice:
      "People with a heart or lung condition, and others at risk, should consider less exercise outdoors",
    noLower: OPTION_AT_RISK,
  },
  {
    from: 50,
    name: "very poor",
    advice: "Everyone should consider less exercise outdoors",
    noLower: INDOORS,
  },
  {
    from: 150,
    name: "extremely poor",
    advice: "Stay indoors as much as possible",
    noLower: INDOORS,
  },
];
const OZONE_BANDS: Band[] = [
  {
    from: 180,
    name: "over the EU information threshold",
    advice: "It is a risk for sensitive people even for a short time",
    noLower: OPTION_AT_RISK,
  },
  {
    from: 240,
    name: "over the EU alert threshold",
    advice: "It is a risk for everyone even for a short time",
    noLower: INDOORS,
  },
];
const SUN_PROTECTION = "Wear a shirt, a hat and sunscreen, and look for shade";
const STRONG_SUN =
  "Avoid the midday sun, and wear a shirt, a hat and sunscreen";
const UV_BANDS: Band[] = [
  { from: 3, name: "moderate", advice: SUN_PROTECTION },
  { from: 6, name: "high", advice: SUN_PROTECTION },
  { from: 8, name: "very high", advice: STRONG_SUN },
  { from: 11, name: "extreme", advice: STRONG_SUN },
];

/** The highest value in the hours around the runs of one window. */
export interface WindowAir {
  pm2_5_max_ug_m3: number | null;
  ozone_max_ug_m3: number | null;
  uv_index_max: number | null;
}

export const NO_AIR: WindowAir = {
  pm2_5_max_ug_m3: null,
  ozone_max_ug_m3: null,
  uv_index_max: null,
};

interface Measure {
  key: keyof WindowAir;
  label: string;
  unit: string;
  bands: Band[];
  /** The field of {@link HourlyAir} it is read from. */
  field: "pm2_5" | "ozone" | "uv_index";
}

const MEASURES: Measure[] = [
  {
    key: "pm2_5_max_ug_m3",
    label: "PM2.5 (smoke or other fine dust)",
    unit: " µg/m³",
    bands: PM2_5_BANDS,
    field: "pm2_5",
  },
  {
    key: "ozone_max_ug_m3",
    label: "ozone",
    unit: " µg/m³",
    bands: OZONE_BANDS,
    field: "ozone",
  },
  {
    key: "uv_index_max",
    label: "UV index",
    unit: "",
    bands: UV_BANDS,
    field: "uv_index",
  },
];

const level = (bands: Band[], value: number) =>
  bands.filter((band) => value >= band.from).length;

/** The highest of `values`; null when one is missing, which could be it. */
const highest = (values: (number | null | undefined)[]): number | null =>
  values.every((v) => v != null) ? Math.max(...values) : null;

type Starts = Pick<RunWindow, "start_from" | "start_to">;

/** The wall-clock minute at which the last run of `window` ends. */
const lastEnd = (window: Starts, date: string, durationMin: number) =>
  wallMinutes(`${date} ${window.start_to}`)! + durationMin;

/**
 * The highest hourly values over every run of `window`: from the hour at or
 * before the first start to the hour at or after the last end. The hours follow
 * each other in time, so one that a clock change skips or repeats is no gap.
 * Null when an hour has no value. UV is a whole number, as the WHO reports it.
 */
export function airOfWindow(
  air: HourlyAir,
  window: Starts,
  date: string,
  durationMin: number,
): WindowAir {
  const times = air.time.map((time) => wallMinutes(time)!);
  const start = wallMinutes(`${date} ${window.start_from}`)!;
  const end = lastEnd(window, date, durationMin);
  const first = times.findLastIndex((at) => at <= start);
  const last = times.findIndex((at) => at >= end);
  if (first === -1 || last === -1) return NO_AIR;
  const highestOf = (field: Measure["field"]) =>
    highest(times.slice(first, last + 1).map((_, i) => air[field][first + i]));
  const pm = highestOf("pm2_5");
  const ozone = highestOf("ozone");
  const uv = highestOf("uv_index");
  return {
    pm2_5_max_ug_m3: pm === null ? null : round(pm, 1),
    ozone_max_ug_m3: ozone === null ? null : round(ozone),
    uv_index_max: uv === null ? null : round(uv),
  };
}

/** The values of one time that matter, with their band; empty when none does. */
export function airText(air: WindowAir): string[] {
  return MEASURES.flatMap(({ key, label, unit, bands }) => {
    const value = air[key];
    const band = value === null ? undefined : bands[level(bands, value) - 1];
    return band ? [`${label} up to ${value}${unit} (${band.name})`] : [];
  });
}

/**
 * The highest of each measure that is under its first band at every time with a
 * value, so that "read and low" is not silent; null when there is none.
 */
export function airLowText(windows: WindowAir[]): string | null {
  const low = MEASURES.flatMap(({ key, label, unit, bands }) => {
    const values = windows.flatMap((w) => w[key] ?? []);
    const max = Math.max(...values);
    return values.length > 0 && level(bands, max) === 0
      ? [`${label} up to ${max}${unit}`]
      : [];
  });
  return low.length === 0
    ? null
    : `Under the first band used here at every time with a value: ${low.join(", ")}.`;
}

/**
 * What to do about each value of the best time that matters, with the time
 * that is lowest when one is in a lower band. A time with no value is unknown,
 * never "not lower". `windows` are best first.
 */
export function airNotes(windows: (WindowAir & Starts)[]): string[] {
  const best = windows[0];
  if (!best) return [];
  return MEASURES.flatMap(({ key, label, unit, bands }) => {
    const value = best[key];
    const at = value === null ? 0 : level(bands, value);
    if (value === null || at === 0) return [];
    const { name, advice, noLower } = bands[at - 1]!;
    const lower = windows
      .filter((w) => w[key] !== null && level(bands, w[key]) < at)
      .sort((a, b) => a[key]! - b[key]!)[0];
    const other = lower
      ? `Lower: start ${lower.start_from === lower.start_to ? lower.start_from : `${lower.start_from} to ${lower.start_to}`}, up to ${lower[key]}${unit}.`
      : windows.some((w) => w[key] === null)
        ? "No other time with a value is in a lower band, and some times have no value."
        : noLower;
    return [
      `The best time has ${label} up to ${value}${unit}, ${name}. ${advice}.${other ? ` ${other}` : ""}`,
    ];
  });
}

/** Said with every answer that has the values, whatever they are. */
export const AIR_CAVEAT =
  "Air quality and UV are the highest hourly value of the run, from a coarse model (about 45 km and 3-hourly outside Europe). It can miss local smoke, so a low value does not mean that the air is safe: when there is smoke about, check the official local readings. They do not change the order.";

/**
 * The credit that Open-Meteo (CC BY 4.0) and the Copernicus Atmosphere
 * Monitoring Service ask for. "Modified": a window has the highest of its hours.
 */
export const airAttribution = (year: string) =>
  `Air quality and UV data by Open-Meteo.com (https://open-meteo.com/, CC BY 4.0) from CAMS forecasts (CAMS ENSEMBLE in Europe). Contains modified Copernicus Atmosphere Monitoring Service information ${year}.`;

/**
 * Names what some times, or all, have no value for, and why; null when every
 * time has all. `values` are those of `windows`, in the same order.
 */
export function missingAirNote(
  values: WindowAir[],
  air: HourlyAir,
  windows: Starts[],
  date: string,
  durationMin: number,
): string | null {
  const reasons = new Set<string>();
  const missing = MEASURES.filter(({ key, field }) => {
    const lastHour =
      air.time[air.time.findLastIndex((_, i) => air[field][i] != null)];
    const without = windows.filter((_, i) => values[i]![key] === null);
    for (const window of without)
      reasons.add(
        lastHour && lastEnd(window, date, durationMin) > wallMinutes(lastHour)!
          ? "the model ends after about 4 days"
          : "Open-Meteo gave no value for some of their hours",
      );
    return without.length > 0;
  });
  if (missing.length === 0) return null;
  const what = values.every((v) => MEASURES.every(({ key }) => v[key] === null))
    ? "Air quality and UV are not known for these times"
    : `Some times have no value for ${missing.map((m) => m.label).join(", ")}`;
  return `${what}: ${[...reasons].join(", and ")}.`;
}

/**
 * Said when the forecast location's zone has another UTC offset on `date` than
 * the athlete's: which of the two the intervals.icu rows use is not verified
 * (docs/api-notes.md), so the values can be beside the wrong start times.
 */
export function airZoneNote(
  air: HourlyAir,
  timeZone: string,
  date: string,
): string | null {
  const noon = new Date(`${date}T12:00:00Z`);
  const minutes = Math.abs(
    wallMinutes(nowLocal(air.zone, noon))! -
      wallMinutes(nowLocal(timeZone, noon))!,
  );
  return minutes === 0
    ? null
    : `The forecast location is in another time zone than yours, so the air quality and UV can be ${round(minutes / 60, 2)} h off these start times.`;
}
