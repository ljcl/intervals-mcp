import { speedDisplay } from "@intervals-mcp/data";
import { describe, expect, it } from "vitest";
import {
  breakAtPauses,
  longestStep,
  nearestIndex,
  niceTicks,
  xExtent,
  xKeyOf,
  xTicks,
  yScale,
  yTicks,
} from "./axis";
import { METRICS } from "./metrics";
import {
  type ActivityMeta,
  type ChartDataPoint,
  type MetricKey,
} from "./types";

const metaOf = (activityType: string): ActivityMeta => ({
  name: "Test",
  activityType,
  isRunning: activityType === "Run",
  isSwimming: activityType === "Swim",
  speed: speedDisplay(activityType),
});
const run = metaOf("Run");
const metric = (key: MetricKey) => METRICS.find((m) => m.key === key)!;
const pointsOf = (key: MetricKey, values: (number | null)[]) =>
  values.map((value, i): ChartDataPoint => ({ time: i, [key]: value }));

describe("X axis", () => {
  const points: ChartDataPoint[] = [
    { time: 0 },
    { time: 10, distance: 20 },
    { time: 90, distance: 20 },
    { time: 100, distance: 45 },
  ];

  it("runs on distance for a swim that has it, and else on time", () => {
    expect(xKeyOf(metaOf("Swim"), points)).toBe("distance");
    expect(xKeyOf(metaOf("Swim"), [{ time: 0 }])).toBe("time");
    expect(xKeyOf(run, points)).toBe("time");
  });

  it("starts at the first value that is there", () => {
    expect(xExtent(points, "distance")).toEqual([20, 45]);
    expect(xExtent([], "time")).toEqual([0, 0]);
  });

  it("finds the nearest sample, also beside a pause", () => {
    expect(nearestIndex(points, "time", 40)).toBe(1);
    expect(nearestIndex(points, "time", 60)).toBe(2);
    expect(nearestIndex(points, "time", 900)).toBe(3);
  });

  it("puts its labels on whole minutes", () => {
    expect(xTicks([0, 3135], "time", 6)).toEqual([
      0, 600, 1200, 1800, 2400, 3000,
    ]);
    // A window of one km: 22:20 to 28:00.
    expect(xTicks([1340, 1680], "time", 6)).toEqual([
      1380, 1440, 1500, 1560, 1620, 1680,
    ]);
  });
});

describe("a pause of the watch", () => {
  const at = (...times: number[]) => times.map((time) => ({ time, pace: 5 }));

  it("leaves an empty point in it, so that the line breaks", () => {
    const points = at(0, 5, 10, 910, 915, 920);
    expect(breakAtPauses(points, longestStep(points))).toEqual([
      ...points.slice(0, 3),
      { time: 460 },
      ...points.slice(3),
    ]);
  });

  it("does not take the usual step of a thinned feed for one", () => {
    // A 5 h run in 1,000 points.
    const points = at(0, 18, 36, 54, 72);
    expect(breakAtPauses(points, longestStep(points))).toEqual(points);
    // Nor a watch that skips a few seconds.
    const skips = at(0, 1, 2, 10, 11, 12);
    expect(breakAtPauses(skips, longestStep(skips))).toEqual(skips);
    expect(longestStep([])).toBeGreaterThan(0);
  });
});

describe("yTicks", () => {
  const steps = [0.5, 1, 2, 2.5, 4, 5, 10, 15, 20, 25, 50, 100, 200];

  it("gives two labels or more for every range, with room for each", () => {
    // From a phone's low plot to a tall one.
    for (const height of [22, 30, 45, 80, 160])
      for (let low = -12; low < 60; low += 3)
        for (let range = 6.6; range < 270; range *= 1.07) {
          const domain = [low, low + range] as const;
          const ticks = yTicks(domain, steps, height);
          expect(ticks.length).toBeGreaterThan(1);
          for (const [i, tick] of ticks.entries()) {
            expect(tick).toBeGreaterThanOrEqual(domain[0] - 1e-6);
            expect(tick).toBeLessThanOrEqual(domain[1] + 1e-6);
            if (i > 0)
              expect(((tick - ticks[i - 1]!) / range) * height).toBeGreaterThan(
                15,
              );
          }
        }
  });

  it("does not fail on a plot with no height", () => {
    expect(() => yTicks([120, 160], steps, -4)).not.toThrow();
  });
});

describe("niceTicks", () => {
  it("keeps to the range, below 0 too", () => {
    expect(niceTicks([-7, 6], [1, 2, 5], 3)).toEqual([-5, 0, 5]);
  });

  it("takes the widest step when none is wide enough", () => {
    expect(niceTicks([0, 40], [1, 10], 2)).toEqual([0, 10, 20, 30, 40]);
  });
});

describe("yScale", () => {
  it("has no axis for a metric with no value", () => {
    expect(
      yScale(pointsOf("pace", [null]), metric("pace"), run, 60),
    ).toBeNull();
    expect(yScale(pointsOf("power", []), metric("power"), run, 60)).toBeNull();
  });

  it("does not let a flat run fill the height", () => {
    const { domain } = yScale(
      pointsOf("altitude", [28, 34]),
      metric("altitude"),
      run,
      60,
    )!;
    expect(domain[1] - domain[0]).toBeGreaterThanOrEqual(50);
    // All of the extra room is above the ground.
    expect(28 - domain[0]).toBeLessThan(5);
  });

  it("shows a hilly run in the range of its own heights", () => {
    const { domain } = yScale(
      pointsOf("altitude", [580, 640]),
      metric("altitude"),
      run,
      60,
    )!;
    expect(domain[0]).toBeGreaterThan(570);
    expect(domain[1]).toBeLessThan(650);
  });

  it("gives an easy run and a rolling one more than one label", () => {
    const ticks = (key: MetricKey, values: number[]) =>
      yScale(pointsOf(key, values), metric(key), run, 80)!.ticks;
    expect(ticks("heartrate", [124, 156]).length).toBeGreaterThan(1);
    expect(ticks("grade", [-3.5, 4]).length).toBeGreaterThan(1);
  });

  it("centres a small change in the metric's least span", () => {
    const { domain } = yScale(
      pointsOf("stanceTime", [244, 247]),
      metric("stanceTime"),
      run,
      60,
    )!;
    expect(domain[1] - domain[0]).toBeGreaterThanOrEqual(40);
    expect((domain[0] + domain[1]) / 2).toBeCloseTo(245.5);
  });

  it("does not let one stop squash the pace, and ticks whole seconds", () => {
    const paces = [
      ...Array.from({ length: 99 }, (_, i) => 5 + (i % 10) / 10),
      28,
    ];
    const { domain, ticks } = yScale(
      pointsOf("pace", paces),
      metric("pace"),
      run,
      60,
    )!;
    expect(domain[1]).toBeLessThan(6.2);
    for (const tick of ticks) expect((tick * 60) % 5).toBeCloseTo(0);
  });

  it("keeps the whole pace line in the plot when no value is far out", () => {
    const paces = Array.from({ length: 100 }, (_, i) => 5 + i / 100);
    const { domain } = yScale(
      pointsOf("pace", [...paces, 6.2]),
      metric("pace"),
      run,
      60,
    )!;
    expect(domain[1]).toBeGreaterThan(6.2);
  });

  it("never goes below 0 for power, and does for grade", () => {
    const low = (key: MetricKey, values: number[]) =>
      yScale(pointsOf(key, values), metric(key), run, 60)!.domain[0];
    expect(low("power", [0, 300])).toBe(0);
    expect(low("grade", [-4, 5])).toBeLessThan(-4);
  });
});
