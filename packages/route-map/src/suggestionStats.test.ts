import { describe, expect, it } from "vitest";
import { suggestionStats } from "./suggestionStats";
import { type SuggestionStats } from "./types";

const BASE: SuggestionStats = {
  distance_m: 16_000,
  distance_diff_m: -20,
  climb_m: 120,
  climb_per_km: 7.5,
  path_share: 0.79,
  crossings_per_km: 2.6,
  signals_per_km: 1.1,
  main_road_km: 1.1,
  green_share: 0.8,
  score: 82,
  losses: [],
};

const labelled = (s: SuggestionStats) =>
  Object.fromEntries(suggestionStats(s).map((x) => [x.label, x.value]));

describe("suggestionStats", () => {
  it("shows the waterfront and parks as two values", () => {
    const stats = labelled({
      ...BASE,
      park_share: 0.57,
      waterfront_share: 0.66,
    });
    expect(stats.Waterfront).toBe("66%");
    expect(stats.Parks).toBe("57%");
    expect(stats["Parks or water"]).toBeUndefined();
  });

  it("falls back to parks or water from a server without the split", () => {
    const stats = labelled(BASE);
    expect(stats["Parks or water"]).toBe("80%");
    expect(stats.Waterfront).toBeUndefined();
  });
});
