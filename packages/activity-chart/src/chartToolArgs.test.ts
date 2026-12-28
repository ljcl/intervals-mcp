import { describe, expect, it } from "vitest";
import { parseChartToolArgs } from "./chartToolArgs";

describe("parseChartToolArgs", () => {
  it("reads the id and the view, in any letter case", () => {
    expect(parseChartToolArgs({ activity_id: "i1", view: "Splits" })).toEqual({
      id: "i1",
      view: "splits",
    });
  });

  it.each([undefined, null, "map", 3])(
    "opens on the streams for %s",
    (view) => {
      expect(parseChartToolArgs({ id: "i1", view })?.view).toBe("streams");
    },
  );

  it("is null without an id", () => {
    expect(parseChartToolArgs({ view: "reps" })).toBeNull();
  });
});
