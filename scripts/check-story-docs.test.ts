/** Unit tests for check-story-docs.ts. Runs on `bun test scripts`. */
import { describe, expect, test } from "bun:test";
import { storyDocs } from "./check-story-docs";

const story = (title: string) => ({ type: "story", title });
const docs = (title: string) => ({ type: "docs", title });

describe("storyDocs", () => {
  test("passes when each component has a Docs page", () => {
    const entries = {
      "pill--a": story("UI/Pill"),
      "pill--b": story("UI/Pill"),
      "pill--docs": docs("UI/Pill"),
    };
    expect(storyDocs({ entries })).toEqual({ components: 1, missing: [] });
  });

  test("names each component with no Docs page once, sorted", () => {
    const entries = {
      "tooltip--a": story("UI/Tooltip"),
      "legend--a": story("UI/Legend"),
      "legend--b": story("UI/Legend"),
      "pill--a": story("UI/Pill"),
      "pill--docs": docs("UI/Pill"),
    };
    expect(storyDocs({ entries })).toEqual({
      components: 3,
      missing: ["UI/Legend", "UI/Tooltip"],
    });
  });

  test("does not count a standalone docs page as a component", () => {
    const entries = { "introduction--docs": docs("Introduction") };
    expect(storyDocs({ entries })).toEqual({ components: 0, missing: [] });
  });
});
