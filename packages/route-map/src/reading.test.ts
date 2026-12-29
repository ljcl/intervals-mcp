import { describe, expect, it } from "vitest";
import { gappyStreamActivity, summarisedRun } from "./__fixtures__/routes";
import { buildMetricSeries } from "./metrics";
import { readingAt, readingText } from "./reading";

const at = (index: number, data = summarisedRun) =>
  readingAt(index, data.streams, buildMetricSeries(data));

describe("readingAt", () => {
  it("gives the place, the time and every metric", () => {
    const reading = at(20);
    expect(reading.where).toMatch(/^\d\.\d\d km · \d\d:\d\d$/);
    expect(reading.values.map((v) => v.label)).toEqual(
      buildMetricSeries(summarisedRun).map((s) => s.shortLabel),
    );
  });

  it("leaves out only the value that has a gap", () => {
    const labels = at(35, gappyStreamActivity).values.map((v) => v.label);
    const all = at(20, gappyStreamActivity).values.map((v) => v.label);
    expect(labels).toHaveLength(all.length - 1);
  });

  it("holds without a distance or a time", () => {
    expect(readingAt(0, undefined, [])).toEqual({ where: "", values: [] });
    expect(readingText(readingAt(0, undefined, []))).toBe("");
  });
});

describe("readingText", () => {
  it("is one line", () => {
    expect(
      readingText({
        where: "2.10 km",
        values: [{ key: "pace", label: "Pace", text: "5:16 /km" }],
      }),
    ).toBe("2.10 km, Pace 5:16 /km");
  });
});
