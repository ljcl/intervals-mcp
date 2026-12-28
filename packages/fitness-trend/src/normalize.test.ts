import { formatShortDate, formatSignedTsb } from "@intervals-mcp/data";
import { describe, expect, it } from "vitest";
import {
  mockCalendarProjectionData,
  mockEmptyCalendarData,
  mockFitnessTrendData,
  mockNoLoadData,
  mockPastFitnessTrendData,
  mockPlannedLoadsData,
  mockPlanThenLoadsData,
  mockPlanThenRestData,
  mockRestProjectionData,
} from "./__fixtures__/trend";
import { buildTrendA11y } from "./a11y";
import { buildFitnessTrendContextSummary } from "./contextSummary";
import {
  askAboutMessage,
  BAND_COLORS,
  BAND_LABELS,
  buildBaseArgs,
  buildChartRows,
  buildSummaryStats,
  buildTrendSubtitle,
  countBandKinds,
  finalRestAfter,
  formatTaperWeek,
  handoverDate,
  hasRecordedLoad,
  isPastWindow,
  isPlanned,
  loadsAfterDate,
  planDays,
  positivePart,
  projectionDayLabel,
  projectionLabel,
  restAfterDate,
  restAfterLoads,
  restUntilDate,
} from "./normalize";

describe("buildBaseArgs", () => {
  it("defaults to 90 days and a fortnight's projection, as the view tool does", () => {
    expect(buildBaseArgs({})).toEqual({ days: 90, projectDays: 14 });
  });

  it("carries the window, the projection and the taper target the host sent", () => {
    expect(
      buildBaseArgs({
        days: 120,
        projectDays: 7,
        targetDate: "2026-07-19",
        targetTsb: 0,
        runOnly: true,
      }),
    ).toEqual({
      days: 120,
      projectDays: 7,
      targetDate: "2026-07-19",
      // Zero is a target, not a missing one.
      targetTsb: 0,
    });
  });

  it("carries calendarPlan only when set, so the app refetches the same plan", () => {
    expect(buildBaseArgs({ calendarPlan: true })).toEqual({
      days: 90,
      projectDays: 14,
      calendarPlan: true,
    });
    expect(buildBaseArgs({ calendarPlan: false })).not.toHaveProperty(
      "calendarPlan",
    );
  });

  it("leaves the length out when plannedLoads say how far to go (#618)", () => {
    const plannedLoads = [{ date: "2026-07-20", load: 40 }];
    expect(buildBaseArgs({ calendarPlan: true, plannedLoads })).toEqual({
      days: 90,
      calendarPlan: true,
      plannedLoads,
    });
    expect(buildBaseArgs({ projectDays: 7, plannedLoads }).projectDays).toBe(7);
    expect(buildBaseArgs({ plannedLoads: [] })).toEqual({
      days: 90,
      projectDays: 14,
    });
  });

  it("carries newest, so both scopes chart the same past window (#80)", () => {
    expect(buildBaseArgs({ newest: "2026-04-12" })).toEqual({
      days: 90,
      newest: "2026-04-12",
      projectDays: 14,
    });
    expect(buildBaseArgs({ days: 30 })).not.toHaveProperty("newest");
  });
});

describe("planDays / isPlanned", () => {
  it("prefers the taper over the rest projection", () => {
    expect(planDays(mockFitnessTrendData)).toBe(
      mockFitnessTrendData.taper!.days,
    );
    expect(isPlanned(mockFitnessTrendData)).toBe(true);
  });

  it("falls back to the rest projection with no taper", () => {
    expect(planDays(mockRestProjectionData)).toBe(
      mockRestProjectionData.projection,
    );
    expect(isPlanned(mockRestProjectionData)).toBe(false);
  });

  it("falls back when a taper came back empty", () => {
    const data = {
      ...mockFitnessTrendData,
      taper: { ...mockFitnessTrendData.taper!, days: [], weeks: [] },
    };
    expect(planDays(data)).toBe(data.projection);
    expect(isPlanned(data)).toBe(false);
  });
});

describe("a calendar projection past the end of the plan (#579)", () => {
  it("names the plan up to its last day and rest after it", () => {
    expect(restAfterDate(mockPlanThenRestData)).toBe("2026-07-03");
    expect(projectionLabel(mockPlanThenRestData)).toBe(
      "Calendar plan, then rest",
    );
    expect(projectionDayLabel(mockPlanThenRestData, "2026-07-03")).toBe(
      "Calendar plan projection",
    );
    expect(projectionDayLabel(mockPlanThenRestData, "2026-07-04")).toBe(
      "Rest projection",
    );
  });

  it("ends the rest at a planned day later in the projection", () => {
    const gap = {
      ...mockPlanThenRestData,
      calendarPlanEnd: {
        date: "2026-07-03",
        certain: true,
        nextDate: "2026-07-12",
      },
    };
    expect(restUntilDate(gap)).toBe("2026-07-12");
    expect(projectionLabel(gap)).toBe("Calendar plan with a rest gap");
    expect(projectionDayLabel(gap, "2026-07-11")).toBe("Rest projection");
    expect(projectionDayLabel(gap, "2026-07-12")).toBe(
      "Calendar plan projection",
    );

    const again = {
      ...gap,
      calendarPlanEnd: {
        date: "2026-07-03",
        certain: true,
        nextDate: "2026-07-08",
        laterRest: [{ after: "2026-07-08", until: null }],
      },
    };
    expect(projectionDayLabel(again, "2026-07-08")).toBe(
      "Calendar plan projection",
    );
    expect(projectionDayLabel(again, "2026-07-09")).toBe("Rest projection");
    expect(finalRestAfter(again)).toBe("2026-07-08");
    expect(finalRestAfter(gap)).toBeNull();
    expect(buildTrendA11y(again).desc).toContain(
      "then rest until 8 Jul 2026 and again after 8 Jul 2026",
    );

    // Past the projection it changes nothing that is drawn.
    gap.calendarPlanEnd.nextDate = "2026-07-20";
    expect(restUntilDate(gap)).toBeNull();
    expect(projectionLabel(gap)).toBe("Calendar plan, then rest");
  });

  it("is rest from the handover on when nothing is planned", () => {
    expect(restAfterDate(mockEmptyCalendarData)).toBe("2026-06-28");
    expect(projectionLabel(mockEmptyCalendarData)).toBe("Rest projection");
    expect(projectionDayLabel(mockEmptyCalendarData, "2026-06-29")).toBe(
      "Rest projection",
    );
  });

  it("leaves a covered plan, a rest projection and a taper as they were", () => {
    expect(restAfterDate(mockCalendarProjectionData)).toBeNull();
    expect(projectionDayLabel(mockCalendarProjectionData, "2026-07-12")).toBe(
      "Calendar plan projection",
    );
    expect(restAfterDate(mockRestProjectionData)).toBeNull();
    expect(
      restAfterDate({
        ...mockPlanThenRestData,
        taper: mockFitnessTrendData.taper,
      }),
    ).toBeNull();
  });
});

describe("planned loads in the projection (#618)", () => {
  it("names both parts, and each day's own part", () => {
    expect(loadsAfterDate(mockPlanThenLoadsData)).toBe("2026-07-03");
    expect(restAfterDate(mockPlanThenLoadsData)).toBeNull();
    expect(projectionLabel(mockPlanThenLoadsData)).toBe(
      "Calendar plan, then planned loads",
    );
    expect(projectionDayLabel(mockPlanThenLoadsData, "2026-07-03")).toBe(
      "Calendar plan projection",
    );
    expect(projectionDayLabel(mockPlanThenLoadsData, "2026-07-04")).toBe(
      "Planned loads projection",
    );
  });

  it("names a projection of planned loads only, and the rest after them", () => {
    expect(loadsAfterDate(mockPlannedLoadsData)).toBeNull();
    expect(projectionLabel(mockPlannedLoadsData)).toBe(
      "Planned loads projection",
    );
    expect(projectionDayLabel(mockPlannedLoadsData, "2026-07-12")).toBe(
      "Rest projection",
    );
  });

  it("marks a fresh date in the planned loads part as an estimate", () => {
    const label = (data: typeof mockPlanThenLoadsData) =>
      buildSummaryStats(data).at(-1)!.label;
    expect(label(mockPlanThenLoadsData)).toBe("Fresh on (est.)");
    expect(
      label({ ...mockPlanThenLoadsData, tsbPositiveSource: "calendar" }),
    ).toBe("Fresh on");
  });

  it("says when only resting after the last load brings form up", () => {
    const resting = {
      ...mockPlannedLoadsData,
      tsbPositiveSource: "rest" as const,
    };
    expect(buildSummaryStats(resting).at(-1)!.label).toBe("Fresh if resting");
    expect(positivePart(resting)).toContain("by resting");
    expect(restAfterLoads(resting)).toBe("2026-07-11");
    expect(restAfterLoads(mockPlanThenLoadsData)).toBeNull();
    expect(positivePart(mockRestProjectionData)).toBe("");
    expect(buildTrendA11y(resting).desc).toContain(
      "with rest after 11 Jul 2026, reaching form",
    );
    expect(buildFitnessTrendContextSummary(resting)).toContain(
      "Planned loads projection to 2026-07-11, then rest to 2026-07-12; form turns positive on 2026-07-07, by resting after the last planned load.",
    );
  });

  it("draws a taper instead when there is one", () => {
    expect(
      loadsAfterDate({
        ...mockPlanThenLoadsData,
        taper: mockFitnessTrendData.taper,
      }),
    ).toBeNull();
  });
});

describe("buildChartRows", () => {
  it("lays recorded days first, then the plan", () => {
    const rows = buildChartRows(mockFitnessTrendData);
    const { series, taper } = mockFitnessTrendData;
    expect(rows).toHaveLength(series.length + taper!.days.length);
    expect(rows[0]!.date).toBe(series[0]!.date);
    expect(rows[rows.length - 1]!.date).toBe(
      taper!.days[taper!.days.length - 1]!.date,
    );
  });

  it("keeps recorded and planned values on separate keys", () => {
    const rows = buildChartRows(mockFitnessTrendData);
    const recorded = rows[0]!;
    expect(recorded.ctl).not.toBeNull();
    expect(recorded.planCtl).toBeNull();

    const planned = rows[rows.length - 1]!;
    expect(planned.ctl).toBeNull();
    expect(planned.planCtl).not.toBeNull();
    expect(planned.planLoad).toBe(
      mockFitnessTrendData.taper!.days[
        mockFitnessTrendData.taper!.days.length - 1
      ]!.load,
    );
  });

  it("carries both on the handover day so the dashed line joins up", () => {
    const rows = buildChartRows(mockFitnessTrendData);
    const handover = rows[mockFitnessTrendData.series.length - 1]!;
    expect(handover.ctl).not.toBeNull();
    expect(handover.planCtl).toBe(handover.ctl);
    expect(handover.planAtl).toBe(handover.atl);
    expect(handover.planTsb).toBe(handover.tsb);
  });

  it("leaves the handover clean when there is no forward half", () => {
    const rows = buildChartRows({
      ...mockFitnessTrendData,
      taper: null,
      projection: [],
    });
    const last = rows[rows.length - 1]!;
    expect(last.planCtl).toBeNull();
  });

  it("labels every row with its axis date", () => {
    const rows = buildChartRows(mockFitnessTrendData);
    expect(rows[0]!.label).toBe(
      formatShortDate(mockFitnessTrendData.series[0]!.date),
    );
  });
});

describe("hasRecordedLoad", () => {
  it("is true when any day carries load", () => {
    expect(hasRecordedLoad(mockFitnessTrendData)).toBe(true);
  });

  it("is false for a zero-filled series that would chart a flat line", () => {
    expect(hasRecordedLoad(mockNoLoadData)).toBe(false);
    expect(mockNoLoadData.series.length).toBeGreaterThan(0);
  });
});

describe("handoverDate", () => {
  it("is the last recorded date itself, so a year-long window cannot repeat it", () => {
    // A day-month label ("28 Oct") recurs a year apart and Recharts then
    // positions by index, losing the handover line and the bands.
    expect(handoverDate(mockFitnessTrendData)).toBe(
      mockFitnessTrendData.series[mockFitnessTrendData.series.length - 1]!.date,
    );
  });

  it("is null with no recorded days", () => {
    expect(handoverDate({ ...mockFitnessTrendData, series: [] })).toBeNull();
  });
});

describe("buildSummaryStats", () => {
  it("leads with fitness, fatigue, and form", () => {
    const stats = buildSummaryStats(mockFitnessTrendData);
    expect(stats.slice(0, 3).map((s) => s.label)).toEqual([
      "Fitness",
      "Fatigue",
      "Form",
    ]);
    const current = mockFitnessTrendData.current!;
    expect(stats[0]!.value).toBe(`${current.ctl}`);
    expect(stats[2]!.value).toBe(formatSignedTsb(current.tsb));
  });

  it("closes with the taper's landing form when one was solved", () => {
    const stats = buildSummaryStats(mockFitnessTrendData);
    const taper = mockFitnessTrendData.taper!;
    expect(stats[3]!.label).toBe(
      `Form on ${formatShortDate(taper.targetDate)}`,
    );
    expect(stats[3]!.value).toBe(formatSignedTsb(taper.achievedTsb));
  });

  it("closes with the fresh date when only resting", () => {
    const stats = buildSummaryStats(mockRestProjectionData);
    expect(stats[3]!.label).toBe("Fresh on");
    expect(stats[3]!.value).toBe(
      formatShortDate(mockRestProjectionData.tsbPositiveDate!),
    );
  });

  it("says the fresh date takes rest when the plan does not reach it (#579)", () => {
    const stats = buildSummaryStats(mockPlanThenRestData);
    expect(stats[3]).toEqual({
      label: "Fresh if resting",
      value: formatShortDate("2026-07-05"),
    });
  });

  it("says Today when form is already positive today", () => {
    const stats = buildSummaryStats({
      ...mockRestProjectionData,
      tsbPositiveDate: mockRestProjectionData.endDate!,
    });
    expect(stats[3]).toEqual({ label: "Fresh on", value: "Today" });
  });

  it("falls back to the activity count when form never turns positive", () => {
    const stats = buildSummaryStats({
      ...mockRestProjectionData,
      tsbPositiveDate: null,
    });
    expect(stats[3]).toEqual({
      label: "Activities",
      value: `${mockRestProjectionData.activitiesIncluded}`,
    });
  });

  it("dashes the values out with no current day", () => {
    const stats = buildSummaryStats({
      ...mockFitnessTrendData,
      current: null,
    });
    expect(stats.slice(0, 3).map((s) => s.value)).toEqual(["—", "—", "—"]);
  });
});

describe("buildTrendSubtitle", () => {
  it("spans the recorded window and names the taper target", () => {
    const { series, taper } = mockFitnessTrendData;
    expect(buildTrendSubtitle(mockFitnessTrendData)).toBe(
      `90 days · ${formatShortDate(series[0]!.date)} – ${formatShortDate(
        series[series.length - 1]!.date,
      )} · taper to ${formatShortDate(taper!.targetDate)}`,
    );
  });

  it("drops the taper clause with no plan", () => {
    expect(buildTrendSubtitle(mockRestProjectionData)).not.toContain("taper");
  });

  it("collapses a single day and falls back on an empty window", () => {
    const oneDay = {
      ...mockRestProjectionData,
      days: 1,
      series: [mockFitnessTrendData.series[0]!],
    };
    expect(buildTrendSubtitle(oneDay)).toBe(
      `1 day · ${formatShortDate(mockFitnessTrendData.series[0]!.date)}`,
    );
    expect(buildTrendSubtitle({ ...mockRestProjectionData, series: [] })).toBe(
      "Last 90 days",
    );
  });
});

describe("buildTrendSubtitle for a past window (#80)", () => {
  it("spells out the last day's year", () => {
    const { series } = mockPastFitnessTrendData;
    expect(buildTrendSubtitle(mockPastFitnessTrendData)).toBe(
      `90 days · ${formatShortDate(series[0]!.date)} – 28 Jun 2026`,
    );
  });

  it("names the start's year when the window crosses one", () => {
    const crossing = {
      ...mockPastFitnessTrendData,
      series: [
        { ...mockPastFitnessTrendData.series[0]!, date: "2025-12-30" },
        ...mockPastFitnessTrendData.series.slice(1),
      ],
    };
    expect(buildTrendSubtitle(crossing)).toBe(
      "90 days · 30 Dec 2025 – 28 Jun 2026",
    );
  });

  it("names the window's last day when no days came back", () => {
    expect(
      buildTrendSubtitle({ ...mockPastFitnessTrendData, series: [] }),
    ).toBe("90 days to 28 Jun 2026");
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

describe("formatTaperWeek", () => {
  it("reads as a daily load with its share of recent training", () => {
    const week = mockFitnessTrendData.taper!.weeks[0]!;
    expect(formatTaperWeek(week)).toBe(
      `${week.dailyLoad}/day, ${week.pctOfRecent}% of recent`,
    );
  });

  it("drops the share when there is no recent load to compare to", () => {
    const week = {
      ...mockFitnessTrendData.taper!.weeks[0]!,
      pctOfRecent: null,
    };
    expect(formatTaperWeek(week)).toBe(`${week.dailyLoad}/day`);
  });
});

describe("countBandKinds", () => {
  it("counts each kind once, in the order the server sent them", () => {
    expect(countBandKinds(mockFitnessTrendData.bands)).toEqual([
      { kind: "deep-fatigue", count: 3 },
      { kind: "steep-ramp", count: 3 },
    ]);
  });

  it("is empty for a window with no bands", () => {
    expect(countBandKinds([])).toEqual([]);
  });
});

describe("band presentation", () => {
  it("covers every band kind in both maps", () => {
    for (const kind of ["deep-fatigue", "fresh", "steep-ramp"] as const) {
      expect(BAND_COLORS[kind]).toMatch(/^var\(--/);
      expect(BAND_LABELS[kind].length).toBeGreaterThan(0);
    }
  });

  it("keeps fatigue and freshness visually distinct", () => {
    expect(BAND_COLORS["deep-fatigue"]).not.toBe(BAND_COLORS.fresh);
  });
});

describe("askAboutMessage", () => {
  it("looks back from a recorded day and forward from a planned one", () => {
    const data = mockCalendarProjectionData;
    const handover = handoverDate(data)!;
    const planned = data.projection[0]!.date;
    expect(askAboutMessage(data, handover, false)).toContain(
      `the week up to ${handover}`,
    );
    const message = askAboutMessage(data, planned, false);
    expect(message).toContain(`planned for ${planned}`);
    expect(message).not.toContain("run load only");
    expect(askAboutMessage(data, planned, true)).toContain("run load only");
  });
});
