import {
  formatTime,
  type SpeedSport,
  speedDisplayForSport,
  valueRange,
} from "@intervals-mcp/data";
import { alignedKey, type PairCadenceUnit } from "./align";
import { type RunSide } from "./runSides";
import {
  type AlignedPoint,
  type AxisKey,
  type KmRow,
  type MetricKey,
} from "./types";

/**
 * Screen-reader narration for the comparison chart. Recharts'
 * accessibilityLayer provides keyboard focus and arrow-key tooltip stepping,
 * but the SVG carries no accessible name or content summary of its own.
 * These strings feed the chart's `title`/`desc` props (rendered as SVG
 * <title>/<desc>), mirroring activity-chart's a11y.ts: which two activities
 * are overlaid, over what extent, and each visible line's value range.
 */
export interface CompareA11yInput {
  nameA: string;
  nameB: string;
  metric: MetricKey;
  axis: AxisKey;
  category: SpeedSport;
  /** The pair's cadence unit, from `pairCadenceUnit`. */
  cadenceUnit: PairCadenceUnit;
  data: AlignedPoint[];
  hidden: { a: boolean; b: boolean };
}

function formatRange(
  range: { min: number; max: number },
  metric: MetricKey,
  category: SpeedSport,
  cadenceUnit: PairCadenceUnit,
): string {
  switch (metric) {
    case "pace": {
      const display = speedDisplayForSport(category);
      const unit = display.unit === "/100m" ? "per 100 m" : display.unit;
      return `${display.format(range.min)} to ${display.format(range.max)} ${unit}`;
    }
    case "heartrate":
      return `${Math.round(range.min)} to ${Math.round(range.max)} bpm`;
    case "power":
      return `${Math.round(range.min)} to ${Math.round(range.max)} W`;
    case "cadence":
      return `${Math.round(range.min)} to ${Math.round(range.max)} ${cadenceUnit}`;
    case "altitude":
      return `${Math.round(range.min)} to ${Math.round(range.max)} m`;
  }
}

export const METRIC_NAMES: Record<MetricKey, string> = {
  pace: "pace",
  heartrate: "heart rate",
  power: "power",
  cadence: "cadence",
  altitude: "altitude",
};

export function buildCompareA11yTitle(nameA: string, nameB: string): string {
  return `Comparison chart of "${nameA}" and "${nameB}"`;
}

export function buildCompareA11yDescription(input: CompareA11yInput): string {
  const { nameA, nameB, metric, axis, category, cadenceUnit, data, hidden } =
    input;
  const parts: string[] = [];

  const metricName =
    metric === "pace"
      ? speedDisplayForSport(category).label.toLowerCase()
      : METRIC_NAMES[metric];

  const lastX = data[data.length - 1]?.x;
  if (lastX !== undefined) {
    const extent =
      axis === "distance"
        ? `${(lastX / 1000).toFixed(1)} km, by distance`
        : `${formatTime(lastX)}, by time`;
    parts.push(`Overlay of ${metricName} over ${extent}.`);
  } else {
    parts.push(`Overlay of ${metricName}.`);
  }

  const sides: Array<{ side: "a" | "b"; name: string; isHidden: boolean }> = [
    { side: "a", name: nameA, isHidden: hidden.a },
    { side: "b", name: nameB, isHidden: hidden.b },
  ];
  for (const { side, name, isHidden } of sides) {
    if (isHidden) {
      parts.push(`"${name}" is hidden.`);
      continue;
    }
    const range = valueRange(data.map((p) => p[alignedKey(side, metric)]));
    if (range) {
      parts.push(
        `"${name}" ranges from ${formatRange(range, metric, category, cadenceUnit)}.`,
      );
    }
  }

  return parts.join(" ");
}

/**
 * One km of the two runs in words: "Km 3: run 2 is 18 seconds per km faster, 5:14
 * against 5:32. Heart rate 9 bpm higher, 170 against 161." A value that is
 * missing is said, because the row only leaves its place empty.
 */
export function describeKmRow(row: KmRow, sides: [RunSide, RunSide]): string {
  const second = sides[1].label.toLowerCase();
  const pace = row.pace_delta_sec_per_km;
  const hr = row.hr_delta_bpm;
  const paceText =
    pace === null
      ? "no pace in both"
      : `${second} is ${
          pace === 0
            ? "at the same pace"
            : `${Math.abs(pace)} seconds per km ${pace < 0 ? "faster" : "slower"}`
        }, ${row.pace_2_min_per_km} against ${row.pace_1_min_per_km}`;
  const hrText =
    hr === null
      ? "No heart rate in both"
      : `Heart rate ${
          hr === 0
            ? "the same"
            : `${Math.abs(hr)} bpm ${hr > 0 ? "higher" : "lower"}`
        }, ${row.hr_2} against ${row.hr_1}`;
  return `Km ${row.km}: ${paceText}. ${hrText}.`;
}
