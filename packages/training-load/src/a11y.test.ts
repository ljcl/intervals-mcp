import { describe, expect, it } from "vitest";
import { buildLoadA11y } from "./a11y";
import { type TrainingLoadData, type WeekSummary } from "./types";

const week = (
  weekStarting: string,
  distanceKm: number,
  overrides: Partial<WeekSummary> = {},
): WeekSummary => ({
  weekStarting,
  runs: 3,
  distanceKm,
  timeHours: distanceKm / 10,
  elevationM: 100,
  trendKm: distanceKm,
  warning: false,
  warningReasons: [],
  load: distanceKm * 10,
  loadByType: { Run: distanceKm * 10 },
  intensity: null,
  longRun: null,
  ...overrides,
});

const data = (
  weeks: WeekSummary[],
  overrides: Partial<TrainingLoadData> = {},
): TrainingLoadData => ({
  days: 14,
  totals: {
    runs: weeks.length * 3,
    distanceKm: weeks.reduce((sum, w) => sum + w.distanceKm, 0),
    timeHours: 5,
    elevationM: 200,
    load: weeks.reduce((sum, w) => sum + w.load, 0),
    intensity: null,
    hrZoneRunsLeftOut: 0,
  },
  weeks,
  activityTypesIncluded: ["Run"],
  runOnly: false,
  current: { date: "2026-06-10", ctl: 52, atl: 61, tsb: -9 },
  source: "intervals.icu",
  ...overrides,
});

describe("buildLoadA11y", () => {
  it("handles no weeks", () => {
    expect(buildLoadA11y(data([]))).toEqual({
      title: "Weekly training volume and load",
      desc: "No runs to display.",
    });
  });

  it("narrates the period, distance range, trend line, load and fitness", () => {
    const a11y = buildLoadA11y(
      data([week("2026-06-01", 20), week("2026-06-08", 30)]),
    );
    expect(a11y.title).toBe("Weekly training volume and load");
    expect(a11y.desc).toBe(
      "2 weeks of running volume from 1 Jun 2026 to 8 Jun 2026. " +
        "Weekly distance ranges from 20 to 30 km; a line shows the 3-week rolling average. " +
        "A second panel has weekly training load, from 200 to 300. " +
        "Total training load 500, whole body (Run). " +
        "No run has HR zone times. " +
        "As of 10 Jun 2026: CTL 52, ATL 61, TSB -9 (from intervals.icu). " +
        "No weeks are flagged as a volume spike.",
    );
  });

  it("names the flagged weeks", () => {
    const a11y = buildLoadA11y(
      data([
        week("2026-06-01", 20),
        week("2026-06-08", 40, { warning: true, warningReasons: ["spike"] }),
      ]),
    );
    expect(a11y.desc).toContain(
      "1 week is highlighted as a volume spike: week of 8 Jun 2026.",
    );
  });

  it("says the last week is still in progress", () => {
    const a11y = buildLoadA11y(
      data([
        week("2026-06-01", 20),
        week("2026-06-08", 6, { inProgress: true, trendKm: null }),
      ]),
    );
    expect(a11y.desc).toContain(
      "The week of 8 Jun 2026 is still in progress, so its distance and load are only the days so far.",
    );
  });

  it("ranges the load over complete weeks and names the dashed bars of the week in progress", () => {
    // The partial week's few days of load would otherwise read as the low.
    const a11y = buildLoadA11y(
      data([
        week("2026-06-01", 20),
        week("2026-06-08", 30),
        week("2026-06-15", 2, { inProgress: true, trendKm: null }),
      ]),
    );
    expect(a11y.desc).toContain(
      "weekly training load, from 200 to 300 across complete weeks.",
    );
    expect(a11y.desc).toContain("Dashed bars mark the week in progress.");
  });

  it("calls a past window's last week partial, cut off at the window's end (#80)", () => {
    const a11y = buildLoadA11y(
      data(
        [
          week("2026-03-30", 20),
          week("2026-04-06", 6, { inProgress: true, trendKm: null }),
        ],
        { endDate: "2026-04-08", endsToday: false },
      ),
    );
    expect(a11y.desc).toContain(
      "The week of 6 Apr 2026 is partial: the window ends on 8 Apr 2026, so its distance and load count only the days up to then.",
    );
    expect(a11y.desc).toContain("Dashed bars mark the partial week.");
    expect(a11y.desc).not.toContain("in progress");
  });

  it("drops the trend clause when the trend line is hidden (ljcl/strava-mcp#328)", () => {
    const a11y = buildLoadA11y(
      data([week("2026-06-01", 20), week("2026-06-08", 30)]),
      { showTrend: false, showWarnings: true, showLoad: true },
    );
    expect(a11y.desc).toContain("Weekly distance ranges from 20 to 30 km.");
    expect(a11y.desc).not.toContain("rolling average");
  });

  it("drops the load clause, but keeps the total, when the load panel is hidden", () => {
    const a11y = buildLoadA11y(
      data([week("2026-06-01", 20), week("2026-06-08", 30)]),
      { showTrend: true, showWarnings: true, showLoad: false },
    );
    expect(a11y.desc).not.toContain("second panel");
    expect(a11y.desc).toContain("Total training load 500");
  });

  it("says nothing about volume spikes when warnings are hidden", () => {
    const a11y = buildLoadA11y(
      data([
        week("2026-06-01", 20),
        week("2026-06-08", 40, { warning: true, warningReasons: ["spike"] }),
      ]),
      { showTrend: true, showWarnings: false, showLoad: true },
    );
    expect(a11y.desc).not.toContain("volume spike");
  });

  it("names a run-only scope and where its fitness came from", () => {
    const a11y = buildLoadA11y(
      data([week("2026-06-01", 20)], {
        runOnly: true,
        current: { date: "2026-06-10", ctl: 41, atl: 37.5, tsb: 3.5 },
        source: "computed",
      }),
    );
    expect(a11y.desc).toContain("Total training load 200, runs only.");
    expect(a11y.desc).toContain(
      "As of 10 Jun 2026: CTL 41, ATL 37.5, TSB +3.5 (computed locally).",
    );
  });

  it("leaves the fitness sentence out when there is no current", () => {
    const a11y = buildLoadA11y(
      data([week("2026-06-01", 20)], { current: null }),
    );
    expect(a11y.desc).not.toContain("CTL");
  });

  it("narrates the window's HR split and its longest run", () => {
    const a11y = buildLoadA11y(
      data(
        [
          week("2026-06-01", 20, {
            longRun: { km: 9.5, id: "i1", pct: 47.5 },
          }),
          week("2026-06-08", 30, {
            longRun: { km: 14.2, id: "i2", pct: 47.3 },
          }),
        ],
        {
          totals: {
            ...data([]).totals,
            intensity: { easyPct: 80, moderatePct: 15, hardPct: 5 },
            hrZoneRunsLeftOut: 1,
          },
        },
      ),
    );
    expect(a11y.desc).toContain(
      "Run HR zones: 80% easy, 15% moderate, 5% hard (1 run left out: no HR zone times, or a different zone count).",
    );
    expect(a11y.desc).toContain(
      "The longest run is 14.2 km, in the week of 8 Jun 2026.",
    );
  });

  it("names the week open in the mobile panel", () => {
    const weeks = data([week("2026-06-08", 30)]);
    expect(buildLoadA11y(weeks, undefined, "2026-06-08").desc).toContain(
      "The week of 8 Jun 2026 is selected; its details are below the chart.",
    );
    expect(buildLoadA11y(weeks).desc).not.toContain("is selected");
  });
});
