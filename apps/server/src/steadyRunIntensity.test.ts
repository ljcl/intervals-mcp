import { describe, expect, it } from "vitest";
import { steadyRunIntensity } from "./steadyRunIntensity";

const run = (
  id: string,
  zoneSeconds: number[] | null,
  overrides: Partial<Parameters<typeof steadyRunIntensity>[0][number]> = {},
) => ({
  id,
  start_date_local: "2026-06-01T07:00:00",
  type: "Run",
  distance: 10000,
  moving_time: 3600,
  icu_hr_zones: zoneSeconds && [130, 145, 155, 165, 190],
  icu_hr_zone_times: zoneSeconds,
  ...overrides,
});

describe("steadyRunIntensity", () => {
  it("lists runs with over half of their time above zone 2, largest share first", () => {
    const { judged, aboveEasy } = steadyRunIntensity([
      run("easy", [1800, 1000, 800, 0, 0]),
      run("half", [900, 900, 900, 900, 0]),
      run("moderate", [900, 600, 2100, 0, 0]),
      run("hard", [0, 360, 1000, 2000, 240]),
    ]);
    expect(judged).toBe(4);
    expect(aboveEasy.map((r) => [r.activity.id, r.aboveEasyPct])).toEqual([
      ["hard", 90],
      ["moderate", 58.3],
    ]);
  });

  it("does not list a run at exactly half, whatever its parts round to", () => {
    expect(
      steadyRunIntensity([run("half", [500, 500, 499, 501, 0])]).aboveEasy,
    ).toEqual([]);
  });

  it("leaves out ignored heart rate and another zone count than the newest run's", () => {
    const hard = [0, 0, 0, 3600, 0];
    const result = steadyRunIntensity([
      run("older zones", [0, 0, 0, 3600, 0, 0, 0], {
        start_date_local: "2026-05-01T07:00:00",
        icu_hr_zones: [120, 130, 140, 150, 160, 170, 190],
      }),
      run("strap", hard, { icu_ignore_hr: true }),
      run("part", hard, { ignore_parts: [{ hr: true }] }),
      run("kept", hard),
    ]);
    expect(result).toMatchObject({
      judged: 1,
      otherZoneCount: 1,
      ignoredHr: 2,
    });
    expect(result.aboveEasy[0]!.activity.id).toBe("kept");
  });

  it("counts races, rep sessions and runs it cannot judge, and lists none", () => {
    const hard = [0, 0, 0, 3600, 0];
    expect(
      steadyRunIntensity([
        run("race", hard, { race: true }),
        run("reps", hard, { interval_summary: ["6x 2m0s 170bpm"] }),
        run("no zones", null),
        run("strap died", [0, 0, 0, 600, 0]),
      ]),
    ).toEqual({
      judged: 0,
      aboveEasy: [],
      races: 1,
      repSessions: 1,
      noZones: 2,
      otherZoneCount: 0,
      ignoredHr: 0,
    });
  });
});
