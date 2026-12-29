import { describe, expect, it } from "vitest";
import {
  dailyData,
  emptyData,
  notSyncedData,
  sdnnNoSleepData,
  TODAY,
  weeklyData,
} from "./__fixtures__/wellness";
import {
  askAboutMessage,
  buildSubtitle,
  chartedSeries,
  localDate,
  newestRecorded,
  newestRecordNote,
  pointLabel,
  seriesSpecs,
  seriesStats,
  shortPointLabel,
  usualRangeView,
} from "./normalize";
import { type UsualRange } from "./types";

describe("chartedSeries", () => {
  it("charts all three series when each has a value", () => {
    expect(chartedSeries(dailyData).map((s) => s.label)).toEqual([
      "HRV (rMSSD)",
      "Resting HR",
      "Sleep",
    ]);
  });

  it("names SDNN and leaves out a series with no value", () => {
    expect(chartedSeries(sdnnNoSleepData).map((s) => s.label)).toEqual([
      "HRV (SDNN)",
      "Resting HR",
    ]);
  });

  it("charts nothing when no day has HRV, resting HR or sleep", () => {
    expect(chartedSeries(emptyData)).toEqual([]);
  });
});

describe("seriesStats", () => {
  it("skips gap days for count, range, first and last", () => {
    const stats = seriesStats(dailyData, "sleepHours")!;
    expect(stats.count).toBe(25);
    expect(stats.first.date).toBe("2026-10-01");
    expect(stats.last.date).toBe("2026-10-30");
    expect(stats.min).toBeLessThanOrEqual(stats.max);
  });

  it("is null for a series with no value", () => {
    expect(seriesStats(emptyData, "hrv")).toBeNull();
  });
});

describe("usualRangeView", () => {
  const [hrv, , sleep] = seriesSpecs(dailyData);

  it("gives the band and the wording for a measure with enough days", () => {
    const view = usualRangeView(dailyData, hrv!);
    expect(view?.band).toEqual({ low: 44.9, high: 52.3 });
    expect(view?.text).toContain("above your usual range 44.9 to 52.3 ms");
  });

  it("has no band under the minimum days, and nothing on a weekly chart", () => {
    expect(usualRangeView(dailyData, sleep!)?.band).toBeNull();
    expect(usualRangeView(weeklyData, hrv!)).toBeNull();
  });
});

describe("the heading of a panel", () => {
  const [hrv, restingHr, sleep] = seriesSpecs(dailyData);
  const heading = (over: Partial<UsualRange>) =>
    usualRangeView(
      {
        ...dailyData,
        baseline: {
          ...dailyData.baseline!,
          hrv: { ...dailyData.baseline!.hrv!, ...over },
        },
      },
      hrv!,
    )!.heading;

  it("gives the average, its side, then the range, with no day counts", () => {
    expect(heading({})).toEqual({
      average: "58.4 ms",
      status: "above usual",
      detail: "Usual 44.9 to 52.3 ms",
    });
    expect(usualRangeView(dailyData, restingHr!)!.heading).toEqual({
      average: "50.0 bpm",
      status: "within usual",
      detail: "Usual 48.9 to 52.7 bpm",
    });
  });

  it("keeps the shared wording of an average at the edge", () => {
    expect(heading({ avg7d: 52.3 }).status).toBe("just above usual");
  });

  it("counts the days when some of the 7 are missing", () => {
    expect(heading({ days7d: 5 }).detail).toBe(
      "Usual 44.9 to 52.3 ms · 5 of 7 days",
    );
  });

  it("says why there is no comparison", () => {
    expect(usualRangeView(dailyData, sleep!)!.heading).toEqual({
      average: "7.1 h",
      status: "no usual range yet",
      detail: "19 of 60 days have a value, 30 needed",
    });
    expect(heading({ avg7d: null, days7d: 3, status: null })).toEqual({
      average: null,
      status: "too few days to compare",
      detail: "Usual 44.9 to 52.3 ms · 3 of 7 days have a value, 4 needed",
    });
  });
});

describe("the day the card opens on", () => {
  it("is the newest one with a value", () => {
    expect(newestRecorded(dailyData)?.date).toBe("2026-10-30");
    expect(newestRecorded(notSyncedData)?.date).toBe("2026-10-29");
    expect(newestRecorded(emptyData)).toBeUndefined();
  });

  it("says that today has not synced only when that is so", () => {
    expect(newestRecordNote(dailyData, TODAY)).toBeNull();
    expect(newestRecordNote(notSyncedData, TODAY)).toBe(
      "Today has not synced yet.",
    );
    // A range that ended in the past, and one whose last two days are empty.
    expect(newestRecordNote(notSyncedData, "2026-12-01")).toBe(
      "No record after 29 Oct.",
    );
    const twoEmpty = {
      ...notSyncedData,
      points: notSyncedData.points.map((p, i, all) =>
        i === all.length - 2 ? { ...all.at(-1)!, date: p.date } : p,
      ),
    };
    expect(newestRecordNote(twoEmpty, TODAY)).toBe("No record after 28 Oct.");
  });

  it("names a week on a weekly chart", () => {
    const points = weeklyData.points.map((p, i, all) =>
      i === all.length - 1
        ? { ...p, hrv: null, restingHr: null, sleepHours: null }
        : p,
    );
    expect(newestRecordNote({ ...weeklyData, points }, TODAY)).toBe(
      "No record after the week of 26 Oct.",
    );
  });
});

describe("localDate", () => {
  it("is the calendar date where the device is", () => {
    expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});

describe("labels", () => {
  it("dates the readout with a year only when the range has two", () => {
    expect(shortPointLabel(dailyData, dailyData.points[0]!)).toBe("1 Oct");
    expect(shortPointLabel(weeklyData, weeklyData.points[0]!)).toBe(
      "Week of 11 May",
    );
    expect(
      shortPointLabel(
        { ...dailyData, oldest: "2025-12-20" },
        dailyData.points[0]!,
      ),
    ).toBe("1 Oct 2026");
  });

  it("subtitles a daily range and a weekly one", () => {
    expect(buildSubtitle(dailyData)).toBe("1 Oct to 30 Oct 2026");
    expect(buildSubtitle(weeklyData)).toBe(
      "11 May to 8 Nov 2026 · weekly averages",
    );
  });

  it("names the year on both ends when they differ", () => {
    expect(
      buildSubtitle({
        ...dailyData,
        oldest: "2025-12-20",
        newest: "2026-01-10",
      }),
    ).toBe("20 Dec 2025 to 10 Jan 2026");
  });

  it("labels a week with its day count", () => {
    expect(pointLabel(weeklyData, weeklyData.points[0]!)).toBe(
      "Week of 11 May 2026 (7 days)",
    );
    expect(pointLabel(dailyData, dailyData.points[0]!)).toBe("1 Oct 2026");
  });
});

describe("askAboutMessage", () => {
  it("names a day or a week", () => {
    expect(askAboutMessage("2026-10-05", false)).toContain("on 2026-10-05");
    expect(askAboutMessage("2026-10-05", true)).toContain(
      "in the week of 2026-10-05",
    );
  });
});
