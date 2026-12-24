/**
 * What the run heatmap's server feed and app share: the payload, its packed
 * lines, and the one colour scale the card and the still picture draw.
 */

/** The fewest runs in each step of the scale. */
export const HEAT_STEPS = [1, 2, 3, 5, 8, 13, 21, 34, 55] as const;

/** One hue, light to dark on a light map and dark to light on a dark one, a colour per {@link HEAT_STEPS}. */
export const HEAT_COLORS = {
  light: [
    "#ff72e5",
    "#ea5bd2",
    "#d445bd",
    "#bf2da9",
    "#a90b95",
    "#8e047d",
    "#730065",
    "#59014e",
    "#410038",
  ],
  dark: [
    "#910080",
    "#ab1097",
    "#c130ab",
    "#d647bf",
    "#ec5dd4",
    "#fe78e5",
    "#fea2ea",
    "#ffc6f1",
    "#fde8f7",
  ],
} as const;

/** The outline of a saved corridor over the lines. */
export const HEAT_CORRIDOR_COLORS = {
  light: "#0f766e",
  dark: "#5eead4",
} as const;

/** The index in {@link HEAT_STEPS} of a number of runs. */
export function heatStep(runs: number): number {
  return Math.max(
    0,
    HEAT_STEPS.findLastIndex((from) => runs >= from),
  );
}

/** [[west, south], [east, north]], as MapLibre takes bounds. */
export type HeatBounds = [[number, number], [number, number]];

/** The payload of `get-run-heatmap-data`. */
export interface RunHeatmapData {
  source: "heatmap";
  /** The dates asked for, YYYY-MM-DD. */
  oldest: string;
  newest: string;
  /** The runs drawn, and the date of the first of them. */
  runs: number;
  from: string | null;
  /** Runs in the range with no outdoor GPS track. */
  no_gps: number;
  /** Outdoor runs in the range that are not drawn. */
  not_drawn: number;
  /** Run in all, and on different lines, m. */
  total_m: number;
  distinct_m: number;
  /** Lines with fewer runs than this are left out to keep the payload small. */
  min_runs: number;
  /** The runs that `lines` name as their latest. */
  latest: Array<{ date: string; name: string }>;
  /** See {@link packHeatLine}. */
  lines: number[][];
  /** The area with the most running, and all of it; null without a run. */
  focus: HeatBounds | null;
  bounds: HeatBounds | null;
  places: Array<{
    name: string | null;
    lat: number;
    lng: number;
    runs: number;
    latest: string;
  }>;
  corridors: Array<{
    name: string;
    runs: number;
    path: Array<[number, number]>;
  }>;
  warnings: string[];
}

/** One piece of line and the runs on it. */
export interface HeatLine {
  /** Distinct runs: laps of one run count once. */
  runs: number;
  /** Index into the payload's `latest`. */
  latest: number;
  /** [lat, lng] pairs. */
  path: Array<[number, number]>;
}

/** Units per degree in a packed line, about 1 m. */
const DEGREE = 1e5;

/** A line as whole numbers: runs, latest, the first point, then the step to each next point. */
export function packHeatLine({ runs, latest, path }: HeatLine): number[] {
  const out = [runs, latest];
  let lat = 0;
  let lng = 0;
  for (const point of path) {
    const nextLat = Math.round(point[0] * DEGREE);
    const nextLng = Math.round(point[1] * DEGREE);
    out.push(nextLat - lat, nextLng - lng);
    lat = nextLat;
    lng = nextLng;
  }
  return out;
}

export function unpackHeatLine(packed: number[]): HeatLine {
  const path: Array<[number, number]> = [];
  let lat = 0;
  let lng = 0;
  for (let i = 2; i + 1 < packed.length; i += 2) {
    lat += packed[i]!;
    lng += packed[i + 1]!;
    path.push([lat / DEGREE, lng / DEGREE]);
  }
  return { runs: packed[0]!, latest: packed[1]!, path };
}
