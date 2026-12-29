import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  mockFitnessTrendData,
  mockPercentData,
  mockPlanThenRestData,
  mockRestProjectionData,
} from "./__fixtures__/trend";
import { buildChartRows } from "./normalize";
import { TrendTooltip } from "./TrendTooltip";
import { type FitnessTrendData } from "./types";

const render = (data: FitnessTrendData, date: string) =>
  renderToStaticMarkup(
    <TrendTooltip
      active
      data={data}
      payload={[
        { payload: buildChartRows(data).find((row) => row.date === date) },
      ]}
    />,
  );

describe("TrendTooltip", () => {
  it("names a day of a rest projection", () => {
    expect(render(mockRestProjectionData, "2026-07-05")).toContain(
      "5 Jul · rest",
    );
  });

  it("names the calendar plan, and the rest after it", () => {
    const planned = render(mockPlanThenRestData, "2026-07-03");
    expect(planned).toContain("3 Jul · calendar plan");
    expect(planned).toContain("Planned load");
    const after = render(mockPlanThenRestData, "2026-07-04");
    expect(after).toContain("4 Jul · rest");
    expect(after).not.toContain("calendar plan");
  });

  it("names the taper plan", () => {
    expect(render(mockFitnessTrendData, "2026-07-19")).toContain(
      "19 Jul · taper plan",
    );
  });

  it("gives a recorded day its values and no other name", () => {
    const html = render(mockFitnessTrendData, "2026-06-24");
    expect(html).toContain(">24 Jun<");
    for (const value of ["-20.9", "45.3", "66.2", "121"])
      expect(html).toContain(`>${value}<`);
  });

  it("gives form in the unit of the athlete", () => {
    expect(render(mockPercentData, "2026-06-28")).toContain(">-47%<");
  });

  it("is empty with no day and on a day with no record", () => {
    expect(render(mockFitnessTrendData, "2020-01-01")).toBe("");
    const gap = {
      ...mockFitnessTrendData,
      series: mockFitnessTrendData.series.filter(
        (day) => day.date !== "2026-06-24",
      ),
    };
    expect(render(gap, "2026-06-24")).toBe("");
  });
});
