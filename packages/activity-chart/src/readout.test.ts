import { speedDisplay } from "@intervals-mcp/data";
import { describe, expect, it } from "vitest";
import { METRICS } from "./metrics";
import { describePoint, formatX, pointPosition, windowSpan } from "./readout";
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

/** The values of one point, with every metric on screen. */
const describeAll = (type: string, values: Partial<ChartDataPoint>) =>
  describePoint({ time: 1200, ...values }, METRICS, metaOf(type));

describe("pointPosition", () => {
  it("gives the distance and the time", () => {
    const point = { time: 2290, distance: 7204 };
    expect(pointPosition(point, metaOf("Run"))).toBe("7.20 km · 38:10");
    expect(pointPosition(point, metaOf("Swim"))).toBe("7204 m · 38:10");
  });

  it("gives the time alone with no distance stream", () => {
    expect(pointPosition({ time: 60 }, metaOf("Run"))).toBe("01:00");
  });
});

it("labels the X axis on its own value", () => {
  expect(formatX(600, "time")).toBe("10:00");
  expect(formatX(400, "distance")).toBe("400 m");
});

it("gives a window in the unit of its axis", () => {
  const [from, to] = [
    { time: 1340, distance: 400 },
    { time: 1680, distance: 800.4 },
  ];
  expect(windowSpan(from, to, "time")).toBe("22:20–28:00");
  expect(windowSpan(from, to, "distance")).toBe("400–800 m");
  expect(windowSpan({ time: 0 }, to, "distance")).toBeNull();
});

describe("describePoint", () => {
  it("keeps zeros: they are readings (ljcl/strava-mcp#134)", () => {
    // Freewheeling downhill.
    expect(
      describeAll("Ride", { heartrate: 141, power: 0, grade: 0, cadence: 0 }),
    ).toBe("20:00, Power 0 W, Heart rate 141 bpm, Cadence 0 rpm, Grade 0.0 %");
  });

  it("labels a swim's cadence strokes/min", () => {
    expect(describeAll("Swim", { cadence: 22 })).toContain(
      "Cadence 22 strokes/min",
    );
  });

  it("leaves out a metric with no reading at this point", () => {
    const text = describeAll("Ride", { heartrate: 141, power: null });
    expect(text).toContain("141 bpm");
    expect(text).not.toContain("Power");
  });

  it("gives the position alone when every metric is a gap", () => {
    expect(describeAll("Ride", { power: null })).toBe("20:00");
  });

  it("gives the running dynamics and altitude with their units", () => {
    expect(
      describeAll("Run", {
        stanceTime: 248,
        verticalOscillation: 8.1,
        verticalRatio: 6.9,
        stepLength: 1210,
        altitude: 12.4,
      }),
    ).toBe(
      "20:00, Ground contact time 248 ms, Vertical oscillation 8.1 mm, Vertical ratio 6.9 %, Step length 1210 mm, Elevation 12 m",
    );
  });

  it.each<[string, MetricKey, number, string]>([
    ["Run", "pace", 5.5, "Pace 5:30 /km"],
    // A slow run's pace is a pace, not a capped value.
    ["Run", "pace", 20, "Pace 20:00 /km"],
    ["Walk", "pace", 3, "Speed 3.0 km/h"],
    ["Swim", "pace", 1 + 40 / 60, "Pace 1:40 /100m"],
    ["Ride", "pace", 28.44, "Speed 28.4 km/h"],
  ])("reads a %s's %s %d as %s", (type, key, value, text) => {
    expect(describeAll(type, { [key]: value })).toBe(`20:00, ${text}`);
  });
});
