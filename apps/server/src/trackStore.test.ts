import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import streamsHilly from "./__fixtures__/intervals/streams-hilly.json";
import { type IntervalsStream } from "./intervalsClient";
import { type LatLng } from "./mapAnchors";
import { sameRoute, trackClimb } from "./routeCandidates";
import {
  adoptTracks,
  deleteStrayFiles,
  deleteTrack,
  type IndexedRun,
  openTrackIndex,
  readTrack,
  readTrackIndex,
  storedTrack,
  type TimedTrack,
  trackFromStreams,
  trackStoreFailed,
  trackStoreInfo,
  tracksDir,
  writeTrack,
  writeTrackIndex,
} from "./trackStore";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "track-store-"));
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("TRACK_INDEX", "on");
  vi.stubEnv("INTERVALS_ATHLETE_ID", "0");
  vi.stubEnv("INTERVALS_API_KEY", "k");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const track: TimedTrack = {
  coordinates: [
    [37.7955, -122.3937],
    [37.79555, -122.39371],
    [37.7956, -122.3936],
  ],
  distance: [0, 5.6, 15.5],
  altitude: [null, 10.4, 9.9],
  time: [0, 2, 9],
  moving: [0, 2, 5],
  heartrate: [120, null, 131],
  gap: { metres: [0, 5.7, 15.9], seconds: [0, 2, 5], model: "strava" },
  climb_m: 7,
};

const source = { analyzed: "a", corrected: false };

const run = (id: string, over: Partial<IndexedRun> = {}): IndexedRun => ({
  id,
  start: "2026-01-01T07:00:00",
  name: "Loop",
  distance_m: 6000,
  climb_m: null,
  gap_model: null,
  temperature_c: null,
  analyzed: "a",
  corrected: false,
  read: { analyzed: "a", corrected: false, track: true },
  ...over,
});
const indexOf = (...runs: IndexedRun[]) => ({
  listed: true,
  runs: new Map(runs.map((r) => [r.id, r])),
});

describe("track files", () => {
  it("gives back the track it stored, gaps included", async () => {
    await writeTrack("i1", track, source);
    expect(await readTrack("i1")).toEqual(track);
    const bare = { ...track, heartrate: null, gap: null };
    await writeTrack("i1", bare, source);
    expect(await readTrack("i1")).toEqual(bare);
    await deleteTrack("i1");
    expect(await readTrack("i1")).toBeNull();
    await deleteTrack("i1");
  });

  it("can be read by their owner only: they are a location history", async () => {
    await writeTrack("i1", track, source);
    expect((await stat(tracksDir())).mode & 0o777).toBe(0o700);
    expect((await stat(join(tracksDir(), "i1.json"))).mode & 0o777).toBe(0o600);
  });

  it("refuses an id that could leave the directory", async () => {
    await expect(writeTrack("../i1", track, source)).rejects.toThrow(
      "Not an activity id",
    );
    expect(await readTrack("../i1")).toBeNull();
  });

  it("reads a broken file, or one of another format, as missing", async () => {
    await mkdir(tracksDir(), { recursive: true });
    await writeFile(join(tracksDir(), "i1.json"), '{"format":1,"lat":[');
    await writeFile(join(tracksDir(), "i2.json"), '{"format":99}');
    expect(await readTrack("i1")).toBeNull();
    expect(await readTrack("i2")).toBeNull();
  });
});

describe("storedTrack", () => {
  // 3 m apart at 1 Hz, with a stand at samples 4 and 5.
  const at = (i: number): LatLng => [37.79 + i * 0.000027, -122.39];
  const streams = {
    time: [0, 1, 2, 3, 63, 64, 65, 66],
    moving: [true, true, true, true, false, true, true, true],
    latlng: [null, at(1), at(2), at(3), at(4), at(5), at(6), at(7)],
    distance: [0, 3, 6, 9, 12, 15, 18, 21],
  };

  it("keeps recorded samples 5 m apart and both ends of a stop, with elapsed and moving seconds", () => {
    expect(storedTrack({}, streams)).toEqual({
      coordinates: [at(1), at(3), at(4), at(5), at(7)],
      distance: [3, 9, 12, 15, 21],
      altitude: [null, null, null, null, null],
      time: [1, 3, 63, 64, 66],
      moving: [1, 3, 3, 4, 6],
      heartrate: null,
      gap: null,
    });
  });

  it("sums GAP on the model the activity names, and keeps heart rate gaps", () => {
    const more = {
      ...streams,
      heartrate: [130, 131, null, 133, 134, 135, 136, 137],
      ga_velocity: [null, 4, 4, 4, null, 4, 4, 4],
    };
    const strava = storedTrack({ gap_model: "STRAVA_RUN" }, more)!;
    expect(strava.heartrate).toEqual([131, 133, 134, 135, 137]);
    expect(strava.gap).toEqual({
      metres: [4, 12, 12, 16, 24],
      seconds: [1, 3, 3, 4, 6],
      model: "strava",
    });
    // On the flat, Minetti's GAP is the distance itself.
    const minetti = storedTrack({}, { ...more, altitude: Array(8).fill(5) })!;
    expect(minetti.gap?.metres).toEqual([3, 9, 12, 15, 21]);
  });

  it("turns a backward step of the recorded distance into a running maximum", () => {
    const stored = storedTrack(
      {},
      { ...streams, distance: [0, 6, 12, 9, 18, 24, 30, 36] },
    );
    expect(stored?.distance).toEqual([6, 12, 12, 18, 24, 30, 36]);
  });

  it("is null without GPS", () => {
    expect(storedTrack({}, { ...streams, latlng: undefined })).toBeNull();
  });

  it("keeps the climb and the route of a hilly run", async () => {
    const column = (type: string) =>
      (streamsHilly as unknown as IntervalsStream[]).find(
        (s) => s.type === type,
      );
    const position = column("latlng")!;
    const latlng = position.data.map(
      (lat, i): LatLng => [lat as number, position.data2![i] as number],
    );
    const time = column("time")!.data as number[];
    const distance = column("distance")!.data;
    const altitude = column("altitude")!.data;
    const full = trackFromStreams(latlng, distance, altitude)!.track;
    await writeTrack(
      "i1",
      storedTrack(
        {},
        { time, moving: time.map(() => true), latlng, distance, altitude },
      )!,
      source,
    );
    const stored = (await readTrack("i1"))!;
    expect(stored.coordinates.length).toBeLessThan(full.coordinates.length);
    const climb = trackClimb(full.altitude);
    expect(climb).toBeGreaterThan(10);
    expect(Math.abs(trackClimb(stored.altitude) - climb)).toBeLessThanOrEqual(
      1,
    );
    expect(sameRoute(full, stored)).toBe(true);
  });
});

describe("the index file", () => {
  it("gives back what it stored", async () => {
    const index = indexOf(run("i1"), run("i2", { read: null }));
    await writeTrackIndex(index);
    expect(await readTrackIndex()).toEqual(index);
  });

  it("is not read when the index is off, missing, or another athlete's", async () => {
    expect(await readTrackIndex()).toBeNull();
    await writeTrackIndex(indexOf(run("i1")));
    vi.stubEnv("INTERVALS_ATHLETE_ID", "i42");
    expect(await readTrackIndex()).toBeNull();
    vi.stubEnv("INTERVALS_ATHLETE_ID", "0");
    // The default id means the key's owner, so another key can be another athlete.
    vi.stubEnv("INTERVALS_API_KEY", "k2");
    expect(await readTrackIndex()).toBeNull();
    vi.stubEnv("INTERVALS_API_KEY", "k");
    expect(await readTrackIndex()).not.toBeNull();
    vi.stubEnv("TRACK_INDEX", "off");
    expect(await readTrackIndex()).toBeNull();
  });

  it("opens in agreement with the files", async () => {
    await writeTrack("i1", track, source);
    await writeFile(join(tracksDir(), "i3.json"), "");
    await writeTrackIndex(indexOf(run("i1"), run("i2"), run("i3")));
    await readTrack("i3");

    const index = await openTrackIndex();

    expect(index.runs.get("i1")?.read?.track).toBe(true);
    // The file is gone, or a read found it broken: both are read again.
    expect(index.runs.get("i2")?.read).toBeNull();
    expect(index.runs.get("i3")?.read).toBeNull();

    await writeTrack("i3", track, source);
    expect((await openTrackIndex()).runs.get("i3")?.read?.track).toBe(true);
  });

  it("keeps the tracks when the index is cut off, and takes them back", async () => {
    await writeTrack("i1", track, source);
    await writeFile(join(tracksDir(), "index.json"), '{"format":1,"ru');
    expect(await openTrackIndex()).toEqual({ listed: false, runs: new Map() });

    const index = indexOf(run("i1", { read: null }), run("i2", { read: null }));
    await adoptTracks(index);
    expect(index.runs.get("i1")?.read).toEqual({ ...source, track: true });
    expect(index.runs.get("i2")?.read).toBeNull();
  });

  it("does not take a disk fault for an empty index", async () => {
    await writeTrack("i1", track, source);
    // Reading a directory as a file fails with EISDIR.
    await mkdir(join(tracksDir(), "index.json"));
    await expect(openTrackIndex()).rejects.toThrow("EISDIR");
    expect(await readTrackIndex()).toBeNull();
    expect(await readTrack("i1")).toEqual(track);
    expect(trackStoreFailed()).toBe(true);
    await writeTrack("i1", track, source);
    expect(trackStoreFailed()).toBe(false);
  });

  it("deletes the files no run owns", async () => {
    await writeTrack("i1", track, source);
    await writeTrack("i9", track, source);
    await writeFile(join(tracksDir(), "i1.json.1.ab.tmp"), "{");
    await writeTrackIndex(indexOf(run("i1")));
    await deleteStrayFiles(indexOf(run("i1")));
    expect((await readdir(tracksDir())).sort()).toEqual([
      "i1.json",
      "index.json",
    ]);
  });

  it("opens empty when there is none", async () => {
    expect(await openTrackIndex()).toEqual({ listed: false, runs: new Map() });
  });

  it("counts the tracks for the startup log", async () => {
    expect((await trackStoreInfo()).tracks).toBe(0);
    await writeTrack("i1", track, source);
    await writeTrackIndex(indexOf(run("i1")));
    expect(await trackStoreInfo()).toEqual({ dir: tracksDir(), tracks: 1 });
    expect(await readFile(join(tracksDir(), "i1.json"), "utf8")).toContain(
      '"lat":[37795500,50,50]',
    );
  });
});
