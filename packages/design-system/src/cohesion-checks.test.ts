import { describe, expect, it } from "vitest";
import { textProblems } from "./cohesion-checks";

describe("textProblems", () => {
  it.each([
    ["As of 2026-06-28", 'an ISO date: "2026-06-28"'],
    ["Average 5'16\" /km", 'a pace that is not m:ss: "5\'16"'],
    ["9.98km", 'a number joined to its unit: "8km"'],
    ["142bpm", 'a number joined to its unit: "2bpm"'],
  ])("%s", (text, problem) => {
    expect(textProblems(text)).toEqual([problem]);
  });

  it.each(["28 Jun 2026", "5:16 /km", "9.98 km", "1h 52m", "142 bpm"])(
    "takes %s",
    (text) => {
      expect(textProblems(text)).toEqual([]);
    },
  );
});
