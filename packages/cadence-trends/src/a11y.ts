import {
  cadenceSlopeText,
  formatPace,
  formatShortDate,
  valueRange,
} from "@intervals-mcp/data";
import { TREND_WINDOW_DAYS } from "./normalize";
import { type RunSummary } from "./types";

/**
 * Narration spells the year out: "14 Sep 2025". Run dates are local
 * calendar dates and `formatShortDate` reads the day as written, so the
 * narrated day never shifts by the viewer's (or CI's) timezone.
 */
const fullDate = (iso: string) => formatShortDate(iso, "full");

/**
 * Screen-reader narration for the cadence-trends charts.
 * Recharts' accessibilityLayer provides keyboard focus and arrow-key
 * tooltip stepping, but the SVG carries no accessible name or content
 * summary of its own. Each builder feeds a chart's `title`/`desc` props
 * (rendered as SVG <title>/<desc>), mirroring route-map's
 * a11yDescription.ts.
 */
export interface ChartA11y {
  title: string;
  desc: string;
}

/** {@link valueRange}, or an empty range when no run has the value. */
const rangeOf = (values: Array<number | null>) =>
  valueRange(values) ?? { min: Infinity, max: -Infinity };

function runCount(n: number): string {
  return `${n} run${n === 1 ? "" : "s"}`;
}

const lowerFirst = (text: string) =>
  text.charAt(0).toLowerCase() + text.slice(1);

/** Trend timeline: dots per run over time with a rolling-average line. */
export function buildTrendA11y(sortedRuns: RunSummary[]): ChartA11y {
  const title = "Cadence trend timeline";
  if (sortedRuns.length === 0) return { title, desc: "No runs to display." };
  const cadence = rangeOf(sortedRuns.map((run) => run.averageCadence));
  const first = sortedRuns[0]!;
  const last = sortedRuns[sortedRuns.length - 1]!;
  // One run has no line, and the panel heading names none.
  if (sortedRuns.length === 1)
    return {
      title,
      desc: `1 run on ${fullDate(first.date)}, with an average cadence of ${Math.round(cadence.min)} spm.`,
    };
  const desc =
    `${runCount(sortedRuns.length)} from ${fullDate(first.date)} to ${fullDate(last.date)}. ` +
    `Average cadence ranges from ${Math.round(cadence.min)} to ${Math.round(cadence.max)} spm; ` +
    `a line shows the ${TREND_WINDOW_DAYS}-day rolling average, broken across gaps of more than ${TREND_WINDOW_DAYS} days.`;

  return { title, desc };
}

/** Scatter plot: average cadence against average pace. */
export function buildScatterA11y(
  runs: RunSummary[],
  slope: number | null,
  halves: { later: string; earlier: string } | null = null,
): ChartA11y {
  const title = "Cadence versus pace scatter plot";
  if (runs.length === 0) return { title, desc: "No runs to display." };
  const cadence = rangeOf(runs.map((run) => run.averageCadence));
  const pace = rangeOf(runs.map((run) => run.averagePace));
  const parts = [
    `${runCount(runs.length)} plotted by average cadence against average pace.`,
    `Cadence ranges from ${Math.round(cadence.min)} to ${Math.round(cadence.max)} spm; ` +
      `pace between ${formatPace(pace.min)} and ${formatPace(pace.max)} min/km.`,
  ];
  if (halves)
    parts.push(
      `Filled dots are the ${lowerFirst(halves.later)}, rings ${halves.earlier}.`,
    );
  if (slope !== null)
    parts.push(`The line through the runs: ${cadenceSlopeText(slope)}.`);
  return { title, desc: parts.join(" ") };
}

/** Comparison: per-run cadence streams resampled onto a shared x axis. */
export function buildOverlayA11y(
  runs: Array<{ name: string; date: string }>,
  xMode: "distance" | "time",
): ChartA11y {
  const title = "Cadence comparison";
  if (runs.length === 0) return { title, desc: "No runs selected." };
  const names = runs
    .map((run) => `"${run.name}" (${fullDate(run.date)})`)
    .join(", ");
  return {
    title,
    desc:
      `Cadence in spm compared ${xMode === "distance" ? "by distance in km" : "over elapsed time in minutes"} ` +
      `for ${runCount(runs.length)}: ${names}.`,
  };
}
