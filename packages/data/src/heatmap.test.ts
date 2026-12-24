import { describe, expect, it } from "vitest";
import {
  HEAT_COLORS,
  HEAT_STEPS,
  heatStep,
  packHeatLine,
  unpackHeatLine,
} from "./heatmap";

describe("heatStep", () => {
  it("gives the step whose range holds the runs", () => {
    expect([1, 2, 3, 4, 5, 12, 13, 54, 55, 400].map(heatStep)).toEqual([
      0, 1, 2, 2, 3, 4, 5, 7, 8, 8,
    ]);
    expect(heatStep(0)).toBe(0);
  });

  it("has a colour for each step in both themes", () => {
    expect(HEAT_COLORS.light).toHaveLength(HEAT_STEPS.length);
    expect(HEAT_COLORS.dark).toHaveLength(HEAT_STEPS.length);
  });
});

describe("packHeatLine", () => {
  it("comes back within a metre, with no error that grows along the line", () => {
    const path = Array.from({ length: 200 }, (_, i): [number, number] => [
      37.79 + i * 0.0000333,
      -122.39 - i * 0.0000777,
    ]);
    const back = unpackHeatLine(packHeatLine({ runs: 7, latest: 3, path }));
    expect(back).toMatchObject({ runs: 7, latest: 3 });
    expect(back.path).toHaveLength(200);
    back.path.forEach(([lat, lng], i) => {
      expect(Math.abs(lat - path[i]![0])).toBeLessThan(0.000006);
      expect(Math.abs(lng - path[i]![1])).toBeLessThan(0.000006);
    });
  });

  it("sends steps, not coordinates, after the first point", () => {
    expect(
      packHeatLine({
        runs: 2,
        latest: 0,
        path: [
          [37.79, -122.39],
          [37.7901, -122.3902],
        ],
      }),
    ).toEqual([2, 0, 3779000, -12239000, 10, -20]);
  });
});
