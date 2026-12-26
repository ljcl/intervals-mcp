import { copyFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handledRateLimit } from "./__fixtures__/errors";
import { runInCallScope } from "./callScope";
import { HttpError, intervalsApi } from "./fetchClient";
import { type IntervalsActivity, listActivities } from "./intervalsClient";
import {
  type IntervalsStreams,
  IntervalsStreamsUnavailableError,
  loadIntervalsStreams,
} from "./intervalsStreams";
import {
  EMPTY_YEARS,
  FILL_DAY_REQUESTS,
  FILL_PAUSE_MS,
  fillTrackIndex,
  MAX_FAILURES,
  resetTrackIndexFill,
  startTrackIndexFill,
} from "./trackIndexFill";
import { readTrack, readTrackIndex, tracksDir } from "./trackStore";

vi.mock("./intervalsClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./intervalsClient")>()),
  listActivities: vi.fn(),
}));
vi.mock("./intervalsStreams", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./intervalsStreams")>()),
  loadIntervalsStreams: vi.fn(),
}));

const T0 = Date.parse("2026-11-03T00:00:00Z");
const HOUR = 3_600_000;
const streams = {
  time: [0, 60],
  moving: [true, true],
  length: 2,
  latlng: [
    [37.79, -122.39],
    [37.8, -122.39],
  ],
  distance: [0, 1112],
  altitude: [5, 6],
  fixed_altitude: [50, 60],
} as IntervalsStreams;
const outage = () =>
  new HttpError("intervals.icu API Error (502)", {
    status: 502,
    statusText: "Bad Gateway",
    data: "",
  });

let dir: string;
let rows: IntervalsActivity[];
let log: ReturnType<typeof vi.spyOn>;
const row = (id: string, date: string, over: object = {}) =>
  ({
    id,
    type: "Run",
    start_date_local: `${date}T07:00:00`,
    name: `Run ${id}`,
    distance: 6000,
    analyzed: "2026-11-01T00:00:00Z",
    ...over,
  }) as IntervalsActivity;
const readIds = () =>
  vi.mocked(loadIntervalsStreams).mock.calls.map((call) => call[1]);
const sleep = vi.fn(async (_ms: number) => {});
const fill = (now = T0) => fillTrackIndex({ now: () => now, sleep });
const lines = () => log.mock.calls.map(([m]: unknown[]) => String(m));

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "track-fill-"));
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("TRACK_INDEX", "on");
  vi.stubEnv("INTERVALS_API_KEY", "k");
  vi.stubEnv("TZ", "Etc/UTC");
  resetTrackIndexFill();
  sleep.mockReset().mockResolvedValue(undefined);
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  rows = [row("i2", "2026-11-01"), row("i1", "2024-02-01")];
  vi.mocked(listActivities)
    .mockReset()
    .mockImplementation(async (_key, { oldest, newest }) =>
      rows.filter((r) => {
        const date = r.start_date_local.slice(0, 10);
        return date >= oldest && date <= newest;
      }),
    );
  vi.mocked(loadIntervalsStreams).mockReset().mockResolvedValue(streams);
});
afterEach(async () => {
  log.mockRestore();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

describe("fillTrackIndex", () => {
  it("does nothing while the index is off", async () => {
    vi.stubEnv("TRACK_INDEX", "off");
    expect(await fill()).toBe("off");
    expect(listActivities).not.toHaveBeenCalled();
    expect(await readdir(dir)).toEqual([]);
  });

  it("lists the whole history and reads every outdoor run, newest first", async () => {
    rows.push(
      row("i3", "2026-10-01", { type: "Ride" }),
      row("i4", "2026-10-02", { trainer: true }),
    );
    expect(await fill()).toBe("done");
    expect(readIds()).toEqual(["i2", "i1"]);
    // The years with activities, then EMPTY_YEARS without.
    expect(listActivities).toHaveBeenCalledTimes(3 + EMPTY_YEARS);
    expect(vi.mocked(listActivities).mock.calls[0]![1]).toEqual({
      oldest: "2025-11-04",
      newest: "2026-11-03",
    });
    const index = (await readTrackIndex())!;
    expect(index.listed).toBe(true);
    expect([...index.runs.keys()].sort()).toEqual(["i1", "i2"]);
    expect((await readTrack("i1"))?.distance).toEqual([0, 1112]);
  });

  it("sends one request at a time, with a pause before each, no retry and no cached copy", async () => {
    let open = 0;
    vi.mocked(loadIntervalsStreams).mockImplementation(async () => {
      open += 1;
      expect(open).toBe(1);
      await Promise.resolve();
      open -= 1;
      return streams;
    });
    await fill();
    const requests =
      vi.mocked(listActivities).mock.calls.length + readIds().length;
    expect(sleep.mock.calls).toEqual(
      Array.from({ length: requests }, () => [FILL_PAUSE_MS]),
    );
    const options = { skipCache: true, noRetry: true };
    expect(vi.mocked(listActivities).mock.calls[0]![3]).toEqual(options);
    expect(vi.mocked(loadIntervalsStreams).mock.calls[0]![3]).toEqual(options);
  });

  it("sends nothing while a tool call runs", async () => {
    let finish!: () => void;
    const call = runInCallScope(
      {},
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    let waits = 0;
    sleep.mockImplementation(async () => {
      waits += 1;
      if (waits < 5) expect(listActivities).not.toHaveBeenCalled();
      if (waits === 4) {
        finish();
        await call;
      }
    });
    expect(await fill()).toBe("done");
    expect(waits).toBeGreaterThan(5);
  });

  it("holds a call up by one request at most: the one already sent", async () => {
    let finish!: () => void;
    let call: Promise<void> | undefined;
    vi.mocked(loadIntervalsStreams).mockImplementation(async () => {
      call ??= runInCallScope(
        {},
        () => new Promise<void>((resolve) => (finish = resolve)),
      );
      return streams;
    });
    let waits = 0;
    sleep.mockImplementation(async () => {
      if (!call || waits > 3) return;
      waits += 1;
      expect(readIds()).toEqual(["i2"]);
      if (waits > 3) {
        finish();
        await call;
      }
    });
    expect(await fill()).toBe("done");
    expect(readIds()).toEqual(["i2", "i1"]);
  });

  it("carries on after a restart with the runs that are left", async () => {
    vi.mocked(loadIntervalsStreams)
      .mockResolvedValueOnce(streams)
      .mockRejectedValue(handledRateLimit("loadIntervalsStreams"));
    expect(await fill()).toBe("stopped");
    expect(readIds()).toEqual(["i2", "i1"]);

    resetTrackIndexFill();
    vi.mocked(loadIntervalsStreams).mockReset().mockResolvedValue(streams);
    expect(await fill()).toBe("done");
    expect(readIds()).toEqual(["i1"]);
  });

  it("lists only the last year on the hourly pass, and everything again after a day", async () => {
    await fill();
    vi.mocked(listActivities).mockClear();
    rows.unshift(row("i5", "2026-11-03"));
    expect(await fill(T0 + HOUR)).toBe("done");
    expect(listActivities).toHaveBeenCalledTimes(1);
    expect(readIds()).toEqual(["i2", "i1", "i5"]);
    await fill(T0 + 25 * HOUR);
    expect(vi.mocked(listActivities).mock.calls.length).toBeGreaterThan(2);
  });

  it("reads a run again when its analysis time or elevation correction changes, and takes the name from the row", async () => {
    await fill();
    expect((await readTrack("i2"))?.altitude).toEqual([5, 6]);
    vi.mocked(loadIntervalsStreams).mockClear();

    rows[0] = { ...rows[0]!, name: "Renamed" };
    await fill(T0 + HOUR);
    expect(readIds()).toEqual([]);
    expect((await readTrackIndex())?.runs.get("i2")?.name).toBe("Renamed");

    rows[0] = { ...rows[0]!, use_elevation_correction: true };
    await fill(T0 + 2 * HOUR);
    expect(readIds()).toEqual(["i2"]);
    expect((await readTrack("i2"))?.altitude).toEqual([50, 60]);

    rows[0] = { ...rows[0]!, analyzed: "2026-11-03T01:00:00Z" };
    await fill(T0 + 3 * HOUR);
    expect(readIds()).toEqual(["i2", "i2"]);
  });

  it("reads missing runs before changed ones", async () => {
    await fill();
    vi.mocked(loadIntervalsStreams).mockClear();
    rows = rows.map((r) => ({ ...r, analyzed: "2026-11-03T01:00:00Z" }));
    rows.push(row("i0", "2023-05-01"));
    await fill(T0 + 25 * HOUR);
    expect(readIds()).toEqual(["i0", "i2", "i1"]);
  });

  it("drops a deleted run and its file", async () => {
    await fill();
    rows = [rows[1]!];
    await fill(T0 + HOUR);
    expect([...(await readTrackIndex())!.runs.keys()]).toEqual(["i1"]);
    expect(await readdir(tracksDir())).not.toContain("i2.json");
  });

  it("drops nothing from a window whose listing failed", async () => {
    await fill();
    rows = [];
    vi.mocked(listActivities)
      .mockReset()
      .mockResolvedValueOnce([])
      .mockRejectedValue(outage());
    await fill(T0 + 25 * HOUR);
    // The first year was listed whole, so i2 went; i1's year was not.
    expect([...(await readTrackIndex())!.runs.keys()]).toEqual(["i1"]);
    expect(await readTrack("i1")).not.toBeNull();
  });

  it("keeps a run without GPS or streams as read, so it is not asked for again", async () => {
    vi.mocked(loadIntervalsStreams).mockImplementation(async (_key, id) => {
      if (id === "i1") throw new IntervalsStreamsUnavailableError(id);
      return { ...streams, latlng: undefined };
    });
    expect(await fill()).toBe("done");
    expect(await fill(T0 + HOUR)).toBe("done");
    expect(readIds()).toEqual(["i2", "i1"]);
    expect((await readTrackIndex())?.runs.get("i1")?.read?.track).toBe(false);
  });

  it("stops at a rate limit and holds off for at least an hour", async () => {
    vi.mocked(loadIntervalsStreams).mockRejectedValue(
      handledRateLimit("loadIntervalsStreams"),
    );
    expect(await fill()).toBe("stopped");
    expect(readIds()).toHaveLength(1);
    vi.mocked(listActivities).mockClear();
    expect(await fill(T0 + HOUR - 1)).toBe("held");
    expect(listActivities).not.toHaveBeenCalled();
    vi.mocked(loadIntervalsStreams).mockResolvedValue(streams);
    expect(await fill(T0 + HOUR)).toBe("done");
  });

  it("reads nothing after a rate limit on the listing", async () => {
    vi.mocked(listActivities).mockRejectedValue(
      handledRateLimit("listActivities"),
    );
    expect(await fill()).toBe("stopped");
    expect(readIds()).toEqual([]);
    expect(await fill(T0 + 1)).toBe("held");
  });

  it("goes past one run that fails, gives up in an outage, and tries those runs last", async () => {
    rows = Array.from({ length: 6 }, (_, i) =>
      row(`i${i}`, `2026-10-0${i + 1}`),
    );
    vi.mocked(loadIntervalsStreams).mockRejectedValueOnce(outage());
    expect(await fill()).toBe("stopped");
    expect(readIds()).toHaveLength(6);
    expect((await readTrackIndex())?.runs.get("i5")?.read).toBeNull();

    vi.mocked(loadIntervalsStreams).mockReset().mockRejectedValue(outage());
    rows = rows.map((r) => ({ ...r, analyzed: "later" }));
    expect(await fill(T0 + HOUR)).toBe("stopped");
    expect(readIds()).toEqual(["i4", "i3", "i2"]);
    expect(MAX_FAILURES).toBe(3);
  });

  it("leaves intervals.icu's daily limit to the calls", async () => {
    vi.spyOn(intervalsApi, "getAttemptCounts").mockReturnValue({
      last15Minutes: 0,
      utcDay: FILL_DAY_REQUESTS,
      utcDate: "2026-11-03",
    });
    expect(await fill()).toBe("stopped");
    expect(readIds()).toEqual([]);
  });

  it("reads no track when the directory cannot be written", async () => {
    vi.stubEnv("DATA_DIR", join(dir, "file"));
    await writeFile(join(dir, "file"), "");
    expect(await fill()).toBe("stopped");
    expect(listActivities).not.toHaveBeenCalled();
    expect(readIds()).toEqual([]);
    expect(lines().at(-1)).toMatch(/^Track index: stopped \((ENOTDIR|EEXIST)/);
  });

  it("reads a damaged track again once a read has found it", async () => {
    await fill();
    await writeFile(join(tracksDir(), "i1.json"), "");
    resetTrackIndexFill();
    vi.mocked(loadIntervalsStreams).mockClear();
    expect(await readTrack("i1")).toBeNull();
    expect(await fill(T0 + HOUR)).toBe("done");
    expect(readIds()).toEqual(["i1"]);
    expect(await readTrack("i1")).not.toBeNull();
    await fill(T0 + 2 * HOUR);
    expect(readIds()).toEqual(["i1"]);
  });

  it("lists the whole history again when the directory is deleted while it is on", async () => {
    await fill();
    await rm(tracksDir(), { recursive: true });
    vi.mocked(loadIntervalsStreams).mockClear();
    expect(await fill(T0 + HOUR)).toBe("done");
    expect(readIds()).toEqual(["i2", "i1"]);
    expect((await readTrackIndex())?.listed).toBe(true);
  });

  it("rebuilds a lost index from the tracks, with no stream request, and drops the tracks of no run", async () => {
    await fill();
    await rm(join(tracksDir(), "index.json"));
    await copyFile(join(tracksDir(), "i1.json"), join(tracksDir(), "i77.json"));
    vi.mocked(loadIntervalsStreams).mockClear();
    // Until the whole history is listed, no file is taken to be a stray.
    vi.mocked(listActivities).mockRejectedValueOnce(outage());
    await fill(T0 + HOUR);
    expect(await readdir(tracksDir())).toHaveLength(4);

    expect(await fill(T0 + 2 * HOUR)).toBe("done");
    expect(readIds()).toEqual([]);
    expect((await readdir(tracksDir())).sort()).toEqual([
      "i1.json",
      "i2.json",
      "index.json",
    ]);
  });

  it("joins a pass that is running", async () => {
    const first = fill();
    expect(fill()).toBe(first);
    await first;
  });
});

describe("startTrackIndexFill", () => {
  it("says it is off, and that tracks from before are still there", async () => {
    vi.stubEnv("TRACK_INDEX", "off");
    await startTrackIndexFill();
    expect(lines().at(-1)).toContain("off (set TRACK_INDEX=on");
    vi.stubEnv("TRACK_INDEX", "on");
    await fill();
    vi.stubEnv("TRACK_INDEX", "off");
    await startTrackIndexFill();
    expect(lines().at(-1)).toContain("still holds 2 run tracks");
  });

  it("starts a pass at once and then every hour", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
    // Files are read in real time and the pauses in fake time, so the wait is
    // bounded by the clock: a busy CI runner can spend any number of turns
    // before one read ends.
    const listings = async (count: number) => {
      const { calls } = vi.mocked(listActivities).mock;
      const deadline = Date.now() + 10_000;
      while (calls.length < count && Date.now() < deadline) {
        await new Promise((resolve) => setImmediate(resolve));
        vi.advanceTimersByTime(FILL_PAUSE_MS / 100);
      }
      expect(calls).toHaveLength(count);
    };
    try {
      vi.mocked(listActivities).mockRejectedValue(outage());
      await startTrackIndexFill();
      await listings(1);
      await fillTrackIndex({ sleep });
      vi.mocked(listActivities).mockClear();
      vi.advanceTimersByTime(HOUR);
      await listings(1);
      await fillTrackIndex({ sleep });
    } finally {
      vi.useRealTimers();
    }
  }, 30_000);
});
