import { describe, expect, it } from "vitest";
import { fillFor } from "./FillLayout";
import { heightFromHost } from "./useMobileMode";

describe("fillFor", () => {
  it.each([
    ["a phone upright", 390, 844, "tall"],
    ["a phone on its side", 844, 390, "wide"],
    ["a narrow side panel", 320, 720, "tall"],
    ["a desktop window", 1440, 900, "tall"],
    ["a short, narrow panel", 320, 400, "tall"],
    ["no room to fill", 844, 279, null],
  ])("lays out %s", (_name, width, height, fill) => {
    expect(fillFor(width, height)).toBe(fill);
  });
});

describe("heightFromHost", () => {
  it("reads a fixed height only: maxHeight says how far an inline card may grow", () => {
    expect(heightFromHost({ width: 390, height: 844 })).toBe(844);
    expect(heightFromHost({ maxWidth: 390, maxHeight: 844 })).toBeUndefined();
    expect(heightFromHost(undefined)).toBeUndefined();
  });
});
