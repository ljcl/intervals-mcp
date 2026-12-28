import { beforeEach, describe, expect, it, vi } from "vitest";
import { handledRateLimit, poolSwim } from "./__fixtures__";
import { CallCancelledError } from "./callScope";
import { intervalMovingTime, type TimedInterval } from "./intervalLaps";
import {
  getActivity,
  getActivityStreams,
  getSportSettings,
  type IntervalsActivity,
} from "./intervalsClient";
import { withSwimIntervalTimes } from "./swimIntervals";
import { getActivityTool } from "./tools/getActivity";
import { getActivityLapsTool } from "./tools/getActivityLaps";
import {
  ActivityDetailOutputSchema,
  ActivityLapsOutputSchema,
} from "./tools/outputs";

vi.mock("./intervalsClient", async () => {
  const actual =
    await vi.importActual<typeof import("./intervalsClient")>(
      "./intervalsClient",
    );
  return {
    ...actual,
    getActivity: vi.fn(),
    getActivityStreams: vi.fn(),
    getSportSettings: vi.fn(),
  };
});

const mockedActivity = vi.mocked(getActivity);
const mockedStreams = vi.mocked(getActivityStreams);

const times = (activity: IntervalsActivity) =>
  (activity.icu_intervals ?? []).map((iv) =>
    intervalMovingTime(iv as TimedInterval),
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getSportSettings).mockRejectedValue(new Error("none"));
});

describe("withSwimIntervalTimes (#683)", () => {
  it("leaves the pause and the turns out of a WORK interval, and keeps a rest whole", async () => {
    const { activity, streams } = poolSwim();
    expect(activity.icu_intervals?.map((iv) => iv.moving_time)).toEqual([
      395, 12, 280,
    ]);
    mockedStreams.mockResolvedValue(streams);

    expect(times(await withSwimIntervalTimes("key", activity))).toEqual([
      { seconds: 250, basis: "streams" },
      { seconds: 12, basis: "lap" },
      { seconds: 250, basis: "streams" },
    ]);
  });

  it("follows the raw indexes when samples were dropped", async () => {
    const { activity, streams } = poolSwim();
    // A sample with no time before the pause moves every later index by one.
    for (const stream of streams)
      stream.data.splice(100, 0, stream.type === "time" ? null : 0);
    const moved = activity.icu_intervals!.map((iv, i) => ({
      ...iv,
      start_index: i === 0 ? 0 : iv.start_index! + 1,
      end_index: iv.end_index! + 1,
    }));
    mockedStreams.mockResolvedValue(streams);

    const timed = await withSwimIntervalTimes("key", {
      ...activity,
      icu_intervals: moved,
    });
    expect(times(timed).map((t) => t.seconds)).toEqual([250, 12, 250]);
  });

  it.each([
    [
      "the streams count another moving time for the whole swim",
      (s: ReturnType<typeof poolSwim>) => {
        s.activity.moving_time = 560;
      },
    ],
    [
      "there is no speed to find the turns by",
      (s: ReturnType<typeof poolSwim>) => {
        s.streams = s.streams.filter((x) => x.type !== "velocity_smooth");
      },
    ],
    [
      "one interval does not say where it is",
      (s: ReturnType<typeof poolSwim>) => {
        s.activity.icu_intervals![0]!.start_index = null;
      },
    ],
  ])("keeps intervals.icu's times when %s", async (_, change) => {
    const swim = poolSwim();
    change(swim);
    mockedStreams.mockResolvedValue(swim.streams);

    expect(times(await withSwimIntervalTimes("key", swim.activity))).toEqual(
      [395, 12, 280].map((seconds) => ({ seconds, basis: "lap" })),
    );
  });

  it("gives a WORK interval that is all rest no moving time", async () => {
    const { activity, streams } = poolSwim();
    activity.icu_intervals![1]!.type = "WORK";
    mockedStreams.mockResolvedValue(streams);

    expect(times(await withSwimIntervalTimes("key", activity))[1]).toEqual({
      seconds: 0,
      basis: "streams",
    });
  });

  it("stops on a cancelled call", async () => {
    mockedStreams.mockRejectedValue(new CallCancelledError("The read"));

    await expect(
      withSwimIntervalTimes("key", poolSwim().activity),
    ).rejects.toBeInstanceOf(CallCancelledError);
  });

  it("reads no streams for a run, a ride or a swim with no intervals", async () => {
    const { activity } = poolSwim();
    for (const other of [
      { ...activity, type: "Run" },
      { ...activity, type: "Ride" },
      { ...activity, icu_intervals: [] },
    ])
      expect(await withSwimIntervalTimes("key", other)).toBe(other);
    expect(mockedStreams).not.toHaveBeenCalled();
  });
});

describe("a pool swim in get-activity and get-activity-laps (#683)", () => {
  const read = async () => {
    const { activity } = poolSwim();
    mockedActivity.mockResolvedValue(activity);
    const detail = await getActivityTool.execute(
      { id: "i901", includeIntervals: true },
      "key",
    );
    const laps = await getActivityLapsTool.execute(
      { id: "i901", fromLap: 1 },
      "key",
    );
    const intervals = ActivityDetailOutputSchema.parse(detail.structuredContent)
      .intervals!;
    const lapRows = ActivityLapsOutputSchema.parse(laps.structuredContent).laps;
    return {
      activity,
      intervals,
      laps: lapRows,
      texts: [detail.content[0]!.text, laps.content[0]!.text],
    };
  };

  it("gives the same pace in both, and WORK times that add up to the swim", async () => {
    mockedStreams.mockResolvedValue(poolSwim().streams);
    const { activity, intervals, laps, texts } = await read();

    expect(intervals.map((iv) => iv.pace_min_per_100m)).toEqual([
      "1:40",
      null,
      "1:40",
    ]);
    expect(laps.map((lap) => lap.pace_min_per_100m)).toEqual(
      intervals.map((iv) => iv.pace_min_per_100m),
    );
    expect(laps.map((lap) => lap.moving_time_basis)).toEqual([
      "streams",
      "lap",
      "streams",
    ]);
    expect(laps.map((lap) => lap.moving_time_s)).toEqual(
      intervals.map((iv) => iv.moving_time_s),
    );
    // The full time stays, and so does the value older hosts accept.
    expect(laps.map((lap) => lap.elapsed_time_s)).toEqual([395, 12, 280]);
    expect(laps[0]?.moving_time_source).toBe("lap");
    const work = laps
      .filter((lap) => lap.type === "WORK")
      .reduce((sum, lap) => sum + lap.moving_time_s!, 0);
    expect(Math.abs(work - activity.moving_time!)).toBeLessThanOrEqual(
      activity.moving_time! * 0.01,
    );
    for (const text of texts) {
      expect(text).toContain("swim times and paces leave out rests and turns");
      expect(text).not.toContain("include the rests");
    }
  });

  it("answers with intervals.icu's times and the old note when the streams fail", async () => {
    mockedStreams.mockRejectedValue(handledRateLimit("getActivityStreams"));
    const { intervals, laps, texts } = await read();

    expect(intervals[0]?.pace_min_per_100m).toBe("2:38");
    expect(laps[0]?.pace_min_per_100m).toBe("2:38");
    expect(laps[0]?.moving_time_basis).toBe("lap");
    for (const text of texts)
      expect(text).toContain(
        "swim paces include the rests inside each interval",
      );
  });
});
