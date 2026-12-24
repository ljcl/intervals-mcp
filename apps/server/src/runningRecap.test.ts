import { describe, expect, it } from "vitest";
import { type IntervalsActivity } from "./intervalsClient";
import {
  buildRecap,
  longestStreak,
  type RecapPeriod,
  resolveRecapPeriod,
} from "./runningRecap";

const TODAY = "2026-10-05";

function resolved(
  input: Parameters<typeof resolveRecapPeriod>[0],
  today = TODAY,
): RecapPeriod {
  const period = resolveRecapPeriod(input, today);
  if ("error" in period) throw new Error(period.error);
  return period;
}

let nextId = 1;
function run(
  date: string,
  overrides: Partial<IntervalsActivity> = {},
): IntervalsActivity {
  return {
    id: `i${nextId++}`,
    type: "Run",
    start_date_local: `${date}T07:00:00`,
    distance: 10_000,
    moving_time: 3000,
    total_elevation_gain: 50,
    icu_training_load: 40,
    ...overrides,
  } as IntervalsActivity;
}

describe("resolveRecapPeriod", () => {
  it("defaults to this year so far, against as many days of last year", () => {
    expect(resolved({})).toEqual({
      oldest: "2026-01-01",
      newest: "2026-12-31",
      through: "2026-10-05",
      finished: false,
      days: 278,
      totalDays: 365,
      previous: { oldest: "2025-01-01", newest: "2025-10-05", days: 278 },
    });
  });

  it("reads this month so far against the first days of last month", () => {
    expect(resolved({ period: "month" })).toMatchObject({
      oldest: "2026-10-01",
      newest: "2026-10-31",
      finished: false,
      days: 5,
      previous: { oldest: "2026-09-01", newest: "2026-09-05", days: 5 },
    });
  });

  it("stops at the end of a shorter month before", () => {
    expect(resolved({ period: "month" }, "2026-03-30").previous).toEqual({
      oldest: "2026-02-01",
      newest: "2026-02-28",
      days: 28,
    });
  });

  it.each([
    ["2026-01-01", "2026-01-31", "2025-12-01", "2025-12-31"],
    ["2026-07-01", "2026-09-30", "2026-04-01", "2026-06-30"],
    ["2024-01-01", "2024-12-31", "2023-01-01", "2023-12-31"],
    // Not whole months: the same number of days before it.
    ["2026-09-08", "2026-09-14", "2026-09-01", "2026-09-07"],
  ])(
    "compares the finished %s to %s with %s to %s",
    (oldest, newest, from, to) => {
      const period = resolved({ oldest, newest });
      expect(period.finished).toBe(true);
      expect(period.through).toBe(newest);
      expect(period.previous).toMatchObject({ oldest: from, newest: to });
    },
  );

  it("cuts an unfinished range's comparison to the days read", () => {
    expect(
      resolved({ oldest: "2026-10-01", newest: "2026-12-31" }),
    ).toMatchObject({
      finished: false,
      days: 5,
      totalDays: 92,
      previous: { oldest: "2026-07-01", newest: "2026-07-05", days: 5 },
    });
  });

  it("does not call a period that ends today finished", () => {
    expect(resolved({ oldest: "2026-10-01" }).finished).toBe(false);
  });

  it.each([
    [{ newest: "2026-09-30" }, "newest needs oldest"],
    [{ period: "year" as const, oldest: "2026-01-01" }, "not both"],
    [{ oldest: "2026-10-06", newest: "2026-10-31" }, "is after today"],
    [{ oldest: "2026-09-30", newest: "2026-09-01" }, "is after newest"],
    [{ oldest: "2025-01-01", newest: "2026-01-02" }, "max range is 366 days"],
  ])("refuses %j", (input, message) => {
    expect(resolveRecapPeriod(input, TODAY)).toEqual({
      error: expect.stringContaining(message),
    });
  });
});

describe("longestStreak", () => {
  it("finds the longest unbroken row, across a month end", () => {
    expect(
      longestStreak(
        ["2026-01-01", "2026-01-30", "2026-01-31", "2026-02-01", "2026-02-03"],
        1,
      ),
    ).toEqual({ length: 3, first: "2026-01-30", last: "2026-02-01" });
  });

  it("gives the latest of equal streaks, and null for no dates", () => {
    expect(longestStreak(["2026-01-05", "2026-01-19"], 7)).toEqual({
      length: 1,
      first: "2026-01-19",
      last: "2026-01-19",
    });
    expect(longestStreak([], 1)).toBeNull();
  });
});

describe("buildRecap", () => {
  const year = resolved({ oldest: "2025-01-01", newest: "2025-12-31" });

  it("gives 12 month rows that add up to the total, zeros included", () => {
    const { months, totals } = buildRecap(
      [
        run("2025-01-01"),
        run("2025-03-10", { distance: 21_100, moving_time: 6300 }),
        run("2025-03-31", { type: "TrailRun", icu_training_load: null }),
        run("2025-12-31"),
        run("2024-12-31"),
        run("2026-01-01"),
        run("2025-05-01", { type: "Ride" }),
        run("2025-05-02", { source: "STRAVA" }),
      ],
      year,
    );

    expect(months.map((m) => m.month)).toEqual(
      Array.from(
        { length: 12 },
        (_, i) => `2025-${String(i + 1).padStart(2, "0")}`,
      ),
    );
    expect(months.every((m) => m.complete)).toBe(true);
    expect(months[4]).toMatchObject({ runs: 0, distance_km: 0, load: 0 });
    expect(totals).toMatchObject({ runs: 4, load: 120, load_missing: 1 });
    expect(months[2]).toMatchObject({ runs: 2, load_missing: 1 });
    for (const key of [
      "runs",
      "moving_time_s",
      "elevation_gain_m",
      "load",
      "load_missing",
    ] as const) {
      expect(months.reduce((sum, m) => sum + m[key], 0)).toBe(totals[key]);
    }
    expect(months.reduce((sum, m) => sum + m.distance_km, 0)).toBeCloseTo(
      totals.distance_km,
      1,
    );
  });

  it("names the biggest month by distance and by time apart", () => {
    const recap = buildRecap(
      [
        run("2025-02-01", { distance: 30_000, moving_time: 9000 }),
        run("2025-08-01", { distance: 25_000, moving_time: 12_000 }),
      ],
      year,
    );
    expect(recap.biggestMonthByDistance).toBe("2025-02");
    expect(recap.biggestMonthByTime).toBe("2025-08");
  });

  it("counts only the days inside the period for a week across its edge", () => {
    // 1 October 2025 is a Wednesday.
    const activities = [
      run("2025-09-30", { distance: 40_000 }),
      run("2025-10-01"),
      run("2025-10-02"),
      run("2025-10-15"),
    ];
    const recap = buildRecap(
      activities,
      resolved({ oldest: "2025-10-01", newest: "2025-10-31" }),
    );
    expect(recap.biggestWeek).toMatchObject({
      complete: false,
      bucket: { weekStarting: "2025-09-29", runs: 2, distanceM: 20_000 },
    });
    expect(recap.longestDayStreak).toEqual({
      length: 2,
      first: "2025-10-01",
      last: "2025-10-02",
    });
    // The week of 6 October has no run, so the week streak breaks.
    expect(recap.longestWeekStreak?.length).toBe(1);
    expect(recap.activeDays).toBe(3);
  });

  it("marks a whole week complete, and a week still going on not", () => {
    const month = (today: string) =>
      buildRecap([run("2026-09-22")], resolved({ period: "month" }, today));
    // Sunday 27 September: today is not over.
    expect(month("2026-09-27").biggestWeek?.complete).toBe(false);
    expect(month("2026-09-28").biggestWeek?.complete).toBe(true);
  });

  it("stops the month rows at today and marks cut months", () => {
    const { months } = buildRecap(
      [],
      resolved({ oldest: "2026-08-10", newest: "2026-12-31" }),
    );
    expect(
      months.map((m) => [m.month, m.oldest, m.newest, m.complete]),
    ).toEqual([
      ["2026-08", "2026-08-10", "2026-08-31", false],
      ["2026-09", "2026-09-01", "2026-09-30", true],
      ["2026-10", "2026-10-01", "2026-10-05", false],
    ]);
  });

  it("finds the longest and hilliest run and the races, and counts a day once", () => {
    const long = run("2025-06-01", { distance: 32_000 });
    const hilly = run("2025-06-01", { total_elevation_gain: 900 });
    const race = run("2025-07-01", { race: true });
    const recap = buildRecap(
      [race, long, hilly, run("2025-08-01", { type: "Ride", race: true })],
      year,
    );
    expect(recap.longestRun).toBe(long);
    expect(recap.hilliestRun).toBe(hilly);
    expect(recap.races).toEqual([race]);
    expect(recap.activeDays).toBe(2);
  });

  it("gives nulls for a period with no runs", () => {
    expect(buildRecap([], year)).toMatchObject({
      activeDays: 0,
      biggestMonthByDistance: null,
      biggestMonthByTime: null,
      longestDayStreak: null,
      longestWeekStreak: null,
      biggestWeek: null,
      longestRun: null,
      hilliestRun: null,
      races: [],
    });
  });
});
