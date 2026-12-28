import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handledRateLimit } from "./__fixtures__/errors";
import { CallCancelledError } from "./callScope";
import { HttpError } from "./fetchClient";
import { type IntervalsActivity, listActivities } from "./intervalsClient";
import {
  type IntervalsStreams,
  IntervalsStreamsUnavailableError,
  loadIntervalsStreams,
} from "./intervalsStreams";
import { type LatLng } from "./mapAnchors";
import { sameRoute } from "./routeCandidates";
import {
  clusterStarts,
  HISTORY_DAYS,
  historyNote,
  historyScope,
  loadRunStarts,
  MAX_HISTORY_RUNS,
  nearestCluster,
  type RunStart,
} from "./startClusters";
import {
  deleteTrack,
  type IndexedRun,
  openTrackIndex,
  storedTrack,
  writeTrack,
  writeTrackIndex,
} from "./trackStore";
import { addDays } from "./utils/localDate";

vi.mock("./intervalsClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./intervalsClient")>()),
  listActivities: vi.fn(),
}));
vi.mock("./intervalsStreams", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./intervalsStreams")>()),
  loadIntervalsStreams: vi.fn(),
}));

const SF: LatLng = [37.7955, -122.3937];
const NEAR_SF: LatLng = [37.797, -122.3937]; // about 170 m north
const OAKLAND: LatLng = [37.8044, -122.2712];

function run(id: string, date: string, start: LatLng): RunStart {
  return {
    id,
    date,
    name: id,
    distance_m: 6000,
    climb_m: 40,
    track: {
      coordinates: [start, start],
      distance: [0, 6000],
      altitude: [10, 10],
    },
  };
}

describe("clusterStarts", () => {
  it("groups starts within 300 m and ranks by recency-weighted count", () => {
    const clusters = clusterStarts(
      [
        run("a", "2026-11-01", SF),
        run("b", "2026-10-01", NEAR_SF),
        run("c", "2026-11-02", OAKLAND),
      ],
      "2026-11-03",
    );
    expect(clusters.map((c) => c.runs.map((r) => r.id))).toEqual([
      ["a", "b"],
      ["c"],
    ]);
    expect(clusters[0]!.center).toEqual(SF);
    expect(clusters[0]!.weight).toBeCloseTo(
      0.5 ** (2 / 60) + 0.5 ** (33 / 60),
      6,
    );
  });

  it("finds the nearest cluster within 300 m only", () => {
    const clusters = clusterStarts([run("a", "2026-11-01", SF)], "2026-11-03");
    expect(nearestCluster(clusters, NEAR_SF)?.runs[0]?.id).toBe("a");
    expect(nearestCluster(clusters, OAKLAND)).toBeNull();
  });
});

describe("loadRunStarts", () => {
  const activities = [
    {
      id: "i3",
      type: "Run",
      start_date_local: "2026-11-02T07:00:00",
      name: "Loop",
      distance: 6000,
      total_elevation_gain: 30,
    },
    {
      id: "i2",
      type: "Run",
      start_date_local: "2026-11-01T07:00:00",
      name: "Treadmill",
      distance: 5000,
    },
    {
      id: "i1",
      type: "Ride",
      start_date_local: "2026-10-31T07:00:00",
      name: "Ride",
      distance: 20000,
    },
    {
      id: "i0",
      type: "TrailRun",
      start_date_local: "2026-10-30T07:00:00",
      name: "Broken",
      distance: 8000,
    },
  ] as IntervalsActivity[];

  const streams = {
    time: [0, 1, 2],
    moving: [true, true, true],
    length: 3,
    latlng: [null, SF, NEAR_SF],
    distance: [0, 0, 170],
    altitude: [5, 6, null],
  } as IntervalsStreams;

  beforeEach(() => {
    vi.mocked(listActivities).mockResolvedValue(activities);
    vi.mocked(loadIntervalsStreams).mockImplementation(async (_key, id) => {
      if (id === "i3") return streams;
      throw new IntervalsStreamsUnavailableError(id);
    });
  });

  it("keeps GPS runs, skips and counts the rest", async () => {
    const { runs, skipped } = await loadRunStarts("k", "2026-11-03");
    expect(runs.map((r) => r.id)).toEqual(["i3"]);
    expect(skipped).toBe(2);
    expect(runs[0]).toMatchObject({
      date: "2026-11-02",
      name: "Loop",
      distance_m: 6000,
      climb_m: 30,
    });
    expect(runs[0]!.track).toEqual({
      coordinates: [SF, NEAR_SF],
      distance: [0, 170],
      altitude: [6, null],
    });
    expect(vi.mocked(listActivities).mock.calls[0]![1]).toEqual({
      oldest: "2026-05-07",
      newest: "2026-11-03",
    });
  });

  it("builds the track from corrected elevation when the activity has correction on (#509)", async () => {
    vi.mocked(listActivities).mockResolvedValue([
      { ...activities[0]!, use_elevation_correction: true },
    ] as IntervalsActivity[]);
    vi.mocked(loadIntervalsStreams).mockResolvedValue({
      ...streams,
      fixed_altitude: [50, 60, 70],
    } as IntervalsStreams);

    const { runs } = await loadRunStarts("k", "2026-11-03");

    expect(runs[0]!.track.altitude).toEqual([60, 70]);
    expect(vi.mocked(loadIntervalsStreams).mock.calls[0]![2]).toEqual([
      "latlng",
      "distance",
      "altitude",
      "fixed_altitude",
    ]);
  });

  it("gives a run the climb of the altitude its track holds, whichever that is (#682)", async () => {
    vi.mocked(listActivities).mockResolvedValue([
      {
        ...activities[0]!,
        use_elevation_correction: true,
        total_elevation_gain: 90,
      },
    ] as IntervalsActivity[]);
    const climbTo = (top: number) =>
      Array.from({ length: 101 }, (_, i) => (i * top) / 100);
    const read = (recorded: number, corrected: number) => {
      vi.mocked(loadIntervalsStreams).mockResolvedValue({
        time: climbTo(300),
        moving: climbTo(0).map(() => true),
        length: 101,
        distance: climbTo(1000),
        latlng: climbTo(0.01).map((d) => [-33.9 + d, 151.2]),
        altitude: climbTo(recorded),
        fixed_altitude: climbTo(corrected),
      } as IntervalsStreams);
      return Promise.all([
        loadRunStarts("k", "2026-11-03").then(({ runs }) => runs[0]!),
        // The track index's own version of the same run.
        loadRunStarts("k", "2026-11-03", undefined, "all").then(
          ({ runs }) => runs[0]!,
        ),
      ]);
    };

    for (const run of await read(30, 85)) {
      expect(run.track.altitude.at(-1)).toBe(30);
      expect(run.climb_m).toBe(30);
    }
    for (const run of await read(80, 85)) {
      expect(run.track.altitude.at(-1)).toBe(85);
      expect(run.climb_m).toBe(90);
    }
  });

  it("keeps the recorded altitude when correction is off, or the corrected stream is missing (#509)", async () => {
    vi.mocked(listActivities).mockResolvedValue([
      { ...activities[0]!, use_elevation_correction: false },
      { ...activities[3]!, use_elevation_correction: true },
    ] as IntervalsActivity[]);
    vi.mocked(loadIntervalsStreams).mockImplementation(async (_key, id) =>
      id === "i3"
        ? ({ ...streams, fixed_altitude: [50, 60, 70] } as IntervalsStreams)
        : streams,
    );

    const { runs } = await loadRunStarts("k", "2026-11-03");

    expect(runs.map((r) => r.track.altitude)).toEqual([
      [6, null],
      [6, null],
    ]);
  });

  it("makes no stream read for an indoor run (#517)", async () => {
    vi.mocked(listActivities).mockResolvedValue([
      activities[0]!,
      { ...activities[1]!, trainer: true },
    ] as IntervalsActivity[]);

    const { runs, skipped } = await loadRunStarts("k", "2026-11-03");

    expect(runs.map((r) => r.id)).toEqual(["i3"]);
    expect(skipped).toBe(0);
    expect(
      vi.mocked(loadIntervalsStreams).mock.calls.map((call) => call[1]),
    ).toEqual(["i3"]);
  });

  it("carries a missing climb as null, not 0", async () => {
    vi.mocked(loadIntervalsStreams).mockResolvedValue(streams);
    const { runs } = await loadRunStarts("k", "2026-11-03");
    expect(runs.find((r) => r.id === "i0")?.climb_m).toBeNull();
  });

  it("fails on a rate limit and starts no further reads", async () => {
    const rateLimit = handledRateLimit("loadIntervalsStreams");
    vi.mocked(loadIntervalsStreams).mockRejectedValue(rateLimit);
    await expect(loadRunStarts("k", "2026-11-03")).rejects.toBe(rateLimit);
    expect(vi.mocked(loadIntervalsStreams)).toHaveBeenCalledTimes(1);
  });

  it("fails on an upstream outage instead of counting the run skipped", async () => {
    const outage = new HttpError("intervals.icu API Error (502)", {
      status: 502,
      statusText: "Bad Gateway",
      data: "",
    });
    vi.mocked(loadIntervalsStreams).mockRejectedValue(outage);
    await expect(loadRunStarts("k", "2026-11-03")).rejects.toBe(outage);
  });

  it("rethrows a cancelled call instead of counting it skipped", async () => {
    vi.mocked(loadIntervalsStreams).mockRejectedValue(
      new CallCancelledError("Reading runs"),
    );
    await expect(loadRunStarts("k", "2026-11-03")).rejects.toBeInstanceOf(
      CallCancelledError,
    );
  });

  it("rethrows an abort error", async () => {
    vi.mocked(loadIntervalsStreams).mockRejectedValue(
      new DOMException("aborted", "AbortError"),
    );
    await expect(loadRunStarts("k", "2026-11-03")).rejects.toThrow("aborted");
  });
});

describe("loadRunStarts with the track index", () => {
  const TODAY = "2026-11-03";
  const streams = {
    time: [0, 60, 120],
    moving: [true, true, true],
    length: 3,
    latlng: [SF, NEAR_SF, SF],
    distance: [0, 170, 340],
    altitude: [5, 6, 5],
  } as IntervalsStreams;
  const row = (id: string, date: string, over: object = {}) =>
    ({
      id,
      type: "Run",
      start_date_local: `${date}T07:00:00`,
      name: `Run ${id}`,
      distance: 6000,
      analyzed: "a",
      ...over,
    }) as IntervalsActivity;
  const known = (
    id: string,
    date: string,
    over: Partial<IndexedRun> = {},
  ): IndexedRun => ({
    id,
    start: `${date}T07:00:00`,
    name: `Stored ${id}`,
    distance_m: 6000,
    climb_m: 12,
    gap_model: null,
    temperature_c: 17,
    analyzed: "a",
    corrected: false,
    read: { analyzed: "a", corrected: false, track: true },
    ...over,
  });
  const store = async (runs: IndexedRun[], listed = true) => {
    for (const r of runs)
      if (r.read?.track)
        await writeTrack(r.id, storedTrack({}, streams)!, r.read);
    await writeTrackIndex({
      listed,
      runs: new Map(runs.map((r) => [r.id, r])),
    });
  };
  const load = (window: "recent" | "all" = "all") =>
    loadRunStarts("k", TODAY, undefined, window);

  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "run-history-"));
    vi.stubEnv("DATA_DIR", dir);
    vi.stubEnv("TRACK_INDEX", "on");
    vi.stubEnv("INTERVALS_API_KEY", "k");
    vi.mocked(listActivities).mockResolvedValue([row("i3", "2026-11-02")]);
    vi.mocked(loadIntervalsStreams).mockReset().mockResolvedValue(streams);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it("reads indexed runs from disk with no stream request, past the 180 days", async () => {
    await store([
      known("i1", "2025-02-01"),
      known("i3", "2026-11-02"),
      known("i2", "2026-01-10"),
    ]);

    const loaded = await load();

    expect(loadIntervalsStreams).not.toHaveBeenCalled();
    expect(loaded.runs.map((r) => r.id)).toEqual(["i3", "i2", "i1"]);
    expect(addDays(TODAY, -HISTORY_DAYS) > "2026-01-10").toBe(true);
    expect(sameRoute(loaded.runs[0]!.track, loaded.runs[2]!.track)).toBe(true);
    // A recent run's name is its list row's.
    expect(loaded.runs.map((r) => r.name)).toEqual([
      "Run i3",
      "Stored i2",
      "Stored i1",
    ]);
    expect(loaded.history?.recent.map((r) => r.id)).toEqual(["i3"]);
    expect(historyScope(loaded)).toEqual({
      scope: "all",
      from: "2025-02-01",
      waiting: 0,
    });
    expect(historyNote(loaded.history)).toBeNull();
  });

  it("gives a recent read what it gives with the index off: full tracks, recent runs only", async () => {
    await store([known("i1", "2025-02-01"), known("i3", "2026-11-02")]);
    const loaded = await load("recent");
    expect(loaded.runs.map((r) => r.id)).toEqual(["i3"]);
    expect(loaded.history).toBeUndefined();
    expect(loadIntervalsStreams).toHaveBeenCalledTimes(1);
    vi.stubEnv("TRACK_INDEX", "off");
    expect(await load("recent")).toEqual(loaded);
  });

  it("reads the streams of a recent run that changed, or whose file is gone", async () => {
    vi.mocked(listActivities).mockResolvedValue([
      row("i5", "2026-11-03"),
      row("i4", "2026-11-02", { analyzed: "b" }),
      row("i3", "2026-11-01", { use_elevation_correction: true }),
      row("i2", "2026-10-31"),
      row("i1", "2026-10-30"),
    ]);
    await store(["i1", "i2", "i3", "i4"].map((id) => known(id, "2026-10-30")));
    await deleteTrack("i2");
    await load();
    expect(
      vi.mocked(loadIntervalsStreams).mock.calls.map((call) => call[1]),
    ).toEqual(["i5", "i4", "i3", "i2"]);
  });

  it("skips a recent run the index knows has no GPS", async () => {
    await store([
      known("i3", "2026-11-02", {
        read: { analyzed: "a", corrected: false, track: false },
      }),
    ]);
    expect(await load()).toMatchObject({ runs: [], skipped: 1 });
    expect(loadIntervalsStreams).not.toHaveBeenCalled();
  });

  it("leaves out runs after the asked day, and a deleted one the last fill still had", async () => {
    await store([
      known("i9", "2026-11-04"),
      known("i8", "2026-10-01"),
      known("i3", "2026-11-02"),
    ]);
    expect((await load()).runs.map((r) => r.id)).toEqual(["i3"]);
  });

  it("says how far back it goes while runs are missing", async () => {
    await store([
      known("i5", "2026-03-01"),
      known("i4", "2026-02-01", { read: null }),
      known("i2", "2025-06-01"),
      known("i1", "2025-02-01", { read: null }),
    ]);
    const loaded = await load();
    // i2 is searched too, but the history is whole only down to i5.
    expect(loaded.runs.map((r) => r.id)).toEqual(["i3", "i5", "i2"]);
    expect(historyScope(loaded)).toEqual({
      scope: "all",
      from: "2026-03-01",
      waiting: 2,
    });
    expect(historyNote(loaded.history)).toBe(
      "The track history is still being filled: for now it goes back to 2026-03-01, and 2 older runs are not in it yet. Counts, ranks, bests and trends can change until it is done: ask again later.",
    );
  });

  it("counts a run past the newest 40 that the index does not know yet, or lost the file of", async () => {
    vi.mocked(listActivities).mockResolvedValue(
      Array.from({ length: MAX_HISTORY_RUNS + 2 }, (_, i) =>
        row(`i${100 - i}`, addDays(TODAY, -i)),
      ),
    );
    await store([known("i60", addDays(TODAY, -40))]);
    await deleteTrack("i60");
    const { runs, history } = await load();
    expect(runs).toHaveLength(MAX_HISTORY_RUNS);
    expect(history).toMatchObject({
      from: addDays(TODAY, 1 - MAX_HISTORY_RUNS),
      waiting: 2,
    });
  });

  it("reads recent runs as before, and says so, until the first listing is stored", async () => {
    const loaded = await load();
    expect(loaded.runs.map((r) => r.id)).toEqual(["i3"]);
    expect(historyScope(loaded)).toMatchObject({ scope: "all", waiting: null });
    expect(historyNote(loaded.history)).toBe(
      "The track history is still being built: for now it goes back to 2026-11-02. Counts, ranks, bests and trends can change until it is done: ask again later.",
    );
    await store([known("i1", "2025-02-01")], false);
    expect((await load()).history?.waiting).toBeNull();
  });

  it("is a recent read when the directory cannot be used, so nothing is being built", async () => {
    await writeFile(join(dir, "file"), "");
    vi.stubEnv("DATA_DIR", join(dir, "file"));
    await expect(openTrackIndex()).rejects.toThrow();
    const loaded = await load();
    expect(loaded.runs.map((r) => r.id)).toEqual(["i3"]);
    expect(historyScope(loaded)).toEqual({
      scope: "recent",
      from: "2026-11-02",
      waiting: null,
    });
    expect(historyNote(loaded.history)).toBeNull();

    vi.stubEnv("DATA_DIR", dir);
    await store([known("i1", "2025-02-01")]);
    expect(historyScope(await load()).scope).toBe("all");
  });

  it("gives a clock, heart rate, GAP and the temperature on either path", async () => {
    vi.mocked(loadIntervalsStreams).mockResolvedValue({
      ...streams,
      heartrate: [140, null, 150],
    });
    vi.mocked(listActivities).mockResolvedValue([
      row("i3", "2026-11-02", { average_temp: 21 }),
    ]);
    await store([known("i1", "2025-02-01")]);
    const [fresh, stored] = (await load()).runs;
    expect(fresh).toMatchObject({
      id: "i3",
      temperature_c: 21,
      track: {
        time: [0, 60, 120],
        moving: [0, 60, 120],
        heartrate: [140, null, 150],
        gap: { seconds: [0, 60, 120] },
      },
    });
    expect(stored).toMatchObject({
      id: "i1",
      temperature_c: 17,
      track: { time: [0, 60, 120], heartrate: null },
    });
  });

  it("gives a recent run the same track before and after the fill stores it", async () => {
    // A bend at 1 Hz with a stop in it, and more decimals than the index keeps.
    const steps = Array.from({ length: 240 }, (_, t) => t);
    const at = (t: number) => (t < 100 ? t : Math.max(100, t - 30));
    const bend = {
      time: steps,
      moving: steps.map((t) => t <= 100 || t > 130),
      length: steps.length,
      latlng: steps.map((t) => [
        SF[0] + 0.0031234567 * Math.sin(at(t) / 70),
        SF[1] + 0.0031234567 * Math.cos(at(t) / 70),
      ]),
      distance: steps.map((t) => at(t) * 3.4567),
      altitude: steps.map((t) => 5 + at(t) / 17),
      heartrate: steps.map((t) => (t === 7 ? null : 140 + (t % 9))),
    } as IntervalsStreams;
    vi.mocked(loadIntervalsStreams).mockResolvedValue(bend);
    const ids = ["i3", "i2"];
    vi.mocked(listActivities).mockResolvedValue(
      ids.map((id) => row(id, "2026-11-02")),
    );
    const tracks = async () => (await load()).runs.map((r) => r.track);

    const before = await tracks();
    expect(before[0]!.coordinates.length).toBeLessThan(steps.length);
    for (const stored of [["i3"], ids]) {
      await store(stored.map((id) => known(id, "2026-11-02")));
      for (const id of stored)
        await writeTrack(id, storedTrack({}, bend)!, {
          analyzed: "a",
          corrected: false,
        });
      vi.mocked(loadIntervalsStreams).mockClear();
      expect(await tracks()).toEqual(before);
      expect(loadIntervalsStreams).toHaveBeenCalledTimes(2 - stored.length);
    }
  });

  it("does not read the index once it is turned off", async () => {
    await store([known("i1", "2025-02-01"), known("i3", "2026-11-02")]);
    vi.stubEnv("TRACK_INDEX", "off");
    const loaded = await load();
    expect(loaded.runs.map((r) => r.id)).toEqual(["i3"]);
    expect(loadIntervalsStreams).toHaveBeenCalledTimes(1);
    expect(historyScope(loaded)).toEqual({
      scope: "recent",
      from: "2026-11-02",
      waiting: null,
    });
    expect(historyNote(loaded.history)).toBeNull();
  });

  it("names no date for a history that is whole back to nowhere yet", () => {
    expect(historyNote({ recent: [], from: null, waiting: 1 })).toBe(
      "The track history is still being filled: 1 older run is not in it yet. Counts, ranks, bests and trends can change until it is done: ask again later.",
    );
  });
});
