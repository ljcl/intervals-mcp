import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handledNotFound,
  handledRateLimit,
  syntheticStreams,
} from "../__fixtures__";
import { RUN_ONLY_RUNWAY_DAYS, RUN_TYPES } from "../fitnessTrend";
import {
  getActivityFile,
  getActivityStreams,
  getSportSettings,
  getWellness,
  type IntervalsActivity,
  type IntervalsWellness,
  listActivities,
} from "../intervalsClient";
import { buildTrainingLoadData, trainingLoadWindow } from "../trainingLoad";
import { addDays, daysBetween, startOfWeekMonday } from "../utils/localDate";
import { RESPONSE_BUDGET_CHARS } from "./_responseBudget";
import { streamAerobicAnalysis } from "./getAerobicAnalysis";
import { mapRunningSummary } from "./getRunningSummary";
import { getTrainingLoadTool } from "./getTrainingLoad";
import { TrainingLoadOutputSchema } from "./outputs";

vi.mock("../intervalsClient", async () => {
  const actual =
    await vi.importActual<typeof import("../intervalsClient")>(
      "../intervalsClient",
    );
  return {
    ...actual,
    getActivityFile: vi.fn(),
    getActivityStreams: vi.fn(),
    getSportSettings: vi.fn(),
    getWellness: vi.fn(),
    listActivities: vi.fn(),
  };
});
vi.mock("../config", async () => {
  const actual = await vi.importActual<typeof import("../config")>("../config");
  return { ...actual, getTimeZone: vi.fn(() => "UTC") };
});

const mockedWellness = vi.mocked(getWellness);
const mockedListActivities = vi.mocked(listActivities);

const TODAY = "2026-06-28";
const DEFAULT_INPUT = { days: 28, runOnly: false };

function run(
  daysAgo: number,
  overrides: Partial<IntervalsActivity> = {},
): IntervalsActivity {
  const date = addDays(TODAY, -daysAgo);
  return {
    id: `run-${daysAgo}`,
    name: `Run ${daysAgo}d ago`,
    type: "Run",
    start_date_local: `${date}T07:00:00`,
    distance: 10000,
    moving_time: 3600,
    total_elevation_gain: 100,
    icu_training_load: 60,
    ...overrides,
  } as IntervalsActivity;
}

function wellnessRow(
  date: string,
  values: { ctl: number; atl: number; ctlLoad?: number; atlLoad?: number },
): IntervalsWellness {
  return {
    id: date,
    ctl: values.ctl,
    atl: values.atl,
    ctlLoad: values.ctlLoad ?? 0,
    atlLoad: values.atlLoad ?? 0,
  } as IntervalsWellness;
}

describe("get-training-load execute", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
    mockedWellness.mockReset();
    mockedListActivities.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([false, true])(
    "names a run with no training load, runOnly %s (#580)",
    async (runOnly) => {
      mockedListActivities.mockResolvedValueOnce([
        run(2, { name: "Tempo", icu_training_load: null, pace_load: 71 }),
        run(9),
        run(60, { name: "Old", icu_training_load: null }),
      ]);
      if (!runOnly) mockedWellness.mockResolvedValueOnce([]);

      const result = await getTrainingLoadTool.execute(
        { ...DEFAULT_INPUT, runOnly },
        "test-token",
      );

      const { warnings } = result.structuredContent as { warnings: string[] };
      const named = warnings.filter((w) => w.includes("no training load"));
      expect(named).toHaveLength(1);
      expect(named[0]).toContain('"Tempo" (run-2, Run, pace load 71)');
      // The run-only fitness is built from the runs before the window too.
      expect(named[0]!.includes('"Old"')).toBe(runOnly);
      expect(result.content[0]!.text).toContain(named[0]);
    },
  );

  it("aggregates runs into weekly totals and structured output (whole-body)", async () => {
    mockedListActivities.mockResolvedValueOnce([run(2), run(9), run(9.5)]);
    mockedWellness.mockResolvedValueOnce([]);

    const result = await getTrainingLoadTool.execute(
      DEFAULT_INPUT,
      "test-token",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      period: { days: number; start_date: string; end_date: string };
      totals: { runs: number; distance_km: number; load: number };
      weekly_breakdown: unknown[];
      run_only: boolean;
      source: string;
      current: unknown;
    };
    // TODAY is a Sunday: 4 complete weeks plus all 7 days of this week.
    expect(structured.period).toEqual({
      days: 35,
      start_date: "2026-05-25",
      end_date: TODAY,
      ends_today: true,
    });
    expect(structured.totals.runs).toBe(3);
    expect(structured.totals.distance_km).toBe(30);
    expect(structured.totals.load).toBe(180);
    expect(structured.run_only).toBe(false);
    expect(structured.source).toBe("intervals.icu");
    expect(structured.current).toBeNull();
    expect(structured.weekly_breakdown.length).toBeGreaterThanOrEqual(1);
    expect(TrainingLoadOutputSchema.safeParse(structured).success).toBe(true);
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("Training Load Summary");
    expect(text).toContain("Runs: 3");
  });

  it("prints total time from the seconds total, in the weekly lines' h:mm:ss form", async () => {
    // One 1:00:17 run in each of four weeks. Each week rounds to 1.00 h, so
    // minutes split out of the rounded hours printed "4h 0m" for 4:01:08.
    mockedListActivities.mockResolvedValueOnce(
      [0, 7, 14, 21].map((daysAgo) => run(daysAgo, { moving_time: 3617 })),
    );
    mockedWellness.mockResolvedValueOnce([]);

    const result = await getTrainingLoadTool.execute(
      DEFAULT_INPUT,
      "test-token",
    );

    const text = result.content[0]?.text ?? "";
    expect(text).toContain("  Time: 4:01:08\n");
    expect(text).toContain("1 runs, 10 km, 1:00:17, load 60");
    expect(text).not.toMatch(/\d+h \d+m/);
  });

  it("filters weekly volume/warnings to run types but sums load over every type (whole-body)", async () => {
    mockedListActivities.mockResolvedValueOnce([
      run(2),
      run(3, {
        id: "ride",
        type: "Ride",
        icu_training_load: 40,
        distance: 20000,
      }),
    ]);
    mockedWellness.mockResolvedValueOnce([]);

    const result = await getTrainingLoadTool.execute(
      DEFAULT_INPUT,
      "test-token",
    );

    const structured = result.structuredContent as {
      totals: { runs: number; load: number };
      activity_types_included: string[];
    };
    expect(structured.totals.runs).toBe(1);
    expect(structured.totals.load).toBe(100);
    expect(structured.activity_types_included.sort()).toEqual(["Ride", "Run"]);
  });

  it("averages/numWeeks/trend are run-based: a load-only week outside the run span does not dilute them", async () => {
    const runs = [run(2), run(9)];

    mockedListActivities.mockResolvedValueOnce(runs);
    mockedWellness.mockResolvedValueOnce([]);
    const baseline = await getTrainingLoadTool.execute(
      DEFAULT_INPUT,
      "test-token",
    );
    const baselineStructured = baseline.structuredContent as {
      averages: { runs_per_week: number; distance_km_per_week: number };
      trend: string;
      weekly_breakdown: unknown[];
    };

    // Same two runs, plus a load-only activity three weeks before the
    // earliest run week: aggregateWeeks fills the gap weeks in between
    // (see AGENTS.md's "derived numbers have exactly one home"), so the
    // weekly timeline grows, but the run-based averages/trend must not.
    mockedListActivities.mockResolvedValueOnce([
      ...runs,
      run(23, {
        id: "ride",
        type: "Ride",
        icu_training_load: 40,
        distance: 20000,
      }),
    ]);
    mockedWellness.mockResolvedValueOnce([]);
    const withRide = await getTrainingLoadTool.execute(
      DEFAULT_INPUT,
      "test-token",
    );
    const withRideStructured = withRide.structuredContent as {
      averages: { runs_per_week: number; distance_km_per_week: number };
      trend: string;
      weekly_breakdown: unknown[];
    };

    expect(withRideStructured.weekly_breakdown.length).toBeGreaterThan(
      baselineStructured.weekly_breakdown.length,
    );
    expect(withRideStructured.averages).toEqual(baselineStructured.averages);
    expect(withRideStructured.trend).toBe(baselineStructured.trend);
  });

  it("keeps empty weeks inside the run span (runOnly): averages and trend see the gap", async () => {
    // One 10 km run a week over 6 complete weeks, with the week of
    // 2026-05-25 left empty on purpose, plus a run in this week (TODAY is a
    // Sunday, so the week of 2026-06-22 is still in progress).
    mockedListActivities.mockResolvedValueOnce([
      run(2), // week of 2026-06-22 (in progress)
      run(9), // week of 2026-06-15
      run(16), // week of 2026-06-08
      run(23), // week of 2026-06-01
      // week of 2026-05-25: empty
      run(37), // week of 2026-05-18
      run(44), // week of 2026-05-11 (oldest)
    ]);

    const result = await getTrainingLoadTool.execute(
      { days: 49, runOnly: true },
      "test-token",
    );

    const structured = result.structuredContent as {
      averages: { runs_per_week: number; distance_km_per_week: number };
      trend: string;
      weekly_breakdown: Array<{ week_starting: string; runs: number }>;
    };

    expect(structured.weekly_breakdown).toHaveLength(7);
    expect(
      structured.weekly_breakdown.filter((w) => w.runs === 0),
    ).toHaveLength(1);
    // Averaged over the 6 complete weeks of the run span, the empty one
    // included: 5 runs, 50 km. The week in progress is left out.
    expect(structured.averages.runs_per_week).toBe(0.8);
    expect(structured.averages.distance_km_per_week).toBe(8.33);

    // The last 2 complete weeks (20 km) against the 2 before (the empty week
    // and one run, 10 km): a real 100% increase. Dropping the empty week
    // would compare two 20 km fortnights and report "stable".
    expect(structured.trend).toBe("increasing significantly");
    expect(result.content[0]?.text).toContain(
      "Trend: increasing significantly (weeks of 2026-06-08 and 2026-06-15 vs 2026-05-25 and 2026-06-01)",
    );
  });

  it("reads whole-body current CTL/ATL/TSB from wellness (last available day)", async () => {
    mockedListActivities.mockResolvedValueOnce([run(2)]);
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(addDays(TODAY, -1), { ctl: 40, atl: 35 }),
    ]);

    const result = await getTrainingLoadTool.execute(
      DEFAULT_INPUT,
      "test-token",
    );

    const structured = result.structuredContent as {
      current: { date: string; ctl: number; atl: number; tsb: number } | null;
      source: string;
    };
    expect(structured.current).toEqual({
      date: addDays(TODAY, -1),
      ctl: 40,
      atl: 35,
      tsb: 5,
    });
    expect(structured.source).toBe("intervals.icu");
  });

  it("computes run-only load/current locally over the runway, labeled computed", async () => {
    // One listActivities call covers the runway; recent runs give the
    // recurrence something non-zero to land on.
    const runs = Array.from({ length: 10 }, (_, i) =>
      run(i, { icu_training_load: 50 }),
    );
    mockedListActivities.mockResolvedValueOnce([
      ...runs,
      run(3, {
        id: "ride",
        type: "Ride",
        icu_training_load: 999,
        distance: 20000,
      }),
    ]);

    const result = await getTrainingLoadTool.execute(
      { days: 28, runOnly: true },
      "test-token",
    );

    expect(mockedListActivities).toHaveBeenCalledTimes(1);
    expect(mockedWellness).not.toHaveBeenCalled();

    const structured = result.structuredContent as {
      run_only: boolean;
      source: string;
      totals: { load: number };
      current: { ctl: number; atl: number; tsb: number } | null;
      activity_types_included: string[];
    };
    expect(structured.run_only).toBe(true);
    expect(structured.source).toBe("computed");
    expect(structured.activity_types_included).toEqual([
      "Run",
      "TrailRun",
      "VirtualRun",
    ]);
    // The Ride's 999 load must not appear in a run-only total.
    expect(structured.totals.load).toBe(500);
    expect(structured.current).not.toBeNull();
    expect(structured.current!.ctl).toBeGreaterThan(0);

    const text = result.content[0]?.text ?? "";
    expect(text).toContain("computed locally");
  });

  it("reports insufficient data for a short history", async () => {
    mockedListActivities.mockResolvedValueOnce([run(2)]);
    mockedWellness.mockResolvedValueOnce([]);

    const result = await getTrainingLoadTool.execute(
      DEFAULT_INPUT,
      "test-token",
    );

    const structured = result.structuredContent as { trend: string };
    expect(structured.trend).toBe("insufficient data");
  });

  it("always notes that volume/warnings are run-based only", async () => {
    mockedListActivities.mockResolvedValueOnce([run(2)]);
    mockedWellness.mockResolvedValueOnce([]);

    const result = await getTrainingLoadTool.execute(
      DEFAULT_INPUT,
      "test-token",
    );

    const structured = result.structuredContent as { warnings: string[] };
    expect(
      structured.warnings.some((w) => w.includes("Run/TrailRun/VirtualRun")),
    ).toBe(true);
  });

  it("reports load for a window with no runs at all (whole-body)", async () => {
    mockedListActivities.mockResolvedValueOnce([
      run(2, {
        id: "strength",
        type: "WeightTraining",
        icu_training_load: 30,
        distance: 0,
      }),
    ]);
    mockedWellness.mockResolvedValueOnce([]);

    const result = await getTrainingLoadTool.execute(
      DEFAULT_INPUT,
      "test-token",
    );

    const structured = result.structuredContent as {
      totals: { runs: number; load: number };
      weekly_breakdown: unknown[];
    };
    expect(structured.totals.runs).toBe(0);
    expect(structured.totals.load).toBe(30);
    expect(structured.weekly_breakdown.length).toBe(1);
  });

  it("produces the same weekly load as the training-load app feed for the same activities", async () => {
    const activities = [
      run(2),
      run(9, {
        id: "strength",
        type: "WeightTraining",
        icu_training_load: 25,
        distance: 0,
      }),
    ];
    mockedListActivities.mockResolvedValueOnce(activities);
    mockedWellness.mockResolvedValueOnce([]);

    const result = await getTrainingLoadTool.execute(
      DEFAULT_INPUT,
      "test-token",
    );
    const structured = result.structuredContent as {
      weekly_breakdown: Array<{ week_starting: string; load: number }>;
      totals: { load: number };
    };

    const runActivities = activities.filter((a) =>
      RUN_TYPES.includes(a.type ?? ""),
    );
    const appData = buildTrainingLoadData(
      runActivities,
      trainingLoadWindow(28, TODAY),
      { loadActivities: activities, runOnly: false },
    );

    const textLoadByWeek = Object.fromEntries(
      structured.weekly_breakdown.map((w) => [w.week_starting, w.load]),
    );
    const appLoadByWeek = Object.fromEntries(
      appData.weeks.map((w) => [w.weekStarting, w.load]),
    );
    expect(textLoadByWeek).toEqual(appLoadByWeek);
    expect(structured.totals.load).toBe(appData.totals.load);
  });

  describe("HR zone split and long run", () => {
    const BOUNDS = [142, 154, 163, 171, 190];
    const zones = (times: number[], bounds = BOUNDS) => ({
      icu_hr_zones: bounds,
      icu_hr_zone_times: times,
    });
    // TODAY is Sunday 2026-06-28: run(2) and run(3) are in this week, run(9)
    // in the week before.
    const activities = () => [
      run(2, { distance: 5000, ...zones([100, 100, 200, 300, 300]) }),
      run(3, { distance: 15000, ...zones([100, 100, 200, 300, 300]) }),
      run(9, { distance: 10000 }),
      run(10, { distance: 4000, ...zones([60, 60, 60], [150, 160, 190]) }),
    ];

    async function call() {
      mockedListActivities.mockResolvedValueOnce(activities());
      mockedWellness.mockResolvedValueOnce([]);
      return getTrainingLoadTool.execute(DEFAULT_INPUT, "test-token");
    }

    it("reports each week's split, long run and the window's split in text and structured output", async () => {
      const result = await call();
      const structured = result.structuredContent as {
        totals: {
          hr_zone_s: number[] | null;
          intensity: { easy_pct: number } | null;
          hr_zone_runs_left_out: number;
        };
        weekly_breakdown: Array<{
          week_starting: string;
          hr_zone_s: number[] | null;
          intensity: unknown;
          long_run_km: number | null;
          long_run_id: string | null;
          long_run_pct: number | null;
        }>;
      };
      expect(TrainingLoadOutputSchema.safeParse(structured).success).toBe(true);

      const thisWeek = structured.weekly_breakdown.find(
        (w) => w.week_starting === "2026-06-22",
      )!;
      expect(thisWeek).toMatchObject({
        hr_zone_s: [200, 200, 400, 600, 600],
        intensity: { easy_pct: 20, moderate_pct: 20, hard_pct: 60 },
        long_run_km: 15,
        long_run_id: "run-3",
        long_run_pct: 75,
      });
      // run(9) has no zone times: null, not 0%. run(10) has another count.
      const lastWeek = structured.weekly_breakdown.find(
        (w) => w.week_starting === "2026-06-15",
      )!;
      expect(lastWeek).toMatchObject({
        hr_zone_s: null,
        intensity: null,
        long_run_km: 10,
        long_run_id: "run-9",
        long_run_pct: 71.4,
      });
      expect(structured.totals.hr_zone_s).toEqual([200, 200, 400, 600, 600]);
      expect(structured.totals.intensity?.easy_pct).toBe(20);
      expect(structured.totals.hr_zone_runs_left_out).toBe(2);

      const text = result.content[0]?.text ?? "";
      expect(text).toContain(
        "Run HR zones: easy 20% / moderate 20% / hard 60% (2 runs left out",
      );
      expect(text).toContain(
        "easy 20% / moderate 20% / hard 60%, long run 15 km on 2026-06-25 (75% of the week, run-3)",
      );
      expect(text).toContain("long run 10 km on 2026-06-19 (71.4% of the week");
    });

    it("gives the app feed the same split and long run", async () => {
      const result = await call();
      const structured = result.structuredContent as {
        weekly_breakdown: Array<{
          week_starting: string;
          hr_zone_s: number[] | null;
          long_run_id: string | null;
        }>;
        totals: { hr_zone_s: number[] | null };
      };
      const all = activities();
      const appData = buildTrainingLoadData(
        all,
        trainingLoadWindow(28, TODAY),
        {
          loadActivities: all,
          runOnly: false,
        },
      );
      expect(appData.weeks.map((w) => [w.weekStarting, w.hrZoneS])).toEqual(
        structured.weekly_breakdown.map((w) => [w.week_starting, w.hr_zone_s]),
      );
      expect(appData.weeks.map((w) => w.longRun?.id ?? null)).toEqual(
        structured.weekly_breakdown.map((w) => w.long_run_id),
      );
      expect(appData.totals.hrZoneS).toEqual(structured.totals.hr_zone_s);
    });
  });

  it("reports weekly efficiency and its trend, naming the basis", async () => {
    // TODAY is Sunday 2026-06-28. Complete weeks 06-01 to 06-15 have one
    // steady run each; run(14) is an interval session, left out.
    mockedListActivities.mockResolvedValueOnce([
      run(25, { gap: 3, average_heartrate: 150 }),
      run(14, {
        gap: 3,
        average_heartrate: 100,
        interval_summary: ["5x 4m51s 164bpm"],
      }),
      run(10, { gap: 3, average_heartrate: 144 }),
    ]);
    mockedWellness.mockResolvedValueOnce([]);
    const result = await getTrainingLoadTool.execute(
      DEFAULT_INPUT,
      "test-token",
    );
    const structured = result.structuredContent as {
      efficiency_trend: unknown;
      weekly_breakdown: Array<{
        week_starting: string;
        efficiency: number | null;
        efficiency_runs: number;
      }>;
    };
    expect(TrainingLoadOutputSchema.safeParse(structured).success).toBe(true);
    expect(
      structured.weekly_breakdown.map((w) => [
        w.week_starting,
        w.efficiency,
        w.efficiency_runs,
      ]),
    ).toEqual([
      ["2026-06-01", 1.2, 1],
      ["2026-06-08", null, 0],
      ["2026-06-15", 1.25, 1],
      ["2026-06-22", null, 0],
    ]);
    expect(structured.efficiency_trend).toEqual({
      earlier: {
        ef: 1.2,
        runs: 1,
        from_week: "2026-06-01",
        to_week: "2026-06-01",
        temperature_c: null,
        temperature_source: null,
        temperature_runs: 0,
      },
      later: {
        ef: 1.25,
        runs: 1,
        from_week: "2026-06-15",
        to_week: "2026-06-15",
        temperature_c: null,
        temperature_source: null,
        temperature_runs: 0,
      },
      change_pct: 4.2,
      temperature_change_c: null,
      temperature_not_compared:
        "The temperatures cannot be compared: no run in either half has one.",
      weather_note: null,
    });

    const text = result.content[0]?.text ?? "";
    expect(text).toContain(
      "Efficiency (whole-run grade-adjusted pace over average HR, m/min per beat, steady runs of 20+ min, higher is better): " +
        "1.2 in weeks 2026-06-01 to 2026-06-01 (1 run), 1.25 in weeks 2026-06-15 to 2026-06-15 (1 run), +4.2%",
    );
    expect(text).toContain("load 60, efficiency 1.25 (1 run)");
  });

  describe("temperature behind the efficiency trend", () => {
    // Steady runs in the weeks of 06-01 (25 days ago) and 06-15 (10 days ago).
    const trendFor = async (
      earlier: Partial<IntervalsActivity>,
      later: Partial<IntervalsActivity>,
    ) => {
      mockedListActivities.mockResolvedValueOnce([
        run(25, {
          gap: 3,
          average_heartrate: 150,
          file_type: "fit",
          ...earlier,
        }),
        run(10, { gap: 3, average_heartrate: 144, ...later }),
      ]);
      mockedWellness.mockResolvedValueOnce([]);
      const calls = mockedListActivities.mock.calls.length;
      const result = await getTrainingLoadTool.execute(
        DEFAULT_INPUT,
        "test-token",
      );
      expect(mockedListActivities.mock.calls.length - calls).toBe(1);
      expect(vi.mocked(getActivityFile)).not.toHaveBeenCalled();
      const { efficiency_trend } = TrainingLoadOutputSchema.parse(
        result.structuredContent,
      );
      // The weather explains the figures; it never changes them.
      expect(efficiency_trend).toMatchObject({
        earlier: { ef: 1.2 },
        later: { ef: 1.25 },
        change_pct: 4.2,
      });
      return { trend: efficiency_trend!, text: result.content[0]?.text ?? "" };
    };

    it("says a warmer later half can hide a gain", async () => {
      const { trend, text } = await trendFor(
        { average_temp: 11 },
        { average_temp: 18.5 },
      );
      expect(trend.earlier).toMatchObject({
        temperature_c: 11,
        temperature_source: "file",
        temperature_runs: 1,
      });
      expect(trend.temperature_change_c).toBe(7.5);
      expect(trend.weather_note).toMatch(
        /^The later half was 7\.5 °C warmer: .*can hide a gain in fitness\. This is temperature only/,
      );
      expect(text).toContain(
        `Temperature on those runs: 11 °C from 1 of 1 run (activity file), then 18.5 °C from 1 of 1 run (activity file), +7.5 °C. ${trend.weather_note}\n`,
      );
    });

    it("says a cooler later half can flatter it", async () => {
      const { trend } = await trendFor(
        { average_weather_temp: 24 },
        { average_weather_temp: 12 },
      );
      expect(trend.later.temperature_source).toBe("intervals.icu");
      expect(trend.weather_note).toMatch(
        /^The later half was 12 °C cooler: .*look better than it is/,
      );
    });

    it("does not compare a source that changes mid-window", async () => {
      const { trend, text } = await trendFor(
        { average_temp: 11 },
        { average_weather_temp: 25 },
      );
      expect(trend.earlier.temperature_source).toBe("file");
      expect(trend.later.temperature_source).toBe("intervals.icu");
      expect(trend.temperature_change_c).toBeNull();
      expect(trend.weather_note).toBeNull();
      expect(text).toContain(
        "(intervals.icu weather). The temperatures cannot be compared: they come from a different source in each half.",
      );
    });
  });

  describe("long runs side by side (#599)", () => {
    const mockedStreams = vi.mocked(getActivityStreams);
    const mockedSettings = vi.mocked(getSportSettings);
    /** A Sunday long run `weeksAgo` complete weeks back. */
    const longRun = (
      weeksAgo: number,
      overrides: Partial<IntervalsActivity> = {},
    ) =>
      run(weeksAgo * 7, {
        id: `long-${weeksAgo}`,
        distance: 20_000,
        moving_time: 6600,
        gap: 3.1,
        average_heartrate: 150,
        ...overrides,
      });
    /** 2 h at one speed, the heart rate `drift` bpm up in the second half. */
    const streamsWith = (drift: number, withAltitude = true) =>
      syntheticStreams(
        [
          { metres: 10_800, speed: 3, hr: 150 },
          { metres: 10_800, speed: 3, hr: 150 + drift },
        ],
        { withAltitude },
      );
    const call = async (runs: IntervalsActivity[], longRunDrift?: boolean) => {
      mockedListActivities.mockResolvedValueOnce(runs);
      mockedWellness.mockResolvedValueOnce([]);
      const progress = vi.fn();
      const result = await getTrainingLoadTool.execute(
        { days: 365, longRunDrift },
        "test-token",
        progress,
      );
      const text = result.content[0]?.text ?? "";
      if (result.isError) return { text, isError: true as const };
      const data = TrainingLoadOutputSchema.parse(result.structuredContent);
      const byId = new Map(
        data.weekly_breakdown.map((w) => [w.long_run_id, w.long_run]),
      );
      return { text, data, byId, progress, isError: false as const };
    };
    const ok = async (...args: Parameters<typeof call>) => {
      const result = await call(...args);
      if (result.isError) throw new Error(result.text);
      return result;
    };

    beforeEach(() => {
      mockedStreams.mockReset();
      mockedSettings.mockReset();
      mockedSettings.mockResolvedValue(
        {} as Awaited<ReturnType<typeof getSportSettings>>,
      );
    });

    it("lists each week's long run from the rows alone, with no more requests", async () => {
      const autoLaps = longRun(1, {
        distance: 24_000,
        moving_time: 7920,
        average_heartrate: 145,
        average_temp: 12,
        interval_summary: ["24x 5m30s 145bpm"],
      });
      const { text, data, byId } = await ok([
        longRun(2, { average_temp: 20 }),
        autoLaps,
      ]);

      expect(mockedListActivities).toHaveBeenCalledTimes(1);
      expect(mockedWellness).toHaveBeenCalledTimes(1);
      expect(mockedStreams).not.toHaveBeenCalled();
      expect(mockedSettings).not.toHaveBeenCalled();

      const summary = mapRunningSummary(autoLaps, null);
      const week = data.weekly_breakdown.find(
        (w) => w.long_run_id === "long-1",
      )!;
      expect(week.long_run).toEqual({
        date: "2026-06-21",
        pace_min_per_km: summary.pace_min_per_km,
        gap_min_per_km: summary.gap_min_per_km,
        avg_hr: 145,
        // The week's only steady run, so the weekly figure is its own.
        efficiency: week.efficiency,
        temperature_c: 12,
        race: false,
        rep_session: false,
      });
      expect(week.long_run?.pace_min_per_km).toBe("5:30");
      expect(week.efficiency).toBe(1.283);
      expect(byId.get("long-2")?.temperature_c).toBe(20);
      expect(data.long_run_trend).toMatchObject({
        earlier: { runs: 1, distance_km: 20, efficiency: 1.24 },
        later: { runs: 1, distance_km: 24, efficiency: 1.283 },
        distance_change_km: 4,
        efficiency_change_pct: 3.5,
        drift_change_pts: null,
        temperature_change_c: -8,
      });
      expect(data.long_run_trend?.weather_note).toContain("8 °C cooler");
      expect(text).toContain(
        "  2026-06-21: 24 km, 5:30 /km, GAP 5:23 /km, 145 bpm, efficiency 1.283, 12 °C\n",
      );
      expect(text).toContain("temperature: activity file)");
      expect(text).toContain("20 km, then 24 km (+4 km)");
      expect(text).not.toContain("  Drift: ");
    });

    it("says which run an odd count leaves out of both halves", async () => {
      const line =
        "  The middle run (2026-06-14) is in neither half, so that both have the same number of runs.\n";
      const odd = await ok([longRun(3), longRun(2), longRun(1)]);
      expect(odd.text).toContain(line);
      const even = await ok([longRun(4), longRun(3), longRun(2), longRun(1)]);
      expect(even.text).toContain("Earlier (2 runs");
      expect(even.text).not.toContain("middle run");
    });

    it("rounds temperatures, and prints a small distance change in full", async () => {
      const { text, data, byId } = await ok([
        longRun(2, { distance: 16_250, average_temp: 17.283783 }),
        longRun(1, { distance: 16_270, average_temp: 17.3 }),
      ]);
      expect(byId.get("long-2")?.temperature_c).toBe(17.3);
      expect(data.long_run_trend?.distance_change_km).toBe(0.02);
      expect(text).toContain("16.25 km, then 16.27 km (+0.02 km)");
    });

    it("never explains a change with the heat of a run that is not in it", async () => {
      const noHr = { average_heartrate: null };
      const { text, data } = await ok([
        longRun(4, { average_temp: 17.3 }),
        longRun(3, { ...noHr, average_temp: 8 }),
        longRun(2, { ...noHr, average_temp: 35 }),
        longRun(1, { average_temp: 17.3 }),
      ]);
      expect(data.long_run_trend).toMatchObject({
        temperature_basis: "efficiency",
        temperature_change_c: 0,
        weather_note: null,
      });
      expect(text).toContain(
        "  Temperature of the runs with an efficiency: 17.3 °C from 1 of 1 run (activity file)",
      );
      expect(text).not.toMatch(/cooler|warmer/);
    });

    it("shows and marks a race, a rep session and the week in progress, and compares none", async () => {
      const { text, data, byId } = await ok([
        longRun(3),
        longRun(2, { race: true }),
        longRun(1, { interval_summary: ["6x 5m0s 170bpm"] }),
        longRun(0),
      ]);
      expect(byId.get("long-2")).toMatchObject({ race: true });
      expect(byId.get("long-1")).toMatchObject({
        rep_session: true,
        efficiency: null,
      });
      expect(data.long_run_trend).toBeNull();
      expect(text).toContain("2026-06-14 (race: not compared): 20 km");
      expect(text).toContain("2026-06-21 (rep session: not compared): 20 km");
      expect(text).toContain("2026-06-28 (partial week: not compared): 20 km");
      expect(text).toContain("Earlier against later: needs 2 long runs");
    });

    it("never calls a run with no temperature cooler or warmer", async () => {
      const { text, data, byId } = await ok([
        longRun(2, { average_temp: 25 }),
        longRun(1),
      ]);
      expect(byId.get("long-1")?.temperature_c).toBeNull();
      expect(data.long_run_trend).toMatchObject({
        temperature_change_c: null,
        temperature_not_compared:
          "The temperatures cannot be compared: no run in the later half has one.",
        weather_note: null,
      });
      expect(text).not.toMatch(/cooler|warmer/);
    });

    it("computes drift from streams for every run, not intervals.icu's own value", async () => {
      mockedStreams.mockImplementation(async (_key, id) =>
        streamsWith(id === "long-2" ? 15 : 6),
      );
      const second = longRun(1, { decoupling: 99 });
      const { text, data, byId, progress } = await ok(
        [longRun(2, { decoupling: 99 }), second],
        true,
      );
      const { analysis } = await streamAerobicAnalysis(
        "test-token",
        "long-1",
        second,
        null,
        { basis: "gap" },
      );
      const later = byId.get("long-1")?.drift_pct;
      expect(later).toBe(Math.round(analysis.decouplingPct * 10) / 10);
      expect(byId.get("long-1")?.drift_note).toBeNull();
      expect(byId.get("long-2")?.drift_pct).toBeGreaterThan(8);
      expect(data.long_run_trend?.drift_change_pts).toBeLessThan(-4);
      expect(text).toContain(`drift +${later}%`);
      expect(text).toMatch(/ {2}Drift: \+9\.\d% \(1 run\), then \+3\.\d%/);
      expect(progress).toHaveBeenCalledWith("Reading streams of 2 long runs…", {
        important: true,
      });
      expect(progress).toHaveBeenCalledWith("Read streams of long run 2 of 2");
      // One settings read, however many runs share the sport.
      expect(mockedSettings).toHaveBeenCalledTimes(1);
    });

    it("gives null and a reason for a run it cannot analyse", async () => {
      mockedSettings.mockRejectedValue(handledNotFound("getSportSettings"));
      mockedStreams.mockImplementation(async (_key, id) => {
        if (id === "long-6") return [];
        if (id === "long-5")
          return streamsWith(5).filter((s) => s.type !== "heartrate");
        if (id === "long-4") return streamsWith(5, false);
        if (id === "long-3")
          return syntheticStreams([{ metres: 3000, speed: 3 }]);
        return streamsWith(5);
      });
      const { text, data, byId } = await ok(
        [
          longRun(6),
          longRun(5),
          longRun(4),
          longRun(3),
          longRun(2),
          longRun(1, { interval_summary: ["6x 5m0s 170bpm"] }),
        ],
        true,
      );
      const note = (id: string) => {
        expect(byId.get(id)?.drift_pct).toBeNull();
        return byId.get(id)?.drift_note;
      };
      expect(note("long-6")).toBe("the activity has no streams");
      expect(note("long-5")).toContain("No heart rate stream");
      expect(note("long-4")).toContain("no elevation data");
      expect(note("long-3")).toContain("under 10 minutes");
      expect(note("long-1")).toContain("rep session");
      expect(byId.get("long-2")?.drift_pct).toBeGreaterThan(0);
      expect(data.long_run_trend?.drift_change_pts).toBeNull();
      expect(text).toContain("no drift (the activity has no streams)");
      expect(text).toContain("Drift: not compared");
    });

    it("reads 12 streams at most, spread over the block, and says so", async () => {
      mockedStreams.mockImplementation(async () => streamsWith(5));
      const { data, byId } = await ok(
        Array.from({ length: 20 }, (_, i) => longRun(i + 1)),
        true,
      );
      expect(mockedStreams).toHaveBeenCalledTimes(12);
      expect(data.long_run_trend).toMatchObject({
        earlier: { runs: 10, drift_runs: 6 },
        later: { runs: 10, drift_runs: 6 },
      });
      expect(
        [...byId.values()].filter(
          (r) => r?.drift_note === "not read: over 12 runs",
        ),
      ).toHaveLength(8);
      expect(data.warnings.join("\n")).toContain("12 of 20 long runs");
    });

    it("warns when the compared runs' grade has two sources", async () => {
      mockedStreams.mockImplementation(async () => {
        const streams = streamsWith(5);
        const altitude = streams.find((s) => s.type === "altitude")!;
        return [...streams, { ...altitude, type: "fixed_altitude" }];
      });
      const warningsFor = async (corrected: number, weeks: number[]) => {
        const { data } = await ok(
          weeks.map((week) =>
            longRun(week, { use_elevation_correction: week === corrected }),
          ),
          true,
        );
        return data.warnings.join("\n");
      };
      expect(await warningsFor(2, [2, 1])).toContain(
        "those runs use corrected elevation and the recorded (barometric) altitude",
      );
      // The middle run of an odd count is in neither half.
      expect(await warningsFor(2, [3, 2, 1])).not.toContain("like for like");
    });

    it("fails the call on a rate limit: only missing data is a null drift", async () => {
      mockedStreams.mockRejectedValue(handledRateLimit("getActivityStreams"));
      const { isError, text } = await call([longRun(2), longRun(1)], true);
      expect(isError).toBe(true);
      expect(text).toMatch(/rate limit/i);
    });
  });

  it("says when efficiency has too few weeks for a trend", async () => {
    mockedListActivities.mockResolvedValueOnce([run(3)]);
    mockedWellness.mockResolvedValueOnce([]);
    const result = await getTrainingLoadTool.execute(
      DEFAULT_INPUT,
      "test-token",
    );
    expect(result.content[0]?.text).toContain(
      "higher is better): needs 2 complete weeks with a steady run",
    );
    expect(
      (result.structuredContent as { efficiency_trend: unknown })
        .efficiency_trend,
    ).toBeNull();
  });

  it("drops the oldest weeks' run lists to stay under the response budget, and says so", async () => {
    // A run a day for a year: the lists alone outgrow the budget.
    mockedListActivities.mockResolvedValueOnce(
      Array.from({ length: 365 }, (_, d) =>
        run(d, { name: "A long enough run name to cost characters" }),
      ),
    );
    mockedWellness.mockResolvedValueOnce([]);

    const result = await getTrainingLoadTool.execute(
      { days: 365, runOnly: false },
      "test-token",
    );
    const structured = result.structuredContent as {
      warnings: string[];
      weekly_breakdown: Array<{ activities: unknown[]; long_run_id: string }>;
    };
    const text = result.content[0]?.text ?? "";
    expect(text.length + JSON.stringify(structured).length).toBeLessThanOrEqual(
      RESPONSE_BUDGET_CHARS,
    );
    const weeks = structured.weekly_breakdown;
    expect(weeks[0]!.activities).toEqual([]);
    expect(weeks[0]!.long_run_id).toBeTruthy();
    expect(weeks[weeks.length - 1]!.activities.length).toBeGreaterThan(0);
    expect(text).toContain("run lists and long run details of the first");
  });

  it("keeps recent run lists and long run details together over a year", async () => {
    mockedListActivities.mockResolvedValueOnce(
      Array.from({ length: 53 * 7 }, (_, d) => run(d)).filter(
        (_, d) => d % 7 < 4,
      ),
    );
    mockedWellness.mockResolvedValueOnce([]);
    const result = await getTrainingLoadTool.execute(
      { days: 365 },
      "test-token",
    );
    const { weekly_breakdown: weeks } = TrainingLoadOutputSchema.parse(
      result.structuredContent,
    );
    const kept = weeks.map((w) => w.activities.length > 0);
    expect(kept.filter(Boolean).length).toBeGreaterThan(12);
    expect(kept).toEqual([...kept].sort((a, b) => Number(a) - Number(b)));
    expect(weeks.map((w) => w.long_run !== undefined)).toEqual(kept);
  });

  it("measures the built response when the text is long too: a spike in every week stays under the budget", async () => {
    // Volume grows 30% a week for a year: nearly every week carries a
    // warning, so the text runs far past any per-week estimate.
    const weeks = 53;
    mockedListActivities.mockResolvedValueOnce(
      Array.from({ length: weeks * 3 }, (_, i) => {
        const week = Math.floor(i / 3);
        return run((weeks - 1 - week) * 7 + (i % 3), {
          name: "A long enough run name to cost characters in every week",
          distance: 3000 * 1.3 ** week,
        });
      }),
    );
    mockedWellness.mockResolvedValueOnce([]);

    const result = await getTrainingLoadTool.execute(
      { days: 365, runOnly: false },
      "test-token",
    );
    const structured = result.structuredContent as {
      warnings: string[];
      weekly_breakdown: Array<{ activities: unknown[] }>;
    };
    const text = result.content[0]?.text ?? "";
    expect(text.length).toBeGreaterThan(1_500 + 200 * weeks);
    expect(structured.warnings.length).toBeGreaterThan(30);
    expect(text.length + JSON.stringify(structured).length).toBeLessThanOrEqual(
      RESPONSE_BUDGET_CHARS,
    );
    expect(structured.weekly_breakdown[0]!.activities).toEqual([]);
    expect(text).toContain("  Average distance: ");
    expect(
      structured.warnings.filter((w) => w.startsWith("The run lists and")),
    ).toHaveLength(1);
  });

  it("returns isError when the fetch fails", async () => {
    mockedListActivities.mockRejectedValueOnce(new Error("Rate limited"));

    const result = await getTrainingLoadTool.execute(
      DEFAULT_INPUT,
      "test-token",
    );

    expect(result.isError).toBe(true);
    expect(result.content?.[0]?.text).toContain("Rate limited");
  });
});

function runOn(date: string, km: number): IntervalsActivity {
  return {
    id: `run-${date}`,
    name: "Run",
    type: "Run",
    start_date_local: `${date}T07:00:00`,
    distance: km * 1000,
    moving_time: km * 330,
    total_elevation_gain: 0,
    icu_training_load: km * 6,
  } as IntervalsActivity;
}

/**
 * The issue's steady runner: 60 km every week, 8 km Monday to Thursday and
 * Saturday, 20 km Sunday, Friday off.
 */
function steadyRuns(from: string, to: string): IntervalsActivity[] {
  const kmByDay = [8, 8, 8, 8, 0, 8, 20]; // Monday first
  const runs: IntervalsActivity[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const km = kmByDay[daysBetween(startOfWeekMonday(date), date)]!;
    if (km > 0) runs.push(runOn(date, km));
  }
  return runs;
}

describe("get-training-load weeks (#43)", () => {
  interface Structured {
    period: { days: number; start_date: string; end_date: string };
    averages: { runs_per_week: number; distance_km_per_week: number };
    trend: string;
    warnings: string[];
    weekly_breakdown: Array<{ week_starting: string; distance_km: number }>;
  }

  /** Serves only the activities inside the requested range, as intervals.icu does. */
  function serve(activities: IntervalsActivity[]) {
    mockedListActivities.mockImplementation(async (_key, { oldest, newest }) =>
      activities.filter((a) => {
        const date = a.start_date_local.split("T")[0]!;
        return date >= oldest && date <= newest;
      }),
    );
    mockedWellness.mockResolvedValue([]);
  }

  async function callOn(today: string, days: number) {
    vi.setSystemTime(new Date(`${today}T12:00:00Z`));
    const result = await getTrainingLoadTool.execute(
      { days, runOnly: false },
      "test-token",
    );
    return {
      structured: result.structuredContent as Structured,
      text: result.content[0]?.text ?? "",
    };
  }

  const spikeWarnings = (warnings: string[]) =>
    warnings.filter((w) => /Volume spike/.test(w));

  beforeEach(() => {
    vi.useFakeTimers();
    mockedWellness.mockReset();
    mockedListActivities.mockReset();
    serve(steadyRuns("2026-07-01", "2026-10-31"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads a steady runner as steady on a Saturday: no warnings, stable, 60 km/week", async () => {
    // Before the fix the window started on Sunday 2026-08-30, so the first
    // week held 1 day (20 km): "Volume increased 200%", a "decreasing
    // significantly" trend against the unfinished current week, and an
    // average of 48 km over 5 buckets.
    const { structured, text } = await callOn("2026-09-26", 28);

    expect(structured.period).toEqual({
      days: 34,
      start_date: "2026-08-24",
      end_date: "2026-09-26",
      ends_today: true,
    });
    expect(structured.weekly_breakdown.map((w) => w.distance_km)).toEqual([
      60, 60, 60, 60, 40,
    ]);
    expect(spikeWarnings(structured.warnings)).toEqual([]);
    expect(structured.trend).toBe("stable");
    expect(structured.averages.distance_km_per_week).toBe(60);
    expect(structured.averages.runs_per_week).toBe(6);
    expect(structured.warnings).toContain(
      "Week of 2026-09-21 is in progress (6 of 7 days): averages and the trend leave it out.",
    );
    expect(text).toContain(
      "2026-08-24 to 2026-09-26 (4 complete weeks and this week so far",
    );
    expect(text).toContain("Weekly Averages (4 complete weeks)");
    expect(text).toContain(
      "Week of 2026-09-21 (in progress, 6 of 7 days): 5 runs, 40 km",
    );
  });

  it("reads a steady runner as steady on a Tuesday", async () => {
    // Before the fix: buckets of 44, 60, 60, 60 and 16 km, a "+36%" warning
    // and a "decreasing significantly" trend.
    const { structured } = await callOn("2026-09-29", 28);

    expect(structured.weekly_breakdown.map((w) => w.distance_km)).toEqual([
      60, 60, 60, 60, 16,
    ]);
    expect(spikeWarnings(structured.warnings)).toEqual([]);
    expect(structured.trend).toBe("stable");
    expect(structured.averages.distance_km_per_week).toBe(60);
  });

  it("averages a 56-day window over 8 complete weeks, not 9 buckets", async () => {
    const { structured, text } = await callOn("2026-09-26", 56);

    expect(structured.period.start_date).toBe("2026-07-27");
    expect(structured.weekly_breakdown).toHaveLength(9);
    expect(structured.averages.distance_km_per_week).toBe(60);
    expect(text).toContain("Weekly Averages (8 complete weeks)");
  });

  it("gives every weekday the same verdict for the same training", async () => {
    for (let i = 0; i < 7; i += 1) {
      const { structured } = await callOn(addDays("2026-09-21", i), 28);
      expect(spikeWarnings(structured.warnings)).toEqual([]);
      expect(structured.trend).toBe("stable");
      expect(structured.averages.distance_km_per_week).toBe(60);
    }
  });

  it("gives the same warnings as the app feed for the 30, 0, 0, 45 km weeks", async () => {
    // 2026-06-29 is a Monday with no run yet, so all four weeks are complete.
    const activities = [runOn("2026-06-03", 30), runOn("2026-06-24", 45)];
    serve(activities);

    const { structured } = await callOn("2026-06-29", 28);
    const appData = buildTrainingLoadData(
      activities,
      trainingLoadWindow(28, "2026-06-29"),
      { loadActivities: activities, runOnly: false },
    );

    const textWarnings = spikeWarnings(structured.warnings);
    const appWarnings = appData.weeks.flatMap((w) =>
      w.warningReasons.map((reason) => `Week of ${w.weekStarting}: ${reason}`),
    );
    expect(textWarnings).toEqual([
      "Week of 2026-06-22: Volume spike: 45 km is 4.5 times the 10 km average of the previous 3 weeks",
    ]);
    expect(appWarnings).toEqual(textWarnings);
  });

  it("counts a layoff that is still going on: 2 weeks of 50 km, then 2 empty weeks", async () => {
    // 2026-07-01 is a Wednesday with no run yet this week. Before, the
    // weeks after the last run were left out: 50 km/week over 2 weeks and
    // "limited data", while the athlete had not run for 2 weeks.
    const activities = [runOn("2026-06-02", 50), runOn("2026-06-09", 50)];
    serve(activities);

    const { structured, text } = await callOn("2026-07-01", 28);
    const appData = buildTrainingLoadData(
      activities,
      trainingLoadWindow(28, "2026-07-01"),
      { loadActivities: activities, runOnly: false },
    );

    // Text tool: the trend and the averages count all 4 complete weeks.
    expect(structured.weekly_breakdown.map((w) => w.distance_km)).toEqual([
      50, 50, 0, 0, 0,
    ]);
    expect(structured.trend).toBe("decreasing significantly");
    expect(structured.averages.distance_km_per_week).toBe(25);
    expect(structured.averages.runs_per_week).toBe(0.5);
    expect(text).toContain("Weekly Averages (4 complete weeks)");
    expect(text).toContain(
      "Trend: decreasing significantly (weeks of 2026-06-15 and 2026-06-22 vs 2026-06-01 and 2026-06-08)",
    );
    // No "unusually high" warning on the 50 km weeks from the lower
    // average the layoff brings.
    expect(spikeWarnings(structured.warnings)).toEqual([]);

    // App feed: the same weeks, a trend line that falls with the layoff, and
    // the same (no) warnings.
    expect(appData.weeks.map((w) => [w.weekStarting, w.distanceKm])).toEqual(
      structured.weekly_breakdown.map((w) => [w.week_starting, w.distance_km]),
    );
    expect(appData.weeks.map((w) => w.trendKm)).toEqual([
      50,
      33.33,
      16.67,
      0,
      null,
    ]);
    expect(appData.weeks.some((w) => w.warning)).toBe(false);
  });
});

describe("get-training-load with newest (#80)", () => {
  /** A past Sunday and a past Wednesday, both before TODAY (a Sunday). */
  const PAST_SUNDAY = "2026-04-12";
  const PAST_WEDNESDAY = "2026-04-08";

  interface Structured {
    period: {
      days: number;
      start_date: string;
      end_date: string;
      ends_today: boolean;
    };
    source: string;
    current: { date: string; ctl: number; atl: number; tsb: number } | null;
    averages: { runs_per_week: number; distance_km_per_week: number };
    warnings: string[];
    weekly_breakdown: Array<{ week_starting: string; distance_km: number }>;
  }

  /**
   * A 20 km run every Wednesday from 2026-01-07 to 2026-06-24: some before
   * each past window, some inside it, and some after it, which no request
   * to a past newest may reach.
   */
  const weeklyRuns = Array.from({ length: 25 }, (_, i) =>
    runOn(addDays("2026-01-07", 7 * i), 20),
  );

  /** Serves only the rows inside the requested range, as intervals.icu does. */
  function serve(
    activities: IntervalsActivity[],
    wellness: IntervalsWellness[] = [],
  ) {
    mockedListActivities.mockImplementation(async (_key, { oldest, newest }) =>
      activities.filter((a) => {
        const date = a.start_date_local.split("T")[0]!;
        return date >= oldest && date <= newest;
      }),
    );
    mockedWellness.mockImplementation(async (_key, { oldest, newest }) =>
      wellness.filter((row) => row.id >= oldest && row.id <= newest),
    );
  }

  async function call(input: Record<string, unknown>) {
    const result = await getTrainingLoadTool.execute(
      { days: 84, runOnly: false, ...input },
      "test-token",
    );
    return {
      result,
      structured: result.structuredContent as Structured | undefined,
      text: result.content[0]?.text ?? "",
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
    mockedWellness.mockReset();
    mockedListActivities.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports the 12 weeks to a past Sunday for days 84, all of them complete", async () => {
    serve(weeklyRuns, [
      wellnessRow("2026-04-11", { ctl: 48.2, atl: 41.7 }),
      wellnessRow(PAST_SUNDAY, { ctl: 48.5, atl: 40 }),
      // After newest: never read.
      wellnessRow("2026-04-13", { ctl: 99, atl: 99 }),
    ]);

    const { structured, text } = await call({ newest: PAST_SUNDAY });

    expect(structured!.period).toEqual({
      days: 84,
      start_date: "2026-01-19",
      end_date: PAST_SUNDAY,
      ends_today: false,
    });
    expect(TrainingLoadOutputSchema.safeParse(structured).success).toBe(true);
    expect(structured!.weekly_breakdown.map((w) => w.week_starting)).toEqual(
      Array.from({ length: 12 }, (_, i) => addDays("2026-01-19", 7 * i)),
    );
    expect(structured!.averages.distance_km_per_week).toBe(20);
    expect(structured!.current).toEqual({
      date: PAST_SUNDAY,
      ctl: 48.5,
      atl: 40,
      tsb: 8.5,
    });
    expect(structured!.warnings[0]).toBe(
      `This window ends on ${PAST_SUNDAY}, before today (${TODAY}). It is a past block: CTL/ATL/TSB are as of its last day with data, not today.`,
    );
    expect(mockedListActivities.mock.calls[0]![1]).toEqual({
      oldest: "2025-12-22",
      newest: PAST_SUNDAY,
    });
    expect(mockedWellness.mock.calls[0]![1]).toEqual({
      oldest: "2026-01-19",
      newest: PAST_SUNDAY,
    });

    expect(text).toContain(
      `2026-01-19 to ${PAST_SUNDAY} (12 complete weeks, CTL/ATL source: intervals.icu)`,
    );
    expect(text).toContain(`End of window (as of ${PAST_SUNDAY})`);
    expect(text).not.toContain("Current (as of");
    expect(text).toContain("Weekly Averages (12 complete weeks)");
    expect(text).not.toContain("in progress");
    expect(text).not.toContain("partial");
  });

  it("calls a past mid-week newest's week partial, not in progress", async () => {
    serve(weeklyRuns);

    const { structured, text } = await call({ newest: PAST_WEDNESDAY });

    expect(structured!.period).toEqual({
      days: 87,
      start_date: "2026-01-12",
      end_date: PAST_WEDNESDAY,
      ends_today: false,
    });
    expect(structured!.weekly_breakdown).toHaveLength(13);
    expect(structured!.warnings).toContain(
      `Week of 2026-04-06 is partial (3 of 7 days, to ${PAST_WEDNESDAY}): averages and the trend leave it out.`,
    );
    expect(text).toContain(
      `2026-01-12 to ${PAST_WEDNESDAY} (12 complete weeks and a partial week of 3 days, CTL/ATL source: intervals.icu)`,
    );
    expect(text).toContain(
      "Week of 2026-04-06 (partial, 3 of 7 days): 1 runs, 20 km",
    );
    expect(text).toContain("Weekly Averages (12 complete weeks)");
    expect(text).not.toContain("in progress");
  });

  it("averages over the partial week when it holds the only runs", async () => {
    serve([runOn("2026-04-07", 10)]);

    const { text } = await call({ newest: PAST_WEDNESDAY });

    expect(text).toContain("Weekly Averages (the partial week)");
    expect(text).not.toContain("this week so far");
  });

  it("counts the run-only runway back from newest, not from today", async () => {
    serve(weeklyRuns);

    const { structured } = await call({
      newest: PAST_SUNDAY,
      runOnly: true,
    });

    expect(mockedListActivities.mock.calls[0]![1]).toEqual({
      oldest: addDays(PAST_SUNDAY, -(84 + RUN_ONLY_RUNWAY_DAYS - 1)),
      newest: PAST_SUNDAY,
    });
    expect(structured!.source).toBe("computed");
    expect(structured!.current?.date).toBe(PAST_SUNDAY);
    expect(mockedWellness).not.toHaveBeenCalled();
  });

  it("is the same call as no newest when newest is today", async () => {
    serve(weeklyRuns, [wellnessRow(TODAY, { ctl: 50, atl: 45 })]);

    const omitted = await call({});
    const today = await call({ newest: TODAY });

    expect(today.structured).toEqual(omitted.structured);
    expect(today.text).toBe(omitted.text);
    expect(omitted.structured!.period.ends_today).toBe(true);
    const [omittedList, todayList] = mockedListActivities.mock.calls;
    expect(todayList![1]).toEqual(omittedList![1]);
    const [omittedWellness, todayWellness] = mockedWellness.mock.calls;
    expect(todayWellness![1]).toEqual(omittedWellness![1]);
  });

  it("refuses a newest after today before any fetch", async () => {
    const { result, structured } = await call({ newest: "2026-06-29" });

    expect(result.isError).toBe(true);
    expect(structured).toBeUndefined();
    expect(result.content[0]?.text).toBe(
      "❌ newest 2026-06-29 is after today (2026-06-28). Use today or an earlier date, or leave newest out to end the window today.",
    );
    expect(mockedListActivities).not.toHaveBeenCalled();
    expect(mockedWellness).not.toHaveBeenCalled();
  });

  it("names newest in the error when a past window's fetch fails", async () => {
    // A network fault: no HTTP status, so the text keeps the context.
    mockedListActivities.mockRejectedValueOnce(new Error("socket hang up"));

    const { result } = await call({ newest: PAST_SUNDAY });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(
      `fetch training load for 84 days to ${PAST_SUNDAY}`,
    );
  });
});

describe("get-training-load steady runs above zone 2 (#697)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const hard = (daysAgo: number, overrides: Partial<IntervalsActivity> = {}) =>
    run(daysAgo, {
      icu_hr_zones: [130, 145, 155, 165, 190],
      icu_hr_zone_times: [0, 900, 900, 1800, 0],
      average_heartrate: 160,
      average_temp: 27,
      ...overrides,
    });
  const load = async (activities: IntervalsActivity[], days = 28) => {
    mockedWellness.mockResolvedValue([]);
    mockedListActivities.mockResolvedValue(activities);
    const result = await getTrainingLoadTool.execute({ days }, "key");
    return {
      text: result.content[0]!.text,
      data: TrainingLoadOutputSchema.parse(
        (result as { structuredContent: unknown }).structuredContent,
      ).steady_runs,
    };
  };

  it("names each run with its share, heart rate and temperature", async () => {
    const { text, data } = await load([
      hard(3, { name: "Easy 10 km" }),
      hard(5, { icu_hr_zone_times: [3000, 600, 0, 0, 0] }),
    ]);
    expect(data).toMatchObject({ judged: 2, above_easy: 1, limit_pct: 50 });
    expect(text).toContain("1 of 2 steady runs.");
    expect(text).toContain(
      "Easy 10 km: 75% above zone 2, 10 km, 6:00 /km, 160 bpm, 27 °C [run-3]",
    );
    expect(text).toContain("does not say which were meant to be easy");
  });

  it("takes each temperature from the long runs' source, and names it", async () => {
    const { text, data } = await load(
      [3, 10, 17].map((day) =>
        hard(day, day === 10 ? { average_weather_temp: 17 } : {}),
      ),
    );
    expect(data.temperature_source).toBe("file");
    expect(data.runs.map((r) => r.temperature_c)).toEqual([27, 27, 27]);
    expect(text).toContain("Temperature: activity file.");
  });

  it("lists 15 at most and says how to get the rest", async () => {
    const { text, data } = await load(
      Array.from({ length: 18 }, (_, i) => hard(i + 1)),
    );
    expect(data.above_easy).toBe(18);
    expect(data.runs).toHaveLength(15);
    expect(text).toContain(
      "(3 more with the same or a smaller share: use fewer days",
    );
  });

  it("says when no run can be judged", async () => {
    const { text } = await load([run(3)]);
    expect(text).toContain("No steady run with HR zone times to judge.");
  });
});
