import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handledRateLimit } from "../__fixtures__";
import { CallCancelledError } from "../callScope";
import {
  getAthletePaceCurves,
  type IntervalsActivity,
  type IntervalsAthletePaceCurves,
  listActivities,
} from "../intervalsClient";
import { getAthleteStatsTool } from "./getAthleteStats";
import { getRunningRecapTool } from "./getRunningRecap";
import { type AthleteStatsOutput, RunningRecapOutputSchema } from "./outputs";

vi.mock("../intervalsClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../intervalsClient")>()),
  listActivities: vi.fn(),
  getAthletePaceCurves: vi.fn(),
}));
vi.mock("../config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../config")>()),
  getTimeZone: vi.fn(() => "UTC"),
}));

const mockedList = vi.mocked(listActivities);
const mockedCurves = vi.mocked(getAthletePaceCurves);

function run(
  id: string,
  date: string,
  overrides: Partial<IntervalsActivity> = {},
): IntervalsActivity {
  return {
    id,
    name: `Run ${id}`,
    type: "Run",
    start_date_local: `${date}T07:00:00`,
    distance: 10_003,
    moving_time: 3000,
    total_elevation_gain: 50,
    icu_training_load: 40,
    ...overrides,
  } as IntervalsActivity;
}

/** Newest first, as listActivities returns them. */
const ACTIVITIES = [
  run("i7", "2026-10-01", { icu_training_load: null }),
  run("i6", "2026-06-20", { race: true, distance: 21_100, moving_time: 5700 }),
  run("i5", "2026-06-19", { total_elevation_gain: 700 }),
  run("i4", "2026-02-03"),
  run("i3", "2025-11-01"),
  run("i2", "2025-03-01", { distance: 8000 }),
  run("i1", "2025-02-01", { source: "STRAVA" }),
];

const curve = (id: string, km5: number | null) => ({
  id,
  distance: km5 === null ? [1000] : [1000, 5000],
  values: km5 === null ? [250] : [240, km5],
  activity_id: km5 === null ? ["i2"] : ["i4", "i6"],
});

const CURVES = {
  list: [
    curve("all", 1300),
    curve("r.2026-01-01.2026-10-05", 1300),
    curve("r.2025-01-01.2025-10-05", null),
  ],
  activities: {
    i2: { id: "i2", name: "Run i2", start_date_local: "2025-03-01T07:00:00" },
    i4: { id: "i4", name: "Run i4", start_date_local: "2026-02-03T07:00:00" },
    i6: {
      id: "i6",
      name: "Run i6",
      start_date_local: "2026-06-20T07:00:00",
      race: true,
    },
  },
} as unknown as IntervalsAthletePaceCurves;

async function recap(input: Record<string, unknown> = {}) {
  const result = await getRunningRecapTool.execute(input, "key");
  return {
    isError: "isError" in result ? result.isError : undefined,
    text: result.content[0]?.text ?? "",
    data:
      "structuredContent" in result && result.structuredContent
        ? RunningRecapOutputSchema.parse(result.structuredContent)
        : undefined,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-05T09:00:00Z"));
  mockedList.mockReset().mockResolvedValue(ACTIVITIES);
  mockedCurves.mockReset().mockResolvedValue(CURVES);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("getRunningRecapTool", () => {
  it("recaps the year so far with one list read and one curve read", async () => {
    const { data, text } = await recap();

    expect(mockedList).toHaveBeenCalledTimes(1);
    expect(mockedList.mock.calls[0]?.[1]).toEqual({
      oldest: "2025-01-01",
      newest: "2026-10-05",
    });
    expect(mockedCurves).toHaveBeenCalledTimes(1);
    expect(mockedCurves.mock.calls[0]?.[1]).toEqual({
      type: "Run",
      curves: ["all", "r.2026-01-01.2026-10-05", "r.2025-01-01.2025-10-05"],
    });

    expect(data).toMatchObject({
      period: { finished: false, days: 278, total_days: 365 },
      totals: { runs: 4, load: 120, load_missing: 1 },
      previous: { newest: "2025-10-05", totals: { runs: 1 } },
      biggest_month: { by_distance: "2026-06", by_time: "2026-06" },
      active_days: 4,
      longest_day_streak: {
        length: 2,
        first: "2026-06-19",
        last: "2026-06-20",
      },
      biggest_week: { week_starting: "2026-06-15", runs: 2, complete: true },
      longest_run: { id: "i6" },
      hilliest_run: { id: "i5", elevation_gain_m: 700 },
      race_count: 1,
      races: [{ id: "i6", name: "Run i6" }],
      warnings: [],
    });
    expect(data?.months).toHaveLength(10);

    expect(text).toContain(
      "Running recap 2026-01-01 to 2026-12-31 (in progress, 278 of 365 days through 2026-10-05)",
    );
    expect(text).toContain(
      "Period before, 2025-01-01 to 2025-10-05 (first 278 days): 1 run,",
    );
    expect(text).toContain("Change on the period before: runs +3");
    expect(text).toContain("load 120 (too low: 1 activity with no load)");
    expect(text).toContain("Biggest month: 2026-06, by distance and by time");
    expect(text).toContain("2026-10 (2026-10-01 to 2026-10-05 only): 1 run,");
    expect(text).toContain("2026-07: 0 runs, 0.00 km");
  });

  it("says that no run is marked as a race, only when there are runs and none is", async () => {
    const none =
      "Races: none marked as a race in intervals.icu. A race that was not marked there is not counted.";
    const marked = await recap();
    expect(marked.text).toContain("Races (1)");
    expect(marked.text).not.toContain(none);

    mockedList.mockResolvedValue(
      ACTIVITIES.map((a) => ({ ...a, race: false })),
    );
    const unmarked = await recap();
    expect(unmarked.data?.race_count).toBe(0);
    expect(unmarked.text).toContain(none);

    mockedList.mockResolvedValue([]);
    expect((await recap()).text).not.toContain("Races");
  });

  it("marks the bests against all time and the period before", async () => {
    const { data, text } = await recap();

    expect(data?.bests?.efforts).toEqual([
      expect.objectContaining({
        distance: "1km",
        time_seconds: 240,
        activity_id: "i4",
        all_time_best: true,
        previous_time_seconds: 250,
      }),
      expect.objectContaining({
        distance: "5km",
        time_seconds: 1300,
        race: true,
        previous_time_seconds: null,
      }),
    ]);
    expect(data?.bests?.missing).toContain("marathon");
    expect(text).toContain(
      "1km: 4:00 (4:00 /km), 2026-02-03, Run i4 [i4] (all-time best; 4:10 in the period before)",
    );
  });

  it("does not call a slower time an all-time best", async () => {
    mockedCurves.mockResolvedValue({
      ...CURVES,
      list: [
        { ...CURVES.list[0]!, values: [230, 1200] },
        ...CURVES.list.slice(1),
      ],
    });
    const { data } = await recap();
    expect(data?.bests?.efforts.map((e) => e.all_time_best)).toEqual([
      false,
      false,
    ]);
  });

  it("gives month totals equal to get-athlete-stats for the same dates", async () => {
    const range = { oldest: "2026-06-01", newest: "2026-06-30" };
    const { data } = await recap();
    const stats = await getAthleteStatsTool.execute(range, "key");
    const { range: june } = (
      stats as unknown as { structuredContent: AthleteStatsOutput }
    ).structuredContent;

    expect(data?.months[5]).toEqual({
      month: "2026-06",
      ...range,
      complete: true,
      ...june?.runs,
    });
  });

  it("recaps one finished month without a biggest-month line", async () => {
    const { data, text } = await recap({
      oldest: "2026-06-01",
      newest: "2026-06-30",
    });
    expect(data?.period.finished).toBe(true);
    expect(data?.previous).toMatchObject({ oldest: "2026-05-01", days: 31 });
    expect(text).toContain("(30 days), run-only load");
    expect(text).toContain("Period before, 2026-05-01 to 2026-05-31 (31 days)");
    expect(text).not.toContain("Biggest month");
  });

  it("leaves out the biggest month when no run has distance or time", async () => {
    mockedList.mockResolvedValue([
      run("i8", "2026-03-01", { distance: 0, moving_time: 0 }),
    ]);
    const { data, text } = await recap();
    expect(data?.totals.runs).toBe(1);
    expect(data?.biggest_month).toEqual({ by_distance: null, by_time: null });
    expect(text).not.toContain("Biggest month");
  });

  it("says a shorter month before is compared whole", async () => {
    vi.setSystemTime(new Date("2026-03-31T09:00:00Z"));
    const { text } = await recap({ period: "month" });
    expect(text).toContain("31 of 31 days through 2026-03-31");
    expect(text).toContain(
      "Period before, 2026-02-01 to 2026-02-28 (all 28 days):",
    );
  });

  it("makes no curve request for a period with no runs", async () => {
    mockedList.mockResolvedValue([]);
    const { data, text } = await recap({ period: "month" });
    expect(mockedCurves).not.toHaveBeenCalled();
    expect(data?.bests?.efforts).toEqual([]);
    expect(data?.months).toMatchObject([{ month: "2026-10", runs: 0 }]);
    expect(text).toContain("Active days: 0 of 5");
  });

  it("keeps the recap when the curves cannot be read, and says why", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockedCurves.mockRejectedValue(handledRateLimit("recap"));
    const { data, text, isError } = await recap();
    expect(isError).toBeUndefined();
    expect(data?.totals.runs).toBe(4);
    expect(data?.bests).toBeNull();
    expect(text).toContain(
      "The best times could not be read: the intervals.icu rate limit was reached.",
    );
    expect(text).not.toContain("Best times set");
  });

  it("stops when the call is cancelled during the curve read", async () => {
    mockedCurves.mockRejectedValue(new CallCancelledError("the read"));
    expect((await recap()).isError).toBe(true);
  });

  it("returns an error for bad dates and for a failed list read", async () => {
    const bad = await recap({ newest: "2026-09-30" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/^❌ newest needs oldest/);
    expect(mockedList).not.toHaveBeenCalled();

    mockedList.mockRejectedValue(handledRateLimit("recap"));
    const failed = await recap();
    expect(failed.isError).toBe(true);
    expect(failed.text).toMatch(/^❌/);
  });
});
