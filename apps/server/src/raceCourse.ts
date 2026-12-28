/**
 * Race splits for a hilly course (#617): the one home of how a course (a
 * stored route or a past run) changes the pace of each km. The effort stays
 * even, so a metre takes `planningFactor(grade)` times as long as a flat one,
 * and the whole is scaled to end on the race's target time.
 */
import { round } from "./formatters";
import {
  CLIMB_MIN_GRADE_PCT,
  computeGrades,
  detectSustained,
  gapGrades,
  hasRealSample,
  interpolateNulls,
  planningFactor,
} from "./hillAnalysis";
import { type StoredSegment } from "./routeStore";
import { climbLegs } from "./splitAnalysis";

/** A course further from the race distance than this share is another race. */
export const MAX_COURSE_MISMATCH = 0.25;
/** A length difference past this share gets a warning: the course may not be the race's. */
export const COURSE_MISMATCH_WARN = 0.05;
/** Climbs with less gain than this are not listed as main climbs. */
export const MAIN_CLIMB_MIN_GAIN_M = 10;
/** Main climbs listed, the highest gains first. */
export const MAX_MAIN_CLIMBS = 8;

/**
 * Longest step (m) between two points of a course. Each step takes the 100 m
 * averaged grade at its end, so a longer one would read the ground after it.
 */
export const COURSE_STEP_M = 10;

/** The name of {@link planningFactor}'s curve in a result. */
export const COURSE_GRADE_MODEL =
  "intervals.icu (Strava) grade factor, as measured";

/** One stretch of a course; distances from its own start. */
export interface CourseSection {
  distance: (number | null)[];
  altitude: (number | null)[] | undefined;
  /** Metres from the end of the section before; a straight, level join. */
  joinM?: number;
}

/** The course as one track, with the time each metre takes. */
export interface RaceCourse {
  lengthM: number;
  climbM: number;
  descentM: number;
  /** Mean time factor over the course; 1 is a flat course. */
  meanFactor: number;
  /** Time factor summed over the metres to a course distance. */
  costAt: (meters: number) => number;
  /** Climb and descent (m) between two course distances. */
  reliefBetween: (
    from: number,
    to: number,
  ) => { climbM: number; descentM: number };
  climbs: CourseClimb[];
  /** Main climbs past {@link MAX_MAIN_CLIMBS}, not in `climbs`. */
  climbsLeftOut: number;
  warnings: string[];
}

export interface CourseClimb {
  startM: number;
  endM: number;
  gainM: number;
  avgGradePct: number;
}

/** Linear value of `ys` at `x`; `xs` never decreases. */
function interpolator(xs: number[], ys: number[]): (x: number) => number {
  return (x) => {
    if (x <= xs[0]!) return ys[0]!;
    if (x >= xs.at(-1)!) return ys.at(-1)!;
    let lo = 0;
    let hi = xs.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid]! <= x) lo = mid;
      else hi = mid;
    }
    const span = xs[hi]! - xs[lo]!;
    return span > 0
      ? ys[lo]! + ((ys[hi]! - ys[lo]!) * (x - xs[lo]!)) / span
      : ys[hi]!;
  };
}

/**
 * The track with points added on its straight lines, so that no step is over
 * {@link COURSE_STEP_M}: a stored route from the router has a point only
 * where its line turns, which can be hundreds of metres apart.
 */
function densify(distance: number[], altitude: number[]) {
  const dense = { distance: [distance[0]!], altitude: [altitude[0]!] };
  for (let i = 1; i < distance.length; i++) {
    const [d0, a0] = [distance[i - 1]!, altitude[i - 1]!];
    const [d1, a1] = [distance[i]!, altitude[i]!];
    const steps = Math.max(1, Math.ceil((d1 - d0) / COURSE_STEP_M));
    for (let k = 1; k <= steps; k++) {
      dense.distance.push(k === steps ? d1 : d0 + ((d1 - d0) * k) / steps);
      dense.altitude.push(k === steps ? a1 : a0 + ((a1 - a0) * k) / steps);
    }
  }
  return dense;
}

/**
 * Joins the sections into one track. Two sections can come from different
 * altitude sources, so the height can jump where they meet: each section is
 * moved to start at the height the last one ended on, and a jump is never
 * read as a wall. A section with no altitude is level, with a warning.
 */
export function buildRaceCourse(sections: CourseSection[]): RaceCourse {
  const joined = { distance: [] as number[], altitude: [] as number[] };
  const warnings: string[] = [];
  for (const section of sections) {
    if (!hasRealSample(section.distance)) continue;
    const d = interpolateNulls(section.distance);
    const known = hasRealSample(section.altitude);
    const a = known
      ? interpolateNulls(section.altitude!)
      : new Array<number>(d.length).fill(0);
    const startM = (joined.distance.at(-1) ?? 0) + (section.joinM ?? 0);
    const lift = (joined.altitude.at(-1) ?? 0) - a[0]!;
    let along = startM;
    for (let i = 0; i < d.length; i++) {
      // A recorded distance never runs backwards here.
      along = Math.max(along, startM + d[i]! - d[0]!);
      joined.distance.push(along);
      joined.altitude.push(a[i]! + lift);
    }
    if (!known) {
      warnings.push(
        `The course has no altitude from km ${round(startM / 1000, 1)} to ${round(along / 1000, 1)}, so its hills there are unknown and the pace is flat.`,
      );
    }
  }
  const lengthM = joined.distance.at(-1) ?? 0;
  if (lengthM <= 0) throw new RangeError("The course has no distance.");
  const { distance, altitude } = densify(joined.distance, joined.altitude);

  const { grades } = computeGrades({ distance, altitude });
  const averaged = gapGrades(grades, distance);
  if (averaged.warning) {
    warnings.push(
      `The course's altitude is noisy (grade swings about ±${round(averaged.noiseRmsPct, 1)}% from point to point), so read its km paces as approximate.`,
    );
  }
  const cost = [0];
  for (let i = 1; i < distance.length; i++) {
    cost.push(
      cost[i - 1]! +
        (distance[i]! - distance[i - 1]!) * planningFactor(averaged.grades[i]!),
    );
  }

  const heightAt = interpolator(distance, altitude);
  const up = climbLegs(altitude);
  const down = climbLegs(altitude.map((a) => -a));
  const relief = (legs: typeof up, from: number, to: number) =>
    legs.reduce((sum, leg) => {
      const start = Math.max(from, distance[leg.start]!);
      const end = Math.min(to, distance[leg.end]!);
      return end > start
        ? sum + Math.abs(heightAt(end) - heightAt(start))
        : sum;
    }, 0);
  const reliefBetween = (from: number, to: number) => ({
    climbM: relief(up, from, to),
    descentM: relief(down, from, to),
  });

  // A long false flat after a climb can pull its average under the minimum, so
  // that neither is found. A second pass, which ends a climb where the ground
  // turns gentle, adds the climbs that the first one lost.
  const whole = detectSustained(grades, distance, altitude, 1);
  const lost = detectSustained(
    grades,
    distance,
    altitude,
    1,
    CLIMB_MIN_GRADE_PCT,
  ).filter((c) => !whole.some((w) => c.start < w.end && w.start < c.end));
  const main = [...whole, ...lost]
    .map(({ start, end }) => {
      const startM = distance[start]!;
      const endM = distance[end]!;
      const gainM = altitude[end]! - altitude[start]!;
      return {
        startM,
        endM,
        gainM,
        avgGradePct: (gainM / (endM - startM)) * 100,
      };
    })
    .filter((climb) => climb.gainM >= MAIN_CLIMB_MIN_GAIN_M)
    .sort((a, b) => b.gainM - a.gainM);
  const total = reliefBetween(0, lengthM);
  return {
    lengthM,
    ...total,
    meanFactor: cost.at(-1)! / lengthM,
    costAt: interpolator(distance, cost),
    reliefBetween,
    climbs: main.slice(0, MAX_MAIN_CLIMBS).sort((a, b) => a.startM - b.startM),
    climbsLeftOut: Math.max(0, main.length - MAX_MAIN_CLIMBS),
    warnings,
  };
}

/** Where a stored route's altitude came from: "recorded", "elevation_model", both, or null. */
export function routeElevationSource(segments: StoredSegment[]): string | null {
  const sources = new Set(
    segments.map((s) => s.climb_source).filter((s) => s !== "none"),
  );
  return sources.size > 0 ? [...sources].sort().join("+") : null;
}

/** The warning for a course that is well off the race distance, or null. */
export function courseLengthWarning(
  lengthM: number,
  raceM: number,
): string | null {
  const pct = (Math.abs(lengthM - raceM) / raceM) * 100;
  if (pct <= COURSE_MISMATCH_WARN * 100) return null;
  return `The course is ${round(pct, 0)}% ${lengthM > raceM ? "longer" : "shorter"} than the race. The table spreads it over the race distance, so the hills are not at their true km: check that this is the race's course.`;
}

/** Why a course cannot stand for a race of this distance, or null. */
export function courseMismatch(
  lengthM: number,
  raceM: number,
  raceName: string,
): string | null {
  if (Math.abs(lengthM - raceM) / raceM <= MAX_COURSE_MISMATCH) return null;
  return `The course is ${round(lengthM / 1000, 1)} km and the race (${raceName}) is ${round(raceM / 1000, 1)} km, too different to plan one from the other. Pass a course near the race distance, or the raceDistance that fits this course.`;
}

/**
 * The course's times for a race of `raceM` in `totalSeconds`. The course is
 * scaled to the race distance: GPS seldom measures the official length.
 * `includesHills` is true for a goal, which the athlete set for the race, and
 * false for a prediction, which knows no hills: the first gives a flat time
 * of the same effort, the second is that flat time.
 */
export function courseTimes(
  course: RaceCourse,
  raceM: number,
  totalSeconds: number,
  includesHills: boolean,
) {
  const scale = course.lengthM / raceM;
  const totalCost = course.costAt(course.lengthM);
  const flatSeconds = includesHills
    ? totalSeconds / course.meanFactor
    : totalSeconds;
  return {
    /** Share of the total time spent by a race distance. */
    shareAt: (meters: number) => course.costAt(meters * scale) / totalCost,
    reliefBetween: (from: number, to: number) =>
      course.reliefBetween(from * scale, to * scale),
    costSeconds: flatSeconds * (course.meanFactor - 1),
    flatEquivalentSeconds: includesHills ? flatSeconds : null,
    climbs: course.climbs.map((climb) => {
      const metres = climb.endM - climb.startM;
      const extra =
        course.costAt(climb.endM) - course.costAt(climb.startM) - metres;
      return {
        fromKm: climb.startM / scale / 1000,
        toKm: climb.endM / scale / 1000,
        gainM: climb.gainM,
        avgGradePct: climb.avgGradePct,
        extraSeconds: (extra / course.lengthM) * flatSeconds,
      };
    }),
  };
}
