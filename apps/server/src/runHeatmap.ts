/**
 * The run heatmap (view-run-heatmap): every run of a range as shared pieces
 * of line, each with its distinct runs. The one home of that aggregate, its
 * numbers and its payload; the card (`packages/route-map`) and the still
 * picture (`staticMap.ts`) only draw it.
 *
 * Pieces, not a grid: GPS noise puts one street in two rows of cells, which
 * splits its count and overstates the distinct km (docs/api-notes.md).
 */
import {
  type HeatBounds,
  heatStep,
  packHeatLine,
  type RunHeatmapData,
} from "@intervals-mcp/data";
import { type z } from "zod";
import { coveringRuns, followsMost } from "./corridors";
import { haversineMeters, type LatLng, type RouteTrack } from "./mapAnchors";
import { placeNear } from "./osmIndex";
import { NO_PROGRESS, type ReportProgress } from "./progress";
import { versionTrack } from "./routeBuilder";
import { eastNorth, moveBy } from "./routeCandidates";
import { pointAtDistance, simplifyTrack, trackLength } from "./routeGeometry";
import {
  KNOWN_STEP_M,
  LineGrid,
  type LineSample,
  lineFollowers,
  lineSamples,
} from "./routeScore";
import { latestVersion, listCorridors, type StoredRoute } from "./routeStore";
import {
  loadRunsBetween,
  MAX_HISTORY_RUNS,
  type RunStart,
  type RunsBetween,
} from "./startClusters";
import { type RunHeatmapOutputSchema } from "./tools/outputs";

/** Runs that start this far from all others get their own flat frame. */
const REGION_M = 100_000;
/** Samples back along a run that are still the same pass of a line, not a lap. */
const SAME_PASS = 5;
/** A new line shorter than this many samples is GPS noise beside a known one. */
const MIN_LINE = 3;
/** A stretch of another step shorter than this many samples joins its neighbour. */
const MIN_STEP = 5;
/** A run is on a piece when it follows this share of it. */
const ON_PIECE = 0.5;
/** Runs matched before other work gets a turn. */
const RUNS_AT_ONCE = 25;

/** The most characters of JSON the app is sent, and how the lines get under it. */
export const HEATMAP_MAX_CHARS = 250_000;
const TOLERANCE_M = 5;
const COARSE_TOLERANCE_M = 8;

/** The side of the opening area: {@link FOCUS_CELLS} cells of 1 km. */
const FOCUS_CELL_M = 1000;
const FOCUS_CELLS = 6;
const FOCUS_BEFORE = 2;

const MAX_PLACES = 5;
const PLACE_MIN_M = 200;
const PLACE_APART_M = 1000;

export interface HeatPiece {
  /** Indices of the runs on it, newest first. */
  runs: number[];
  track: RouteTrack;
}

export interface Heat {
  pieces: HeatPiece[];
  distinct_m: number;
}

/**
 * Runs (their indices, newest first) that share a flat frame: each starts near
 * another of its group, so two runs of one street are never split by where the
 * group began.
 */
function regions(runs: RunStart[]): number[][] {
  let groups: Array<{ starts: LatLng[]; members: number[] }> = [];
  runs.forEach((run, i) => {
    const start = run.track.coordinates[0]!;
    const near = groups.filter((g) =>
      g.starts.some((s) => haversineMeters(s, start) <= REGION_M),
    );
    groups = groups.filter((g) => !near.includes(g));
    groups.push({
      starts: [...near.flatMap((g) => g.starts), start],
      members: [...near.flatMap((g) => g.members), i],
    });
  });
  return groups
    .map((g) => g.members.sort((a, b) => a - b))
    .sort((a, b) => a[0]! - b[0]!);
}

/** The parts of a run that no line in `kept` or an earlier lap of its own has, as [first, last] sample. */
function newParts(samples: LineSample[], kept: LineGrid): [number, number][] {
  const own = new LineGrid();
  const parts: [number, number][] = [];
  let first = -1;
  const close = (end: number) => {
    if (first >= 0 && end - first >= MIN_LINE) parts.push([first, end - 1]);
    first = -1;
  };
  samples.forEach((s, i) => {
    if (kept.some(s, () => true) || own.some(s, (at) => at < i - SAME_PASS)) {
      close(i);
      return;
    }
    own.add(s, i);
    if (first < 0) first = i;
  });
  close(samples.length);
  return parts;
}

/** [first, last] of each stretch on one step of the scale, short ones joined to a neighbour. */
function stepStretches(counts: number[]): [number, number][] {
  const out: Array<{ first: number; last: number; step: number }> = [];
  counts.forEach((count, i) => {
    const step = heatStep(count);
    const at = out.at(-1);
    if (at?.step === step) at.last = i;
    else out.push({ first: i, last: i, step });
  });
  const joined: typeof out = [];
  for (const s of out) {
    const before = joined.at(-1);
    const short = (x: typeof s) => x.last - x.first + 1 < MIN_STEP;
    if (before && (before.step === s.step || short(s))) before.last = s.last;
    else if (before && short(before)) {
      before.last = s.last;
      before.step = s.step;
    } else joined.push({ ...s });
  }
  return joined.map((s) => [s.first, s.last]);
}

/** The runs on at least half of the samples, newest first. */
function runsOn(sets: Set<number>[]): number[] {
  const counts = new Map<number, number>();
  for (const set of sets)
    for (const run of set) counts.set(run, (counts.get(run) ?? 0) + 1);
  return [...counts]
    .filter(([, n]) => n >= ON_PIECE * sets.length)
    .map(([run]) => run)
    .sort((a, b) => a - b);
}

/**
 * The lines of `runs` (newest first) and the distinct runs on each. A 10 m
 * sample on a line already kept (LineGrid's rule) counts there, whichever way
 * it is run; any other starts a new one. Then every kept line is cut where
 * its count changes step.
 */
export async function buildHeat(runs: RunStart[]): Promise<Heat> {
  const pieces: HeatPiece[] = [];
  let distinct_m = 0;
  let turns = 0;
  const breathe = async () => {
    turns += 1;
    if (turns % RUNS_AT_ONCE === 0)
      await new Promise((next) => setImmediate(next));
  };
  for (const members of regions(runs)) {
    const tracks = members.map((i) => runs[i]!.track);
    const origin = tracks[0]!.coordinates[0]!;
    const kept = new LineGrid();
    const lines: RouteTrack[] = [];
    for (const track of tracks) {
      await breathe();
      const samples = lineSamples(track, origin);
      for (const [first, last] of newParts(samples, kept)) {
        for (let i = first; i <= last; i++) kept.add(samples[i]!, 0);
        // From the sample before, so the line meets the one it leaves.
        const from = Math.max(0, first - 1);
        const at = Array.from({ length: last - from + 1 }, (_, i) => i);
        lines.push({
          coordinates: at.map(
            (i) => pointAtDistance(track, (from + i) * KNOWN_STEP_M).point,
          ),
          distance: at.map((i) => i * KNOWN_STEP_M),
          altitude: at.map(() => null),
        });
      }
    }
    const followers = lineFollowers(tracks);
    for (const line of lines) {
      await breathe();
      distinct_m += trackLength(line);
      const sets = followers(line);
      for (const [first, last] of stepStretches(sets.map((s) => s.size))) {
        // To the next piece's first sample, so there is no gap between them.
        const end = Math.min(last + 2, line.coordinates.length);
        pieces.push({
          runs: runsOn(sets.slice(first, last + 1)).map((i) => members[i]!),
          track: {
            coordinates: line.coordinates.slice(first, end),
            distance: line.distance.slice(first, end),
            altitude: line.altitude.slice(first, end),
          },
        });
      }
    }
  }
  return { pieces: pieces.filter((p) => p.runs.length > 0), distinct_m };
}

function boundsOf(points: LatLng[]): HeatBounds | null {
  if (points.length === 0) return null;
  let [south, west] = points[0]!;
  let [north, east] = points[0]!;
  for (const [lat, lng] of points) {
    south = Math.min(south, lat);
    north = Math.max(north, lat);
    west = Math.min(west, lng);
    east = Math.max(east, lng);
  }
  return [
    [west, south],
    [east, north],
  ];
}

/** The lines inside the 6 km square with the most running, as bounds. */
export function focusArea(pieces: HeatPiece[]): HeatBounds | null {
  const origin = pieces[0]?.track.coordinates[0];
  if (!origin) return null;
  // Rows of equal height, each with its own column width, so an area far from the first is still 1 km cells.
  const row = (p: LatLng) =>
    Math.floor(eastNorth([0, p[1]], p)[1] / FOCUS_CELL_M);
  const rowLat = (r: number) => moveBy([0, 0], 0, r * FOCUS_CELL_M)[0];
  const column = (p: LatLng, r: number) =>
    Math.floor(eastNorth([rowLat(r), 0], p)[0] / FOCUS_CELL_M);
  const cells = new Map<string, { row: number; at: LatLng; weight: number }>();
  for (const { runs, track } of pieces)
    for (const p of track.coordinates) {
      const r = row(p);
      const key = `${r},${column(p, r)}`;
      const cell = cells.get(key);
      if (cell) cell.weight += runs.length;
      else cells.set(key, { row: r, at: p, weight: runs.length });
    }
  let best: { row: number; column: number; weight: number } | null = null;
  for (const { row: r, at } of cells.values()) {
    const c = column(at, r);
    // The square around this cell, which is third from its south and west edges.
    let weight = 0;
    for (let i = -FOCUS_BEFORE; i < FOCUS_CELLS - FOCUS_BEFORE; i++) {
      const shift = column([rowLat(r + i), at[1]], r + i) - c;
      for (let j = -FOCUS_BEFORE; j < FOCUS_CELLS - FOCUS_BEFORE; j++)
        weight += cells.get(`${r + i},${c + shift + j}`)?.weight ?? 0;
    }
    if (!best || weight > best.weight) best = { row: r, column: c, weight };
  }
  const { row: r, column: c } = best!;
  const corner = moveBy(
    [rowLat(r), 0],
    (c - FOCUS_BEFORE) * FOCUS_CELL_M,
    -FOCUS_BEFORE * FOCUS_CELL_M,
  );
  const far = moveBy(
    corner,
    FOCUS_CELLS * FOCUS_CELL_M,
    FOCUS_CELLS * FOCUS_CELL_M,
  );
  return boundsOf(
    pieces
      .flatMap((p) => p.track.coordinates)
      .filter(
        ([lat, lng]) =>
          lat >= corner[0] &&
          lat <= far[0] &&
          lng >= corner[1] &&
          lng <= far[1],
      ),
  );
}

const round3 = (v: number) => Math.round(v * 1e3) / 1e3;

/** The pieces with the most runs, a kilometre or more apart, named where the OpenStreetMap index can. */
function mostRunPlaces(pieces: HeatPiece[], runs: RunStart[]) {
  const long = pieces
    .filter((p) => p.runs.length > 1 && trackLength(p.track) >= PLACE_MIN_M)
    .sort(
      (a, b) =>
        b.runs.length - a.runs.length ||
        trackLength(b.track) - trackLength(a.track),
    );
  const out: Array<RunHeatmapData["places"][number] & { at: LatLng }> = [];
  for (const { runs: on, track } of long) {
    if (out.length === MAX_PLACES) break;
    const at = pointAtDistance(track, trackLength(track) / 2).point;
    if (out.some((p) => haversineMeters(p.at, at) < PLACE_APART_M)) continue;
    const name = placeNear(at);
    if (name !== null && out.some((p) => p.name === name)) continue;
    out.push({
      at,
      name,
      lat: round3(at[0]),
      lng: round3(at[1]),
      runs: on.length,
      latest: runs[on[0]!]!.date,
    });
  }
  return out.map(({ at: _, ...place }) => place);
}

/** The lines simplified and packed, without those of fewer than `min_runs`. */
function packLines(
  pieces: HeatPiece[],
  runs: RunStart[],
  tolerance_m: number,
  min_runs: number,
): Pick<RunHeatmapData, "lines" | "latest" | "min_runs"> {
  const latest: RunHeatmapData["latest"] = [];
  const places = new Map<number, number>();
  const lines = pieces
    .filter((p) => p.runs.length >= min_runs)
    // Busiest last, so it is drawn on top.
    .sort((a, b) => a.runs.length - b.runs.length)
    .map((piece) => {
      const run = piece.runs[0]!;
      let at = places.get(run);
      if (at === undefined) {
        at = latest.length;
        places.set(run, at);
        latest.push({ date: runs[run]!.date, name: runs[run]!.name });
      }
      return packHeatLine({
        runs: piece.runs.length,
        latest: at,
        path: simplifyTrack(piece.track, tolerance_m).coordinates,
      });
    });
  return { lines, latest, min_runs };
}

/**
 * `data` with its lines, under `max` characters of JSON: at 5 m, else at 8 m,
 * else without the lines of the fewest runs, one count at a time.
 */
export function fitLines(
  data: RunHeatmapData,
  pieces: HeatPiece[],
  runs: RunStart[],
  max = HEATMAP_MAX_CHARS,
): RunHeatmapData {
  const at = (tolerance_m: number, min_runs: number): RunHeatmapData => ({
    ...data,
    ...packLines(pieces, runs, tolerance_m, min_runs),
  });
  const fits = (d: RunHeatmapData) => JSON.stringify(d).length <= max;
  let fitted = at(TOLERANCE_M, 1);
  if (fits(fitted)) return fitted;
  fitted = at(COARSE_TOLERANCE_M, 1);
  for (let min = 2; !fits(fitted) && fitted.lines.length > 0; min++)
    fitted = at(COARSE_TOLERANCE_M, min);
  if (fitted.min_runs === 1) return fitted;
  const warning =
    fitted.min_runs === 2
      ? "Lines run only once are left off the map to keep it small; the distances still count them."
      : `Lines run fewer than ${fitted.min_runs} times are left off the map to keep it small; the distances still count them.`;
  return { ...fitted, warnings: [...fitted.warnings, warning] };
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** Says that the map is not the whole range, and what to do about it; null when it is whole. */
function partialNote({ runs, waiting, index }: RunsBetween): string | null {
  if (waiting === 0) return null;
  const missing = `${count(waiting, "older outdoor run")} in this range ${waiting === 1 ? "is" : "are"} not on the map`;
  switch (index) {
    case "off":
      return `This is not the whole range: ${missing}. The server reads only the newest ${MAX_HISTORY_RUNS} runs without a track history, so the map starts at ${runs.at(-1)?.date ?? "none"}. Set TRACK_INDEX=on on the server to keep the track of every outdoor run and map them all.`;
    case "failed":
      return `This is not the whole range: ${missing}, because the server cannot read or write its track history. Its log says why.`;
    default:
      return `This is not the whole range yet: ${missing}, because the server is still filling its track history. Ask again later for a fuller map.`;
  }
}

export interface HeatmapArgs {
  oldest: string;
  newest: string;
  activityType?: string;
}

export interface LoadedHeatmap {
  data: RunHeatmapData;
  /** What the model gets: the numbers, never the lines. */
  structured: z.infer<typeof RunHeatmapOutputSchema>;
}

export async function loadRunHeatmap(
  apiKey: string,
  args: HeatmapArgs,
  progress: ReportProgress = NO_PROGRESS,
): Promise<LoadedHeatmap> {
  const { oldest, newest, activityType } = args;
  const loaded = await loadRunsBetween(
    apiKey,
    { oldest, newest },
    activityType,
    progress,
  );
  const { runs } = loaded;
  progress("Finding the lines the runs share");
  const { pieces, distinct_m } = await buildHeat(runs);
  const saved = await savedCorridors(runs);
  const note = partialNote(loaded);
  const summary = {
    oldest,
    newest,
    runs: runs.length,
    from: runs.at(-1)?.date ?? null,
    no_gps: loaded.no_gps,
    not_drawn: loaded.waiting,
    places: mostRunPlaces(pieces, runs),
  };
  const data = fitLines(
    {
      source: "heatmap",
      ...summary,
      total_m: Math.round(runs.reduce((sum, r) => sum + r.distance_m, 0)),
      distinct_m: Math.round(distinct_m),
      min_runs: 1,
      latest: [],
      lines: [],
      focus: focusArea(pieces),
      bounds: boundsOf(pieces.flatMap((p) => p.track.coordinates)),
      corridors: saved.map(({ route, track, runs: on }) => ({
        name: route.name,
        runs: on,
        path: simplifyTrack(track, TOLERANCE_M).coordinates.map(
          ([lat, lng]): LatLng => [round5(lat), round5(lng)],
        ),
      })),
      warnings: note ? [note] : [],
    },
    pieces,
    runs,
  );
  return {
    data,
    structured: {
      ...summary,
      activity_type: activityType ?? null,
      total_km: Math.round(data.total_m / 100) / 10,
      distinct_km: Math.round(data.distinct_m / 100) / 10,
      corridors: saved.map(({ route, runs: on }) => ({
        route_id: route.route_id,
        name: route.name,
        runs: on,
      })),
      warnings: data.warnings,
    },
  };
}

const round5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** The saved corridors and how many of `runs` cover each, as list-corridors counts them, most runs first. */
async function savedCorridors(
  runs: RunStart[],
): Promise<Array<{ route: StoredRoute; track: RouteTrack; runs: number }>> {
  const routes = await listCorridors();
  if (routes.length === 0) return [];
  const followers = lineFollowers(runs.map((r) => r.track));
  return routes
    .map((route) => {
      const track = versionTrack(route, latestVersion(route));
      return { route, track, runs: coveringRuns(track, followers).length };
    })
    .sort((a, b) => b.runs - a.runs);
}

/** The view's text: the numbers and the places, never the lines. */
export function heatmapLines({ structured: s }: LoadedHeatmap): string[] {
  const type = s.activity_type ? ` (${s.activity_type} only)` : "";
  const lines = [
    s.runs === 0
      ? `No run with an outdoor GPS track from ${s.oldest} to ${s.newest}${type}.`
      : `${count(s.runs, "run")} on the map, ${s.from} to ${s.newest}${type}: ${s.total_km} km in all, on ${s.distinct_km} km of different lines.`,
  ];
  if (s.no_gps > 0)
    lines.push(
      `${count(s.no_gps, "run")} without an outdoor GPS track ${s.no_gps === 1 ? "is" : "are"} left out.`,
    );
  if (s.places.length > 0) {
    lines.push("Most-run places:");
    s.places.forEach((p, i) => {
      lines.push(
        `${i + 1}. ${p.name ? `${p.name} (near ${p.lat},${p.lng})` : `Near ${p.lat},${p.lng}`}: ${p.runs} runs, latest ${p.latest}`,
      );
    });
  }
  if (s.corridors.length > 0) {
    lines.push("Saved corridors:");
    for (const c of s.corridors)
      lines.push(
        `${c.name} (${c.route_id}): ${count(c.runs, "run")} ${followsMost(c.runs)} of it`,
      );
  }
  for (const warning of s.warnings) lines.push(`Warning: ${warning}`);
  return lines;
}
