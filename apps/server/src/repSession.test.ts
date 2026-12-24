import { describe, expect, it } from "vitest";
import activitiesFixture from "./__fixtures__/intervals/activities.json";
import hilly from "./__fixtures__/intervals/activity-hilly.json";
import multilap from "./__fixtures__/intervals/activity-multilap.json";
import paceZones from "./__fixtures__/intervals/activity-pace-zones.json";
import { isRepSession, type RepSessionRow } from "./repSession";

const row = (
  km: number,
  minutes: number,
  interval_summary: string[],
): RepSessionRow => ({
  distance: km * 1000,
  moving_time: minutes * 60,
  interval_summary,
});

describe("isRepSession on the fixtures", () => {
  it("reads every run as steady: each repeated group is 1 km auto-laps", () => {
    const rows = [
      ...activitiesFixture.filter((a) => a.type === "Run"),
      hilly,
      multilap,
      paceZones,
    ];
    // Without this the test would pass on runs with no repeated group.
    expect(
      rows
        .flatMap((a) => a.interval_summary ?? [])
        .filter((s) => Number.parseInt(s, 10) > 1),
    ).toEqual([
      "10x 4m57s 175bpm",
      "5x 4m51s 164bpm",
      "5x 4m47s 176bpm",
      "42x 5m26s 167bpm",
      "10x 4m57s 175bpm",
      "5x 5m37s 160bpm",
    ]);
    expect(rows.filter(isRepSession).map((a) => a.id)).toEqual([]);
  });

  it("keeps a swim's repeated sets, whose summary gives metres", () => {
    const swims = activitiesFixture.filter((a) => a.type === "Swim");
    expect(swims.map(isRepSession)).toEqual([true, true]);
  });
});

describe("isRepSession: a steady run cut by walk breaks is not reps", () => {
  // Invented: 13 laps in 12 groups that cover all 80 minutes.
  const uneven = [
    "1x 14m24s 146bpm",
    "1x 55s 138bpm",
    "1x 5m22s 150bpm",
    "2x 28s 141bpm",
    "1x 1m40s 144bpm",
    "1x 18m6s 153bpm",
    "1x 3m35s 152bpm",
    "1x 1m20s 143bpm",
    "1x 10m50s 155bpm",
    "1x 2m43s 156bpm",
    "1x 2m10s 147bpm",
    "1x 18m0s 158bpm",
  ];

  it("reads uneven laps that cover the whole run as steady", () => {
    expect(isRepSession(row(13, 80, uneven))).toBe(false);
  });

  it("keeps a run with a group of 3 as reps", () => {
    const three = uneven.with(3, "3x 28s 172bpm");
    expect(isRepSession(row(13, 80, three))).toBe(true);
  });

  it("keeps a run whose recoveries are left out as reps", () => {
    expect(isRepSession(row(15, 95, uneven))).toBe(true);
  });

  it("keeps a run with fewer laps as reps", () => {
    const few = ["1x 20m0s 150bpm", "2x 5m0s 165bpm", "1x 12m0s 152bpm"];
    expect(isRepSession(row(7.2, 42, few))).toBe(true);
  });

  it("keeps a pyramid with standing rests as reps", () => {
    const pyramid = [
      "1x 10m0s 135bpm",
      "2x 1m0s 165bpm",
      "2x 2m0s 168bpm",
      "2x 3m0s 170bpm",
      "2x 4m0s 172bpm",
      "1x 5m0s 174bpm",
      "1x 9m0s 142bpm",
    ];
    expect(isRepSession(row(9.5, 44, pyramid))).toBe(true);
  });

  it.each([
    ["distance", ["40s", "1m24s", "2m10s", "2m57s", "3m45s", "4m34s"], 35],
    ["time", ["1m0s", "2m0s", "3m0s", "4m0s", "5m0s", "6m0s"], 40.5],
  ])("keeps a %s ladder with standing rests as reps", (_, reps, minutes) => {
    const ladder = [
      "1x 10m0s 135bpm",
      ...reps.map((time) => `1x ${time} 168bpm`),
      "1x 9m0s 142bpm",
    ];
    expect(isRepSession(row(8, minutes, ladder))).toBe(true);
  });
});

describe("isRepSession: auto-laps are not reps", () => {
  // Invented runs.
  it.each<[string, RepSessionRow]>([
    ["exact km", row(10, 55, ["10x 5m30s 150bpm"])],
    ["a watch that reads just short", row(9.97, 55, ["10x 5m30s 150bpm"])],
    ["a long part km", row(10.9, 60, ["10x 5m30s 150bpm", "1x 4m57s 155bpm"])],
    [
      "two groups when the pace changes",
      row(12.3, 64.5, [
        "7x 5m30s 148bpm",
        "5x 4m50s 162bpm",
        "1x 1m28s 165bpm",
      ]),
    ],
    [
      "three groups, a different pace each",
      row(15, 82, ["6x 5m50s 145bpm", "5x 5m25s 152bpm", "4x 5m0s 160bpm"]),
    ],
    [
      "one km with a long stop or a steep hill",
      row(10.2, 53, ["9x 5m5s 150bpm", "1x 7m10s 148bpm", "1x 1m1s 152bpm"]),
    ],
    [
      "one km of a long run missing from the groups",
      row(30.1, 165, ["29x 5m30s 150bpm", "1x 33s 158bpm"]),
    ],
    [
      "mile laps with a part mile",
      row(10, 55, ["6x 8m51s 150bpm", "1x 1m53s 155bpm"]),
    ],
    [
      "1 km laps over an hour a group",
      row(3, 186, ["2x 1h2m0s 90bpm", "1x 1h2m0s 90bpm"]),
    ],
    [
      "two km that hold long stops, in elapsed time",
      row(10, 56, ["8x 5m30s 150bpm", "2x 7m10s 146bpm"]),
    ],
    [
      "a run that speeds up a lot, with the heart rate rising",
      row(12, 64, ["6x 5m45s 146bpm", "6x 4m55s 164bpm"]),
    ],
    [
      "stops that lower the heart rate too",
      row(10, 50, ["1x 8m0s 130bpm", "8x 5m0s 150bpm", "1x 8m0s 130bpm"]),
    ],
    [
      "an easy first 2 km",
      row(12, 61.4, ["2x 5m42s 128bpm", "10x 5m0s 150bpm"]),
    ],
    ["a fast finish", row(16, 86.7, ["14x 5m30s 146bpm", "2x 4m50s 167bpm"])],
    [
      "a progression run",
      row(12, 66, ["4x 6m0s 138bpm", "4x 5m30s 148bpm", "4x 5m0s 160bpm"]),
    ],
    // Accepted: a float only a little easier than the reps, by pace and heart.
    [
      "1 km on, 1 km slightly easier",
      row(10, 43.75, ["5x 4m0s 170bpm", "5x 4m45s 158bpm"]),
    ],
    // The accepted cost: nothing in the row separates this from auto-laps.
    [
      "1 km reps with standing rests and no warm-up",
      row(5.02, 20.3, ["5x 4m0s 172bpm"]),
    ],
  ])("%s", (_, run) => {
    expect(isRepSession(run)).toBe(false);
  });
});

describe("isRepSession: real sessions stay reps", () => {
  it.each<[string, RepSessionRow]>([
    [
      // 2 km easy, 10 x 1 km at 4:00 with 400 m jogs, 2 km easy.
      "10 x 1 km with warm-up, jogs and cool-down",
      row(17.6, 86.4, [
        "1x 11m30s 135bpm",
        "10x 4m0s 172bpm",
        "1x 11m30s 142bpm",
      ]),
    ],
    [
      "10 x 1 km with 100 m walk recoveries only",
      row(10.9, 49, ["10x 4m0s 172bpm"]),
    ],
    ["800 m reps with standing rests", row(6.4, 27, ["8x 3m22s 172bpm"])],
    ["1 km reps with 60 m walks", row(7.45, 34, ["7x 4m0s 172bpm"])],
    ["reps with slow walks in place", row(8.1, 38, ["8x 4m0s 172bpm"])],
    [
      "5 x 1 km inside an 8 km run",
      row(8, 39.5, ["1x 9m0s 138bpm", "5x 4m0s 170bpm", "1x 1m48s 150bpm"]),
    ],
    [
      "5 x 1 km with a 1 km warm-up and cool-down",
      row(8, 39.5, ["1x 6m0s 138bpm", "5x 4m0s 170bpm", "1x 6m0s 150bpm"]),
    ],
    [
      "10 x 1 km with standing rests, warm-up and cool-down in 1 km laps",
      row(14, 63, ["2x 5m45s 138bpm", "10x 4m0s 172bpm", "2x 5m45s 145bpm"]),
    ],
    [
      "1 km reps with a warm-up and cool-down only 24% slower",
      row(12, 55, ["2x 5m15s 140bpm", "8x 4m15s 170bpm", "2x 5m15s 148bpm"]),
    ],
    [
      "1 km fast, 1 km float",
      row(10, 45, ["5x 3m50s 172bpm", "5x 5m10s 155bpm"]),
    ],
    [
      // 10 min easy each side, 60 s jogs of 130 m.
      "5 x 1 mile with short jogs",
      row(12.1, 56.5, [
        "1x 10m0s 138bpm",
        "5x 6m30s 170bpm",
        "1x 10m0s 145bpm",
      ]),
    ],
    [
      "400 m reps",
      row(9.8, 52, ["1x 12m0s 135bpm", "12x 1m32s 176bpm", "1x 10m0s 140bpm"]),
    ],
    [
      "400 m reps with the jogs listed",
      row(9.8, 52, [
        "1x 12m0s 135bpm",
        "12x 1m32s 176bpm",
        "11x 1m5s 150bpm",
        "1x 10m0s 140bpm",
      ]),
    ],
    [
      "5 min reps about 1 km long, with jogs",
      row(9.6, 51.5, ["1x 10m0s 135bpm", "6x 5m0s 168bpm", "1x 5m0s 142bpm"]),
    ],
    [
      "3 x 10 min",
      row(12, 62, ["1x 15m0s 135bpm", "3x 10m0s 168bpm", "1x 10m0s 142bpm"]),
    ],
    [
      "two long efforts that do not repeat",
      row(8, 42, ["1x 20m0s 150bpm", "1x 15m0s 165bpm"]),
    ],
    ["reps in metres", row(5, 25, ["5x 1000m 170bpm"])],
  ])("%s", (_, run) => {
    expect(isRepSession(run)).toBe(true);
  });
});

describe("isRepSession with little to go on", () => {
  it("is false with no summary, one interval or no count", () => {
    expect(isRepSession({ interval_summary: null })).toBe(false);
    expect(isRepSession(row(10, 55, []))).toBe(false);
    expect(isRepSession(row(10, 55, ["1x 55m0s 150bpm"]))).toBe(false);
    expect(isRepSession(row(10, 55, ["warm-up", "x 4m 170bpm"]))).toBe(false);
  });

  it("keeps repeated intervals as reps with no distance or time to test", () => {
    const interval_summary = ["10x 5m30s 150bpm"];
    expect(isRepSession({ distance: 10000, interval_summary })).toBe(true);
    expect(isRepSession({ moving_time: 3300, interval_summary })).toBe(true);
  });
});
