import { usualRangeText } from "@intervals-mcp/data";
import { z } from "zod";
import { getTimeZone } from "../config";
import { ctlAtlTsb } from "../fitnessTrend";
import { round } from "../formatters";
import {
  getWellness as getWellnessClient,
  type IntervalsWellness,
} from "../intervalsClient";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import {
  addDays,
  dateInputSchema,
  daysBetween,
  startOfWeekMonday,
  todayLocal,
  validateRange,
} from "../utils/localDate";
import {
  WELLNESS_SCORE_NAMES,
  WELLNESS_SCORES,
  type WellnessScore,
  wellnessScoreLabel,
} from "../utils/wellnessWrite";
import {
  baselineOldest,
  toUsualRange,
  type WellnessBaseline,
  wellnessBaseline,
} from "../wellnessBaseline";
import { READ_ONLY } from "./_annotations";
import { toolErrorText } from "./_errors";
import { fitListToBudget } from "./_responseBudget";
import { WellnessOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "get-wellness";

const description = `
Returns daily wellness from intervals.icu for a day or a date range: HRV
(rMSSD, SDNN or both), resting HR, sleep, weight, VO2max, steps,
CTL/ATL/TSB, food and fluid totals (energy, carbs, protein) from a food app,
and logged scores (readiness, soreness, fatigue, stress, mood, motivation,
injury, sleep quality, SpO2, respiration, comments). It also says whether
HRV, resting HR and sleep are low, high or normal for this athlete. Use it to
explain how a run felt, to check recovery, or for "did I eat and drink enough
before my long run?" (read the day before too). To log how the athlete feels,
use update-wellness.

For form trends or a taper, use get-fitness-trend. To find the days whose
comments mention a word, use search-wellness-comments.

Notes:
- With no date, oldest or newest, it returns today only. When today has no
  HRV, resting HR or sleep hours yet, the text says it has not synced and
  last_synced_day holds the latest of the 7 days before that has: give its
  date, and do not call it last night. A date after today is refused.
- A range can span 366 days. Past 90 days it returns weekly averages (Monday
  start) in weeks instead of daily rows, with no baseline, CTL/ATL/TSB, ramp,
  sleep score, SpO2, respiration or comments.
- With daily rows, baseline compares the 7-day average to the last day with
  the athlete's usual range (average of the 60 days before, plus or minus 1
  standard deviation). Do not read it as illness or strain.
- Food and fluid are only what was logged: a low total can be an incomplete
  log. Do not judge it or set a weight target.
- A range too long for the response size limit keeps the newest rows; the text
  names the call for the rest.
- rMSSD and SDNN are different measures; hrv_note says which the days have.
`;

const inputSchema = z.object({
  date: dateInputSchema
    .optional()
    .describe(
      "A single day (YYYY-MM-DD). Cannot be combined with oldest/newest.",
    ),
  oldest: dateInputSchema
    .optional()
    .describe("Inclusive lower bound (YYYY-MM-DD). Defaults to newest."),
  newest: dateInputSchema
    .optional()
    .describe("Inclusive upper bound (YYYY-MM-DD). Defaults to today."),
});

type GetWellnessInput = z.infer<typeof inputSchema>;

const MAX_RANGE_DAYS = 366;
/** A range longer than this returns weekly averages: 90 daily rows with
 * steps and VO2max synced measure about 43,600 characters, so the 40,000
 * character response budget keeps the newest 75 or so (with the baseline and
 * the cut note). */
export const DAILY_MAX_DAYS = 90;

/**
 * The raw keys a read asks for: the ones `mapWellnessDay` maps, as a daily
 * read spans at least 67 days. Every caller of `loadWellness` sends the same
 * list, so the card and its text share one cache entry.
 */
const WELLNESS_FIELDS = [
  "id",
  "ctl",
  "atl",
  "rampRate",
  "weight",
  "vo2max",
  "steps",
  "restingHR",
  "hrv",
  "hrvSDNN",
  "sleepSecs",
  "sleepScore",
  "readiness",
  "soreness",
  "fatigue",
  "stress",
  "mood",
  "motivation",
  "injury",
  "sleepQuality",
  "spO2",
  "respiration",
  "comments",
  "kcalConsumed",
  "carbohydrates",
  "protein",
  "hydrationVolume",
] as const satisfies (keyof IntervalsWellness)[];

/** A range line's comments are cut here, so 90 commented days fit the text. */
const COMMENT_MAX_CHARS = 80;

/** The food and fluid totals, with the raw key and decimals of each. */
const INTAKE_FIELDS = {
  energy_eaten_kcal: { wire: "kcalConsumed", decimals: 0 },
  carbohydrates_g: { wire: "carbohydrates", decimals: 0 },
  protein_g: { wire: "protein", decimals: 0 },
  fluid_l: { wire: "hydrationVolume", decimals: 2 },
} as const satisfies Record<
  string,
  { wire: keyof IntervalsWellness; decimals: number }
>;
type IntakeField = keyof typeof INTAKE_FIELDS;
const INTAKE_NAMES = Object.keys(INTAKE_FIELDS) as IntakeField[];

/**
 * A day's food and fluid. A key is absent when nothing synced, never null or
 * 0: most accounts have none, and null keys on every row would cut a 90-day
 * range further.
 */
type WellnessIntake = Partial<Record<IntakeField, number>> & {
  /** Only when the same day has a weight. */
  carbohydrates_g_per_kg?: number;
};

/** Mean of each total over the days that have it, with that day count. */
export type WellnessIntakeAverages = Partial<
  Record<IntakeField, { avg: number; days: number }>
>;

export interface WellnessDayEntry extends WellnessIntake {
  date: string;
  hrv_sdnn_ms: number | null;
  hrv_rmssd_ms: number | null;
  resting_hr: number | null;
  sleep_hours: number | null;
  sleep_score: number | null;
  weight_kg: number | null;
  vo2max: number | null;
  steps: number | null;
  ctl: number | null;
  atl: number | null;
  tsb: number | null;
  ramp_rate: number | null;
  readiness: number | null;
  soreness: number | null;
  fatigue: number | null;
  stress: number | null;
  mood: number | null;
  motivation: number | null;
  injury: number | null;
  sleep_quality: number | null;
  spo2: number | null;
  respiration: number | null;
  comments: string | null;
}

/** The totals as recorded, for averages; {@link roundIntake} is to show. */
function mapIntake(w: IntervalsWellness): WellnessIntake {
  const intake: WellnessIntake = {};
  for (const field of INTAKE_NAMES) {
    const { wire, decimals } = INTAKE_FIELDS[field];
    const value = w[wire] ?? 0;
    if (round(value, decimals) > 0) intake[field] = value;
  }
  const perKg =
    intake.carbohydrates_g && w.weight
      ? round(intake.carbohydrates_g / w.weight, 1)
      : 0;
  if (perKg > 0) intake.carbohydrates_g_per_kg = perKg;
  return intake;
}

/**
 * Averages of the food and fluid totals over the logged days before `today`,
 * whose totals can still grow. Undefined when no day has any.
 */
function averageIntake(
  days: WellnessDayEntry[],
  today: string,
): WellnessIntakeAverages | undefined {
  const averages: WellnessIntakeAverages = {};
  for (const field of INTAKE_NAMES) {
    const values = days.flatMap((d) =>
      d.date < today && d[field] !== undefined ? [d[field]] : [],
    );
    if (values.length === 0) continue;
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    averages[field] = {
      avg: round(mean, INTAKE_FIELDS[field].decimals),
      days: values.length,
    };
  }
  return Object.keys(averages).length > 0 ? averages : undefined;
}

/** What the totals can claim; undefined when no row shown has any. */
function buildIntakeNote(
  days: WellnessDayEntry[],
  today: string,
): string | undefined {
  const logged = days.filter((d) => INTAKE_NAMES.some((f) => f in d));
  if (logged.length === 0) return undefined;
  const note =
    "Food and fluid totals hold only what was logged and synced, so a low total can be an incomplete log, and a day with none is not a day without food.";
  return logged.some((d) => d.date === today)
    ? `${note} Today's totals can still grow, so averages leave today out.`
    : note;
}

/**
 * Maps one raw intervals.icu wellness record to the compact entry, with HRV
 * and sleep as recorded. Averages read these; {@link mapWellnessDay} is the entry to show.
 */
function mapUnroundedDay(w: IntervalsWellness): WellnessDayEntry {
  // CTL/ATL/TSB come from `ctlAtlTsb`, the one home get-fitness-trend reads
  // its wellness series through too. A day with only one of CTL or ATL still
  // reports it, with no TSB.
  const loads = w.ctl != null && w.atl != null ? ctlAtlTsb(w.ctl, w.atl) : null;

  return {
    date: w.id,
    hrv_sdnn_ms: w.hrvSDNN ?? null,
    hrv_rmssd_ms: w.hrv ?? null,
    resting_hr: w.restingHR ?? null,
    sleep_hours: w.sleepSecs != null ? w.sleepSecs / 3600 : null,
    sleep_score: w.sleepScore ?? null,
    weight_kg: w.weight ?? null,
    vo2max: w.vo2max ?? null,
    steps: w.steps ?? null,
    ctl: loads?.ctl ?? (w.ctl != null ? round(w.ctl, 1) : null),
    atl: loads?.atl ?? (w.atl != null ? round(w.atl, 1) : null),
    tsb: loads?.tsb ?? null,
    ramp_rate: w.rampRate != null ? round(w.rampRate, 1) : null,
    readiness: w.readiness ?? null,
    soreness: w.soreness ?? null,
    fatigue: w.fatigue ?? null,
    stress: w.stress ?? null,
    mood: w.mood ?? null,
    motivation: w.motivation ?? null,
    injury: w.injury ?? null,
    sleep_quality: w.sleepQuality ?? null,
    spo2: w.spO2 ?? null,
    respiration: w.respiration ?? null,
    comments: w.comments ?? null,
    ...mapIntake(w),
  };
}

function roundIntake(d: WellnessIntake): WellnessIntake {
  const rounded: WellnessIntake = {};
  for (const field of INTAKE_NAMES) {
    const value = d[field];
    if (value !== undefined)
      rounded[field] = round(value, INTAKE_FIELDS[field].decimals);
  }
  return rounded;
}

/** HRV and sleep hours to 1 decimal, and food and fluid, to show. */
function roundForDisplay(d: WellnessDayEntry): WellnessDayEntry {
  return {
    ...d,
    hrv_sdnn_ms: d.hrv_sdnn_ms != null ? round(d.hrv_sdnn_ms, 1) : null,
    hrv_rmssd_ms: d.hrv_rmssd_ms != null ? round(d.hrv_rmssd_ms, 1) : null,
    sleep_hours: d.sleep_hours != null ? round(d.sleep_hours, 1) : null,
    ...roundIntake(d),
  };
}

/** Maps one raw intervals.icu wellness record to the entry a tool returns. */
export function mapWellnessDay(w: IntervalsWellness): WellnessDayEntry {
  return roundForDisplay(mapUnroundedDay(w));
}

/** How far before today {@link lastSyncedDay} looks. */
const SYNC_LOOKBACK_DAYS = 7;

/**
 * Whether the device's night has reached intervals.icu: any of HRV, resting
 * HR or sleep hours. The row exists before that, with CTL/ATL (docs/api-notes.md),
 * and a sleep score, a logged score or a comment does not count.
 */
export function isWellnessSynced(day: WellnessDayEntry | undefined): boolean {
  return (
    day != null &&
    (day.hrv_rmssd_ms != null ||
      day.hrv_sdnn_ms != null ||
      day.resting_hr != null ||
      day.sleep_hours != null)
  );
}

/** The latest synced day in the 7 days before `today`, from `days` newest first. */
export function lastSyncedDay(
  days: WellnessDayEntry[],
  today: string,
): WellnessDayEntry | null {
  const from = addDays(today, -SYNC_LOOKBACK_DAYS);
  return (
    days.find((d) => d.date < today && d.date >= from && isWellnessSynced(d)) ??
    null
  );
}

/** The subjective 1 to 4 scores plus readiness, averaged per week. */
const WEEKLY_SCORE_FIELDS = [
  "readiness",
  ...WELLNESS_SCORE_NAMES.map((score) => WELLNESS_SCORES[score].output),
] as const;

export type WellnessWeekEntry = {
  /** Monday of the week; the first and last week of a range may be partial. */
  week_start: string;
  /** Days in the week that have a wellness record. */
  days: number;
  hrv_sdnn_ms: number | null;
  hrv_rmssd_ms: number | null;
  resting_hr: number | null;
  sleep_hours: number | null;
  weight_kg: number | null;
  vo2max: number | null;
  steps: number | null;
  /** Absent in a week with no logged day before today. */
  intake?: WellnessIntakeAverages;
} & Record<(typeof WEEKLY_SCORE_FIELDS)[number], number | null>;

export interface WellnessResponse {
  oldest: string;
  newest: string;
  count: number;
  units: {
    hrv: "ms";
    resting_hr: "bpm";
    sleep: "hours";
    weight: "kg";
    spo2: "%";
    respiration: "breaths/min";
  };
  hrv_note: string;
  /** Set only when a day has food or fluid totals. */
  intake_note?: string;
  /** Averages over the range's logged days, with daily rows of 2 days or more. */
  intake_averages?: WellnessIntakeAverages;
  days: WellnessDayEntry[];
  /**
   * Set only on a one-day read of today that has not synced: the latest day
   * of the 7 before it that has, or null when none has.
   */
  last_synced_day?: WellnessDayEntry | null;
  /**
   * The athlete's usual range to the range's last day. Set with daily rows,
   * and for a today that has no row yet.
   */
  baseline?: WellnessBaseline;
  /** Set with `weeks` when the range is past 90 days; `days` is then empty. */
  granularity?: "weekly";
  weeks?: WellnessWeekEntry[];
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return round(values.reduce((a, b) => a + b, 0) / values.length, 1);
}

function numbers(values: (number | null)[]): number[] {
  return values.filter((v): v is number => v != null);
}

/**
 * Monday-start weekly means, newest week first. Each field averages only the
 * days that carry it, so rMSSD and SDNN stay apart and a week with none of a
 * field reports null.
 */
export function aggregateWellnessWeeks(
  days: WellnessDayEntry[],
  today: string,
): WellnessWeekEntry[] {
  const byWeek = new Map<string, WellnessDayEntry[]>();
  for (const d of days) {
    const key = startOfWeekMonday(d.date);
    byWeek.set(key, [...(byWeek.get(key) ?? []), d]);
  }
  const mean = (
    group: WellnessDayEntry[],
    field: keyof WellnessDayEntry,
  ): number | null =>
    average(numbers(group.map((d) => d[field] as number | null)));
  return [...byWeek.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([week_start, group]) => {
      const intake = averageIntake(group, today);
      return {
        week_start,
        days: group.length,
        hrv_sdnn_ms: mean(group, "hrv_sdnn_ms"),
        hrv_rmssd_ms: mean(group, "hrv_rmssd_ms"),
        resting_hr: mean(group, "resting_hr"),
        sleep_hours: mean(group, "sleep_hours"),
        weight_kg: mean(group, "weight_kg"),
        vo2max: mean(group, "vo2max"),
        steps: mean(group, "steps"),
        ...(Object.fromEntries(
          WEEKLY_SCORE_FIELDS.map((f) => [f, mean(group, f)]),
        ) as Record<(typeof WEEKLY_SCORE_FIELDS)[number], number | null>),
        ...(intake && { intake }),
      };
    });
}

/**
 * Builds hrv_note from the HRV measures the days carry. Which measure is set
 * depends on the device (docs/api-notes.md), so the note never names one.
 */
function buildHrvNote(days: WellnessDayEntry[]): string {
  const hasRmssd = days.some((d) => d.hrv_rmssd_ms != null);
  const hasSdnn = days.some((d) => d.hrv_sdnn_ms != null);
  if (hasRmssd && hasSdnn)
    return "HRV has both rMSSD (hrv_rmssd_ms) and SDNN (hrv_sdnn_ms). They are different measures, so compare each only with its own norms.";
  if (hasRmssd)
    return "HRV is rMSSD (hrv_rmssd_ms). SDNN (hrv_sdnn_ms) is null.";
  if (hasSdnn)
    return "HRV is SDNN (hrv_sdnn_ms), not rMSSD (hrv_rmssd_ms is null). Do not compare SDNN values with rMSSD norms.";
  return "No HRV recorded.";
}

/** hrv_note for a today that has not synced: no HRV yet is not "none recorded". */
function buildUnsyncedHrvNote(lastSynced: WellnessDayEntry | null): string {
  const note = "Today has not synced yet, so it has no HRV.";
  return lastSynced?.hrv_rmssd_ms != null || lastSynced?.hrv_sdnn_ms != null
    ? `${note} In last_synced_day: ${buildHrvNote([lastSynced])}`
    : note;
}

/** "soreness 3 (High)": the score with the web app's label for it. */
export function formatScore(score: WellnessScore, value: number): string {
  const label = wellnessScoreLabel(score, value);
  const name = WELLNESS_SCORES[score].output.replace("_", " ");
  return label ? `${name} ${value} (${label})` : `${name} ${value}`;
}

/** Readiness and each logged 1 to 4 score with its label. */
function formatScores(d: WellnessDayEntry): string[] {
  const parts: string[] = [];
  if (d.readiness != null) parts.push(`readiness ${d.readiness}`);
  for (const score of WELLNESS_SCORE_NAMES) {
    const value = d[WELLNESS_SCORES[score].output];
    if (value != null) parts.push(formatScore(score, value));
  }
  return parts;
}

/** "energy 2450 kcal", "carbs 320 g (4.4 g/kg)", in the order of INTAKE_FIELDS. */
function formatIntake(d: WellnessDayEntry): string[] {
  const parts: string[] = [];
  if (d.energy_eaten_kcal !== undefined)
    parts.push(`energy ${d.energy_eaten_kcal} kcal`);
  if (d.carbohydrates_g !== undefined) {
    const perKg = d.carbohydrates_g_per_kg;
    parts.push(
      `carbs ${d.carbohydrates_g} g${perKg !== undefined ? ` (${perKg} g/kg)` : ""}`,
    );
  }
  if (d.protein_g !== undefined) parts.push(`protein ${d.protein_g} g`);
  if (d.fluid_l !== undefined) parts.push(`fluid ${d.fluid_l} L`);
  return parts;
}

/** Each average with its own count of logged days: "carbs 310 g (5 d)". */
function formatIntakeAverages(averages: WellnessIntakeAverages): string {
  const labels: Record<IntakeField, [string, string]> = {
    energy_eaten_kcal: ["energy", "kcal"],
    carbohydrates_g: ["carbs", "g"],
    protein_g: ["protein", "g"],
    fluid_l: ["fluid", "L"],
  };
  return INTAKE_NAMES.flatMap((field) => {
    const a = averages[field];
    const [label, unit] = labels[field];
    return a ? [`${label} ${a.avg} ${unit} (${a.days} d)`] : [];
  }).join(", ");
}

function formatWellnessDayBlock(d: WellnessDayEntry): string {
  const lines = [`Wellness ${d.date}`];

  const core: string[] = [];
  if (d.hrv_rmssd_ms != null)
    core.push(`HRV rMSSD ${d.hrv_rmssd_ms.toFixed(1)} ms`);
  if (d.hrv_sdnn_ms != null)
    core.push(`HRV SDNN ${d.hrv_sdnn_ms.toFixed(1)} ms`);
  if (d.resting_hr != null) core.push(`resting HR ${d.resting_hr}`);
  if (d.sleep_hours != null) core.push(`sleep ${d.sleep_hours.toFixed(1)} h`);
  if (d.weight_kg != null) core.push(`weight ${d.weight_kg} kg`);
  if (d.vo2max != null) core.push(`VO2max ${d.vo2max.toFixed(1)}`);
  if (d.steps != null) core.push(`steps ${d.steps}`);
  if (core.length > 0) lines.push(core.join(", "));

  const load: string[] = [];
  if (d.ctl != null) load.push(`CTL ${d.ctl.toFixed(1)}`);
  if (d.atl != null) load.push(`ATL ${d.atl.toFixed(1)}`);
  if (d.tsb != null) load.push(`TSB ${d.tsb.toFixed(1)}`);
  if (d.ramp_rate != null) load.push(`ramp ${d.ramp_rate.toFixed(1)}`);
  if (load.length > 0) lines.push(load.join(", "));

  const subjective = formatScores(d);
  if (d.spo2 != null) subjective.push(`SpO2 ${d.spo2}%`);
  if (d.respiration != null) subjective.push(`respiration ${d.respiration}`);
  if (d.sleep_score != null) subjective.push(`sleep score ${d.sleep_score}`);
  if (subjective.length > 0) lines.push(subjective.join(", "));

  const intake = formatIntake(d);
  if (intake.length > 0) lines.push(`Logged intake: ${intake.join(", ")}`);

  if (d.comments) lines.push(`Comments: ${d.comments}`);

  return lines.join("\n");
}

/**
 * A today that has not synced: says so first, then what today does have
 * (load, a logged score), then the latest day that has synced, by its date.
 */
function formatUnsyncedToday(
  today: string,
  day: WellnessDayEntry | undefined,
  lastSynced: WellnessDayEntry | null,
): string {
  const missing = `Today (${today}) has not synced yet: it has no HRV, resting HR or sleep hours.`;
  const blocks = [
    lastSynced
      ? `${missing} The latest day with any of them is ${lastSynced.date}; its values are for that date, not today.`
      : `${missing} None of the ${SYNC_LOOKBACK_DAYS} days before it has any of them.`,
  ];
  if (day) blocks.push(formatWellnessDayBlock(day));
  if (lastSynced) blocks.push(formatWellnessDayBlock(lastSynced));
  return blocks.join("\n\n");
}

function formatWellnessLine(d: WellnessDayEntry): string {
  const parts: string[] = [];
  if (d.hrv_rmssd_ms != null)
    parts.push(`HRV rMSSD ${d.hrv_rmssd_ms.toFixed(1)}`);
  if (d.hrv_sdnn_ms != null) parts.push(`HRV SDNN ${d.hrv_sdnn_ms.toFixed(1)}`);
  if (d.resting_hr != null) parts.push(`RHR ${d.resting_hr}`);
  if (d.sleep_hours != null) parts.push(`sleep ${d.sleep_hours.toFixed(1)}h`);
  if (d.sleep_score != null) parts.push(`sleep score ${d.sleep_score}`);
  if (d.weight_kg != null) parts.push(`wt ${d.weight_kg}kg`);
  if (d.vo2max != null) parts.push(`VO2max ${d.vo2max.toFixed(1)}`);
  if (d.steps != null) parts.push(`steps ${d.steps}`);
  if (d.ctl != null && d.atl != null)
    parts.push(`CTL/ATL ${d.ctl.toFixed(1)}/${d.atl.toFixed(1)}`);
  if (d.tsb != null) parts.push(`TSB ${d.tsb.toFixed(1)}`);
  parts.push(...formatScores(d));
  const intake = formatIntake(d);
  if (intake.length > 0) parts.push(`logged intake: ${intake.join(", ")}`);
  if (d.comments) {
    const oneLine = d.comments.replace(/\s+/g, " ").trim();
    parts.push(
      `comments "${oneLine.length > COMMENT_MAX_CHARS ? `${oneLine.slice(0, COMMENT_MAX_CHARS)}...` : oneLine}"`,
    );
  }
  return `${d.date}: ${parts.length > 0 ? parts.join(", ") : "no data"}`;
}

function formatWellnessWeekLine(w: WellnessWeekEntry): string {
  const parts: string[] = [];
  if (w.hrv_rmssd_ms != null) parts.push(`HRV rMSSD ${w.hrv_rmssd_ms}`);
  if (w.hrv_sdnn_ms != null) parts.push(`HRV SDNN ${w.hrv_sdnn_ms}`);
  if (w.resting_hr != null) parts.push(`RHR ${w.resting_hr}`);
  if (w.sleep_hours != null) parts.push(`sleep ${w.sleep_hours}h`);
  if (w.weight_kg != null) parts.push(`wt ${w.weight_kg}kg`);
  if (w.vo2max != null) parts.push(`VO2max ${w.vo2max}`);
  if (w.steps != null) parts.push(`steps ${Math.round(w.steps)}`);
  for (const f of WEEKLY_SCORE_FIELDS) {
    const v = w[f];
    if (v != null) parts.push(`${f.replace("_", " ")} ${v}`);
  }
  if (w.intake) parts.push(`logged intake: ${formatIntakeAverages(w.intake)}`);
  return `${w.week_start} (${w.days} d): ${parts.length > 0 ? parts.join(", ") : "no data"}`;
}

function formatWellnessAverages(days: WellnessDayEntry[]): string {
  // rMSSD and SDNN are different measures, so each gets its own average.
  const rmssd = average(numbers(days.map((d) => d.hrv_rmssd_ms)));
  const sdnn = average(numbers(days.map((d) => d.hrv_sdnn_ms)));
  const rhr = average(numbers(days.map((d) => d.resting_hr)));
  const sleep = average(numbers(days.map((d) => d.sleep_hours)));
  const vo2max = average(numbers(days.map((d) => d.vo2max)));
  const steps = average(numbers(days.map((d) => d.steps)));

  const parts: string[] = [];
  if (rmssd != null) parts.push(`HRV rMSSD ${rmssd.toFixed(1)} ms`);
  if (sdnn != null) parts.push(`HRV SDNN ${sdnn.toFixed(1)} ms`);
  if (rhr != null) parts.push(`resting HR ${rhr.toFixed(1)}`);
  if (sleep != null) parts.push(`sleep ${sleep.toFixed(1)} h`);
  if (vo2max != null) parts.push(`VO2max ${vo2max.toFixed(1)}`);
  if (steps != null) parts.push(`steps ${Math.round(steps)}`);

  return `Averages: ${parts.length > 0 ? parts.join(", ") : "no data"}`;
}

/** The 7-day average of each recorded measure against its usual range. */
function formatBaseline(b: WellnessBaseline): string {
  const measures = [
    { label: "HRV rMSSD", unit: "ms", measure: b.hrv_rmssd_ms },
    { label: "HRV SDNN", unit: "ms", measure: b.hrv_sdnn_ms },
    { label: "Resting HR", unit: "bpm", measure: b.resting_hr },
    { label: "Sleep", unit: "h", measure: b.sleep_hours },
  ].filter(({ measure }) => measure.days_7d + measure.days_60d > 0);
  if (measures.length === 0)
    return `No usual range: no HRV, resting HR or sleep from ${b.usual_oldest} to ${b.recent_newest}.`;
  return [
    `Your usual range is the average of ${b.usual_oldest} to ${b.usual_newest}, plus or minus 1 standard deviation. The 7-day average is ${b.recent_oldest} to ${b.recent_newest}.`,
    ...measures.map(
      ({ label, unit, measure }) =>
        `${label}: ${usualRangeText(toUsualRange(measure), unit)}`,
    ),
  ].join("\n");
}

/**
 * Builds the tool's text response. `allDays` is every day in range, newest
 * first; `response.days` may hold only the newest of them (the response
 * budget), and the averages still cover them all. `weekCount` is every week
 * in range, for the same cut. Exported for direct testing.
 */
export function formatWellnessText(
  response: WellnessResponse,
  allDays: WellnessDayEntry[] = response.days,
  weekCount = response.weeks?.length ?? 0,
): string {
  return [
    [
      formatWellnessRows(response, allDays, weekCount),
      ...(response.intake_note ? [response.intake_note] : []),
    ].join("\n"),
    ...(response.baseline ? [formatBaseline(response.baseline)] : []),
  ].join("\n\n");
}

function formatWellnessRows(
  response: WellnessResponse,
  allDays: WellnessDayEntry[],
  weekCount: number,
): string {
  const { oldest, newest, days, count, weeks } = response;

  if (weeks) {
    if (weeks.length === 0) return `No wellness data ${oldest} to ${newest}.`;
    return [
      `Wellness ${oldest} to ${newest}: ${count} days, weekly averages (Monday start, newest first)`,
      ...weeks.map(formatWellnessWeekLine),
      ...(weeks.length < weekCount
        ? [
            `Showing the newest ${weeks.length} of ${weekCount} weeks, to stay under the response size limit. For the rest, call get-wellness with oldest ${oldest} and newest ${addDays(weeks.at(-1)?.week_start ?? newest, -1)}.`,
          ]
        : []),
    ].join("\n");
  }

  if (oldest === newest) {
    const day = days[0];
    if (response.last_synced_day !== undefined)
      return formatUnsyncedToday(newest, day, response.last_synced_day);
    return day
      ? formatWellnessDayBlock(day)
      : `No wellness data for ${oldest}.`;
  }

  if (days.length === 0) return `No wellness data ${oldest} to ${newest}.`;

  const lines = [`Wellness ${oldest} to ${newest}: ${count} days`];
  for (const d of days) lines.push(formatWellnessLine(d));
  const oldestShown = days.at(-1)?.date;
  if (days.length < count && oldestShown)
    lines.push(
      `Showing the newest ${days.length} of ${count} days, to stay under the response size limit. For the rest, call get-wellness with oldest ${oldest} and newest ${addDays(oldestShown, -1)}.`,
    );
  lines.push(formatWellnessAverages(allDays));
  if (response.intake_averages)
    lines.push(
      `Logged intake averages: ${formatIntakeAverages(response.intake_averages)}`,
    );
  return lines.join("\n");
}

/**
 * The range a call reads: one day, or oldest/newest (each defaulting to the
 * other, newest to today). Refuses date with a range, a newest after today
 * and a range past 366 days, with the isError text. The one home get-wellness
 * and the wellness-trend app check a range through.
 */
export function resolveWellnessRange({
  date,
  oldest: rawOldest,
  newest: rawNewest,
}: {
  date?: string;
  oldest?: string;
  newest?: string;
}): { oldest: string; newest: string } | { error: string } {
  if (date && (rawOldest || rawNewest))
    return {
      error:
        "❌ date cannot be combined with oldest/newest. Use a single date, or an oldest/newest range.",
    };

  const today = todayLocal(getTimeZone());
  const newest = date ?? rawNewest ?? today;
  const oldest = date ?? rawOldest ?? newest;

  // intervals.icu's rows past today hold a projection from planned
  // workouts, not records (docs/api-notes.md).
  if (newest > today)
    return {
      error: `❌ ${date ? "date" : "newest"} ${newest} is after today (${today}). Days after today hold intervals.icu's projection, not recorded wellness. Use today or an earlier date; for projected CTL/ATL/TSB, use get-fitness-trend with projectDays.`,
    };

  const rangeError = validateRange(oldest, newest, MAX_RANGE_DAYS);
  if (rangeError) return { error: `❌ ${rangeError.message}` };
  return { oldest, newest };
}

/**
 * Reads and maps one range: `days` is every day in it, newest first, with HRV
 * and sleep unrounded for averages, and `response` the whole get-wellness
 * payload (weekly past 90 days), before any response-budget cut. A daily read starts at
 * least 66 days before `newest` in the same request, for `baseline` and
 * `last_synced_day`. The one home get-wellness and the wellness-trend app
 * build their numbers from, so the chart and the text cannot disagree.
 */
export async function loadWellness(
  apiKey: string,
  oldest: string,
  newest: string,
  progress: ReportProgress = NO_PROGRESS,
): Promise<{ response: WellnessResponse; days: WellnessDayEntry[] }> {
  progress(`Fetching wellness ${oldest} to ${newest}`);
  const today = todayLocal(getTimeZone());
  const todayOnly = oldest === newest && newest === today;
  const weekly = daysBetween(oldest, newest) + 1 > DAILY_MAX_DAYS;
  const baselineStart = baselineOldest(newest);
  const records = await getWellnessClient(
    apiKey,
    {
      oldest: !weekly && baselineStart < oldest ? baselineStart : oldest,
      newest,
    },
    { fields: [...WELLNESS_FIELDS] },
  );
  const read = records
    .map(mapUnroundedDay)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const days = read.filter((d) => d.date >= oldest && d.date <= newest);
  const unsynced = todayOnly && !isWellnessSynced(days[0]);
  const synced = unsynced ? lastSyncedDay(read, newest) : null;
  const intakeNote = buildIntakeNote(synced ? [...days, synced] : days, today);
  const intakeAverages =
    !weekly && oldest !== newest ? averageIntake(days, today) : undefined;

  const response: WellnessResponse = {
    oldest,
    newest,
    count: days.length,
    units: {
      hrv: "ms",
      resting_hr: "bpm",
      sleep: "hours",
      weight: "kg",
      spo2: "%",
      respiration: "breaths/min",
    },
    hrv_note: unsynced ? buildUnsyncedHrvNote(synced) : buildHrvNote(days),
    ...(intakeNote && { intake_note: intakeNote }),
    ...(intakeAverages && { intake_averages: intakeAverages }),
    days: weekly ? [] : days.map(roundForDisplay),
    ...(unsynced && { last_synced_day: synced && roundForDisplay(synced) }),
    ...(!weekly &&
      (days.length > 0 || unsynced) && {
        baseline: wellnessBaseline(records, newest),
      }),
    ...(weekly && {
      granularity: "weekly" as const,
      weeks: aggregateWellnessWeeks(days, today),
    }),
  };
  return { response, days };
}

export const getWellnessTool = {
  name,
  title: "Wellness",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: WellnessOutputSchema,
  execute: async (
    { date, oldest: rawOldest, newest: rawNewest }: GetWellnessInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    const range = resolveWellnessRange({
      date,
      oldest: rawOldest,
      newest: rawNewest,
    });
    if ("error" in range) {
      return {
        content: [{ type: "text" as const, text: range.error }],
        isError: true,
      };
    }
    const { oldest, newest } = range;

    try {
      const { response, days } = await loadWellness(
        apiKey,
        oldest,
        newest,
        progress,
      );
      const weekly = response.granularity === "weekly";

      warnOnSchemaDrift(name, WellnessOutputSchema, response);

      // Days and weeks are newest first, so a cut keeps the newest.
      const weeks = response.weeks ?? [];
      const { text, structured } = weekly
        ? fitListToBudget(weeks.length, (n) => {
            const shown = { ...response, weeks: weeks.slice(0, n) };
            return {
              text: formatWellnessText(shown, [], weeks.length),
              structured: shown,
            };
          })
        : fitListToBudget(days.length, (n) => {
            const shown = { ...response, days: response.days.slice(0, n) };
            return { text: formatWellnessText(shown, days), structured: shown };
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
            text: toolErrorText(error, {
              context: `fetch wellness ${oldest} to ${newest}`,
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
