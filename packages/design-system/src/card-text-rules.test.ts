import { describe, expect, it } from "vitest";
import { textProblems } from "./card-text-rules";

describe("textProblems", () => {
  it.each([
    ["As of 2026-06-28", 'an ISO date: "2026-06-28"'],
    ["Average 5'16\" /km", 'a pace that is not m:ss: "5\'16"'],
    ["2026/06/28", 'an ISO date: "2026/06/28"'],
    ["Run 1, 1 Jun 26", 'a year of two digits: "1 Jun 26"'],
    ["1 Jun 26, 8 km", 'a year of two digits: "1 Jun 26"'],
    ["9.98km", 'a number joined to its unit: "8km"'],
    ["5:16/km", 'a number joined to its unit: "6/km"'],
    ["1000m", 'a number joined to its unit: "1000m"'],
    ["4.2m/km", 'a number joined to its unit: "4.2m"'],
    ["7.7h", 'a number joined to its unit: "7.7h"'],
    ["18°C", 'a number joined to its unit: "8°C"'],
    ["300W", 'a number joined to its unit: "0W"'],
    ["142bpm", 'a number joined to its unit: "2bpm"'],
  ])("%s", (text, problem) => {
    expect(textProblems(text)).toEqual([problem]);
  });

  it.each([
    "28 Jun 2026",
    "28 Jun 10:30",
    "28 Jun 12 runs",
    "5:16 /km",
    "1:34 /100m",
    "9.98 km",
    "1h 52m",
    "45m",
    "142 bpm",
  ])("takes %s", (text) => {
    expect(textProblems(text)).toEqual([]);
  });
});
