/**
 * Pure math and text of the run heatmap, kept free of React and maplibre-gl:
 * the lines as GeoJSON and SVG paths, the line under a tap, and the areas the
 * card frames. The lines, their counts and the scale come from the server and
 * `@intervals-mcp/data`; nothing here counts runs.
 */
import {
  formatShortDate,
  HEAT_COLORS,
  type HeatBounds,
  type HeatLine,
  heatStep,
  type RunHeatmapData,
} from "@intervals-mcp/data";
import { pathsToGeoJson } from "./basemapData";

export type HeatTheme = "light" | "dark";

/** Metres per degree of latitude. */
const M_PER_DEGREE = 111_195;
/** A corridor this close to a line's point is on it. */
const ON_CORRIDOR_M = 25;
/** Half the side of the area a place opens on. */
const PLACE_HALF_M = 600;

/** One line under a tap, with what the tooltip says about it. */
export interface HeatPick {
  /** Index into the lines. */
  index: number;
  /** The nearest point of the line, [lat, lng]. */
  point: [number, number];
  offset_m: number;
}

const lngScale = (lat: number) =>
  M_PER_DEGREE * Math.cos((lat * Math.PI) / 180);

/** The nearest point of a path to `at`, with its distance in metres; null when none is within `max_m`. */
function nearestOnPath(
  path: Array<[number, number]>,
  at: [number, number],
  max_m: number,
): Pick<HeatPick, "point" | "offset_m"> | null {
  const kx = lngScale(at[0]);
  let best: Pick<HeatPick, "point" | "offset_m"> | null = null;
  let limit = max_m;
  for (let i = 1; i < path.length; i++) {
    const [aLat, aLng] = path[i - 1]!;
    const [bLat, bLng] = path[i]!;
    const ay = (aLat - at[0]) * M_PER_DEGREE;
    const by = (bLat - at[0]) * M_PER_DEGREE;
    // Most segments are nowhere near: no square root for them.
    if (Math.min(ay, by) > limit || Math.max(ay, by) < -limit) continue;
    const ax = (aLng - at[1]) * kx;
    const bx = (bLng - at[1]) * kx;
    if (Math.min(ax, bx) > limit || Math.max(ax, bx) < -limit) continue;
    const dx = bx - ax;
    const dy = by - ay;
    const length2 = dx * dx + dy * dy;
    const t =
      length2 > 0
        ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length2))
        : 0;
    const offset_m = Math.hypot(ax + t * dx, ay + t * dy);
    if (offset_m > limit) continue;
    limit = offset_m;
    best = {
      point: [aLat + t * (bLat - aLat), aLng + t * (bLng - aLng)],
      offset_m,
    };
  }
  return best;
}

/** The line nearest a point, within `max_m` metres; of two as near, the one with more runs. */
export function pickLine(
  lines: HeatLine[],
  at: [number, number],
  max_m: number,
  accept: (line: HeatLine) => boolean = () => true,
): HeatPick | null {
  let best: HeatPick | null = null;
  lines.forEach((line, index) => {
    if (!accept(line)) return;
    const near = nearestOnPath(line.path, at, best?.offset_m ?? max_m);
    // The lines come with the most runs last, so a tie goes to those.
    if (near) best = { index, ...near };
  });
  return best;
}

/** The names of the saved corridors at a point. */
export function corridorsAt(
  corridors: RunHeatmapData["corridors"],
  point: [number, number],
): string[] {
  return corridors
    .filter((c) => nearestOnPath(c.path, point, ON_CORRIDOR_M))
    .map((c) => c.name);
}

export const runsText = (runs: number) => `${runs} run${runs === 1 ? "" : "s"}`;

/** A picked line in words: for the live region and the model. */
export function pickText(
  data: RunHeatmapData,
  lines: HeatLine[],
  pick: HeatPick,
): string {
  const line = lines[pick.index]!;
  const latest = data.latest[line.latest];
  const corridors = corridorsAt(data.corridors, pick.point);
  return `${runsText(line.runs)} here${latest ? `, latest ${formatShortDate(latest.date, "full")} (${latest.name})` : ""}${corridors.length > 0 ? `, on ${corridors.join(" and ")}` : ""}.`;
}

/** Lines for MapLibre, each with its step on the scale. */
export function linesToGeoJson(
  lines: Array<{ path: Array<[number, number]>; runs: number }>,
) {
  return pathsToGeoJson(
    lines.map(({ path, runs }) => ({
      path,
      properties: { step: heatStep(runs) },
    })),
  );
}

/** The scale from the fewest runs drawn to the most, as a CSS gradient of its steps. */
export function scaleGradient(
  theme: HeatTheme,
  minRuns: number,
  maxRuns: number,
): string {
  const colors = HEAT_COLORS[theme].slice(
    heatStep(minRuns),
    heatStep(maxRuns) + 1,
  );
  const share = 100 / colors.length;
  return `linear-gradient(90deg, ${colors
    .map((c, i) => `${c} ${i * share}% ${(i + 1) * share}%`)
    .join(", ")})`;
}

/** The area a most-run place opens on. */
export function placeBounds({
  lat,
  lng,
}: {
  lat: number;
  lng: number;
}): HeatBounds {
  const dLat = PLACE_HALF_M / M_PER_DEGREE;
  const dLng = PLACE_HALF_M / lngScale(lat);
  return [
    [lng - dLng, lat - dLat],
    [lng + dLng, lat + dLat],
  ];
}

/** The grid view's flat frame: metres east and south of the framed area's middle. */
export interface HeatFrame {
  project: (point: [number, number]) => [number, number];
  unproject: (x: number, y: number) => [number, number];
  viewBox: { x: number; y: number; w: number; h: number };
}

/** Fits bounds, with a margin, into a box of `aspect` (width over height). */
export function heatFrame(bounds: HeatBounds, aspect: number): HeatFrame {
  const [[west, south], [east, north]] = bounds;
  const lat0 = (south + north) / 2;
  const lng0 = (west + east) / 2;
  const kx = lngScale(lat0);
  const w = Math.max((east - west) * kx, 100) * 1.1;
  const h = Math.max((north - south) * M_PER_DEGREE, 100) * 1.1;
  const width = Math.max(w, h * aspect);
  const height = width / aspect;
  return {
    project: ([lat, lng]) => [(lng - lng0) * kx, (lat0 - lat) * M_PER_DEGREE],
    unproject: (x, y) => [lat0 - y / M_PER_DEGREE, lng0 + x / kx],
    viewBox: { x: -width / 2, y: -height / 2, w: width, h: height },
  };
}

/** Paths as one SVG `d`, in whole metres of the frame. */
export function pathData(
  paths: Array<Array<[number, number]>>,
  frame: HeatFrame,
): string {
  return paths
    .map((path) =>
      path
        .map((point, i) => {
          const [x, y] = frame.project(point);
          return `${i === 0 ? "M" : "L"}${Math.round(x)} ${Math.round(y)}`;
        })
        .join(""),
    )
    .join("");
}

const km = (m: number) => {
  const value = m / 1000;
  return value >= 100
    ? Math.round(value).toLocaleString("en-US")
    : value.toFixed(1);
};

/** The stat strip under the header. */
export function heatStats(data: RunHeatmapData) {
  return [
    { label: "Runs", value: String(data.runs) },
    { label: "Distance", value: km(data.total_m), unit: "km" },
    { label: "Different paths", value: km(data.distinct_m), unit: "km" },
  ];
}

/** The runs in the dates that the map cannot draw; null without any. */
export function noGpsText({ no_gps }: RunHeatmapData): string | null {
  return no_gps > 0
    ? `${runsText(no_gps)} had no GPS and ${no_gps === 1 ? "is" : "are"} not drawn.`
    : null;
}

type Place = RunHeatmapData["places"][number];

/** A place in the list. */
export const placeName = ({ name }: Place) => name ?? "Unnamed path";

/** A place in words, where nothing else tells two unnamed ones apart. */
export const placeWords = (place: Place) =>
  place.name ?? `Unnamed path near ${place.lat}, ${place.lng}`;

/** The dates the map covers: from its first run when older ones are missing. */
export function heatSubtitle(data: RunHeatmapData): string {
  const from = data.not_drawn > 0 && data.from ? data.from : data.oldest;
  return `${formatShortDate(from, "full")} to ${formatShortDate(data.newest, "full")}`;
}

/** The map in words, for a screen reader and the model. */
export function heatNarration(data: RunHeatmapData): string {
  const top = data.places[0];
  return `Map of ${runsText(data.runs)}, ${heatSubtitle(data)}: ${km(data.total_m)} km in all on ${km(data.distinct_m)} km of different paths.${top ? ` Most run: ${placeWords(top)}, ${runsText(top.runs)}.` : ""}`;
}
