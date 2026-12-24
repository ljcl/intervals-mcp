/**
 * Corridors: named lines the athlete runs, saved as stored routes of kind
 * corridor (routeStore.ts). The one home of corridor names, the stretches
 * found in history, covering runs, a corridor via's direction and the passes
 * of a corridor in a track. Pure; the tools and engine read and store.
 */
import { legSection, passes, SAME_LINE_M, sameLine } from "./historyLegs";
import {
  haversineMeters,
  indexAtDistance,
  type LatLng,
  parseLatLng,
  type RouteTrack,
} from "./mapAnchors";
import { placeWords } from "./orsClient";
import { isLoop, nearVia, type Via } from "./routeCandidates";
import {
  nearestOnTrack,
  pointAtDistance,
  reverseTrack,
  sliceTrack,
  trackLength,
} from "./routeGeometry";
import {
  KNOWN_RUNS,
  KNOWN_STEP_M,
  knownSamples,
  lineFollowers,
} from "./routeScore";
import { type RunStart } from "./startClusters";

/** Unknown stretch a found stretch is carried across (GPS noise at a junction). */
export const FOUND_GAP_M = 30;
export const FOUND_MIN_M = 1000;
/** A stretch this much on a kept stretch repeats it. */
export const FOUND_OVERLAP = 0.8;

/** Share of a line that follows another for the two to overlap. */
export const OVERLAP_MARK = 0.2;

function followedShare(track: RouteTrack, other: RouteTrack): number {
  const sets = lineFollowers([other])(track, 1);
  return sets.length === 0
    ? 0
    : sets.filter((s) => s.size > 0).length / sets.length;
}

/** Whether 20% or more of either line follows the other. */
export function linesOverlap(a: RouteTrack, b: RouteTrack): boolean {
  return (
    followedShare(a, b) >= OVERLAP_MARK || followedShare(b, a) >= OVERLAP_MARK
  );
}
export const MAX_FOUND = 10;
export const FOUND_NEAR_M = 5000;
/** A run covers a line when it follows this share of its samples. */
const COVER_SHARE = 0.8;
export const MIN_CORRIDOR_M = 200;

/** The words of a name as a set, so "Glebe  foreshore" and "glebe Foreshore" are one name. */
export function corridorKey(text: string): string {
  return [...new Set(placeWords(text))].sort().join(" ");
}

/** The corridor named by `text` (the same words), or null; a lat,lng names none. */
export function matchCorridor<T extends { name: string }>(
  text: string,
  corridors: T[],
): T | null {
  if (parseLatLng(text)) return null;
  const key = corridorKey(text);
  if (!key) return null;
  return corridors.find((c) => corridorKey(c.name) === key) ?? null;
}

/** The first corridor, by name, whose name has every word of `text`; null when none. */
export function corridorHint<T extends { name: string }>(
  text: string,
  corridors: T[],
): T | null {
  const words = new Set(placeWords(text));
  if (words.size === 0) return null;
  return (
    [...corridors]
      .sort((a, b) => a.name.localeCompare(b.name))
      .find((c) => {
        const own = new Set(placeWords(c.name));
        return [...words].every((w) => own.has(w));
      }) ?? null
  );
}

/** Loaded runs (as indices of the follower index) that follow at least {@link COVER_SHARE} of a track, either way and not always in one go: a looser rule than {@link corridorPasses}. */
export function coveringRuns(
  track: RouteTrack,
  followers: (track: RouteTrack, cap?: number) => Set<number>[],
): number[] {
  const sets = followers(track);
  const counts = new Map<number, number>();
  for (const s of sets)
    for (const r of s) counts.set(r, (counts.get(r) ?? 0) + 1);
  return [...counts]
    .filter(([, c]) => c >= COVER_SHARE * sets.length)
    .map(([run]) => run);
}

/** The rule of {@link coveringRuns} in words. */
export const followsMost = (runs: number) =>
  `${runs === 1 ? "follows" : "follow"} ${COVER_SHARE * 100}% or more`;

/** From per-sample known flags: [from_m, to_m] of each stretch of at least FOUND_MIN_M, gaps of up to FOUND_GAP_M carried. */
export function knownStretches(flags: boolean[]): Array<[number, number]> {
  const maxGap = Math.floor(FOUND_GAP_M / KNOWN_STEP_M);
  const out: Array<[number, number]> = [];
  let first = -1;
  let last = -1;
  const close = () => {
    if (first >= 0 && (last - first) * KNOWN_STEP_M >= FOUND_MIN_M)
      out.push([first * KNOWN_STEP_M, last * KNOWN_STEP_M]);
  };
  flags.forEach((known, i) => {
    if (!known) return;
    if (first >= 0 && i - last - 1 <= maxGap) last = i;
    else {
      close();
      first = i;
      last = i;
    }
  });
  close();
  return out;
}

export interface FoundStretch {
  activity_id: string;
  name: string;
  date: string;
  /** The run's own km. */
  from_km: number;
  to_km: number;
  length_m: number;
  /** Loaded runs covering it ({@link coveringRuns}). */
  runs: number;
  start: LatLng;
  end: LatLng;
  track: RouteTrack;
}

/** Whether FOUND_OVERLAP of a track's samples follow one of `others`. */
function repeats(track: RouteTrack, others: RouteTrack[]): boolean {
  if (others.length === 0) return false;
  const sets = lineFollowers(others)(track, 1);
  return (
    sets.length > 0 &&
    sets.filter((s) => s.size > 0).length >= FOUND_OVERLAP * sets.length
  );
}

/**
 * Stretches run KNOWN_RUNS or more times and not saved: per loaded run,
 * newest first, its known stretches ({@link knownStretches}) cut where it
 * runs a saved corridor; a closed loop (a past-run candidate already, and a
 * poor via end to end) or one that repeats a kept stretch is dropped, so a
 * line comes from its newest run once. Those within FOUND_NEAR_M of `near`,
 * most runs first, then longest, at most MAX_FOUND.
 */
export function foundStretches(
  runs: RunStart[],
  saved: RouteTrack[],
  near: LatLng,
): FoundStretch[] {
  if (runs.length < KNOWN_RUNS) return [];
  const known = knownSamples(runs);
  const followers = lineFollowers(runs.map((r) => r.track));
  const onSaved = lineFollowers(saved);
  const kept: FoundStretch[] = [];
  const newest = [...runs].sort((a, b) => b.date.localeCompare(a.date));
  for (const run of newest) {
    const savedAt = onSaved(run.track, 1);
    const flags = known(run.track).map((k, i) => k && !savedAt[i]?.size);
    for (const [from_m, to_m] of knownStretches(flags)) {
      const track = sliceTrack(run.track, from_m, to_m);
      if (
        isLoop(track) ||
        repeats(
          track,
          kept.map((k) => k.track),
        )
      )
        continue;
      kept.push({
        activity_id: run.id,
        name: run.name,
        date: run.date,
        from_km: Math.round(from_m / 10) / 100,
        to_km: Math.round(to_m / 10) / 100,
        length_m: Math.round(trackLength(track)),
        runs: coveringRuns(track, followers).length,
        start: track.coordinates[0]!,
        end: track.coordinates.at(-1)!,
        track,
      });
    }
  }
  return kept
    .filter((k) =>
      k.track.coordinates.some((p) => haversineMeters(p, near) <= FOUND_NEAR_M),
    )
    .sort((a, b) => b.runs - a.runs || b.length_m - a.length_m)
    .slice(0, MAX_FOUND);
}

/** A corridor as a via: its track in the direction run, and its ends. */
export interface CorridorLeg {
  track: RouteTrack;
  entry: LatLng;
  exit: LatLng;
}

export const MAX_DIRECTION_TRIES = 4;

/**
 * Directions to try for the vias, per combination whether each corridor is
 * run reversed: cheapest straight-line joins first (a tie keeps stored on the
 * earliest via that differs), a one-way corridor stored only. A straight line
 * cannot see water or a dead end, so the engine builds several and the score
 * chooses.
 */
export function directionCombos(
  start: LatLng,
  items: Array<LatLng | { track: RouteTrack; one_way: boolean }>,
  end: LatLng | null,
  max = MAX_DIRECTION_TRIES,
): boolean[][] {
  const corridors = items.flatMap((item, i) =>
    Array.isArray(item) ? [] : [i],
  );
  const combos: Array<{ reversed: boolean[]; cost: number }> = [];
  for (let mask = 0; mask < 2 ** corridors.length; mask++) {
    const reversed = items.map(() => false);
    corridors.forEach((index, k) => {
      reversed[index] = Boolean(mask & (1 << (corridors.length - 1 - k)));
    });
    if (
      items.some(
        (item, i) => reversed[i] && !Array.isArray(item) && item.one_way,
      )
    )
      continue;
    let cost = 0;
    let at = start;
    items.forEach((item, i) => {
      if (Array.isArray(item)) {
        cost += haversineMeters(at, item);
        at = item;
        return;
      }
      const a = item.track.coordinates[0]!;
      const b = item.track.coordinates.at(-1)!;
      const [entry, exit] = reversed[i] ? [b, a] : [a, b];
      cost += haversineMeters(at, entry);
      at = exit;
    });
    if (end) cost += haversineMeters(at, end);
    combos.push({ reversed, cost });
  }
  // sort is stable, so a tie keeps the smaller mask.
  return combos
    .sort((x, y) => x.cost - y.cost)
    .slice(0, max)
    .map((c) => c.reversed);
}

/** One time a track runs a corridor from end to end. */
export interface CorridorPass {
  /** Along the track. */
  from_m: number;
  to_m: number;
  /** Run against the corridor's stored direction. */
  reversed: boolean;
  /** How far inside the corridor's line the pass starts, and stops short of its end. */
  late_m: number;
  short_m: number;
}

/** Two visits to a corridor's end are apart when the track goes this much further off between them. */
const APPROACH_RISE_M = 5;
/** How often {@link staysOn} looks, and how many looks off the line in a row end a pass. */
const ON_LINE_STEP_M = 20;
const OFF_LINE_LOOKS = 3;
/** Share of the corridor two passes may overlap by where they meet (a lap's end and the next one's start). */
const PASS_OVERLAP = 0.1;

/** Every spot where a track comes nearest `point` and goes away again, within reach of it ({@link nearVia}). `passes` gives one per visit, which loses a turn just past a corridor's end. */
function approaches(
  track: RouteTrack,
  point: LatLng,
): Array<{ at_m: number; offset_m: number }> {
  const { coordinates, distance } = track;
  const out: Array<{ at_m: number; offset_m: number }> = [];
  /** The nearest sample since the track last went away; -1 while it goes. */
  let low = -1;
  let low_m = 0;
  /** The furthest it went since; endless out of reach, so any sample in reach starts a visit. */
  let high_m = Number.POSITIVE_INFINITY;
  const close = () => {
    if (low < 0) return;
    // To the next sample either side that is not the same stop, so the spot can lie on the line between them.
    let first = low;
    let last = low;
    while (first > 0 && distance[low]! - distance[first]! < 1) first--;
    while (last + 1 < distance.length && distance[last]! - distance[low]! < 1)
      last++;
    const spot = nearestOnTrack(
      track,
      point,
      distance[first]!,
      distance[last]!,
    );
    out.push({ at_m: spot.distance_m, offset_m: spot.offset_m });
    low = -1;
  };
  for (let i = 0; i < coordinates.length; i++) {
    const p = coordinates[i]!;
    // 0.002 degrees of latitude is over 200 m: most points need no haversine.
    if (Math.abs(p[0] - point[0]) > 0.002 || !nearVia(p, point)) {
      close();
      high_m = Number.POSITIVE_INFINITY;
      continue;
    }
    const d = haversineMeters(p, point);
    if (low < 0 ? d < high_m - APPROACH_RISE_M : d < low_m) {
      low = i;
      low_m = d;
    } else if (low < 0) high_m = Math.max(high_m, d);
    else if (d > low_m + APPROACH_RISE_M) {
      close();
      high_m = d;
    }
  }
  close();
  return out;
}

/** Whether `part` keeps to `line` between `from_m` and `to_m` of it, and in its direction: `sameLine` looks at 10 points, so a side trip fits between them. */
function staysOn(
  part: RouteTrack,
  line: RouteTrack,
  from_m: number,
  to_m: number,
): boolean {
  const length = trackLength(part);
  const slack = 40 + 0.05 * trackLength(line);
  let off = 0;
  for (let s = 0; s <= length; s += ON_LINE_STEP_M) {
    const expected = from_m + (s / length) * (to_m - from_m);
    // Only the points there, or a long corridor is scanned whole at every look.
    const first = Math.max(
      0,
      indexAtDistance(line.distance, expected - slack) - 1,
    );
    const last = indexAtDistance(line.distance, expected + slack) + 1;
    const { offset_m } = nearestOnTrack(
      {
        coordinates: line.coordinates.slice(first, last),
        distance: line.distance.slice(first, last),
        altitude: [],
      },
      pointAtDistance(part, s).point,
    );
    off = offset_m > SAME_LINE_M ? off + 1 : 0;
    if (off === OFF_LINE_LOOKS) return false;
  }
  return true;
}

/** Every pass of `line` in its own direction, best first; two can be the same pass with other ends. */
function passesAlong(
  track: RouteTrack,
  line: RouteTrack,
): Array<Omit<CorridorPass, "reversed">> {
  const entries = approaches(track, line.coordinates[0]!);
  if (entries.length === 0) return [];
  const exits = approaches(track, line.coordinates.at(-1)!);
  const length = trackLength(line);
  const found: Array<{
    pass: Omit<CorridorPass, "reversed">;
    cost: number;
  }> = [];
  for (const into of entries)
    for (const out of exits) {
      const span = out.at_m - into.at_m;
      // sameLine's own length rule, before the slice.
      if (span <= 0 || Math.abs(span - length) > 0.1 * Math.max(span, length))
        continue;
      const part = sliceTrack(track, into.at_m, out.at_m);
      if (!sameLine(part, line)) continue;
      const half = length / 2;
      const from = nearestOnTrack(line, part.coordinates[0]!, 0, half);
      const to = nearestOnTrack(line, part.coordinates.at(-1)!, half, length);
      if (!staysOn(part, line, from.distance_m, to.distance_m)) continue;
      found.push({
        pass: {
          from_m: into.at_m,
          to_m: out.at_m,
          late_m: from.distance_m,
          short_m: length - to.distance_m,
        },
        // The ends nearest the corridor's, and of those the shortest way between.
        cost: 2 * (into.offset_m + out.offset_m) + span,
      });
    }
  return found.sort((a, b) => a.cost - b.cost).map((f) => f.pass);
}

/**
 * Every time a track runs the corridor's line from end to end, in either
 * direction, in the track's order: it comes within reach of one end, then the
 * other, and keeps to the line between (sameLine, 30 m, and
 * {@link staysOn}). Laps and there-and-back give one each. A line that is the
 * same both ways (an out-and-back) counts as its stored direction.
 */
export function corridorPasses(
  track: RouteTrack,
  line: RouteTrack,
): CorridorPass[] {
  const taken: CorridorPass[] = [];
  const allowed = PASS_OVERLAP * trackLength(line);
  for (const reversed of [false, true])
    for (const pass of passesAlong(track, reversed ? reverseTrack(line) : line))
      if (
        taken.every(
          (t) =>
            Math.min(t.to_m, pass.to_m) - Math.max(t.from_m, pass.from_m) <=
            allowed,
        )
      )
        taken.push({ ...pass, reversed });
  return taken.sort((a, b) => a.from_m - b.from_m);
}

/** Whether a track runs the corridor in the leg's direction ({@link corridorPasses}' rule). */
export function followsCorridor(track: RouteTrack, leg: CorridorLeg): boolean {
  return passesAlong(track, leg.track).length > 0;
}

export const MAX_THROUGH = 10;

export interface RunThrough {
  activity_id: string;
  name: string;
  date: string;
  from_km: number;
  to_km: number | null;
}

/** Recent runs through one place, or through two (the shortest part between them), newest first. */
export function runsThrough(runs: RunStart[], places: Via[]): RunThrough[] {
  const km = (m: number) => Math.round(m / 10) / 100;
  const out: RunThrough[] = [];
  for (const run of [...runs].sort((a, b) => b.date.localeCompare(a.date))) {
    if (out.length >= MAX_THROUGH) break;
    const ids = { activity_id: run.id, name: run.name, date: run.date };
    if (places.length === 1) {
      const first = passes(run.track, places[0]!)[0];
      if (first !== undefined)
        out.push({ ...ids, from_km: km(first), to_km: null });
      continue;
    }
    const section = legSection(run, places[0]!, places[1]!);
    if (section)
      out.push({
        ...ids,
        from_km: km(section.from_m),
        to_km: km(section.to_m),
      });
  }
  return out;
}
