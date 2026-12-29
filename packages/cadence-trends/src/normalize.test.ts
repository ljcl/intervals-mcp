import { computeZoneStats, formatShortDate } from "@intervals-mcp/data";
import { describe, expect, it } from "vitest";
import { athletePaceZones } from "./__fixtures__/runs";
import {
  assignOverlayColors,
  buildCadenceSubtitle,
  buildStats,
  computeSummaryStats,
  dayTimestamp,
  emptyText,
  halfLabels,
  halvesText,
  leftOutText,
  newestRunId,
  overlayPoints,
  overlayRunLabel,
  overlayRunStatus,
  paceAxis,
  paceZoneRows,
  resampleOverlayRuns,
  runsByDay,
  shortZoneLabel,
  TREND_WINDOW_DAYS,
  timeRollingAverage,
  toOverlayPoints,
  trendTickLabel,
  trendTimeAxis,
  zoneSourceText,
} from "./normalize";
import {
  COMPARISON_COLORS,
  type OverlayPoint,
  type RunStreamState,
  type RunSummary,
} from "./types";

const run = (overrides: Partial<RunSummary>): RunSummary => ({
  id: "1",
  name: "Run",
  date: "2026-07-01T06:00:00Z",
  distance: 10,
  duration: 3000,
  averageCadence: 170,
  averagePace: 5,
  type: "Run",
  ...overrides,
});

/** Evenly spaced points: `count` samples covering 0..maxDistance km / 0..maxTime min. */
function makePoints(
  count: number,
  maxDistance: number,
  maxTime: number,
  cadence: (i: number) => number | undefined,
): OverlayPoint[] {
  return Array.from({ length: count }, (_, i) => ({
    distance: (maxDistance * i) / (count - 1),
    time: (maxTime * i) / (count - 1),
    cadence: cadence(i),
  }));
}

describe("resampleOverlayRuns", () => {
  it("returns an empty dataset when no run has cadence", () => {
    const rows = resampleOverlayRuns(
      [{ id: "1", points: makePoints(5, 10, 60, () => undefined) }],
      "distance",
    );
    expect(rows).toEqual([]);
  });

  // Regression for ljcl/strava-mcp#110: the old index merge plotted every run's cadence
  // against the last-iterated run's x values, misaligning runs at
  // different speeds.
  it("keeps each run aligned to its own x values on the shared grid", () => {
    // Fast run: 10 km in 11 points; slow run: 5 km over the same 11 indices.
    // Constant cadences make any misalignment show up as a wrong value.
    const fast = { id: "1", points: makePoints(11, 10, 40, () => 180) };
    const slow = { id: "2", points: makePoints(11, 5, 40, () => 160) };

    const rows = resampleOverlayRuns([fast, slow], "distance", 10);

    // At 4 km both runs are mid-flight and keep their own cadence.
    const at4km = rows.find((r) => Math.abs((r.x ?? 0) - 4) < 1e-9)!;
    expect(at4km.cadence_1).toBeCloseTo(180);
    expect(at4km.cadence_2).toBeCloseTo(160);
  });

  it("interpolates linearly between samples", () => {
    // Cadence ramps 100 -> 200 over 0..10 km.
    const run = {
      id: "7",
      points: makePoints(11, 10, 60, (i) => 100 + i * 10),
    };

    const rows = resampleOverlayRuns([run], "distance", 20);

    const at2500m = rows.find((r) => Math.abs((r.x ?? 0) - 2.5) < 1e-9)!;
    expect(at2500m.cadence_7).toBeCloseTo(125);
  });

  // Regression for ljcl/strava-mcp#110: past a shorter run's end the old merge clamped to
  // its final point, fabricating a flat tail out to the longest run.
  it("leaves shorter runs undefined past their own extent", () => {
    const long = { id: "1", points: makePoints(11, 10, 60, () => 180) };
    const short = { id: "2", points: makePoints(11, 5, 30, () => 170) };

    const rows = resampleOverlayRuns([long, short], "distance", 10);

    const beyondShort = rows.filter((r) => (r.x ?? 0) > 5);
    expect(beyondShort.length).toBeGreaterThan(0);
    for (const row of beyondShort) {
      expect(row.cadence_2).toBeUndefined();
      expect(row.cadence_1).toBeCloseTo(180);
    }
  });

  it("uses time for the x axis in time mode", () => {
    const run = { id: "3", points: makePoints(11, 10, 50, () => 175) };

    const rows = resampleOverlayRuns([run], "time", 10);

    expect(rows[0]!.x).toBeCloseTo(0);
    expect(rows[rows.length - 1]!.x).toBeCloseTo(50);
    expect(rows.every((r) => r.cadence_3 !== undefined)).toBe(true);
  });

  it("breaks the series at an interior gap instead of bridging it", () => {
    // Middle sample missing: the line must not interpolate across it.
    const run = {
      id: "4",
      points: makePoints(5, 4, 20, (i) => (i === 2 ? undefined : 150)),
    };

    const rows = resampleOverlayRuns([run], "distance", 8);

    const at2km = rows.find((r) => Math.abs((r.x ?? 0) - 2) < 1e-9)!;
    expect(at2km.cadence_4).toBeUndefined();
    // Either side of the gap keeps its own real value.
    const at1km = rows.find((r) => Math.abs((r.x ?? 0) - 1) < 1e-9)!;
    const at3km = rows.find((r) => Math.abs((r.x ?? 0) - 3) < 1e-9)!;
    expect(at1km.cadence_4).toBeCloseTo(150);
    expect(at3km.cadence_4).toBeCloseTo(150);
  });

  it("leaves a run undefined before its leading gap", () => {
    // First two samples missing cadence.
    const run = {
      id: "5",
      points: makePoints(5, 4, 20, (i) => (i < 2 ? undefined : 150)),
    };

    const rows = resampleOverlayRuns([run], "distance", 8);

    const before = rows.filter((r) => (r.x ?? 0) < 2 - 1e-9);
    expect(before.length).toBeGreaterThan(0);
    for (const row of before) {
      expect(row.cadence_5).toBeUndefined();
    }
    const at3km = rows.find((r) => Math.abs((r.x ?? 0) - 3) < 1e-9)!;
    expect(at3km.cadence_5).toBeCloseTo(150);
  });

  it("leaves a run undefined after its trailing gap instead of extending the line", () => {
    // Last two samples missing cadence; a longer run keeps the grid going
    // past that point so the truncation is observable.
    const run = {
      id: "6",
      points: makePoints(5, 4, 20, (i) => (i >= 3 ? undefined : 150)),
    };
    const longer = { id: "9", points: makePoints(11, 10, 60, () => 160) };

    const rows = resampleOverlayRuns([run, longer], "distance", 10);

    const after = rows.filter((r) => (r.x ?? 0) > 2 + 1e-9);
    expect(after.length).toBeGreaterThan(0);
    for (const row of after) {
      expect(row.cadence_6).toBeUndefined();
    }
    const at1km = rows.find((r) => Math.abs((r.x ?? 0) - 1) < 1e-9)!;
    expect(at1km.cadence_6).toBeCloseTo(150);
  });
});

describe("timeRollingAverage", () => {
  const avg = (runs: RunSummary[]) =>
    timeRollingAverage(runs, TREND_WINDOW_DAYS);

  it("uses a 14-day window", () => {
    expect(TREND_WINDOW_DAYS).toBe(14);
  });

  it("averages the trailing window by day, sorted by date, skipping zero cadence", () => {
    const result = avg([
      run({ id: "3", date: "2026-07-03", averageCadence: 180 }),
      run({ id: "1", date: "2026-07-01", averageCadence: 160 }),
      run({ id: "2", date: "2026-07-02", averageCadence: 0 }), // dropout
    ]);

    expect(result.map((r) => r.id)).toEqual(["1", "2", "3"]);
    // Trailing, not centred: the first run averages itself only.
    expect(result.map((r) => r.cadence)).toEqual([160, 160, 170]);
  });

  it("counts the 14 days up to and including the run's own day", () => {
    const result = avg([
      run({ id: "a", date: "2026-07-01", averageCadence: 160 }),
      // 13 days later: 1 Jul is still inside the window.
      run({ id: "b", date: "2026-07-14", averageCadence: 170 }),
      // 14 days after 1 Jul: it has dropped out, 14 Jul has not.
      run({ id: "c", date: "2026-07-15", averageCadence: 180 }),
    ]);

    expect(result.map((r) => r.cadence)).toEqual([160, 165, 175]);
  });

  it("follows time rather than run count", () => {
    // Five runs in a cluster, then one run three weeks on: a five-run
    // window would still average the cluster into it.
    const result = avg([
      run({ id: "1", date: "2026-07-01", averageCadence: 160 }),
      run({ id: "2", date: "2026-07-02", averageCadence: 160 }),
      run({ id: "3", date: "2026-07-03", averageCadence: 160 }),
      run({ id: "4", date: "2026-07-04", averageCadence: 160 }),
      run({ id: "5", date: "2026-07-25", averageCadence: 180 }),
    ]);

    expect(result.at(-1)?.cadence).toBe(180);
  });

  it("gives every run on one day the same average, whatever its order", () => {
    const result = avg([
      run({ id: "1", date: "2026-07-01T06:00:00Z", averageCadence: 160 }),
      run({ id: "2", date: "2026-07-02T06:00:00Z", averageCadence: 170 }),
      run({ id: "3", date: "2026-07-02T18:00:00Z", averageCadence: 180 }),
    ]);

    expect(result.map((r) => r.cadence)).toEqual([160, 170, 170]);
  });

  it("starts a new segment after a break longer than the window", () => {
    const result = avg([
      run({ id: "1", date: "2026-07-01", averageCadence: 160 }),
      // 14 days on: not longer than the window, so the line continues.
      run({ id: "2", date: "2026-07-15", averageCadence: 170 }),
      // 15 days on: the line breaks.
      run({ id: "3", date: "2026-07-30", averageCadence: 180 }),
      run({ id: "4", date: "2026-07-31", averageCadence: 176 }),
    ]);

    expect(result.map((r) => r.segment)).toEqual([0, 0, 1, 1]);
    expect(result.map((r) => r.cadence)).toEqual([160, 170, 180, 178]);
  });

  it("has no average for a run with nothing to average", () => {
    const result = avg([
      run({ id: "1", date: "2026-07-01", averageCadence: 0 }),
    ]);
    expect(result[0]?.cadence).toBeNull();
    expect(avg([])).toEqual([]);
  });
});

describe("computeSummaryStats", () => {
  const NOW = Date.parse("2026-07-12T00:00:00Z");

  it("splits activities into current and previous halves deterministically", () => {
    const stats = computeSummaryStats(
      [
        // Within the last 14 days (current half of a 28-day window)
        run({ date: "2026-07-10T00:00:00Z", averageCadence: 180 }),
        run({ date: "2026-07-05T00:00:00Z", averageCadence: 176 }),
        // Older half
        run({ date: "2026-06-20T00:00:00Z", averageCadence: 170 }),
      ],
      28,
      NOW,
    );

    expect(stats.currentAvg).toBe(178);
    expect(stats.previousAvg).toBe(170);
    expect(stats.delta).toBe(8);
    expect(stats.average).toBe(175);
    expect(stats.runCount).toBe(3);
  });

  it("splits the same way at any time of the same day (#276)", () => {
    const runs = [
      // Exactly 21 days back: the older half of a 42-day window, all day.
      run({ date: "2026-07-06", averageCadence: 170 }),
      run({ date: "2026-07-26", averageCadence: 180 }),
    ];
    const morning = new Date(2026, 6, 27, 0, 30).getTime();
    const evening = new Date(2026, 6, 27, 23, 30).getTime();

    for (const now of [morning, evening]) {
      const stats = computeSummaryStats(runs, 42, now);
      expect(stats.currentAvg).toBe(180);
      expect(stats.previousAvg).toBe(170);
    }
  });

  it("shows no trend when one half of the window has no runs (#229)", () => {
    const injured = computeSummaryStats(
      [run({ date: "2026-06-20T00:00:00Z", averageCadence: 171 })],
      42,
      NOW,
    );
    expect(injured.delta).toBeNull();
    expect(injured.average).toBe(171);

    const newRunner = computeSummaryStats(
      [run({ date: "2026-07-08T00:00:00Z", averageCadence: 171 })],
      42,
      NOW,
    );
    expect(newRunner.delta).toBeNull();
  });

  it("ignores zero-cadence runs and handles empty halves", () => {
    const stats = computeSummaryStats(
      [run({ date: "2026-07-10T00:00:00Z", averageCadence: 0 })],
      28,
      NOW,
    );

    expect(stats.currentAvg).toBe(0);
    expect(stats.previousAvg).toBe(0);
    expect(stats.delta).toBeNull();
    expect(stats.average).toBe(0);
  });

  it("halves a window of days that is not whole weeks", () => {
    // 10 days: the current half is the last 5 days.
    const stats = computeSummaryStats(
      [
        run({ date: "2026-07-08T00:00:00Z", averageCadence: 180 }),
        run({ date: "2026-07-06T00:00:00Z", averageCadence: 170 }),
      ],
      10,
      NOW,
    );

    expect(stats.currentAvg).toBe(180);
    expect(stats.previousAvg).toBe(170);
  });
});

describe("overlayPoints", () => {
  it("smooths each loaded stream once", () => {
    const data = {
      activityId: "1",
      activityType: "Run",
      name: "Run",
      streams: { time: [0, 60], distance: [0, 500], cadence: [85, 87] },
    };
    const points = overlayPoints(data);
    expect(points).toHaveLength(2);
    expect(overlayPoints(data)).toBe(points);
    expect(overlayPoints({ ...data })).not.toBe(points);
  });
});

describe("toOverlayPoints", () => {
  // The server's stream payload still carries velocity_smooth; the overlay
  // ignores it (it plots cadence only).
  const overlayData = (activityType: string) => ({
    activityId: "1",
    activityType,
    name: "Run",
    streams: {
      time: [0, 60, 120],
      distance: [0, 500, 1000],
      cadence: [85, 86, 87],
      velocity_smooth: [3.33, 0.5, 0],
    },
  });

  it("converts units and doubles running cadence", () => {
    const points = toOverlayPoints(overlayData("Run"));

    expect(points).toHaveLength(3);
    expect(points[0]).toMatchObject({ distance: 0, time: 0, cadence: 170 });
    expect(points[2]?.distance).toBe(1); // km
    expect(points[2]?.time).toBe(2); // minutes
    // Pace was a dead field here (no overlay line reads it), so it is gone.
    for (const point of points) expect(point).not.toHaveProperty("pace");
  });

  it("keeps ride cadence as rpm", () => {
    const points = toOverlayPoints(overlayData("Ride"));

    expect(points[0]?.cadence).toBe(85);
  });

  it("leaves cadence undefined at null samples (leading, interior, trailing)", () => {
    const points = toOverlayPoints({
      activityId: "1",
      activityType: "Run",
      name: "Run",
      streams: {
        time: [0, 60, 120, 180],
        distance: [0, 250, 500, 750],
        cadence: [null, 86, null, 87],
      },
    });

    expect(points).toHaveLength(4);
    // Leading null.
    expect(points[0]?.cadence).toBeUndefined();
    // Real values stay real (not coerced to 0 spm).
    expect(points[1]?.cadence).toBe(172); // running cadence doubled
    // Interior null.
    expect(points[2]?.cadence).toBeUndefined();
    // Trailing real value after a null still comes through.
    expect(points[3]?.cadence).toBe(174);
  });
});

describe("buildCadenceSubtitle", () => {
  it("counts runs over the window", () => {
    expect(buildCadenceSubtitle(18, 42)).toBe("18 runs · last 6 weeks");
  });

  it("uses singular forms for one run and one week", () => {
    expect(buildCadenceSubtitle(1, 7)).toBe("1 run · last 1 week");
  });

  it("names a window that is not whole weeks in days", () => {
    expect(buildCadenceSubtitle(9, 30)).toBe("9 runs · last 30 days");
  });

  it("still names the window with no runs in it", () => {
    expect(buildCadenceSubtitle(0, 84)).toBe("0 runs · last 12 weeks");
  });
});

describe("paceZoneRows", () => {
  const paced = (averagePace: number, averageCadence: number) =>
    run({ averagePace, averageCadence });

  it("puts the fixed zones slowest first and names the empty ones", () => {
    const { rows, empty } = paceZoneRows(
      computeZoneStats([paced(6, 166), paced(5, 172), paced(5.2, 168)]),
    );
    expect(rows).toEqual([
      expect.objectContaining({ mean: 166, min: 166, max: 166, count: 1 }),
      expect.objectContaining({ mean: 170, min: 168, max: 172, count: 2 }),
    ]);
    expect(rows.map((r) => r.zone.label)).toEqual(["Easy", "Moderate"]);
    expect(empty).toEqual(["Tempo", "Threshold"]);
  });

  it("keeps the athlete's zones slowest first", () => {
    const { rows, empty } = paceZoneRows(
      computeZoneStats([paced(4, 178), paced(5.6, 168)], athletePaceZones),
    );
    expect(rows.map((r) => r.zone.label)).toEqual(["Zone 2", "Zone 5c"]);
    expect(empty).toEqual(["Z1", "Z3", "Z4", "Z5a", "Z5b"]);
  });

  it("returns no rows when every zone is empty", () => {
    expect(paceZoneRows(computeZoneStats([])).rows).toEqual([]);
  });
});

describe("halfLabels", () => {
  it.each([
    [42, "Last 3 weeks", "the 3 weeks before"],
    [14, "Last week", "the week before"],
    [30, "Last 15 days", "the 15 days before"],
    [15, "Last 8 days", "the week before"],
  ])("names the halves of %i days", (days, later, earlier) => {
    expect(halfLabels(days)).toEqual({ later, earlier });
  });
});

describe("buildStats", () => {
  const halves = (currentAvg: number, previousAvg: number) => ({
    average: 171,
    currentAvg,
    previousAvg,
    delta: currentAvg - previousAvg,
    runCount: 9,
  });

  it("leads with the later half and gives the change no colour", () => {
    expect(buildStats(halves(173, 169), 42, -5.62)).toEqual([
      {
        label: "Last 3 weeks",
        value: "173",
        unit: "spm",
        lead: true,
        delta: { text: "+4 spm, was 169" },
      },
      { label: "Average", value: "171", unit: "spm", lead: false },
      { label: "Per 1:00 /km faster", value: "+5.6", unit: "spm" },
    ]);
  });

  it("words a fall, no change and a falling slope", () => {
    expect(buildStats(halves(167, 170), 42, 1.24)).toMatchObject([
      { delta: { text: "-3 spm, was 170" } },
      {},
      { value: "-1.2" },
    ]);
    expect(buildStats(halves(170, 170), 42, 0)).toMatchObject([
      { delta: { text: "same as before" } },
      {},
      { value: "0" },
    ]);
  });

  it("leaves out what the window has no runs for", () => {
    const oneRun = { ...halves(171, 0), delta: null };
    expect(buildStats(oneRun, 42, null)).toEqual([
      { label: "Average", value: "171", unit: "spm", lead: true },
    ]);
    expect(buildStats({ ...oneRun, average: 0 }, 42, null)).toEqual([]);
  });

  it("tells the model both halves, or nothing", () => {
    expect(halvesText(halves(173, 169), 42)).toBe(
      "Last 3 weeks: 173 spm on average, against 169 spm in the 3 weeks before.",
    );
    expect(halvesText({ ...halves(173, 0), delta: null }, 42)).toBeNull();
  });
});

describe("newestRunId", () => {
  it("takes the newest run with cadence, the first of a day", () => {
    expect(
      newestRunId([
        run({ id: "a", date: "2026-02-01" }),
        run({ id: "b", date: "2026-02-08", averageCadence: 0 }),
        run({ id: "c", date: "2026-02-07" }),
        run({ id: "d", date: "2026-02-07" }),
      ]),
    ).toBe("c");
    expect(newestRunId([])).toBeNull();
  });
});

describe("leftOutText", () => {
  const counts = { excludedNoCadence: 2, excludedShort: 1, noPaceCount: 1 };

  it("names what is not on the chart, and the pace-less runs by pace only", () => {
    expect(leftOutText(counts, "trend")).toBe(
      "Left out: 2 runs with no cadence, 1 run under 1 km.",
    );
    expect(leftOutText(counts, "pace")).toBe(
      "Left out: 2 runs with no cadence, 1 run under 1 km, 1 run with no pace.",
    );
  });

  it("is silent when nothing is left out, or the feed does not say", () => {
    expect(leftOutText({}, "pace")).toBeNull();
    expect(leftOutText({ excludedNoCadence: 0 }, "trend")).toBeNull();
  });
});

describe("emptyText", () => {
  it("gives the reason that the feed has", () => {
    expect(emptyText({ days: 42, activities: [], excludedNoCadence: 12 })).toBe(
      "Nothing to show from the last 6 weeks. Left out: 12 runs with no cadence. Cadence needs a watch or a foot pod that records it.",
    );
    expect(emptyText({ days: 30, activities: [], excludedShort: 1 })).toBe(
      "No runs with cadence in the last 30 days. Left out: 1 run under 1 km.",
    );
    expect(emptyText({ days: 42, activities: [] })).toBe(
      "No runs with cadence in the last 6 weeks.",
    );
  });
});

describe("zoneSourceText", () => {
  it.each([
    ["athlete", "your Run pace zones"],
    ["default", "fixed zones: no threshold pace in your Run settings"],
    ["unavailable", "fixed zones: your Run settings could not be read"],
    [undefined, "fixed zones"],
  ] as const)("says whose zones they are for %s", (source, text) => {
    expect(zoneSourceText(source)).toBe(text);
  });
});

describe("paceAxis", () => {
  it.each([
    [
      [5.2, 5.6],
      [5, 5.25, 5.5, 5.75],
    ],
    [
      [4, 6],
      [4, 4.5, 5, 5.5, 6],
    ],
    [
      [3.9, 6.5],
      [3, 4, 5, 6, 7],
    ],
    [[5], [5, 5.25]],
    [
      [4, 30],
      [0, 5, 10, 15, 20, 25, 30],
    ],
  ])("holds %j on round paces", (paces, ticks) => {
    expect(paceAxis(paces)).toEqual({
      domain: [ticks[0], ticks.at(-1)],
      ticks,
    });
  });
});

describe("trendTickLabel", () => {
  it("adds the year when the window is near one long", () => {
    const start = dayTimestamp("2025-04-01");
    const end = (days: number) => start + days * 24 * 60 * 60 * 1000;
    expect(trendTickLabel(start, [start, end(42)])).toBe("1 Apr");
    expect(trendTickLabel(start, [start, end(364)])).toBe("1 Apr 2025");
  });
});

describe("dayTimestamp", () => {
  it("reads the leading YYYY-MM-DD as a UTC day", () => {
    expect(dayTimestamp("2026-01-11")).toBe(Date.UTC(2026, 0, 11));
    expect(dayTimestamp("2026-01-11T07:30:00")).toBe(Date.UTC(2026, 0, 11));
  });

  it("puts a gap of three weeks three weeks apart", () => {
    const day = 24 * 60 * 60 * 1000;
    expect(dayTimestamp("2026-02-01") - dayTimestamp("2026-01-11")).toBe(
      21 * day,
    );
  });
});

describe("trendTimeAxis", () => {
  const day = 24 * 60 * 60 * 1000;
  const start = dayTimestamp("2026-01-01");
  const label = (ts: number) =>
    formatShortDate(new Date(ts).toISOString().slice(0, 10));

  it("widens a one-day span by a day each side with a single tick on it", () => {
    expect(trendTimeAxis([start])).toEqual({
      domain: [start - day, start + day],
      ticks: [start],
    });
    expect(trendTimeAxis([start, start])).toEqual({
      domain: [start - day, start + day],
      ticks: [start],
    });
  });

  it.each([
    [1, [0, 1]],
    [2, [0, 1, 2]],
    [3, [0, 1, 2, 3]],
    [21, [0, 6, 12, 18]],
    [84, [0, 21, 42, 63, 84]],
  ])(
    "ticks whole days, at most five, across a %i-day span",
    (span, offsets) => {
      const end = start + span * day;
      const axis = trendTimeAxis([start, start + day, end]);

      expect(axis.domain).toEqual([start, end]);
      expect(axis.ticks).toEqual(offsets.map((d) => start + d * day));
    },
  );

  it.each([0, 1, 2, 3, 21, 84])(
    "puts every tick of a %i-day span on its own UTC day",
    (span) => {
      const { ticks = [] } = trendTimeAxis([start, start + span * day]);

      expect(ticks.length).toBeGreaterThan(0);
      for (const tick of ticks) expect(tick % day).toBe(0);
      expect(new Set(ticks.map(label)).size).toBe(ticks.length);
    },
  );
});

describe("assignOverlayColors", () => {
  it("colours runs by selection order, independent of what has loaded", () => {
    const colors = assignOverlayColors(["i3", "i1", "i2"]);
    expect([...colors.entries()]).toEqual([
      ["i3", COMPARISON_COLORS[0]],
      ["i1", COMPARISON_COLORS[1]],
      ["i2", COMPARISON_COLORS[2]],
    ]);
  });

  it("wraps past the end of the palette", () => {
    const ids = COMPARISON_COLORS.map((_, i) => `r${i}`).concat("extra");
    expect(assignOverlayColors(ids).get("extra")).toBe(COMPARISON_COLORS[0]);
  });
});

describe("overlayRunLabel", () => {
  const a = { id: "i10004", name: "Long Run", date: "2026-01-11" };
  const b = { id: "i10009", name: "Long Run", date: "2026-01-25" };
  const c = { id: "i10003", name: "Tempo", date: "2026-01-09" };

  it("adds the date only when another selected run shares the name", () => {
    expect(overlayRunLabel(a, [a, b, c])).toBe(
      `Long Run · ${formatShortDate("2026-01-11", "full")}`,
    );
    expect(overlayRunLabel(c, [a, b, c])).toBe("Tempo");
    expect(overlayRunLabel(a, [a, c])).toBe("Long Run");
  });
});

describe("overlayRunStatus", () => {
  const state = (over: Partial<RunStreamState> = {}): RunStreamState => ({
    run: run({}),
    points: [{ distance: 0, time: 0, cadence: 170 }],
    loading: false,
    error: null,
    progress: null,
    ...over,
  });

  it("counts a run with no fetch yet as loading, as the overlay does", () => {
    expect(overlayRunStatus(undefined, false)).toBe("loading");
  });

  it("reads each fetch state", () => {
    expect(
      overlayRunStatus(state({ points: null, loading: true }), false),
    ).toBe("loading");
    expect(
      overlayRunStatus(state({ points: null, error: "Error: boom" }), false),
    ).toBe("failed");
    expect(
      overlayRunStatus(state({ points: [], noStreams: true }), false),
    ).toBe("noStreams");
    expect(overlayRunStatus(state(), false)).toBe("drawn");
  });

  it("calls a loaded run hidden only while the legend hides it", () => {
    expect(overlayRunStatus(state(), true)).toBe("hidden");
    // Hiding cannot make a run that is not drawn look drawn, or hidden.
    expect(overlayRunStatus(state({ points: null, loading: true }), true)).toBe(
      "loading",
    );
    expect(overlayRunStatus(state({ points: [], noStreams: true }), true)).toBe(
      "noStreams",
    );
  });
});

describe("runsByDay", () => {
  it("groups runs on one calendar day, in the order given", () => {
    const morning = run({ id: "a", date: "2026-01-11" });
    const evening = run({ id: "b", date: "2026-01-11" });
    const next = run({ id: "c", date: "2026-01-12" });

    const byDay = runsByDay([morning, next, evening]);

    expect(byDay.get(dayTimestamp("2026-01-11"))).toEqual([morning, evening]);
    expect(byDay.get(dayTimestamp("2026-01-12"))).toEqual([next]);
    expect(byDay.size).toBe(2);
  });
});

describe("shortZoneLabel", () => {
  it("shortens intervals.icu's zone names and leaves other names", () => {
    expect(shortZoneLabel("Zone 5a")).toBe("Z5a");
    expect(shortZoneLabel("Zone 1")).toBe("Z1");
    expect(shortZoneLabel("Tempo")).toBe("Tempo");
  });
});
