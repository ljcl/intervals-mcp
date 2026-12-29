import { percentileRange, valueRange } from "@intervals-mcp/data";
import { type Metric, minSpanOf } from "./metrics";
import { type ActivityMeta, type ChartDataPoint } from "./types";

/** The value that the X axis runs on. */
export type XKey = "distance" | "time";

/** A swim runs on distance, so that the rests at the wall take no room. */
export function xKeyOf(
  meta: ActivityMeta,
  data: readonly ChartDataPoint[],
): XKey {
  return meta.isSwimming && data.some((p) => p.distance !== undefined)
    ? "distance"
    : "time";
}

/** The first and the last value of a window on the X axis. */
export function xExtent(
  points: readonly ChartDataPoint[],
  xKey: XKey,
): [number, number] {
  const first = points.find((p) => p[xKey] !== undefined)?.[xKey] ?? 0;
  const last = points.findLast((p) => p[xKey] !== undefined)?.[xKey] ?? first;
  return [first, last];
}

/** The point nearest to an X value. X does not decrease. */
export function nearestIndex(
  points: readonly ChartDataPoint[],
  xKey: XKey,
  x: number,
): number {
  let best = 0;
  let distance = Number.POSITIVE_INFINITY;
  points.forEach((point, i) => {
    const value = point[xKey];
    if (value === undefined) return;
    const off = Math.abs(value - x);
    if (off < distance) {
      best = i;
      distance = off;
    }
  });
  return best;
}

/** A step in time longer than this and than three usual ones is a pause. */
const SHORTEST_PAUSE_S = 15;

/**
 * The longest step between two samples that is not a pause, in seconds. The
 * feed is thinned, so a long activity has a long usual step. Give it the whole
 * activity: a window can hold a pause and little else.
 */
export function longestStep(data: readonly ChartDataPoint[]): number {
  const steps = data
    .slice(1)
    .map((point, i) => point.time - data[i]!.time)
    .sort((a, b) => a - b);
  const usual = steps[Math.floor(steps.length / 2)] ?? 0;
  return Math.max(SHORTEST_PAUSE_S, 3 * usual);
}

/**
 * The points with an empty one in each pause of the watch. Nothing was
 * recorded there, so a line must break and not cross the pause as a value.
 */
export function breakAtPauses(
  points: ChartDataPoint[],
  longest: number,
): ChartDataPoint[] {
  return points.flatMap((point, i) => {
    const before = points[i - 1]?.time ?? point.time;
    return point.time - before > longest
      ? [{ time: (before + point.time) / 2 }, point]
      : [point];
  });
}

const TIME_STEPS = [
  5, 10, 15, 30, 60, 120, 300, 600, 900, 1200, 1800, 3600, 7200, 14400,
];
const PACE_STEPS = [5, 10, 15, 30, 60, 120, 300, 600].map((s) => s / 60);
const NUMBER_STEPS = [
  0.5, 1, 2, 2.5, 4, 5, 10, 15, 20, 25, 50, 100, 200, 250, 500, 1000, 2000,
  5000,
];

/** Round values between `min` and `max`: at most `most` + 1 of them. */
export function niceTicks(
  [min, max]: readonly [number, number],
  steps: readonly number[],
  most: number,
): number[] {
  const step =
    steps.find((size) => (max - min) / size <= most) ?? steps.at(-1)!;
  const ticks: number[] = [];
  // Whole numbers of steps, so that no rounding error adds up.
  for (let n = Math.ceil(min / step - 1e-9); n * step <= max + 1e-9; n += 1)
    // Plus 0, or a range that starts at 0 gets a label "-0".
    ticks.push(n * step + 0);
  return ticks;
}

/** The labels of a Y axis: 4 at most, and room for each one's 12 px text. */
const MOST_Y_GAPS = 3.5;
const LABEL_PITCH_PX = 16;

/**
 * Round values for a Y axis of `height` px: at least two, because one label
 * gives no scale, and none that runs into the next one.
 */
export function yTicks(
  domain: readonly [number, number],
  steps: readonly number[],
  height: number,
): number[] {
  const fit = height / LABEL_PITCH_PX;
  const ticks = niceTicks(domain, steps, Math.min(MOST_Y_GAPS, fit));
  if (ticks.length > 1) return ticks;
  // No round step has two values with that room: the first and the last value
  // of a smaller one do.
  for (const step of steps.toReversed()) {
    const finer = niceTicks(domain, [step], fit);
    const [first, last] = [finer[0]!, finer.at(-1)!];
    if ((last - first) * fit >= domain[1] - domain[0]) return [first, last];
  }
  return ticks;
}

export const xTicks = (
  extent: readonly [number, number],
  xKey: XKey,
  most: number,
) => niceTicks(extent, xKey === "time" ? TIME_STEPS : NUMBER_STEPS, most);

export interface YScale {
  domain: [number, number];
  ticks: number[];
}

/** How much wider than the usual paces an axis may be, to hold them all. */
const MOST_EXCESS = 1.5;

/**
 * The axis of one metric over the points on screen: what they span, and never
 * less than `minSpanOf` the metric. Null with no value.
 */
export function yScale(
  points: readonly ChartDataPoint[],
  metric: Metric,
  meta: ActivityMeta,
  /** Of the plot, in px. */
  height: number,
): YScale | null {
  const values = points.map((point) => point[metric.key]);
  const all = valueRange(values);
  if (!all) return null;
  let { min: lo, max: hi } = all;
  const usual = metric.key === "pace" ? percentileRange(values) : null;
  // One stop or one sprint must not squash the rest of the run. A small
  // excess stays in, or the line would leave the plot for no reason.
  if (usual && hi - lo > MOST_EXCESS * (usual[1] - usual[0])) [lo, hi] = usual;
  const missing = minSpanOf(metric, meta) - (hi - lo);
  if (missing > 0) {
    // Altitude is a ground: all of the room goes above it.
    const below = metric.key === "altitude" ? 0 : missing / 2;
    lo -= below;
    hi += missing - below;
  }
  const pad = (hi - lo) * 0.05;
  const domain: [number, number] = [
    // A pace or a power is never below 0.
    lo >= 0 ? Math.max(0, lo - pad) : lo - pad,
    hi + pad,
  ];
  const steps =
    metric.key === "pace" && meta.speed.reversed ? PACE_STEPS : NUMBER_STEPS;
  return { domain, ticks: yTicks(domain, steps, height) };
}
