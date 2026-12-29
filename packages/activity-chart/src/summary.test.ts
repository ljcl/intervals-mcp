import { describe, expect, it } from "vitest";
import { manualEntry, manualRun } from "./__fixtures__/manual-entry";
import { poolSwim } from "./__fixtures__/pool-swim";
import { extractMeta } from "./normalize";
import { cardSubtitle, summaryStats } from "./summary";

const statsOf = (run: Parameters<typeof extractMeta>[0]) =>
  summaryStats(extractMeta(run)).map(({ label, value, unit }) =>
    [label, value, unit].filter(Boolean).join(" "),
  );

describe("cardSubtitle", () => {
  it("gives the type in words, and the date with its year", () => {
    expect(cardSubtitle(extractMeta(manualEntry))).toBe(
      "Weight training · 9 Jul 2026",
    );
  });

  it("gives the type alone from an older feed", () => {
    const { summary: _, ...older } = manualRun;
    expect(cardSubtitle(extractMeta(older))).toBe("Run");
  });
});

describe("summaryStats", () => {
  it("leaves out what the record does not have", () => {
    expect(statsOf(manualRun)).toEqual([
      "Distance 8.00 km",
      "Moving time 44:00",
      "Avg pace 5:30 /km",
    ]);
    expect(statsOf(manualEntry)).toEqual([
      "Moving time 45:00",
      "Avg HR 104 bpm",
    ]);
    expect(statsOf({ ...manualRun, summary: undefined })).toEqual([]);
  });

  it("measures a swim in metres and a ride in km/h", () => {
    expect(statsOf(poolSwim)).toContain("Distance 1500 m");
    expect(statsOf(poolSwim)).toContain("Avg pace 1:34 /100m");
    expect(statsOf({ ...manualRun, activityType: "Ride" })).toContain(
      "Avg speed 10.9 km/h",
    );
  });
});
