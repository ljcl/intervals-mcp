import { describe, expect, it } from "vitest";
import {
  type IntervalsActivity,
  type IntervalsAthletePaceCurves,
} from "./intervalsClient";
import { predictionSources, predictRace } from "./racePrediction";
import {
  curveIdsBefore,
  predictBefore,
  predictionRecord,
  raceCandidates,
} from "./racePredictionHistory";

const run = (
  id: string,
  date: string,
  km: number,
  seconds: number,
  overrides: Partial<IntervalsActivity> = {},
) =>
  ({
    id,
    start_date_local: `${date}T07:00:00`,
    type: "Run",
    distance: km * 1000,
    moving_time: seconds,
    elapsed_time: seconds,
    ...overrides,
  }) as IntervalsActivity;

/** Both curves of a race day hold the given efforts. */
function curves(
  raceDate: string,
  efforts: { id: string; date: string; m: number; s: number }[],
): IntervalsAthletePaceCurves {
  const { all, recent } = curveIdsBefore(raceDate);
  const list = [all, recent].map((id) => ({
    id,
    distance: efforts.map((e) => e.m),
    values: efforts.map((e) => e.s),
    activity_id: efforts.map((e) => e.id),
  }));
  return {
    list,
    activities: Object.fromEntries(
      efforts.map((e) => [
        e.id,
        { name: e.id, start_date_local: `${e.date}T07:00:00` },
      ]),
    ),
  } as unknown as IntervalsAthletePaceCurves;
}

describe("curveIdsBefore", () => {
  it("ends both windows on the day before the race", () => {
    expect(curveIdsBefore("2026-08-30")).toEqual({
      all: "r.2000-01-01.2026-08-29",
      recent: "r.2026-06-01.2026-08-29",
    });
  });
});

describe("predictBefore", () => {
  const race = run("race", "2026-08-30", 10, 2700);
  const earlier = { id: "a", date: "2026-08-10", m: 5000, s: 1400 };

  it("predicts the race's own distance from the earlier effort", () => {
    const prediction = predictBefore(race, curves("2026-08-30", [earlier]))!;
    expect(prediction.predictedSeconds).toBe(Math.round(1400 * 2 ** 1.06));
    expect(prediction.primary.ageDays).toBe(20);
  });

  it("never uses the race, or any other run of that day or later", () => {
    const clean = predictBefore(race, curves("2026-08-30", [earlier]));
    const dirty = predictBefore(
      race,
      curves("2026-08-30", [
        earlier,
        { id: "race", date: "2026-08-30", m: 10000, s: 2700 },
        { id: "same day", date: "2026-08-30", m: 1500, s: 330 },
        { id: "later", date: "2026-09-10", m: 5000, s: 1200 },
      ]),
    );
    expect(dirty).toEqual(clean);
  });

  it("has nothing to say for a first run", () => {
    expect(predictBefore(race, curves("2026-08-30", []))).toBeNull();
  });

  it("follows get-race-prediction's own rules for the same efforts", () => {
    const efforts = [
      earlier,
      { id: "b", date: "2026-07-20", m: 10000, s: 3000 },
      { id: "easy", date: "2026-08-20", m: 10000, s: 4200 },
    ];
    const c = curves("2026-08-30", efforts);
    const {
      used,
      efforts: raw,
      leftOut,
      slowSideNote,
    } = predictionSources(c.activities, c.list[0], c.list[1], "2026-08-30");
    expect(predictBefore(race, c)).toEqual(
      predictRace(used, 10000, "race", "2026-08-30", {
        efforts: raw,
        leftOut,
        slowSideNote,
      }),
    );
  });
});

describe("predictionRecord", () => {
  it("says nothing under 3 races", () => {
    expect(predictionRecord([5, -5])).toBeNull();
  });

  it("gives the average difference and the average size", () => {
    expect(predictionRecord([6, -3, 3])).toEqual({
      races: 3,
      meanPct: 2,
      meanAbsPct: 4,
      slower: 2,
      faster: 1,
    });
  });
});

describe("raceCandidates", () => {
  const hard = {
    icu_hr_zones: [130, 145, 155, 165, 190],
    icu_hr_zone_times: [0, 0, 300, 2700, 0],
  };
  const easy = { ...hard, icu_hr_zone_times: [0, 2700, 300, 0, 0] };
  const ids = (runs: IntervalsActivity[]) =>
    raceCandidates(runs).map((a) => a.id);

  it("finds the fastest hard run of the weeks around it", () => {
    expect(
      ids([
        run("race", "2026-05-01", 10, 2700, hard),
        run("slower", "2026-05-20", 10, 3000, hard),
        run("far away and slower", "2026-08-01", 10, 3100, hard),
      ]),
    ).toEqual(["far away and slower", "race"]);
  });

  it("finds a marathon that Riegel rates below a faster short run", () => {
    expect(
      ids([
        run("marathon", "2026-08-30", 42.8, 13920, hard),
        run("14 km", "2026-08-09", 13.9, 3975, hard),
      ]),
    ).toEqual(["marathon", "14 km"]);
  });

  it("leaves out marked races, rep sessions, easy, short and unreadable runs", () => {
    expect(
      ids([
        run("marked", "2026-01-01", 10, 2700, { ...hard, race: true }),
        run("reps", "2026-03-01", 10, 2700, {
          ...hard,
          interval_summary: ["6x 2m0s 170bpm"],
        }),
        run("easy", "2026-05-01", 10, 3600, easy),
        run("short", "2026-07-01", 3, 700, hard),
        run("strava", "2026-09-01", 10, 2700, { source: "STRAVA" }),
        run("ride", "2026-11-01", 40, 4000, { type: "Ride" }),
      ]),
    ).toEqual([]);
  });
});
