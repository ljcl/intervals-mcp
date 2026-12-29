import { describe, expect, it } from "vitest";
import {
  flatRun,
  loopActivity,
  noGeometryActivity,
  summarisedRun,
} from "./__fixtures__/routes";
import { activityStats, activitySubtitle } from "./activityCard";

const labels = (data: Parameters<typeof activityStats>[0]) =>
  activityStats(data).map(({ label }) => label);

describe("activitySubtitle", () => {
  it("says what it was and on which day", () => {
    expect(activitySubtitle(summarisedRun)).toBe("Run · 28 Feb 2026");
    expect(
      activitySubtitle({ ...summarisedRun, activityType: "VirtualRun" }),
    ).toBe("Virtual run · 28 Feb 2026");
  });

  it("has the type alone from an older server, or nothing", () => {
    expect(activitySubtitle(loopActivity)).toBe("Run");
    expect(activitySubtitle({ ...loopActivity, activityType: null })).toBe("");
  });
});

describe("activityStats", () => {
  it("leads with the distance, the time, the pace and the climb", () => {
    expect(activityStats(summarisedRun)).toEqual([
      { label: "Distance", value: "8.68", unit: "km" },
      { label: "Moving time", value: "49:43", unit: undefined },
      { label: "Avg pace", value: "5:44", unit: "/km" },
      { label: "Climb", value: "63", unit: "m" },
    ]);
  });

  it("leaves out what is not known", () => {
    expect(labels(flatRun)).toEqual(["Distance", "Moving time", "Avg pace"]);
    expect(labels(loopActivity)).toEqual(["Distance", "Climb"]);
    expect(labels(noGeometryActivity)).toEqual([
      "Distance",
      "Moving time",
      "Avg pace",
    ]);
    expect(
      labels({
        ...flatRun,
        distance: 0,
        summary: { date: "2026-02-28", movingTimeS: null, averageSpeedMps: 0 },
      }),
    ).toEqual([]);
  });

  it("gives a climb of 0 m that was measured", () => {
    expect(activityStats({ ...loopActivity, elevationGain: 0 }).at(-1)).toEqual(
      { label: "Climb", value: "0", unit: "m" },
    );
  });
});
