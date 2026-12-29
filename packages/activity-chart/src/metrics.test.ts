import { speedDisplay } from "@intervals-mcp/data";
import { describe, expect, it } from "vitest";
import {
  activePreset,
  hiddenBy,
  METRICS,
  metricsWithData,
  presetsFor,
} from "./metrics";
import { type ActivityMeta, type MetricKey } from "./types";

const metaOf = (activityType: string): ActivityMeta => ({
  name: "Test",
  activityType,
  isRunning: activityType === "Run",
  isSwimming: activityType === "Swim",
  speed: speedDisplay(activityType),
});
const every = new Set(METRICS.map(({ key }) => key));

describe("metricsWithData", () => {
  it("leaves out a metric that is a gap at every sample", () => {
    expect(
      metricsWithData([
        { time: 0, heartrate: null, power: 0, pace: null },
        { time: 1, heartrate: 120, power: null, pace: null },
      ]),
    ).toEqual(new Set<MetricKey>(["power", "heartrate"]));
  });
});

describe("presets", () => {
  it("offers a preset only when the activity has its data", () => {
    const names = (type: string, available: Set<MetricKey>) =>
      presetsFor(metaOf(type), available).map((preset) => preset.id);
    expect(names("Run", every)).toEqual(["effort", "power", "form", "terrain"]);
    expect(names("Ride", every)).toEqual([
      "effort",
      "speed",
      "form",
      "terrain",
    ]);
    expect(names("Swim", every)).toEqual(["effort"]);
    expect(names("Run", new Set(["pace"]))).toEqual([]);
  });

  it("knows its own panels, and not a set that was changed", () => {
    const presets = presetsFor(metaOf("Run"), every);
    const hidden = hiddenBy(presets[0]!, every);
    expect(activePreset(presets, every, hidden)?.id).toBe("effort");
    hidden.delete("cadence");
    expect(activePreset(presets, every, hidden)).toBeNull();
  });
});
