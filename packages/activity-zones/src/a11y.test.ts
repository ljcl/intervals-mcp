import { describe, expect, it } from "vitest";
import { hrZoneSet, paceZoneSet, powerZoneSet } from "./__fixtures__/zones";
import { buildZoneListLabel } from "./a11y";

describe("buildZoneListLabel", () => {
  it("names the set, the activity and the zone with the most time", () => {
    expect(buildZoneListLabel(hrZoneSet, "Threshold Intervals")).toBe(
      "Time in heart rate zones for Threshold Intervals. Most in Z2, 45%.",
    );
  });

  it("names a power set as power", () => {
    expect(buildZoneListLabel(powerZoneSet, "Ride")).toBe(
      "Time in power zones for Ride. Most in Z2, 35%.",
    );
  });

  it("says that a pace set is grade-adjusted", () => {
    expect(buildZoneListLabel(paceZoneSet, "Easy Run")).toBe(
      "Time in pace zones (GAP) for Easy Run. Most in Z2, 41%.",
    );
  });
});
