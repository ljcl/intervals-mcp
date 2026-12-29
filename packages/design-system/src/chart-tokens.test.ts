import { describe, expect, it } from "vitest";
import {
  CHART_MARGIN,
  GRID_DASHARRAY,
  getChartTokens,
  MOBILE_BREAKPOINT_PX,
  xAxisProps,
} from "./chart-tokens";

describe("getChartTokens", () => {
  it("returns desktop defaults for desktop mode", () => {
    const t = getChartTokens("desktop");
    expect(t.strokeWidth).toBe(2);
    expect(t.secondaryStrokeWidth).toBe(1.5);
    expect(t.dotScale).toBe(1);
    expect(t.legendSize).toBe("default");
  });

  it("returns mobile defaults for mobile mode", () => {
    const t = getChartTokens("mobile");
    expect(t.strokeWidth).toBe(2.25);
    expect(t.secondaryStrokeWidth).toBe(1.75);
    expect(t.dotScale).toBe(0.75);
    expect(t.legendSize).toBe("touch");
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
});

describe("chart constants", () => {
  it("exposes the grid dasharray", () => {
    expect(GRID_DASHARRAY).toBe("3 3");
  });

  it("exposes the mobile breakpoint in pixels", () => {
    expect(MOBILE_BREAKPOINT_PX).toBe(640);
  });
});
