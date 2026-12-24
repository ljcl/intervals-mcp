import { describe, expect, it, vi } from "vitest";
import {
  type Metres,
  type PathOptions,
  pathStreams,
} from "./__fixtures__/pathRun";
import {
  compareTimes,
  corridorHistory,
  type DirectionEfforts,
  rankEfforts,
  runEfforts,
} from "./corridorEfforts";
import { getActivityStreams } from "./intervalsClient";
import { loadIntervalsStreams } from "./intervalsStreams";
import { sliceTrack } from "./routeGeometry";
import { type RunStart, TIMED_STREAM_TYPES } from "./startClusters";
import { storedTrack, timedTrack } from "./trackStore";

vi.mock("./intervalsClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./intervalsClient")>()),
  getActivityStreams: vi.fn(),
}));

const STRAIGHT: Metres[] = [
  [0, 0],
  [2000, 0],
];
const BACK: Metres[] = [
  [2000, 0],
  [0, 0],
];

async function run(
  path: Metres[],
  options: PathOptions = {},
  over: Partial<RunStart> & { stored?: boolean } = {},
): Promise<RunStart> {
  vi.mocked(getActivityStreams).mockResolvedValue(pathStreams(path, options));
  const streams = await loadIntervalsStreams("k", "i1", TIMED_STREAM_TYPES);
  const { stored, ...rest } = over;
  return {
    id: "i1",
    date: "2026-10-01",
    name: "Run",
    distance_m: 2000,
    climb_m: null,
    temperature_c: 15,
    track: (stored ? storedTrack : timedTrack)({}, streams)!,
    ...rest,
  };
}

const corridor = async (from_m = 500, to_m = 1500, path = STRAIGHT) =>
  sliceTrack((await run(path)).track, from_m, to_m);
const efforts = async (...args: Parameters<typeof run>) =>
  runEfforts(await run(...args), await corridor());

describe("runEfforts", () => {
  it.each([false, true])(
    "times a pass between samples, with pace, GAP, heart rate and efficiency (stored track: %s)",
    async (stored) => {
      const [pass, ...more] = await efforts(
        STRAIGHT,
        { speed: 3.7 },
        { stored },
      );
      expect(more).toEqual([]);
      expect(pass).toMatchObject({
        reversed: false,
        effort: {
          from_km: 0.5,
          to_km: 1.5,
          elapsed_s: 270,
          moving_s: 270,
          pace_min_per_km: "4:30",
          gap_min_per_km: "4:30",
          average_hr: 150,
          efficiency: 1.48,
          efficiency_basis: "gap",
          temperature_c: 15,
          unranked: null,
        },
      });
    },
  );

  it.each([false, true])(
    "shows a stop inside as elapsed over moving time, and leaves out one at the ends (stored track: %s)",
    async (stored) => {
      const [inside] = await efforts(
        STRAIGHT,
        { stops: [{ at_m: 900, seconds: 60 }] },
        { stored },
      );
      expect(inside?.effort).toMatchObject({ elapsed_s: 310, moving_s: 250 });
      const [ends] = await efforts(
        STRAIGHT,
        {
          stops: [
            { at_m: 496, seconds: 40 },
            { at_m: 1500, seconds: 90 },
          ],
        },
        { stored },
      );
      expect(ends?.effort).toMatchObject({ elapsed_s: 250, moving_s: 250 });
    },
  );

  it("leaves out a watch pause that spans the start", async () => {
    const line = await corridor(502, 1500);
    const paused = await run(STRAIGHT, {
      stops: [{ at_m: 500, seconds: 60, paused: true }],
    });
    expect(runEfforts(paused, line)[0]?.effort.elapsed_s).toBeLessThan(252);
  });

  it("gives null for missing heart rate and elevation, and keeps the effort", async () => {
    const [pass] = await efforts(STRAIGHT, { heartrate: null, altitude: null });
    expect(pass?.effort).toMatchObject({
      elapsed_s: 250,
      pace_min_per_km: "4:10",
      gap_min_per_km: null,
      average_hr: null,
      efficiency: null,
      efficiency_basis: null,
    });
    const [noGap] = await efforts(STRAIGHT, { altitude: null });
    expect(noGap?.effort).toMatchObject({
      efficiency: 1.6,
      efficiency_basis: "pace",
    });
  });

  it("gives a heart rate only when half of the moving time has one", async () => {
    const until = (end_m: number) => (at_m: number) =>
      at_m < end_m ? 150 : null;
    const [under] = await efforts(STRAIGHT, { heartrate: until(900) });
    expect(under?.effort).toMatchObject({ average_hr: null, efficiency: null });
    const [over] = await efforts(STRAIGHT, { heartrate: until(1100) });
    expect(over?.effort.average_hr).toBe(150);
  });

  it("gives no rank to a pass that starts or stops over 10 m inside, or on a short corridor", async () => {
    const late = await efforts([
      [540, 0],
      [2000, 0],
    ]);
    expect(late[0]?.effort.unranked).toBe("starts 40 m inside the corridor");
    const justOver = await efforts([
      [515, 0],
      [2000, 0],
    ]);
    expect(justOver[0]?.effort.unranked).toMatch(
      /^starts 1[4-6] m inside the corridor$/,
    );
    const both = await efforts([
      [530, 0],
      [1480, 0],
    ]);
    expect(both[0]?.effort.unranked).toMatch(
      /^starts 30 m inside the corridor and stops 2\d m before its end$/,
    );
    const near = await efforts([
      [508, 0],
      [2000, 0],
    ]);
    expect(near[0]?.effort.unranked).toBeNull();
    const short = runEfforts(await run(STRAIGHT), await corridor(500, 800));
    expect(short[0]?.effort.unranked).toBe("the corridor is under 400 m");
  });

  it("has none for a track without a clock", async () => {
    const line = await corridor();
    expect(runEfforts({ ...(await run(STRAIGHT)), track: line }, line)).toEqual(
      [],
    );
  });
});

describe("compareTimes", () => {
  it("calls two times level within the time to run 15 m", () => {
    // 1 km in 250 s: 15 m take 3.75 s.
    expect(compareTimes(250, 253, 1000)).toBe("level");
    expect(compareTimes(253, 250, 1000)).toBe("level");
    expect(compareTimes(250, 254, 1000)).toBe("faster");
    expect(compareTimes(254, 250, 1000)).toBe("slower");
    expect(compareTimes(100, 103, 400)).toBe("level");
  });
});

describe("rankEfforts", () => {
  const rank = async (
    times: number[],
    unranked: number[] = [],
    stops: number[] = [],
  ) => {
    const [pass] = await efforts(STRAIGHT);
    return rankEfforts(
      times.map((elapsed_s, i) => ({
        ...pass!.effort,
        activity_id: `i${i}`,
        date: `2026-10-0${i + 1}`,
        elapsed_s,
        moving_s: elapsed_s - (stops[i] ?? 0),
        unranked: unranked.includes(i)
          ? "starts 40 m inside the corridor"
          : null,
      })),
      "stored",
      1000,
    );
  };
  const column = <K extends keyof DirectionEfforts["efforts"][number]>(
    d: DirectionEfforts,
    key: K,
  ) => d.efforts.map((e) => e[key]);

  it("lets level efforts share a rank, and marks the best, the latest and the change", async () => {
    const d = await rank([260, 250, 252, 270]);
    // Newest first.
    expect(column(d, "rank")).toEqual([4, 1, 1, 3]);
    expect(column(d, "level_with")).toEqual([0, 1, 1, 0]);
    expect(d.best?.elapsed_s).toBe(250);
    expect(d.latest?.activity_id).toBe("i3");
    expect(
      column(d, "previous").map((p) => p && [p.change_s, p.verdict]),
    ).toEqual([[18, "slower"], [2, "level"], [-10, "faster"], null]);
  });

  it("compares moving time in the trend, and elapsed time in the ranks", async () => {
    // The same running, with longer stops in the newer half.
    const level = await rank(
      [250, 252, 251, 290, 282, 301],
      [],
      [0, 0, 0, 40, 30, 50],
    );
    expect(level.trend).toEqual({
      recent_efforts: 3,
      recent_median_s: 290,
      recent_median_moving_s: 251,
      earlier_efforts: 3,
      earlier_median_s: 251,
      earlier_median_moving_s: 251,
      verdict: "level",
    });
    expect(column(level, "rank")).toEqual([6, 4, 5, 1, 1, 1]);
    // Quicker running behind a long stop.
    const faster = await rank(
      [250, 252, 251, 290, 282, 301],
      [],
      [0, 0, 0, 60, 50, 70],
    );
    expect(faster.trend?.verdict).toBe("faster");
  });

  it("gives no trend from under 6 ranked efforts", async () => {
    expect((await rank([250, 250, 250, 290, 290])).trend).toBeNull();
    expect((await rank([250, 250, 250, 290, 290, 290], [0])).trend).toBeNull();
    expect((await rank([250, 250, 250, 290, 290, 290])).trend?.verdict).toBe(
      "slower",
    );
  });

  it("leaves an effort with no moving time out of the trend", async () => {
    const still = [0, 0, 0, 250, 250, 250];
    const six = await rank([250, 250, 250, 250, 250, 250], [], still);
    expect(six).toMatchObject({ ranked: 6, trend: null });
    const more = await rank(
      [250, 250, 250, 250, 250, 250, 250],
      [],
      [0, 0, 0, 0, 0, 0, 250],
    );
    expect(more.trend).toMatchObject({
      recent_efforts: 3,
      recent_median_moving_s: 250,
      earlier_efforts: 3,
      verdict: "level",
    });
  });

  it("keeps an unranked pass in the list only", async () => {
    const d = await rank([260, 200, 255], [1]);
    expect(d).toMatchObject({ total: 3, ranked: 2, trend: null });
    expect(d.best?.elapsed_s).toBe(255);
    expect(column(d, "rank")).toEqual([1, null, 2]);
    expect(d.efforts[0]?.previous?.activity_id).toBe("i0");
  });
});

describe("corridorHistory", () => {
  it("ranks each direction on its own, laps of one run included", async () => {
    const there = await run(
      STRAIGHT,
      { speed: 4 },
      { id: "a", date: "2026-10-01" },
    );
    const back = await run(BACK, { speed: 5 }, { id: "b", date: "2026-10-02" });
    const both = await run(
      [
        [0, 0],
        [1510, 0],
        [0, 0],
      ],
      { speed: 3 },
      { id: "c", date: "2026-10-03" },
    );
    // Over 50 runs, so the loop yields.
    const elsewhere = await run([
      [0, 3000],
      [2000, 3000],
    ]);
    const [stored, reverse, ...more] = await corridorHistory(
      [both, back, there, ...Array.from({ length: 60 }, () => elsewhere)],
      await corridor(),
    );
    expect(more).toEqual([]);
    expect(stored).toMatchObject({ direction: "stored", total: 2 });
    expect(stored?.efforts.map((e) => [e.activity_id, e.rank])).toEqual([
      ["c", 2],
      ["a", 1],
    ]);
    expect(reverse?.efforts.map((e) => [e.activity_id, e.rank])).toEqual([
      ["c", 2],
      ["b", 1],
    ]);
  });

  it("is empty when no run covers the line", async () => {
    expect(await corridorHistory([], await corridor())).toEqual([]);
  });
});
