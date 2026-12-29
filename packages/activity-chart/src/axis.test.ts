import { speedDisplay } from "@intervals-mcp/data";
import { describe, expect, it } from "vitest";
import {
  nearestIndex,
  niceTicks,
  xExtent,
  xKeyOf,
  xTicks,
  yScale,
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
    expect(yScale(pointsOf("pace", [null]), metric("pace"), run, 3)).toBeNull();
    expect(yScale(pointsOf("power", []), metric("power"), run, 3)).toBeNull();
  });

  it("does not let a flat run fill the height", () => {
    const { domain } = yScale(
      pointsOf("altitude", [28, 34]),
      metric("altitude"),
      run,
      3,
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
      3,
    )!;
    expect(domain[0]).toBeGreaterThan(570);
    expect(domain[1]).toBeLessThan(650);
  });

  it("centres a small change in the metric's least span", () => {
    const { domain } = yScale(
      pointsOf("stanceTime", [244, 247]),
      metric("stanceTime"),
      run,
      3,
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
      3,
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
      3,
    )!;
    expect(domain[1]).toBeGreaterThan(6.2);
  });

  it("never goes below 0 for power, and does for grade", () => {
    const low = (key: MetricKey, values: number[]) =>
      yScale(pointsOf(key, values), metric(key), run, 3)!.domain[0];
    expect(low("power", [0, 300])).toBe(0);
    expect(low("grade", [-4, 5])).toBeLessThan(-4);
  });
});
