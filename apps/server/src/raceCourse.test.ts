import { describe, expect, it } from "vitest";
import { planningFactor } from "./hillAnalysis";
import {
  buildRaceCourse,
  type CourseSection,
  courseLengthWarning,
  courseMismatch,
  courseTimes,
  MAX_MAIN_CLIMBS,
  routeElevationSource,
} from "./raceCourse";
import { buildSplits } from "./racePrediction";
import { type StoredSegment } from "./routeStore";

/** Legs of [metres, grade %] as a section, one point each 10 m. */
function section(legs: [number, number][], base = 50): CourseSection {
  const distance = [0];
  const altitude = [base];
  for (const [metres, grade] of legs) {
    for (let d = 0; d < metres; d += 10) {
      distance.push(distance.at(-1)! + 10);
      altitude.push(altitude.at(-1)! + grade / 10);
    }
  }
  return { distance, altitude };
}

const table = (
  course: ReturnType<typeof buildRaceCourse>,
  meters: number,
  seconds: number,
) =>
  buildSplits(
    seconds,
    meters,
    "km",
    0,
    courseTimes(course, meters, seconds, true).shareAt,
  );

describe("planningFactor", () => {
  it("is 1 on the flat and follows the measured points", () => {
    expect(planningFactor(0)).toBe(1);
    expect(planningFactor(6)).toBeCloseTo(1.23 / 0.99, 6);
    expect(planningFactor(-18)).toBeCloseTo(1.02 / 0.99, 6);
    expect(planningFactor(18)).toBeCloseTo(2.1 / 0.99, 6);
  });

  it("is linear between the points and past the last one", () => {
    expect(planningFactor(7.5)).toBeCloseTo((1.23 + 1.4) / 2 / 0.99, 6);
    expect(planningFactor(21)).toBeCloseTo((2.1 + 0.25) / 0.99, 6);
  });

  it("gives back little time on a descent", () => {
    expect(planningFactor(-9)).toBeGreaterThan(0.85);
  });
});

describe("buildRaceCourse", () => {
  it("keeps a stepped climb whole", () => {
    const steps = Array.from({ length: 10 }, (): [number, number][] => [
      [300, 3],
      [200, 1.5],
    ]).flat();
    const { climbs } = buildRaceCourse([
      section([[2000, 0], ...steps, [3000, 0]]),
    ]);
    expect(climbs).toHaveLength(1);
    expect(climbs[0]!.gainM).toBeGreaterThan(115);
  });

  it("lists a steep climb that a long false flat follows", () => {
    const { climbs } = buildRaceCourse([
      section([
        [2000, 0],
        [600, 8],
        [5000, 1.1],
        [2400, 0],
      ]),
    ]);
    expect(climbs).toHaveLength(1);
    expect(climbs[0]!.gainM).toBeGreaterThan(45);
    expect(climbs[0]!.avgGradePct).toBeGreaterThan(6);
  });

  it("costs a track with few points as the same hills with many", () => {
    // The router stores a point only where its line turns.
    const sparse = buildRaceCourse([
      {
        distance: [0, 4000, 5000, 6000, 10_000],
        altitude: [0, 0, 50, 0, 0],
      },
    ]);
    const dense = buildRaceCourse([
      section([
        [4000, 0],
        [1000, 5],
        [1000, -5],
        [4000, 0],
      ]),
    ]);
    expect(sparse.meanFactor).toBeCloseTo(dense.meanFactor, 4);
    expect(sparse.costAt(5000)).toBeCloseTo(dense.costAt(5000), 0);
    expect(sparse.lengthM).toBe(10_000);
    const [climb] = courseTimes(sparse, 10_000, 3000, false).climbs;
    expect(climb!.extraSeconds).toBeGreaterThan(40);
  });

  it("gives the even table on a flat course", () => {
    const course = buildRaceCourse([section([[10_000, 0]])]);
    expect(course.meanFactor).toBe(1);
    expect(course.climbs).toEqual([]);
    expect(table(course, 10_000, 2703).splits).toEqual(
      buildSplits(2703, 10_000, "km").splits,
    );
  });

  it("slows a climb, speeds a descent and ends on the target", () => {
    const course = buildRaceCourse([
      section([
        [2000, 0],
        [1000, 5],
        [1000, -5],
        [1000, 0],
      ]),
    ]);
    const { splits } = table(course, 5000, 1500);
    expect(splits.at(-1)!.cumulativeSeconds).toBe(1500);
    expect(splits[2]!.paceSecPerUnit).toBeGreaterThan(
      splits[0]!.paceSecPerUnit + 30,
    );
    expect(splits[3]!.paceSecPerUnit).toBeLessThan(splits[0]!.paceSecPerUnit);
    expect(course.climbM).toBeCloseTo(50, 6);
    expect(course.descentM).toBeCloseTo(50, 6);
    expect(course.reliefBetween(2000, 2500).climbM).toBeCloseTo(25, 6);
    expect(course.reliefBetween(0, 2000)).toEqual({ climbM: 0, descentM: 0 });
  });

  it("lists a climb with its place, gain and extra seconds", () => {
    const course = buildRaceCourse([
      section([
        [2000, 0],
        [1000, 5],
        [2000, 0],
      ]),
    ]);
    const times = courseTimes(course, 5000, 1500, true);
    expect(times.climbs).toHaveLength(1);
    const [climb] = times.climbs;
    expect(climb!.fromKm).toBeCloseTo(2, 1);
    expect(climb!.toKm).toBeCloseTo(3, 1);
    expect(Math.round(climb!.gainM)).toBeGreaterThanOrEqual(49);
    // The only hill of the course is all of its cost.
    expect(climb!.extraSeconds).toBeCloseTo(times.costSeconds, -0.5);
    expect(times.costSeconds).toBeCloseTo(
      1500 - times.flatEquivalentSeconds!,
      6,
    );
  });

  it("keeps the highest climbs, in course order, and counts the rest", () => {
    const legs = Array.from({ length: MAX_MAIN_CLIMBS + 2 }, (_, i) => [
      [500, 3 + i / 2],
      [500, -(3 + i / 2)],
    ]).flat() as [number, number][];
    const course = buildRaceCourse([section(legs)]);
    expect(course.climbs).toHaveLength(MAX_MAIN_CLIMBS);
    expect(course.climbsLeftOut).toBe(2);
    expect(course.climbs[0]!.startM).toBeCloseTo(2000, -2);
    const starts = course.climbs.map((c) => c.startM);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it("does not read a jump between two altitude sources as a climb", () => {
    const flat = section([[1000, 0]]);
    const course = buildRaceCourse([
      flat,
      { ...section([[1000, 0]], 90), joinM: 20 },
    ]);
    expect(course.lengthM).toBe(2020);
    expect(course.meanFactor).toBe(1);
    expect(course.climbM).toBe(0);
  });

  it("is flat, with a warning, where a section has no altitude", () => {
    const blank = { ...section([[1000, 0]]), altitude: undefined };
    const course = buildRaceCourse([section([[1000, 4]]), blank]);
    expect(course.warnings).toEqual([expect.stringContaining("km 1 to 2")]);
    expect(course.reliefBetween(1000, 2000).climbM).toBe(0);
    const allNull = buildRaceCourse([
      { distance: [0, 1000], altitude: [null, null] },
    ]);
    expect(allNull.meanFactor).toBe(1);
    expect(allNull.warnings).toHaveLength(1);
  });

  it("warns for noisy altitude", () => {
    const noisy = section([[2000, 0]]);
    noisy.altitude = noisy.altitude!.map((a, i) => a! + (i % 6 < 3 ? 2 : -2));
    expect(buildRaceCourse([noisy]).warnings[0]).toContain("noisy");
  });

  it("refuses a course with no distance", () => {
    expect(() =>
      buildRaceCourse([{ distance: [null], altitude: undefined }]),
    ).toThrow(RangeError);
  });
});

describe("courseTimes", () => {
  const course = buildRaceCourse([
    section([
      [5000, 3],
      [5150, 0],
    ]),
  ]);

  it("scales a course that is not the official length", () => {
    const { splits } = table(course, 10_000, 3000);
    expect(splits).toHaveLength(10);
    expect(splits.at(-1)!.cumulativeSeconds).toBe(3000);
  });

  it("reads a prediction as a flat time and a goal as one with the hills", () => {
    const goal = courseTimes(course, 10_000, 3000, true);
    const predicted = courseTimes(course, 10_000, 3000, false);
    expect(goal.flatEquivalentSeconds).toBeLessThan(3000);
    expect(goal.flatEquivalentSeconds! + goal.costSeconds).toBeCloseTo(3000, 6);
    expect(predicted.flatEquivalentSeconds).toBeNull();
    expect(predicted.costSeconds).toBeCloseTo(
      3000 * (course.meanFactor - 1),
      6,
    );
  });
});

describe("course length", () => {
  it("warns past 5% and refuses past 25%", () => {
    expect(courseLengthWarning(10_300, 10_000)).toBeNull();
    expect(courseLengthWarning(11_000, 10_000)).toContain("10% longer");
    expect(courseLengthWarning(9000, 10_000)).toContain("10% shorter");
    expect(courseMismatch(12_000, 10_000, "10km")).toBeNull();
    expect(courseMismatch(21_100, 10_000, "10km")).toContain("21.1 km");
  });
});

describe("routeElevationSource", () => {
  const of = (...sources: StoredSegment["climb_source"][]) =>
    routeElevationSource(
      sources.map((climb_source) => ({ climb_source }) as StoredSegment),
    );
  it("names every source with an altitude", () => {
    expect(of("recorded", "elevation_model", "none")).toBe(
      "elevation_model+recorded",
    );
    expect(of("none")).toBeNull();
  });
});
