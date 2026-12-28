import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handledNotFound } from "../__fixtures__/errors";
import {
  type Metres,
  type PathOptions,
  pathStreams,
} from "../__fixtures__/pathRun";
import {
  getActivity,
  getActivityStreams,
  type IntervalsActivity,
  listActivities,
} from "../intervalsClient";
import { loadIntervalsStreams } from "../intervalsStreams";
import { placeNear, routeOsmStats } from "../osmIndex";
import { TIMED_STREAM_TYPES } from "../startClusters";
import { storedTrack, writeTrack, writeTrackIndex } from "../trackStore";
import { getCorridorEffortsTool } from "./getCorridorEfforts";
import { manageCorridorsTool } from "./manageCorridors";
import { CorridorEffortsOutputSchema } from "./outputs";

vi.mock("../intervalsClient", async (o) => ({
  ...(await o<typeof import("../intervalsClient")>()),
  getActivity: vi.fn(),
  getActivityStreams: vi.fn(),
  listActivities: vi.fn(),
}));
vi.mock("../osmIndex", async (o) => ({
  ...(await o<typeof import("../osmIndex")>()),
  routeOsmStats: vi.fn(() => null),
  placeNear: vi.fn(() => null),
}));

const EAST: Metres[] = [
  [0, 0],
  [2000, 0],
];
const WEST: Metres[] = [
  [2000, 0],
  [0, 0],
];
const AWAY: Metres[] = [
  [0, 3000],
  [2000, 3000],
];

/** Each run: id, date, path and how it was run. Newest first. */
const RUNS: Record<string, [string, Metres[], PathOptions?]> = {
  i5: ["2026-11-01", EAST, { speed: 4.02, stops: [{ at_m: 900, seconds: 5 }] }],
  i4: ["2026-10-20", WEST, { speed: 5 }],
  i3: ["2026-10-10", EAST, { speed: 4, heartrate: null }],
  i2: ["2026-10-01", AWAY],
  i1: ["2026-09-20", EAST, { speed: 3.8, altitude: null }],
  // Older than a recent read reaches.
  i0: ["2025-03-01", EAST, { speed: 4.5 }],
};
const row = (id: string) =>
  ({
    id,
    type: "Run",
    name: `Run ${id}`,
    start_date_local: `${RUNS[id]![0]}T07:00:00`,
    distance: 2000,
    analyzed: "a",
    average_temp: 18,
  }) as unknown as IntervalsActivity;

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "corridor-efforts-"));
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("TRACK_INDEX", "off");
  vi.stubEnv("INTERVALS_API_KEY", "k");
  vi.stubEnv("TZ", "Etc/GMT");
  vi.useFakeTimers({ now: new Date("2026-11-03T00:00:00Z"), toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(placeNear).mockReset().mockReturnValue(null);
  vi.mocked(routeOsmStats).mockReset().mockReturnValue(null);
  vi.mocked(getActivity)
    .mockReset()
    .mockImplementation(async (_key, id) => row(id));
  vi.mocked(getActivityStreams)
    .mockReset()
    .mockImplementation(async (_key, id) =>
      pathStreams(RUNS[id]![1], RUNS[id]![2]),
    );
  vi.mocked(listActivities)
    .mockReset()
    .mockImplementation(async (_key, { oldest, newest }) =>
      Object.keys(RUNS)
        .map(row)
        .filter((r) => {
          const date = r.start_date_local.slice(0, 10);
          return date >= oldest && date <= newest;
        }),
    );
  await save("River path", 0.5, 1.5);
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

async function save(name: string, from_km: number, to_km: number) {
  const result = await manageCorridorsTool.execute(
    { action: "add", name, activity: { id: "i3", from_km, to_km } },
    "k",
  );
  return (result as { structuredContent: { corridor: { route_id: string } } })
    .structuredContent.corridor.route_id;
}

async function call(args: { corridor?: string; id?: string }) {
  const result = await getCorridorEffortsTool.execute(args, "k");
  const text = result.content[0]!.text;
  expect((result as { isError?: boolean }).isError, text).toBeUndefined();
  const { structuredContent } = result as { structuredContent: unknown };
  return { text, out: CorridorEffortsOutputSchema.parse(structuredContent) };
}

describe("get-corridor-efforts", () => {
  it("times every run over a named corridor, each direction ranked on its own", async () => {
    const { text, out } = await call({ corridor: "river  PATH" });
    const [stored, reverse] = out.corridors[0]!.directions;
    expect(stored).toMatchObject({ direction: "stored", total: 3, ranked: 3 });
    // 254 s with a 5 s stop, 250 s and 263 s over 1 km, where the time to run 15 m is 3.75 s.
    expect(
      stored!.efforts.map((e) => [
        e.activity_id,
        e.elapsed_s,
        e.moving_s,
        e.rank,
        e.level_with,
      ]),
    ).toEqual([
      ["i5", 254, 249, 2, 0],
      ["i3", 250, 250, 1, 0],
      ["i1", 263, 263, 3, 0],
    ]);
    expect(stored!.best?.activity_id).toBe("i3");
    expect(stored!.latest).toMatchObject({
      activity_id: "i5",
      temperature_c: 18,
      previous: { activity_id: "i3", change_s: 4, verdict: "slower" },
    });
    // No heart rate, no elevation: the rows stay.
    expect(stored!.efforts[1]).toMatchObject({
      average_hr: null,
      efficiency: null,
    });
    expect(stored!.efforts[2]).toMatchObject({
      gap_min_per_km: null,
      efficiency_basis: "pace",
    });
    expect(reverse).toMatchObject({ direction: "reverse", total: 1 });
    expect(reverse!.efforts[0]).toMatchObject({ activity_id: "i4", rank: 1 });
    expect(text).toContain("4:14 (4:09 moving)");
    expect(text).toContain("rank 1 of 3");
    expect(text).toContain(
      "History: only the 5 outdoor GPS runs back to 2026-09-20 (at most 40 in 180 days), so older efforts are not counted.",
    );
    expect(out.history).toEqual({
      scope: "recent",
      from: "2026-09-20",
      waiting: null,
    });
  });

  it("names each effort's GAP model, and warns when one corridor has two (#682)", async () => {
    const warning = "On River path, GAP comes from two models";
    expect((await call({ corridor: "River path" })).text).not.toContain(
      warning,
    );
    vi.mocked(listActivities).mockImplementation(async () =>
      ["i5", "i3"].map((id) => ({ ...row(id), gap_model: "STRAVA_RUN" })),
    );
    // Only i5 has intervals.icu's own grade-adjusted speed.
    vi.mocked(getActivityStreams).mockImplementation(async (_key, id) => {
      const streams = pathStreams(RUNS[id]![1], RUNS[id]![2]);
      const { data } = streams.find((s) => s.type === "time")!;
      return id === "i5"
        ? [...streams, { type: "ga_velocity", data: data.map(() => 4) }]
        : streams;
    });

    const { text, out } = await call({ corridor: "River path" });
    expect(
      out.corridors[0]!.directions[0]!.efforts.map((e) => [
        e.activity_id,
        e.gap_model,
      ]),
    ).toEqual([
      ["i5", "strava"],
      ["i3", "minetti"],
    ]);
    expect(out.warnings.join()).toContain(warning);
    expect(text).toMatch(/GAP \d:\d\d \/km \(Minetti\)/);
  });

  it("reads the whole history from the track index, with no stream request", async () => {
    vi.stubEnv("TRACK_INDEX", "on");
    const runs = await Promise.all(
      Object.keys(RUNS).map(async (id) => {
        const streams = await loadIntervalsStreams("k", id, TIMED_STREAM_TYPES);
        const source = { analyzed: "a", corrected: false };
        await writeTrack(id, storedTrack({}, streams)!, source);
        return {
          id,
          start: `${RUNS[id]![0]}T07:00:00`,
          name: `Run ${id}`,
          distance_m: 2000,
          climb_m: null,
          gap_model: null,
          temperature_c: 12,
          ...source,
          read: { ...source, track: true },
        };
      }),
    );
    await writeTrackIndex({
      listed: true,
      runs: new Map(runs.map((r) => [r.id, r])),
    });
    vi.mocked(getActivityStreams).mockClear();

    const { text, out } = await call({ corridor: "River path" });

    expect(getActivityStreams).not.toHaveBeenCalled();
    const [stored] = out.corridors[0]!.directions;
    expect(stored!.best).toMatchObject({
      activity_id: "i0",
      elapsed_s: 222,
      temperature_c: 12,
      gap_min_per_km: "3:42",
      average_hr: 150,
    });
    expect(stored!.trend).toBeNull();
    expect(text).toContain(
      "History: 6 outdoor GPS runs, complete back to 2025-03-01.",
    );
  });

  it("counts the runs that follow most of it but miss an end or leave the line", async () => {
    const paths = [
      EAST,
      // Turns off 200 m before the end.
      [
        [0, 0],
        [1300, 0],
        [1300, 900],
      ],
      AWAY,
      // Beside the line: timed, though it is over 20 m off it.
      [
        [0, 25],
        [2000, 25],
      ],
      WEST,
      // Past both ends, but round a block on the way.
      [
        [0, 0],
        [900, 0],
        [900, 80],
        [980, 80],
        [980, 0],
        [2000, 0],
      ],
    ] as Metres[][];
    const ids = ["i5", "i4", "i3", "i2", "i1", "i0"];
    const use = (n: number[]) => {
      vi.mocked(listActivities).mockResolvedValue(n.map((i) => row(ids[i]!)));
      vi.mocked(getActivityStreams).mockImplementation(async (_key, id) =>
        pathStreams(paths[ids.indexOf(id)]!),
      );
    };
    use([0, 1, 2, 3, 4]);
    const some = await call({ corridor: "River path" });
    expect(some.out.corridors[0]).toMatchObject({
      partial_runs: 1,
      directions: [{ total: 2 }, { total: 1 }],
    });
    expect(some.text).toContain(
      "1 more run follows 80% or more of this line but misses an end or leaves the line on the way, so it is not timed.",
    );
    const one = await call({ id: "i5" });
    expect(one.out.corridors[0]!.partial_runs).toBeNull();
    expect(one.text).not.toContain("80% or more");

    use([0, 2, 3]);
    const all = await call({ corridor: "River path" });
    expect(all.out.corridors[0]!.partial_runs).toBe(0);
    expect(all.text).not.toContain("80% or more");

    use([1]);
    const only = await call({ corridor: "River path" });
    expect(only.out.corridors[0]).toMatchObject({
      partial_runs: 1,
      directions: [],
    });
    expect(only.text).toContain("  1 run follows 80% or more of this line");

    use([1, 5]);
    const both = await call({ corridor: "River path" });
    expect(both.out.corridors[0]).toMatchObject({
      partial_runs: 2,
      directions: [],
    });
    expect(both.text).toContain(
      "No run in the history follows it all the way from end to end.",
    );
    expect(both.text).toContain(
      "2 runs follow 80% or more of this line but miss an end or leave the line on the way, so they are not timed.",
    );
  });

  it("says that the trend leaves stops out, and gives both medians", async () => {
    const days = ["06", "05", "04", "03", "02", "01"];
    vi.mocked(listActivities).mockResolvedValue(
      days.map((d) => ({
        ...row("i3"),
        id: `t${d}`,
        start_date_local: `2026-10-${d}T07:00:00`,
      })),
    );
    vi.mocked(getActivityStreams).mockImplementation(async (_key, id) =>
      pathStreams(EAST, {
        stops: id > "t03" ? [{ at_m: 900, seconds: 40 }] : [],
      }),
    );
    const { text } = await call({ corridor: "River path" });
    expect(text).toContain(
      "Trend, stops left out: median 4:10 over the newest 3, 4:10 over the 3 before: level (with stops 4:50 and 4:10)",
    );
  });

  it("does not call the history complete while a newer run than all it has is missing", async () => {
    vi.stubEnv("TRACK_INDEX", "on");
    vi.setSystemTime(new Date("2027-11-03T00:00:00Z"));
    const source = { analyzed: "a", corrected: false };
    const streams = await loadIntervalsStreams("k", "i3", TIMED_STREAM_TYPES);
    await writeTrack("i3", storedTrack({}, streams)!, source);
    await writeTrackIndex({
      listed: true,
      runs: new Map(
        ["i5", "i3"].map((id) => [
          id,
          {
            id,
            start: `${RUNS[id]![0]}T07:00:00`,
            name: `Run ${id}`,
            distance_m: 2000,
            climb_m: null,
            gap_model: null,
            temperature_c: 12,
            ...source,
            read: id === "i3" ? { ...source, track: true } : null,
          },
        ]),
      ),
    });
    const { text, out } = await call({ corridor: "River path" });
    expect(out.history).toEqual({ scope: "all", from: null, waiting: 1 });
    expect(text).toContain("History: 1 outdoor GPS run, not complete yet.");
    expect(out.warnings).toEqual([
      "The track history is still being filled: 1 older run is not in it yet. Counts, ranks, bests and trends can change until it is done: ask again later.",
    ]);
  });

  it("lists the corridors one run covered with that run's rank in the history", async () => {
    await save("Start", 0.1, 0.4);
    await save("Far end", 1.55, 1.98);
    vi.mocked(placeNear).mockImplementation(([, lng]) =>
      lng > -122.38 ? "Pier" : "Mill",
    );
    const { text, out } = await call({ id: "i5" });
    expect(out.activity_id).toBe("i5");
    expect(out.corridors.map((c) => [c.name, c.ranks])).toEqual([
      ["Far end", true],
      ["River path", true],
      ["Start", false],
    ]);
    const river = out.corridors[1]!.directions;
    expect(river).toHaveLength(1);
    expect(river[0]).toMatchObject({ total: 3, ranked: 3, this_run: 1 });
    expect(river[0]!.efforts).toMatchObject([{ activity_id: "i5", rank: 2 }]);
    expect(out.corridors[2]!.directions[0]!.efforts[0]).toMatchObject({
      rank: null,
      unranked: "the corridor is under 400 m",
    });
    expect(text).toContain("As saved (Mill to Pier): 3 efforts, 3 ranked");
    expect(text).toContain("This run:");
    expect(text).toContain("Under 400 m");
  });

  it("lists every lap of one run, and says how many when they do not all fit", async () => {
    const path = RUNS.i5![1];
    // There and back, 26 and then 70 times.
    const laps = (n: number): Metres[] => [
      [0, 0],
      ...Array.from({ length: n }, (): Metres[] => [
        [2000, 0],
        [0, 0],
      ]).flat(),
    ];
    try {
      RUNS.i5![1] = laps(26);
      const all = await call({ id: "i5" });
      expect(all.out.corridors[0]!.directions[0]).toMatchObject({
        total: 28,
        this_run: 26,
      });
      expect(all.out.corridors[0]!.directions[0]!.efforts).toHaveLength(26);
      expect(all.text).not.toContain("not listed");

      RUNS.i5![1] = laps(70);
      const cut = await call({ id: "i5" });
      const [stored] = cut.out.corridors[0]!.directions;
      expect(stored!.this_run).toBe(70);
      expect(stored!.efforts.length).toBeLessThan(70);
      expect(cut.text).toContain(
        `${70 - stored!.efforts.length} earlier in this run not listed`,
      );
    } finally {
      RUNS.i5![1] = path;
    }
  }, 30_000);

  it("reads a run older than the history on its own, and says what its rank is against", async () => {
    const { out } = await call({ id: "i0" });
    const [river] = out.corridors;
    expect(river!.directions[0]).toMatchObject({ total: 4, ranked: 4 });
    expect(river!.directions[0]!.efforts).toMatchObject([
      { activity_id: "i0", rank: 1, previous: null },
    ]);
    expect(out.warnings).toEqual([
      "i0 (2025-03-01) is not in the history that was searched, so its ranks are only against those runs.",
    ]);
  });

  it("says plainly when there is nothing to time", async () => {
    const away = await call({ id: "i2" });
    expect(away.out.count).toBe(0);
    expect(away.text).toContain(
      "i2 followed none of the 1 saved corridors all the way from end to end.",
    );

    vi.mocked(getActivity).mockResolvedValue({
      ...row("i2"),
      id: "i9",
      type: "Ride",
    });
    const ride = await call({ id: "i9" });
    expect(ride.out.warnings[0]).toContain("i9 is not an outdoor run");

    vi.mocked(listActivities).mockResolvedValue([]);
    const none = await call({ corridor: "River path" });
    expect(none.out.corridors[0]!.directions).toEqual([]);
    expect(none.text).toContain(
      "No run in the history follows it all the way from end to end.",
    );
    expect(none.text).toContain("History: no outdoor GPS run to look at.");
  });

  it("counts runs without GPS, and notes an index that is still being built", async () => {
    vi.stubEnv("TRACK_INDEX", "on");
    vi.mocked(getActivityStreams).mockImplementation(async (_key, id) =>
      id === "i2" ? [] : pathStreams(RUNS[id]![1], RUNS[id]![2]),
    );
    const { out } = await call({ corridor: "River path" });
    expect(out.warnings).toEqual([
      "1 recent run had no GPS track and was left out.",
      "The track history is still being built: for now it goes back to 2026-09-20. Counts, ranks, bests and trends can change until it is done: ask again later.",
    ]);
  });

  it("takes a route_id, and refuses an unknown corridor before reading runs", async () => {
    const id = await save("Bridge loop", 0.2, 1);
    expect((await call({ corridor: id })).out.corridors[0]!.name).toBe(
      "Bridge loop",
    );
    vi.mocked(listActivities).mockClear();
    for (const [corridor, message] of [
      ["cabcdefghij", "No saved corridor has id cabcdefghij"],
      ["River", 'did you mean "River path"?'],
    ] as const) {
      const result = await getCorridorEffortsTool.execute({ corridor }, "k");
      expect(result).toMatchObject({ isError: true });
      expect(result.content[0]!.text).toContain(message);
    }
    expect(listActivities).not.toHaveBeenCalled();
  });

  it("names a missing activity", async () => {
    vi.mocked(getActivity).mockRejectedValue(handledNotFound("getActivity"));
    const result = await getCorridorEffortsTool.execute({ id: "i404" }, "k");
    expect(result.content[0]!.text).toBe("❌ Activity i404 was not found.");
  });

  it("takes exactly one of corridor and id", () => {
    const { inputSchema } = getCorridorEffortsTool;
    for (const args of [{}, { corridor: "River path", id: "i5" }])
      expect(inputSchema.safeParse(args).error?.issues[0]?.message).toMatch(
        /exactly one of corridor/,
      );
    expect(inputSchema.safeParse({ id: "i5" }).success).toBe(true);
  });
});
