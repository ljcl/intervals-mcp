/** Unit tests for story-shots.ts. Runs on `bun test scripts`. */
import { describe, expect, test } from "bun:test";
import { describeChange, parseArgs, unknownIds } from "./story-shots";
import { storyUrl } from "./storybook-browser";

describe("parseArgs", () => {
  test("reads ids and flags in any order", () => {
    const options = parseArgs(["a--b", "--compare", "main", "--dark", "c--d"]);
    expect(options.storyIds).toEqual(["a--b", "c--d"]);
    expect(options.compare).toBe("main");
    expect(options.globals).toEqual(["backgrounds.value:dark"]);
  });

  test("refuses an unknown flag and a flag with no value", () => {
    expect(() => parseArgs(["--drak"])).toThrow("Unknown flag: --drak");
    expect(() => parseArgs(["a--b", "--compare"])).toThrow(
      "--compare needs a value",
    );
  });
});

describe("unknownIds", () => {
  const known = ["app--default", "app--switching-mobile", "pill--dark"];

  test("passes ids that exist", () => {
    expect(unknownIds(["app--default", "pill--dark"], known)).toEqual([]);
  });

  test("offers the same component, the asked name first", () => {
    expect(unknownIds(["app--mobile"], known)).toEqual([
      { id: "app--mobile", near: ["app--switching-mobile", "app--default"] },
    ]);
  });

  test("offers the name in other components when the component is wrong", () => {
    expect(unknownIds(["pil--dark", "nothing"], known)).toEqual([
      { id: "pil--dark", near: ["pill--dark"] },
      { id: "nothing", near: [] },
    ]);
  });
});

describe("describeChange", () => {
  test("says how much of a pair differs", () => {
    expect(describeChange(null)).toBe("on one side only");
    expect(describeChange(0)).toBe("same");
    expect(describeChange(0.00001)).toBe("<0.1% changed");
    expect(describeChange(0.1942)).toBe("19.4% changed");
  });
});

test("storyUrl joins globals and args as Storybook reads them", () => {
  const url = new URL(
    storyUrl("http://x", "a--b", {
      globals: ["backgrounds.value:dark", "hostTheme:claude"],
      args: ["width:320"],
    }),
  );
  expect(url.searchParams.get("globals")).toBe(
    "backgrounds.value:dark;hostTheme:claude",
  );
  expect(url.searchParams.get("args")).toBe("width:320");
});
