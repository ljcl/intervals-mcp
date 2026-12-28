/**
 * Efforts: each time a run covered a saved corridor from end to end, timed
 * like a private segment. The one home of the timing, of which efforts can be
 * ranked and of when two are too close to separate (docs/api-notes.md,
 * "Corridor timing"). `corridorPasses` (corridors.ts) finds the passes. Pure.
 */

import { speedEfficiencyFactor } from "./aerobicAnalysis";
import { type CorridorPass, corridorPasses } from "./corridors";
import { round } from "./formatters";
import { type GapModel } from "./hillAnalysis";
import { median } from "./intervalSimilarity";
import { indexAtDistance, type RouteTrack } from "./mapAnchors";
import { trackLength } from "./routeGeometry";
import { type RunStart } from "./startClusters";
import { isTimedTrack, type TimedTrack } from "./trackStore";
import { metersPerSecToPace } from "./utils/running";

/** On a shorter corridor the GPS error at the ends is too large a share of the time to rank. */
export const MIN_RANKED_M = 400;
/** Two efforts within the time to run this far are level: about two standard deviations of the difference that GPS error alone makes. */
export const LEVEL_M = 15;
/** A pass that starts or stops further inside the corridor than this ran less of it. */
export const MAX_INSIDE_M = 10;
/** A trend compares halves of at least 3 efforts each: a median of 2 is an average, which one odd effort moves. */
export const MIN_TREND_EFFORTS = 6;

export type EffortVerdict = "faster" | "slower" | "level";

/** One pass of a corridor, timed. */
export interface Effort {
  activity_id: string;
  name: string;
  date: string;
  /** The run's own km. */
  from_km: number;
  to_km: number;
  elapsed_s: number;
  /** Elapsed less the stops in the corridor. */
  moving_s: number;
  /** From the run's own recorded distance and moving time, as get-split-analysis. */
  pace_min_per_km: string | null;
  gap_min_per_km: string | null;
  /** The model behind the GAP: it follows the run's elevation source. */
  gap_model: GapModel | null;
  average_hr: number | null;
  /** m/min per beat, from GAP when there is one. */
  efficiency: number | null;
  efficiency_basis: "gap" | "pace" | null;
  temperature_c: number | null;
  /** 1 plus the efforts of its direction that were clearly faster, so level efforts share a rank; null when not ranked. */
  rank: number | null;
  /** Other ranked efforts of its direction too close to call. */
  level_with: number | null;
  /** Why there is no rank. */
  unranked: string | null;
  /** The ranked effort before it in the same direction. */
  previous: {
    activity_id: string;
    date: string;
    elapsed_s: number;
    /** This effort less that one; negative is faster. */
    change_s: number;
    verdict: EffortVerdict;
  } | null;
}

/** Every effort in one direction. The two directions are never compared. */
export interface DirectionEfforts {
  direction: "stored" | "reverse";
  total: number;
  ranked: number;
  best: Effort | null;
  latest: Effort | null;
  trend: {
    recent_efforts: number;
    /** Elapsed; the verdict compares the moving medians. */
    recent_median_s: number;
    recent_median_moving_s: number;
    earlier_efforts: number;
    earlier_median_s: number;
    earlier_median_moving_s: number;
    verdict: EffortVerdict;
  } | null;
  /** Newest first. */
  efforts: Effort[];
}

/** How time `a` compares with `b` over the same `length_m`. */
export function compareTimes(
  a: number,
  b: number,
  length_m: number,
): EffortVerdict {
  if (Math.abs(a - b) <= (LEVEL_M * Math.min(a, b)) / length_m) return "level";
  return a < b ? "faster" : "slower";
}

/** A place between two samples of a track: `i` and the share of the way to the next. */
interface Spot {
  i: number;
  t: number;
}

/**
 * Where a track crosses `distance_m`: leaving it at a pass' start, reaching it
 * at its end. So a stop at either end, also one that the recording only shows
 * as a time gap across the crossing, is outside the pass.
 */
function crossing(
  track: TimedTrack,
  distance_m: number,
  side: "start" | "end",
): Spot {
  const { distance, time, moving } = track;
  let next = indexAtDistance(distance, distance_m);
  if (side === "start")
    while (next < distance.length && distance[next]! <= distance_m) next++;
  if (next <= 0) return { i: 0, t: 0 };
  if (next >= distance.length) return { i: distance.length - 1, t: 0 };
  const i = next - 1;
  if (moving[next] === moving[i] && time[next]! > time[i]!)
    return side === "start" ? { i: next, t: 0 } : { i, t: 0 };
  const span = distance[next]! - distance[i]!;
  return { i, t: span > 0 ? (distance_m - distance[i]!) / span : 1 };
}

function valueAt(column: number[], { i, t }: Spot): number {
  const a = column[i]!;
  return t === 0 ? a : a + t * (column[i + 1]! - a);
}

/** Heart rate over the moving time between two spots; null when under half of it has one. */
function averageHr(track: TimedTrack, from: Spot, to: Spot): number | null {
  const { heartrate, moving } = track;
  if (!heartrate) return null;
  const start = valueAt(moving, from);
  const end = valueAt(moving, to);
  let beats = 0;
  let seconds = 0;
  for (let i = from.i; i <= to.i && i + 1 < moving.length; i++) {
    const hr = heartrate[i + 1];
    const dt = Math.min(end, moving[i + 1]!) - Math.max(start, moving[i]!);
    if (hr == null || dt <= 0) continue;
    beats += hr * dt;
    seconds += dt;
  }
  return seconds > 0 && seconds >= (end - start) / 2 ? beats / seconds : null;
}

/** Why a pass gets no rank, or null. */
function unrankedReason(pass: CorridorPass, length_m: number): string | null {
  if (length_m < MIN_RANKED_M) return `the corridor is under ${MIN_RANKED_M} m`;
  const parts: string[] = [];
  if (pass.late_m > MAX_INSIDE_M)
    parts.push(`starts ${Math.round(pass.late_m)} m inside the corridor`);
  if (pass.short_m > MAX_INSIDE_M)
    parts.push(`stops ${Math.round(pass.short_m)} m before its end`);
  return parts.length > 0 ? parts.join(" and ") : null;
}

function timeEffort(
  run: RunStart,
  track: TimedTrack,
  pass: CorridorPass,
  length_m: number,
): Effort {
  const from = crossing(track, pass.from_m, "start");
  const to = crossing(track, pass.to_m, "end");
  const between = (column: number[]) =>
    valueAt(column, to) - valueAt(column, from);
  const moving = between(track.moving);
  const gapSeconds = track.gap ? between(track.gap.seconds) : 0;
  const speed = moving > 0 ? (pass.to_m - pass.from_m) / moving : null;
  const pace = (mps: number | null) =>
    mps === null ? null : (metersPerSecToPace(mps)?.minPerKm ?? null);
  const gap =
    track.gap && gapSeconds > 0 ? between(track.gap.metres) / gapSeconds : null;
  const hr = averageHr(track, from, to);
  const basis = gap ?? speed;
  const km = (m: number) => round(m / 1000, 2);
  return {
    activity_id: run.id,
    name: run.name,
    date: run.date,
    from_km: km(pass.from_m),
    to_km: km(pass.to_m),
    elapsed_s: Math.round(between(track.time)),
    moving_s: Math.round(moving),
    pace_min_per_km: pace(speed),
    gap_min_per_km: pace(gap),
    gap_model: gap === null ? null : (track.gap?.model ?? null),
    average_hr: hr === null ? null : Math.round(hr),
    efficiency: basis && hr ? round(speedEfficiencyFactor(basis, hr), 3) : null,
    efficiency_basis: basis && hr ? (gap ? "gap" : "pace") : null,
    temperature_c: run.temperature_c ?? null,
    rank: null,
    level_with: null,
    unranked: unrankedReason(pass, length_m),
    previous: null,
  };
}

/** Whether the efforts' GAP comes from two models, so that it and the
 * efficiency made from it are not like for like. */
export function mixesGapModels(efforts: Effort[]): boolean {
  return new Set(efforts.flatMap((e) => e.gap_model ?? [])).size > 1;
}

/** A run's efforts on a corridor's line, in the run's order. None for a run without a clock. */
export function runEfforts(
  run: RunStart,
  line: RouteTrack,
): Array<{ effort: Effort; reversed: boolean }> {
  const { track } = run;
  if (!isTimedTrack(track)) return [];
  const length_m = trackLength(line);
  return corridorPasses(track, line).map((pass) => ({
    effort: timeEffort(run, track, pass, length_m),
    reversed: pass.reversed,
  }));
}

/** Ranks the efforts of one direction (oldest first), and finds the best, the latest and the trend. */
export function rankEfforts(
  oldestFirst: Effort[],
  direction: DirectionEfforts["direction"],
  length_m: number,
): DirectionEfforts {
  const ranked = oldestFirst.filter((e) => e.unranked === null);
  const verdicts = (e: Effort) =>
    ranked
      .filter((other) => other !== e)
      .map((other) => compareTimes(other.elapsed_s, e.elapsed_s, length_m));
  let before: Effort | null = null;
  const efforts = oldestFirst.map((e): Effort => {
    if (e.unranked !== null) return e;
    const others = verdicts(e);
    const previous = before;
    before = e;
    return {
      ...e,
      rank: 1 + others.filter((v) => v === "faster").length,
      level_with: others.filter((v) => v === "level").length,
      previous: previous && {
        activity_id: previous.activity_id,
        date: previous.date,
        elapsed_s: previous.elapsed_s,
        change_s: e.elapsed_s - previous.elapsed_s,
        verdict: compareTimes(e.elapsed_s, previous.elapsed_s, length_m),
      },
    };
  });
  const placed = efforts.filter((e) => e.rank !== null);
  return {
    direction,
    total: efforts.length,
    ranked: placed.length,
    // The earliest of equal times: the one that set it.
    best: placed.reduce<Effort | null>(
      (best, e) => (!best || e.elapsed_s < best.elapsed_s ? e : best),
      null,
    ),
    latest: placed.at(-1) ?? null,
    trend: trendOf(placed, length_m),
    efforts: efforts.reverse(),
  };
}

/**
 * The median moving time of the newer half against the older half, so a red
 * light is no trend. An effort with no moving time (a speed stream of zeros)
 * is left out; null under {@link MIN_TREND_EFFORTS}.
 */
function trendOf(
  ranked: Effort[],
  length_m: number,
): DirectionEfforts["trend"] {
  const moved = ranked.filter((e) => e.moving_s > 0);
  if (moved.length < MIN_TREND_EFFORTS) return null;
  const cut = Math.ceil(moved.length / 2);
  const earlier = moved.slice(0, cut);
  const recent = moved.slice(cut);
  const middle = (efforts: Effort[], key: "elapsed_s" | "moving_s") =>
    Math.round(median(efforts.map((e) => e[key])));
  const recent_median_moving_s = middle(recent, "moving_s");
  const earlier_median_moving_s = middle(earlier, "moving_s");
  return {
    recent_efforts: recent.length,
    recent_median_s: middle(recent, "elapsed_s"),
    recent_median_moving_s,
    earlier_efforts: earlier.length,
    earlier_median_s: middle(earlier, "elapsed_s"),
    earlier_median_moving_s,
    verdict: compareTimes(
      recent_median_moving_s,
      earlier_median_moving_s,
      length_m,
    ),
  };
}

/** Runs matched before other work gets a turn: a whole history takes a good part of a second. */
const RUNS_AT_ONCE = 50;

/** Every effort of `runs` (newest first) on a corridor's line, per direction that was run, the stored one first. */
export async function corridorHistory(
  runs: RunStart[],
  line: RouteTrack,
): Promise<DirectionEfforts[]> {
  const stored: Effort[] = [];
  const reverse: Effort[] = [];
  for (const [i, run] of [...runs].reverse().entries()) {
    if (i > 0 && i % RUNS_AT_ONCE === 0)
      await new Promise((next) => setImmediate(next));
    for (const { effort, reversed } of runEfforts(run, line))
      (reversed ? reverse : stored).push(effort);
  }
  const length_m = trackLength(line);
  return [
    rankEfforts(stored, "stored", length_m),
    rankEfforts(reverse, "reverse", length_m),
  ].filter((d) => d.total > 0);
}
