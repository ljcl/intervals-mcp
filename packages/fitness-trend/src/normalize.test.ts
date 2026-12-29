import { formatShortDate, formatSignedTsb } from "@intervals-mcp/data";
import { describe, expect, it } from "vitest";
import {
  mockCalendarProjectionData,
  mockEmptyCalendarData,
  mockFitnessTrendData,
  mockNoLoadData,
  mockPastFitnessTrendData,
  mockPercentData,
  mockPlannedLoadsData,
  mockPlanThenLoadsData,
  mockPlanThenRestData,
  mockRestProjectionData,
  mockTypicalData,
} from "./__fixtures__/trend";
import { buildTrendA11y } from "./a11y";
import { buildFitnessTrendContextSummary } from "./contextSummary";
import {
  askAboutMessage,
  BAND_COLORS,
  BAND_LABELS,
  buildBaseArgs,
  buildChartRows,
  buildStats,
  buildTrendSubtitle,
  cardText,
  dayKind,
  dayValues,
  finalRestAfter,
  formAhead,
  formOf,
  handoverDate,
  hasRecordedLoad,
  isFormBand,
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
  sourceLine,
  taperTarget,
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

  it("marks a positive date in the planned loads part as an estimate", () => {
    expect(formAhead(mockPlanThenLoadsData)).toBe(
      "Above 0 on 7 Jul (estimate)",
    );
    expect(
      formAhead({ ...mockPlanThenLoadsData, tsbPositiveSource: "calendar" }),
    ).toBe("Above 0 on 7 Jul");
  });

  it("says when only resting after the last load brings form up", () => {
    const resting = {
      ...mockPlannedLoadsData,
      tsbPositiveSource: "rest" as const,
    };
    expect(formAhead(resting)).toBe("Above 0 on 7 Jul if resting");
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
    expect(handover.planForm).toBe(handover.form);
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

  it("keeps a day with no record as a gap, with no values", () => {
    const rows = buildChartRows(mockTypicalData);
    const { series, projection } = mockTypicalData;
    expect(rows).toHaveLength(series.length + 3 + projection.length);
    const gap = rows.filter((row) => dayValues(row) === null);
    expect(gap.map((row) => row.date)).toEqual([
      "2026-05-06",
      "2026-05-07",
      "2026-06-15",
    ]);
  });
});

describe("form in the athlete's own unit", () => {
  it("is points unless the feed says percent", () => {
    const day = mockPercentData.series.at(-1)!;
    expect(formOf(mockPercentData, day)).toBe(-46.8);
    expect(formOf({}, day)).toBe(-22.4);
    expect(formOf(mockPercentData, { ...day, formPercent: null })).toBeNull();
    expect(buildChartRows(mockPercentData).at(-1)!.planForm).toBe(28.9);
  });

  it("leads the stats, names the landing and keeps the target in points", () => {
    expect(buildStats(mockPercentData)[0]).toEqual({
      label: "Form",
      value: "-47",
      unit: "%",
      lead: true,
    });
    expect(formAhead(mockPercentData)).toBe("+29% on 19 Jul");
    expect(taperTarget(mockPercentData, mockPercentData.taper!)).toBe(
      "target form +12 points",
    );
  });

  it("reads the day of the series when the current day has no percentage", () => {
    const { formPercent, ...current } = mockPercentData.current!;
    expect(buildStats({ ...mockPercentData, current })[0]!.value).toBe("-47");
  });
});

describe("dayKind", () => {
  it("names a projected day and no recorded one", () => {
    expect(dayKind(mockFitnessTrendData, "2026-06-28")).toBeNull();
    expect(dayKind(mockFitnessTrendData, "2026-06-29")).toBe("taper plan");
    expect(dayKind(mockRestProjectionData, "2026-06-29")).toBe("rest");
    expect(dayKind(mockPlanThenLoadsData, "2026-07-03")).toBe("calendar plan");
    expect(dayKind(mockPlanThenLoadsData, "2026-07-04")).toBe("planned loads");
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

describe("buildStats", () => {
  it("leads with form, then fitness, fatigue and the 7-day change", () => {
    const { current, ctl7dDelta } = mockFitnessTrendData;
    expect(buildStats(mockFitnessTrendData)).toEqual([
      { label: "Form", value: formatSignedTsb(current!.tsb), lead: true },
      { label: "Fitness", value: `${current!.ctl}` },
      { label: "Fatigue", value: `${current!.atl}` },
      { label: "7-day fitness", value: formatSignedTsb(ctl7dDelta!) },
    ]);
  });

  it("leaves a missing number out", () => {
    const labels = (change: Partial<typeof mockFitnessTrendData>) =>
      buildStats({ ...mockFitnessTrendData, ...change }).map((s) => s.label);
    expect(labels({ ctl7dDelta: null })).toEqual([
      "Form",
      "Fitness",
      "Fatigue",
    ]);
    expect(labels({ ctl7dDelta: undefined })).toHaveLength(3);
    expect(labels({ current: null })).toEqual([]);
    expect(buildStats(mockNoLoadData)).toEqual([]);
  });
});

describe("formAhead", () => {
  it("gives the taper's landing form when one was solved", () => {
    expect(formAhead(mockFitnessTrendData)).toBe("+12 on 19 Jul");
  });

  it("gives the day form is above 0, and says when that takes rest", () => {
    expect(formAhead(mockRestProjectionData)).toBe(
      "Above 0 on 2 Jul if resting",
    );
    expect(formAhead(mockCalendarProjectionData)).toBe("Above 0 on 2 Jul");
    expect(formAhead(mockPlanThenRestData)).toBe("Above 0 on 5 Jul if resting");
  });

  it("says nothing when form is above 0 today, or never", () => {
    const { endDate } = mockRestProjectionData;
    expect(
      formAhead({ ...mockRestProjectionData, tsbPositiveDate: endDate! }),
    ).toBeNull();
    expect(
      formAhead({ ...mockRestProjectionData, tsbPositiveDate: null }),
    ).toBeNull();
  });
});

describe("taperTarget", () => {
  it("says where the plan lands when it cannot reach the target", () => {
    const plan = { ...mockFitnessTrendData.taper!, achievedTsb: 9.4 };
    expect(taperTarget(mockFitnessTrendData, plan)).toBe(
      "target form +12, lands on +9.4",
    );
  });
});

describe("sourceLine", () => {
  it("dates the numbers only when they are not of the window's last day", () => {
    expect(sourceLine(mockFitnessTrendData)).toBe("From intervals.icu");
    expect(sourceLine({ ...mockFitnessTrendData, endDate: "2026-06-30" })).toBe(
      "From intervals.icu, as of 28 Jun",
    );
  });
});

describe("cardText", () => {
  it("writes dates as the card does, with the year in a past window", () => {
    const text = "Rest to 2026-07-12, then 2026-07-20.";
    expect(cardText(mockFitnessTrendData, text)).toBe(
      "Rest to 12 Jul, then 20 Jul.",
    );
    expect(cardText(mockPastFitnessTrendData, text)).toBe(
      "Rest to 12 Jul 2026, then 20 Jul 2026.",
    );
  });
});

describe("buildTrendSubtitle", () => {
  it("spans the recorded window and names the taper target", () => {
    const { series, taper } = mockFitnessTrendData;
    expect(buildTrendSubtitle(mockFitnessTrendData)).toBe(
      `90 days · ${formatShortDate(series[0]!.date)} to ${formatShortDate(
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
      `90 days · ${formatShortDate(series[0]!.date)} to 28 Jun 2026`,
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
      "90 days · 30 Dec 2025 to 28 Jun 2026",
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

describe("band presentation", () => {
  it("covers every band kind in both maps", () => {
    for (const kind of ["deep-fatigue", "fresh", "steep-ramp"] as const) {
      expect(BAND_COLORS[kind]).toMatch(/^var\(--/);
      expect(BAND_LABELS[kind].length).toBeGreaterThan(0);
    }
  });

  it("keeps the two kinds of the form panel visually distinct", () => {
    expect(BAND_COLORS["deep-fatigue"]).not.toBe(BAND_COLORS.fresh);
  });

  it("puts only the steep ramp with fitness", () => {
    expect(
      new Set(
        mockFitnessTrendData.bands
          .filter((b) => !isFormBand(b))
          .map((b) => b.kind),
      ),
    ).toEqual(new Set(["steep-ramp"]));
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
