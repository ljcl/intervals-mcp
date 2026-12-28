/**
 * Anchor-point resolution for route-map annotations. Lap boundaries arrive
 * with distances against the full-resolution recorded stream, while the map
 * app renders by index into the (downsampled) latlng stream, so a lap
 * boundary's original index no longer lines up once the stream is
 * downsampled. These helpers map distance anchors onto stream indices
 * server-side, keeping the app's bundle lean. Pure math, unit-tested in
 * `mapAnchors.test.ts`.
 */

/** A `[lat, lng]` pair in decimal degrees: this server's coordinate order. */
export type LatLng = [number, number];

/**
 * A route as aligned columns: points, cumulative metres along them, and
 * altitude in metres (null where unknown). Past runs and generated routes
 * share it (route suggestions).
 */
export interface RouteTrack {
  coordinates: LatLng[];
  distance: number[];
  altitude: (number | null)[];
  /** A run's gain on this altitude, when its own total follows another
   * stream (`resolveElevation`'s `apart`); absent when the total holds. */
  climb_m?: number;
}

const LAT_LNG_RE = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;

/** A "lat,lng" pair from text, or null when the text is not one or is out of range. */
export function parseLatLng(text: string): LatLng | null {
  const match = LAT_LNG_RE.exec(text);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return [lat, lng];
}

const DEG_TO_RAD = Math.PI / 180;

/**
 * First index whose cumulative distance reaches `target` metres. The distance
 * stream is non-decreasing, so binary search. Clamps to the last index when
 * the target exceeds the stream (e.g. lap distances summing past the recorded
 * total). Returns -1 for an empty stream.
 */
export function indexAtDistance(
  distanceStream: number[],
  target: number,
): number {
  if (distanceStream.length === 0) return -1;
  let lo = 0;
  let hi = distanceStream.length - 1;
  if (distanceStream[hi]! < target) return hi;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (distanceStream[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const EARTH_RADIUS_M = 6371000;

/**
 * Great-circle distance in metres between two `[lat, lng]` points. The one
 * haversine in the server: `cumulativeDistances` below sums it.
 */
export function haversineMeters(
  a: [number, number],
  b: [number, number],
): number {
  const dLat = (b[0] - a[0]) * DEG_TO_RAD;
  const dLng = (b[1] - a[1]) * DEG_TO_RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[0] * DEG_TO_RAD) *
      Math.cos(b[0] * DEG_TO_RAD) *
      Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Cumulative haversine distance (metres) along a `[lat, lng]` track, aligned
 * index-for-index with the coordinates. The distance-anchor fallback when no
 * recorded distance stream exists: an activity with only a latlng stream and
 * no recorded distance still needs a synthetic cumulative stream for anchors
 * like waypoints to resolve against.
 */
export function cumulativeDistances(
  coordinates: Array<[number, number]>,
): number[] {
  const out: number[] = [];
  let total = 0;
  for (let i = 0; i < coordinates.length; i++) {
    if (i > 0) {
      total += haversineMeters(coordinates[i - 1]!, coordinates[i]!);
    }
    out.push(total);
  }
  return out;
}

/** Marker styles a waypoint can request; `custom` is the schema default. */
export type WaypointKind = "fuel" | "climb" | "water" | "custom";

/** A distance-anchored waypoint as supplied on the tool input. */
export interface WaypointInput {
  km: number;
  /** Where a stretch pin (a climb from km to end_km) ends. */
  end_km?: number;
  label: string;
  kind: WaypointKind;
}

/** A waypoint resolved onto the coordinate stream. */
export interface ResolvedWaypoint extends WaypointInput {
  /** Index into the (downsampled) coordinates. */
  index: number;
  /** Where a stretch pin ends, as an index; set only with `end_km`. */
  endIndex?: number;
}

/**
 * Waypoints may overshoot the declared total by this fraction before being
 * dropped: a race plan says "gel at 42.2" while the recorded track measures
 * 42.16, and clamping such near-misses to the finish beats losing them.
 */
export const WAYPOINT_OVERSHOOT_FRACTION = 0.01;

/**
 * Anchor tool-input waypoints onto the coordinate stream by cumulative
 * distance. `distanceStream` is the recorded distance stream when the
 * activity has one, else `cumulativeDistances` of the geometry. Waypoints
 * past the track length (beyond the overshoot tolerance against
 * `declaredTotalMeters`, falling back to the stream's total) are returned in
 * `dropped` for the caller to warn about rather than erroring or rendering
 * off-track markers. Resolved waypoints come back sorted by distance.
 */
export function resolveWaypoints(
  waypoints: WaypointInput[],
  distanceStream: number[],
  declaredTotalMeters: number,
): { resolved: ResolvedWaypoint[]; dropped: WaypointInput[] } {
  const streamTotal = distanceStream[distanceStream.length - 1] ?? 0;
  const total = declaredTotalMeters > 0 ? declaredTotalMeters : streamTotal;
  const maxMeters = total * (1 + WAYPOINT_OVERSHOOT_FRACTION);

  const resolved: ResolvedWaypoint[] = [];
  const dropped: WaypointInput[] = [];
  for (const waypoint of waypoints) {
    const targetMeters = waypoint.km * 1000;
    if (targetMeters > maxMeters) {
      dropped.push(waypoint);
      continue;
    }
    const index = indexAtDistance(distanceStream, targetMeters);
    if (index < 0) {
      dropped.push(waypoint);
      continue;
    }
    if (waypoint.end_km !== undefined && waypoint.end_km > waypoint.km) {
      const endIndex = indexAtDistance(
        distanceStream,
        Math.min(waypoint.end_km * 1000, maxMeters),
      );
      resolved.push({ ...waypoint, index, endIndex });
    } else {
      resolved.push({ ...waypoint, index });
    }
  }
  resolved.sort((a, b) => a.km - b.km);
  return { resolved, dropped };
}
