/**
 * The running score of a route suggestion: 0-100 from off-road paths, known
 * lines, crossings, main roads, backtracking, green and fit to the plan (and,
 * with prefer waterfront, the water's edge), less 10 for a past run repeated
 * within a week. The one home of the weights, of known lines and of the
 * per-route notes. Pure; the engine
 * (routeSuggestions.ts) applies it to every candidate. docs/tools.md,
 * suggest-run-route.
 */
import { type LatLng, type RouteTrack } from "./mapAnchors";
import {
  eastNorth,
  RECENT_REPEAT_DAYS,
  type RouteCandidate,
  type RouteShape,
  type Terrain,
  type TerrainBands,
  terrainFits,
} from "./routeCandidates";
import { findSpurs, pointAtDistance, trackLength } from "./routeGeometry";
import { type RunStart } from "./startClusters";
import { daysBetween } from "./utils/localDate";

/** The most each factor gives; they add up to 100. waterfront scores only with prefer waterfront. */
export const SCORE_WEIGHTS = {
  paths: 25,
  known_lines: 20,
  crossings: 15,
  main_roads: 15,
  backtracking: 10,
  green: 10,
  fit: 5,
  waterfront: 0,
} as const;
/**
 * With prefer waterfront: the share within 50 m of the water's edge takes
 * points from paths, known lines, main roads and backtracking (a loop to the
 * water and back may share its street), and green counts parks only.
 */
export const WATERFRONT_WEIGHTS: Record<ScoreFactor, number> = {
  paths: 15,
  known_lines: 15,
  crossings: 15,
  main_roads: 10,
  backtracking: 5,
  green: 5,
  fit: 5,
  waterfront: 30,
};
/** What a suggestion may prefer beyond the usual score. */
export type Prefer = "waterfront";

const weightsFor = (prefer?: Prefer | null): Record<ScoreFactor, number> =>
  prefer === "waterfront" ? WATERFRONT_WEIGHTS : SCORE_WEIGHTS;
/** Taken off a past run done within RECENT_REPEAT_DAYS. */
export const RECENT_PENALTY = 10;
/** Weighted stops per km (a signal counts twice) that cost every crossing point. */
const CROSSINGS_CAP = 8;
/** Share of the route on main roads that costs every main-road point. */
const MAIN_ROAD_CAP = 0.25;
/** Retraced km that cost every backtracking point. */
const RETRACED_CAP_KM = 2;
/** Distance miss, as a share of the target, that costs every fit point. */
const FIT_CAP = 0.25;
/** A factor that lost less than this is left out of the text's "lost" list. */
const LOSS_SHOWN = 2;
const LOSSES_SHOWN = 3;

export type ScoreFactor = keyof typeof SCORE_WEIGHTS;
/** Scaled points per factor (null: not measured), plus recency (0 or -10). */
export type ScoreBreakdown = Record<ScoreFactor, number | null> & {
  recency: number;
};

export interface ScoreContext {
  target_m: number;
  terrain: Terrain;
  /** The asked shape: an out-and-back request goes back by design. */
  shape: RouteShape;
  bands: TerrainBands;
  today: string;
  prefer?: Prefer | null;
}

const LABELS: Record<ScoreFactor | "recency", string> = {
  paths: "paths",
  known_lines: "known lines",
  crossings: "crossings",
  main_roads: "main roads",
  backtracking: "backtracking",
  green: "green",
  fit: "fit",
  waterfront: "waterfront",
  recency: "recent run",
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const round1 = (v: number) => Math.round(v * 10) / 10;
const FACTORS = Object.keys(SCORE_WEIGHTS) as ScoreFactor[];

/** Each factor's share (0-1) of its points; null when its measure is unknown. */
function shares(
  c: RouteCandidate,
  known_share: number | null,
  retraced_m: number,
  ctx: ScoreContext,
): Record<ScoreFactor, number | null> {
  const km = c.distance_m / 1000;
  const fits = terrainFits(ctx.terrain, c.climb_m, c.distance_m, ctx.bands);
  const distanceFit =
    ctx.target_m > 0
      ? clamp01(
          1 - Math.abs(c.distance_m - ctx.target_m) / (FIT_CAP * ctx.target_m),
        )
      : 1;
  return {
    paths: c.path_share === null ? null : clamp01(c.path_share),
    known_lines: known_share === null ? null : clamp01(known_share),
    // crossings_per_km already counts signalised stops; adding signals counts each twice.
    crossings:
      c.crossings_per_km === null
        ? null
        : clamp01(
            1 - (c.crossings_per_km + (c.signals_per_km ?? 0)) / CROSSINGS_CAP,
          ),
    main_roads:
      c.main_road_km == null || km <= 0
        ? null
        : clamp01(1 - c.main_road_km / km / MAIN_ROAD_CAP),
    backtracking:
      ctx.shape === "out-and-back" || c.shape === "out-and-back"
        ? 1
        : clamp01(1 - retraced_m / 1000 / RETRACED_CAP_KM),
    // With prefer waterfront the water has its own factor, so green is parks alone.
    green:
      ctx.prefer === "waterfront"
        ? c.park_share == null
          ? null
          : clamp01(c.park_share)
        : c.green_share == null
          ? null
          : clamp01(c.green_share),
    fit: distanceFit * (fits ? 1 : 0.5),
    waterfront:
      ctx.prefer !== "waterfront" || c.waterfront_share == null
        ? null
        : clamp01(c.waterfront_share),
  };
}

/**
 * The score (0-100) and its breakdown. A factor the OSM index could not
 * measure is left out and the rest are scaled to 100, so a route outside the
 * index still scores out of 100; recency is never scaled.
 */
export function scoreRoute(
  c: RouteCandidate,
  known_share: number | null,
  retraced_m: number,
  ctx: ScoreContext,
): { score: number; breakdown: ScoreBreakdown } {
  const s = shares(c, known_share, retraced_m, ctx);
  const weights = weightsFor(ctx.prefer);
  const possible = FACTORS.reduce(
    (sum, f) => sum + (s[f] === null ? 0 : weights[f]),
    0,
  );
  const scale = 100 / possible;
  const recent =
    c.kind === "past" &&
    c.date !== null &&
    daysBetween(c.date, ctx.today) <= RECENT_REPEAT_DAYS;
  const breakdown = {
    recency: recent ? -RECENT_PENALTY : 0,
  } as ScoreBreakdown;
  let total = breakdown.recency;
  for (const f of FACTORS) {
    const share = s[f];
    if (share === null) {
      breakdown[f] = null;
      continue;
    }
    const points = share * weights[f] * scale;
    breakdown[f] = round1(points);
    total += points;
  }
  return { score: Math.max(0, Math.round(total)), breakdown };
}

/** What cost a route the most: factors that lost at least LOSS_SHOWN points against their scaled maximum, biggest first. */
export function scoreLosses(
  breakdown: ScoreBreakdown,
  prefer?: Prefer | null,
): Array<{ label: string; points: number }> {
  const weights = weightsFor(prefer);
  const possible = FACTORS.reduce(
    (sum, f) => sum + (breakdown[f] === null ? 0 : weights[f]),
    0,
  );
  const scale = 100 / possible;
  const losses = FACTORS.flatMap((f) => {
    const points = breakdown[f];
    return points === null
      ? []
      : [
          {
            label: LABELS[f],
            points: round1(weights[f] * scale - points),
          },
        ];
  });
  if (breakdown.recency < 0)
    losses.push({ label: LABELS.recency, points: -breakdown.recency });
  return losses
    .filter((l) => l.points >= LOSS_SHOWN)
    .sort((a, b) => b.points - a.points)
    .slice(0, LOSSES_SHOWN);
}

/** A line followed by at least this many distinct runs is known. */
export const KNOWN_RUNS = 3;
/** A run's sample this close (and heading the same line) follows it. */
export const KNOWN_MATCH_M = 20;
export const KNOWN_STEP_M = 10;
/** Headings within 30 degrees, either way. */
const KNOWN_HEADING_COS = Math.cos(Math.PI / 6);

/** A point of a line and its unit heading, in metres east and north of an origin. */
export interface LineSample {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

/** 10 m samples with unit headings, in metres east and north of `origin`. */
export function lineSamples(track: RouteTrack, origin: LatLng): LineSample[] {
  const n = Math.floor(trackLength(track) / KNOWN_STEP_M);
  if (n < 1) return [];
  const xy = Array.from({ length: n + 1 }, (_, i) =>
    eastNorth(origin, pointAtDistance(track, i * KNOWN_STEP_M).point),
  );
  return xy.map(([x, y], i) => {
    const [ax, ay] = xy[Math.max(0, i - 1)]!;
    const [bx, by] = xy[Math.min(n, i + 1)]!;
    const len = Math.hypot(bx - ax, by - ay) || 1;
    return { x, y, dx: (bx - ax) / len, dy: (by - ay) / len };
  });
}

/** Samples of a track: (length / 10 m) + 1, none under 10 m. */
const sampleCount = (track: RouteTrack) => {
  const n = Math.floor(trackLength(track) / KNOWN_STEP_M);
  return n < 1 ? 0 : n + 1;
};

/** Samples of one origin, each with a tag, found by the one rule for "on the same line": within KNOWN_MATCH_M, heading within 30 degrees either way. */
export class LineGrid {
  private readonly cells = new Map<
    string,
    Array<{ sample: LineSample; tag: number }>
  >();

  private static cell(v: number): number {
    return Math.floor(v / KNOWN_MATCH_M);
  }

  add(sample: LineSample, tag: number): void {
    const key = `${LineGrid.cell(sample.x)},${LineGrid.cell(sample.y)}`;
    const list = this.cells.get(key);
    if (list) list.push({ sample, tag });
    else this.cells.set(key, [{ sample, tag }]);
  }

  /** Whether `test` holds for the tag of a sample on the same line as `s`; it stops at the first. */
  some(s: LineSample, test: (tag: number) => boolean): boolean {
    const cx = LineGrid.cell(s.x);
    const cy = LineGrid.cell(s.y);
    for (let i = cx - 1; i <= cx + 1; i++)
      for (let j = cy - 1; j <= cy + 1; j++)
        for (const { sample: o, tag } of this.cells.get(`${i},${j}`) ?? [])
          if (
            Math.hypot(o.x - s.x, o.y - s.y) <= KNOWN_MATCH_M &&
            Math.abs(o.dx * s.dx + o.dy * s.dy) >= KNOWN_HEADING_COS &&
            test(tag)
          )
            return true;
    return false;
  }
}

/**
 * A line index over `tracks`, built once: for each 10 m sample of a track,
 * the indices of `tracks` with a sample within KNOWN_MATCH_M heading within
 * 30 degrees either way (a line run the other way is the same line; the
 * heading keeps a road from matching a crossing street). `cap` stops
 * counting a sample's followers at that many.
 */
export function lineFollowers(
  tracks: RouteTrack[],
): (track: RouteTrack, cap?: number) => Set<number>[] {
  const origin = tracks[0]?.coordinates[0];
  if (!origin)
    return (track) =>
      Array.from({ length: sampleCount(track) }, () => new Set<number>());
  const grid = new LineGrid();
  tracks.forEach((t, r) => {
    for (const s of lineSamples(t, origin)) grid.add(s, r);
  });
  return (track, cap = Number.POSITIVE_INFINITY) =>
    lineSamples(track, origin).map((s) => {
      const seen = new Set<number>();
      grid.some(s, (run) => seen.add(run).size >= cap);
      return seen;
    });
}

/** Per 10 m sample of a track: whether KNOWN_RUNS distinct loaded runs follow it. */
export function knownSamples(
  runs: RunStart[],
): (track: RouteTrack) => boolean[] {
  const followers = lineFollowers(runs.map((r) => r.track));
  return (track) =>
    followers(track, KNOWN_RUNS).map((s) => s.size >= KNOWN_RUNS);
}

/** Known lines from the loaded runs, built once per call: a track's share (0-1) of known samples ({@link knownSamples}). */
export function knownLines(runs: RunStart[]): (track: RouteTrack) => number {
  if (runs.length < KNOWN_RUNS) return () => 0;
  const known = knownSamples(runs);
  return (track) => {
    const flags = known(track);
    return flags.length === 0 ? 0 : flags.filter(Boolean).length / flags.length;
  };
}

/** A line followed by at least this many distinct runs is one the athlete runs often: full known-line points. */
export const FREQUENT_RUNS = 6;

/** A track's share (0-1) on known lines and on frequent ones. */
export interface LineShares {
  /** On lines {@link KNOWN_RUNS} or more loaded runs follow, or on a saved corridor. */
  known: number;
  /** On lines {@link FREQUENT_RUNS} or more loaded runs follow, or on a saved corridor. */
  frequent: number;
}

/**
 * Known and frequent lines from the loaded runs and the saved corridors,
 * built once per call. A saved corridor is a line the athlete chose, so it
 * counts as frequent however few loaded runs follow it.
 */
export function lineShares(
  runs: RunStart[],
  corridors: RouteTrack[] = [],
): (track: RouteTrack) => LineShares {
  const byRuns =
    runs.length >= KNOWN_RUNS ? lineFollowers(runs.map((r) => r.track)) : null;
  const byCorridor = corridors.length > 0 ? lineFollowers(corridors) : null;
  return (track) => {
    const counts = byRuns?.(track, FREQUENT_RUNS).map((s) => s.size);
    const saved = byCorridor?.(track, 1).map((s) => s.size > 0);
    const n = counts?.length ?? saved?.length ?? 0;
    if (n === 0) return { known: 0, frequent: 0 };
    let known = 0;
    let frequent = 0;
    for (let i = 0; i < n; i++) {
      const runsHere = counts?.[i] ?? 0;
      const onCorridor = saved?.[i] ?? false;
      if (onCorridor || runsHere >= KNOWN_RUNS) known++;
      if (onCorridor || runsHere >= FREQUENT_RUNS) frequent++;
    }
    return { known: known / n, frequent: frequent / n };
  };
}

/** The known_lines factor's share: half for a known line, full for a frequent one. */
export const knownCredit = (s: LineShares) => (s.known + s.frequent) / 2;

const km1 = (m: number) => (m / 1000).toFixed(1);

/** Slack on a dead end's span (way in plus way back) for the turn itself. */
const DEAD_END_SLACK_M = 50;

/**
 * Notes on a route: each dead-end spur, where the return starts right after the
 * stretch. A shared start street or lollipop stick spans the whole loop and is
 * left to `retracedM`. None for an out-and-back, which goes back by design.
 */
export function routeNotes(track: RouteTrack, asked: RouteShape): string[] {
  if (asked === "out-and-back") return [];
  return findSpurs(track)
    .filter((s) => s.to_m - s.from_m <= 2 * s.length_m + DEAD_END_SLACK_M)
    .map(
      (s) =>
        `Goes back the way it came from km ${km1(s.from_m)}, ${Math.round(s.length_m)} m each way.`,
    );
}
