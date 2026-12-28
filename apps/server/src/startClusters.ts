/**
 * Where the athlete starts runs (route suggestions): recent GPS runs as
 * tracks, grouped by start point. The heaviest cluster is the usual start;
 * a cluster's runs are the past-run candidates from that start.
 */
import { buildActivityWeather } from "./activityWeather";
import { trackIndexEnabled } from "./config";
import { resolveElevation } from "./elevationSource";
import { type IntervalsActivity, listActivities } from "./intervalsClient";
import {
  IntervalsStreamsUnavailableError,
  type IntervalsStreamType,
  loadIntervalsStreams,
} from "./intervalsStreams";
import { haversineMeters, type LatLng, type RouteTrack } from "./mapAnchors";
import { NO_PROGRESS, type ReportProgress } from "./progress";
import {
  type IndexedRun,
  indexedTrack,
  isCurrent,
  readTrack,
  readTrackIndex,
  type TimedTrack,
  type TrackIndex,
  trackClimbOf,
  trackFromStreams,
  trackStoreFailed,
} from "./trackStore";
import { addDays, daysBetween } from "./utils/localDate";
import { isIndoor, PACE_ACTIVITY_TYPES } from "./utils/running";

export const CLUSTER_RADIUS_M = 300;
export const RECENCY_HALF_LIFE_DAYS = 60;
export const HISTORY_DAYS = 180;
export const MAX_HISTORY_RUNS = 40;

/** Outdoor run types with a start worth clustering (no VirtualRun); also the planned runs that get routes. */
export const OUTDOOR_RUN_TYPES = new Set(["Run", "TrailRun"]);

export interface RunStart {
  id: string;
  /** YYYY-MM-DD, local. */
  date: string;
  name: string;
  distance_m: number;
  /** Null when the activity has no recorded climb. */
  climb_m: number | null;
  /** °C, from the list row; set with a {@link TimedTrack}. */
  temperature_c?: number | null;
  /** A {@link TimedTrack} from an "all" read. */
  track: RouteTrack | TimedTrack;
}

/** The streams a {@link TimedTrack} is made from. velocity_smooth: `moving` then marks a stand at 1 Hz too, as for splits. */
export const TIMED_STREAM_TYPES: IntervalsStreamType[] = [
  "latlng",
  "distance",
  "altitude",
  "fixed_altitude",
  "velocity_smooth",
  "heartrate",
  "ga_velocity",
  "grade_smooth",
];

export interface StartCluster {
  /** The start of the cluster's newest run. */
  center: LatLng;
  /** Sum of each run's recency weight. */
  weight: number;
  /** Newest first. */
  runs: RunStart[];
}

/**
 * recent: at most {@link MAX_HISTORY_RUNS} runs of the last
 * {@link HISTORY_DAYS} days, which rules that count runs are tuned for. all:
 * those, plus every older run in the track index (`trackStore.ts`) when
 * TRACK_INDEX is on.
 */
export type HistoryWindow = "recent" | "all";

/** Set when `loadRunStarts` was asked for all runs and there is a track index, or one is being built. */
export interface FullHistory {
  /** The runs a "recent" read gives. */
  recent: RunStart[];
  /** Every run on or after this date is in `runs`; null without a run. */
  from: string | null;
  /** Older runs not in the index yet; null until the first listing is done. */
  waiting: number | null;
}

export interface LoadedRuns {
  /** Newest first. */
  runs: RunStart[];
  /** Recent runs without a GPS track. */
  skipped: number;
  history?: FullHistory;
}

/** An outdoor run with a distance: the only activities with a track worth reading (#517). */
export function isOutdoorRun(activity: IntervalsActivity): boolean {
  return (
    OUTDOOR_RUN_TYPES.has(activity.type ?? "") &&
    (activity.distance ?? 0) > 0 &&
    !isIndoor(activity)
  );
}

/** Groups runs (newest first) by start within {@link CLUSTER_RADIUS_M}, heaviest first. */
export function clusterStarts(runs: RunStart[], today: string): StartCluster[] {
  const clusters: StartCluster[] = [];
  for (const run of runs) {
    const start = run.track.coordinates[0];
    if (!start) continue;
    const weight =
      0.5 ** (daysBetween(run.date, today) / RECENCY_HALF_LIFE_DAYS);
    const home = clusters.find(
      (c) => haversineMeters(c.center, start) <= CLUSTER_RADIUS_M,
    );
    if (home) {
      home.runs.push(run);
      home.weight += weight;
    } else {
      clusters.push({ center: start, weight, runs: [run] });
    }
  }
  return clusters.sort((a, b) => b.weight - a.weight);
}

/** The cluster nearest `point`, if its center is within {@link CLUSTER_RADIUS_M}. */
export function nearestCluster(
  clusters: StartCluster[],
  point: LatLng,
): StartCluster | null {
  let best: { cluster: StartCluster; meters: number } | null = null;
  for (const cluster of clusters) {
    const meters = haversineMeters(cluster.center, point);
    if (meters <= CLUSTER_RADIUS_M && (!best || meters < best.meters))
      best = { cluster, meters };
  }
  return best?.cluster ?? null;
}

/** A list row and its track as a run. */
function runStart(activity: IntervalsActivity, track: RouteTrack): RunStart {
  return {
    id: activity.id,
    date: activity.start_date_local.slice(0, 10),
    name: activity.name ?? "Run",
    distance_m: activity.distance ?? 0,
    climb_m: track.climb_m ?? activity.total_elevation_gain ?? null,
    temperature_c: buildActivityWeather(activity, null)?.temperature_c ?? null,
    track,
  };
}

/** One run, timed, from its own streams: for a run that `loadRunStarts` does not reach. Null when it is no outdoor run or has no GPS. */
export async function loadTimedRun(
  apiKey: string,
  activity: IntervalsActivity,
): Promise<RunStart | null> {
  if (!isOutdoorRun(activity)) return null;
  const track = await recentTrack(apiKey, activity, null, true);
  return track && runStart(activity, track);
}

/** A recent run's track: from the index when that is current, else its streams; the same track either way when `timed`. Null without GPS. */
async function recentTrack(
  apiKey: string,
  activity: IntervalsActivity,
  index: TrackIndex | null,
  timed: boolean,
): Promise<RouteTrack | null> {
  const indexed = index?.runs.get(activity.id);
  if (
    indexed?.read &&
    isCurrent(indexed, {
      analyzed: activity.analyzed ?? null,
      corrected: activity.use_elevation_correction === true,
    })
  ) {
    if (!indexed.read.track) return null;
    const stored = await readTrack(activity.id);
    if (stored) return stored;
  }
  try {
    if (timed)
      return indexedTrack(
        activity,
        await loadIntervalsStreams(apiKey, activity.id, TIMED_STREAM_TYPES),
      );
    const streams = await loadIntervalsStreams(apiKey, activity.id, [
      "latlng",
      "distance",
      "altitude",
      "fixed_altitude",
    ]);
    const elevation = resolveElevation(activity, streams);
    const made = trackFromStreams(
      streams.latlng,
      streams.distance,
      elevation.altitude,
    );
    return made && { ...made.track, ...trackClimbOf(elevation) };
  } catch (error) {
    // Only a run with no streams is skipped; a rate limit, outage or cancel fails the call.
    if (!(error instanceof IntervalsStreamsUnavailableError)) throw error;
    return null;
  }
}

/**
 * Outdoor runs with GPS as tracks, newest first, up to `today`. An "all" read
 * takes a run in the track index from disk; any other recent run costs one
 * stream read (cached by FetchClient). A run that cannot be read is left out and
 * counted, never fatal: the history is a hint, not the answer. A track's
 * altitude is the stream `resolveElevation` chooses, and the run's `climb_m`
 * is from the same stream: its `total_elevation_gain`, or the recorded gain
 * when that is the stream chosen on a corrected run (#509, #682). So a past
 * run and a route stitched along it have one climb.
 */
export async function loadRunStarts(
  apiKey: string,
  today: string,
  progress: ReportProgress = NO_PROGRESS,
  window: HistoryWindow = "recent",
): Promise<LoadedRuns> {
  const activities = await listActivities(apiKey, {
    oldest: addDays(today, -HISTORY_DAYS),
    newest: today,
  });
  const outdoor = activities.filter(isOutdoorRun);
  const candidates = outdoor.slice(0, MAX_HISTORY_RUNS);
  // A stored track is thinned, which moves the climb and length of a route made from it.
  const index = window === "all" ? await readTrackIndex() : null;

  const recent: Dated[] = [];
  let skipped = 0;
  for (const [i, activity] of candidates.entries()) {
    progress(
      `Reading where recent runs started (${i + 1} of ${candidates.length})`,
    );
    const track = await recentTrack(apiKey, activity, index, window === "all");
    if (!track) {
      skipped += 1;
      continue;
    }
    recent.push({
      start: activity.start_date_local,
      run: runStart(activity, track),
    });
  }
  const runs = recent.map((r) => r.run);
  // With no index and none being built, this is a recent read, and says so.
  if (
    window === "recent" ||
    !trackIndexEnabled() ||
    (!index && trackStoreFailed())
  )
    return { runs, skipped };
  if (!index)
    return {
      runs,
      skipped,
      history: {
        recent: runs,
        from: runs.at(-1)?.date ?? null,
        waiting: null,
      },
    };

  progress("Reading the track history");
  const older = await olderRuns(index, today, outdoor);
  const all = [...recent, ...older.runs].sort((a, b) =>
    b.start.localeCompare(a.start),
  );
  // Whole down to the newest run still missing; every recent run is in.
  const whole = all.filter(
    (r) => r.start > older.newestMissing || recent.includes(r),
  );
  return {
    runs: all.map((r) => r.run),
    skipped,
    history: {
      recent: runs,
      from: whole.at(-1)?.run.date ?? null,
      waiting: index.listed ? older.missing : null,
    },
  };
}

/** A run with its full local start time, to order runs of one day. */
interface Dated {
  start: string;
  run: RunStart;
}

/** Track files open at once. */
const READ_AT_ONCE = 32;

/** The index's runs up to `today` that a recent read leaves out. `outdoor` is that read's whole listing. */
async function olderRuns(
  index: TrackIndex,
  today: string,
  outdoor: IntervalsActivity[],
): Promise<{ runs: Dated[]; missing: number; newestMissing: string }> {
  const windowStart = addDays(today, -HISTORY_DAYS);
  const recentIds = new Set(
    outdoor.slice(0, MAX_HISTORY_RUNS).map((a) => a.id),
  );
  const rows = new Map(outdoor.map((a) => [a.id, a]));
  const wanted: IndexedRun[] = [];
  let missing = 0;
  let newestMissing = "";
  const miss = (start: string) => {
    missing += 1;
    if (start > newestMissing) newestMissing = start;
  };
  for (const run of index.runs.values()) {
    const date = run.start.slice(0, 10);
    if (date > today || recentIds.has(run.id)) continue;
    // Listed just now without it: deleted since the last fill.
    if (date >= windowStart && !rows.has(run.id)) continue;
    if (!run.read) miss(run.start);
    else if (run.read.track) wanted.push(run);
  }
  for (const row of outdoor.slice(MAX_HISTORY_RUNS))
    if (!index.runs.has(row.id)) miss(row.start_date_local);

  const runs: Dated[] = [];
  for (let i = 0; i < wanted.length; i += READ_AT_ONCE) {
    const batch = wanted.slice(i, i + READ_AT_ONCE);
    const tracks = await Promise.all(batch.map((run) => readTrack(run.id)));
    batch.forEach((run, k) => {
      const track = tracks[k];
      if (!track) {
        miss(run.start);
        return;
      }
      runs.push({
        start: run.start,
        run: {
          id: run.id,
          date: run.start.slice(0, 10),
          name: run.name,
          distance_m: run.distance_m,
          climb_m: track.climb_m ?? run.climb_m,
          temperature_c: run.temperature_c,
          track,
        },
      });
    });
  }
  return { runs, missing, newestMissing };
}

/** The runs of a range with a track, and what is not among them. */
export interface RunsBetween {
  /** Newest first. */
  runs: RunStart[];
  /** Runs in the range without an outdoor GPS track: a treadmill, a manual entry, a virtual run. */
  no_gps: number;
  /** Outdoor runs in the range whose track could not be read here. */
  waiting: number;
  /** Where the older tracks come from. "building": on, with no index yet; "failed": on, and the disk fails. */
  index: "off" | "on" | "building" | "failed";
}

/**
 * Every run between two dates, of `type` or of any run type. The newest
 * {@link MAX_HISTORY_RUNS} are read as `loadRunStarts` reads recent runs, so a
 * call without the track index costs no more stream reads; an older one comes
 * from the index, or counts as waiting.
 */
export async function loadRunsBetween(
  apiKey: string,
  range: { oldest: string; newest: string },
  type: string | undefined,
  progress: ReportProgress = NO_PROGRESS,
): Promise<RunsBetween> {
  const listed = (await listActivities(apiKey, range, progress)).filter((a) =>
    type ? a.type === type : PACE_ACTIVITY_TYPES.has(a.type ?? ""),
  );
  const outdoor = listed.filter(isOutdoorRun);
  const index = await readTrackIndex();
  const newest = outdoor.slice(0, MAX_HISTORY_RUNS);
  const runs: RunStart[] = [];
  let no_gps = listed.length - outdoor.length;
  let waiting = 0;
  for (const [i, activity] of newest.entries()) {
    progress(`Reading run tracks (${i + 1} of ${newest.length})`);
    const track = await recentTrack(apiKey, activity, index, false);
    if (track) runs.push(runStart(activity, track));
    else no_gps += 1;
  }
  const stored: IntervalsActivity[] = [];
  for (const activity of outdoor.slice(MAX_HISTORY_RUNS)) {
    const read = index?.runs.get(activity.id)?.read;
    if (!read) waiting += 1;
    else if (read.track) stored.push(activity);
    else no_gps += 1;
  }
  if (stored.length > 0) progress("Reading the track history");
  for (let i = 0; i < stored.length; i += READ_AT_ONCE) {
    const batch = stored.slice(i, i + READ_AT_ONCE);
    const tracks = await Promise.all(batch.map((a) => readTrack(a.id)));
    batch.forEach((activity, k) => {
      const track = tracks[k];
      if (track) runs.push(runStart(activity, track));
      else waiting += 1;
    });
  }
  return {
    runs,
    no_gps,
    waiting,
    index: !trackIndexEnabled()
      ? "off"
      : index
        ? "on"
        : trackStoreFailed()
          ? "failed"
          : "building",
  };
}

/** How far back a result looked, as the tools send it. */
export function historyScope(loaded: LoadedRuns) {
  const { history, runs } = loaded;
  return {
    scope: history ? ("all" as const) : ("recent" as const),
    from: history ? history.from : (runs.at(-1)?.date ?? null),
    waiting: history ? history.waiting : null,
  };
}

/** Says how far back the history goes while the index is being filled; null when it is whole, or off. */
export function historyNote(history: FullHistory | undefined): string | null {
  if (!history || history.waiting === 0) return null;
  const { from, waiting } = history;
  const later =
    "Counts, ranks, bests and trends can change until it is done: ask again later.";
  if (waiting === null)
    return `The track history is still being built: for now ${from ? `it goes back to ${from}` : "it has no run yet"}. ${later}`;
  // With no date it may still hold runs, older than one that is missing.
  const back = from ? `for now it goes back to ${from}, and ` : "";
  return `The track history is still being filled: ${back}${waiting} older run${waiting === 1 ? " is" : "s are"} not in it yet. ${later}`;
}
