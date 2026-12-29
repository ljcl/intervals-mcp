import { describe, expect, it } from "vitest";
import {
  mockCalendarProjectionData,
  mockEmptyCalendarData,
  mockFitnessTrendData,
  mockPastFitnessTrendData,
  mockPercentData,
  mockPlanThenLoadsData,
  mockPlanThenRestData,
  mockRestProjectionData,
  mockRunOnlyFitnessTrendData,
} from "./__fixtures__/trend";
import { buildFitnessTrendContextSummary } from "./contextSummary";

describe("buildFitnessTrendContextSummary", () => {
  it("says which part of the projection form turns positive in (#618)", () => {
    const summary = (source: "calendar" | "plannedLoads" | "rest") =>
      buildFitnessTrendContextSummary({
        ...mockPlanThenLoadsData,
        tsbPositiveSource: source,
      })!;
    expect(summary("plannedLoads")).toContain(
      "Calendar plan projection to 2026-07-03, at form -9, then the planned loads (an estimate) to 2026-07-12; form turns positive on 2026-07-07, in the planned loads part.",
    );
    expect(summary("calendar")).toContain("2026-07-07, in the calendar plan.");
    expect(summary("rest")).toContain("by resting after the last planned load");
  });

  it("states the window, today's values, and the plan", () => {
    const summary = buildFitnessTrendContextSummary(mockFitnessTrendData)!;
    const current = mockFitnessTrendData.current!;
    const taper = mockFitnessTrendData.taper!;

    expect(summary).toContain("Fitness trend, last 90 days.");
    expect(summary).toContain(`On ${current.date}:`);
    expect(summary).toContain(`fitness (CTL) ${current.ctl}`);
    expect(summary).toContain(`Taper plan of ${taper.weeks.length} weeks`);
    expect(summary).toContain(`to ${taper.targetDate}`);
    expect(summary).toContain("landing on +12");
  });

  it("names a past window's last day and carries its note (#80)", () => {
    const summary = buildFitnessTrendContextSummary(mockPastFitnessTrendData)!;

    expect(summary).toContain("Fitness trend, 90 days to 2026-06-28.");
    expect(summary).not.toContain("last 90 days");
    expect(summary).not.toContain("Rest projection");
    expect(summary).not.toContain("Taper plan");
    expect(summary).toContain(
      `Notes: ${mockPastFitnessTrendData.warnings![0]}`,
    );
  });

  it("gives form in the card's unit too when that is a percentage", () => {
    expect(buildFitnessTrendContextSummary(mockPercentData)).toContain(
      "form (TSB) -22.4 (-47% of fitness, as the card shows it).",
    );
  });

  it("gives every projected form in both units, and the target in points", () => {
    const summary = buildFitnessTrendContextSummary(mockPercentData)!;
    expect(summary).toContain(
      "targeting form +12 points and landing on +12 (+29% of fitness).",
    );

    const { taper, ...percent } = mockPercentData;
    const day = (date: string, tsb: number, formPercent: number | null) => ({
      ...mockPlanThenRestData.projection[0]!,
      date,
      tsb,
      formPercent,
    });
    const rest = buildFitnessTrendContextSummary({
      ...percent,
      taper: null,
      tsbPositiveDate: null,
      restPositiveDate: null,
      projectionSource: "calendar",
      calendarPlanEnd: { date: "2026-07-03", certain: true },
      projection: [day("2026-07-03", -9, -20), day("2026-07-04", -4.2, null)],
    })!;
    expect(rest).toContain("at form -9 (-20% of fitness), then rest");
    // A day with no fitness has no percentage.
    expect(rest).toContain("reaching form -4.2.");
  });

  it("passes the flags through so the model can talk about them", () => {
    const summary = buildFitnessTrendContextSummary(mockFitnessTrendData)!;
    expect(summary).toContain(mockFitnessTrendData.flags[0]!);
  });

  it("reports the rest projection and fresh date instead when untapered", () => {
    const summary = buildFitnessTrendContextSummary(mockRestProjectionData)!;
    expect(summary).toContain("Rest projection to");
    expect(summary).toContain(
      `form turns positive on ${mockRestProjectionData.tsbPositiveDate}`,
    );
    expect(summary).not.toContain("Taper plan");
  });

  it("names the calendar plan when that is the projection's source", () => {
    const summary = buildFitnessTrendContextSummary(
      mockCalendarProjectionData,
    )!;
    expect(summary).toContain("Calendar plan projection to");
    expect(summary).not.toContain("Rest projection");
  });

  it("separates form at the plan's end from the rest after it (#579)", () => {
    const summary = buildFitnessTrendContextSummary(mockPlanThenRestData)!;
    expect(summary).toContain(
      "Calendar plan projection to 2026-07-03, at form -9, then rest to 2026-07-12; form turns positive on 2026-07-05, only by resting.",
    );
  });

  it("says when the plan's end is only the last day with a load", () => {
    const summary = buildFitnessTrendContextSummary({
      ...mockPlanThenRestData,
      calendarPlanEnd: { date: "2026-07-03", certain: false },
    })!;
    expect(summary).toContain(
      "to 2026-07-03 (the last day with a load; the calendar could not be read), at form -9",
    );
  });

  it("names the planned day that ends a rest gap", () => {
    const summary = buildFitnessTrendContextSummary({
      ...mockPlanThenRestData,
      calendarPlanEnd: {
        date: "2026-07-03",
        certain: true,
        nextDate: "2026-07-12",
      },
    })!;
    expect(summary).toContain(
      "then rest until the next planned day, 2026-07-12; it ends on 2026-07-12",
    );
  });

  it("calls an empty calendar's projection rest", () => {
    const summary = buildFitnessTrendContextSummary(mockEmptyCalendarData)!;
    expect(summary).toContain(
      "Rest projection to 2026-07-12; form turns positive on 2026-07-02, only by resting.",
    );
    expect(summary).not.toContain("Calendar plan projection");
  });

  it("says form is already positive today, not that it turns positive", () => {
    const today = mockRestProjectionData.endDate!;
    const summary = buildFitnessTrendContextSummary({
      ...mockRestProjectionData,
      tsbPositiveDate: today,
    })!;
    expect(summary).toContain(`form is already positive today (${today})`);
    expect(summary).not.toContain("turns positive on");
  });

  it("names the landing form when rest never turns form positive", () => {
    const summary = buildFitnessTrendContextSummary({
      ...mockRestProjectionData,
      tsbPositiveDate: null,
    })!;
    expect(summary).toContain("reaching form");
  });

  it("carries an infeasible plan's note", () => {
    const summary = buildFitnessTrendContextSummary({
      ...mockFitnessTrendData,
      taper: {
        ...mockFitnessTrendData.taper!,
        feasible: false,
        note: "Even complete rest only reaches TSB +2.",
      },
    })!;
    expect(summary).toContain("Even complete rest only reaches TSB +2.");
  });

  it("mentions activities that contributed no load", () => {
    const summary = buildFitnessTrendContextSummary({
      ...mockFitnessTrendData,
      activitiesMissingLoad: 4,
    })!;
    expect(summary).toContain("4 of");
    expect(summary).toContain("no training load recorded");
  });

  it("says nothing without a current day", () => {
    expect(
      buildFitnessTrendContextSummary({
        ...mockFitnessTrendData,
        current: null,
      }),
    ).toBeNull();
  });

  it("notes the absence of flags", () => {
    const summary = buildFitnessTrendContextSummary({
      ...mockFitnessTrendData,
      flags: [],
    })!;
    expect(summary).toContain("No fatigue or ramp flags.");
  });

  it("passes warnings through so the model can talk about them", () => {
    const summary = buildFitnessTrendContextSummary({
      ...mockFitnessTrendData,
      warnings: [
        "plannedLoads is ignored: a targetDate taper plan is solved instead.",
      ],
    })!;
    expect(summary).toContain(
      "Notes: plannedLoads is ignored: a targetDate taper plan is solved instead.",
    );
  });

  it("says nothing about warnings when there are none", () => {
    const summary = buildFitnessTrendContextSummary({
      ...mockFitnessTrendData,
      warnings: [],
    })!;
    expect(summary).not.toContain("Notes:");
  });

  it("reports the series hidden, by the values set-scope accepts", () => {
    const summary = buildFitnessTrendContextSummary(mockFitnessTrendData, [
      "fatigue",
      "plan (taper plan)",
    ])!;
    expect(summary).toContain("Hidden series: fatigue, plan (taper plan).");
  });

  it("says nothing about hidden series when every series shows", () => {
    expect(buildFitnessTrendContextSummary(mockFitnessTrendData)).not.toContain(
      "Hidden series",
    );
    expect(
      buildFitnessTrendContextSummary(mockFitnessTrendData, []),
    ).not.toContain("Hidden series");
  });

  it("states the scope beside the hidden series", () => {
    const summary = buildFitnessTrendContextSummary(
      mockRunOnlyFitnessTrendData,
      ["form"],
    )!;
    expect(summary).toContain(
      "Scope: runs only, computed locally. Hidden series: form.",
    );
  });
});
