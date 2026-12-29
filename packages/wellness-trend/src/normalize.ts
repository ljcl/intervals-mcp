import {
  formatShortDate,
  RECENT_DAYS,
  usualRangeParts,
  usualRangeText,
} from "@intervals-mcp/data";
import {
  type UsualRange,
  type WellnessTrendData,
  type WellnessTrendPoint,
} from "./types";

export type SeriesKey = "hrv" | "restingHr" | "sleepHours";

export interface SeriesSpec {
  key: SeriesKey;
  label: string;
  /** In the row under the chart; the panel's heading names the HRV measure. */
  shortLabel: string;
  unit: string;
  color: string;
}

/** The 7-day average, in no series' color: one key stands for all panels. */
export const AVERAGE_COLOR = "var(--chart-trend)";

/** The three panels, top to bottom. HRV names the one measure it plots. */
export function seriesSpecs(data: WellnessTrendData): SeriesSpec[] {
  return [
    {
      key: "hrv",
      label: data.hrvMeasure === "sdnn" ? "HRV (SDNN)" : "HRV (rMSSD)",
      shortLabel: "HRV",
      unit: "ms",
      color: "var(--chart-hrv)",
    },
    {
      key: "restingHr",
      label: "Resting HR",
      shortLabel: "Resting HR",
      unit: "bpm",
      color: "var(--chart-resting-hr)",
    },
    {
      key: "sleepHours",
      label: "Sleep",
      shortLabel: "Sleep",
      unit: "h",
      color: "var(--chart-sleep)",
    },
  ];
}

/** The series with at least one value: a panel with none is left out. */
export function chartedSeries(data: WellnessTrendData): SeriesSpec[] {
  return seriesSpecs(data).filter((spec) =>
    data.points.some((p) => p[spec.key] != null),
  );
}

export interface SeriesStats {
  /** Points with a value. */
  count: number;
  min: number;
  max: number;
  first: WellnessTrendPoint;
  last: WellnessTrendPoint;
}

export function seriesStats(
  data: WellnessTrendData,
  key: SeriesKey,
): SeriesStats | null {
  const withValue = data.points.filter((p) => p[key] != null);
  const first = withValue[0];
  const last = withValue.at(-1);
  if (!first || !last) return null;
  const values = withValue.map((p) => p[key] as number);
  return {
    count: withValue.length,
    min: Math.min(...values),
    max: Math.max(...values),
    first,
    last,
  };
}

export interface UsualRangeView {
  /** get-wellness's own wording of the 7-day average against the range. */
  text: string;
  /** The same in a panel's heading: the number, its side, then the range. */
  heading: { average: string | null; status: string; detail: string };
  /** The 7-day average that the band judges; null with too few days. */
  average: number | null;
  /** What the panel shades; null when too few days give a range. */
  band: { low: number; high: number } | null;
}

/** A panel's usual range, or null on a weekly chart, which has none. */
export function usualRangeView(
  data: WellnessTrendData,
  spec: SeriesSpec,
): UsualRangeView | null {
  const range: UsualRange | null | undefined = data.baseline?.[spec.key];
  if (!range) return null;
  const { avg7d, days7d, usualLow, usualHigh } = range;
  const parts = usualRangeParts(range, spec.unit);
  const few =
    parts.tooFew.recent ??
    (days7d < RECENT_DAYS ? `${days7d} of ${RECENT_DAYS} days` : null);
  return {
    text: usualRangeText(range, spec.unit),
    heading: {
      average: avg7d == null ? null : `${avg7d.toFixed(1)} ${spec.unit}`,
      status:
        parts.status !== null
          ? `${parts.status} usual`
          : avg7d == null
            ? "too few days to compare"
            : "no usual range yet",
      detail:
        parts.range === null
          ? (parts.tooFew.usual ?? "")
          : [`Usual ${parts.range}`, few].filter(Boolean).join(" · "),
    },
    average: avg7d,
    band:
      usualLow != null && usualHigh != null
        ? { low: usualLow, high: usualHigh }
        : null,
  };
}

/** The newest day or week with a charted value: the one the card opens on. */
export function newestRecorded(
  data: WellnessTrendData,
): WellnessTrendPoint | undefined {
  return data.points.findLast((p) =>
    seriesSpecs(data).some(({ key }) => p[key] != null),
  );
}

/**
 * Why the card does not open on the last day of its range, or null when it
 * does. `today` is the athlete's own date, YYYY-MM-DD.
 */
export function newestRecordNote(
  data: WellnessTrendData,
  today: string,
): string | null {
  const newest = newestRecorded(data);
  const last = data.points.at(-1);
  if (!newest || !last || newest === last) return null;
  if (isWeekly(data))
    return `No record after the week of ${formatShortDate(newest.date, yearFor(data))}.`;
  return last.date === today && newest === data.points.at(-2)
    ? "Today has not synced yet."
    : `No record after ${shortPointLabel(data, newest)}.`;
}

export const isWeekly = (data: WellnessTrendData) =>
  data.granularity === "weekly";

/** "1 Oct to 30 Oct 2026", the year on the first date only when it differs. */
export function rangeLabel(data: WellnessTrendData): string {
  return `${formatShortDate(data.oldest, yearFor(data))} to ${formatShortDate(data.newest, "full")}`;
}

export function buildSubtitle(data: WellnessTrendData): string {
  return isWeekly(data)
    ? `${rangeLabel(data)} · weekly averages`
    : rangeLabel(data);
}

/** A `Date` as its own time zone's YYYY-MM-DD. */
export function localDate(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Dates carry a year only when the subtitle's range has two. */
const yearFor = (data: WellnessTrendData) =>
  data.oldest.slice(0, 4) === data.newest.slice(0, 4) ? "none" : "full";

/** A point's date where the subtitle is beside it: "30 Oct", "Week of 2 Nov". */
export function shortPointLabel(
  data: WellnessTrendData,
  point: WellnessTrendPoint,
): string {
  const date = formatShortDate(point.date, yearFor(data));
  return isWeekly(data) ? `Week of ${date}` : date;
}

/** A point's date as the narration names it. */
export function pointLabel(
  data: WellnessTrendData,
  point: WellnessTrendPoint,
): string {
  const date = formatShortDate(point.date, "full");
  if (!isWeekly(data)) return date;
  const days = point.days ?? 0;
  return `Week of ${date} (${days} day${days === 1 ? "" : "s"})`;
}

/** "55 ms", "7.4 h". */
export function formatValue(spec: SeriesSpec, value: number): string {
  return `${value} ${spec.unit}`;
}

/** The message that asks Claude about one charted day, or one week. */
export function askAboutMessage(date: string, weekly: boolean): string {
  const when = weekly ? `in the week of ${date}` : `on ${date}`;
  return `What stands out in my HRV, resting heart rate and sleep ${when}, and what training did I do ${weekly ? "that week" : "in the days before"}?`;
}
