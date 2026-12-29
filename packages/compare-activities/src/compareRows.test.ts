import { describe, expect, it } from "vitest";
import {
  compareData,
  compareDataLongRuns,
  compareDataManualSide,
  compareDataWalks,
} from "./__fixtures__/runs";
import { type CompareRow, compareRows } from "./compareRows";
import { type CompareData } from "./types";

const row = (compare: CompareData, key: CompareRow["key"]) =>
  compareRows(compare).find((r) => r.key === key);

describe("compareRows", () => {
  it("puts the rows that answer the question first", () => {
    expect(compareRows(compareData).map((r) => r.key)).toEqual([
      "pace",
      "hr",
      "efficiency",
      "time",
      "distance",
      "climb",
      "cadence",
    ]);
  });

  it("gives the server's differences and its words for them", () => {
    expect(row(compareData, "pace")).toEqual({
      key: "pace",
      label: "Pace",
      unit: "/km",
      a: "5:16",
      b: "5:00",
      change: "-0:16",
      word: "faster",
    });
    expect(row(compareData, "efficiency")).toMatchObject({
      a: "1.23",
      b: "1.23",
      change: "+0.1%",
      word: "unchanged",
    });
    expect(row(compareDataLongRuns, "distance")).toMatchObject({
      a: "21.49",
      b: "21.76",
      change: "+0.27",
    });
  });

  it("has no change for time: the server sends none", () => {
    expect(row(compareData, "time")).toMatchObject({
      a: "52:30",
      b: "50:00",
      change: null,
    });
  });
});

describe("compareRows speed for non-run pairs (#315)", () => {
  it("gives two walks a Speed row in the text's km/h, with no change", () => {
    expect(row(compareDataWalks, "pace")).toBeUndefined();
    expect(row(compareDataWalks, "speed")).toEqual({
      key: "speed",
      label: "Speed",
      unit: "km/h",
      a: "5.2",
      b: "5.0",
      change: null,
    });
  });

  it("gives two swims a /100m Pace row", () => {
    const swims: CompareData = {
      ...compareDataWalks,
      activity_1: {
        ...compareDataWalks.activity_1,
        type: "Swim",
        speed_kmh: null,
        pace_min_per_100m: "1:52",
      },
      activity_2: {
        ...compareDataWalks.activity_2,
        type: "Swim",
        speed_kmh: null,
        pace_min_per_100m: "1:48",
      },
    };
    expect(row(swims, "speed")).toMatchObject({
      label: "Pace",
      unit: "/100m",
      a: "1:52",
      b: "1:48",
      change: null,
    });
    expect(row(swims, "cadence")?.unit).toBe("strokes/min");
  });

  it("gives a run against a walk km/h on both sides, the run's from distance over time", () => {
    const mixed: CompareData = {
      ...compareDataWalks,
      activity_1: compareData.activity_1,
    };
    // 9.97 km in 3150 s is 11.4 km/h.
    expect(row(mixed, "speed")).toMatchObject({
      label: "Speed",
      unit: "km/h",
      a: "11.4",
      b: "5.0",
    });
  });

  it("keeps two runs on the pace row alone", () => {
    expect(row(compareData, "pace")).toBeDefined();
    expect(row(compareData, "speed")).toBeUndefined();
  });
});

describe("compareRows climb (#513)", () => {
  it("shows both gains and the difference when both sides have one", () => {
    expect(row(compareData, "climb")).toEqual({
      key: "climb",
      label: "Climb",
      unit: "m",
      a: "84",
      b: "82",
      change: "-2",
    });
  });

  it("has no row when a side has no elevation data, not a 0 m one", () => {
    expect(row(compareDataManualSide, "climb")).toBeUndefined();
  });
});
