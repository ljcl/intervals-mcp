import { describe, expect, it } from "vitest";
import {
  buildFitnessTrend,
  computeFlags,
  type FitnessTrendDay,
  type FitnessTrendLoadDay,
  type FitnessTrendOptions,
  trendBands,
} from "./fitnessTrend";
import { mapFitnessTrendApp } from "./fitnessTrendApp";
import { type FitnessTrendLoadResult } from "./loadFitnessTrend";
import { addDays } from "./utils/localDate";

/** 90 days ending 2026-06-28, load 120 for the last three weeks, else zero. */
function block(): FitnessTrendLoadDay[] {
  const start = addDays("2026-06-28", -89);
  const activeFrom = addDays("2026-06-28", -20);
  return Array.from({ length: 90 }, (_, i) => {
    const date = addDays(start, i);
    const load = date >= activeFrom ? 120 : 0;
    return { date, ctlLoad: load, atlLoad: load };
  });
}

/** What the loader returns for `loads`, with the trend and bands it computes. */
function loaded(
  loads: FitnessTrendLoadDay[],
  options?: FitnessTrendOptions,
): FitnessTrendLoadResult {
  const { days: series, ...trend } = buildFitnessTrend(
    { days: loads },
    options,
  );
  return {
    ...trend,
    series,
    projection: trend.projection.map((day) => ({
      ...day,
      load_source: "calendar",
    })),
    bands: trendBands(series),
    flags: computeFlags(series),
    windowStart: "2026-03-31",
    endDate: "2026-06-28",
    endsToday: true,
    source: "intervals.icu",
    asOf: trend.current?.date ?? null,
    activityTypesIncluded: ["Run", "Ride"],
    activitiesIncluded: 21,
    activitiesMissingLoad: 2,
    warnings: ["A warning."],
    ctl7dDelta: 4.2,
    tsb7dDelta: -3.1,
    formDisplay: "absolute",
    tsbPositiveSource: "calendar",
    plannedLoadsAfter: "2026-07-05",
    plannedLoadsAfterCertain: true,
    calendarPlanEnd: {
      date: "2026-07-05",
      certain: true,
      nextDate: null,
      laterRest: [],
    },
    restPositiveDate: "2026-07-08",
    projectionSource: "intervals.icu calendar",
  };
}

const REQUEST = { days: 90, runOnly: false };

describe("mapFitnessTrendApp", () => {
  it("carries the series, projection, and meta through unchanged", () => {
    const trend = loaded(block(), { projectDays: 14 });

    const data = mapFitnessTrendApp(trend, REQUEST);

    expect(data.days).toBe(90);
    // The days go over without form_percent, which the app does not read.
    const wire = ({ form_percent: _, ...day }: FitnessTrendDay) => day;
    expect(data.series).toEqual(trend.series.map(wire));
    expect(data.projection).toEqual(
      trend.projection.map(({ load_source: loadSource, ...day }) => ({
        ...wire(day),
        loadSource,
      })),
    );
    expect(data.current).toEqual(wire(trend.current!));
    expect(data.tsbPositiveDate).toBe(trend.tsbPositiveDate);
    expect(data.flags).toBe(trend.flags);
    expect(data.activitiesIncluded).toBe(21);
    expect(data.activitiesMissingLoad).toBe(2);
    expect(data.ctl7dDelta).toBe(4.2);
    expect(data.taper).toBeNull();
    expect(data.asOf).toBe(trend.current!.date);
    expect(data.source).toBe("intervals.icu");
    expect(data.endsToday).toBe(true);
    expect(data.runOnly).toBe(false);
    expect(data.activityTypesIncluded).toEqual(["Run", "Ride"]);
    expect(data.warnings).toEqual(["A warning."]);
    expect(data.projectionSource).toBe("intervals.icu calendar");
    expect(data.calendarPlanEnd).toEqual(trend.calendarPlanEnd);
    expect(data.restPositiveDate).toBe("2026-07-08");
    expect(data.plannedLoadsAfter).toBe("2026-07-05");
    expect(data.tsbPositiveSource).toBe("calendar");
  });

  it("carries endsToday false for a past window (#80)", () => {
    const data = mapFitnessTrendApp(
      { ...loaded(block()), endsToday: false },
      REQUEST,
    );

    expect(data.endsToday).toBe(false);
    expect(data.endDate).toBe("2026-06-28");
  });

  it("carries a null asOf when there is no current day", () => {
    const data = mapFitnessTrendApp(loaded([], { projectDays: 14 }), REQUEST);

    expect(data.current).toBeNull();
    expect(data.asOf).toBeNull();
    expect(data.source).toBe("intervals.icu");
  });

  it("renames the band fields to camelCase without losing any", () => {
    const trend = loaded(block());

    const data = mapFitnessTrendApp(trend, REQUEST);

    expect(data.bands).toHaveLength(trend.bands.length);
    expect(data.bands.length).toBeGreaterThan(0);
    for (const [i, band] of data.bands.entries()) {
      const source = trend.bands[i]!;
      expect(band).toEqual({
        kind: source.kind,
        startDate: source.start_date,
        endDate: source.end_date,
        days: source.days,
        reason: source.reason,
      });
    }
  });

  it("renames the taper plan and its weeks", () => {
    const trend = loaded(block(), {
      taper: { targetDate: "2026-07-19", targetTsb: 10 },
    });

    const taper = mapFitnessTrendApp(trend, REQUEST).taper!;
    const source = trend.taper!;

    expect(taper.targetDate).toBe(source.target_date);
    expect(taper.targetTsb).toBe(source.target_tsb);
    expect(taper.achievedTsb).toBe(source.achieved_tsb);
    expect(taper.feasible).toBe(source.feasible);
    expect(taper.note).toBe(source.note);
    expect(taper.totalLoad).toBe(source.total_load);
    expect(taper.recentDailyLoad).toBe(source.recent_daily_load);
    expect(taper.days).toEqual(
      source.days.map(({ form_percent: _, ...day }) => day),
    );
    expect(taper.weeks).toHaveLength(3);
    expect(taper.weeks[0]).toEqual({
      week: source.weeks[0]!.week,
      startDate: source.weeks[0]!.start_date,
      endDate: source.weeks[0]!.end_date,
      days: source.weeks[0]!.days,
      dailyLoad: source.weeks[0]!.daily_load,
      weekLoad: source.weeks[0]!.week_load,
      pctOfRecent: source.weeks[0]!.pct_of_recent,
    });
  });

  it("leaves no snake_case key in the payload the app parses", () => {
    const trend = loaded(block(), {
      projectDays: 7,
      taper: { targetDate: "2026-07-12", targetTsb: 5 },
    });

    const json = JSON.stringify(mapFitnessTrendApp(trend, REQUEST));
    for (const key of json.match(/"[a-z_]+":/g) ?? []) {
      expect(key, `${key} should be camelCase`).not.toContain("_");
    }
  });
});
