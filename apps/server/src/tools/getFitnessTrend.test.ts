import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handledRateLimit } from "../__fixtures__/errors";
import { CallCancelledError } from "../callScope";
import { resetFormDisplay } from "../formDisplay";
import {
  getAthleteFormAsPercent,
  getWellness,
  type IntervalsActivity,
  type IntervalsEvent,
  type IntervalsWellness,
  listActivities,
  listPlannedWorkouts,
} from "../intervalsClient";
import { addDays, daysBetween } from "../utils/localDate";
import { getFitnessTrendTool } from "./getFitnessTrend";
import { FitnessTrendOutputSchema } from "./outputs";

vi.mock("../intervalsClient", async () => {
  const actual =
    await vi.importActual<typeof import("../intervalsClient")>(
      "../intervalsClient",
    );
  return {
    ...actual,
    getWellness: vi.fn(),
    listActivities: vi.fn(),
    // An empty calendar unless a test plans workouts on it.
    listPlannedWorkouts: vi.fn(async () => []),
    // The athlete's "form as percent" setting (#512): off unless a test
    // turns it on.
    getAthleteFormAsPercent: vi.fn(async () => false),
  };
});
vi.mock("../config", async () => {
  const actual = await vi.importActual<typeof import("../config")>("../config");
  return { ...actual, getTimeZone: vi.fn(() => "UTC") };
});

const mockedWellness = vi.mocked(getWellness);
const mockedListActivities = vi.mocked(listActivities);
const mockedPlannedWorkouts = vi.mocked(listPlannedWorkouts);

const TODAY = "2026-06-28";
const DEFAULT_INPUT = { days: 90, runOnly: false, targetTsb: 10 };

/** YYYY-MM-DD `days` from TODAY, for taper/planned-load dates. */
function inDays(days: number): string {
  return addDays(TODAY, days);
}

/** Planned workouts on the calendar, one per date. */
function workouts(...dates: string[]): IntervalsEvent[] {
  return dates.map((date, i) => ({
    id: i + 1,
    start_date_local: `${date}T00:00:00`,
    category: "WORKOUT",
    type: "Run",
  }));
}

/** One wellness row with explicit, directly-read ctl/atl (never a recurrence). */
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

/**
 * `days` consecutive rows ending at `endDate`, values from `valueOf(daysAgo)`.
 * Not derived from the CTL/ATL recurrence: whole-body reads these numbers
 * straight off the row, so a test fixture never needs to reproduce the model.
 */
function wellnessWindow(
  endDate: string,
  days: number,
  atDaysAgo: (daysAgo: number) => {
    ctl: number;
    atl: number;
    ctlLoad?: number;
    atlLoad?: number;
  },
): IntervalsWellness[] {
  const start = addDays(endDate, -(days - 1));
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(start, i);
    return wellnessRow(date, atDaysAgo(days - 1 - i));
  });
}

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
    icu_training_load: 60,
    ...overrides,
  } as IntervalsActivity;
}

describe("get-fitness-trend execute (whole-body, default)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
    mockedWellness.mockReset();
    mockedListActivities.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads the 7 days before the window for the ramp and ctl_7d_delta (#224)", async () => {
    // CTL climbs 1/day for 14 days; the window is the last 7 of them.
    mockedWellness.mockResolvedValueOnce(
      wellnessWindow(TODAY, 14, (daysAgo) => ({ ctl: 60 - daysAgo, atl: 70 })),
    );
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 7 },
      "test-key",
    );

    expect(mockedWellness.mock.calls[0]![1]).toEqual({
      oldest: addDays(TODAY, -13),
      newest: TODAY,
    });
    const structured = result.structuredContent as {
      daily: { date: string }[];
      trend: { ctl_7d_delta: number } | null;
      bands: { kind: string; start_date: string }[];
      warnings: string[];
    };
    // The lookback rows feed the deltas only, not the series or the gaps.
    expect(structured.daily).toHaveLength(7);
    expect(structured.warnings.join(" ")).not.toMatch(/no wellness/);
    expect(structured.trend!.ctl_7d_delta).toBe(7);
    const ramp = structured.bands.filter((b) => b.kind === "steep-ramp");
    expect(ramp[0]!.start_date).toBe(addDays(TODAY, -6));
  });

  it("reads whole-body CTL/ATL directly from wellness, never recomputing the recurrence", async () => {
    // These ctl/atl jumps are impossible from the standard 42/7-day
    // recurrence fed ctlLoad/atlLoad (a real model could never move ATL from
    // 60.1 to 25.0, or CTL from 39.9 to 91.2, in a single day from these
    // loads); the assertions below only pass if the tool reads `ctl`/`atl`
    // straight off each row instead of recomputing them.
    const wellness = [
      wellnessRow(addDays(TODAY, -2), {
        ctl: 38.4,
        atl: 60.1,
        ctlLoad: 70,
        atlLoad: 95,
      }),
      wellnessRow(addDays(TODAY, -1), {
        ctl: 39.9,
        atl: 25.0,
        ctlLoad: 0,
        atlLoad: 0,
      }),
      wellnessRow(TODAY, { ctl: 91.2, atl: 84.7, ctlLoad: 65, atlLoad: 110 }),
    ];
    mockedWellness.mockResolvedValueOnce(wellness);
    mockedListActivities.mockResolvedValueOnce([run(1), run(3)]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 3 },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      period: { days: number };
      source: string;
      as_of: string | null;
      current: { date: string; ctl: number; atl: number; tsb: number } | null;
      daily: {
        date: string;
        load: number;
        ctl: number;
        atl: number;
        tsb: number;
      }[];
      activity_types_included: string[];
      activities_included: number;
      activities_missing_load: number;
      units: { load: string };
    };
    expect(structured.period.days).toBe(3);
    expect(structured.source).toBe("intervals.icu");
    expect(structured.as_of).toBe(TODAY);
    expect(structured.units.load).toContain("training load");

    expect(structured.daily).toEqual([
      {
        date: addDays(TODAY, -2),
        load: 95,
        ctl: 38.4,
        atl: 60.1,
        tsb: -21.7,
        form_percent: -56.5,
      },
      {
        date: addDays(TODAY, -1),
        load: 0,
        ctl: 39.9,
        atl: 25,
        tsb: 14.9,
        form_percent: 37.3,
      },
      {
        date: TODAY,
        load: 110,
        ctl: 91.2,
        atl: 84.7,
        tsb: 6.5,
        form_percent: 7.1,
      },
    ]);
    expect(structured.current).toEqual({
      date: TODAY,
      ctl: 91.2,
      atl: 84.7,
      tsb: 6.5,
      form_percent: 7.1,
    });

    expect(structured.activity_types_included).toEqual(["Run"]);
    expect(structured.activities_included).toBe(2);
    expect(structured.activities_missing_load).toBe(0);
    expect(FitnessTrendOutputSchema.safeParse(structured).success).toBe(true);

    expect(mockedWellness).toHaveBeenCalledTimes(1);
    expect(mockedListActivities).toHaveBeenCalledTimes(1);
    const [, range] = mockedListActivities.mock.calls[0]!;
    expect(range).toEqual({ oldest: addDays(TODAY, -2), newest: TODAY });

    const text = result.content[0]?.text ?? "";
    expect(text).toContain("Fitness Trend (CTL/ATL/TSB)");
    expect(text).toContain("source: intervals.icu");
    expect(text).toContain(`as of ${TODAY}`);
  });

  it("excludes activity types with zero or missing load from activity_types_included", async () => {
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(TODAY, { ctl: 50, atl: 50 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([
      run(0, { type: "Run", icu_training_load: 60 }),
      run(0, { id: "rest-day", type: "Yoga", icu_training_load: 0 }),
      run(0, { id: "no-load", type: "Swim", icu_training_load: null }),
    ]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1 },
      "test-key",
    );

    const structured = result.structuredContent as {
      activity_types_included: string[];
    };
    expect(structured.activity_types_included).toEqual(["Run"]);
  });

  it("names a run with no training load and says what is too low (#580)", async () => {
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(TODAY, { ctl: 50, atl: 50 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([
      run(0),
      run(0, {
        id: "no-load",
        name: "Tempo",
        icu_training_load: null,
        pace_load: 71,
      }),
      run(0, { id: "gym", type: "WeightTraining", icu_training_load: null }),
    ]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1 },
      "test-key",
    );

    const structured = result.structuredContent as {
      activities_missing_load: number;
      warnings: string[];
    };
    const warnings = structured.warnings.join(" ");
    expect(structured.activities_missing_load).toBe(2);
    expect(warnings).toContain(
      `1 activity has no training load in intervals.icu and counts as 0: ${TODAY} "Tempo" (no-load, Run, pace load 71).`,
    );
    expect(warnings).toContain("fatigue (ATL) is too low");
    expect(warnings).toContain("WeightTraining 1.");
    expect(warnings).not.toContain("informational only");
    expect(warnings).toContain("fatigue (ATL) only");
    expect(result.content[0]!.text).toContain('"Tempo" (no-load, Run');
  });

  it("names run-only runs with no training load, in the window and before it (#580)", async () => {
    mockedListActivities.mockResolvedValueOnce([
      run(0, { id: "in", icu_training_load: null, pace_load: 71 }),
      run(20, { id: "before", icu_training_load: null }),
      run(1, { id: "ride", type: "Ride", icu_training_load: null, hr_load: 9 }),
    ]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 5, runOnly: true },
      "test-key",
    );

    const structured = result.structuredContent as {
      activities_missing_load: number;
      warnings: string[];
    };
    const warnings = structured.warnings.join(" ");
    expect(structured.activities_missing_load).toBe(1);
    expect(warnings).toContain("2 activities have no training load");
    expect(warnings).toContain("(in, Run, pace load 71)");
    expect(warnings).toContain("(before, Run)");
    expect(warnings).toContain("1 of them is before the window");
    expect(warnings).not.toContain("ride");
  });

  it("reports a wellness gap as missing, not zero-load, days", async () => {
    const wellness = [
      wellnessRow(addDays(TODAY, -2), { ctl: 40, atl: 45 }),
      // addDays(TODAY, -1) is missing entirely: a gap, not a rest day.
      wellnessRow(TODAY, { ctl: 41, atl: 44 }),
    ];
    mockedWellness.mockResolvedValueOnce(wellness);
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 3 },
      "test-key",
    );

    const structured = result.structuredContent as {
      daily: unknown[];
      current: { date: string } | null;
      warnings: string[];
    };
    expect(structured.daily).toHaveLength(2);
    expect(structured.current!.date).toBe(TODAY);
    expect(structured.warnings.join(" ")).toContain(
      "no wellness CTL/ATL recorded",
    );
  });

  it("handles an empty window without erroring", async () => {
    mockedWellness.mockResolvedValueOnce([]);
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(DEFAULT_INPUT, "test-key");

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      current: unknown;
      as_of: string | null;
      warnings: string[];
    };
    expect(structured.current).toBeNull();
    expect(structured.as_of).toBeNull();
    expect(structured.warnings.join(" ")).toContain("No activities");
    expect(FitnessTrendOutputSchema.safeParse(structured).success).toBe(true);
  });

  it("defaults projectDays to the span of sparse plannedLoads, capped at 60", async () => {
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(TODAY, { ctl: 50, atl: 50 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([]);

    const plannedLoads = [
      { date: inDays(7), load: 55 },
      { date: inDays(10), load: 42 },
    ];
    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1, plannedLoads },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      projection: { date: string; load: number }[];
    };
    expect(structured.projection).toHaveLength(10);
    expect(structured.projection[6]).toMatchObject({
      date: inDays(7),
      load: 55,
    });
    expect(structured.projection[9]).toMatchObject({
      date: inDays(10),
      load: 42,
    });
    // Unlisted days inside the projection are rest.
    expect(structured.projection[0]!.load).toBe(0);
  });

  it("warns about plannedLoads entries on/before today or beyond the projection", async () => {
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(TODAY, { ctl: 50, atl: 50 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([]);

    const plannedLoads = [
      { date: TODAY, load: 10 },
      { date: inDays(3), load: 30 },
      { date: inDays(10), load: 30 },
    ];
    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1, projectDays: 5, plannedLoads },
      "test-key",
    );

    const structured = result.structuredContent as {
      warnings: string[];
      projection: { date: string; load: number }[];
    };
    expect(structured.projection).toHaveLength(5);
    expect(structured.projection[2]).toMatchObject({
      date: inDays(3),
      load: 30,
    });
    expect(structured.warnings.join(" ")).toContain("on or before today");
    expect(structured.warnings.join(" ")).toContain(
      "beyond the 5-day projection",
    );
  });

  it("projects through an unsynced trailing gap, always ending at today + resolvedProjectDays", async () => {
    // Wellness has synced through yesterday only; today itself is a gap.
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(addDays(TODAY, -1), { ctl: 50, atl: 60 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([]);

    const plannedLoads = [
      { date: TODAY, load: 999 }, // stale: not after today, must not apply
      { date: inDays(7), load: 55 },
      { date: inDays(10), load: 42 },
    ];
    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 2, plannedLoads },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      as_of: string | null;
      projection: { date: string; load: number }[];
      warnings: string[];
    };
    expect(structured.as_of).toBe(addDays(TODAY, -1));
    // 1 unsynced day (today) + the 10-day span to the last planned date.
    expect(structured.projection).toHaveLength(11);
    expect(structured.projection[0]).toMatchObject({ date: TODAY, load: 0 });
    expect(structured.projection[7]).toMatchObject({
      date: inDays(7),
      load: 55,
    });
    expect(
      structured.projection[structured.projection.length - 1],
    ).toMatchObject({ date: inDays(10), load: 42 });
    expect(structured.warnings.join(" ")).toContain("The most recent 1 day");
    expect(structured.warnings.join(" ")).toContain("has not synced yet");
    expect(structured.warnings.join(" ")).toContain("on or before today");
    // The trailing-gap and general no-wellness-recorded warnings are one
    // merged message, not two.
    expect(
      structured.warnings.filter((w) => w.includes("has not synced")),
    ).toHaveLength(1);
    expect(
      structured.warnings.filter((w) =>
        w.includes("no wellness CTL/ATL recorded"),
      ),
    ).toHaveLength(1);
  });

  it("leaves the projection empty for an unsynced trailing gap when no projection was requested", async () => {
    // Wellness has synced through yesterday only; today itself is a gap.
    // No projectDays and no plannedLoads: resolvedProjectDays is 0, so the
    // trailing gap must not silently produce a rest-filled projection that
    // the text output would then hide.
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(addDays(TODAY, -1), { ctl: 50, atl: 60 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 2 },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      projection: { date: string; load: number }[];
      warnings: string[];
    };
    expect(structured.projection).toHaveLength(0);
    expect(structured.warnings.join(" ")).toContain("has not synced yet");
    expect(structured.warnings.join(" ")).not.toContain(
      "the projection assumes rest",
    );
  });

  it("reports today, not a past catch-up day, when TSB is already positive and wellness lags", async () => {
    // Wellness has synced through 2 days ago; today and yesterday are gaps.
    // Deeply TSB-positive, so the old bug would have reported the first
    // catch-up day (asOf + 1, yesterday) as "returns positive on".
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(addDays(TODAY, -2), { ctl: 50, atl: 10 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 3, projectDays: 7 },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      tsb_positive_date: string | null;
    };
    expect(structured.tsb_positive_date).toBe(TODAY);
    const text = result.content[0]?.text ?? "";
    expect(text).toContain(`TSB is already positive today (${TODAY})`);
    expect(text).not.toContain(`TSB returns positive on ${addDays(TODAY, -1)}`);
  });

  it("says TSB is already positive today, not tomorrow, when wellness is synced", async () => {
    mockedWellness.mockResolvedValueOnce(
      wellnessWindow(TODAY, 3, () => ({ ctl: 50, atl: 38 })),
    );
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 3, projectDays: 14 },
      "test-key",
    );

    const structured = result.structuredContent as {
      tsb_positive_date: string | null;
    };
    expect(structured.tsb_positive_date).toBe(TODAY);
    const text = result.content[0]?.text ?? "";
    expect(text).toContain(`TSB is already positive today (${TODAY})`);
    expect(text).not.toContain("returns positive on");
  });

  it.each([
    ["far in the future", "2062-10-17", "at most 180 days"],
    ["at the end of time", "9999-12-31", "at most 180 days"],
    ["today", TODAY, "not after today"],
    ["in the past", "2026-01-01", "not after today"],
    ["not a real date", "2027-02-30", "not a real calendar date"],
  ])(
    "rejects a targetDate %s before any fetch",
    async (_, targetDate, message) => {
      const result = await getFitnessTrendTool.execute(
        { ...DEFAULT_INPUT, targetDate },
        "test-key",
      );

      expect(result.isError).toBe(true);
      const text = result.content[0]?.text ?? "";
      expect(text.startsWith("❌")).toBe(true);
      expect(text).toContain(message);
      expect(text.length).toBeLessThan(400);
      expect(mockedWellness).not.toHaveBeenCalled();
      expect(mockedListActivities).not.toHaveBeenCalled();
    },
  );

  it("solves a taper plan to a target date and prints the weekly plan", async () => {
    mockedWellness.mockResolvedValueOnce(
      wellnessWindow(TODAY, 30, (daysAgo) => ({
        ctl: daysAgo === 0 ? 50 : 45,
        atl: daysAgo === 0 ? 70 : 40,
        atlLoad: daysAgo < 28 ? 80 : 0,
      })),
    );
    mockedListActivities.mockResolvedValueOnce([]);

    const targetDate = inDays(21);
    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 30, targetDate },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      taper: {
        target_date: string;
        achieved_tsb: number;
        feasible: boolean;
        weeks: unknown[];
        days: unknown[];
      } | null;
    };
    expect(structured.taper).not.toBeNull();
    const taper = structured.taper!;
    expect(taper.target_date).toBe(targetDate);
    expect(taper.achieved_tsb).toBeCloseTo(10, 1);
    expect(taper.feasible).toBe(true);
    expect(taper.weeks).toHaveLength(3);
    expect(taper.days).toHaveLength(21);

    const text = result.content[0]?.text ?? "";
    expect(text).toContain(`Taper plan to ${targetDate} (target TSB +10)`);
    expect(text).toContain("Week 1 (");
  });

  it("bases the taper's recent load on 28 days, however short the display window", async () => {
    // Load 80 every day but today (a rest day): 27 x 80 / 28 = 77.1.
    mockedWellness.mockResolvedValueOnce(
      wellnessWindow(TODAY, 35, (daysAgo) => ({
        ctl: 50,
        atl: 60,
        atlLoad: daysAgo === 0 ? 0 : 80,
      })),
    );
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1, targetDate: inDays(54) },
      "test-key",
    );

    expect(result.content[0]?.text).toContain("(recent average 77.1/day)");
  });

  it("says so when even rest cannot reach the target in time", async () => {
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(TODAY, { ctl: 30, atl: 230 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1, targetDate: inDays(2), targetTsb: 25 },
      "test-key",
    );

    const taper = (
      result.structuredContent as {
        taper: { feasible: boolean; note: string; total_load: number };
      }
    ).taper;
    expect(taper.feasible).toBe(false);
    expect(taper.note).toContain("complete rest");
    expect(result.content[0]?.text).toContain("complete rest");
  });

  it("warns that a long plan is a training block, not a taper", async () => {
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(TODAY, { ctl: 50, atl: 50 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1, targetDate: inDays(60) },
      "test-key",
    );

    const structured = result.structuredContent as { warnings: string[] };
    expect(structured.warnings.join(" ")).toContain("training block");
  });

  it("lists earlier days weekly in the text, so a text-only host sees the whole window", async () => {
    mockedWellness.mockResolvedValueOnce(
      wellnessWindow(TODAY, 90, (daysAgo) => ({
        ctl: 100 - daysAgo / 2,
        atl: 50,
      })),
    );
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(DEFAULT_INPUT, "test-key");
    const text = result.content[0]!.text;

    expect(text).not.toContain("structured output");
    expect(text).toContain("**Last 14 days**");
    expect(text).toContain("**Earlier, weekly**");
    // 76 earlier days, every 7th counting back from the day before the last
    // 14: 11 rows, oldest first, ending 15 days ago.
    const earlier = text
      .split("**Earlier, weekly**")[1]!
      .split("**Last 14 days**")[0]!;
    const rows = earlier.split("\n").filter((l) => l.startsWith("  20"));
    expect(rows).toHaveLength(11);
    expect(rows.at(-1)).toContain(inDays(-14));
    expect(rows[0]).toContain(inDays(-84));
  });

  it("lists a window over half a year every 4 weeks, to stay in the budget", async () => {
    mockedWellness.mockResolvedValueOnce(
      wellnessWindow(TODAY, 365, () => ({ ctl: 50, atl: 50 })),
    );
    mockedListActivities.mockResolvedValueOnce([]);
    const { content } = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 365 },
      "test-key",
    );
    const earlier = content[0]!.text
      .split("**Earlier, every 4 weeks** (every 28th day)")[1]!
      .split("**Last 14 days**")[0]!;
    expect(earlier.match(/^ {2}20/gm)).toHaveLength(13);
  });

  it("has no weekly block when the window is 14 days or shorter", async () => {
    mockedWellness.mockResolvedValueOnce(
      wellnessWindow(TODAY, 14, () => ({ ctl: 60, atl: 50 })),
    );
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 14 },
      "test-key",
    );
    expect(result.content[0]!.text).not.toContain("Earlier, weekly");
  });

  it("surfaces API failures as tool errors", async () => {
    mockedWellness.mockRejectedValueOnce(new Error("intervals.icu blew up"));

    const result = await getFitnessTrendTool.execute(DEFAULT_INPUT, "test-key");

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("intervals.icu blew up");
  });
});

describe("get-fitness-trend execute (runOnly: true)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
    mockedWellness.mockReset();
    mockedListActivities.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("computes CTL/ATL/TSB locally from run load only, with a long runway", async () => {
    const days = 30;
    const runway = days + 150;
    const activities = Array.from({ length: 20 }, (_, i) =>
      run(i + 1, { icu_training_load: 70 }),
    );
    mockedListActivities.mockResolvedValueOnce(activities);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days, runOnly: true },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    expect(mockedWellness).not.toHaveBeenCalled();
    expect(mockedListActivities).toHaveBeenCalledTimes(1);
    const [, range] = mockedListActivities.mock.calls[0]!;
    expect(range).toEqual({
      oldest: addDays(TODAY, -(runway - 1)),
      newest: TODAY,
    });

    const structured = result.structuredContent as {
      period: { days: number };
      source: string;
      daily: unknown[];
      current: { ctl: number; atl: number } | null;
      activity_types_included: string[];
      activities_included: number;
      warnings: string[];
    };
    expect(structured.period.days).toBe(days);
    expect(structured.source).toBe("computed");
    expect(structured.daily).toHaveLength(days);
    expect(structured.current!.ctl).toBeGreaterThan(0);
    expect(structured.activity_types_included).toEqual([
      "Run",
      "TrailRun",
      "VirtualRun",
    ]);
    expect(structured.activities_included).toBe(20);
    expect(structured.warnings.join(" ")).toContain("zero-seeded");
    expect(FitnessTrendOutputSchema.safeParse(structured).success).toBe(true);
  });

  it("says TSB is already positive today after a rest week", async () => {
    // Steady running that stopped 10 days ago: fatigue has faded, form is up.
    const activities = Array.from({ length: 60 }, (_, i) =>
      run(i + 10, { icu_training_load: 70 }),
    );
    mockedListActivities.mockResolvedValueOnce(activities);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 30, runOnly: true, projectDays: 14 },
      "test-key",
    );

    const structured = result.structuredContent as {
      current: { tsb: number } | null;
      tsb_positive_date: string | null;
    };
    expect(structured.current!.tsb).toBeGreaterThan(0);
    expect(structured.tsb_positive_date).toBe(TODAY);
    expect(result.content[0]?.text).toContain(
      `TSB is already positive today (${TODAY})`,
    );
  });

  // The 7-day CTL lookback only saw the displayed window: days: 7 gave no
  // ramp flag and no ctl_7d_delta, though days: 14 showed the ramp (#224).
  it("flags a ramp and reports ctl_7d_delta on a 7-day window", async () => {
    const activities = Array.from({ length: 60 }, (_, i) =>
      run(i, { icu_training_load: i < 7 ? 250 : 40 }),
    );
    const flagsFor = async (days: number) => {
      mockedListActivities.mockResolvedValueOnce(activities);
      const result = await getFitnessTrendTool.execute(
        { ...DEFAULT_INPUT, days, runOnly: true },
        "test-key",
      );
      return result.structuredContent as {
        flags: string[];
        bands: { kind: string; start_date: string }[];
        trend: { ctl_7d_delta: number; tsb_7d_delta: number } | null;
      };
    };

    const week = await flagsFor(7);
    const fortnight = await flagsFor(14);
    expect(week.trend).not.toBeNull();
    expect(week.trend!.ctl_7d_delta).toBeGreaterThanOrEqual(5);
    expect(week.trend).toEqual(fortnight.trend);
    expect(week.flags.join(" ")).toContain("steep ramp");
    expect(week.flags).toEqual(fortnight.flags);
    const ramp = (b: { kind: string }) => b.kind === "steep-ramp";
    expect(week.bands.filter(ramp)[0]!.start_date).toBe(addDays(TODAY, -6));
  });

  it("only sums Run/TrailRun/VirtualRun load, ignoring other types", async () => {
    mockedListActivities.mockResolvedValueOnce([
      run(0, { type: "Run", icu_training_load: 60 }),
      run(0, { id: "ride-1", type: "Ride", icu_training_load: 200 }),
    ]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 5, runOnly: true },
      "test-key",
    );

    const structured = result.structuredContent as {
      daily: { date: string; load: number }[];
    };
    const today = structured.daily[structured.daily.length - 1]!;
    expect(today.load).toBe(60);
  });

  it("settles CTL from the runway, so the displayed window can start with fitness already built up", async () => {
    const days = 10;
    // The only load is well before the displayed window, deep in the
    // zero-seeded runway.
    const activities = [run(days + 50, { icu_training_load: 300 })];
    mockedListActivities.mockResolvedValueOnce(activities);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days, runOnly: true },
      "test-key",
    );

    const structured = result.structuredContent as {
      daily: { date: string; ctl: number }[];
    };
    expect(structured.daily).toHaveLength(days);
    expect(structured.daily[0]!.ctl).toBeGreaterThan(0);
  });
});

describe("get-fitness-trend with newest (#80)", () => {
  /** A past Sunday, before TODAY. */
  const NEWEST = "2026-04-12";
  const PAST_NOTE = `This window ends on ${NEWEST}, before today (${TODAY}). It is a past block: CTL/ATL/TSB are as of its last day with data, and there is no projection or taper plan.`;

  interface Structured {
    period: {
      days: number;
      start_date: string;
      end_date: string;
      ends_today: boolean;
    };
    source: string;
    as_of: string | null;
    current: { date: string } | null;
    flags: string[];
    warnings: string[];
    projection: unknown[];
    tsb_positive_date: string | null;
    taper: unknown;
  }

  /** 90 synced days to NEWEST, form +12 on every one of them. */
  const pastWellness = () =>
    wellnessWindow(NEWEST, 90, () => ({ ctl: 48, atl: 36, atlLoad: 50 }));

  async function call(input: Record<string, unknown>) {
    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, ...input },
      "test-key",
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

  it("reads a past whole-body window with no projection or taper", async () => {
    mockedWellness.mockResolvedValueOnce(pastWellness());
    mockedListActivities.mockResolvedValueOnce([]);

    const { result, structured, text } = await call({
      newest: NEWEST,
      projectDays: 14,
    });

    expect(result.isError).toBeUndefined();
    // The window starts 2026-01-13; the read goes 7 days earlier for the
    // 7-day CTL lookback (#224).
    expect(mockedWellness.mock.calls[0]![1]).toEqual({
      oldest: "2026-01-06",
      newest: NEWEST,
    });
    expect(mockedListActivities.mock.calls[0]![1]).toEqual({
      oldest: "2026-01-13",
      newest: NEWEST,
    });
    expect(structured!.period).toEqual({
      days: 90,
      start_date: "2026-01-13",
      end_date: NEWEST,
      ends_today: false,
    });
    expect(FitnessTrendOutputSchema.safeParse(structured).success).toBe(true);
    expect(structured!.as_of).toBe(NEWEST);
    expect(structured!.projection).toEqual([]);
    expect(structured!.taper).toBeNull();
    expect(structured!.tsb_positive_date).toBeNull();
    expect(structured!.warnings[0]).toBe(PAST_NOTE);

    expect(text).toContain(
      `2026-01-13 to ${NEWEST} (90 days, a past window, source: intervals.icu)`,
    );
    expect(text).toContain(`**End of window (as of ${NEWEST})**`);
    expect(text).toContain(`**7 days to ${NEWEST}**: CTL 0, TSB 0`);
    expect(text).toContain("**Last 14 days of the window**");
    expect(text).not.toContain("**Current");
    expect(text).not.toContain("**Projection");
    expect(text).toContain(`Note: ${PAST_NOTE}`);
  });

  it("ignores targetDate for a past window instead of rejecting it", async () => {
    // One target before today, one past the taper horizon: today both are
    // errors; for a past window neither is checked.
    for (const targetDate of [NEWEST, inDays(200)]) {
      mockedWellness.mockResolvedValueOnce(pastWellness());
      mockedListActivities.mockResolvedValueOnce([]);

      const { result, structured, text } = await call({
        newest: NEWEST,
        targetDate,
      });

      expect(result.isError).toBeUndefined();
      expect(structured!.taper).toBeNull();
      expect(text).not.toContain("Taper plan");
    }
  });

  it("adds no plannedLoads warnings for a past window", async () => {
    mockedWellness.mockResolvedValueOnce(pastWellness());
    mockedListActivities.mockResolvedValueOnce([]);

    const { structured } = await call({
      newest: NEWEST,
      plannedLoads: [
        { date: "2026-04-01", load: 50 },
        { date: inDays(90), load: 50 },
      ],
    });

    expect(structured!.warnings[0]).toBe(PAST_NOTE);
    expect(structured!.warnings.join(" ")).not.toContain("plannedLoads");
    expect(structured!.projection).toEqual([]);
  });

  it("reports a trailing gap in a past window as a gap, not as unsynced", async () => {
    // The last 2 days of the window have no wellness.
    mockedWellness.mockResolvedValueOnce(pastWellness().slice(0, -2));
    mockedListActivities.mockResolvedValueOnce([]);

    const { structured } = await call({ newest: NEWEST });

    expect(structured!.as_of).toBe(addDays(NEWEST, -2));
    const gap = structured!.warnings.find((w) =>
      w.includes("no wellness CTL/ATL recorded"),
    );
    expect(gap).toContain("2 of 90 days");
    expect(gap).not.toContain("synced");
  });

  it("does not call the last day with data the end of a past window", async () => {
    // Deep fatigue for the last 10 days with wellness; the last 2 days of
    // the window have none.
    mockedWellness.mockResolvedValueOnce(
      wellnessWindow(NEWEST, 90, (daysAgo) =>
        daysAgo < 12 ? { ctl: 40, atl: 70 } : { ctl: 40, atl: 40 },
      ).slice(0, -2),
    );
    mockedListActivities.mockResolvedValueOnce([]);

    const { structured } = await call({ newest: NEWEST });

    const lastWithData = addDays(NEWEST, -2);
    expect(structured!.as_of).toBe(lastWithData);
    expect(structured!.flags).toHaveLength(1);
    expect(structured!.flags[0]).toContain(
      `to ${lastWithData}, the last day with data in the window`,
    );
    expect(structured!.flags[0]).not.toContain("the end of the window");
  });

  it("counts the run-only runway back from newest", async () => {
    // One run 3 days before newest.
    mockedListActivities.mockResolvedValueOnce([
      run(daysBetween(NEWEST, TODAY) + 3),
    ]);

    const { structured } = await call({
      newest: NEWEST,
      runOnly: true,
      projectDays: 7,
    });

    expect(mockedListActivities.mock.calls[0]![1]).toEqual({
      oldest: addDays(NEWEST, -(90 + 150 - 1)),
      newest: NEWEST,
    });
    expect(structured!.source).toBe("computed");
    expect(structured!.current!.date).toBe(NEWEST);
    expect(structured!.projection).toEqual([]);
    expect(structured!.warnings[0]).toBe(PAST_NOTE);
    expect(mockedWellness).not.toHaveBeenCalled();
  });

  it("dates the flags of a past window", async () => {
    // Deep fatigue for the last 10 days of the window.
    mockedWellness.mockResolvedValueOnce(
      wellnessWindow(NEWEST, 90, (daysAgo) =>
        daysAgo < 10 ? { ctl: 40, atl: 70 } : { ctl: 40, atl: 40 },
      ),
    );
    mockedListActivities.mockResolvedValueOnce([]);

    const { structured } = await call({ newest: NEWEST });

    expect(structured!.flags).toHaveLength(1);
    expect(structured!.flags).toEqual([
      `TSB at or below -25 for 10 consecutive days to ${NEWEST}, the end of the window: deep fatigue.`,
    ]);
  });

  it("is the same call as no newest when newest is today", async () => {
    const wellness = wellnessWindow(TODAY, 90, (daysAgo) => ({
      ctl: 50,
      atl: 60 - daysAgo / 10,
    }));
    for (let i = 0; i < 2; i++) {
      mockedWellness.mockResolvedValueOnce(wellness);
      mockedListActivities.mockResolvedValueOnce([run(1)]);
    }

    const omitted = await call({ projectDays: 7 });
    const today = await call({ projectDays: 7, newest: TODAY });

    expect(today.structured).toEqual(omitted.structured);
    expect(today.text).toBe(omitted.text);
    expect(omitted.structured!.period.ends_today).toBe(true);
    expect(omitted.structured!.projection).toHaveLength(7);
    const [omittedWellness, todayWellness] = mockedWellness.mock.calls;
    expect(todayWellness).toEqual(omittedWellness);
    const [omittedList, todayList] = mockedListActivities.mock.calls;
    expect(todayList![1]).toEqual(omittedList![1]);
  });

  it("refuses a newest after today before any fetch", async () => {
    const { result, structured } = await call({ newest: inDays(1) });

    expect(result.isError).toBe(true);
    expect(structured).toBeUndefined();
    expect(result.content[0]?.text).toBe(
      `❌ newest ${inDays(1)} is after today (${TODAY}). Use today or an earlier date, or leave newest out to end the window today.`,
    );
    expect(mockedWellness).not.toHaveBeenCalled();
    expect(mockedListActivities).not.toHaveBeenCalled();
  });

  it("names newest in the error when a past window's fetch fails", async () => {
    mockedWellness.mockRejectedValueOnce(new Error("socket hang up"));

    const { result } = await call({ newest: NEWEST });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(
      `compute fitness trend for 90 days to ${NEWEST}`,
    );
  });
});

describe("get-fitness-trend calendarPlan (#303)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
    mockedWellness.mockReset();
    mockedListActivities.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  type Structured = {
    projection: { date: string; ctl: number; atl: number; tsb: number }[];
    projection_source: string | null;
    tsb_positive_date: string | null;
    warnings: string[];
  };

  /** Today's row plus 7 future rows with separate ctlLoad/atlLoad. */
  function planRows() {
    return [
      wellnessRow(TODAY, { ctl: 50, atl: 60 }),
      ...Array.from({ length: 7 }, (_, i) =>
        wellnessRow(inDays(i + 1), {
          ctl: 50.5 + i,
          atl: 58 - i * 2,
          ctlLoad: 40,
          atlLoad: 20,
        }),
      ),
    ];
  }

  it("returns the future wellness rows as the projection, labelled", async () => {
    mockedWellness.mockResolvedValueOnce(planRows());
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1, projectDays: 7, calendarPlan: true },
      "test-key",
    );

    // One read, extended to today plus projectDays.
    expect(mockedWellness).toHaveBeenCalledTimes(1);
    expect(mockedWellness.mock.calls[0]![1]).toMatchObject({
      newest: inDays(7),
    });
    const structured = result.structuredContent as Structured;
    expect(structured.projection).toHaveLength(7);
    expect(structured.projection[0]).toMatchObject({
      date: inDays(1),
      ctl: 50.5,
      atl: 58,
      tsb: -7.5,
    });
    expect(structured.projection[6]).toMatchObject({
      date: inDays(7),
      ctl: 56.5,
      atl: 46,
      tsb: 10.5,
    });
    expect(structured.projection_source).toBe("intervals.icu calendar");
    // Today's TSB is -10; the first future row at or above 0 is day 4 (+1.5).
    expect(structured.tsb_positive_date).toBe(inDays(4));
    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain("intervals.icu calendar");
    expect(text).toContain("projection from the planned workouts");
    expect(FitnessTrendOutputSchema.safeParse(structured).success).toBe(true);
  });

  it("decays like rest when the calendar plans nothing", async () => {
    // ctlLoad/atlLoad 0: intervals.icu's own rows decay, and we show them.
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(TODAY, { ctl: 50, atl: 60 }),
      wellnessRow(inDays(1), { ctl: 49.4, atl: 51.4 }),
      wellnessRow(inDays(2), { ctl: 48.8, atl: 44.1 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1, projectDays: 2, calendarPlan: true },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as Structured;
    expect(structured.projection.map((d) => d.ctl)).toEqual([49.4, 48.8]);
    expect(structured.warnings.join(" ")).not.toMatch(/returned \d+ of/);
  });

  it("ignores calendarPlan with runOnly and warns", async () => {
    mockedListActivities.mockResolvedValueOnce([run(1)]);

    const result = await getFitnessTrendTool.execute(
      {
        ...DEFAULT_INPUT,
        days: 7,
        runOnly: true,
        projectDays: 3,
        calendarPlan: true,
      },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    expect(mockedWellness).not.toHaveBeenCalled();
    const structured = result.structuredContent as Structured;
    expect(structured.projection_source).toBeNull();
    expect(structured.projection).toHaveLength(3);
    expect(structured.warnings.join(" ")).toMatch(/calendarPlan is ignored/);
  });

  it("ignores calendarPlan for a window ending before today and warns", async () => {
    mockedWellness.mockResolvedValueOnce(
      wellnessWindow(inDays(-3), 3, () => ({ ctl: 50, atl: 50 })),
    );
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      {
        ...DEFAULT_INPUT,
        days: 3,
        newest: inDays(-3),
        projectDays: 3,
        calendarPlan: true,
      },
      "test-key",
    );

    const structured = result.structuredContent as Structured;
    expect(mockedWellness.mock.calls[0]![1]).toMatchObject({
      newest: inDays(-3),
    });
    expect(structured.projection).toEqual([]);
    expect(structured.projection_source).toBeNull();
    expect(structured.warnings.join(" ")).toMatch(/calendarPlan is ignored/);
  });

  it("warns when intervals.icu has fewer projected days than asked", async () => {
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(TODAY, { ctl: 50, atl: 60 }),
      wellnessRow(inDays(1), { ctl: 49.4, atl: 51.4 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1, projectDays: 3, calendarPlan: true },
      "test-key",
    );

    const structured = result.structuredContent as Structured;
    expect(structured.projection).toHaveLength(1);
    expect(structured.warnings.join(" ")).toMatch(/returned 1 of 3/);
  });

  it("with a targetDate returns the rest-based taper and the calendar projection (race-readiness path)", async () => {
    const history = () =>
      wellnessWindow(TODAY, 30, (daysAgo) => ({
        ctl: daysAgo === 0 ? 50 : 45,
        atl: daysAgo === 0 ? 70 : 40,
        atlLoad: daysAgo < 28 ? 80 : 0,
      }));
    const targetDate = inDays(21);
    type Both = Structured & {
      taper: { target_date: string; days: unknown[]; weeks: unknown[] } | null;
    };

    // Taper alone, for the comparison.
    mockedWellness.mockResolvedValueOnce(history());
    mockedListActivities.mockResolvedValueOnce([]);
    const taperOnly = (
      await getFitnessTrendTool.execute(
        { ...DEFAULT_INPUT, days: 30, targetDate },
        "test-key",
      )
    ).structuredContent as Both;

    // Same history plus 3 planned rows, tsb -20 -> -10 -> 0 -> +10.
    mockedWellness.mockResolvedValueOnce([
      ...history(),
      wellnessRow(inDays(1), { ctl: 50, atl: 60, atlLoad: 30 }),
      wellnessRow(inDays(2), { ctl: 50, atl: 50, atlLoad: 30 }),
      wellnessRow(inDays(3), { ctl: 50, atl: 40, atlLoad: 30 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([]);
    const result = await getFitnessTrendTool.execute(
      {
        ...DEFAULT_INPUT,
        days: 30,
        targetDate,
        projectDays: 3,
        calendarPlan: true,
      },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const both = result.structuredContent as Both;
    // The taper is untouched by the calendar rows.
    expect(both.taper).toEqual(taperOnly.taper);
    expect(both.taper!.target_date).toBe(targetDate);
    // The projection and its positive date come from the planned rows.
    expect(both.projection_source).toBe("intervals.icu calendar");
    expect(both.projection.map((d) => [d.date, d.tsb])).toEqual([
      [inDays(1), -10],
      [inDays(2), 0],
      [inDays(3), 10],
    ]);
    expect(both.tsb_positive_date).toBe(inDays(2));
    expect(FitnessTrendOutputSchema.safeParse(both).success).toBe(true);
    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain(`Taper plan to ${targetDate}`);
    expect(text).toContain("intervals.icu calendar");
  });

  it("prefers the calendar over plannedLoads and says so", async () => {
    mockedWellness.mockResolvedValueOnce(planRows());
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      {
        ...DEFAULT_INPUT,
        days: 1,
        projectDays: 7,
        calendarPlan: true,
        plannedLoads: [{ date: inDays(2), load: 500 }],
      },
      "test-key",
    );

    const structured = result.structuredContent as Structured;
    expect(structured.projection[1]!.ctl).toBe(51.5);
    expect(structured.warnings.join(" ")).toContain(
      `plannedLoads has 1 entry on days that the calendar plan covers (${inDays(2)})`,
    );
  });

  it("projects 14 days from calendarPlan alone, like view-fitness-trend (#409)", async () => {
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(TODAY, { ctl: 50, atl: 60 }),
      ...Array.from({ length: 14 }, (_, i) =>
        wellnessRow(inDays(i + 1), { ctl: 50, atl: 59 - i }),
      ),
    ]);
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1, calendarPlan: true },
      "test-key",
    );

    expect(mockedWellness.mock.calls[0]![1]).toMatchObject({
      newest: inDays(14),
    });
    const structured = result.structuredContent as Structured;
    expect(structured.projection).toHaveLength(14);
    expect(structured.projection_source).toBe("intervals.icu calendar");
    expect(structured.warnings.join(" ")).not.toMatch(/needs projectDays/);
  });

  it("still projects nothing for calendarPlan with an explicit projectDays 0", async () => {
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(TODAY, { ctl: 50, atl: 60 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1, projectDays: 0, calendarPlan: true },
      "test-key",
    );

    const structured = result.structuredContent as Structured;
    expect(structured.projection).toEqual([]);
    expect(structured.warnings.join(" ")).toMatch(/needs projectDays/);
  });

  it("adds no rest projection for calendarPlan alone under runOnly", async () => {
    mockedListActivities.mockResolvedValueOnce([run(1)]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 7, runOnly: true, calendarPlan: true },
      "test-key",
    );

    const structured = result.structuredContent as Structured;
    expect(structured.projection).toEqual([]);
    expect(structured.warnings.join(" ")).toMatch(/calendarPlan is ignored/);
  });

  it("names the calendar, not rest, as the projection basis when wellness lags (#409)", async () => {
    // Synced through yesterday; today is a gap; intervals.icu has 2 plan rows.
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(inDays(-1), { ctl: 50, atl: 60 }),
      wellnessRow(inDays(1), { ctl: 50, atl: 55 }),
      wellnessRow(inDays(2), { ctl: 50, atl: 50 }),
    ]);
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 2, projectDays: 2, calendarPlan: true },
      "test-key",
    );

    const warnings = (result.structuredContent as Structured).warnings.join(
      " ",
    );
    expect(warnings).toContain("has not synced yet");
    expect(warnings).toContain(
      "the projection is intervals.icu's own, from its calendar plan",
    );
    expect(warnings).not.toContain("assumes rest");
  });
});

describe("get-fitness-trend calendarPlan past the end of the plan (#579)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
    mockedWellness.mockReset();
    mockedListActivities.mockReset();
    mockedListActivities.mockResolvedValue([]);
    mockedPlannedWorkouts.mockReset();
    mockedPlannedWorkouts.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * Today at `todayTsb`, then `days` rows whose TSB climbs 2 a day from there.
   * Days up to `loadedTo` carry a load, the later ones none.
   */
  function rows(days: number, loadedTo: number, todayTsb = -20) {
    return Array.from({ length: days + 1 }, (_, i) =>
      wellnessRow(inDays(i), {
        ctl: 50,
        atl: 50 - todayTsb - i * 2,
        ctlLoad: i <= loadedTo ? 40 : 0,
        atlLoad: i <= loadedTo ? 40 : 0,
      }),
    );
  }

  async function project(projectDays: number, extra: object = {}) {
    const result = await getFitnessTrendTool.execute(
      {
        ...DEFAULT_INPUT,
        days: 1,
        projectDays,
        calendarPlan: true,
        ...extra,
      },
      "test-key",
    );
    expect("isError" in result && result.isError).toBeFalsy();
    const structured = result.structuredContent as {
      projection: { date: string; tsb: number }[];
      projection_source: string | null;
      tsb_positive_date: string | null;
      warnings: string[];
    };
    expect(FitnessTrendOutputSchema.safeParse(structured).success).toBe(true);
    return {
      structured,
      warnings: structured.warnings.join("\n"),
      text: (result.content[0] as { text: string }).text,
    };
  }

  it("names the last planned day and gives no positive date after it as the plan's", async () => {
    mockedWellness.mockResolvedValueOnce(rows(28, 5));
    mockedPlannedWorkouts.mockResolvedValueOnce(
      workouts(inDays(1), inDays(3), inDays(5)),
    );

    const { structured, warnings, text } = await project(28);

    // Two weeks past the projection, from tomorrow.
    expect(mockedPlannedWorkouts.mock.calls[0]![1]).toEqual({
      oldest: inDays(1),
      newest: inDays(42),
    });
    expect(warnings).toContain(
      `has planned workouts up to ${inDays(5)}. Later projected days (to ${inDays(28)}) count as rest`,
    );
    // TSB reaches 0 on day 10, five days after the plan.
    expect(structured.tsb_positive_date).toBeNull();
    expect(warnings).toContain(
      `Form turns positive on ${inDays(10)} only if those days are rest`,
    );
    // The rows themselves are untouched.
    expect(structured.projection).toHaveLength(28);
    expect(structured.projection_source).toBe("intervals.icu calendar");

    expect(text).toContain(
      `TSB returns positive on ${inDays(10)}, but only by resting`,
    );
    expect(text).not.toContain("stays negative");
    expect(text).toContain(`Last planned day (${inDays(5)}): CTL 50, TSB -10`);
    expect(text).toContain(`(all rest after ${inDays(5)})`);
    expect(text).toContain(`Note: ${structured.warnings[0]}`);
  });

  it("keeps a positive date the plan reaches, and still says where the plan ends", async () => {
    mockedWellness.mockResolvedValueOnce(rows(14, 5, -6));
    mockedPlannedWorkouts.mockResolvedValueOnce(workouts(inDays(5)));

    const { structured, warnings, text } = await project(14);

    expect(structured.tsb_positive_date).toBe(inDays(3));
    expect(warnings).toContain(`planned workouts up to ${inDays(5)}`);
    expect(warnings).not.toContain("only if those days are rest");
    expect(text).toContain(`TSB returns positive on ${inDays(3)}\n`);
  });

  it("keeps form that is already positive today", async () => {
    mockedWellness.mockResolvedValueOnce(rows(14, 5, 4));
    mockedPlannedWorkouts.mockResolvedValueOnce(workouts(inDays(5)));

    const { structured, warnings, text } = await project(14);

    expect(structured.tsb_positive_date).toBe(TODAY);
    expect(warnings).toContain(`planned workouts up to ${inDays(5)}`);
    expect(warnings).not.toContain("Form turns positive");
    expect(text).toContain("TSB is already positive today");
  });

  it("does not take a rest day at the end of the window for the end of the plan", async () => {
    mockedWellness.mockResolvedValueOnce(rows(14, 12));
    mockedPlannedWorkouts.mockResolvedValueOnce(
      workouts(inDays(6), inDays(12), inDays(16)),
    );

    const { structured, warnings, text } = await project(14);

    expect(warnings).not.toMatch(/calendar has|count as rest/);
    expect(structured.tsb_positive_date).toBe(inDays(10));
    expect(text).not.toContain("all rest after");
  });

  it("says that an empty calendar has no planned workouts", async () => {
    mockedWellness.mockResolvedValueOnce(rows(14, 0));

    const { structured, warnings, text } = await project(14);

    expect(warnings).toContain(
      `The intervals.icu calendar has no planned workouts in the projection (to ${inDays(14)}), so all of it counts as rest.`,
    );
    expect(structured.tsb_positive_date).toBeNull();
    expect(text).toContain(`TSB returns positive on ${inDays(10)}, but only`);
    expect(text).toContain("no planned load found, so all rest");
    expect(text).toContain(`(all rest after ${TODAY})`);
  });

  it("warns about planned workouts with no load, which count as rest", async () => {
    mockedWellness.mockResolvedValueOnce(rows(7, 2));
    mockedPlannedWorkouts.mockResolvedValueOnce(
      workouts(inDays(2), inDays(4), inDays(7)),
    );

    const { warnings } = await project(7);

    expect(warnings).toContain(
      `2 projected days have a planned workout with no training load (${inDays(4)}, ${inDays(7)})`,
    );
    // Planned up to the last day, load or not.
    expect(warnings).not.toContain("planned workouts up to");
  });

  it("keeps the projection when the calendar read fails, worded as less certain", async () => {
    mockedWellness.mockResolvedValueOnce(rows(14, 5));
    mockedPlannedWorkouts.mockRejectedValueOnce(
      handledRateLimit("listPlannedWorkouts"),
    );

    const { structured, warnings, text } = await project(14);

    expect(structured.projection).toHaveLength(14);
    expect(warnings).toContain("could not be read");
    expect(warnings).toContain(
      `The last projected day with a load is ${inDays(5)}`,
    );
    expect(warnings).not.toContain("has planned workouts up to");
    expect(structured.tsb_positive_date).toBeNull();
    expect(text).not.toContain("stays negative");
    expect(text).toContain(`Last day with a planned load (${inDays(5)})`);
  });

  it("sees the empty weeks before a race on the last projected day", async () => {
    const window = rows(28, 5);
    window[28] = wellnessRow(inDays(28), {
      ctl: 50,
      atl: 14,
      ctlLoad: 90,
      atlLoad: 90,
    });
    mockedWellness.mockResolvedValueOnce(window);
    mockedPlannedWorkouts.mockResolvedValueOnce(
      workouts(inDays(1), inDays(3), inDays(5)),
    );

    const { structured, warnings, text } = await project(28);

    expect(structured.tsb_positive_date).toBeNull();
    expect(warnings).toContain(
      `planned workouts up to ${inDays(5)}. Later projected days (before ${inDays(28)}) count as rest`,
    );
    expect(text).toContain(`(all rest after ${inDays(5)} until ${inDays(28)})`);
  });

  it("says that the calendar was not read when a load covers the last day", async () => {
    mockedWellness.mockResolvedValueOnce(rows(5, 5));
    mockedPlannedWorkouts.mockRejectedValueOnce(
      handledRateLimit("listPlannedWorkouts"),
    );

    const { warnings } = await project(5);

    expect(warnings).toContain("could not be read");
    expect(warnings).not.toContain("count as rest");
  });

  it("stops on a cancelled call instead of degrading", async () => {
    mockedWellness.mockResolvedValueOnce(rows(14, 5));
    mockedPlannedWorkouts.mockRejectedValueOnce(
      new CallCancelledError("GET /events"),
    );

    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1, projectDays: 14, calendarPlan: true },
      "test-key",
    );

    expect("isError" in result && result.isError).toBe(true);
    expect(mockedListActivities).not.toHaveBeenCalled();
  });

  it("leaves the taper alone when the plan ends early", async () => {
    mockedWellness.mockResolvedValueOnce(rows(14, 5));
    mockedPlannedWorkouts.mockResolvedValueOnce(workouts(inDays(5)));

    const { structured, warnings, text } = await project(14, {
      targetDate: inDays(14),
    });

    const { taper } = structured as unknown as {
      taper: { target_date: string };
    };
    expect(taper.target_date).toBe(inDays(14));
    expect(text).toContain(`Taper plan to ${inDays(14)}`);
    expect(warnings).toContain(`planned workouts up to ${inDays(5)}`);
  });

  it("reads no calendar without calendarPlan", async () => {
    mockedWellness.mockResolvedValueOnce(rows(0, 0));

    await project(14, { calendarPlan: undefined });

    expect(mockedPlannedWorkouts).not.toHaveBeenCalled();
  });
});

describe("get-fitness-trend form as percent (#512)", () => {
  // A low-CTL athlete: TSB -14 at CTL 40 is -35% of fitness.
  const rows = () =>
    wellnessWindow(TODAY, 20, () => ({ ctl: 40, atl: 54, atlLoad: 60 }));
  const run = async () => {
    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 14 },
      "test-key",
    );
    return {
      text: result.content[0]?.text ?? "",
      structured: result.structuredContent as {
        form_display: string;
        current: { tsb: number; form_percent: number | null } | null;
        flags: string[];
        daily: Array<{ form_percent: number | null }>;
      },
    };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
    resetFormDisplay();
    mockedWellness.mockReset();
    mockedListActivities.mockReset();
    mockedWellness.mockResolvedValue(rows());
    mockedListActivities.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    resetFormDisplay();
  });

  it("keeps TSB and its limits with the setting off, and adds form_percent to each day", async () => {
    const { text, structured } = await run();

    expect(structured.form_display).toBe("absolute");
    expect(structured.current).toMatchObject({ tsb: -14, form_percent: -35 });
    expect(structured.daily.every((day) => day.form_percent === -35)).toBe(
      true,
    );
    // -14 is above the -25 TSB limit.
    expect(structured.flags).toEqual([]);
    expect(text).toContain("Form (TSB): -14");
    expect(text).not.toContain("percentage of fitness");
    expect(FitnessTrendOutputSchema.safeParse(structured).success).toBe(true);
  });

  it("prints the percentage and uses the percent limits with the setting on", async () => {
    vi.mocked(getAthleteFormAsPercent).mockResolvedValueOnce(true);

    const { text, structured } = await run();

    expect(structured.form_display).toBe("percent");
    expect(structured.current).toMatchObject({ tsb: -14, form_percent: -35 });
    expect(structured.flags).toEqual([
      "Form at or below -30% of fitness for 14 consecutive days: deep fatigue; an easy block or rest is overdue.",
    ]);
    expect(text).toContain("Form (TSB): -14");
    expect(text).toContain(
      "Form as a percentage of fitness: -35% (the number intervals.icu shows for this athlete)",
    );
    expect(FitnessTrendOutputSchema.safeParse(structured).success).toBe(true);
  });
});

describe("get-fitness-trend plannedLoads after the calendar plan (#618)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
    mockedWellness.mockReset();
    mockedListActivities.mockReset();
    mockedListActivities.mockResolvedValue([]);
    mockedPlannedWorkouts.mockReset();
    mockedPlannedWorkouts.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Unrounded rows: today, then `days` more; the days in `loaded` have a load. */
  const rows = (days: number, loaded: number[]) =>
    Array.from({ length: days + 1 }, (_, i) =>
      wellnessRow(inDays(i), {
        ctl: 50.0449,
        atl: 70.0449 - i,
        ctlLoad: loaded.includes(i) ? 30 : 0,
        atlLoad: loaded.includes(i) ? 40 : 0,
      }),
    );
  type Day = {
    date: string;
    load: number;
    ctl: number;
    atl: number;
    tsb: number;
  };
  async function project(wellness: ReturnType<typeof rows>, args: object) {
    mockedWellness.mockResolvedValueOnce(wellness);
    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 1, calendarPlan: true, ...args },
      "test-key",
    );
    const structured = result.structuredContent as {
      projection: Day[];
      projection_parts: { source: string; from: string; to: string }[];
      projection_source: string | null;
      planned_loads_after: string | null;
      tsb_positive_date: string | null;
      tsb_positive_source: string | null;
      warnings: string[];
    };
    expect(FitnessTrendOutputSchema.safeParse(structured).success).toBe(true);
    return {
      ...structured,
      notes: structured.warnings.join("\n"),
      text: (result.content[0] as { text: string }).text,
    };
  }
  const load = (day: number, value: number) => ({
    date: inDays(day),
    load: value,
  });

  it("keeps the calendar's days and goes on from the last one, unrounded", async () => {
    const wellness = rows(10, [2, 5]);
    const plain = await project(wellness, { projectDays: 10 });
    const mixed = await project(wellness, {
      plannedLoads: [load(6, 100), load(10, 20)],
    });

    expect(mixed.projection).toHaveLength(10);
    expect(mixed.projection.slice(0, 5)).toEqual(plain.projection.slice(0, 5));
    // Day 6, by hand, from day 5's raw 50.0449 and 65.0449.
    const step = (from: number, value: number, days: number) =>
      value * (1 - Math.exp(-1 / days)) + from * Math.exp(-1 / days);
    expect(mixed.projection[5]!.ctl).toBeCloseTo(step(50.0449, 100, 42), 1);
    expect(mixed.projection[5]!.atl).toBeCloseTo(step(65.0449, 100, 7), 1);
    expect(mixed.projection_parts).toEqual([
      { source: "calendar", from: inDays(1), to: inDays(5) },
      { source: "plannedLoads", from: inDays(6), to: inDays(10) },
    ]);
    // The days after the plan are rest without plannedLoads.
    expect(plain.projection_parts).toEqual([
      { source: "calendar", from: inDays(1), to: inDays(5) },
      { source: "rest", from: inDays(6), to: inDays(10) },
    ]);
    expect(mixed.projection_source).toBe("intervals.icu calendar");
    expect(mixed.planned_loads_after).toBe(inDays(5));
    expect(mixed.notes).toContain(`has planned workouts up to ${inDays(5)}`);
    expect(mixed.notes).toContain("each read as running load");
    expect(mixed.notes).not.toContain("no workout is planned there yet");
    expect(mixed.text).toContain(
      `load from calendar ${inDays(1)} to ${inDays(5)}, plannedLoads ${inDays(6)} to ${inDays(10)}`,
    );
  });

  it("ignores entries on calendar days and names them", async () => {
    const { projection, notes } = await project(rows(8, [1, 4]), {
      plannedLoads: [load(2, 500), load(3, 500), load(8, 10)],
    });
    expect(projection[1]!.load).toBe(0);
    expect(notes).toContain(
      `plannedLoads has 2 entries on days that the calendar plan covers (${inDays(2)}, ${inDays(3)})`,
    );
  });

  it("says which part form turns positive in", async () => {
    const inLoads = await project(rows(25, [2]), {
      plannedLoads: [load(25, 5)],
    });
    expect(inLoads.tsb_positive_source).toBe("plannedLoads");
    expect(inLoads.text).toContain(
      `TSB returns positive on ${inLoads.tsb_positive_date}, in the plannedLoads part`,
    );

    const resting = await project(rows(25, [2]), {
      projectDays: 25,
      plannedLoads: [load(3, 60)],
    });
    expect(resting.tsb_positive_source).toBe("rest");
    expect(resting.text).toContain("only by resting: no load is given");
    expect(resting.projection_parts.at(-1)).toEqual({
      source: "rest",
      from: inDays(4),
      to: inDays(25),
    });

    const fresh = rows(8, [5]).map((row, i) =>
      i >= 3 ? { ...row, atl: 40 } : row,
    );
    const inCalendar = await project(fresh, { plannedLoads: [load(8, 5)] });
    expect(inCalendar.tsb_positive_date).toBe(inDays(3));
    expect(inCalendar.tsb_positive_source).toBe("calendar");
    expect(inCalendar.text).toContain("in the calendar plan");
  });

  it("is a plain plannedLoads projection with no synced workouts", async () => {
    const plannedLoads = [load(2, 60), load(6, 30)];
    const withCalendar = await project(rows(6, []), { plannedLoads });
    const plain = await project(rows(0, []), {
      calendarPlan: false,
      plannedLoads,
    });
    expect(withCalendar.projection).toEqual(plain.projection);
    expect(withCalendar.tsb_positive_date).toBe(plain.tsb_positive_date);
    expect(withCalendar.projection_source).toBeNull();
    expect(withCalendar.planned_loads_after).toBeNull();
    expect(withCalendar.notes).toContain("no planned workouts at the start");

    // The same when intervals.icu has no future rows at all.
    const noRows = await project(rows(0, []), { plannedLoads });
    expect(noRows.projection).toEqual(plain.projection);
  });

  it("keeps a load the calendar holds after a long gap", async () => {
    const { projection, projection_parts, notes, text } = await project(
      rows(30, [1, 25]),
      {
        plannedLoads: [load(10, 50), load(25, 999), load(30, 10)],
      },
    );
    expect(projection[9]!.load).toBe(50);
    expect(projection[24]!.load).toBe(40);
    expect(projection_parts).toContainEqual({
      source: "calendar",
      from: inDays(25),
      to: inDays(25),
    });
    expect(text).toContain(`calendar ${inDays(25)}, plannedLoads`);
    expect(notes).toContain(`calendar plan covers (${inDays(25)})`);
    expect(notes).toContain(`the calendar's own load on ${inDays(25)}`);
  });

  it("stays the calendar's projection when no entry is after its plan", async () => {
    const result = await project(rows(14, [2, 5]), {
      projectDays: 14,
      plannedLoads: [load(3, 50)],
    });
    expect(result.planned_loads_after).toBeNull();
    expect(result.notes).toContain("count as rest because no workout");
    expect(result.notes).toContain(`(${inDays(3)})`);
  });

  it("keeps the calendar part when intervals.icu returns fewer days", async () => {
    // Rows to day 10 only, planned to the last one, and an entry on day 15.
    const wellness = rows(10, [2, 5, 10]);
    const result = await project(wellness, {
      plannedLoads: [load(3, 500), load(15, 60)],
    });
    expect(result.projection).toHaveLength(15);
    expect(result.planned_loads_after).toBe(inDays(10));
    expect(result.projection_source).toBe("intervals.icu calendar");
    expect(result.projection[0]!.atl).toBe(69);
    expect(result.projection[2]!.load).toBe(0);
    expect(result.notes).toContain(`covers (${inDays(3)})`);
  });

  it("does not call a planned race rest when plannedLoads gives its load", async () => {
    mockedPlannedWorkouts.mockResolvedValueOnce([
      { id: 1, start_date_local: `${inDays(25)}T00:00:00` },
    ] as never);
    const { projection, notes } = await project(rows(25, [1, 5]), {
      plannedLoads: [load(10, 50), load(25, 150)],
    });
    expect(projection.at(-1)!.load).toBe(150);
    expect(notes).not.toContain("no training load (");
  });

  it("labels an empty calendar rest when every entry is stale", async () => {
    const result = await project(rows(14, []), {
      plannedLoads: [load(-2, 50)],
    });
    expect(result.projection_parts).toEqual([
      { source: "rest", from: inDays(1), to: inDays(14) },
    ]);
  });

  it("carries on from the calendar when today has not synced", async () => {
    const wellness = rows(10, [2, 5]).slice(1);
    const result = await project(wellness, {
      plannedLoads: [load(8, 40), load(10, 20)],
    });
    expect(result.planned_loads_after).toBe(inDays(5));
    expect(result.projection.at(-1)!.load).toBe(20);
    expect(result.notes).not.toContain("the calendar plan covers");
    expect(result.notes).not.toContain("nothing to project");

    // With yesterday synced, the gap note keeps to the calendar part.
    const yesterday = wellnessRow(inDays(-1), { ctl: 50, atl: 70 });
    const synced = await project([yesterday, ...wellness], {
      days: 3,
      plannedLoads: [load(10, 20)],
    });
    expect(synced.notes).toContain(
      `from its calendar plan, up to ${inDays(5)}`,
    );
  });

  it("says when there is no fitness to start plannedLoads from", async () => {
    const { notes } = await project(rows(8, []).slice(1), {
      plannedLoads: [load(8, 50)],
    });
    expect(notes).toContain("plannedLoads could not be applied");
  });

  it("does not credit the calendar for form that plannedLoads give", async () => {
    // The first synced workout is more than 14 days away: no calendar part.
    const wellness = rows(20, [17]).map((row, i) =>
      i === 0 ? { ...row, ctl: 50, atl: 95 } : row,
    );
    const result = await project(wellness, {
      plannedLoads: Array.from({ length: 20 }, (_, i) => load(i + 1, 48)),
    });
    expect(result.projection_source).toBeNull();
    expect(result.tsb_positive_source).not.toBe("calendar");
  });

  it("gives no part for a form that is positive today, unsynced", async () => {
    mockedWellness.mockResolvedValueOnce([
      wellnessRow(inDays(-1), { ctl: 50, atl: 50.5, ctlLoad: 0, atlLoad: 0 }),
    ]);
    const result = await getFitnessTrendTool.execute(
      { ...DEFAULT_INPUT, days: 3, plannedLoads: [load(6, 30)] },
      "test-key",
    );
    expect(result.structuredContent).toMatchObject({
      tsb_positive_date: TODAY,
      tsb_positive_source: null,
    });
  });

  it("carries on when the calendar could not be read, and says so", async () => {
    mockedPlannedWorkouts.mockRejectedValueOnce(new Error("offline"));
    const result = await project(rows(8, [3]), { plannedLoads: [load(8, 20)] });
    expect(result.planned_loads_after).toBe(inDays(3));
    expect(result.notes).toContain("could not be read");
    expect(result.notes).toContain("The last day with a load on the calendar");
    expect(result.notes).not.toContain("has planned workouts up to");
    expect(result.text).toContain("Last day with a planned load");
    mockedPlannedWorkouts.mockRejectedValueOnce(new Error("offline"));
    const empty = await project(rows(8, []), { plannedLoads: [load(8, 20)] });
    expect(empty.notes).toContain("No projected day has a load");
    expect(empty.notes).not.toContain("has no planned workouts");
    // A load after a long gap is not hidden by the hedged wording.
    mockedPlannedWorkouts.mockRejectedValueOnce(new Error("offline"));
    const gap = await project(rows(26, [1, 5, 25]), {
      plannedLoads: [load(10, 20), load(26, 20)],
    });
    expect(gap.notes).toContain(
      `loads up to ${inDays(5)}, then none until ${inDays(25)}`,
    );
    expect(gap.text).toContain("Last day with a planned load before a gap");
    mockedPlannedWorkouts.mockRejectedValueOnce(new Error("offline"));
    const lateOnly = await project(rows(22, [20]), {
      plannedLoads: [load(5, 20), load(22, 20)],
    });
    expect(lateOnly.notes).toContain(`No projected day before ${inDays(20)}`);
  });

  it("stays the calendar's projection when its race load is the only entry", async () => {
    const wellness = rows(25, [1, 5, 25]);
    const plain = await project(wellness, { projectDays: 25 });
    const result = await project(wellness, { plannedLoads: [load(25, 150)] });
    expect(result.projection).toEqual(plain.projection);
    expect(result.planned_loads_after).toBeNull();
    expect(result.tsb_positive_date).toBe(plain.tsb_positive_date);
    expect(result.notes).toContain(`calendar plan covers (${inDays(25)})`);
    expect(result.notes).not.toContain("they follow plannedLoads");
  });

  it("runs at most 60 days without projectDays, and warns about the rest", async () => {
    const result = await project(rows(60, [3]), {
      plannedLoads: [load(10, 20), load(75, 20)],
    });
    expect(result.projection).toHaveLength(60);
    expect(result.notes).toContain("beyond the 60-day projection");
  });

  it("does not change a taper, and says that runOnly leaves the calendar out", async () => {
    const plannedLoads = [load(8, 20)];
    const target = { targetDate: inDays(20), targetTsb: 5 };
    const taperOf = async (args: object) => {
      mockedWellness.mockResolvedValueOnce(rows(20, [3]));
      const result = await getFitnessTrendTool.execute(
        { ...DEFAULT_INPUT, days: 1, projectDays: 8, ...target, ...args },
        "test-key",
      );
      return (result.structuredContent as { taper: unknown }).taper;
    };
    expect(await taperOf({ calendarPlan: true, plannedLoads })).toEqual(
      await taperOf({}),
    );

    const runOnly = await getFitnessTrendTool.execute(
      {
        ...DEFAULT_INPUT,
        days: 7,
        runOnly: true,
        calendarPlan: true,
        plannedLoads,
      },
      "test-key",
    );
    expect(
      (runOnly.structuredContent as { warnings: string[] }).warnings.join(" "),
    ).toContain("also where the calendar has workouts");
  });
});
