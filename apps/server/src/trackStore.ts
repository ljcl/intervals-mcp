/**
 * The track index: a simplified track of each outdoor run, kept on disk so
 * same-route matching and corridor history reach past the recent runs a
 * call can read (docs/architecture.md, "Track index"). The one module that
 * reads or writes `<DATA_DIR>/tracks`; `trackIndexFill.ts` fills it and
 * `loadRunStarts` (`startClusters.ts`) serves it.
 *
 * `index.json` lists every known run with what its track was read from, so
 * it is the list of work left too. Each track is one `<activity id>.json`:
 * integer deltas of recorded samples {@link STORED_POINT_SPACING_M} apart,
 * about 30 KB for a 9 km run, with what it was read from, so a lost index is
 * rebuilt from the files. A file is replaced whole through a temporary file
 * and a rename. The files are a full location history, so only their owner
 * can read them, and nothing is written while TRACK_INDEX is off.
 */
import { randomBytes, scryptSync } from "node:crypto";
import {
  access,
  constants,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  getDataDir,
  getIntervalsApiKey,
  getIntervalsAthleteId,
  trackIndexEnabled,
} from "./config";
import { type ResolvedElevation, resolveElevation } from "./elevationSource";
import {
  computeGrades,
  type GapModel,
  gapBasis,
  hasRealSample,
  normalizeHillStreams,
  resolveGapModel,
} from "./hillAnalysis";
import { type IntervalsStreams } from "./intervalsStreams";
import {
  cumulativeDistances,
  type LatLng,
  type RouteTrack,
} from "./mapAnchors";
import { thinIndices } from "./routeGeometry";

/** Goes up when what a stored track holds changes, so the fill reads every
 * run again: 4 is the altitude and GAP of #692's elevation choice. */
const FORMAT = 4;
const INDEX_FILE = "index.json";
const TRACK_ID_RE = /^[A-Za-z0-9]{1,32}$/;

/** A track with what a part of it needs to be timed (`corridorEfforts.ts`). */
export interface TimedTrack extends RouteTrack {
  /** Seconds since the start at each point: elapsed, then moving. */
  time: number[];
  moving: number[];
  /** bpm; null without a heart rate stream. */
  heartrate: (number | null)[] | null;
  /** `gapBasis`' metres and seconds summed to each point, and their model; null without elevation or GAP data. */
  gap: { metres: number[]; seconds: number[]; model: GapModel } | null;
}

export function isTimedTrack(track: RouteTrack): track is TimedTrack {
  return "time" in track;
}

/** What {@link timedTrack} reads of an activity, besides its streams. */
export type TimedTrackActivity = Parameters<typeof resolveGapModel>[0];

/** The list row's values that show whether a stored track is still current. */
export interface TrackSource {
  /** When intervals.icu last analysed the activity. */
  analyzed: string | null;
  /** The activity's "Use elevation correction". */
  corrected: boolean;
}

/** One outdoor run the index knows, from its newest list row. */
export interface IndexedRun extends TrackSource {
  id: string;
  /** `start_date_local`. */
  start: string;
  name: string;
  distance_m: number;
  climb_m: number | null;
  gap_model: string | null;
  /** `buildActivityWeather`'s, °C. */
  temperature_c: number | null;
  /** What the track was read from; null until it is read. `track` is false for a run without GPS. */
  read: (TrackSource & { track: boolean }) | null;
}

export interface TrackIndex {
  /** A listing of the whole history has finished at least once. */
  listed: boolean;
  runs: Map<string, IndexedRun>;
}

/** An activity id that can name a track file (it also keeps a crafted id out of the path). */
export function isTrackId(id: string): boolean {
  return TRACK_ID_RE.test(id);
}

/** Whether a stored read still matches the run's list row. */
export function isCurrent(
  run: Pick<IndexedRun, "read">,
  source: TrackSource,
): boolean {
  return (
    run.read !== null &&
    run.read.analyzed === source.analyzed &&
    run.read.corrected === source.corrected
  );
}

export function tracksDir(): string {
  return join(getDataDir(), "tracks");
}

const trackFile = (id: string) => `${id}.json`;

/** Tracks whose file is there but cannot be decoded: the next pass reads them again. */
const broken = new Set<string>();
let storeFailed = false;

/**
 * Whether the fill's last use of the directory failed, so without an index
 * none is being built. False again once a write succeeds.
 */
export function trackStoreFailed(): boolean {
  return storeFailed;
}

/** Notes a failure of `work` for {@link trackStoreFailed}, and rethrows it. */
async function noteFailure<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    storeFailed = true;
    throw error;
  }
}

/**
 * The aligned columns of a run's streams with null positions dropped, or
 * null when fewer than 2 points are left. `indices` are the streams' own.
 */
export function trackFromStreams(
  latlng: (LatLng | null)[] | undefined,
  distance: (number | null)[] | undefined,
  altitude: (number | null)[] | undefined,
): { track: RouteTrack; indices: number[] } | null {
  if (!latlng) return null;
  const indices = latlng.flatMap((point, i) => (point ? [i] : []));
  if (indices.length < 2) return null;
  const coordinates = indices.map((i) => latlng[i] as LatLng);
  const recorded = distance ? indices.map((i) => distance[i] ?? null) : null;
  return {
    indices,
    track: {
      coordinates,
      distance: recorded?.every((d) => d !== null)
        ? (recorded as number[])
        : cumulativeDistances(coordinates),
      altitude: indices.map((i) => altitude?.[i] ?? null),
    },
  };
}

/** A track's `climb_m`: set only when the run's own total follows the stream
 * that `resolveElevation` did not choose. */
export function trackClimbOf(
  elevation: Pick<ResolvedElevation, "apart">,
): Pick<RouteTrack, "climb_m"> {
  return elevation.apart ? { climb_m: elevation.apart.recorded } : {};
}

type TimedStreams = Pick<IntervalsStreams, "time" | "moving"> &
  Partial<IntervalsStreams>;

/**
 * A run's whole track with its clock, heart rate and GAP sums. A recorded
 * distance can step back a few metres (docs/api-notes.md), which
 * `indexAtDistance` cannot search, so it becomes a running maximum. Null
 * without GPS.
 */
export function timedTrack(
  activity: TimedTrackActivity,
  streams: TimedStreams,
): TimedTrack | null {
  const elevation = resolveElevation(activity, streams);
  const made = trackFromStreams(
    streams.latlng,
    streams.distance,
    elevation.altitude,
  );
  if (!made) return null;
  const { track, indices } = made;
  let furthest = 0;
  const distance = track.distance.map((d) => {
    furthest = Math.max(furthest, d);
    return furthest;
  });
  let sum = 0;
  const moving = streams.time.map((t, i) => {
    if (i > 0 && streams.moving[i] !== false) sum += t - streams.time[i - 1]!;
    return sum;
  });
  const gap = summedGap(activity, streams, elevation);
  const at = <T>(values: T[]) => indices.map((i) => values[i]!);
  return {
    ...track,
    ...trackClimbOf(elevation),
    distance,
    time: at(streams.time),
    moving: at(moving),
    heartrate: hasRealSample(streams.heartrate) ? at(streams.heartrate!) : null,
    gap: gap && {
      metres: at(gap.metres),
      seconds: at(gap.seconds),
      model: gap.model,
    },
  };
}

/** `gapBasis` summed from the start, on the model get-split-analysis uses. */
function summedGap(
  activity: TimedTrackActivity,
  streams: TimedStreams,
  elevation: ResolvedElevation,
) {
  if (!hasRealSample(streams.distance)) return null;
  const resolved = resolveGapModel(activity, streams, elevation.source);
  const normalized = normalizeHillStreams({
    time: streams.time,
    distance: streams.distance!,
    altitude: elevation.altitude,
    grade_smooth: streams.grade_smooth,
    moving: streams.moving,
    ga_velocity: resolved.gaVelocity,
  });
  const grades =
    normalized.altitude || normalized.grade_smooth
      ? computeGrades(normalized).grades
      : null;
  const basis = gapBasis(normalized, grades);
  if (!basis) return null;
  const summed = (values: number[]) => {
    let sum = 0;
    return values.map((v) => {
      sum += v;
      return sum;
    });
  };
  return {
    metres: summed(basis.metres),
    seconds: summed(basis.seconds),
    model: resolved.model,
  };
}

/**
 * The track the index keeps of a run: {@link timedTrack} thinned to
 * {@link STORED_POINT_SPACING_M}, with both ends of each stop, so a stop just
 * outside a corridor is not timed in it. Null without GPS.
 */
export function storedTrack(
  activity: TimedTrackActivity,
  streams: TimedStreams,
): TimedTrack | null {
  const track = timedTrack(activity, streams);
  if (!track) return null;
  const { time, moving } = track;
  const stopped = (i: number) =>
    i > 0 &&
    i < time.length &&
    time[i]! > time[i - 1]! &&
    moving[i] === moving[i - 1];
  const spaced = new Set(thinIndices(track.distance));
  const keep = time.flatMap((_, i) =>
    spaced.has(i) || stopped(i) !== stopped(i + 1) ? [i] : [],
  );
  const at = <T>(values: T[]) => keep.map((i) => values[i]!);
  return {
    ...track,
    coordinates: at(track.coordinates),
    distance: at(track.distance),
    altitude: at(track.altitude),
    time: at(time),
    moving: at(moving),
    heartrate: track.heartrate && at(track.heartrate),
    gap: track.gap && {
      ...track.gap,
      metres: at(track.gap.metres),
      seconds: at(track.gap.seconds),
    },
  };
}

/** Units per degree (about 0.1 m), per metre and per second in the file. */
const DEGREE = 1e6;
const METRE = 10;
const SECOND = 1;

interface TrackFile extends TrackSource {
  format: number;
  lat: (number | null)[];
  lng: (number | null)[];
  distance: (number | null)[];
  altitude: (number | null)[];
  time: (number | null)[];
  moving: (number | null)[];
  heartrate: (number | null)[] | null;
  gap_m: (number | null)[] | null;
  gap_s: (number | null)[] | null;
  gap_by: GapModel | null;
  /** {@link RouteTrack.climb_m}; null when absent. */
  climb_m: number | null;
}

/** Whole units, each as the step from the last known one; a gap stays null. */
function toDeltas(values: (number | null)[], scale: number) {
  let last = 0;
  return values.map((value) => {
    if (value === null) return null;
    const units = Math.round(value * scale);
    const step = units - last;
    last = units;
    return step;
  });
}

function fromDeltas(steps: (number | null)[], scale: number) {
  let units = 0;
  return steps.map((step) => {
    if (step === null) return null;
    units += step;
    return units / scale;
  });
}

function encodeTrack(track: TimedTrack, source: TrackSource): TrackFile {
  return {
    format: FORMAT,
    analyzed: source.analyzed,
    corrected: source.corrected,
    lat: toDeltas(
      track.coordinates.map((p) => p[0]),
      DEGREE,
    ),
    lng: toDeltas(
      track.coordinates.map((p) => p[1]),
      DEGREE,
    ),
    distance: toDeltas(track.distance, METRE),
    altitude: toDeltas(track.altitude, METRE),
    time: toDeltas(track.time, SECOND),
    moving: toDeltas(track.moving, SECOND),
    heartrate: track.heartrate && toDeltas(track.heartrate, 1),
    gap_m: track.gap && toDeltas(track.gap.metres, METRE),
    gap_s: track.gap && toDeltas(track.gap.seconds, SECOND),
    gap_by: track.gap?.model ?? null,
    climb_m: track.climb_m ?? null,
  };
}

function decodeTrack(file: TrackFile): TimedTrack {
  // Only altitude and heart rate can hold a gap; encodeTrack writes the others from plain numbers.
  const column = (steps: (number | null)[], scale: number) =>
    fromDeltas(steps, scale) as number[];
  const lng = column(file.lng, DEGREE);
  return {
    coordinates: column(file.lat, DEGREE).map((lat, i) => [lat, lng[i]!]),
    distance: column(file.distance, METRE),
    altitude: fromDeltas(file.altitude, METRE),
    time: column(file.time, SECOND),
    moving: column(file.moving, SECOND),
    heartrate: file.heartrate && fromDeltas(file.heartrate, 1),
    gap:
      file.gap_m && file.gap_s && file.gap_by
        ? {
            metres: column(file.gap_m, METRE),
            seconds: column(file.gap_s, SECOND),
            model: file.gap_by,
          }
        : null,
    ...(file.climb_m == null ? {} : { climb_m: file.climb_m }),
  };
}

/**
 * A run's track from its streams exactly as {@link readTrack} gives it once
 * the index has stored it, so an answer does not move when the fill gets to a
 * run. Null without GPS.
 */
export function indexedTrack(
  activity: TimedTrackActivity,
  streams: TimedStreams,
): TimedTrack | null {
  const track = storedTrack(activity, streams);
  return (
    track &&
    decodeTrack(encodeTrack(track, { analyzed: null, corrected: false }))
  );
}

async function makeDir(): Promise<string> {
  const dir = tracksDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}

async function writeWhole(name: string, value: unknown): Promise<void> {
  await noteFailure(async () => {
    const path = join(await makeDir(), name);
    const temp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    const file = await open(temp, "w", 0o600);
    try {
      await file.writeFile(JSON.stringify(value));
      // On disk before the rename, so a power loss cannot leave an empty file.
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, path);
  });
  storeFailed = false;
}

/** Stores a run's track and what it was read from, replacing an earlier one. */
export async function writeTrack(
  id: string,
  track: TimedTrack,
  source: TrackSource,
): Promise<void> {
  if (!isTrackId(id)) throw new Error("Not an activity id.");
  await writeWhole(trackFile(id), encodeTrack(track, source));
  broken.delete(id);
}

async function readTrackFile(
  id: string,
): Promise<{ track: TimedTrack; source: TrackSource } | null> {
  if (!isTrackId(id)) return null;
  let text: string;
  try {
    text = await readFile(join(tracksDir(), trackFile(id)), "utf8");
  } catch {
    return null;
  }
  try {
    const file = JSON.parse(text) as TrackFile;
    if (file.format === FORMAT)
      return {
        track: decodeTrack(file),
        source: { analyzed: file.analyzed, corrected: file.corrected },
      };
  } catch {
    // Cut off, or not a track.
  }
  broken.add(id);
  return null;
}

/** A stored track, or null when it is missing or cannot be read. */
export async function readTrack(id: string): Promise<TimedTrack | null> {
  return (await readTrackFile(id))?.track ?? null;
}

/** Deletes a run's track; a missing one is not an error. */
export async function deleteTrack(id: string): Promise<void> {
  if (!isTrackId(id)) return;
  await rm(join(tracksDir(), trackFile(id)), { force: true });
}

let derivedOwner: { from: string; owner: string } | null = null;

/**
 * Whose history the index lists: the athlete id and the key, derived with
 * scrypt because the result is kept on disk. The default id means the key's
 * owner, so the id alone cannot tell two athletes apart. Derived once per
 * pair: scrypt is slow on purpose.
 */
function indexOwner(): string {
  const athlete = getIntervalsAthleteId();
  const key = getIntervalsApiKey() ?? "";
  const from = `${athlete}\n${key}`;
  if (derivedOwner?.from !== from)
    derivedOwner = {
      from,
      owner: scryptSync(key, `track-index:${athlete}`, 16).toString("hex"),
    };
  return derivedOwner.owner;
}

export async function writeTrackIndex(index: TrackIndex): Promise<void> {
  await writeWhole(INDEX_FILE, {
    format: FORMAT,
    owner: indexOwner(),
    listed: index.listed,
    runs: [...index.runs.values()],
  });
}

/** The stored index; null when it is missing, cut off, of another format or another owner's. Rejects when the disk fails. */
async function loadIndex(): Promise<TrackIndex | null> {
  let text: string;
  try {
    text = await readFile(join(tracksDir(), INDEX_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const owner = indexOwner();
  try {
    const file = JSON.parse(text) as {
      format: number;
      owner: string;
      listed: boolean;
      runs: IndexedRun[];
    };
    if (file.format !== FORMAT || file.owner !== owner) return null;
    return {
      listed: file.listed,
      runs: new Map(file.runs.map((run) => [run.id, run])),
    };
  } catch {
    return null;
  }
}

/**
 * The index for a tool call, or null when TRACK_INDEX is off or there is no
 * index to read: the callers then read recent runs from intervals.icu, as
 * without an index.
 */
export async function readTrackIndex(): Promise<TrackIndex | null> {
  if (!trackIndexEnabled()) return null;
  return loadIndex().catch(() => null);
}

async function trackFiles(): Promise<string[]> {
  try {
    return await readdir(tracksDir());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/**
 * The index for the fill: a run whose track file is gone or broken is to be
 * read again. Empty when there is none to use; the files then stay for
 * {@link adoptTracks}. Rejects when the directory cannot be read or written,
 * so a disk fault never passes for an empty index.
 */
export function openTrackIndex(): Promise<TrackIndex> {
  return noteFailure(async () => {
    await access(await makeDir(), constants.W_OK);
    const index = (await loadIndex()) ?? {
      listed: false,
      runs: new Map<string, IndexedRun>(),
    };
    const files = new Set(await trackFiles());
    for (const run of index.runs.values())
      if (
        run.read?.track &&
        (!files.has(trackFile(run.id)) || broken.has(run.id))
      )
        run.read = null;
    return index;
  });
}

/** Takes the files of runs the index has no read of: after a lost index, or a stop before it was saved. */
export async function adoptTracks(index: TrackIndex): Promise<void> {
  for (const run of index.runs.values()) {
    if (run.read) continue;
    const stored = await readTrackFile(run.id);
    if (stored) run.read = { ...stored.source, track: true };
  }
}

/** Deletes the files no run owns: a stopped write, or another athlete's. Only for an index that lists the whole history. */
export async function deleteStrayFiles(index: TrackIndex): Promise<void> {
  for (const name of await trackFiles())
    if (name !== INDEX_FILE && !index.runs.has(name.replace(/\.json$/, "")))
      await rm(join(tracksDir(), name), { force: true });
}

/** What startup logs: the directory and how many tracks it holds, also with the index off. */
export async function trackStoreInfo(): Promise<{
  dir: string;
  tracks: number;
}> {
  const files = await trackFiles().catch(() => [] as string[]);
  return {
    dir: resolve(tracksDir()),
    tracks: files.filter((f) => f.endsWith(".json") && f !== INDEX_FILE).length,
  };
}
