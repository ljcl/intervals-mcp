import { describe, expect, it } from "vitest";
import {
  axisTick,
  CHART_MARGIN,
  GRID_DASHARRAY,
  getChartTokens,
  MOBILE_BREAKPOINT_PX,
  xAxisProps,
  yAxisProps,
  yAxisTitle,
} from "./chart-tokens";

describe("getChartTokens", () => {
  it("returns desktop defaults for desktop mode", () => {
    const t = getChartTokens("desktop");
    expect(t.axisFont).toBe(12);
    expect(t.strokeWidth).toBe(2);
    expect(t.secondaryStrokeWidth).toBe(1.5);
    expect(t.dotScale).toBe(1);
    expect(t.errorBarWidth).toBe(8);
    expect(t.labelFontSize).toBe(11);
    expect(t.legendSize).toBe("default");
    expect(t.chartAspect).toBe(1.8);
  });

  it("returns mobile defaults for mobile mode", () => {
    const t = getChartTokens("mobile");
    expect(t.axisFont).toBe(12);
    expect(t.strokeWidth).toBe(2.25);
    expect(t.secondaryStrokeWidth).toBe(1.75);
    expect(t.dotScale).toBe(0.75);
    expect(t.errorBarWidth).toBe(6);
    expect(t.labelFontSize).toBe(11);
    expect(t.legendSize).toBe("touch");
    expect(t.chartAspect).toBe(0.95);
  });
});

describe("axis text", () => {
  it("sizes the ticks as axisFont", () => {
    expect(axisTick("mobile")).toEqual({
      fontSize: 12,
      fill: "var(--color-text-tertiary)",
    });
  });

  it("turns a Y axis title along its own side, and leaves it out on mobile", () => {
    expect(yAxisTitle("desktop", "km")).toEqual({
      value: "km",
      angle: -90,
      position: "insideLeft",
      style: { fontSize: 11, fill: "var(--color-text-tertiary)" },
    });
    expect(yAxisTitle("desktop", "Load", "right")).toMatchObject({
      angle: 90,
      position: "insideRight",
    });
    expect(yAxisTitle("mobile", "km")).toBeUndefined();
  });
});

describe("axis props", () => {
  it("gives the X axis its own height, so the margin holds descenders only", () => {
    expect(xAxisProps("mobile")).toMatchObject({ height: 24, tickLine: false });
    expect(CHART_MARGIN.bottom).toBeLessThan(8);
    expect(xAxisProps("mobile").minTickGap).toBeLessThan(
      xAxisProps("desktop").minTickGap,
    );
  });

  it("has one Y axis width, so stacked plots line up", () => {
    expect(yAxisProps("mobile").width).toBe(yAxisProps("desktop").width);
  });
});

describe("chartAspect", () => {
  it("is taller on mobile, where a wide chart collapses to a band", () => {
    expect(getChartTokens("mobile").chartAspect).toBeLessThan(
      getChartTokens("desktop").chartAspect,
    );
  });
});

describe("chart constants", () => {
  it("exposes the grid dasharray", () => {
    expect(GRID_DASHARRAY).toBe("3 3");
  });

  it("exposes the mobile breakpoint in pixels", () => {
    expect(MOBILE_BREAKPOINT_PX).toBe(640);
  });
});
