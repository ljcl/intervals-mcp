/** Unit tests for story-shots.ts. Runs on `bun test scripts`. */
import { describe, expect, test } from "bun:test";
import {
  describeChange,
  pairFailure,
  parseArgs,
  shootAll,
  unknownIds,
} from "./story-shots";
import { shownState, storyUrl } from "./storybook-browser";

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
    expect(describeChange(null)).toBe("new, on this side only");
    expect(describeChange(0)).toBe("same");
    expect(describeChange(0.00001)).toBe("<0.1% changed");
    expect(describeChange(0.1942)).toBe("19.4% changed");
  });
});

describe("pairFailure", () => {
  const png = { png: Buffer.from("") };

  test("a story that throws is not one that the ref does not have", () => {
    expect(pairFailure({ absent: "not in main" }, png)).toBeNull();
    expect(pairFailure(png, png)).toBeNull();
    expect(pairFailure(png, { error: "boom" })).toBe("failed now: boom");
    expect(pairFailure({ error: "old" }, { error: "boom" })).toBe(
      "failed before: old; failed now: boom",
    );
  });
});

test("shootAll goes on after a story that throws, and names it", async () => {
  const drawn: string[] = [];
  const failed: string[] = [];
  const ids = ["a", "b", "c", "d", "e", "f", "g"];
  await shootAll(
    ids,
    async (id) => {
      if (id === "b") throw new Error("Execution context was destroyed\nlog");
      drawn.push(id);
    },
    (id, reason) => failed.push(`${id}: ${reason}`),
  );
  expect(drawn).toEqual(["a", "c", "d", "e", "f", "g"]);
  expect(failed).toEqual(["b: Execution context was destroyed"]);
});

test("shownState waits for the story, and not for the spinner", () => {
  const state = (shown: string, filled: boolean) =>
    shownState({
      body: { classList: { contains: (name: string) => name === shown } },
      querySelector: () => ({ hasChildNodes: () => filled }),
    } as unknown as Document);
  expect(state("sb-show-preparing-story", false)).toBeNull();
  expect(state("sb-show-main", false)).toBeNull();
  expect(state("sb-show-main", true)).toBe("story");
  expect(state("sb-show-errordisplay", false)).toBe("error");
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
