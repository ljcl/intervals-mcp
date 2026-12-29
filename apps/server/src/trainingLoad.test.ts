import { describe, expect, it } from "vitest";
import {
  aggregateWeeks,
  baselineWeeks,
  buildTrainingLoadData,
  computeWeekWarnings,
  efficiencyTrend,
  getWeekStart,
  hrZoneRunsLeftOut,
  hrZoneSummary,
  isLoadMissing,
  missingLoadCardNotes,
  missingLoadWarnings,
  pooledEfficiency,
  rollingTrend,
  selectRunWeeks,
  type TrainingLoadActivity,
  trainingLoadWindow,
  typesWithLoad,
  volumeTrend,
  type WeekBucket,
  weekDistanceKm,
  weekLongRun,
} from "./trainingLoad";
import { addDays } from "./utils/localDate";

describe("trainingLoadWindow", () => {
  it("rounds days up to whole weeks and adds this week so far (Saturday)", () => {
    // 2026-09-26 is a Saturday: the issue's example day.
    expect(trainingLoadWindow(28, "2026-09-26")).toEqual({
      baselineStartDate: "2026-07-27",
      startDate: "2026-08-24",
      endDate: "2026-09-26",
      endsToday: true,
      lastWeekStart: "2026-09-21",
      lastWeekDays: 6,
      partialWeekStart: "2026-09-21",
      completeWeeks: 4,
      spanDays: 34,
    });
  });

  it("keeps 4 complete weeks for days 28 on a Sunday, when this week has all 7 days", () => {
    // Today's week is still in progress on a Sunday: today is not over.
    expect(trainingLoadWindow(28, "2026-09-27")).toEqual({
      baselineStartDate: "2026-07-27",
      startDate: "2026-08-24",
      endDate: "2026-09-27",
      endsToday: true,
      lastWeekStart: "2026-09-21",
      lastWeekDays: 7,
      partialWeekStart: "2026-09-21",
      completeWeeks: 4,
      spanDays: 35,
    });
  });

  it("starts the current week on a Monday", () => {
    expect(trainingLoadWindow(28, "2026-09-28")).toMatchObject({
      startDate: "2026-08-31",
      lastWeekStart: "2026-09-28",
      partialWeekStart: "2026-09-28",
      lastWeekDays: 1,
      spanDays: 29,
    });
  });

  it("starts on a Monday with the same complete weeks on every weekday", () => {
    for (let i = 0; i < 7; i += 1) {
      const lookback = trainingLoadWindow(28, addDays("2026-09-21", i));
      expect(getWeekStart(lookback.startDate)).toBe(lookback.startDate);
      expect(lookback.completeWeeks).toBe(4);
      expect(lookback.lastWeekDays).toBe(i + 1);
    }
  });

  it("ends a past Sunday's window on that complete week: days 84 is exactly 12 weeks (#80)", () => {
    // 2026-04-12 is a Sunday.
    expect(trainingLoadWindow(84, "2026-04-12", false)).toEqual({
      baselineStartDate: "2025-12-22",
      startDate: "2026-01-19",
      endDate: "2026-04-12",
      endsToday: false,
      lastWeekStart: "2026-04-06",
      lastWeekDays: 7,
      partialWeekStart: null,
      completeWeeks: 12,
      spanDays: 84,
    });
  });

  it("ends any other past day's window on a partial week after the complete ones (#80)", () => {
    // 2026-04-11 is a Saturday, 2026-04-08 a Wednesday.
    expect(trainingLoadWindow(84, "2026-04-11", false)).toEqual({
      baselineStartDate: "2025-12-15",
      startDate: "2026-01-12",
      endDate: "2026-04-11",
      endsToday: false,
      lastWeekStart: "2026-04-06",
      lastWeekDays: 6,
      partialWeekStart: "2026-04-06",
      completeWeeks: 12,
      spanDays: 90,
    });
    expect(trainingLoadWindow(84, "2026-04-08", false)).toMatchObject({
      startDate: "2026-01-12",
      partialWeekStart: "2026-04-06",
      lastWeekDays: 3,
      spanDays: 87,
      baselineStartDate: "2025-12-15",
    });
  });

  it("keeps the complete weeks on every day of a past week; only its Sunday has no partial week", () => {
    for (let i = 0; i < 7; i += 1) {
      const day = addDays("2026-04-06", i);
      const lookback = trainingLoadWindow(28, day, false);
      expect(getWeekStart(lookback.startDate)).toBe(lookback.startDate);
      expect(lookback.completeWeeks).toBe(4);
      expect(lookback.lastWeekDays).toBe(i + 1);
      expect(lookback.partialWeekStart).toBe(i === 6 ? null : "2026-04-06");
      // 4 complete weeks, plus the partial week's days when there is one.
      expect(lookback.spanDays).toBe(i === 6 ? 28 : 28 + i + 1);
    }
  });

  it.each([
    [1, 1],
    [7, 1],
    [8, 2],
    [30, 5],
    [56, 8],
    [84, 12],
    [365, 53],
  ])("reads %i days as %i complete weeks", (days, weeks) => {
    expect(trainingLoadWindow(days, "2026-09-26").completeWeeks).toBe(weeks);
  });
});

describe("getWeekStart", () => {
  it("returns the Monday of the week", () => {
    // 2026-06-10 is a Wednesday.
    expect(getWeekStart("2026-06-10")).toBe("2026-06-08");
  });

  it("keeps a Monday as-is", () => {
    expect(getWeekStart("2026-06-08")).toBe("2026-06-08");
  });

  it("maps Sunday back to the preceding Monday", () => {
    // 2026-06-14 is a Sunday.
    expect(getWeekStart("2026-06-14")).toBe("2026-06-08");
  });

  it("uses only the date portion of a start_date_local datetime string", () => {
    expect(getWeekStart("2026-06-10T23:45:00")).toBe("2026-06-08");
  });
});

describe("computeWeekWarnings", () => {
  /** Consecutive complete weeks from Monday 2026-06-01, one per distance. */
  const weeks = (...km: number[]) =>
    km.map((distance_km, i) => ({
      week_starting: addDays("2026-06-01", 7 * i),
      distance_km,
    }));

  it("needs 3 complete weeks before a week to compare it with", () => {
    expect(computeWeekWarnings(weeks(20, 60))).toEqual([]);
    expect(computeWeekWarnings(weeks(20, 20, 60))).toEqual([]);
  });

  it("does not flag a return to normal volume after a recovery week (#60)", () => {
    // The old rule said "Volume increased 300% from previous week".
    expect(computeWeekWarnings(weeks(40, 40, 40, 10, 40))).toEqual([]);
    // The issue's live case: a race week, a short recovery week, then an
    // easy week at about half the usual volume ("increased 243%").
    expect(computeWeekWarnings(weeks(60, 60, 50, 8.5, 29.2))).toEqual([]);
  });

  it("flags a week at 1.6 times the previous 4-week average, and states the ratio", () => {
    expect(computeWeekWarnings(weeks(40, 40, 40, 40, 64))).toEqual([
      {
        week_starting: "2026-06-29",
        reason:
          "Volume spike: 64 km is 1.6 times the 40 km average of the previous 4 weeks",
      },
    ]);
  });

  it("does not flag a week at exactly 1.5 times the average", () => {
    expect(computeWeekWarnings(weeks(40, 40, 40, 40, 60))).toEqual([]);
  });

  it("averages only the 4 weeks before, and says so with 3", () => {
    // The 100 km week is 5 weeks back: it is not part of the average.
    expect(computeWeekWarnings(weeks(100, 40, 40, 40, 40, 64))).toHaveLength(1);
    expect(computeWeekWarnings(weeks(30, 30, 30, 48))).toEqual([
      {
        week_starting: "2026-06-22",
        reason:
          "Volume spike: 48 km is 1.6 times the 30 km average of the previous 3 weeks",
      },
    ]);
  });

  it("never flags a week because of a layoff after it", () => {
    expect(computeWeekWarnings(weeks(50, 50, 50, 50, 0, 0))).toEqual([]);
  });

  it("flags a return to full volume after a layoff, not the week before the layoff", () => {
    expect(computeWeekWarnings(weeks(40, 0, 0, 0, 42))).toEqual([
      {
        week_starting: "2026-06-29",
        reason:
          "Volume spike: 42 km is 4.2 times the 10 km average of the previous 4 weeks",
      },
    ]);
  });

  it("gives no ratio when the previous 4 weeks have no volume", () => {
    expect(computeWeekWarnings(weeks(40, 0, 0, 0, 0, 42))).toEqual([]);
  });

  const inProgress = (week_starting: string, distance_km: number) => ({
    week_starting,
    distance_km,
    in_progress: true,
  });

  it("does not flag a week in progress for being lower so far", () => {
    expect(
      computeWeekWarnings([...weeks(60, 60, 60), inProgress("2026-06-22", 16)]),
    ).toEqual([]);
  });

  it("warns early when the week in progress is already a spike", () => {
    expect(
      computeWeekWarnings([...weeks(30, 30, 30), inProgress("2026-06-22", 48)]),
    ).toEqual([
      {
        week_starting: "2026-06-22",
        reason:
          "Volume spike so far: 48 km is already 1.6 times the 30 km average of the previous 3 weeks",
      },
    ]);
  });
});

/** A week's bucket with only the fields the run-based rules read. */
function bucket(
  weekStarting: string,
  distanceKm: number,
  runs = 1,
): WeekBucket {
  return {
    weekStarting,
    runs: distanceKm > 0 ? runs : 0,
    distanceM: distanceKm * 1000,
    timeS: 0,
    elevationM: 0,
    load: 0,
    loadByType: {},
    hrZoneS: null,
    hrZoneRuns: 0,
    longestRunM: 0,
    longestRunId: null,
    efWeighted: 0,
    efSeconds: 0,
    efRuns: 0,
    efTemperatures: [],
  };
}

describe("selectRunWeeks", () => {
  it("gives the issue's 30, 0, 0, 45 km weeks one warning, over the kept zero weeks", () => {
    const { span, warnings } = selectRunWeeks(
      [
        bucket("2026-06-01", 30),
        bucket("2026-06-08", 0),
        bucket("2026-06-15", 0),
        bucket("2026-06-22", 45),
      ],
      "2026-06-29",
    );
    expect(span).toHaveLength(4);
    // The 45 km week against the 3 weeks before it, the empty ones included.
    expect(warnings).toEqual([
      {
        week_starting: "2026-06-22",
        reason:
          "Volume spike: 45 km is 4.5 times the 10 km average of the previous 3 weeks",
      },
    ]);
  });

  it("compares the first weeks with the weeks before the window, which it never flags (#60)", () => {
    // Before the window: 3 steady weeks and a spike week of its own.
    const before = [
      bucket("2026-05-04", 30),
      bucket("2026-05-11", 30),
      bucket("2026-05-18", 30),
      bucket("2026-05-25", 60),
    ];
    const window = [bucket("2026-06-01", 60), bucket("2026-06-08", 40)];

    expect(selectRunWeeks(window, "2026-06-15").warnings).toEqual([]);
    const { span, complete, warnings } = selectRunWeeks(
      window,
      "2026-06-15",
      before,
    );
    expect(span).toEqual(window);
    expect(complete).toEqual(window);
    expect(warnings).toEqual([
      {
        week_starting: "2026-06-01",
        reason:
          "Volume spike: 60 km is 1.6 times the 37.5 km average of the previous 4 weeks",
      },
    ]);
  });

  it("counts the weeks between the baseline and the first run in the window as zero weeks", () => {
    // The window starts on 2026-06-01, but its first run is on 2026-06-15.
    const before = [
      bucket("2026-05-04", 40),
      bucket("2026-05-11", 40),
      bucket("2026-05-18", 40),
      bucket("2026-05-25", 40),
    ];
    const { span, warnings } = selectRunWeeks(
      [bucket("2026-06-15", 64)],
      "2026-06-22",
      before,
    );
    expect(span.map((b) => b.weekStarting)).toEqual(["2026-06-15"]);
    expect(warnings).toEqual([
      {
        week_starting: "2026-06-15",
        reason:
          "Volume spike: 64 km is 3.2 times the 20 km average of the previous 4 weeks",
      },
    ]);
  });

  it("keeps zero-run weeks after the last run, a layoff still going on", () => {
    // 2 weeks of 50 km, then 2 complete weeks with no runs; the week in
    // progress has none yet either.
    const { span, complete, warnings } = selectRunWeeks(
      [
        bucket("2026-06-01", 50),
        bucket("2026-06-08", 50),
        bucket("2026-06-15", 0),
        bucket("2026-06-22", 0),
        bucket("2026-06-29", 0),
      ],
      "2026-06-29",
    );
    expect(span).toHaveLength(5);
    expect(complete.map(weekDistanceKm)).toEqual([50, 50, 0, 0]);
    expect(volumeTrend(complete).label).toBe("decreasing significantly");
    expect(warnings).toEqual([]);
  });

  it("trims load-only weeks before the first run and leaves the week in progress out of complete", () => {
    const loadOnly = { ...bucket("2026-06-01", 0), load: 40 };
    const { span, complete } = selectRunWeeks(
      [
        loadOnly,
        bucket("2026-06-08", 20),
        bucket("2026-06-15", 0),
        bucket("2026-06-22", 22),
        bucket("2026-06-29", 8),
      ],
      "2026-06-29",
    );
    expect(span.map((b) => b.weekStarting)).toEqual([
      "2026-06-08",
      "2026-06-15",
      "2026-06-22",
      "2026-06-29",
    ]);
    expect(complete.map((b) => b.weekStarting)).toEqual([
      "2026-06-08",
      "2026-06-15",
      "2026-06-22",
    ]);
  });

  it("returns nothing when no week has a run", () => {
    expect(
      selectRunWeeks([{ ...bucket("2026-06-01", 0), load: 30 }], "2026-06-08"),
    ).toEqual({ span: [], complete: [], spikes: [], warnings: [] });
  });

  it("counts every week as complete when the window has no partial week (#80)", () => {
    // A window that ends on a past Sunday: its last week is over.
    const buckets = [
      bucket("2026-03-16", 30),
      bucket("2026-03-23", 30),
      bucket("2026-03-30", 30),
      bucket("2026-04-06", 48),
    ];
    const { span, complete, warnings } = selectRunWeeks(buckets, null);
    expect(complete).toEqual(span);
    expect(span).toHaveLength(4);
    // The last week is flagged on its full volume, not "so far".
    expect(warnings).toEqual([
      {
        week_starting: "2026-04-06",
        reason:
          "Volume spike: 48 km is 1.6 times the 30 km average of the previous 3 weeks",
      },
    ]);
  });
});

describe("volumeTrend", () => {
  const weeks = (...km: number[]) =>
    km.map((d, i) => bucket(addDays("2026-06-01", 7 * i), d));

  it("needs 2 complete weeks for any answer and 4 for a verdict", () => {
    expect(volumeTrend(weeks(30))).toEqual({
      label: "insufficient data",
      weeks: [],
    });
    expect(volumeTrend(weeks(30, 30, 30)).label).toBe(
      "limited data - need 4+ complete weeks for trend",
    );
  });

  it("compares the last 2 weeks with the 2 before and names them", () => {
    expect(volumeTrend(weeks(10, 60, 60, 60, 60))).toEqual({
      label: "stable",
      weeks: ["2026-06-08", "2026-06-15", "2026-06-22", "2026-06-29"],
      changePct: 0,
    });
  });

  it.each([
    [[40, 40, 50, 50], "increasing significantly"],
    [[40, 40, 44, 44], "increasing"],
    [[40, 40, 36, 36], "decreasing"],
    [[40, 40, 30, 30], "decreasing significantly"],
  ])("reads %j as %s", (km, label) => {
    expect(volumeTrend(weeks(...km)).label).toBe(label);
  });

  it("gives no verdict when the earlier 2 weeks have no volume", () => {
    expect(volumeTrend(weeks(0, 0, 20, 20)).label).toBe("insufficient data");
  });

  it("says so when a layoff covers all of the last 4 complete weeks", () => {
    expect(volumeTrend(weeks(50, 50, 0, 0, 0, 0))).toEqual({
      label: "no running volume in the last 4 complete weeks",
      weeks: [],
    });
  });
});

describe("aggregateWeeks long run and HR zones", () => {
  const zoned = (
    id: string,
    date: string,
    km: number,
    times: number[] | null,
    bounds: number[] | null = [142, 154, 163, 171, 190],
  ): TrainingLoadActivity => ({
    id,
    start_date_local: `${date}T08:00:00`,
    distance: km * 1000,
    icu_hr_zones: times ? bounds : null,
    icu_hr_zone_times: times,
  });

  it("names each week's longest run with its share of the week", () => {
    const [week] = aggregateWeeks(
      [
        zoned("i1", "2026-06-09", 8, null),
        zoned("i2", "2026-06-12", 16, null),
        zoned("i3", "2026-06-14", 6, null),
      ],
      [],
      "2026-06-08",
    );
    expect(weekLongRun(week!)).toEqual({ km: 16, id: "i2", pct: 53.3 });
  });

  it("reports no long run for a zero-run week", () => {
    const weeks = aggregateWeeks(
      [zoned("i1", "2026-06-01", 10, null)],
      [],
      "2026-06-08",
    );
    expect(weeks.map((w) => weekLongRun(w))).toEqual([
      { km: 10, id: "i1", pct: 100 },
      null,
    ]);
  });

  it("sums zone seconds by index and splits them easy, moderate, hard", () => {
    const weeks = aggregateWeeks(
      [
        zoned("i1", "2026-06-09", 5, [100, 100, 200, 300, 300]),
        zoned("i2", "2026-06-11", 5, [100, 100, 200, 300, 300]),
      ],
      [],
      "2026-06-08",
    );
    expect(hrZoneSummary(weeks)).toEqual({
      seconds: [200, 200, 400, 600, 600],
      intensity: { easyPct: 20, moderatePct: 20, hardPct: 60 },
    });
    expect(hrZoneRunsLeftOut(weeks)).toBe(0);
  });

  it("leaves out runs with no zone times or another zone count, and counts them", () => {
    const weeks = aggregateWeeks(
      [
        zoned("i1", "2026-06-02", 5, [100, 100, 200, 300, 300]),
        // Newest run sets the zone count: 5. This older one has 3.
        zoned("i2", "2026-06-04", 5, [50, 50, 50], [150, 160, 190]),
        zoned("i3", "2026-06-05", 5, null),
        zoned("i4", "2026-06-09", 5, [0, 0, 0, 0, 0]),
        zoned("i5", "2026-06-10", 5, [10, 10, 10, 10, 10]),
      ],
      [],
      "2026-06-08",
    );
    expect(hrZoneSummary(weeks)?.seconds).toEqual([110, 110, 210, 310, 310]);
    expect(hrZoneRunsLeftOut(weeks)).toBe(3);
  });

  it("keeps the newest run's zone count when it is the odd one out", () => {
    const weeks = aggregateWeeks(
      [
        zoned("i1", "2026-06-02", 5, [100, 100, 200, 300, 300]),
        zoned("i2", "2026-06-10", 5, [50, 50, 50], [150, 160, 190]),
      ],
      [],
      "2026-06-08",
    );
    expect(hrZoneSummary(weeks)?.seconds).toEqual([50, 50, 50]);
    expect(hrZoneRunsLeftOut(weeks)).toBe(1);
  });

  it("is null, not 0%, for a week with no run HR data", () => {
    const [week] = aggregateWeeks(
      [zoned("i1", "2026-06-09", 5, null)],
      [],
      "2026-06-08",
    );
    expect(hrZoneSummary([week!])).toBeNull();
  });
});

describe("aggregateWeeks efficiency", () => {
  // 3 m/s at 150 bpm is 1.2 m/min per beat; at 144 bpm, 1.25.
  const steady = (
    date: string,
    overrides: Partial<TrainingLoadActivity> = {},
  ): TrainingLoadActivity => ({
    start_date_local: `${date}T08:00:00`,
    distance: 10000,
    moving_time: 3600,
    gap: 3,
    average_heartrate: 150,
    interval_summary: ["1x 60m 150bpm"],
    ...overrides,
  });

  it("is null, not 0, for a week with no steady run", () => {
    const weeks = aggregateWeeks(
      [steady("2026-06-02"), steady("2026-06-09", { gap: null })],
      [],
      "2026-06-08",
    );
    expect(weeks.map((w) => pooledEfficiency([w]))).toEqual([
      { ef: 1.2, runs: 1 },
      null,
    ]);
  });

  it("weights each run by its moving time", () => {
    const [week] = aggregateWeeks(
      [
        steady("2026-06-09", { moving_time: 3600 }),
        steady("2026-06-11", { moving_time: 1200, average_heartrate: 144 }),
      ],
      [],
      "2026-06-08",
    );
    // (1.2 * 3600 + 1.25 * 1200) / 4800
    expect(pooledEfficiency([week!])).toEqual({ ef: 1.213, runs: 2 });
  });

  it("leaves out runs under 20 minutes and rep sessions", () => {
    const [week] = aggregateWeeks(
      [
        steady("2026-06-09"),
        steady("2026-06-10", { moving_time: 1199, average_heartrate: 100 }),
        steady("2026-06-11", {
          average_heartrate: 100,
          interval_summary: ["5x 4m51s 164bpm", "1x 25s 164bpm"],
        }),
        steady("2026-06-12", {
          interval_summary: null,
          average_heartrate: 144,
        }),
      ],
      [],
      "2026-06-08",
    );
    // (1.2 + 1.25) / 2: a null interval_summary is a steady run.
    expect(pooledEfficiency([week!])).toEqual({ ef: 1.225, runs: 2 });
  });

  it("counts a steady run with 1 km auto-laps, and leaves the same laps out inside a longer session", () => {
    // Invented: 10.2 km steady against 10 x 1 km in a 17.6 km session (#581).
    const laps = ["10x 5m30s 150bpm", "1x 1m6s 155bpm"];
    const week = (distance: number, moving_time: number) =>
      aggregateWeeks(
        [
          steady("2026-06-09", {
            distance,
            moving_time,
            interval_summary: laps,
          }),
        ],
        [],
        "2026-06-08",
      );
    expect(pooledEfficiency(week(10200, 3366))).toEqual({ ef: 1.2, runs: 1 });
    expect(pooledEfficiency(week(17600, 5808))).toBeNull();
  });

  it("compares the earlier half of the weeks with a steady run against the later half", () => {
    const weeks = aggregateWeeks(
      [
        steady("2026-06-01"),
        steady("2026-06-15", { average_heartrate: 160 }),
        steady("2026-06-22", { average_heartrate: 144 }),
      ],
      [],
      "2026-06-22",
    );
    // 3 weeks with a steady run: the middle one (06-15) is left out.
    expect(efficiencyTrend(weeks)).toEqual({
      earlier: {
        ef: 1.2,
        runs: 1,
        fromWeek: "2026-06-01",
        toWeek: "2026-06-01",
        temperature: null,
      },
      later: {
        ef: 1.25,
        runs: 1,
        fromWeek: "2026-06-22",
        toWeek: "2026-06-22",
        temperature: null,
      },
      changePct: 4.2,
      weather: {
        changeC: null,
        notCompared:
          "The temperatures cannot be compared: no run in either half has one.",
        note: null,
      },
    });
    expect(efficiencyTrend(weeks.slice(0, 2))).toBeNull();
  });

  it("gives each half the temperature of its steady runs only", () => {
    const trend = efficiencyTrend(
      aggregateWeeks(
        [
          steady("2026-06-01", { average_temp: 10 }),
          steady("2026-06-02", { average_temp: 14, moving_time: 1200 }),
          // Not steady, indoors, and in the middle week: none counts.
          steady("2026-06-03", { average_temp: 40, moving_time: 600 }),
          steady("2026-06-04", { average_temp: 40, trainer: true }),
          steady("2026-06-08", { average_temp: 40 }),
          steady("2026-06-15", { average_temp: 20 }),
        ],
        [],
        "2026-06-15",
      ),
    )!;
    // (10 * 3600 + 14 * 1200) / 4800
    expect(trend.earlier).toMatchObject({
      runs: 3,
      temperature: { temperatureC: 11, source: "file", runs: 2 },
    });
    expect(trend.later.temperature?.temperatureC).toBe(20);
    expect(trend.weather.changeC).toBe(9);
    expect(trend.changePct).toBe(0);
  });
});

describe("rollingTrend", () => {
  it("averages a centered window", () => {
    expect(rollingTrend([10, 20, 30], 3)).toEqual([15, 20, 25]);
  });

  it("counts zero weeks toward the average", () => {
    expect(rollingTrend([30, 0, 30], 3)).toEqual([15, 20, 15]);
  });

  it("handles a single value", () => {
    expect(rollingTrend([42], 3)).toEqual([42]);
  });
});

describe("buildTrainingLoadData", () => {
  const run = (
    date: string,
    distanceKm: number,
    overrides: Partial<TrainingLoadActivity> = {},
  ): TrainingLoadActivity => ({
    start_date: `${date}T08:00:00Z`,
    start_date_local: `${date}T08:00:00Z`,
    distance: distanceKm * 1000,
    moving_time: distanceKm * 360, // 6 min/km
    total_elevation_gain: distanceKm * 10,
    ...overrides,
  });

  /** The window ending `endDate`; most tests end it after their last run week, so every week is complete. */
  const until = (endDate: string, days = 28) =>
    trainingLoadWindow(days, endDate);

  it("returns an empty payload for no activities", () => {
    // 2026-06-10 is a Wednesday: 12 complete weeks plus 3 days.
    const data = buildTrainingLoadData([], until("2026-06-10", 84));
    expect(data).toEqual({
      days: 87,
      startDate: "2026-03-16",
      endDate: "2026-06-10",
      endsToday: true,
      activityTypesIncluded: ["Run", "TrailRun", "VirtualRun"],
      runOnly: true,
      current: null,
      source: null,
      missingLoad: [],
      totals: {
        runs: 0,
        distanceKm: 0,
        timeHours: 0,
        elevationM: 0,
        load: 0,
        hrZoneS: null,
        intensity: null,
        hrZoneRunsLeftOut: 0,
      },
      weeks: [],
      notices: [],
      about: [
        "Distance, runs and volume spikes count runs only. Load counts the same runs.",
        "A volume spike is a week over 1.5 times the average distance of the 4 weeks before it, or of 3 when there are no more.",
        "Averages and the trend use complete weeks only.",
      ],
      weeklyAverage: null,
    });
  });

  describe("the card's sentence", () => {
    /** One run on the Wednesday of each week, oldest first, from `monday`. */
    const weeksFrom = (monday: string, ...km: number[]) =>
      km.flatMap((distance, i) =>
        distance > 0 ? [run(addDays(monday, 7 * i + 2), distance)] : [],
      );
    const card = (
      runs: TrainingLoadActivity[],
      endDate: string,
      { days = 28, endsToday = true } = {},
    ) =>
      buildTrainingLoadData(runs, trainingLoadWindow(days, endDate, endsToday));

    it("leads with a spike of the last week or the one before it", () => {
      // 2026-06-24 is a Wednesday: its week started on 22 Jun.
      const data = card(
        weeksFrom("2026-05-25", 24, 25, 24.6, 53.5),
        "2026-06-24",
      );
      expect(data.takeaway).toEqual({
        text: "Volume spike in the week of 15 Jun: 53.5 km is 2.18 times the 24.5 km average of the 3 weeks before.",
        level: "care",
      });
      expect(data.takeaway!.text.length).toBeLessThanOrEqual(120);
    });

    it("says so far for a spike in the week in progress", () => {
      const data = card(
        weeksFrom("2026-05-25", 30, 30, 30, 30, 48),
        "2026-06-24",
      );
      expect(data.takeaway).toEqual({
        text: "Volume spike in the week of 22 Jun: 48 km so far is 1.6 times the 30 km average of the 4 weeks before.",
        level: "care",
      });
    });

    it("gives the trend and the week of an earlier spike, with no alarm", () => {
      const data = card(
        weeksFrom("2026-04-27", 30, 30, 30, 60, 40, 40, 40, 40),
        "2026-06-24",
        { days: 56 },
      );
      expect(data.weeks[3]!.warning).toBe(true);
      expect(data.takeaway).toEqual({
        text: "The last 2 complete weeks had about the same distance as the 2 before. The last volume spike was in the week of 18 May.",
        level: "info",
      });
    });

    it("gives the trend and the weekly average with no spike", () => {
      const runs = weeksFrom("2026-05-25", 40, 40, 42.5, 47, 5).map((r) => ({
        ...r,
        icu_training_load: 200,
      }));
      const data = card(runs, "2026-06-24");
      expect(data.takeaway).toEqual({
        text: "The last 2 complete weeks had 12% more distance than the 2 before. Average: 42.4 km and 1 run a week over 4 weeks.",
        level: "info",
      });
      // The week in progress is in no average.
      expect(data.weeklyAverage).toEqual({
        weeks: 4,
        distanceKm: 42.38,
        runs: 1,
        load: 200,
      });
    });

    it("dates a past window", () => {
      // 2026-06-21 is a Sunday, so its week is complete.
      const data = card(weeksFrom("2026-05-25", 40, 40, 40, 40), "2026-06-21", {
        endsToday: false,
      });
      expect(data.takeaway?.text).toBe(
        "The 2 weeks to 21 Jun had about the same distance as the 2 before. Average: 40 km and 1 run a week over 4 weeks.",
      );
    });

    it("gives no trend before 4 complete weeks, and nothing before the first", () => {
      expect(
        card(weeksFrom("2026-06-08", 20, 25), "2026-06-24").takeaway?.text,
      ).toBe("Average: 22.5 km and 1 run a week over 2 complete weeks.");
      expect(
        card(weeksFrom("2026-06-08", 20, 25), "2026-06-21", {
          endsToday: false,
        }).takeaway?.text,
      ).toBe(
        "Average: 22.5 km and 1 run a week over 2 complete weeks to 21 Jun.",
      );
      const first = card(weeksFrom("2026-06-22", 12), "2026-06-24");
      expect(first).not.toHaveProperty("takeaway");
      expect(first.weeklyAverage).toBeNull();
    });

    it("says a layoff in words", () => {
      const data = card(weeksFrom("2026-04-27", 30, 30, 30, 30), "2026-06-24", {
        days: 56,
      });
      expect(data.takeaway?.text).toBe("No runs in the last 4 complete weeks.");
    });

    it("does not call runs with no distance no runs", () => {
      const treadmill = (monday: string, weeks: number) =>
        Array.from({ length: weeks }, (_, i) =>
          run(addDays(monday, 7 * i + 2), 0, {
            distance: null,
            icu_training_load: 50,
          }),
        );
      const data = card(treadmill("2026-05-25", 4), "2026-06-24");
      expect(data.weeklyAverage).toEqual({
        weeks: 4,
        distanceKm: 0,
        runs: 1,
        load: 50,
      });
      expect(data.takeaway?.text).toBe(
        "No run distance recorded in the last 4 complete weeks.",
      );
      expect(
        card(
          [...weeksFrom("2026-05-25", 20, 20), ...treadmill("2026-06-08", 2)],
          "2026-06-24",
        ).takeaway?.text,
      ).toContain("The last 2 complete weeks had no run distance.");
    });

    it("says what the trend compared, so a big week in progress does not deny it", () => {
      expect(
        card(weeksFrom("2026-05-25", 50, 50, 20, 20, 44), "2026-06-23").takeaway
          ?.text,
      ).toBe(
        "The last 2 complete weeks had 60% less distance than the 2 before. Average: 35 km and 1 run a week over 4 weeks.",
      );
      expect(
        card(weeksFrom("2026-05-11", 60, 60, 10, 10, 24, 24), "2026-06-24", {
          days: 56,
        }).takeaway?.text,
      ).toContain("had 2.4 times the distance of the 2 before");
    });

    it("dates a spike of a past window, and a week that the window cuts off", () => {
      const past = { endsToday: false };
      expect(
        card(weeksFrom("2026-05-25", 20, 20, 20, 20, 40), "2026-06-26", past)
          .takeaway,
      ).toEqual({
        text: "Volume spike in the week of 22 Jun: 40 km up to 26 Jun was 2 times the 20 km average of the 4 weeks before.",
        level: "care",
      });
      expect(
        card(weeksFrom("2026-05-25", 20, 20, 20, 40), "2026-06-21", past)
          .takeaway?.text,
      ).toBe(
        "Volume spike in the week of 15 Jun: 40 km was 2 times the 20 km average of the 3 weeks before.",
      );
    });

    it("averages the load over every complete week, also one before the first run", () => {
      const loadOf =
        (type: string, load: number) => (r: TrainingLoadActivity) =>
          ({ ...r, type, icu_training_load: load }) as TrainingLoadActivity;
      const rides = weeksFrom("2026-05-04", 90, 90, 90, 90, 90).map(
        loadOf("Ride", 400),
      );
      const runs = weeksFrom("2026-06-08", 10, 12, 5).map(loadOf("Run", 50));
      const lookback = trainingLoadWindow(49, "2026-06-24", true);
      const averageOf = (r: TrainingLoadActivity[]) =>
        buildTrainingLoadData(r, lookback, {
          loadActivities: [...rides, ...r],
          runOnly: false,
        }).weeklyAverage;
      // 5 weeks of 400 and 2 of 50; the runs only start in the last 2.
      expect(averageOf(runs)).toEqual({
        weeks: 2,
        distanceKm: 11,
        runs: 1,
        load: 300,
      });
      // Rides only: a load, and no week to average the runs over.
      expect(averageOf([])).toMatchObject({ weeks: 0, load: 286 });
    });
  });

  it("reads the 12 complete weeks to a past Sunday, with no week in progress (#80)", () => {
    // 2026-04-12 is a Sunday: a run on every Wednesday from 2026-01-21.
    const runs = Array.from({ length: 12 }, (_, i) =>
      run(addDays("2026-01-21", 7 * i), 20 + i),
    );
    const data = buildTrainingLoadData(
      runs,
      trainingLoadWindow(84, "2026-04-12", false),
    );
    expect(data).toMatchObject({
      days: 84,
      startDate: "2026-01-19",
      endDate: "2026-04-12",
      endsToday: false,
    });
    expect(data.weeks).toHaveLength(12);
    expect(data.weeks[11]!.weekStarting).toBe("2026-04-06");
    // The last week is over, so it is a complete week like the others: it
    // has a trend point and is not drawn as a partial bar.
    expect(data.weeks.every((w) => !w.inProgress)).toBe(true);
    expect(data.weeks.every((w) => w.trendKm !== null)).toBe(true);
  });

  it("marks a past mid-week newest's week as the partial one (#80)", () => {
    // 2026-04-08 is a Wednesday.
    const data = buildTrainingLoadData(
      [run("2026-03-31", 20), run("2026-04-07", 8)],
      trainingLoadWindow(28, "2026-04-08", false),
    );
    expect(data).toMatchObject({ days: 31, endsToday: false });
    const last = data.weeks[data.weeks.length - 1]!;
    expect(last).toMatchObject({
      weekStarting: "2026-04-06",
      inProgress: true,
      trendKm: null,
    });
  });

  it("aggregates runs into Monday-start weeks with totals", () => {
    // Both in the week of Mon 2026-06-08. The timeline runs on to the
    // current week, which has no run yet.
    const data = buildTrainingLoadData(
      [run("2026-06-09", 10), run("2026-06-11", 5)],
      until("2026-06-15"),
    );
    expect(data.weeks).toHaveLength(2);
    expect(data.weeks[1]).toMatchObject({
      weekStarting: "2026-06-15",
      runs: 0,
      distanceKm: 0,
      inProgress: true,
    });
    expect(data.weeks[0]).toMatchObject({
      weekStarting: "2026-06-08",
      runs: 2,
      distanceKm: 15,
      timeHours: 1.5,
      elevationM: 150,
      inProgress: false,
      warning: false,
      warningReasons: [],
    });
    expect(data.totals).toEqual({
      runs: 2,
      distanceKm: 15,
      timeHours: 1.5,
      elevationM: 150,
      load: 0,
      hrZoneS: null,
      intensity: null,
      hrZoneRunsLeftOut: 2,
    });
  });

  it("lists the runs behind each week's count and distance (#623)", () => {
    const { weeks } = buildTrainingLoadData(
      [
        run("2026-06-11", 5, { id: "i2", name: null, type: "Run" }),
        run("2026-06-09", 10, { id: "i1", name: "Easy loop" }),
      ],
      until("2026-06-15"),
      {
        runOnly: false,
        loadActivities: [run("2026-06-10", 30, { type: "Ride" })],
      },
    );
    expect(weeks[0]!.runList).toMatchObject([
      { id: "i1", name: "Easy loop", km: 10 },
      { id: "i2", name: "Run", km: 5 },
    ]);
    for (const week of weeks) {
      expect(week.runList).toHaveLength(week.runs);
      expect(week.runList.reduce((km, r) => km + r.km, 0)).toBeCloseTo(
        week.distanceKm,
        1,
      );
    }
  });

  it("sums load per week from a separate loadActivities set (whole-body)", () => {
    const data = buildTrainingLoadData(
      [run("2026-06-09", 10), run("2026-06-11", 5)],
      until("2026-06-15"),
      {
        runOnly: false,
        loadActivities: [
          run("2026-06-09", 10, { type: "Run", icu_training_load: 60 }),
          run("2026-06-10", 0, {
            type: "WeightTraining",
            icu_training_load: 20,
          }),
        ],
      },
    );
    expect(data.activityTypesIncluded).toEqual(["Run", "WeightTraining"]);
    expect(data.runOnly).toBe(false);
    expect(data.weeks[0]).toMatchObject({
      load: 80,
      loadByType: { Run: 60, WeightTraining: 20 },
    });
    expect(data.totals.load).toBe(80);
  });

  it("attaches the caller-supplied current CTL/ATL/TSB and source", () => {
    const data = buildTrainingLoadData(
      [run("2026-06-09", 10)],
      until("2026-06-15"),
      {
        current: { date: "2026-06-11", ctl: 42, atl: 30, tsb: 12 },
        source: "intervals.icu",
        runOnly: false,
      },
    );
    expect(data.current).toEqual({
      date: "2026-06-11",
      ctl: 42,
      atl: 30,
      tsb: 12,
    });
    expect(data.source).toBe("intervals.icu");
  });

  it("fills gap weeks with zero rows so the timeline is continuous", () => {
    const data = buildTrainingLoadData(
      [run("2026-06-01", 20), run("2026-06-15", 22)],
      until("2026-06-22"),
    );
    expect(data.weeks.map((w) => w.weekStarting)).toEqual([
      "2026-06-01",
      "2026-06-08",
      "2026-06-15",
      "2026-06-22",
    ]);
    expect(data.weeks[1]).toMatchObject({ runs: 0, distanceKm: 0 });
  });

  it("computes the rolling trend over the filled series", () => {
    const data = buildTrainingLoadData(
      [run("2026-06-01", 30), run("2026-06-15", 30)],
      until("2026-06-22"),
    );
    // Middle (zero) week averages its neighbours: (30 + 0 + 30) / 3 = 20.
    // The current week, empty so far, gets no trend point.
    expect(data.weeks.map((w) => w.trendKm)).toEqual([15, 20, 15, null]);
  });

  it("runs the timeline on through a layoff that is still going on", () => {
    // 2 weeks of 50 km, then 2 complete weeks with no runs, called on a
    // Wednesday with no run yet this week.
    const data = buildTrainingLoadData(
      [run("2026-06-02", 50), run("2026-06-09", 50)],
      until("2026-07-01"),
    );
    expect(
      data.weeks.map((w) => [w.weekStarting, w.distanceKm, w.inProgress]),
    ).toEqual([
      ["2026-06-01", 50, false],
      ["2026-06-08", 50, false],
      ["2026-06-15", 0, false],
      ["2026-06-22", 0, false],
      ["2026-06-29", 0, true],
    ]);
    // The line falls with the layoff instead of ending at the last run.
    expect(data.weeks.map((w) => w.trendKm)).toEqual([
      50,
      33.33,
      16.67,
      0,
      null,
    ]);
    expect(data.weeks.some((w) => w.warning)).toBe(false);
  });

  it("marks the week in progress, and ends the trend line on the last complete week", () => {
    // Three 30 km weeks, then 5 km so far on Tuesday of the fourth.
    const data = buildTrainingLoadData(
      [
        run("2026-06-01", 30),
        run("2026-06-08", 30),
        run("2026-06-15", 30),
        run("2026-06-22", 5),
      ],
      until("2026-06-23"),
    );
    expect(data.weeks.map((w) => w.inProgress)).toEqual([
      false,
      false,
      false,
      true,
    ]);
    // Smoothing the partial week in would drag the line down to
    // [30, 30, 21.67, 17.5]; a steady runner's trend stays flat.
    expect(data.weeks.map((w) => w.trendKm)).toEqual([30, 30, 30, null]);
    expect(data.weeks.some((w) => w.warning)).toBe(false);
  });

  it("flags the week in progress only on the volume it already has", () => {
    const data = buildTrainingLoadData(
      [
        run("2026-06-01", 20),
        run("2026-06-08", 20),
        run("2026-06-15", 20),
        run("2026-06-22", 45),
      ],
      until("2026-06-25"),
    );
    expect(data.weeks[3]!.warningReasons).toEqual([
      "Volume spike so far: 45 km is already 2.25 times the 20 km average of the previous 3 weeks",
    ]);
  });

  it("attaches warning flags and reasons to the offending week", () => {
    const data = buildTrainingLoadData(
      [
        run("2026-06-01", 20),
        run("2026-06-08", 20),
        run("2026-06-15", 20),
        run("2026-06-22", 40),
      ],
      until("2026-06-29"),
    );
    const spikeWeek = data.weeks.find((w) => w.weekStarting === "2026-06-22")!;
    expect(spikeWeek.warning).toBe(true);
    expect(spikeWeek.warningReasons).toEqual([
      "Volume spike: 40 km is 2 times the 20 km average of the previous 3 weeks",
    ]);
    expect(data.weeks.filter((w) => w.warning)).toEqual([spikeWeek]);
  });

  it("compares the first weeks with baselineRuns, and reports none of them (#60)", () => {
    // A 14-day window from Monday 2026-06-01. Before it: 3 normal weeks and
    // a 10 km recovery week. The 40 km week after it is no spike; the
    // 65 km week after that is.
    const lookback = until("2026-06-15", 14);
    const baselineRuns = [
      run("2026-05-04", 40),
      run("2026-05-11", 40),
      run("2026-05-18", 40),
      run("2026-05-25", 10),
    ];
    const data = buildTrainingLoadData(
      [run("2026-06-01", 40), run("2026-06-08", 65)],
      lookback,
      { baselineRuns },
    );

    expect(data.weeks.map((w) => w.weekStarting)).toEqual([
      "2026-06-01",
      "2026-06-08",
      "2026-06-15",
    ]);
    expect(data.totals.distanceKm).toBe(105);
    expect(data.weeks.map((w) => w.warningReasons)).toEqual([
      [],
      [
        "Volume spike: 65 km is 2 times the 32.5 km average of the previous 4 weeks",
      ],
      [],
    ]);
    // Without the baseline there is no average for either week.
    expect(
      buildTrainingLoadData(
        [run("2026-06-01", 40), run("2026-06-08", 65)],
        lookback,
      ).weeks.some((w) => w.warning),
    ).toBe(false);
  });

  it("baselineWeeks runs from the first baseline run to the week before the window", () => {
    expect(
      baselineWeeks([run("2026-05-13", 30)], { startDate: "2026-06-01" }).map(
        (b) => [b.weekStarting, weekDistanceKm(b)],
      ),
    ).toEqual([
      ["2026-05-11", 30],
      ["2026-05-18", 0],
      ["2026-05-25", 0],
    ]);
    expect(baselineWeeks([], { startDate: "2026-06-01" })).toEqual([]);
  });

  it("keeps zero weeks inside the run span for warnings, like the text tool (#43)", () => {
    // 40 km, three empty weeks, 42 km. The app used to drop the empty weeks
    // (average 41 km, no warning) while the text tool kept them (average
    // 16.4 km). Both now read the same weeks from selectRunWeeks: a return
    // to full volume after a 3-week layoff is flagged, and the 40 km week
    // before the layoff is not.
    const runs = [run("2026-06-01", 40), run("2026-06-29", 42)];
    const lookback = until("2026-07-06", 42);
    const data = buildTrainingLoadData(runs, lookback);

    // 5 complete weeks, then the current week with no run yet.
    expect(data.weeks).toHaveLength(6);
    const returnWeek = data.weeks.find((w) => w.weekStarting === "2026-06-29")!;
    expect(returnWeek.warningReasons).toEqual([
      "Volume spike: 42 km is 4.2 times the 10 km average of the previous 4 weeks",
    ]);
    expect(data.weeks[0]!.warning).toBe(false);
    const shared = selectRunWeeks(
      aggregateWeeks(runs, runs, lookback.lastWeekStart),
      lookback.partialWeekStart,
    ).warnings;
    expect(
      data.weeks.flatMap((w) =>
        w.warningReasons.map((reason) => ({
          week_starting: w.weekStarting,
          reason,
        })),
      ),
    ).toEqual(shared);
  });

  it("carries a strength-only week inside the run window, run fields zeroed", () => {
    const data = buildTrainingLoadData(
      [run("2026-06-01", 20), run("2026-06-15", 20)],
      until("2026-06-22", 42),
      {
        runOnly: false,
        loadActivities: [
          run("2026-06-01", 0, { type: "Run", icu_training_load: 40 }),
          run("2026-06-08", 0, {
            type: "WeightTraining",
            icu_training_load: 25,
          }),
          run("2026-06-15", 0, { type: "Run", icu_training_load: 40 }),
        ],
      },
    );
    // Week of 2026-06-08 has no run but the strength load still appears.
    const midWeek = data.weeks.find((w) => w.weekStarting === "2026-06-08")!;
    expect(midWeek).toMatchObject({
      runs: 0,
      distanceKm: 0,
      load: 25,
      loadByType: { WeightTraining: 25 },
    });
    expect(data.totals.load).toBe(105);
  });

  it("returns the whole-body load for a window with no runs at all", () => {
    const data = buildTrainingLoadData([], until("2026-06-08"), {
      runOnly: false,
      loadActivities: [
        run("2026-06-01", 0, { type: "WeightTraining", icu_training_load: 30 }),
      ],
    });
    // The strength week, then the current week, empty so far.
    expect(data.weeks).toHaveLength(2);
    expect(data.weeks[0]).toMatchObject({
      weekStarting: "2026-06-01",
      runs: 0,
      distanceKm: 0,
      load: 30,
      loadByType: { WeightTraining: 30 },
    });
    expect(data.totals.load).toBe(30);
    expect(data.totals.runs).toBe(0);
  });
});

describe("aggregateWeeks", () => {
  const run = (
    date: string,
    distanceKm: number,
    overrides: Partial<TrainingLoadActivity> = {},
  ): TrainingLoadActivity => ({
    start_date: `${date}T08:00:00Z`,
    start_date_local: `${date}T08:00:00Z`,
    distance: distanceKm * 1000,
    moving_time: distanceKm * 360,
    total_elevation_gain: distanceKm * 10,
    ...overrides,
  });

  it("returns nothing for no activities on either side", () => {
    // Weeks before the first activity may be missing data, so with no
    // activity at all there is no timeline, not a row of empty weeks.
    expect(aggregateWeeks([], [], "2026-06-22")).toEqual([]);
  });

  it("runs on to the current week with empty weeks after the last activity", () => {
    const buckets = aggregateWeeks(
      [run("2026-06-02", 50), run("2026-06-09", 50)],
      [],
      "2026-06-29",
    );
    expect(buckets.map((b) => [b.weekStarting, b.runs])).toEqual([
      ["2026-06-01", 1],
      ["2026-06-08", 1],
      ["2026-06-15", 0],
      ["2026-06-22", 0],
      ["2026-06-29", 0],
    ]);
  });

  it("gives the run rules the same weeks whether or not a load-only week follows the last run (runOnly)", () => {
    const runs = [run("2026-06-02", 50), run("2026-06-09", 50)];
    const ride = run("2026-06-16", 0, { type: "Ride", icu_training_load: 60 });
    const runOnly = selectRunWeeks(
      aggregateWeeks(runs, runs, "2026-06-22"),
      "2026-06-22",
    );
    const wholeBody = selectRunWeeks(
      aggregateWeeks(runs, [...runs, ride], "2026-06-22"),
      "2026-06-22",
    );
    const starts = (weeks: WeekBucket[]) => weeks.map((b) => b.weekStarting);

    expect(starts(runOnly.span)).toEqual([
      "2026-06-01",
      "2026-06-08",
      "2026-06-15",
      "2026-06-22",
    ]);
    expect(starts(wholeBody.span)).toEqual(starts(runOnly.span));
    expect(starts(wholeBody.complete)).toEqual(starts(runOnly.complete));
    expect(wholeBody.warnings).toEqual(runOnly.warnings);
  });

  it("still reaches an activity dated after the current week (a time-zone mismatch)", () => {
    const buckets = aggregateWeeks([run("2026-06-30", 8)], [], "2026-06-22");
    expect(buckets.map((b) => b.weekStarting)).toEqual(["2026-06-29"]);
  });

  it("unions run weeks and load-only weeks, extending the timeline past the run range", () => {
    const buckets = aggregateWeeks(
      [run("2026-06-08", 10)],
      [
        run("2026-06-08", 0, { type: "Run", icu_training_load: 50 }),
        run("2026-06-22", 0, { type: "WeightTraining", icu_training_load: 20 }),
      ],
      "2026-06-22",
    );
    expect(buckets.map((b) => b.weekStarting)).toEqual([
      "2026-06-08",
      "2026-06-15",
      "2026-06-22",
    ]);
    expect(buckets[2]).toMatchObject({
      runs: 0,
      distanceM: 0,
      load: 20,
      loadByType: { WeightTraining: 20 },
    });
  });

  it("gives the same weekly load whichever surface calls it with the same input", () => {
    const runs = [run("2026-06-01", 10), run("2026-06-08", 12)];
    const loadActivities = [
      run("2026-06-01", 0, { type: "Run", icu_training_load: 55 }),
      run("2026-06-08", 0, { type: "Run", icu_training_load: 60 }),
      run("2026-06-08", 0, { type: "WeightTraining", icu_training_load: 15 }),
    ];
    const a = aggregateWeeks(runs, loadActivities, "2026-06-15");
    const b = aggregateWeeks(runs, loadActivities, "2026-06-15");
    expect(a).toEqual(b);
    expect(a.reduce((sum, w) => sum + w.load, 0)).toBe(130);
  });
});

describe("typesWithLoad", () => {
  it("returns distinct types with nonzero load, sorted", () => {
    const types = typesWithLoad([
      { type: "Run", icu_training_load: 40 },
      { type: "Ride", icu_training_load: 30 },
      { type: "Run", icu_training_load: 20 },
      { type: "WeightTraining", icu_training_load: 0 },
      { type: null, icu_training_load: 10 },
      { type: "Swim" },
    ]);
    expect(types).toEqual(["Ride", "Run", "Unknown"]);
  });

  it("returns an empty array for no activities", () => {
    expect(typesWithLoad([])).toEqual([]);
  });
});

describe("isLoadMissing", () => {
  it("is true for a run with no load, whatever else it has", () => {
    expect(isLoadMissing({ type: "Run", icu_training_load: null })).toBe(true);
    expect(isLoadMissing({ type: "TrailRun" })).toBe(true);
  });

  it("is true for another sport only when intervals.icu computed a part load", () => {
    expect(isLoadMissing({ type: "Ride", hr_load: 40 })).toBe(true);
    expect(isLoadMissing({ type: "Ride", power_load: 40 })).toBe(true);
    expect(isLoadMissing({ type: "Walk" })).toBe(false);
    expect(isLoadMissing({ type: "WeightTraining", hr_load: 0 })).toBe(false);
  });

  it("is false for a load of 0, a set load and a Strava stub", () => {
    expect(isLoadMissing({ type: "Run", icu_training_load: 0 })).toBe(false);
    expect(isLoadMissing({ type: "Run", icu_training_load: 50 })).toBe(false);
    expect(isLoadMissing({ type: "Run", source: "STRAVA" })).toBe(false);
  });
});

describe("missingLoadCardNotes", () => {
  const noLoad = (
    date: string,
    overrides: Partial<TrainingLoadActivity> = {},
  ): TrainingLoadActivity => ({
    id: `i${date.slice(-2)}`,
    name: "Tempo",
    type: "Run",
    start_date_local: `${date}T07:00:00`,
    icu_training_load: null,
    ...overrides,
  });
  const notes = (activities: TrainingLoadActivity[]) =>
    missingLoadCardNotes(activities, { windowStart: "2026-06-01" });

  it("is empty when every activity has a load", () => {
    expect(notes([noLoad("2026-06-10", { icu_training_load: 0 })])).toEqual([]);
  });

  it("names the newest runs with the card's dates and no id", () => {
    expect(notes([noLoad("2026-06-10")])).toEqual([
      {
        text: null,
        card: '1 activity has no training load and counts as 0: "Tempo" on 10 Jun. Load totals are too low, and from that day on fatigue and fitness too, by less as time passes.',
        care: true,
      },
    ]);
    expect(
      notes([
        noLoad("2026-06-08", { name: "Third" }),
        noLoad("2026-06-10"),
        noLoad("2026-06-09", { name: null }),
      ])[0]!.card,
    ).toBe(
      '3 activities have no training load and count as 0: "Tempo" on 10 Jun, Run on 9 Jun and 1 more. Load totals are too low, and from those days on fatigue and fitness too, by less as time passes.',
    );
  });

  it("claims only what a run before the window still changes in it", () => {
    expect(notes([noLoad("2026-05-20")])[0]!.card).toBe(
      '1 activity before this window has no training load and counts as 0: "Tempo" on 20 May. Fatigue and fitness start too low, by less as time passes.',
    );
    // Over 3 weeks before: nothing of it is left in fatigue.
    expect(notes([noLoad("2026-03-10")])[0]!.card).toMatch(
      /on 10 Mar\. Fitness is slightly too low\.$/,
    );
    // Over 18 weeks before: nor in fitness.
    expect(notes([noLoad("2026-01-20")])).toEqual([]);
  });

  it("counts activities that no load is expected for as a standing note", () => {
    expect(
      notes([
        noLoad("2026-06-10", { type: "Yoga" }),
        noLoad("2026-06-11", { type: "Yoga" }),
        noLoad("2026-06-12", { type: "WeightTraining" }),
      ]),
    ).toEqual([
      {
        text: null,
        card: "Activities with no heart rate, pace or power load count as 0: Yoga 2, WeightTraining 1.",
        standing: true,
      },
    ]);
  });
});

describe("missingLoadWarnings", () => {
  const WINDOW = { runOnly: false, windowStart: "2026-06-01" };
  const missing = (
    date: string,
    overrides: Partial<TrainingLoadActivity> = {},
  ): TrainingLoadActivity => ({
    id: `i${date.slice(-2)}`,
    name: `Run ${date.slice(-2)}`,
    type: "Run",
    start_date_local: `${date}T07:00:00`,
    icu_training_load: null,
    ...overrides,
  });

  it("names the activity, its part loads and the totals that are too low", () => {
    expect(
      missingLoadWarnings(
        [
          missing("2026-06-10", { pace_load: 71.4, hr_load: 64 }),
          missing("2026-06-11", { icu_training_load: 50 }),
        ],
        WINDOW,
      ),
    ).toEqual([
      '1 activity has no training load in intervals.icu and counts as 0: 2026-06-10 "Run 10" (i10, Run, pace load 71, heart rate load 64). ' +
        "Load totals that cover it are too low. From that date on, fatigue (ATL) is too low, and so is fitness (CTL) for types that count toward it, by less as time passes. " +
        "The part loads shown are intervals.icu's own and are not added in.",
    ]);
  });

  it("says nothing when every load is set, a load of 0 included", () => {
    expect(
      missingLoadWarnings(
        [
          missing("2026-06-10", { icu_training_load: 0 }),
          missing("2026-06-11", { source: "STRAVA" }),
        ],
        WINDOW,
      ),
    ).toEqual([]);
  });

  it("names the newest five and counts the rest", () => {
    const [text] = missingLoadWarnings(
      ["02", "03", "04", "05", "06", "07", "08"].map((d) =>
        missing(`2026-06-${d}`),
      ),
      WINDOW,
    );
    expect(text).toMatch(/^7 activities have no training load .*count as 0: 2/);
    expect(text).toMatch(/"Run 08".*"Run 04" \(i04, Run\), and 2 earlier\./);
    expect(text).not.toContain("Run 03");
    expect(text).not.toContain("part loads");
  });

  it("only counts other sports with no part load, by type", () => {
    expect(
      missingLoadWarnings(
        [
          missing("2026-06-02", { type: "Walk" }),
          missing("2026-06-03", { type: "WeightTraining" }),
          missing("2026-06-04", { type: "WeightTraining" }),
          missing("2026-06-05", { type: null }),
        ],
        WINDOW,
      ),
    ).toEqual([
      "4 activities of other types have no training load and no heart rate, pace or power load, and count as 0: WeightTraining 2, Unknown 1, Walk 1.",
    ]);
  });

  it("says which runs before a run-only window still lower fitness", () => {
    const options = { runOnly: true, windowStart: "2026-06-01" };
    const [mixed] = missingLoadWarnings(
      [missing("2026-05-20"), missing("2026-06-10")],
      options,
    );
    expect(mixed).toContain("Load totals that cover them are too low.");
    expect(mixed).toContain(
      "the fatigue (ATL) and fitness (CTL) computed here are too low",
    );
    expect(mixed).toContain(
      "1 of them is before the window (from 2026-06-01), in the earlier runs that fitness is built from.",
    );

    const [before] = missingLoadWarnings([missing("2026-05-20")], options);
    expect(before).not.toContain("Load totals");
    expect(before).toContain("It is before the window (from 2026-06-01)");
  });

  it("copes with an activity with no name", () => {
    const [text] = missingLoadWarnings(
      [missing("2026-06-10", { name: null })],
      WINDOW,
    );
    expect(text).toContain("2026-06-10 unnamed (i10, Run)");
  });
});

describe("buildTrainingLoadData with a missing load", () => {
  it("gives the week a reason, and does not flag it as a volume spike", () => {
    const data = buildTrainingLoadData(
      [
        {
          id: "i1",
          name: "Tempo",
          type: "Run",
          start_date_local: "2026-06-10T07:00:00",
          distance: 10000,
          pace_load: 71,
        },
      ],
      trainingLoadWindow(7, "2026-06-15"),
    );
    const week = data.weeks[0]!;
    expect(week.weekStarting).toBe("2026-06-08");
    expect(week.warningReasons).toEqual([
      'No training load for 2026-06-10 "Tempo": the load of this week is too low.',
    ]);
    expect(week.warning).toBe(false);
    expect(data.weeks[1]!.warningReasons).toEqual([]);
  });
});
