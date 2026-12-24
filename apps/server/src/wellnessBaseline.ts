/**
 * The athlete's own usual range for HRV, resting HR and sleep: the one home
 * of the math get-wellness, the wellness card and any brief share. Usual is
 * the mean and 1 sample SD of the daily values in the 60 days before the last
 * 7; the status compares the 7-day average with it, since one night is noisy.
 * The width was back-tested (docs/api-notes.md, "Wellness usual range"). It
 * describes the athlete's own days and is no medical threshold.
 */
import {
  MIN_RECENT_DAYS,
  MIN_USUAL_DAYS,
  RECENT_DAYS,
  USUAL_DAYS,
  type UsualRange,
} from "@intervals-mcp/data";
import { round } from "./formatters";
import { type IntervalsWellness } from "./intervalsClient";
import { addDays } from "./utils/localDate";

/** One measure under get-wellness's names; see `UsualRange`. */
export interface WellnessBaselineMeasure {
  avg_7d: number | null;
  days_7d: number;
  avg_60d: number | null;
  days_60d: number;
  usual_low: number | null;
  usual_high: number | null;
  status: UsualRange["status"];
}

export interface WellnessBaseline {
  /** The 7 days averaged, both inclusive. */
  recent_oldest: string;
  recent_newest: string;
  /** The 60 days before them, both inclusive. */
  usual_oldest: string;
  usual_newest: string;
  hrv_rmssd_ms: WellnessBaselineMeasure;
  hrv_sdnn_ms: WellnessBaselineMeasure;
  resting_hr: WellnessBaselineMeasure;
  sleep_hours: WellnessBaselineMeasure;
}

/** The first day a baseline that ends on `newest` reads. */
export const baselineOldest = (newest: string): string =>
  addDays(newest, 1 - RECENT_DAYS - USUAL_DAYS);

const mean = (values: number[]) =>
  values.reduce((a, b) => a + b, 0) / values.length;

/** Sample SD (n - 1); callers hold at least `MIN_USUAL_DAYS` values. */
function sampleSd(values: number[], avg: number): number {
  const squares = values.reduce((sum, v) => sum + (v - avg) ** 2, 0);
  return Math.sqrt(squares / (values.length - 1));
}

/** Float noise in a mean of equal values must not leave an SD of 0. */
const EPSILON = 1e-9;

/** Compares unrounded figures and rounds only what it returns. */
function measure(recent: number[], usual: number[]): WellnessBaselineMeasure {
  const avg7d = recent.length >= MIN_RECENT_DAYS ? mean(recent) : null;
  const avg60d = usual.length >= MIN_USUAL_DAYS ? mean(usual) : null;
  const sd = avg60d != null ? sampleSd(usual, avg60d) : 0;

  let status: WellnessBaselineMeasure["status"] = null;
  if (avg7d != null && avg60d != null) {
    if (avg7d < avg60d - sd - EPSILON) status = "below";
    else if (avg7d > avg60d + sd + EPSILON) status = "above";
    else status = "within";
  }
  return {
    avg_7d: avg7d != null ? round(avg7d, 1) : null,
    days_7d: recent.length,
    avg_60d: avg60d != null ? round(avg60d, 1) : null,
    days_60d: usual.length,
    usual_low: avg60d != null ? round(avg60d - sd, 1) : null,
    usual_high: avg60d != null ? round(avg60d + sd, 1) : null,
    status,
  };
}

/**
 * The baseline ending on `newest`, from raw rows of a range read that covers
 * {@link baselineOldest} to `newest` (rows outside it are ignored). Never
 * pass a `/wellness/{date}` row: that read carries resting HR forward.
 */
export function wellnessBaseline(
  rows: IntervalsWellness[],
  newest: string,
): WellnessBaseline {
  const recentOldest = addDays(newest, 1 - RECENT_DAYS);
  const usualOldest = baselineOldest(newest);
  const recent = rows.filter((w) => w.id >= recentOldest && w.id <= newest);
  const usual = rows.filter((w) => w.id >= usualOldest && w.id < recentOldest);

  const of = (value: (w: IntervalsWellness) => number | null | undefined) => {
    const values = (window: IntervalsWellness[]) =>
      window.map(value).filter((v): v is number => v != null);
    return measure(values(recent), values(usual));
  };
  return {
    recent_oldest: recentOldest,
    recent_newest: newest,
    usual_oldest: usualOldest,
    usual_newest: addDays(recentOldest, -1),
    hrv_rmssd_ms: of((w) => w.hrv),
    hrv_sdnn_ms: of((w) => w.hrvSDNN),
    resting_hr: of((w) => w.restingHR),
    sleep_hours: of((w) => (w.sleepSecs != null ? w.sleepSecs / 3600 : null)),
  };
}

/** A measure under the names the card and `usualRangeText` read. */
export function toUsualRange(m: WellnessBaselineMeasure): UsualRange {
  return {
    avg7d: m.avg_7d,
    days7d: m.days_7d,
    avg60d: m.avg_60d,
    days60d: m.days_60d,
    usualLow: m.usual_low,
    usualHigh: m.usual_high,
    status: m.status,
  };
}
