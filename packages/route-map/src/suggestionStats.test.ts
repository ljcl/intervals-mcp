import { describe, expect, it } from "vitest";
import { awaySuggestions } from "./__fixtures__/suggestions";
import {
  optionName,
  suggestionFacts,
  suggestionPlaces,
  suggestionStats,
  suggestionSubtitle,
} from "./suggestionStats";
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

describe("suggestionStats", () => {
  it("compares the distance with the plan", () => {
    expect(suggestionStats(BASE)).toEqual([
      {
        label: "Distance",
        value: "16.0",
        unit: "km",
        delta: { text: "as planned" },
      },
      { label: "Climb", value: "120", unit: "m", note: "7.5 m/km" },
      { label: "Score", value: "82", unit: undefined, note: "of 100" },
    ]);
  });
});

describe("suggestionFacts", () => {
  it("shows the waterfront and parks as two values", () => {
    const facts = suggestionFacts({
      ...BASE,
      park_share: 0.57,
      waterfront_share: 0.66,
    });
    expect(facts).toContain("Waterfront 66%");
    expect(facts).toContain("Parks 57%");
    expect(facts.join()).not.toContain("Parks or water");
  });

  it("falls back to parks or water from a server without the split", () => {
    const facts = suggestionFacts(BASE);
    expect(facts).toContain("Parks or water 80%");
    expect(facts.join()).not.toContain("Waterfront");
  });

  it("leaves out what the server could not work out", () => {
    expect(
      suggestionFacts({
        ...BASE,
        path_share: null,
        green_share: null,
        crossings_per_km: null,
        signals_per_km: null,
        main_road_km: 0,
      }),
    ).toEqual(["Main roads 0 km"]);
  });
});

describe("the text of the card", () => {
  it("writes dates as the card does, and keeps the score out of a pill", () => {
    expect(optionName("Past run 2026-10-27, score 88")).toBe(
      "Past run 27 Oct 2026",
    );
    expect(suggestionSubtitle(awaySuggestions)).toBe(
      "20 Oct 2026 · 6.0 km planned",
    );
    expect(
      suggestionSubtitle({ ...awaySuggestions, date: null, distance_m: null }),
    ).toBeUndefined();
  });

  it("says where the routes start and end", () => {
    const data = { ...awaySuggestions, startLabel: "Home" };
    expect(suggestionPlaces(data)).toBe("From Home (given).");
    expect(
      suggestionPlaces({ ...data, startSource: null, endLabel: "Work" }),
    ).toBe("From Home to Work.");
    expect(suggestionPlaces({ ...data, startLabel: null })).toBeNull();
  });
});
