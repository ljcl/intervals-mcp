/**
 * Wellness-trend wire types, shared by the server's `get-wellness-trend-data`
 * feed and the wellness-trend MCP App, so the two cannot read different
 * shapes. The numbers are get-wellness's own (`loadWellness`), renamed. Also
 * the one wording of a usual range.
 */
import { type CardTakeaway } from "./formatting";

/** One calendar day, or one Monday-start week, of the chart. */
export interface WellnessTrendPoint {
  /** ISO date, YYYY-MM-DD: the day, or the Monday of the week. */
  date: string;
  /** HRV in ms, in the payload's `hrvMeasure`; null on a day with none. */
  hrv: number | null;
  restingHr: number | null;
  /** Hours, 1 dp. */
  sleepHours: number | null;
  /** Weekly points only: days in the week with a wellness record. */
  days?: number;
}

/** Response from the get-wellness-trend-data tool. */
export interface WellnessTrendData {
  oldest: string;
  newest: string;
  /** Weekly past 90 days, as get-wellness. */
  granularity: "daily" | "weekly";
  /** Days with a wellness record. */
  count: number;
  /** The HRV measure `hrv` holds; null when no day has HRV. */
  hrvMeasure: "rmssd" | "sdnn" | null;
  /** get-wellness's hrv_note. */
  hrvNote: string;
  /**
   * get-wellness's baseline, to `newest`, for each charted measure (`hrv` in
   * `hrvMeasure`). Daily only: weekly points have none.
   */
  baseline?: {
    hrv: UsualRange | null;
    restingHr: UsualRange;
    sleepHours: UsualRange;
  };
  /**
   * Oldest first, one per calendar day (or week) in the range, so a day with
   * no record is a null point, drawn as a gap.
   */
  points: WellnessTrendPoint[];
  /** The 7-day averages against usual in one sentence. Daily only. */
  takeaway?: CardTakeaway;
}

/**
 * The usual-range windows and the days each needs with a value
 * (docs/api-notes.md, "Wellness usual range"). They do not overlap: the
 * usual days end where the recent ones start.
 */
export const RECENT_DAYS = 7;
export const USUAL_DAYS = 60;
export const MIN_RECENT_DAYS = 4;
export const MIN_USUAL_DAYS = 30;

/** One measure's 7-day average against the athlete's own usual range, 1 dp. */
export interface UsualRange {
  /** Average of the last 7 days; null under {@link MIN_RECENT_DAYS}. */
  avg7d: number | null;
  /** Days of the 7 with a value. */
  days7d: number;
  /** Average of the 60 days before those 7; null under {@link MIN_USUAL_DAYS}. */
  avg60d: number | null;
  /** Days of the 60 with a value. */
  days60d: number;
  usualLow: number | null;
  usualHigh: number | null;
  /** The 7-day average against the range; null when either has too few days. */
  status: "below" | "within" | "above" | null;
}

/** A status in words, after a measure or "averaged". */
export const USUAL_STATUS_TEXT = {
  below: "below your usual range",
  within: "in your usual range",
  above: "above your usual range",
} as const;

/**
 * The parts of {@link usualRangeText} for a card, which shows them apart:
 * the side ("just above usual"), the range ("44.9 to 52.3 ms"), and what is
 * missing when there is no comparison. The status compares unrounded values,
 * so an average that shows the same as the edge it passed is "just" past it.
 */
export function usualRangeParts(
  range: UsualRange,
  unit: string,
): {
  status: string | null;
  range: string | null;
  tooFew: { recent: string | null; usual: string | null };
} {
  const { avg7d, avg60d, usualLow, usualHigh, status } = range;
  const edge =
    status === "above" ? usualHigh : status === "below" ? usualLow : null;
  const just = edge != null && avg7d === edge ? "just " : "";
  return {
    status: status && `${just}${status}`,
    range:
      avg60d == null || usualLow == null || usualHigh == null
        ? null
        : `${usualLow.toFixed(1)} to ${usualHigh.toFixed(1)} ${unit}`,
    tooFew: {
      recent:
        avg7d == null
          ? `${range.days7d} of ${RECENT_DAYS} days have a value, ${MIN_RECENT_DAYS} needed`
          : null,
      usual:
        avg60d == null || usualLow == null || usualHigh == null
          ? `${range.days60d} of ${USUAL_DAYS} days have a value, ${MIN_USUAL_DAYS} needed`
          : null,
    },
  };
}

/**
 * "7-day average 41.2 ms (7 of 7 days), within your usual range 38.0 to
 * 48.0 ms (60-day average 43.0 ms, 58 of 60 days)", or which side has too few
 * days. The one wording for get-wellness's text and the card.
 */
export function usualRangeText(range: UsualRange, unit: string): string {
  const { avg7d, avg60d } = range;
  const parts = usualRangeParts(range, unit);
  const recent =
    avg7d == null
      ? `no 7-day average (${parts.tooFew.recent})`
      : `7-day average ${avg7d.toFixed(1)} ${unit} (${range.days7d} of ${RECENT_DAYS} days)`;
  const usual =
    avg60d == null || parts.range === null
      ? `no usual range yet (${parts.tooFew.usual})`
      : `your usual range ${parts.range} (${USUAL_DAYS}-day average ${avg60d.toFixed(1)} ${unit}, ${range.days60d} of ${USUAL_DAYS} days)`;
  return parts.status
    ? `${recent}, ${parts.status} ${usual}`
    : `${recent}; ${usual}`;
}
