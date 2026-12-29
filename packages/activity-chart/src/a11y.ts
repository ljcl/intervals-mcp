import { cadenceLabel, valueRange } from "@intervals-mcp/data";
import { xExtent, xKeyOf } from "./axis";
import { DYNAMICS_METRICS } from "./metrics";
import { formatX } from "./readout";
import {
  type ActivityMeta,
  type ChartDataPoint,
  type DynamicsMetricKey,
  type MetricKey,
} from "./types";

/**
 * Running-dynamics metrics: narrated as averages (see `describeDynamicsSeries`),
 * never as a min-max range: the typical value is what matters, not the spread.
 *
 * This module only describes `visibleMetrics` (the series currently drawn),
 * mirroring the rest of the SVG <desc> narration: it answers "what does the
 * chart show right now". `ActivityChart.tsx`'s `dynamicsSummary` (fed into
 * `buildChartContextSummary` in contextSummary.ts) deliberately differs: it
 * covers every dynamics metric the activity recorded, regardless of the
 * legend's show/hide state, because the model-facing summary answers "what
 * did the run look like", which shouldn't change just because the user
 * toggled a legend item off.
 */
const DYNAMICS_KEYS = new Set<MetricKey>(DYNAMICS_METRICS);

function isDynamicsKey(key: MetricKey): key is DynamicsMetricKey {
  return DYNAMICS_KEYS.has(key);
}

/** Mean of a metric's non-null samples, or `null` if every sample is a gap. */
export function seriesAverage(
  data: ChartDataPoint[],
  key: MetricKey,
): number | null {
  let sum = 0;
  let count = 0;
  for (const point of data) {
    const value = point[key];
    if (value == null) continue;
    sum += value;
    count += 1;
  }
  return count === 0 ? null : sum / count;
}

export function describeDynamicsSeries(
  key: DynamicsMetricKey,
  average: number,
): string {
  switch (key) {
    case "stanceTime":
      return `Ground contact time averages ${Math.round(average)} ms.`;
    case "verticalOscillation":
      return `Vertical oscillation averages ${average.toFixed(1)} mm.`;
    case "verticalRatio":
      return `Vertical ratio averages ${average.toFixed(1)}%.`;
    case "stepLength":
      return `Step length averages ${Math.round(average)} mm.`;
  }
}

/**
 * Narration for a screen reader, on the first panel (SVG <title>/<desc>): what
 * the panels show, over what window, and the range of each. The values at one
 * point are on the cursor (`describePoint`).
 */
export interface ChartA11yInput {
  meta: ActivityMeta;
  /** The window on screen. */
  data: ChartDataPoint[];
  /** Metrics with data that are drawn now, from the top panel down. */
  visibleMetrics: MetricKey[];
  /** Laps with a band (the rests of a swim have none). */
  lapCount?: number;
  smoothed?: boolean;
}

function describeSeries(
  key: Exclude<MetricKey, DynamicsMetricKey>,
  range: { min: number; max: number },
  meta: ActivityMeta,
): string {
  switch (key) {
    case "heartrate":
      return `Heart rate ranges from ${Math.round(range.min)} to ${Math.round(range.max)} bpm.`;
    case "power":
      return `Power ranges from ${Math.round(range.min)} to ${Math.round(range.max)} W.`;
    case "pace": {
      const { speed } = meta;
      const unit = speed.unit === "/100m" ? "per 100 m" : speed.unit;
      if (speed.reversed) {
        // min is the fastest split; narrate fastest-to-slowest.
        return `Pace ranges between ${speed.format(range.min)} and ${speed.format(range.max)} ${unit}.`;
      }
      return `Speed ranges from ${speed.format(range.min)} to ${speed.format(range.max)} ${unit}.`;
    }
    case "altitude":
      return `Elevation ranges from ${Math.round(range.min)} to ${Math.round(range.max)} m.`;
    case "cadence":
      return `Cadence ranges from ${Math.round(range.min)} to ${Math.round(range.max)} ${cadenceLabel(meta.activityType)}.`;
    case "grade":
      return `Grade ranges from ${range.min.toFixed(1)}% to ${range.max.toFixed(1)}%.`;
  }
}

export function buildChartA11yTitle(meta: ActivityMeta): string {
  return `Chart of ${meta.activityType} activity "${meta.name}"`;
}

export function buildChartA11yDescription(input: ChartA11yInput): string {
  const { meta, data, visibleMetrics, lapCount, smoothed } = input;
  const parts: string[] = [];

  const xKey = xKeyOf(meta, data);
  if (data.length > 0) {
    const [from, to] = xExtent(data, xKey);
    parts.push(
      from === 0
        ? `Chart over ${formatX(to, xKey)}, by ${xKey}.`
        : `Chart from ${formatX(from, xKey)} to ${formatX(to, xKey)}, by ${xKey}.`,
    );
  }

  const described = visibleMetrics
    .map((key) => {
      if (isDynamicsKey(key)) {
        const average = seriesAverage(data, key);
        return average === null ? null : describeDynamicsSeries(key, average);
      }
      const range = valueRange(data.map((p) => p[key]));
      return range ? describeSeries(key, range, meta) : null;
    })
    .filter((text): text is string => text !== null);

  if (described.length === 0) {
    parts.push("No metrics are currently shown.");
  } else {
    parts.push(...described);
  }

  if (lapCount) {
    parts.push(
      `${lapCount} lap${lapCount === 1 ? "" : "s"} marked above the plots.`,
    );
  }
  if (smoothed) {
    parts.push("Values are smoothed.");
  }

  return parts.join(" ");
}
