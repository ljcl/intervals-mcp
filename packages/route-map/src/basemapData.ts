/**
 * Pure data preparation for the MapLibre basemap view: GeoJSON builders and
 * coordinate math, kept free of maplibre-gl so they unit-test without a map.
 * GeoJSON uses [lng, lat] ordering — the reverse of the `[lat, lng]` pairs
 * the rest of the app passes around. Colors here are concrete hex values:
 * MapLibre paints onto canvas and cannot resolve CSS custom properties.
 */

import {
  type SplitMarker,
  WAYPOINT_COLORS,
  type WaypointMarker,
} from "./annotations";
import { type ColorRun } from "./metrics";
import { type StretchMarker } from "./routeLayers";
import { type Alternative, type RouteVia } from "./types";

/** Mirrors the grid view's marker colors. */
export const BASEMAP_COLORS = {
  split: "#3266ad",
  /** The number in a km mark, on white. */
  number: "#1f2937",
  /** A suggested route that is not the chosen one. */
  alternative: "#475569",
  /** A stored route's via points and its turnarounds. */
  via: "#1f2937",
  turnaround: "#b45309",
  /** The compared version, drawn dashed under the route. */
  compare: "#6b7280",
  /** The halo under the part that changed from the compared version. */
  changed: "#facc15",
} as const;

type LatLng = [number, number];

/** GeoJSON puts the longitude first. */
const toLngLat = ([lat, lng]: LatLng): [number, number] => [lng, lat];

/**
 * A FeatureCollection of points. Structurally assignable to GeoJSON's
 * without importing the types-only `geojson` package, which the bundler
 * cannot resolve at runtime. An item with no pair is left out.
 */
export function pointsToGeoJson<P extends Record<string, string | number>>(
  items: Array<{ at: LatLng | undefined; properties: P }>,
) {
  return {
    type: "FeatureCollection" as const,
    features: items.flatMap(({ at, properties }) =>
      at
        ? [
            {
              type: "Feature" as const,
              properties,
              geometry: { type: "Point" as const, coordinates: toLngLat(at) },
            },
          ]
        : [],
    ),
  };
}

/** A FeatureCollection of lines, one feature each. */
export function pathsToGeoJson<P extends Record<string, string | number>>(
  lines: Array<{ path: LatLng[]; properties: P }>,
) {
  return {
    type: "FeatureCollection" as const,
    features: lines.map(({ path, properties }) => ({
      type: "Feature" as const,
      properties,
      geometry: {
        type: "LineString" as const,
        coordinates: path.map(toLngLat),
      },
    })),
  };
}

/**
 * The track as one LineString feature per color run (or a single feature in
 * `fallbackColor` when there are no runs), colored via a `color` property so
 * one MapLibre layer with a `['get', 'color']` paint expression draws it all.
 */
export function trackToGeoJson(
  coordinates: LatLng[],
  runs: ColorRun[],
  fallbackColor: string,
) {
  if (runs.length === 0) {
    return pathsToGeoJson(
      coordinates.length < 2
        ? []
        : [{ path: coordinates, properties: { color: fallbackColor } }],
    );
  }
  return pathsToGeoJson(
    runs.map((run) => ({
      path: coordinates.slice(run.startIndex, run.endIndex + 1),
      properties: { color: run.color },
    })),
  );
}

/**
 * Bounding box of the track as [[west, south], [east, north]] for
 * `map.fitBounds`, or null when there is no geometry.
 */
export function trackBounds(
  coordinates: Array<[number, number]>,
): [[number, number], [number, number]] | null {
  if (coordinates.length === 0) return null;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lat, lng] of coordinates) {
    if (lng < west) west = lng;
    if (lng > east) east = lng;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  return [
    [west, south],
    [east, north],
  ];
}

/** Smallest box, in degrees, that fitBounds is given: a one-point stretch
 * otherwise has no area to fit. ~55 m of latitude. */
export const MIN_SPAN_DEG = 0.0005;

/** Widening by exactly the shortfall can land a float ulp under the
 * minimum (~3e-14 deg at 180 degrees of longitude); ~0.1 mm of slack keeps
 * the widened box at or above it. */
const ROUNDING_SLACK_DEG = 1e-9;

/** Per-side padding that brings `span` up to `MIN_SPAN_DEG`. */
function minSpanPad(span: number): number {
  return span < MIN_SPAN_DEG
    ? (MIN_SPAN_DEG - span) / 2 + ROUNDING_SLACK_DEG
    : 0;
}

/**
 * Bounding box of `coordinates[from..to]` for `map.fitBounds`, widened to at
 * least `MIN_SPAN_DEG` on each axis, or null when the slice is empty. The
 * basemap counterpart of `frameForIndexRange` in `viewport.ts`.
 */
export function frameBoundsForRange(
  coordinates: Array<[number, number]>,
  range: { from: number; to: number },
): [[number, number], [number, number]] | null {
  const bounds = trackBounds(coordinates.slice(range.from, range.to + 1));
  if (!bounds) return null;
  const [[w, s], [e, n]] = bounds;
  const padLng = minSpanPad(e - w);
  const padLat = minSpanPad(n - s);
  return [
    [w - padLng, s - padLat],
    [e + padLng, n + padLat],
  ];
}

/**
 * Whether the `[lat, lng]` pair lies inside `[[west, south], [east, north]]`
 * as the camera reports them. Longitude is compared on the world copy the
 * bounds sit in: MapLibre's bounds run past 180 when the camera straddles
 * the antimeridian, and by whole turns on another copy of the world.
 */
export function boundsContain(
  bounds: [[number, number], [number, number]],
  [lat, lng]: [number, number],
): boolean {
  const [[west, south], [east, north]] = bounds;
  if (lat < south || lat > north) return false;
  const shifted = lng + 360 * Math.round(((west + east) / 2 - lng) / 360);
  return shifted >= west && shifted <= east;
}

/** The suggested routes that are not chosen, as lines. */
export function alternativesToGeoJson(alternatives: Alternative[]) {
  return pathsToGeoJson(
    alternatives.map(({ id, coordinates }) => ({
      path: coordinates,
      properties: { id },
    })),
  );
}

/** The start and the finish, or one mark where a loop has both. */
export function endpointsToGeoJson(coordinates: LatLng[], loop: boolean) {
  return pointsToGeoJson([
    { at: coordinates[0], properties: { kind: "start" } },
    ...(loop ? [] : [{ at: coordinates.at(-1), properties: { kind: "end" } }]),
  ]);
}

interface ScreenPoint {
  x: number;
  y: number;
}

/**
 * The other line that a tap means: the nearest one within `reach`, unless the
 * chosen line is as near. All points are in the view's own units.
 */
export function tappedLine(
  tap: ScreenPoint,
  chosen: ScreenPoint[],
  others: Array<{ id: string; points: ScreenPoint[] }>,
  reach: number,
): string | null {
  const distanceTo = (points: ScreenPoint[]) =>
    points.reduce((least, b, i) => {
      const a = points[i - 1] ?? b;
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const length2 = dx * dx + dy * dy;
      const t = length2
        ? Math.min(
            1,
            Math.max(0, ((tap.x - a.x) * dx + (tap.y - a.y) * dy) / length2),
          )
        : 0;
      return Math.min(
        least,
        Math.hypot(a.x + t * dx - tap.x, a.y + t * dy - tap.y),
      );
    }, Infinity);
  let best: string | null = null;
  // Where two options share a street, the tap is for the chosen one.
  let limit = Math.min(reach, distanceTo(chosen) - 1);
  for (const { id, points } of others) {
    const distance = distanceTo(points);
    if (distance > limit) continue;
    limit = distance;
    best = id;
  }
  return best;
}

/** Lap / km split markers as point features, with a title for the hover popup. */
export function splitsToGeoJson(coordinates: LatLng[], splits: SplitMarker[]) {
  return pointsToGeoJson(
    splits.map(({ index, label, km }) => ({
      at: coordinates[index],
      properties: {
        title: label,
        ...(km !== undefined && { image: `km-${km}` }),
      },
    })),
  );
}

/** Waypoint markers as point features, colored by kind via a `color`
 * property (one layer with a `['get', 'color']` paint draws every kind). */
export function waypointsToGeoJson(
  coordinates: LatLng[],
  waypoints: WaypointMarker[],
) {
  return pointsToGeoJson(
    waypoints.map(({ index, title, kind }) => ({
      at: coordinates[index],
      properties: { title, color: WAYPOINT_COLORS[kind] },
    })),
  );
}

const DEG_TO_RAD = Math.PI / 180;

/**
 * Index of the track sample nearest to (lat, lng); the basemap scrub maps the
 * pointer's geographic position straight onto a sample. Equirectangular
 * comparison with cos-scaled longitude, accurate at activity scale. -1 when
 * the track is empty.
 */
export function nearestLatLngIndex(
  coordinates: Array<[number, number]>,
  lat: number,
  lng: number,
): number {
  const lngScale = Math.cos(lat * DEG_TO_RAD);
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < coordinates.length; i++) {
    const dLat = coordinates[i]![0] - lat;
    const dLng = (coordinates[i]![1] - lng) * lngScale;
    const dist = dLat * dLat + dLng * dLng;
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

/** A stretch of the line between two indices, as one feature in `color`. */
export function rangeToGeoJson(
  coordinates: LatLng[],
  startIndex: number,
  endIndex: number,
  color: string,
) {
  return trackToGeoJson(coordinates.slice(startIndex, endIndex + 1), [], color);
}

/** Stretch pins (a climb from km to end_km) as line features, per-kind colour. */
export function stretchesToGeoJson(
  coordinates: LatLng[],
  stretches: StretchMarker[],
) {
  return pathsToGeoJson(
    stretches
      .map(({ startIndex, endIndex, color }) => ({
        path: coordinates.slice(startIndex, endIndex + 1),
        properties: { color },
      }))
      .filter(({ path }) => path.length > 1),
  );
}

/**
 * A stored route's via points as point features: id and kind for paint and
 * drag, a title for the popup. `moved` draws one point where a drag has it
 * now, before the route changes.
 */
export function viasToGeoJson(
  vias: RouteVia[],
  selectedId: string | null,
  moved?: { id: string; point: LatLng } | null,
) {
  return pointsToGeoJson(
    vias.map((via) => ({
      at: moved?.id === via.id ? moved.point : via.point,
      properties: {
        id: via.id,
        kind: via.kind,
        title: `${via.kind === "turnaround" ? "Turnaround" : via.label} (${via.id}) · ${via.km.toFixed(1)} km`,
        selected: via.id === selectedId ? 1 : 0,
      },
    })),
  );
}
