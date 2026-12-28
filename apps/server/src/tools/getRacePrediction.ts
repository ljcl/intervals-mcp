import { z } from "zod";
import { getTimeZone } from "../config";
import { formatDuration, round } from "../formatters";
import { CLIMB_MIN_GRADE_PCT, CLIMB_MIN_LENGTH_M } from "../hillAnalysis";
import { getAthletePaceCurves } from "../intervalsClient";
import { type LoadedRaceCourse, loadRaceCourse } from "../loadRaceCourse";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import {
  COURSE_GRADE_MODEL,
  courseLengthWarning,
  courseMismatch,
  courseTimes,
  MAIN_CLIMB_MIN_GAIN_M,
} from "../raceCourse";
import {
  buildSplits,
  type CriticalSpeedModel,
  CS_MODEL_MAX_SECONDS,
  CS_MODEL_MIN_SECONDS,
  criticalSpeedModel,
  criticalSpeedPredict,
  dropImpossibleEfforts,
  formatRaceTime,
  isWithinCriticalSpeedValidity,
  leaveOutEasyRuns,
  NEGATIVE_SPLIT_PCT,
  paceCurveSourceEfforts,
  parseGoalTimeForDistance,
  predictRace,
  RACE_DISTANCES,
  RACE_WEIGHT,
  type RaceDistanceName,
  racePace,
  riegelPredict,
  type SourceEffort,
  type SplitPlan,
  STANDARD_TARGETS,
  selectSourceEfforts,
} from "../racePrediction";
import { todayLocal } from "../utils/localDate";
import { formatPaceSeconds } from "../utils/running";
import { READ_ONLY } from "./_annotations";
import { prefixedErrorText, toolErrorText } from "./_errors";
import { courseIdInput } from "./_ids";
import { routeErrorResult } from "./_storedRoutes";
import { RacePredictionOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "get-race-prediction";

const description = `
Predicts race times at 5km, 10km, half marathon and marathon (plus the race
you name) from intervals.icu's pace curves, and builds even and
negative-split km tables for that race, paced to the prediction or to your
goal time. Give a course (a stored route or a past run on it) for splits that
follow its hills at an even effort, and its main climbs. Use it for "what
could I run?", "is my goal realistic, and what are my splits?" or "how do I
pace this hilly race?".

For recorded best times, use get-best-efforts.

Notes:
- Riegel's formula (T2 = T1 x (D2/D1)^1.06) over one pace-curve point per
  run, weighted by recency and extrapolation distance, with races counted
  ${RACE_WEIGHT}x. Points under 1500 m are not used.
- Each prediction carries a confidence grade, the effort that drives it and
  the spread across runs. It is an extrapolation, and assumes training
  suited to the distance.
- The prediction knows no course. With one, the result gives the hills'
  estimated cost in seconds: add it to a prediction; a goal includes it.
- intervals.icu's own critical-speed model is shown alongside, from the 90d
  curve (else all). It is stated as valid for about 3 to 60 minutes;
  predictions outside that are flagged, not hidden.
`;

/** ISO date-time-agnostic goal time input, still free text so runners can
 * write it however they naturally would ("1:45:00", "45:30", "1h45m"). */
const inputSchema = z
  .object({
    raceDistance: z
      .enum(
        Object.keys(RACE_DISTANCES) as [
          RaceDistanceName,
          ...RaceDistanceName[],
        ],
      )
      .optional()
      .describe(
        "The race being planned. Supply it to get a km split table; omit for predictions only.",
      ),
    goalTime: z
      .string()
      .optional()
      .describe(
        "Pace the splits to this target instead of the prediction ('1:45:00', '45:30', '1h45m'). A two-part time is M:SS, or H:MM if that would beat world-record pace ('1:45' for a half marathon). Needs raceDistance.",
      ),
    course: courseIdInput(
      "The race's course, for km splits that follow its hills: a stored route's route_id (from stitch-route or suggest-run-route), or a past run on the course. Needs raceDistance.",
    ).optional(),
  })
  .refine(({ course, raceDistance }) => !course || raceDistance, {
    message: "course needs raceDistance: the race run on it.",
  });

type GetRacePredictionInput = z.infer<typeof inputSchema>;

/**
 * Flat `pace_sec_per_km`/`pace_min_per_km` fields (bare `m:ss`, no unit
 * suffix), matching every other tool's pace convention rather than this
 * tool's former nested `pace: { min_per_km }` object. Null fields (not an
 * "N/A" sentinel) when either input is non-positive.
 */
function paceFields(
  seconds: number,
  distanceMeters: number,
): { pace_sec_per_km: number | null; pace_min_per_km: string | null } {
  if (!(seconds > 0) || !(distanceMeters > 0)) {
    return { pace_sec_per_km: null, pace_min_per_km: null };
  }
  const secPerKm = (seconds / distanceMeters) * 1000;
  return {
    pace_sec_per_km: round(secPerKm, 2),
    pace_min_per_km: formatPaceSeconds(secPerKm),
  };
}

/** " (race)" after a race's label in the text, else nothing. */
const raceTag = (source: SourceEffort) => (source.race ? " (race)" : "");

const serializeSource = (source: SourceEffort) => ({
  name: source.name,
  distance_m: Math.round(source.distanceMeters * 10) / 10,
  time_seconds: source.elapsedSeconds,
  time_formatted: formatDuration(source.elapsedSeconds),
  date: source.date,
  activity_id: source.activityId,
  activity_name: source.activityName,
});

const UNITS = {
  distance: "m" as const,
  pace: "min/km" as const,
  time: "s" as const,
};

/**
 * Contributions listed per prediction, heaviest first. The consensus,
 * spread and grade still use every source; each listed contribution repeats
 * its whole source, so listing all of them made one response 150 KB.
 */
const MAX_LISTED_CONTRIBUTIONS = 5;

/** Said when there is nothing to predict from. */
const NO_SOURCES =
  "No recorded pace-curve points of 1500 m or longer were found.";

/** Left-out runs named in the warning, newest first. */
const MAX_NAMED_EASY_RUNS = 5;

/** The warning naming the runs left out as easy, and what they missed. */
function easyRunsWarning(
  leftOut: readonly SourceEffort[],
  reference: SourceEffort,
): string {
  const named = leftOut
    .slice(0, MAX_NAMED_EASY_RUNS)
    .map(
      (run) =>
        `${run.activityName} (${round(run.distanceMeters / 1000, 1)} km in ${formatDuration(run.elapsedSeconds)} on ${run.date})`,
    );
  const more = leftOut.length - named.length;
  if (more > 0) named.push(`and ${more} more`);
  return `Left out ${leftOut.length} run${leftOut.length === 1 ? "" : "s"} as easy, being well slower for the distance than your best recent effort (${reference.name} in ${formatDuration(reference.elapsedSeconds)} on ${reference.date}): ${named.join(", ")}. A run marked as a race in intervals.icu is never left out.`;
}

/** The critical-speed prediction for one target distance, or `null` when no
 * model is available or the target does not exceed the model's `dPrime`. */
function criticalSpeedPrediction(
  model: CriticalSpeedModel | null,
  targetMeters: number,
) {
  if (!model) return null;
  const seconds = criticalSpeedPredict(model, targetMeters);
  if (seconds === null) return null;
  const rounded = Math.round(seconds);
  return {
    predicted_seconds: rounded,
    predicted_formatted: formatRaceTime(rounded),
    ...paceFields(seconds, targetMeters),
    within_model_range: isWithinCriticalSpeedValidity(seconds),
  };
}

const serializeSplitPlan = (plan: SplitPlan) => ({
  unit: plan.unit,
  strategy:
    plan.negativeSplitPct > 0 ? ("negative" as const) : ("even" as const),
  negative_split_pct: plan.negativeSplitPct,
  total_seconds: plan.totalSeconds,
  total_formatted: formatRaceTime(plan.totalSeconds),
  splits: plan.splits.map((split) => ({
    index: split.index,
    cumulative_m: split.cumulativeMeters,
    segment_m: split.segmentMeters,
    split_seconds: split.splitSeconds,
    split_formatted: formatRaceTime(split.splitSeconds),
    cumulative_seconds: split.cumulativeSeconds,
    cumulative_formatted: formatRaceTime(split.cumulativeSeconds),
    pace_sec_per_km: round(split.paceSecPerUnit, 2),
    pace_min_per_km: formatPaceSeconds(split.paceSecPerUnit),
  })),
});

/**
 * The course's own splits, main climbs and cost for a race of `raceMeters`
 * in `totalSeconds`, with the text's rows. The table has the shape of the
 * even one, and on a flat course its numbers.
 */
function coursePlan(
  loaded: LoadedRaceCourse,
  raceMeters: number,
  totalSeconds: number,
  isGoal: boolean,
) {
  const { course } = loaded;
  const times = courseTimes(course, raceMeters, totalSeconds, isGoal);
  const plan = buildSplits(totalSeconds, raceMeters, "km", 0, times.shareAt);
  const relief = plan.splits.map((split) => {
    const { climbM, descentM } = times.reliefBetween(
      split.cumulativeMeters - split.segmentMeters,
      split.cumulativeMeters,
    );
    return { climb_m: Math.round(climbM), descent_m: Math.round(descentM) };
  });
  const flat = times.flatEquivalentSeconds;
  return {
    plan,
    result: {
      type: loaded.type,
      id: loaded.id,
      version: loaded.version,
      name: loaded.name,
      distance_m: Math.round(course.lengthM),
      distance_difference_m: Math.round(course.lengthM - raceMeters),
      climb_m: Math.round(course.climbM),
      descent_m: Math.round(course.descentM),
      elevation_source: loaded.elevationSource,
      grade_model: COURSE_GRADE_MODEL,
      cost_seconds: Math.round(times.costSeconds),
      flat_equivalent_seconds: flat === null ? null : Math.round(flat),
      splits: serializeSplitPlan(plan).splits.map((split, i) => ({
        ...split,
        ...relief[i]!,
      })),
      climbs: times.climbs.map((climb) => ({
        from_km: round(climb.fromKm, 2),
        to_km: round(climb.toKm, 2),
        gain_m: Math.round(climb.gainM),
        avg_grade_pct: round(climb.avgGradePct, 1),
        extra_seconds: Math.round(climb.extraSeconds),
      })),
    },
  };
}

type CourseResult = ReturnType<typeof coursePlan>["result"];

const ELEVATION_TEXT: Record<string, string> = {
  corrected: "corrected elevation",
  barometric: "recorded altitude",
  recorded: "recorded altitude",
  elevation_model: "elevation model",
  "elevation_model+recorded": "elevation model and recorded altitude",
};

/** The course part of the text: what it is, what it costs, its splits and climbs. */
function courseText(
  course: CourseResult,
  plan: SplitPlan,
  climbsLeftOut: number,
): string {
  const km = (meters: number) => (meters / 1000).toFixed(2);
  const diff = course.distance_difference_m;
  const version = course.version === null ? "" : ` v${course.version}`;
  const elevation = course.elevation_source
    ? ELEVATION_TEXT[course.elevation_source]
    : "no altitude";
  let out = `\nCourse splits at an even effort - ${course.name} (${course.type} ${course.id}${version})\n`;
  out += `  ${km(course.distance_m)} km, ${course.climb_m} m up, ${course.descent_m} m down (${elevation}); grade model: ${course.grade_model}\n`;
  if (diff !== 0) {
    out += `  The course is ${Math.abs(diff)} m ${diff > 0 ? "longer" : "shorter"} than the race distance, so the table is scaled to the race.\n`;
  }
  const cost = course.cost_seconds;
  const size = formatRaceTime(Math.abs(cost));
  if (course.flat_equivalent_seconds !== null) {
    out += `  Estimated effect of the hills: ${size} ${cost < 0 ? "faster" : "slower"} than flat at the same effort. Your goal here takes the effort of a flat ${formatRaceTime(course.flat_equivalent_seconds)}.\n`;
  } else {
    out += `  The prediction does not know the course. The hills are estimated to make it ${size} ${cost < 0 ? "faster" : "slower"} than that at the same effort; the table below ends on the prediction itself. To race by it, call again with goalTime set to the prediction plus the hills.\n`;
  }
  out += `${" ".repeat(11)}split cumulative    pace  climb descent\n`;
  plan.splits.forEach((split, i) => {
    const row = course.splits[i]!;
    const partial =
      split.segmentMeters < 999
        ? ` (${Math.round(split.segmentMeters)} m)`
        : "";
    out += `  ${String(split.index).padStart(2)} km  ${row.split_formatted.padStart(7)}   ${row.cumulative_formatted.padStart(8)}   ${row.pace_min_per_km.padStart(5)}  ${`+${row.climb_m}`.padStart(5)}   ${`-${row.descent_m}`.padStart(5)}${partial}\n`;
  });
  if (course.climbs.length > 0) {
    out +=
      "\nMain climbs (race km; seconds over flat ground at the same effort)\n";
    for (const climb of course.climbs) {
      out += `  km ${climb.from_km.toFixed(1)}-${climb.to_km.toFixed(1)}: +${climb.gain_m} m at ${climb.avg_grade_pct}%, allow ${climb.extra_seconds} s\n`;
    }
    if (climbsLeftOut > 0)
      out += `  ${climbsLeftOut} smaller climb${climbsLeftOut === 1 ? "" : "s"} not listed\n`;
  } else if (course.climb_m >= MAIN_CLIMB_MIN_GAIN_M) {
    out += `\nNo main climb: none has ${MAIN_CLIMB_MIN_GAIN_M} m of gain over ${CLIMB_MIN_LENGTH_M} m or more at an average of ${CLIMB_MIN_GRADE_PCT}% or more. The climb of each km is in the table.\n`;
  }
  return out;
}

/**
 * Column header for `renderSplitTable`. Padded to line up with the rows it
 * emits: index+unit occupy 7 chars, split ends at 16, cumulative at 27.
 */
const SPLIT_TABLE_HEADER = `${" ".repeat(11)}split cumulative\n`;

/** Rows for one split table, aligned so the columns read as a table. */
function renderSplitTable(plan: SplitPlan): string {
  let out = "";
  for (const split of plan.splits) {
    const partial =
      split.segmentMeters < 999
        ? ` (${Math.round(split.segmentMeters)} m)`
        : "";
    out += `  ${String(split.index).padStart(2, " ")} km  ${formatRaceTime(
      split.splitSeconds,
    ).padStart(
      7,
      " ",
    )}   ${formatRaceTime(split.cumulativeSeconds).padStart(8, " ")}${partial}\n`;
  }
  return out;
}

export const getRacePredictionTool = {
  name,
  title: "Race prediction",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: RacePredictionOutputSchema,
  execute: async (
    { raceDistance, goalTime, course: courseId }: GetRacePredictionInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    // Reject a bad goal time before spending a request on it.
    // Without raceDistance the goal paces nothing, so there is no pace to judge it by.
    const goal =
      goalTime !== undefined
        ? parseGoalTimeForDistance(
            goalTime,
            raceDistance ? RACE_DISTANCES[raceDistance] : 0,
          )
        : null;
    const goalSeconds = goal?.seconds ?? null;
    if (goalTime !== undefined && goal === null) {
      return {
        content: [
          {
            type: "text" as const,
            text: `❌ Could not read "${goalTime}" as a race time. Use H:MM:SS ("1:45:00"), MM:SS ("45:30"), or shorthand ("1h45m").`,
          },
        ],
        isError: true,
      };
    }

    let loadedCourse: LoadedRaceCourse | null = null;
    if (courseId && raceDistance) {
      try {
        progress("Reading the course...", { important: true });
        loadedCourse = await loadRaceCourse(apiKey, courseId);
      } catch (error) {
        return routeErrorResult(
          error,
          "read the race course",
          `No activity ${courseId} was found to use as the course. Check the id with list-activities.`,
        );
      }
      const mismatch = courseMismatch(
        loadedCourse.course.lengthM,
        RACE_DISTANCES[raceDistance],
        raceDistance,
      );
      if (mismatch) {
        return {
          content: [
            { type: "text" as const, text: prefixedErrorText(mismatch) },
          ],
          isError: true,
        };
      }
    }

    try {
      progress("Fetching pace curves (all, 90d)...", { important: true });
      const curves = await getAthletePaceCurves(apiKey, {
        type: "Run",
        curves: ["all", "90d"],
      });

      const allCurve = curves.list.find((c) => c.id === "all");
      const recentCurve = curves.list.find((c) => c.id === "90d");

      const { efforts, impossible } = dropImpossibleEfforts(
        paceCurveSourceEfforts(curves.activities, allCurve, recentCurve),
      );
      const referenceDate = todayLocal(getTimeZone());
      const {
        used: sources,
        leftOut,
        reference,
        slowSideNote,
        olderBest,
      } = leaveOutEasyRuns(
        selectSourceEfforts(efforts, referenceDate),
        referenceDate,
      );

      // Prefer the 90-day curve: it reflects current fitness, where "all"
      // can be dominated by a fit fading years ago. "all" only steps in
      // when the 90-day curve carries no usable CS fit (too few points).
      const csModelFromRecent = criticalSpeedModel(recentCurve);
      const csModel = csModelFromRecent ?? criticalSpeedModel(allCurve);
      const csModelSource: "90d" | "all" = csModelFromRecent ? "90d" : "all";

      const warnings: string[] = [];
      if (goal?.readAsHmm) {
        warnings.push(
          `Read goalTime "${goalTime}" as ${formatRaceTime(goal.seconds)} (hours:minutes), since minutes:seconds would be faster than world-record pace. Use H:MM:SS to be explicit.`,
        );
      }
      if (!allCurve && !recentCurve) {
        warnings.push(
          'Neither the "all" nor "90d" pace curve was returned by intervals.icu.',
        );
      }

      for (const run of impossible) {
        warnings.push(
          `Ignored ${run.name} in ${formatDuration(run.elapsedSeconds)} from ${run.activityName} on ${run.date}: that is faster than world-record level, so it is a GPS error. No time from that activity is used.`,
        );
      }
      if (reference && leftOut.length > 0) {
        warnings.push(easyRunsWarning(leftOut, reference));
      }

      // The requested race joins the standard table when it is not already in it.
      const targetNames: RaceDistanceName[] = [...STANDARD_TARGETS];
      if (raceDistance && !targetNames.includes(raceDistance)) {
        targetNames.push(raceDistance);
      }
      targetNames.sort((a, b) => RACE_DISTANCES[a] - RACE_DISTANCES[b]);

      const predictions = targetNames
        .map((label) =>
          predictRace(sources, RACE_DISTANCES[label], label, referenceDate, {
            efforts,
            leftOut,
            slowSideNote,
          }),
        )
        .filter((p) => p !== null);

      const method = `Riegel T2 = T1 x (D2/D1)^1.06 over intervals.icu pace-curve points (fastest ever and fastest of the last 90 days per distance), one point per run (its best by Riegel's formula), weighted by recency (90-day half-life) and extrapolation distance, with races counted ${RACE_WEIGHT}x. Runs that look easy beside the best effort of the last 90 days are left out, races never. No prediction is slower than a time run at that distance in the last 90 days. Each prediction lists its ${MAX_LISTED_CONTRIBUTIONS} heaviest contributions. Assumes training appropriate to the distance. The critical-speed prediction is intervals.icu's own model: time = (distance - dPrime) / criticalSpeed, stated as valid for roughly 3 to 60 minute efforts.`;

      const criticalSpeedModelField = csModel
        ? {
            critical_speed_min_per_km: formatPaceSeconds(
              1000 / csModel.criticalSpeedMetersPerSec,
            ),
            d_prime_m: Math.round(csModel.dPrimeMeters * 10) / 10,
            r2: Math.round(csModel.r2 * 10000) / 10000,
            source: csModelSource,
          }
        : null;

      // A goal and a distance give splits with no effort to predict from.
      const goalOnly = sources.length === 0 && goalSeconds && raceDistance;
      if (sources.length === 0 && !goalOnly) {
        const response = {
          predictions: [],
          target: null,
          sources: [],
          critical_speed_model: criticalSpeedModelField,
          units: UNITS,
          warnings: [
            ...warnings,
            NO_SOURCES,
            ...(loadedCourse
              ? ["The course is not used: there is no table to pace on it."]
              : []),
          ],
          method,
        };
        warnOnSchemaDrift(name, RacePredictionOutputSchema, response);

        let text = "Race prediction\n\n";
        text += `Not enough to predict from. ${NO_SOURCES}\n`;
        for (const warning of response.warnings) text += `\n${warning}\n`;

        return {
          content: [{ type: "text" as const, text }],
          structuredContent: response,
        };
      }

      // ---- target race: splits, paced to the goal when one was given ----
      let target: {
        distance: string;
        distance_m: number;
        basis: "goal" | "predicted";
        total_seconds: number;
        total_formatted: string;
        pace_sec_per_km: number | null;
        pace_min_per_km: string | null;
        goal_vs_predicted_seconds: number | null;
        goal_assessment: string | null;
        splits: ReturnType<typeof serializeSplitPlan>[];
        course: CourseResult | null;
      } | null = null;

      let targetPlans: SplitPlan[] = [];
      let onCourse: ReturnType<typeof coursePlan> | null = null;

      if (raceDistance) {
        const targetMeters = RACE_DISTANCES[raceDistance];
        const predicted = predictions.find((p) => p.label === raceDistance);
        const totalSeconds = goalSeconds ?? predicted?.predictedSeconds ?? 0;

        if (totalSeconds > 0) {
          targetPlans = [
            buildSplits(totalSeconds, targetMeters, "km"),
            buildSplits(totalSeconds, targetMeters, "km", NEGATIVE_SPLIT_PCT),
          ];

          if (loadedCourse) {
            onCourse = coursePlan(
              loadedCourse,
              targetMeters,
              totalSeconds,
              goalSeconds !== null,
            );
            warnings.push(...loadedCourse.course.warnings);
            const lengthWarning = courseLengthWarning(
              loadedCourse.course.lengthM,
              targetMeters,
            );
            if (lengthWarning) warnings.push(lengthWarning);
            if (loadedCourse.elevationNote)
              warnings.push(loadedCourse.elevationNote);
          }

          const delta =
            goalSeconds !== null && predicted
              ? goalSeconds - predicted.predictedSeconds
              : null;
          let assessment: string | null = goalOnly
            ? `${NO_SOURCES} So there is nothing to judge this goal by.`
            : null;
          if (delta !== null && predicted) {
            // A prediction is for a flat race. On a course the goal holds the
            // hills too, so its flat time is the one to compare.
            const flatGoal =
              onCourse?.result.flat_equivalent_seconds ?? goalSeconds!;
            const flatDelta = flatGoal - predicted.predictedSeconds;
            const goalIs = onCourse
              ? `Your goal on this course takes the effort of a flat ${formatRaceTime(flatGoal)}. That is`
              : "Your goal is";
            const gap = Math.abs(flatDelta);
            const pct = (gap / predicted.predictedSeconds) * 100;
            // A slow-side estimate cannot rule a goal out. A goal well past
            // the athlete's best older effort is out of reach all the same.
            const olderSeconds =
              olderBest &&
              riegelPredict(
                olderBest.elapsedSeconds,
                olderBest.distanceMeters,
                targetMeters,
              );
            const beyondOlder =
              olderSeconds !== null && flatGoal < olderSeconds * 0.94;
            if (flatDelta > 0 && pct >= 2) {
              assessment = `${goalIs} ${formatRaceTime(gap)} slower than the ${formatRaceTime(predicted.predictedSeconds)} your efforts predict, a conservative target you should be able to hold.`;
            } else if (pct < 2) {
              assessment = `${goalIs} within ${formatRaceTime(gap)} of the ${formatRaceTime(predicted.predictedSeconds)} predicted, right on what your efforts support.`;
            } else if (slowSideNote && !beyondOlder) {
              assessment = `${goalIs} ${formatRaceTime(gap)} faster than the ${formatRaceTime(predicted.predictedSeconds)} predicted (${pct.toFixed(1)}%), but your recent running may all have been easy. That makes the prediction a slow-side estimate, which cannot say whether the goal is realistic.`;
            } else if (pct < 6) {
              assessment = `${goalIs} ${formatRaceTime(gap)} faster than the ${formatRaceTime(predicted.predictedSeconds)} predicted (${pct.toFixed(1)}%), a stretch that needs the race to go right.`;
            } else {
              assessment = `${goalIs} ${formatRaceTime(gap)} faster than the ${formatRaceTime(predicted.predictedSeconds)} predicted (${pct.toFixed(1)}%), well beyond what your recorded efforts support. Going out at this pace risks blowing up.`;
            }
          }

          target = {
            distance: raceDistance,
            distance_m: targetMeters,
            basis: goalSeconds !== null ? "goal" : "predicted",
            total_seconds: totalSeconds,
            total_formatted: formatRaceTime(totalSeconds),
            ...paceFields(totalSeconds, targetMeters),
            goal_vs_predicted_seconds: delta,
            goal_assessment: assessment,
            splits: targetPlans.map(serializeSplitPlan),
            course: onCourse?.result ?? null,
          };
        }
      }

      const response = {
        predictions: predictions.map((p) => ({
          distance: p.label,
          distance_m: p.distanceMeters,
          predicted_seconds: p.predictedSeconds,
          predicted_formatted: formatRaceTime(p.predictedSeconds),
          ...paceFields(p.predictedSeconds, p.distanceMeters),
          confidence: p.confidence,
          confidence_notes: p.confidenceNotes,
          primary_source: serializeSource(p.primary.source),
          spread: p.spread
            ? {
                fastest_seconds: p.spread.fastestSeconds,
                slowest_seconds: p.spread.slowestSeconds,
                range_seconds: p.spread.rangeSeconds,
                range_pct: p.spread.rangePct,
              }
            : null,
          contributions: p.contributions
            .slice(0, MAX_LISTED_CONTRIBUTIONS)
            .map((c) => ({
              source: serializeSource(c.source),
              predicted_seconds: c.predictedSeconds,
              predicted_formatted: formatRaceTime(c.predictedSeconds),
              age_days: c.ageDays,
              weight: c.weight,
            })),
          critical_speed: criticalSpeedPrediction(csModel, p.distanceMeters),
        })),
        target,
        sources: sources.map(serializeSource),
        critical_speed_model: criticalSpeedModelField,
        units: UNITS,
        warnings,
        method,
      };

      // ---- text ----
      let output = "Race prediction\n";
      if (!goalOnly)
        output += `${sources.length} run${sources.length === 1 ? "" : "s"} used as inputs, one pace-curve point from each${leftOut.length > 0 ? `; ${leftOut.length} left out as easy` : ""}\n`;
      if (!goalOnly) output += "\nEquivalent performances\n";
      for (const p of predictions) {
        const pace = racePace(p.predictedSeconds, p.distanceMeters);
        output += `  ${p.label.padEnd(14, " ")} ${formatRaceTime(p.predictedSeconds)}`;
        if (pace) output += `  (${pace.minPerKm} /km)`;
        output += ` [${p.confidence}]\n`;
        output += `     from ${p.primary.source.name}${raceTag(p.primary.source)} in ${formatDuration(p.primary.source.elapsedSeconds)} on ${p.primary.source.date}`;
        if (p.spread && p.spread.rangeSeconds > 0) {
          output += `; sources range ${formatRaceTime(p.spread.fastestSeconds)}-${formatRaceTime(p.spread.slowestSeconds)}`;
        }
        output += "\n";
        const cs = criticalSpeedPrediction(csModel, p.distanceMeters);
        if (cs) {
          output += `     critical speed: ${cs.predicted_formatted} (${cs.pace_min_per_km} /km)`;
          output += cs.within_model_range
            ? "\n"
            : " - outside the model's 3-60 minute validity window\n";
        }
      }

      if (!goalOnly) output += "\nConfidence\n";
      for (const p of predictions) {
        output += `  ${p.label}: ${p.confidence}\n`;
        for (const note of p.confidenceNotes) {
          output += `     - ${note}\n`;
        }
      }

      if (csModel) {
        output += `\nCritical speed model (intervals.icu, ${csModelSource} curve)\n`;
        output += `  ${criticalSpeedModelField?.critical_speed_min_per_km} /km critical pace, dPrime ${Math.round(csModel.dPrimeMeters)} m, r2 ${csModel.r2.toFixed(3)}\n`;
        output += `  Valid for roughly ${CS_MODEL_MIN_SECONDS / 60}-${CS_MODEL_MAX_SECONDS / 60} minute efforts${goalOnly ? "" : "; predictions outside that range are shown above but flagged"}.\n`;
      }

      if (target) {
        const [kmPlan, negativePlan] = targetPlans;
        output += `\n${target.distance} target: ${target.total_formatted} `;
        output += target.basis === "goal" ? "(your goal)\n" : "(predicted)\n";
        output += `   ${target.pace_min_per_km} /km\n`;
        if (target.goal_assessment) {
          output += `   ${target.goal_assessment}\n`;
        }

        if (onCourse && loadedCourse) {
          output += courseText(
            onCourse.result,
            onCourse.plan,
            loadedCourse.course.climbsLeftOut,
          );
        }
        if (kmPlan) {
          output += "\nEven splits - kilometres\n";
          output += SPLIT_TABLE_HEADER;
          output += renderSplitTable(kmPlan);
        }
        if (negativePlan) {
          output += `\nNegative split (${(NEGATIVE_SPLIT_PCT * 100).toFixed(0)}% either side of halfway) - kilometres\n`;
          output += SPLIT_TABLE_HEADER;
          output += renderSplitTable(negativePlan);
        }
      } else {
        output +=
          "\nPass raceDistance to get a km split table (and goalTime to pace it to your own target).\n";
      }

      // The runs behind the listed contributions, not every input: one per
      // line, so an account with many runs would otherwise grow the text
      // without changing what drives any prediction.
      const listedRuns = new Set(
        predictions.flatMap((p) =>
          p.contributions
            .slice(0, MAX_LISTED_CONTRIBUTIONS)
            .map((c) => c.source.activityId),
        ),
      );
      const listedSources = sources.filter((source) =>
        listedRuns.has(source.activityId),
      );
      if (!goalOnly) output += "\nInputs (one pace-curve point per run)\n";
      for (const source of listedSources) {
        output += `  ${source.name}${raceTag(source)}: ${formatDuration(source.elapsedSeconds)} on ${source.date} - ${source.activityName}\n`;
      }
      const unlisted = sources.length - listedSources.length;
      if (unlisted > 0) {
        output += `  ${unlisted} more run${unlisted === 1 ? "" : "s"} with smaller weights\n`;
      }

      for (const warning of warnings) {
        output += `\n${warning}\n`;
      }
      output += `\n${method}\n`;

      warnOnSchemaDrift(name, RacePredictionOutputSchema, response);

      return {
        content: [{ type: "text" as const, text: output }],
        structuredContent: response,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, {
              context: "predict race times from pace curves",
              notFound: "No pace curve data was found for this athlete.",
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
