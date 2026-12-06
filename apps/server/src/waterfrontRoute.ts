/**
 * Waterfront loops (suggest-run-route, prefer waterfront): the shortest
 * street connection from the start to the water's edge, then as far along
 * the edge as the distance allows, then the shortest connection back. The
 * edge comes from the OpenStreetMap index (osmIndex.ts `shoreIndex`), and
 * each waypoint sits on a runnable way within 50 m of the water; a saved
 * corridor near the start that runs along the water gives its own line
 * there. Pure; the engine (routeSuggestions.ts) routes the waypoints.
 * docs/tools.md, suggest-run-route.
 */
import { haversineMeters, type LatLng, type RouteTrack } from "./mapAnchors";
import { type ShoreIndex } from "./osmIndex";
import { eastNorth } from "./routeCandidates";
import {
  nearestOnTrack,
  pointAtDistance,
  simplifyTrack,
  trackFromPoints,
  trackLength,
} from "./routeGeometry";
import { lineFollowers } from "./routeScore";

/** Spacing of the samples along the water's edge. */
export const SHORE_STEP_M = 100;
/** Wharves and piers the edge goes round but a path cuts across. */
export const SHORE_SIMPLIFY_M = 40;
/** One waypoint per this much of the edge: close enough that ORS keeps to the water between them. */
export const SHORE_WAYPOINT_M = 400;
/** ORS takes at most 50 waypoints; the start is two of them. */
export const MAX_WAYPOINTS = 48;
/** A street connection is estimated at its straight line times this. */
export const STREET_FACTOR = 1.3;
/** A path along the water wanders this much more than the simplified edge. */
export const SHORE_FACTOR = 1.15;
/** Water this far from the start is not read, whatever the distance. */
export const MAX_SHORE_RADIUS_M = 10_000;
/** Less runnable edge than this makes no waterfront loop: a pond is not a waterfront. */
export const MIN_SHORE_M = 1000;
/** A saved corridor within this share of the distance from the start is near it. */
export const CORRIDOR_NEAR_SHARE = 0.25;
/** An edge sample this close to a near corridor takes the corridor's line. */
export const CORRIDOR_SHORE_M = 100;
/** A metre of edge on a saved corridor counts this much more in the choice. */
export const CORRIDOR_BONUS = 0.5;
/** Two windows overlapping more than this share are one place. */
const WINDOW_OVERLAP = 0.5;

/** A saved corridor (routeStore.ts) as the planner reads it. */
export interface NearCorridor {
  name: string;
  track: RouteTrack;
}

interface ShoreSample {
  /** The waypoint for this sample: on a corridor, a path or a named way; null when nothing runnable is near. */
  waypoint: LatLng | null;
  /** Straight-line metres from the start to the waypoint (or the edge). */
  reach_m: number;
  corridor: boolean;
}

/** One stretch of water's edge a loop can follow, by sample index on one edge line. */
export interface ShoreWindow {
  line: number;
  from: number;
  to: number;
  /** Runnable edge metres in the window. */
  shore_m: number;
  /** Estimated loop length: both connections and the edge. */
  estimate_m: number;
  /** Names of the saved corridors the window follows. */
  corridors: string[];
}

export interface ShorePlan {
  lines: ShoreSample[][];
  /** Per line: its sample count once round for a closed line (listed twice round), null for an open one. */
  periods: (number | null)[];
  /** Per line and sample: the names of the corridors the sample follows. */
  corridorNames: string[][][];
}

const key = ([lat, lng]: LatLng) => `${lat},${lng}`;

/**
 * Edge pieces joined where one ends at another's start or end (coastline
 * ways share their end nodes; a lake's multipolygon ways may run either way).
 * A closed line ends on its first point.
 */
export function joinLines(pieces: LatLng[][]): LatLng[][] {
  const left = pieces.filter((p) => p.length >= 2).map((p) => [...p]);
  const ends = new Map<string, Set<number>>();
  const note = (i: number) => {
    for (const p of [left[i]![0]!, left[i]!.at(-1)!]) {
      const k = key(p);
      const set = ends.get(k) ?? new Set();
      set.add(i);
      ends.set(k, set);
    }
  };
  for (let i = 0; i < left.length; i++) note(i);
  const used = new Set<number>();
  const take = (at: LatLng): LatLng[] | null => {
    for (const j of ends.get(key(at)) ?? []) {
      if (used.has(j)) continue;
      used.add(j);
      const piece = left[j]!;
      return key(piece[0]!) === key(at) ? piece : [...piece].reverse();
    }
    return null;
  };
  const out: LatLng[][] = [];
  left.forEach((piece, i) => {
    if (used.has(i)) return;
    used.add(i);
    let line = piece;
    for (let next = take(line.at(-1)!); next; next = take(line.at(-1)!))
      line = [...line, ...next.slice(1)];
    for (let prev = take(line[0]!); prev; prev = take(line[0]!))
      line = [...[...prev].reverse(), ...line.slice(1)];
    out.push(line);
  });
  return out;
}

const isClosed = (line: LatLng[]) =>
  line.length > 3 && key(line[0]!) === key(line.at(-1)!);

/** The corridor sample-to-name lookup: the near corridor `p` lies within CORRIDOR_SHORE_M of, as a point on its line. */
function onCorridor(
  p: LatLng,
  corridors: NearCorridor[],
): { point: LatLng; name: string } | null {
  let best: { point: LatLng; name: string; offset: number } | null = null;
  for (const c of corridors) {
    const { distance_m, offset_m } = nearestOnTrack(c.track, p);
    if (offset_m <= CORRIDOR_SHORE_M && (!best || offset_m < best.offset))
      best = {
        point: pointAtDistance(c.track, distance_m).point,
        name: c.name,
        offset: offset_m,
      };
  }
  return best;
}

/**
 * The edge lines near the start, each sampled every {@link SHORE_STEP_M}
 * along its simplified line (a closed line twice round, so a window can
 * pass its first point), with the waypoint each sample would use.
 */
export function shorePlan(
  start: LatLng,
  shore: ShoreIndex,
  radius_m: number,
  corridors: NearCorridor[],
): ShorePlan {
  const lines: ShoreSample[][] = [];
  const periods: (number | null)[] = [];
  const corridorNames: string[][][] = [];
  for (const raw of joinLines(shore.edges)) {
    // Only edges with a point within reach.
    if (!raw.some((p) => haversineMeters(start, p) <= radius_m)) continue;
    const line = simplifyTrack(trackFromPoints(raw), SHORE_SIMPLIFY_M);
    const length = trackLength(line);
    const n = Math.floor(length / SHORE_STEP_M);
    if (n < 1) continue;
    const once: Array<ShoreSample & { names: string[] }> = [];
    for (let i = 0; i <= n; i++) {
      const at = pointAtDistance(line, i * SHORE_STEP_M).point;
      const ahead = pointAtDistance(
        line,
        Math.min(length, i * SHORE_STEP_M + SHORE_STEP_M / 2),
      ).point;
      const behind = pointAtDistance(
        line,
        Math.max(0, i * SHORE_STEP_M - SHORE_STEP_M / 2),
      ).point;
      const [e, nn] = eastNorth(behind, ahead);
      const heading = Math.hypot(e, nn) > 0 ? Math.atan2(nn, e) : undefined;
      const corridor = onCorridor(at, corridors);
      const waypoint =
        corridor?.point ??
        (haversineMeters(start, at) <= radius_m
          ? (shore.snap(at, heading)?.point ?? null)
          : null);
      once.push({
        waypoint,
        reach_m: haversineMeters(start, waypoint ?? at),
        corridor: corridor !== null,
        names: corridor ? [corridor.name] : [],
      });
    }
    // A closed line's last sample is its first; twice round lets a window wrap.
    const closed = isClosed(raw);
    const samples = closed ? [...once.slice(0, -1), ...once] : once;
    lines.push(samples.map(({ names: _, ...s }) => s));
    periods.push(closed ? once.length - 1 : null);
    corridorNames.push(samples.map((s) => s.names));
  }
  return { lines, periods, corridorNames };
}

/**
 * For each start sample, the longest run along the edge whose estimate
 * (both connections times {@link STREET_FACTOR}, the edge times
 * {@link SHORE_FACTOR}) fits `budget_m`, both ends runnable, valued by its
 * runnable metres (a corridor's count {@link CORRIDOR_BONUS} more); best
 * first, ties to the shorter connections; none under {@link MIN_SHORE_M}.
 */
function candidateWindows(plan: ShorePlan, budget_m: number): ShoreWindow[] {
  const all: Array<ShoreWindow & { value: number; joins: number }> = [];
  plan.lines.forEach((samples, line) => {
    const period = plan.periods[line] ?? null;
    // Prefix sums of runnable and corridor samples.
    const run = [0];
    const cor = [0];
    for (const s of samples) {
      run.push(run.at(-1)! + (s.waypoint ? 1 : 0));
      cor.push(cor.at(-1)! + (s.waypoint && s.corridor ? 1 : 0));
    }
    // A closed line is listed twice round: a window starts in the first round and goes once round at most.
    const starts = period ?? samples.length;
    for (let i = 0; i < starts; i++) {
      const a = samples[i]!;
      if (!a.waypoint) continue;
      let bestJ = -1;
      for (
        let j = i + 1;
        j < samples.length && (period === null || j - i <= period);
        j++
      ) {
        const b = samples[j]!;
        const estimate =
          STREET_FACTOR * (a.reach_m + b.reach_m) +
          SHORE_FACTOR * (j - i) * SHORE_STEP_M;
        // The edge only adds length, but a nearer end can still fit after a far one.
        if (SHORE_FACTOR * (j - i) * SHORE_STEP_M > budget_m) break;
        if (b.waypoint && estimate <= budget_m) bestJ = j;
      }
      if (bestJ < 0) continue;
      const b = samples[bestJ]!;
      const shore_m = (run[bestJ + 1]! - run[i]!) * SHORE_STEP_M;
      if (shore_m < MIN_SHORE_M) continue;
      const onCorridor = cor[bestJ + 1]! - cor[i]!;
      all.push({
        line,
        from: i,
        to: bestJ,
        shore_m,
        estimate_m: Math.round(
          STREET_FACTOR * (a.reach_m + b.reach_m) +
            SHORE_FACTOR * (bestJ - i) * SHORE_STEP_M,
        ),
        corridors: [
          ...new Set(plan.corridorNames[line]!.slice(i, bestJ + 1).flat()),
        ],
        value: shore_m + onCorridor * SHORE_STEP_M * CORRIDOR_BONUS,
        joins: a.reach_m + b.reach_m,
      });
    }
  });
  all.sort((x, y) => y.value - x.value || x.joins - y.joins);
  return all.map(({ value: _, joins: __, ...w }) => w);
}

/** Sample overlap of two windows on one line (0 on different lines); on a closed line, either way round. */
function overlap(plan: ShorePlan, a: ShoreWindow, b: ShoreWindow): number {
  if (a.line !== b.line) return 0;
  const period = plan.periods[a.line] ?? null;
  const shifts = period === null ? [0] : [-period, 0, period];
  return Math.max(
    ...shifts.map(
      (k) => Math.min(a.to, b.to + k) - Math.max(a.from, b.from + k),
    ),
  );
}

/**
 * The best windows ({@link candidateWindows}), one per place: a window
 * overlapping a better one by more than half the shorter is left out.
 */
export function shoreWindows(plan: ShorePlan, budget_m: number): ShoreWindow[] {
  const kept: ShoreWindow[] = [];
  for (const w of candidateWindows(plan, budget_m))
    if (
      !kept.some(
        (k) =>
          overlap(plan, k, w) >
          WINDOW_OVERLAP * Math.min(k.to - k.from, w.to - w.from),
      )
    )
      kept.push(w);
  return kept;
}

/**
 * At a new budget, the best window overlapping `near` most, so a rescale
 * keeps the loop in the same place; `near` itself when none does.
 */
export function windowNear(
  plan: ShorePlan,
  budget_m: number,
  near: ShoreWindow,
): ShoreWindow {
  let best = near;
  let most = 0;
  for (const w of candidateWindows(plan, budget_m)) {
    const o = overlap(plan, w, near);
    if (o > most) {
      best = w;
      most = o;
    }
  }
  return best;
}

/**
 * A loop's waypoints for a window: the start, the window's runnable
 * waypoints every {@link SHORE_WAYPOINT_M} (wider when they would pass
 * {@link MAX_WAYPOINTS}), its last one, then the start. A waypoint under
 * half a step from the one before is left out.
 */
export function windowWaypoints(
  plan: ShorePlan,
  start: LatLng,
  w: ShoreWindow,
): LatLng[] {
  const samples = plan.lines[w.line]!.slice(w.from, w.to + 1);
  const span = w.to - w.from;
  const every = Math.max(
    Math.round(SHORE_WAYPOINT_M / SHORE_STEP_M),
    Math.ceil(span / (MAX_WAYPOINTS - 2)),
  );
  const out: LatLng[] = [start];
  let last = -Infinity;
  samples.forEach((s, i) => {
    if (!s.waypoint) return;
    const end = i === samples.length - 1;
    if (!end && i - last < every && i !== 0) return;
    const prev = out.at(-1)!;
    if (out.length > 1 && haversineMeters(prev, s.waypoint) < SHORE_STEP_M / 2)
      return;
    out.push(s.waypoint);
    last = i;
  });
  out.push(start);
  return out;
}

/** Saved corridors whose line comes within {@link CORRIDOR_NEAR_SHARE} of the distance of the start. */
export function nearCorridors<T extends NearCorridor>(
  start: LatLng,
  corridors: T[],
  target_m: number,
): T[] {
  const reach = CORRIDOR_NEAR_SHARE * target_m;
  return corridors.filter((c) =>
    c.track.coordinates.some((p) => haversineMeters(start, p) <= reach),
  );
}

/** How far around the start to read the water: half the loop, at most {@link MAX_SHORE_RADIUS_M}. */
export const shoreRadius = (target_m: number) =>
  Math.min(MAX_SHORE_RADIUS_M, target_m / 2);

/** A route follows a corridor when it runs this share of the corridor's line. */
export const CORRIDOR_FOLLOWED = 0.8;

/** The names of the corridors `track` runs {@link CORRIDOR_FOLLOWED} of, in the given order. */
export function corridorsFollowed(
  track: RouteTrack,
  corridors: NearCorridor[],
): string[] {
  if (corridors.length === 0) return [];
  const along = lineFollowers([track]);
  return corridors
    .filter((c) => {
      const samples = along(c.track, 1);
      return (
        samples.length > 0 &&
        samples.filter((x) => x.size > 0).length / samples.length >=
          CORRIDOR_FOLLOWED
      );
    })
    .map((c) => c.name);
}
