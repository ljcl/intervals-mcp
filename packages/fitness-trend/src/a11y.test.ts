import { describe, expect, it } from "vitest";
import {
  mockCalendarProjectionData,
  mockEmptyCalendarData,
  mockFitnessTrendData,
  mockFreshData,
  mockPastFitnessTrendData,
  mockPercentData,
  mockPlanThenLoadsData,
  mockPlanThenRestData,
  mockRestProjectionData,
} from "./__fixtures__/trend";
import { buildTrendA11y } from "./a11y";

describe("buildTrendA11y", () => {
  it("says where the calendar plan hands over to the planned loads (#618)", () => {
    expect(buildTrendA11y(mockPlanThenLoadsData).desc).toContain(
      "the calendar plan to 3 Jul 2026, at form -9, then the planned loads, reaching form +11",
    );
  });

  it("names the window, today's values, and the shaded periods", () => {
    const { title, desc } = buildTrendA11y(mockFitnessTrendData);
    const current = mockFitnessTrendData.current!;

    expect(title).toBe("Fitness, fatigue, and form");
    expect(desc).toContain("90 days from 31 Mar 2026 to 28 Jun 2026.");
    expect(desc).toContain(`Fitness (CTL) ${current.ctl}`);
    expect(desc).toContain(`form (TSB) -${Math.abs(current.tsb)}`);
    expect(desc).toContain(
      `${mockFitnessTrendData.bands.length} shaded periods`,
    );
    expect(desc).toContain("deep fatigue from");
  });

  it("describes the taper continuation and where it lands", () => {
    const desc = buildTrendA11y(mockFitnessTrendData).desc;
    const taper = mockFitnessTrendData.taper!;
    expect(desc).toContain(`dashed ${taper.days.length}-day taper plan`);
    expect(desc).toContain("landing on form +12");
  });

  it("calls a rest projection what it is", () => {
    const desc = buildTrendA11y(mockRestProjectionData).desc;
    expect(desc).toContain("rest projection");
    expect(desc).not.toContain("taper plan");
  });

  it("names the calendar plan when that is the projection's source", () => {
    const desc = buildTrendA11y(mockCalendarProjectionData).desc;
    expect(desc).toContain("calendar plan projection");
    expect(desc).not.toContain("rest projection");
  });

  it("narrates the days after the last planned workout as rest (#579)", () => {
    const desc = buildTrendA11y(mockPlanThenRestData).desc;
    expect(desc).toContain(
      "the calendar plan to 3 Jul 2026, at form -9, then rest, reaching form +22.6",
    );
  });

  it("narrates the planned day that ends a rest gap", () => {
    const { desc } = buildTrendA11y({
      ...mockPlanThenRestData,
      calendarPlanEnd: {
        date: "2026-07-03",
        certain: true,
        nextDate: "2026-07-12",
      },
    });
    expect(desc).toContain("then rest until 12 Jul 2026, reaching form");
  });

  it("narrates an empty calendar as rest", () => {
    const desc = buildTrendA11y(mockEmptyCalendarData).desc;
    expect(desc).toContain("rest projection");
    expect(desc).not.toContain("calendar plan");
  });

  it("reports the direction of the last week of fitness", () => {
    expect(buildTrendA11y(mockFitnessTrendData).desc).toMatch(
      /Fitness (rose|fell|held level)/,
    );
  });

  it("skips the direction clause when the server has no 7-day change", () => {
    const desc = buildTrendA11y({
      ...mockFitnessTrendData,
      series: mockFitnessTrendData.series.slice(-3),
      ctl7dDelta: null,
    }).desc;
    expect(desc).not.toContain("over the last 7 days");
  });

  it("narrates the server's 7-day change, not one counted back by rows", () => {
    // Two days missing from the last week: 7 rows back is 9 calendar days
    // back. The server's date-keyed change is the one to narrate.
    const series = mockFitnessTrendData.series.filter(
      (day) => day.date !== "2026-06-24" && day.date !== "2026-06-25",
    );
    const desc = buildTrendA11y({
      ...mockFitnessTrendData,
      series,
      ctl7dDelta: 2.5,
    }).desc;
    expect(desc).toContain("Fitness rose 2.5 over the last 7 days.");
  });

  it("dates the 7-day change in a past window (#80)", () => {
    const desc = buildTrendA11y({
      ...mockPastFitnessTrendData,
      ctl7dDelta: 5.3,
    }).desc;
    expect(desc).toContain("Fitness rose 5.3 over the 7 days to 28 Jun 2026.");
    expect(desc).not.toContain("over the last 7 days");
  });

  it("says so when nothing is shaded", () => {
    const desc = buildTrendA11y({ ...mockFitnessTrendData, bands: [] }).desc;
    expect(desc).toContain("No periods are shaded");
  });

  it("drops hidden series and the hidden plan (ljcl/strava-mcp#328)", () => {
    const desc = buildTrendA11y(mockFitnessTrendData, {
      showCtl: false,
      showAtl: true,
      showTsb: false,
      showPlan: false,
    }).desc;
    expect(desc).not.toContain("Fitness (CTL)");
    expect(desc).not.toContain("form (TSB)");
    expect(desc).not.toContain("over the last 7 days");
    expect(desc).not.toContain("taper plan");
    expect(desc).toContain("Fatigue (ATL)");
  });

  it("narrates only the bands of the panels that are drawn", () => {
    const shown = {
      showCtl: true,
      showAtl: true,
      showTsb: true,
      showPlan: true,
    };
    const noForm = buildTrendA11y(mockFreshData, { ...shown, showTsb: false });
    expect(noForm.desc).toContain("2 shaded periods: steep ramp from");
    expect(noForm.desc).not.toContain("deep fatigue");
    expect(noForm.desc).not.toContain("fresh");
    const onlyForm = buildTrendA11y(mockFreshData, {
      ...shown,
      showCtl: false,
      showAtl: false,
    });
    expect(onlyForm.desc).toContain("4 shaded periods: deep fatigue from");
    expect(onlyForm.desc).toContain("fresh from 6 Jul 2026 to 12 Jul 2026");
    expect(onlyForm.desc).not.toContain("steep ramp");
  });

  it("narrates form in the unit that the card shows", () => {
    const { desc } = buildTrendA11y(mockPercentData);
    expect(desc).toContain("form (TSB) -47% of fitness on 28 Jun 2026");
    expect(desc).toContain("landing on form +29% of fitness");
  });

  it("degrades to a plain sentence with no days", () => {
    expect(buildTrendA11y({ ...mockFitnessTrendData, series: [] })).toEqual({
      title: "Fitness, fatigue, and form",
      desc: "No days to display.",
    });
  });
});
