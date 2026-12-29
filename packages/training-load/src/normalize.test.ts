import { describe, expect, it } from "vitest";
import {
  mockMissingLoadData,
  mockOldTrainingLoadData,
  mockPastTrainingLoadData,
  mockTrainingLoadData,
} from "./__fixtures__/weeks";
import {
  askAboutWeek,
  buildDataArgs,
  buildLoadBreakdown,
  buildLoadRows,
  buildLoadSubtitle,
  buildStats,
  cardNotices,
  countWarningWeeks,
  describeIntensity,
  describeLoadSource,
  describeWindowIntensity,
  formatCurrentFitness,
  formatKmTotal,
  isPastWindow,
  loadTypes,
  longestRun,
  partialWeekWord,
} from "./normalize";
import { type TrainingLoadData, type WeekSummary } from "./types";

describe("formatKmTotal", () => {
  it("has one decimal, and none for a week off", () => {
    expect(formatKmTotal(42.26)).toBe("42.3");
    expect(formatKmTotal(40)).toBe("40.0");
    expect(formatKmTotal(0)).toBe("0");
  });
});

describe("buildDataArgs", () => {
  it("asks the data tool for the scope the view tool was called with", () => {
    expect(buildDataArgs({ days: 56, runOnly: true })).toEqual({
      days: 56,
      runOnly: true,
    });
    expect(buildDataArgs({ days: 56, runOnly: false })).toEqual({
      days: 56,
      runOnly: false,
    });
  });

  it("defaults to 84 days of whole-body load, as the view tool does", () => {
    expect(buildDataArgs({})).toEqual({ days: 84, runOnly: false });
  });

  it("carries newest, so the data tool reads the same past window (#80)", () => {
    expect(buildDataArgs({ newest: "2026-04-12" })).toEqual({
      days: 84,
      runOnly: false,
      newest: "2026-04-12",
    });
    // No key at all without one: the data tool then ends the window today.
    expect(buildDataArgs({ days: 28 })).not.toHaveProperty("newest");
  });
});

describe("isPastWindow", () => {
  it("is true only when the payload says the window ends before today", () => {
    expect(isPastWindow({ endsToday: false })).toBe(true);
    expect(isPastWindow({ endsToday: true })).toBe(false);
    // Older payloads carry no endsToday: they ended today.
    expect(isPastWindow({})).toBe(false);
  });
});

describe("partialWeekWord", () => {
  it("calls the partial week in progress unless the window is past", () => {
    expect(partialWeekWord({ endsToday: true })).toBe("in progress");
    expect(partialWeekWord({})).toBe("in progress");
    expect(partialWeekWord({ endsToday: false })).toBe("partial");
  });
});

describe("buildStats", () => {
  const read = (data: TrainingLoadData) =>
    buildStats(data).map(({ label, value, unit }) => [label, value, unit]);

  it("gives this week, the average week, the longest run and the easy share", () => {
    expect(read(mockTrainingLoadData)).toEqual([
      ["Week so far", "14.6", "km"],
      ["Average", "30.7", "km"],
      ["Longest run", "21.10", "km"],
      [
        "Easy time",
        `${Math.round(mockTrainingLoadData.totals.intensity!.easyPct)}%`,
        undefined,
      ],
    ]);
  });

  it("names the week for what it is: whole, or the last of a past window", () => {
    const whole = {
      ...mockTrainingLoadData,
      weeks: mockTrainingLoadData.weeks.slice(0, -1),
    };
    expect(buildStats(whole)[0]!.label).toBe("This week");
    expect(buildStats(mockPastTrainingLoadData)[0]!.label).toBe("Final week");
  });

  it("leaves out what is not known, never a dash or a false 0%", () => {
    expect(
      read({
        ...mockTrainingLoadData,
        weeklyAverage: null,
        weeks: mockTrainingLoadData.weeks.slice(4, 5),
        totals: { ...mockTrainingLoadData.totals, intensity: null },
      }),
    ).toEqual([["This week", "0", "km"]]);
    expect(read({ ...mockTrainingLoadData, weeks: [] })).not.toContainEqual(
      expect.arrayContaining(["Week so far"]),
    );
  });

  it("gives no average distance when no week has a run, only the load has one", () => {
    const labels = read({
      ...mockTrainingLoadData,
      weeklyAverage: { weeks: 0, distanceKm: 0, runs: 0, load: 400 },
    }).map(([label]) => label);
    expect(labels).not.toContain("Average");
  });

  it("does not average the weeks itself for an older feed", () => {
    expect(read(mockOldTrainingLoadData).map(([label]) => label)).toEqual([
      "Week so far",
      "Longest run",
      "Easy time",
    ]);
  });
});

describe("cardNotices", () => {
  it("shows the feed's notices", () => {
    expect(cardNotices(mockMissingLoadData)).toEqual(
      mockMissingLoadData.notices,
    );
    expect(cardNotices(mockTrainingLoadData)).toEqual([]);
  });

  it("falls back to an older feed's warning, with the date of a card", () => {
    const [notice, ...rest] = cardNotices(mockOldTrainingLoadData);
    expect(rest).toEqual([]);
    expect(notice?.text).toContain('18 Jun "Lunch ride"');
    expect(notice?.text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});

describe("askAboutWeek", () => {
  it("names the week, and the scope when it is not the default", () => {
    expect(askAboutWeek("2026-06-15", false)).toBe(
      "What training did I do in the week of 2026-06-15, and how does it compare with my usual week?",
    );
    expect(askAboutWeek("2026-06-15", true)).toMatch(/Count run load only\.$/);
  });
});

describe("describeIntensity", () => {
  it("gives easy, moderate and hard in that order", () => {
    expect(
      describeIntensity({ easyPct: 80, moderatePct: 15, hardPct: 5 }),
    ).toBe("80% easy, 15% moderate, 5% hard");
  });
});

describe("describeWindowIntensity", () => {
  const intensity = { easyPct: 80, moderatePct: 15, hardPct: 5 };

  it("words the window's split as the text tool does", () => {
    expect(describeWindowIntensity({ intensity, hrZoneRunsLeftOut: 0 })).toBe(
      "Run HR zones: 80% easy, 15% moderate, 5% hard.",
    );
  });

  it("counts the runs left out of the split", () => {
    expect(describeWindowIntensity({ intensity, hrZoneRunsLeftOut: 1 })).toBe(
      "Run HR zones: 80% easy, 15% moderate, 5% hard (1 run left out: no HR zone times, or a different zone count).",
    );
    expect(
      describeWindowIntensity({ intensity, hrZoneRunsLeftOut: 4 }),
    ).toContain("(4 runs left out");
  });

  it("says no run has HR zone times rather than giving 0%", () => {
    expect(
      describeWindowIntensity({ intensity: null, hrZoneRunsLeftOut: 3 }),
    ).toBe("No run has HR zone times.");
  });
});

describe("longestRun", () => {
  const week = (weekStarting: string, km: number | null): WeekSummary => ({
    ...mockTrainingLoadData.weeks[0]!,
    weekStarting,
    longRun: km === null ? null : { km, id: `i${km}`, pct: 30 },
  });

  it("picks the longest of the weeks' long runs", () => {
    expect(
      longestRun([
        week("2026-06-01", 12),
        week("2026-06-08", 21.1),
        week("2026-06-15", null),
      ]),
    ).toEqual({
      weekStarting: "2026-06-08",
      longRun: { km: 21.1, id: "i21.1", pct: 30 },
    });
  });

  it("keeps the earliest week on a tie", () => {
    expect(
      longestRun([week("2026-06-01", 15), week("2026-06-08", 15)])
        ?.weekStarting,
    ).toBe("2026-06-01");
  });

  it("is null when no week has a long run", () => {
    expect(longestRun([week("2026-06-01", null)])).toBeNull();
    expect(longestRun([])).toBeNull();
  });

  it("finds the spike week's 21.1 km in the fixture", () => {
    expect(longestRun(mockTrainingLoadData.weeks)?.weekStarting).toBe(
      "2026-05-25",
    );
  });
});

describe("describeLoadSource", () => {
  it("names the types that have load", () => {
    expect(
      describeLoadSource({
        runOnly: false,
        activityTypesIncluded: ["Run", "Ride"],
      }),
    ).toBe(
      "Load is the training load of intervals.icu, from these activity types: Run, Ride.",
    );
  });

  it("leaves the list out when no activity carried load", () => {
    expect(
      describeLoadSource({ runOnly: false, activityTypesIncluded: [] }),
    ).toBe("Load is the training load of intervals.icu.");
  });
});

describe("formatCurrentFitness", () => {
  it("prints CTL, ATL and signed TSB with the source", () => {
    expect(
      formatCurrentFitness(
        { date: "2026-10-05", ctl: 52, atl: 61, tsb: -9 },
        "intervals.icu",
      ),
    ).toBe("CTL 52, ATL 61, TSB -9 (from intervals.icu)");
    expect(
      formatCurrentFitness(
        { date: "2026-10-05", ctl: 41, atl: 37.5, tsb: 3.5 },
        "computed",
      ),
    ).toBe("CTL 41, ATL 37.5, TSB +3.5 (computed locally)");
  });
});

describe("buildLoadRows", () => {
  const complete: WeekSummary = {
    weekStarting: "2026-06-01",
    runs: 3,
    distanceKm: 30,
    timeHours: 3,
    elevationM: 100,
    trendKm: 30,
    warning: true,
    warningReasons: ["spike"],
    load: 240,
    loadByType: { Run: 240 },
    intensity: null,
    longRun: null,
  };
  const partial: WeekSummary = {
    ...complete,
    weekStarting: "2026-06-08",
    distanceKm: 6,
    trendKm: null,
    inProgress: true,
    warning: false,
    warningReasons: [],
    load: 50,
    loadByType: { Run: 50 },
  };

  it("labels the week with its Monday, and marks only the week in progress", () => {
    const rows = buildLoadRows([complete, partial]);
    expect(rows.map((r) => [r.weekLabel, r.partialLabel])).toEqual([
      ["1 Jun", null],
      ["8 Jun", "in progress"],
    ]);
  });

  it("labels a past window's last week partial, not in progress (#80)", () => {
    const rows = buildLoadRows([complete, partial], false);
    expect(rows.map((r) => r.partialLabel)).toEqual([null, "partial"]);
  });

  it("keeps the week's own fields for the panel", () => {
    const [row] = buildLoadRows([complete]);
    expect(row).toMatchObject({
      warning: true,
      warningReasons: ["spike"],
      loadByType: { Run: 240 },
      distanceKm: 30,
    });
  });
});

describe("loadTypes", () => {
  it("lists each type of the weeks once, the runs first", () => {
    expect(
      loadTypes([
        { loadByType: { Ride: 60, Run: 210 } },
        { loadByType: {} },
        { loadByType: { TrailRun: 90, Swim: 20, Ride: 40 } },
      ]),
    ).toEqual(["Run", "TrailRun", "Ride", "Swim"]);
  });
});

describe("buildLoadBreakdown", () => {
  it("lists the load by type, largest first", () => {
    expect(
      buildLoadBreakdown({ loadByType: { Run: 120, Ride: 200, Swim: 45 } }),
    ).toEqual([
      { type: "Ride", load: 200 },
      { type: "Run", load: 120 },
      { type: "Swim", load: 45 },
    ]);
  });

  it("orders equal loads by type so the list does not shuffle", () => {
    expect(buildLoadBreakdown({ loadByType: { Run: 50, Ride: 50 } })).toEqual([
      { type: "Ride", load: 50 },
      { type: "Run", load: 50 },
    ]);
  });

  it("names one type only when it is not a run", () => {
    expect(buildLoadBreakdown({ loadByType: { Ride: 150 } })).toEqual([
      { type: "Ride", load: 150 },
    ]);
    expect(buildLoadBreakdown({ loadByType: { TrailRun: 150 } })).toEqual([]);
  });

  it("is empty for a week with no load or no breakdown", () => {
    expect(buildLoadBreakdown({ loadByType: {} })).toEqual([]);
    expect(buildLoadBreakdown({})).toEqual([]);
  });
});

describe("countWarningWeeks", () => {
  const week = (warning: boolean): WeekSummary => ({
    weekStarting: "2026-06-01",
    runs: 1,
    distanceKm: 10,
    timeHours: 1,
    elevationM: 50,
    trendKm: 10,
    warning,
    warningReasons: warning ? ["reason"] : [],
    load: 60,
    loadByType: { Run: 60 },
    intensity: null,
    longRun: null,
  });

  it("counts only flagged weeks", () => {
    expect(countWarningWeeks([week(true), week(false), week(true)])).toBe(2);
  });
});

describe("buildLoadSubtitle", () => {
  it("gives the weeks charted, their last day and the totals", () => {
    expect(buildLoadSubtitle(mockTrainingLoadData)).toBe(
      "13 weeks to 24 Jun · 49 runs · 382.6 km",
    );
  });

  it("uses the singular", () => {
    expect(
      buildLoadSubtitle({
        ...mockTrainingLoadData,
        weeks: mockTrainingLoadData.weeks.slice(-1),
        totals: { ...mockTrainingLoadData.totals, runs: 1, distanceKm: 8 },
      }),
    ).toBe("1 week to 24 Jun · 1 run · 8.0 km");
  });

  it("falls back to the requested window when no weeks came back", () => {
    expect(
      buildLoadSubtitle({ ...mockTrainingLoadData, days: 84, weeks: [] }),
    ).toBe("Last 84 days");
  });

  it("leaves the last day out when the payload has none", () => {
    expect(
      buildLoadSubtitle({ ...mockTrainingLoadData, endDate: undefined }),
    ).toBe("13 weeks · 49 runs · 382.6 km");
  });

  it("ends a past window on its last day, year included", () => {
    expect(buildLoadSubtitle(mockPastTrainingLoadData)).toBe(
      "13 weeks to 24 Jun 2026 · 49 runs · 382.6 km",
    );
  });

  it("names a past window's last day when no weeks came back", () => {
    expect(
      buildLoadSubtitle({ ...mockPastTrainingLoadData, days: 87, weeks: [] }),
    ).toBe("87 days to 24 Jun 2026");
  });
});
