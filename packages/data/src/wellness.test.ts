import { describe, expect, it } from "vitest";
import { type UsualRange, usualRangeText } from "./wellness";

const range: UsualRange = {
  avg7d: 41.2,
  days7d: 7,
  avg60d: 43,
  days60d: 58,
  usualLow: 38,
  usualHigh: 48,
  status: "within",
};

describe("usualRangeText", () => {
  it("places the 7-day average against your usual range, with the day counts", () => {
    expect(usualRangeText(range, "ms")).toBe(
      "7-day average 41.2 ms (7 of 7 days), within your usual range 38.0 to 48.0 ms (60-day average 43.0 ms, 58 of 60 days)",
    );
  });

  it("says just above or just below when the average shows the same as the edge", () => {
    expect(
      usualRangeText({ ...range, avg7d: 48, status: "above" }, "ms"),
    ).toContain("just above your usual range 38.0 to 48.0 ms");
    expect(
      usualRangeText({ ...range, avg7d: 38, status: "below" }, "ms"),
    ).toContain("just below your usual range 38.0 to 48.0 ms");
    expect(
      usualRangeText({ ...range, avg7d: 48.1, status: "above" }, "ms"),
    ).toContain("(7 of 7 days), above your usual range");
    expect(
      usualRangeText({ ...range, avg7d: 48, status: "within" }, "ms"),
    ).toContain("(7 of 7 days), within your usual range");
  });

  it("says which side has too few days", () => {
    expect(
      usualRangeText({ ...range, avg7d: null, days7d: 3, status: null }, "ms"),
    ).toBe(
      "no 7-day average (3 of 7 days have a value, 4 needed); your usual range 38.0 to 48.0 ms (60-day average 43.0 ms, 58 of 60 days)",
    );
    expect(
      usualRangeText(
        {
          ...range,
          avg60d: null,
          usualLow: null,
          usualHigh: null,
          days60d: 29,
          status: null,
        },
        "ms",
      ),
    ).toBe(
      "7-day average 41.2 ms (7 of 7 days); no usual range yet (29 of 60 days have a value, 30 needed)",
    );
  });
});
