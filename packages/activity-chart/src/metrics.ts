import { cadenceLabel, type SpeedDisplay } from "@intervals-mcp/data";
import {
  type ActivityMeta,
  type ChartDataPoint,
  type DynamicsMetricKey,
  type MetricKey,
} from "./types";

export interface Metric {
  key: MetricKey;
  /** Null for pace: "Pace" or "Speed" comes from the sport. */
  label: string | null;
  /** Unset where the sport decides it (pace, cadence). */
  unit?: string;
  color: string;
  /** Decimals of a value; pace has a format of its own. */
  decimals: 0 | 1;
  /**
   * The least that its axis spans, in its own unit. A flat run then looks
   * flat, and a change of 3 ms does not look like one of 20 bpm.
   */
  minSpan: number;
}

/** Every metric, in the order of the panels: altitude is the strip below. */
export const METRICS: readonly Metric[] = [
  {
    key: "pace",
    label: null,
    color: "var(--chart-pace)",
    decimals: 1,
    // Pace and speed have no span in common: `minSpanOf`.
    minSpan: 0,
  },
  {
    key: "power",
    label: "Power",
    unit: "W",
    color: "var(--chart-power)",
    decimals: 0,
    minSpan: 80,
  },
  {
    key: "heartrate",
    label: "Heart rate",
    unit: "bpm",
    color: "var(--chart-heartrate)",
    decimals: 0,
    minSpan: 30,
  },
  {
    key: "cadence",
    label: "Cadence",
    color: "var(--chart-cadence)",
    decimals: 0,
    minSpan: 20,
  },
  {
    key: "grade",
    label: "Grade",
    unit: "%",
    color: "var(--chart-grade)",
    decimals: 1,
    minSpan: 6,
  },
  {
    key: "stanceTime",
    label: "Ground contact time",
    unit: "ms",
    color: "var(--chart-stance-time)",
    decimals: 0,
    minSpan: 40,
  },
  {
    key: "verticalOscillation",
    label: "Vertical oscillation",
    unit: "mm",
    color: "var(--chart-vertical-oscillation)",
    decimals: 1,
    minSpan: 20,
  },
  {
    key: "verticalRatio",
    label: "Vertical ratio",
    unit: "%",
    color: "var(--chart-vertical-ratio)",
    decimals: 1,
    minSpan: 2,
  },
  {
    key: "stepLength",
    label: "Step length",
    unit: "mm",
    color: "var(--chart-step-length)",
    decimals: 0,
    minSpan: 200,
  },
  {
    key: "altitude",
    label: "Elevation",
    unit: "m",
    color: "var(--chart-altitude)",
    decimals: 0,
    minSpan: 50,
  },
];

export const DYNAMICS_METRICS: readonly DynamicsMetricKey[] = [
  "stanceTime",
  "verticalOscillation",
  "verticalRatio",
  "stepLength",
];

/** Metrics that have a value at one sample or more. */
export function metricsWithData(
  data: readonly ChartDataPoint[],
): Set<MetricKey> {
  return new Set(
    METRICS.map(({ key }) => key).filter((key) =>
      // A metric that is a gap at every sample has nothing to draw.
      data.some((point) => point[key] != null),
    ),
  );
}

export const metricName = (metric: Metric, speed: SpeedDisplay): string =>
  metric.label ?? speed.label;

export function metricUnit(metric: Metric, meta: ActivityMeta): string {
  if (metric.key === "pace") return meta.speed.unit;
  return metric.unit ?? cadenceLabel(meta.activityType);
}

const PACE_SPANS = { run: 1, swim: 0.5, other: 8 };

export const minSpanOf = (metric: Metric, meta: ActivityMeta): number =>
  metric.key === "pace" ? PACE_SPANS[meta.speed.sport] : metric.minSpan;

/** A value with no unit: "5:16", "152", "8.1". */
export function formatMetric(
  metric: Metric,
  value: number,
  speed: SpeedDisplay,
): string {
  return metric.key === "pace"
    ? speed.format(value)
    : value.toFixed(metric.decimals);
}

/** A value as a cursor shows it: "5:16 /km", "152 bpm", "—" at a gap. */
export function readMetric(
  metric: Metric,
  value: number | null | undefined,
  meta: ActivityMeta,
): string {
  if (value == null) return "—";
  const unit = metricUnit(metric, meta).replace("min/km", "/km");
  return `${formatMetric(metric, value, meta.speed)} ${unit}`;
}

/** Panels that are opened together. */
export interface MetricPreset {
  id: string;
  label: string;
  metrics: MetricKey[];
  /** The preset shows only when the activity has all of these. */
  requires: MetricKey[];
}

const TERRAIN: MetricPreset = {
  id: "terrain",
  label: "Terrain",
  metrics: ["pace", "grade", "altitude"],
  requires: ["altitude", "grade"],
};

const RUNNING_PRESETS: MetricPreset[] = [
  {
    id: "effort",
    label: "Effort",
    metrics: ["pace", "heartrate", "altitude"],
    requires: ["heartrate"],
  },
  {
    id: "power",
    label: "Power",
    metrics: ["pace", "power", "altitude"],
    requires: ["power"],
  },
  {
    id: "form",
    label: "Form",
    metrics: ["pace", "cadence", ...DYNAMICS_METRICS],
    requires: ["cadence"],
  },
  TERRAIN,
];

const CYCLING_PRESETS: MetricPreset[] = [
  {
    id: "effort",
    label: "Effort",
    metrics: ["power", "heartrate", "altitude"],
    requires: ["heartrate"],
  },
  {
    id: "speed",
    label: "Speed",
    metrics: ["pace", "heartrate", "altitude"],
    requires: ["pace"],
  },
  {
    id: "form",
    label: "Form",
    metrics: ["cadence", "power", "heartrate"],
    requires: ["cadence"],
  },
  TERRAIN,
];

const SWIMMING_PRESETS: MetricPreset[] = [
  {
    id: "effort",
    label: "Effort",
    metrics: ["pace", "heartrate"],
    requires: ["heartrate"],
  },
];

/** The presets of a sport that this activity has the data for. */
export function presetsFor(
  meta: ActivityMeta,
  available: ReadonlySet<MetricKey>,
): MetricPreset[] {
  const presets = meta.isRunning
    ? RUNNING_PRESETS
    : meta.isSwimming
      ? SWIMMING_PRESETS
      : CYCLING_PRESETS;
  return presets.filter((p) => p.requires.every((key) => available.has(key)));
}

/** The available metrics that a preset leaves out. */
export function hiddenBy(
  preset: MetricPreset,
  available: ReadonlySet<MetricKey>,
): Set<MetricKey> {
  return new Set([...available].filter((key) => !preset.metrics.includes(key)));
}

/** The preset that is on screen, or null after a change to its panels. */
export function activePreset(
  presets: readonly MetricPreset[],
  available: ReadonlySet<MetricKey>,
  hidden: ReadonlySet<MetricKey>,
): MetricPreset | null {
  return (
    presets.find((preset) => {
      const without = hiddenBy(preset, available);
      return (
        without.size === hidden.size &&
        [...without].every((key) => hidden.has(key))
      );
    }) ?? null
  );
}
