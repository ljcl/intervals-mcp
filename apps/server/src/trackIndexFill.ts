/**
 * Fills the track index (trackStore.ts) in the background, outside any tool
 * call: at startup and then hourly it lists the athlete's activities, adds
 * new runs, drops deleted ones, and reads the track of each run that has
 * none or whose `analyzed` time or elevation correction changed. The first
 * listing of a process or of a new index and one a day cover the whole
 * history, the others the last year.
 *
 * It must not get in the way of a tool call, which shares its request queue:
 * it sends one request at a time, FILL_PAUSE_MS apart, waits while a call
 * runs, never retries, and keeps nothing in the response cache. A bulk
 * re-analysis can mark every run at once, so re-reads take the same path. A
 * rate limit stops the pass and holds the next one off; every other failure
 * waits for the next pass. Progress is on disk, so a restart carries on.
 */
import { liveCalls } from "./callScope";
import { getIntervalsApiKey, getTimeZone, trackIndexEnabled } from "./config";
import { resolveElevation } from "./elevationSource";
import { intervalsApi, RateLimitError } from "./fetchClient";
import {
  type DateRange,
  type IntervalsActivity,
  listActivities,
} from "./intervalsClient";
import {
  IntervalsStreamsUnavailableError,
  loadIntervalsStreams,
} from "./intervalsStreams";
import { NO_PROGRESS } from "./progress";
import { isOutdoorRun } from "./startClusters";
import {
  adoptTracks,
  deleteStrayFiles,
  deleteTrack,
  type IndexedRun,
  isCurrent,
  isTrackId,
  openTrackIndex,
  storedTrack,
  type TrackIndex,
  trackStoreInfo,
  writeTrack,
  writeTrackIndex,
} from "./trackStore";
import { addDays, todayLocal } from "./utils/localDate";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Between two of its requests: 500 runs take about 25 minutes. */
export const FILL_PAUSE_MS = 3000;
/** Stops for the UTC day here, half of intervals.icu's draft daily limit, so the calls keep the rest. */
export const FILL_DAY_REQUESTS = 2500;
const LIST_DAYS = 365;
/** The whole history ends where this many years in a row have no activity. */
export const EMPTY_YEARS = 3;
/** Reads in a row that fail before a pass gives up: an outage, not one bad run. */
export const MAX_FAILURES = 3;
/** Tracks read between two writes of the index; a crash reads at most these again. */
const SAVE_EVERY = 10;
const BACKGROUND = { skipCache: true, noRetry: true };

/** off: not enabled; held: backing off; done: every run is read; stopped: some are left. */
export type FillResult = "off" | "held" | "done" | "stopped";

export interface FillOptions {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

let running: Promise<FillResult> | null = null;
let lastFullListing: number | null = null;
let heldUntil = 0;
/** Runs whose last read failed. They go last, so a few bad ones never hold up the rest. */
const failed = new Set<string>();

/** Forgets the process state (a test seam: a restart). */
export function resetTrackIndexFill(): void {
  running = null;
  lastFullListing = null;
  heldUntil = 0;
  failed.clear();
}

export async function startTrackIndexFill(): Promise<void> {
  const { dir, tracks } = await trackStoreInfo();
  if (!trackIndexEnabled()) {
    console.error(
      tracks > 0
        ? `Track index: off, but ${dir} still holds ${tracks} run tracks; delete that directory to remove them`
        : "Track index: off (set TRACK_INDEX=on to keep the track of every outdoor run on disk)",
    );
    return;
  }
  console.error(`Track index ${dir}: ${tracks} run tracks`);
  void fillTrackIndex();
  setInterval(() => void fillTrackIndex(), HOUR_MS).unref();
}

/** One pass; a call while a pass runs joins it. Never rejects. */
export function fillTrackIndex(opts: FillOptions = {}): Promise<FillResult> {
  const now = opts.now ?? Date.now;
  const sleep =
    opts.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  running ??= fill(now, sleep)
    .catch((error): FillResult => {
      if (error instanceof RateLimitError) hold(error, now());
      else
        console.error(
          `Track index: stopped (${error instanceof Error ? error.message : String(error)}). Trying again in an hour.`,
        );
      return "stopped";
    })
    .finally(() => {
      running = null;
    });
  return running;
}

/** No pass before the server's `Retry-After`, and none within an hour. */
function hold(error: RateLimitError, at: number): void {
  const wait = Math.max(HOUR_MS, (error.retryAfterSeconds ?? 0) * 1000);
  heldUntil = at + wait;
  console.error(
    `Track index: intervals.icu's rate limit was reached; no more reads for ${Math.round(wait / 60_000)} minutes.`,
  );
}

async function fill(
  now: () => number,
  sleep: (ms: number) => Promise<void>,
): Promise<FillResult> {
  if (!trackIndexEnabled()) return "off";
  if (now() < heldUntil) return "held";
  const apiKey = getIntervalsApiKey();
  const index = await openTrackIndex();
  // Before every request: a pause, then as many more as the running calls take.
  const idle = async () => {
    do await sleep(FILL_PAUSE_MS);
    while (liveCalls() > 0);
  };
  let listedAll = false;
  try {
    listedAll = await listRuns(apiKey, index, now, idle);
  } catch (error) {
    if (error instanceof RateLimitError) throw error;
    // The windows listed so far count, and their runs can still be read.
    console.error(
      `Track index: the activity listing failed (${error instanceof Error ? error.message : String(error)}). Trying again in an hour.`,
    );
  }
  await adoptTracks(index);
  await writeTrackIndex(index);
  if (listedAll) lastFullListing = now();
  if (index.listed) await deleteStrayFiles(index);
  const left = await readRuns(apiKey, index, idle);
  return left === 0 ? "done" : "stopped";
}

/** Lists the last year, or the whole history a year at a time, newest first. Returns whether it was the whole history. */
async function listRuns(
  apiKey: string,
  index: TrackIndex,
  now: () => number,
  idle: () => Promise<void>,
): Promise<boolean> {
  const full =
    !index.listed ||
    lastFullListing === null ||
    now() - lastFullListing >= DAY_MS;
  let newest = todayLocal(getTimeZone(), new Date(now()));
  let empty = 0;
  let more = true;
  while (more) {
    const window = { oldest: addDays(newest, 1 - LIST_DAYS), newest };
    await idle();
    const rows = await listActivities(apiKey, window, NO_PROGRESS, BACKGROUND);
    await applyListing(index, window, rows);
    empty = rows.length > 0 ? 0 : empty + 1;
    newest = addDays(window.oldest, -1);
    more =
      full &&
      (empty < EMPTY_YEARS ||
        [...index.runs.values()].some((r) => r.start.slice(0, 10) <= newest));
  }
  if (full) index.listed = true;
  return full;
}

/** Takes a complete listing of `window`: its runs are added or updated, and a run it no longer has is dropped. */
async function applyListing(
  index: TrackIndex,
  window: DateRange,
  rows: IntervalsActivity[],
): Promise<void> {
  const listed = new Set<string>();
  for (const row of rows) {
    if (!isOutdoorRun(row) || !isTrackId(row.id)) continue;
    listed.add(row.id);
    index.runs.set(row.id, {
      id: row.id,
      start: row.start_date_local,
      name: row.name ?? "Run",
      distance_m: row.distance ?? 0,
      climb_m: row.total_elevation_gain ?? null,
      analyzed: row.analyzed ?? null,
      corrected: row.use_elevation_correction === true,
      read: index.runs.get(row.id)?.read ?? null,
    });
  }
  for (const run of [...index.runs.values()]) {
    const date = run.start.slice(0, 10);
    if (date < window.oldest || date > window.newest || listed.has(run.id))
      continue;
    index.runs.delete(run.id);
    await deleteTrack(run.id);
  }
}

/** Reads the tracks that are missing, newest first, then the changed ones. Returns how many are left. */
async function readRuns(
  apiKey: string,
  index: TrackIndex,
  idle: () => Promise<void>,
): Promise<number> {
  const queue = [...index.runs.values()]
    .filter((run) => !isCurrent(run, run))
    .sort(
      (a, b) =>
        Number(failed.has(a.id)) - Number(failed.has(b.id)) ||
        Number(a.read !== null) - Number(b.read !== null) ||
        b.start.localeCompare(a.start),
    );
  if (queue.length === 0) return 0;
  console.error(
    `Track index: reading ${queue.length} of ${index.runs.size} outdoor runs`,
  );
  let done = 0;
  let failures = 0;
  try {
    for (const run of queue) {
      await idle();
      if (intervalsApi.getAttemptCounts().utcDay >= FILL_DAY_REQUESTS) {
        console.error(
          `Track index: ${FILL_DAY_REQUESTS} requests sent to intervals.icu today; the rest of the runs wait for tomorrow.`,
        );
        break;
      }
      let track: ReturnType<typeof storedTrack>;
      try {
        track = await readRun(apiKey, run);
      } catch (error) {
        if (error instanceof RateLimitError) throw error;
        failures += 1;
        failed.add(run.id);
        console.error(
          `Track index: a run could not be read (${error instanceof Error ? error.name : "unknown error"})`,
        );
        if (failures >= MAX_FAILURES) break;
        continue;
      }
      failures = 0;
      failed.delete(run.id);
      if (track) await writeTrack(run.id, track, run);
      else await deleteTrack(run.id);
      run.read = {
        analyzed: run.analyzed,
        corrected: run.corrected,
        track: track !== null,
      };
      done += 1;
      if (done % SAVE_EVERY === 0) await writeTrackIndex(index);
    }
  } finally {
    await writeTrackIndex(index);
    console.error(
      `Track index: read ${done} runs, ${queue.length - done} still to read`,
    );
  }
  return queue.length - done;
}

/** A run's track from its streams; null when it has no GPS or no streams. */
async function readRun(apiKey: string, run: IndexedRun) {
  try {
    const streams = await loadIntervalsStreams(
      apiKey,
      run.id,
      // velocity_smooth: `moving` then marks a stand at 1 Hz too, as for splits.
      ["latlng", "distance", "altitude", "fixed_altitude", "velocity_smooth"],
      BACKGROUND,
    );
    const elevation = resolveElevation(
      { use_elevation_correction: run.corrected },
      streams,
    );
    return storedTrack(streams, elevation.altitude);
  } catch (error) {
    if (error instanceof IntervalsStreamsUnavailableError) return null;
    throw error;
  }
}
