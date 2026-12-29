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
    notices: [{ text: "A notice.", level: "info" }],
    about: ["A standing note."],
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
    // The days go over without the percentage: this athlete sees points.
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
    expect(data.notices).toEqual([{ text: "A notice.", level: "info" }]);
    expect(data.about).toEqual(["A standing note."]);
    expect(data.formUnit).toBe("points");
    expect(data.projectionSource).toBe("intervals.icu calendar");
    expect(data.calendarPlanEnd).toEqual(trend.calendarPlanEnd);
    expect(data.restPositiveDate).toBe("2026-07-08");
    expect(data.plannedLoadsAfter).toBe("2026-07-05");
    expect(data.tsbPositiveSource).toBe("calendar");
  });

  describe("the takeaway", () => {
    const of = (overrides: Partial<FitnessTrendLoadResult>) =>
      mapFitnessTrendApp(
        { ...loaded(block()), bands: [], ...overrides },
        REQUEST,
      ).takeaway;
    const today: FitnessTrendDay = {
      date: "2026-06-28",
      load: 50,
      ctl: 50,
      atl: 62.4,
      tsb: -12.4,
      form_percent: -24.8,
    };
    const yesterday = { ...today, date: "2026-06-27" };
    const band = (
      kind: "deep-fatigue" | "fresh" | "steep-ramp",
      end_date = today.date,
    ) => ({ kind, start_date: "2026-06-19", end_date, days: 10, reason: "" });

    it("states form and the change of fitness in 7 days", () => {
      expect(of({ current: today, ctl7dDelta: 2.1 })).toEqual({
        text: "Form is -12.4: fatigue above fitness. Fitness went up 2.1 in the last 7 days.",
        level: "info",
      });
      expect(of({ current: today, ctl7dDelta: -2.1 })?.text).toContain(
        "Fitness went down 2.1 in",
      );
      expect(of({ current: today, ctl7dDelta: 0 })?.text).toContain(
        "Fitness did not change in",
      );
      expect(of({ current: today, ctl7dDelta: null })?.text).toBe(
        "Form is -12.4: fatigue above fitness.",
      );
    });

    it("dates a past window, and a day that is not today", () => {
      const dated =
        "Form was -12.4 on 27 Jun: fatigue above fitness. Fitness went up 2.1 in the 7 days to 27 Jun.";
      expect(of({ current: yesterday, ctl7dDelta: 2.1 })?.text).toBe(dated);
      expect(
        of({
          current: yesterday,
          ctl7dDelta: 2.1,
          endDate: yesterday.date,
          endsToday: false,
        })?.text,
      ).toBe(dated);
      expect(dated.length).toBeLessThanOrEqual(120);
    });

    it("leads with the band the last day is in, the one for care first", () => {
      const deep = band("deep-fatigue");
      const ramp = band("steep-ramp");
      expect(
        of({ current: today, ctl7dDelta: 6.3, bands: [deep, ramp] }),
      ).toEqual({
        text: "Deep fatigue: form has been at or below -25 for the last 10 days.",
        level: "care",
      });
      expect(
        of({ current: today, ctl7dDelta: 6.3, bands: [band("fresh"), ramp] }),
      ).toEqual({
        text: "Steep ramp: fitness rose 6.3 in the last 7 days.",
        level: "care",
      });
      expect(
        of({
          current: { ...today, tsb: 16 },
          bands: [band("fresh")],
        }),
      ).toEqual({ text: "Form is +16, fresh since 19 Jun.", level: "info" });
    });

    it("does not date the start of a fresh run that fills the window", () => {
      const trend = loaded(block());
      expect(
        of({
          current: { ...today, tsb: 16 },
          bands: [{ ...band("fresh"), start_date: trend.series[0]!.date }],
        })?.text,
      ).toBe("Form is +16, fresh since 31 Mar or earlier.");
    });

    it("dates a band of a past window and leaves an ended one out", () => {
      const past = { current: today, endsToday: false, ctl7dDelta: 6.3 };
      expect(of({ ...past, bands: [band("deep-fatigue")] })?.text).toBe(
        "Deep fatigue: form was at or below -25 for the 10 days to 28 Jun.",
      );
      expect(of({ ...past, bands: [band("steep-ramp")] })?.text).toBe(
        "Steep ramp: fitness rose 6.3 in the 7 days to 28 Jun.",
      );
      expect(
        of({ current: today, bands: [band("deep-fatigue", "2026-06-20")] })
          ?.text,
      ).toMatch(/^Form is -12\.4/);
    });

    it("uses the percentage for an athlete who sees that", () => {
      const percent = { formDisplay: "percent", ctl7dDelta: null } as const;
      expect(of({ current: today, ...percent })?.text).toBe(
        "Form is -25%: fatigue above fitness.",
      );
      // The state is of the number shown, not of the -0.4% behind it.
      expect(
        of({
          current: {
            ...today,
            ctl: 50,
            atl: 50.2,
            tsb: -0.2,
            form_percent: -0.4,
          },
          ...percent,
        })?.text,
      ).toBe("Form is 0%: fitness and fatigue level.");
      // No fitness to be a percentage of.
      expect(
        of({ current: { ...today, ctl: 0, form_percent: null }, ...percent })
          ?.text,
      ).toBe("Form is -12.4: fatigue above fitness.");
    });

    it("is absent with no current day", () => {
      expect(of({ current: null })).toBeUndefined();
    });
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
