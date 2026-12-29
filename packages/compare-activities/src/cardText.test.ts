import { describe, expect, it } from "vitest";
import { compareDataLongRuns, compareDataWalks } from "./__fixtures__/runs";
import { cardWarnings, elevationNotes, withSideNames } from "./cardText";
import { runSides } from "./runSides";

describe("withSideNames", () => {
  it("names the two as the table does", () => {
    const walks = runSides(
      { name: "A", type: "Walk" },
      { name: "B", type: "Walk" },
      2026,
    );
    expect(
      withSideNames("Activity 1's gain, activity 2 minus activity 1", walks),
    ).toBe("Walk 1's gain, Walk 2 minus Walk 1");
    expect(withSideNames("This activity 12", walks)).toBe("This activity 12");
  });
});

describe("cardWarnings", () => {
  it("leaves out what the title of a pair of walks says", () => {
    expect(compareDataWalks.warnings).toHaveLength(2);
    expect(cardWarnings(compareDataWalks)).toEqual([]);
  });

  it("keeps the type of an activity beside a run, and every other warning", () => {
    const warnings = ["Activity 2 (B) is not a running activity (Walk)"];
    for (const first of ["Run", "WeightTraining"])
      expect(
        cardWarnings({
          activity_1: { name: "A", type: first },
          activity_2: { name: "B", type: first === "Run" ? "Walk" : first },
          warnings,
        }),
      ).toEqual(warnings);
    expect(cardWarnings(compareDataLongRuns)).toEqual(
      compareDataLongRuns.warnings,
    );
  });
});

describe("elevationNotes", () => {
  const { elevation_note: whole, km_comparison: km } = compareDataLongRuns;

  it("says once that the sources differ", () => {
    expect(km?.basis_note).toContain("per-km elevation");
    expect(elevationNotes(whole, km?.basis_note)).toEqual([whole]);
  });

  it("keeps what only the table by km has to say", () => {
    expect(elevationNotes(whole, `${km?.basis_note} Two models.`)).toEqual([
      whole,
      "Two models.",
    ]);
    expect(elevationNotes(null, km?.basis_note)).toEqual([km?.basis_note]);
    expect(elevationNotes(null, null)).toEqual([]);
  });
});
