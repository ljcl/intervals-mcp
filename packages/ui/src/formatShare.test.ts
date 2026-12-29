import { describe, expect, it } from "vitest";
import { formatShare } from "./formatShare";

describe("formatShare", () => {
  it("rounds, and never prints 0% for a share that is not zero", () => {
    expect(formatShare(22.5)).toBe("23%");
    expect(formatShare(0.4)).toBe("<1%");
    expect(formatShare(0)).toBe("0%");
  });
});
