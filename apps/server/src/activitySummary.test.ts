import { speedDisplay } from "@intervals-mcp/data";
import { describe, expect, it } from "vitest";
import { activitySummary } from "./activitySummary";
import { type IntervalsActivity } from "./intervalsClient";
import { mapActivityDetail } from "./tools/getActivity";

const activity = (
  overrides: Partial<IntervalsActivity> = {},
): IntervalsActivity =>
  ({
    id: "i1",
    type: "Run",
    start_date_local: "2026-09-20T23:40:00",
    distance: 10040.5,
    moving_time: 3121,
    // The device's own figure, which the card must not show.
    average_speed: 3.4,
    average_heartrate: 148,
    total_elevation_gain: 96,
    ...overrides,
  }) as IntervalsActivity;

describe("activitySummary", () => {
  it("gives the local day and the record's own numbers", () => {
    expect(activitySummary(activity())).toEqual({
      date: "2026-09-20",
      distanceM: 10040.5,
      movingTimeS: 3121,
      averageSpeedMps: 10040.5 / 3121,
      averageHr: 148,
      elevationGainM: 96,
    });
  });

  it.each([
    [10040.5, 3121],
    [5012, 1499],
    [42195, 12601],
    [3000, 947],
  ])(
    "shows the pace that get-activity prints for %d m in %d s",
    (distance, moving_time) => {
      const run = activity({ distance, moving_time });

      expect(
        speedDisplay("Run").formatMps(activitySummary(run).averageSpeedMps!),
      ).toBe(`${mapActivityDetail(run, null).pace_min_per_km} /km`);
    },
  );

  it("is null, never 0, for what the record does not hold", () => {
    expect(
      activitySummary({
        id: "i2",
        type: "WeightTraining",
        start_date_local: "2026-09-20T07:00:00",
        distance: 0,
        moving_time: 1800,
      } as IntervalsActivity),
    ).toEqual({
      date: "2026-09-20",
      distanceM: null,
      movingTimeS: 1800,
      averageSpeedMps: null,
      averageHr: null,
      elevationGainM: null,
    });
  });

  it("reads a climb of 0 as flat outdoors and as not measured indoors", () => {
    const climb = (overrides: Partial<IntervalsActivity>) =>
      activitySummary(activity(overrides)).elevationGainM;

    expect(climb({ total_elevation_gain: 0 })).toBe(0);
    expect(climb({ total_elevation_gain: 0, trainer: true })).toBeNull();
    // A virtual course has a climb of its own.
    expect(climb({ total_elevation_gain: 210, trainer: true })).toBe(210);
  });
});
