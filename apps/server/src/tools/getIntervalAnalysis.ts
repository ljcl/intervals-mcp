import { z } from "zod";
import { ignoreWarnings } from "../activityIgnore";
import { CallCancelledError } from "../callScope";
import {
  activityDisplayName,
  formatDuration,
  formatSigned,
} from "../formatters";
import {
  activityReps,
  computeIntervalAnalysis,
  type IntervalAnalysis,
  IntervalAnalysisError,
  type IntervalStreams,
  toIntervalLap,
} from "../intervalAnalysis";
import { cadenceLabel, cadenceUnit } from "../intervalLaps";
import {
  pickCandidates,
  type RepStructure,
  SEARCH_LIMIT,
  SIMILAR_CANDIDATES_MAX,
  SIMILAR_SESSIONS_MAX,
  type SimilarSearchBand,
  sameRepStructure,
  similarSearchBand,
  summariseTypicalReps,
  typicalReps,
} from "../intervalSimilarity";
import {
  getActivitiesByIds,
  getActivity,
  type IntervalsActivity,
  listPlannedWorkouts,
  searchActivitiesByIntervals,
} from "../intervalsClient";
import {
  IntervalsStreamsUnavailableError,
  loadIntervalsStreams,
} from "../intervalsStreams";
import {
  comparePlanWithLaps,
  noPlanComparison,
  type PlanComparison,
  type PlannedStepResult,
} from "../planVsLaps";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import { addDays } from "../utils/localDate";
import {
  cadenceSpm,
  formatPaceSeconds,
  isIndoor,
  isPaceActivity,
  sportSpeed,
} from "../utils/running";
import { READ_ONLY } from "./_annotations";
import { noteToolFailure, toolErrorText, unavailableReason } from "./_errors";
import { intervalsActivityIdInput } from "./_ids";
import { fitListToBudget } from "./_responseBudget";
import {
  IntervalAnalysisOutputSchema,
  type SimilarSessionsOutput,
  warnOnSchemaDrift,
} from "./outputs";

const name = "get-interval-analysis";

const description = `
Decides whether one activity was an interval session and analyses its reps:
pace, HR, cadence and power per rep, fade across reps, and a verdict with a
confidence and a reasoning trail. Use it for "how did my intervals go?" or
"was this a workout at all?". When the run is paired with a planned workout,
each planned step is set beside its lap: "did I hit my target paces?". With
findSimilar it adds earlier sessions with the same reps: "am I getting
faster at my 1 km repeats?".

For laps exactly as recorded, use get-activity-laps; for continuous pacing,
get-split-analysis.

Notes:
- planned judges a pace over 60 s or more only, and never the training load.
  A step with no lap was not necessarily skipped. With no set target, quote
  the description; do not work out a pace.
- Clean intervals.icu laps are preferred; they also catch jog-recovery
  sessions. Consecutive fast laps make one rep, and it takes 2 reps with
  slower laps between. Sliver laps are ignored. A last rep much slower than
  the others is dropped. Laps that fail a consistency check use the streams.
  On 1 km or 1 mile auto-laps a fast lap may be a downhill km, so they need
  WORK/RECOVERY labels or 3 clearly faster reps.
- In the streams, stops are classified before they count: under 60 s with no
  fast effort before it is a traffic light (ignored), up to 3 min after a
  fast effort is a recovery, over 5 min is a long stop (ignored). A stop
  before any movement is a standing start (ignored).
- Streams show only rests where you stopped: a jog-recovery workout needs laps.

- The HR signal measures time at 88% or more of the athlete's max HR
  (athlete_max_hr, else the top HR zone bound), not the run's own peak.
- findSimilar skips a session whose laps show no clean reps, even if it was a
  real workout.
`;

const inputSchema = z.object({
  id: intervalsActivityIdInput("The intervals.icu activity id to analyse."),
  findSimilar: z
    .boolean()
    .default(false)
    .describe(
      "Also find up to 5 earlier sessions of the same sport with the same reps (typical rep time within 15%, similar rep count, similar interval intensity) and compare their rep pace and HR with this session's. Default false.",
    ),
});

type GetIntervalAnalysisInput = z.infer<typeof inputSchema>;

const STREAM_TYPES = [
  "time",
  "distance",
  "heartrate",
  "velocity_smooth",
  "cadence",
  "watts",
] as const;

/** Bare `m:ss`, no unit suffix; the structured field name (`*_min_per_km`)
 * carries the unit, `formatPaceSeconds` is the one home for the rendering. */
const paceMinPerKm = (secPerKm: number | null) =>
  secPerKm == null ? null : formatPaceSeconds(secPerKm);

/**
 * A rep's pace fields: `m:ss` per km for a run, else `sportSpeed`'s pace per
 * 100 m for a swim or km/h for any other sport (#300). 1000 m over the
 * seconds per km is the rep's own speed, so the fields never disagree.
 */
const repPace = (secPerKm: number | null, type: string) => ({
  pace_sec_per_km: secPerKm,
  pace_min_per_km: isPaceActivity(type) ? paceMinPerKm(secPerKm) : null,
  ...sportSpeed(type, 1000, secPerKm),
});

/** A rep's pace as text, in its sport's unit. */
function repPaceText(rep: {
  pace_min_per_km: string | null;
  pace_min_per_100m: string | null;
  speed_kmh: number | null;
}): string | null {
  if (rep.pace_min_per_km) return `${rep.pace_min_per_km} /km`;
  if (rep.pace_min_per_100m) return `${rep.pace_min_per_100m} /100m`;
  return rep.speed_kmh != null ? `${rep.speed_kmh} km/h` : null;
}

const MAX_HR_SOURCE_TEXT = {
  athlete_max_hr: "athlete max HR",
  hr_zones: "top HR zone bound",
  activity_peak: "this run's own peak",
} as const;

type RepStructureOutput = NonNullable<SimilarSessionsOutput["this_session"]>;
type SimilarSearchOutput = NonNullable<SimilarSessionsOutput["search"]>;

const NOT_INTERVALS_REASON =
  "This activity is not an interval session, so there are no reps to search for.";
const MIXED_REPS_REASON =
  "The reps differ in length (for example a pyramid), so there is no single rep length to search for.";

function toRepStructureOutput(
  structure: RepStructure,
  type: string,
): RepStructureOutput {
  return {
    rep_count: structure.repCount,
    rep_time_s: structure.repTimeS,
    rep_distance_m: structure.repDistanceM,
    ...repPace(structure.paceSecPerKm, type),
    avg_hr: structure.avgHr,
    intensity_pct: structure.intensityPct,
    pace_drift_pct: structure.paceDriftPct,
    hr_drift_bpm: structure.hrDriftBpm,
  };
}

function toSearchOutput(band: SimilarSearchBand): SimilarSearchOutput {
  return {
    rep_time_min_s: band.minSecs,
    rep_time_max_s: band.maxSecs,
    intensity_min_pct: band.intensityUsed ? band.minIntensity : null,
    intensity_max_pct: band.intensityUsed ? band.maxIntensity : null,
    rep_count_min: band.minReps,
    rep_count_max: band.maxReps,
  };
}

/** `a - b`, or null when either is missing. */
const difference = (a: number | null, b: number | null) =>
  a != null && b != null ? a - b : null;

/** "1 <singular>", else "N <plural>". */
const counted = (n: number, singular: string, plural: string) =>
  `${n} ${n === 1 ? singular : plural}`;

/** The band as text: "reps of 225-309 s at 92-107% intensity, 3-7 reps". */
function bandText(search: SimilarSearchOutput): string {
  const intensity =
    search.intensity_min_pct != null && search.intensity_max_pct != null
      ? `at ${search.intensity_min_pct}-${search.intensity_max_pct}% intensity`
      : "at any intensity";
  return `reps of ${search.rep_time_min_s}-${search.rep_time_max_s} s ${intensity}, ${search.rep_count_min}-${search.rep_count_max} reps`;
}

/**
 * Finds earlier sessions with the same reps as `analysis` (#84). It
 * searches only when this session has 2 or more typical reps. intervals.icu's
 * interval search gives the candidates, one bulk read gives their laps, and
 * each candidate is checked with the lap rules of the main analysis
 * (`activityReps`). A failed search or bulk read degrades to `unavailable`
 * with the typed cause: the main analysis is complete, and it is what the
 * athlete asked for first.
 */
async function findSimilarSessions(
  apiKey: string,
  source: { id: string; type: string; startDateLocal: string },
  analysis: IntervalAnalysis,
  progress: ReportProgress,
): Promise<SimilarSessionsOutput> {
  const empty = {
    this_session: null,
    search: null,
    candidates: 0,
    checked: 0,
    skipped: { no_clean_reps: 0, different_reps: 0 },
    sessions: [],
  };
  if (!analysis.isIntervals) {
    return { ...empty, status: "not_intervals", reason: NOT_INTERVALS_REASON };
  }
  const typical = typicalReps(analysis.reps);
  if (typical.length < 2) {
    return { ...empty, status: "mixed_reps", reason: MIXED_REPS_REASON };
  }

  const thisSession = summariseTypicalReps(typical);
  const band = similarSearchBand(typical);
  const searched = {
    ...empty,
    this_session: toRepStructureOutput(thisSession, source.type),
    search: toSearchOutput(band),
  };
  const unavailable = (
    error: unknown,
    what: string,
    candidates: number,
  ): SimilarSessionsOutput => {
    // The operator log keeps the raw message; the athlete gets the typed cause.
    console.error(
      `Error while trying to find sessions like activity ${source.id}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return {
      ...searched,
      status: "unavailable",
      reason: `${what}: ${unavailableReason(error)}.`,
      candidates,
    };
  };

  progress("Searching intervals.icu for sessions with the same reps");
  let rows: IntervalsActivity[];
  try {
    rows = await searchActivitiesByIntervals(apiKey, band);
  } catch (error) {
    return unavailable(error, "The interval search failed", 0);
  }
  const { candidates } = pickCandidates(rows, source);
  const pageFull = rows.length >= SEARCH_LIMIT;
  const toRead = candidates.slice(0, SIMILAR_CANDIDATES_MAX);
  if (toRead.length === 0) {
    const intensity = band.intensityUsed
      ? ` at ${band.minIntensity}-${band.maxIntensity}% intensity`
      : "";
    return {
      ...searched,
      status: "none_found",
      reason: pageFull
        ? `The ${SEARCH_LIMIT} newest matches that intervals.icu returned were all later sessions or other sports, so older sessions were not searched (${band.minReps}-${band.maxReps} reps of ${band.minSecs}-${band.maxSecs} s${intensity}).`
        : `intervals.icu found no earlier session of the same sport with ${band.minReps}-${band.maxReps} reps of ${band.minSecs}-${band.maxSecs} s${intensity}.`,
    };
  }

  progress(`Reading ${toRead.length} candidate sessions`);
  const byId = new Map<string, IntervalsActivity>();
  try {
    const activities = await getActivitiesByIds(
      apiKey,
      toRead.map((row) => row.id),
      { intervals: true },
    );
    for (const activity of activities) byId.set(activity.id, activity);
  } catch (error) {
    return unavailable(
      error,
      "The candidate sessions could not be read",
      candidates.length,
    );
  }

  const sessions: SimilarSessionsOutput["sessions"] = [];
  const skipped = { no_clean_reps: 0, different_reps: 0 };
  let checked = 0;
  for (const row of toRead) {
    if (sessions.length >= SIMILAR_SESSIONS_MAX) break;
    // Deleted between the two reads: the bulk read drops it with no error.
    const activity = byId.get(row.id);
    if (!activity) continue;
    checked++;
    const reps = activityReps(activity);
    if (!reps) {
      skipped.no_clean_reps++;
      continue;
    }
    const candidateTypical = typicalReps(reps);
    const structure =
      candidateTypical.length >= 2
        ? summariseTypicalReps(candidateTypical)
        : null;
    if (!structure || !sameRepStructure(structure, thisSession)) {
      skipped.different_reps++;
      continue;
    }
    sessions.push({
      activity_id: activity.id,
      name: activityDisplayName(activity),
      date: activity.start_date_local,
      type: activity.type ?? "Workout",
      ...toRepStructureOutput(structure, activity.type ?? source.type),
      pace_delta_sec_per_km: difference(
        structure.paceSecPerKm,
        thisSession.paceSecPerKm,
      ),
      hr_delta_bpm: difference(structure.avgHr, thisSession.avgHr),
    });
  }

  const counts = { candidates: candidates.length, checked, skipped };
  if (sessions.length > 0) {
    return { ...searched, ...counts, status: "found", reason: null, sessions };
  }
  const notChecked = candidates.length - checked;
  const more =
    notChecked > 0
      ? ` ${counted(notChecked, "older candidate was", "older candidates were")} not checked, so ${candidates.length} were found in all.`
      : "";
  const why = `${counted(skipped.no_clean_reps, "shows no clean reps", "show no clean reps")}, ${counted(skipped.different_reps, "has different reps", "have different reps")}`;
  return {
    ...searched,
    ...counts,
    status: "none_found",
    reason:
      checked === 0
        ? "The earlier sessions that intervals.icu found could not be read."
        : checked === 1
          ? `The 1 earlier session that intervals.icu found does not have the same reps in its laps (${why}).${more}`
          : `None of the ${checked} earlier sessions that intervals.icu found has the same reps in its laps (${why}).${more}`,
  };
}

/** "last rep 5% faster", "even pace", or null with no pace drift. */
function driftText(paceDriftPct: number | null): string | null {
  if (paceDriftPct == null) return null;
  if (paceDriftPct === 0) return "even pace";
  return `last rep ${Math.abs(paceDriftPct)}% ${paceDriftPct > 0 ? "slower" : "faster"}`;
}

/** One line of the similar block: the parts that are present, comma-joined. */
const joinParts = (parts: Array<string | null>) =>
  parts.filter((part): part is string => part != null).join(", ");

/** The text block for `similar`, after the HR signal line. */
function similarLines(
  similar: SimilarSessionsOutput,
  sourceDate: string,
): string[] {
  const mine = similar.this_session;
  if (similar.status !== "found" || !mine || !similar.search) {
    const label = similar.status === "unavailable" ? "unavailable" : "none";
    return [`Similar earlier sessions: ${label}. ${similar.reason ?? ""}`];
  }

  const pace = (structure: RepStructureOutput) =>
    repPaceText(structure) ?? "no pace";
  const lines = [
    `Similar earlier sessions (typical rep: ${mine.rep_distance_m} m in ${formatDuration(mine.rep_time_s)}, ${counted(mine.rep_count, "rep", "reps")}):`,
    `  ${joinParts([
      `This session ${sourceDate.slice(0, 10)}: ${mine.rep_count} × ${mine.rep_distance_m} m at ${pace(mine)}`,
      mine.avg_hr != null ? `${mine.avg_hr} bpm` : "no HR",
      driftText(mine.pace_drift_pct),
    ])}`,
  ];
  for (const session of similar.sessions) {
    const paceDiff =
      session.pace_delta_sec_per_km != null
        ? ` (${formatSigned(session.pace_delta_sec_per_km)} s/km)`
        : "";
    const hrDiff =
      session.hr_delta_bpm != null
        ? ` (${formatSigned(session.hr_delta_bpm)})`
        : "";
    lines.push(
      `  ${joinParts([
        `${session.date.slice(0, 10)} ${session.name} (${session.activity_id}): ${session.rep_count} × ${session.rep_distance_m} m at ${pace(session)}${paceDiff}`,
        session.avg_hr != null ? `${session.avg_hr} bpm${hrDiff}` : "no HR",
        driftText(session.pace_drift_pct),
      ])}`,
    );
  }
  lines.push(
    "  In brackets: the change against this session; + is slower pace or higher HR.",
  );
  // Older candidates once 5 matched or past the read cap, and any candidate
  // deleted between the search and the bulk read.
  const notChecked = similar.candidates - similar.checked;
  const tally = [
    counted(similar.sessions.length, "matches", "match"),
    counted(
      similar.skipped.no_clean_reps,
      "shows no clean reps in its laps",
      "show no clean reps in their laps",
    ),
    counted(
      similar.skipped.different_reps,
      "has different reps",
      "have different reps",
    ),
  ].join(", ");
  lines.push(
    `  Checked ${similar.checked} of ${similar.candidates} earlier sessions that intervals.icu found (${bandText(similar.search)}): ${tally}.${notChecked > 0 ? ` ${counted(notChecked, "candidate was", "candidates were")} not checked.` : ""}`,
  );
  return lines;
}

/** A session can be moved within its week and stay paired with its planned day. */
const PLAN_DAYS_AROUND = 7;

/**
 * The planned workout this activity completed, against its laps (#586). An
 * unpaired activity sends no request, and a failed read costs only this part.
 */
async function comparePlan(
  apiKey: string,
  activity: IntervalsActivity,
  progress: ReportProgress,
): Promise<PlanComparison> {
  const eventId = activity.paired_event_id;
  if (eventId == null)
    return noPlanComparison(
      "not_paired",
      "This activity is not paired with a planned workout in intervals.icu.",
    );
  progress("Reading the planned workout");
  const day = activity.start_date_local.slice(0, 10);
  try {
    const events = await listPlannedWorkouts(apiKey, {
      oldest: addDays(day, -PLAN_DAYS_AROUND),
      newest: addDays(day, PLAN_DAYS_AROUND),
    });
    const event = events.find((e) => e.id === eventId);
    return event
      ? comparePlanWithLaps(event, activity)
      : noPlanComparison(
          "unavailable",
          `The paired calendar event is not a planned workout within ${PLAN_DAYS_AROUND} days of this activity.`,
        );
  } catch (error) {
    // A cancelled call must stop here, not report a missing plan.
    if (error instanceof CallCancelledError) throw error;
    console.error(
      `${name}: planned workout read failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return noPlanComparison(
      "unavailable",
      `The planned workout could not be read: ${unavailableReason(error)}.`,
    );
  }
}

/** "3 s/km faster than the range", or why there is no judgement. */
function stepResultText(step: PlannedStepResult): string {
  if (step.result === "no_lap") return "no lap found";
  if (step.result === "not_judged") return `not judged: ${step.reason}`;
  const pace = step.outside_sec_per_km;
  const bpm = step.outside_bpm;
  // One target needs no name; with two, each says which it is.
  const both = pace !== null && bpm !== null;
  return joinParts([
    pace === null
      ? null
      : pace === 0
        ? both || step.reason
          ? "pace in range"
          : "in range"
        : `${pace} s/km ${step.result} than the range`,
    bpm === null
      ? null
      : bpm === 0
        ? both || step.reason
          ? "heart rate in range"
          : "in range"
        : step.result === "higher" || step.result === "lower"
          ? `${bpm} bpm ${step.result} than the range`
          : `heart rate ${bpm} bpm outside its range`,
    step.reason && `other target not judged: ${step.reason}`,
  ]);
}

const GOAL_TEXT = { short: "cut short", long: "longer than planned" };

function planLines(plan: PlanComparison): string[] {
  const about = plan.name
    ? ` "${plan.name}" (planned ${plan.planned_date})`
    : "";
  const text = plan.description ? [`  Description: "${plan.description}"`] : [];
  if (plan.status !== "matched")
    return [`Against the plan${about}: ${plan.reason}`, ...text];
  const lines = [`Against the plan${about}: ${plan.verdict}.`];
  if (plan.match_basis === "goal_order")
    lines.push(
      "  The laps are not one per step, so they were lined up by distance and time.",
    );
  if (plan.match_basis === "whole_run")
    lines.push("  One planned step, compared with the whole run.");
  for (const step of plan.steps) {
    const did = joinParts([
      step.last_lap_index === null
        ? null
        : `laps ${step.lap_index} to ${step.last_lap_index}`,
      step.distance_m === null ? null : `${step.distance_m} m`,
      step.time_s === null ? null : formatDuration(step.time_s),
      step.pace_min_per_km && `${step.pace_min_per_km} /km`,
      step.gap_min_per_km && `GAP ${step.gap_min_per_km} /km`,
      step.avg_hr === null ? null : `${step.avg_hr} bpm`,
      step.goal === "short" || step.goal === "long"
        ? GOAL_TEXT[step.goal]
        : null,
    ]);
    lines.push(
      `  ${step.step}. ${step.work_step === null ? "" : `[work ${step.work_step}] `}${step.planned}: ${did ? `${did}; ` : ""}${stepResultText(step)}`,
    );
  }
  if (plan.steps_left_out > 0)
    lines.push(`  and ${plan.steps_left_out} more steps`);
  return [...lines, ...text];
}

export const getIntervalAnalysisTool = {
  name,
  title: "Interval analysis",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: IntervalAnalysisOutputSchema,
  execute: async (
    { id, findSimilar }: GetIntervalAnalysisInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    try {
      progress(`Fetching activity ${id}`);
      const activity = await getActivity(apiKey, id);
      const type = activity.type ?? "Workout";
      const displayName = activity.name ?? type;

      progress(`Fetching streams for "${displayName}"`);
      let streams: Awaited<ReturnType<typeof loadIntervalsStreams>>;
      try {
        streams = await loadIntervalsStreams(apiKey, id, [...STREAM_TYPES]);
      } catch (error) {
        if (error instanceof IntervalsStreamsUnavailableError) {
          noteToolFailure(error);
          return {
            content: [
              {
                type: "text" as const,
                text: `❌ No data streams are recorded for "${displayName}" (activity ${id}): manual activities have no recorded samples to analyse.`,
              },
            ],
            isError: true,
          };
        }
        throw error;
      }

      progress("Computing interval analysis", { important: true });
      const intervalStreams: IntervalStreams = {
        time: streams.time,
        distance: streams.distance ?? [],
        moving: streams.moving,
        heartrate: streams.heartrate,
        cadence: streams.cadence,
        watts: streams.watts,
      };
      const laps = (activity.icu_intervals ?? []).map(toIntervalLap);
      const analysis = computeIntervalAnalysis(
        intervalStreams,
        laps,
        {
          athleteMaxHr: activity.athlete_max_hr,
          hrZones: activity.icu_hr_zones,
        },
        { indoor: isIndoor(activity), running: isPaceActivity(type) },
      );
      const cadenceUnitLabel = cadenceLabel(type);
      const similar = findSimilar
        ? await findSimilarSessions(
            apiKey,
            // The API's own `i`-prefixed id, as the search rows carry it: the
            // `id` input may be bare digits.
            {
              id: activity.id,
              type,
              startDateLocal: activity.start_date_local,
            },
            analysis,
            progress,
          )
        : undefined;

      const planned = await comparePlan(apiKey, activity, progress);

      const build = (shownSteps: number) => {
        const structured = {
          activity_id: id,
          name: displayName,
          date: activity.start_date_local,
          type,
          is_intervals: analysis.isIntervals,
          source: analysis.source,
          confidence: analysis.confidence,
          reasoning: analysis.reasoning,
          reps: analysis.reps.map((rep) => ({
            index: rep.index,
            start_km: rep.startKm,
            distance_m: rep.distanceM,
            moving_time_s: rep.movingTimeS,
            moving_time_formatted: formatDuration(rep.movingTimeS),
            ...repPace(rep.paceSecPerKm, type),
            avg_hr: rep.avgHr,
            avg_cadence: cadenceSpm(rep.avgCadence, type),
            avg_watts: rep.avgWatts,
            intensity_pct: rep.intensityPct,
          })),
          rests: analysis.rests.map((rest) => ({
            start_time_s: rest.startTimeS,
            at_km: rest.atKm,
            duration_s: rest.durationS,
            kind: rest.kind,
            reason: rest.reason,
          })),
          fade: analysis.fade
            ? {
                pace_drift_pct: analysis.fade.paceDriftPct,
                hr_drift_bpm: analysis.fade.hrDriftBpm,
                cadence_drift_pct: analysis.fade.cadenceDriftPct,
                summary: analysis.fade.summary,
              }
            : null,
          hr_signal: analysis.hrSignal
            ? {
                max_hr: analysis.hrSignal.maxHr,
                max_hr_source: analysis.hrSignal.maxHrSource,
                high_intensity_share_pct:
                  Math.round(analysis.hrSignal.highIntensityShare * 1000) / 10,
                assessment: analysis.hrSignal.assessment,
              }
            : null,
          units: {
            distance: "km" as const,
            pace: "min/km" as const,
            time: "s" as const,
            hr: "bpm" as const,
            cadence: cadenceUnit(type),
            cadence_label: cadenceUnitLabel,
            power: "W" as const,
          },
          warnings: [
            ...analysis.warnings,
            ...ignoreWarnings(activity, { hr: true, pace: true }),
          ],
          ...(similar ? { similar } : {}),
          planned: {
            ...planned,
            steps: planned.steps.slice(0, shownSteps),
            steps_left_out:
              planned.steps_left_out + planned.steps.length - shownSteps,
          },
        };

        const lines = [
          `Interval Analysis: ${structured.name} (${structured.date})`,
          structured.is_intervals
            ? `Verdict: interval session, ${structured.reps.length} work reps (confidence: ${structured.confidence})`
            : `Verdict: not an interval session (confidence: ${structured.confidence})`,
          `Reasoning: ${structured.reasoning}`,
          "",
        ];

        if (structured.reps.length > 0) {
          lines.push("Reps:");
          for (const rep of structured.reps) {
            const parts = [
              `${rep.distance_m} m in ${rep.moving_time_formatted}`,
              repPaceText(rep),
              rep.avg_hr != null ? `${rep.avg_hr} bpm` : null,
              rep.avg_cadence != null
                ? `${rep.avg_cadence} ${cadenceUnitLabel}`
                : null,
              rep.avg_watts != null ? `${rep.avg_watts} W` : null,
            ].filter(Boolean);
            lines.push(
              `  ${rep.index}. km ${rep.start_km}: ${parts.join(", ")}`,
            );
          }
          lines.push("");
        }

        if (structured.fade) {
          lines.push(`Fade: ${structured.fade.summary}`, "");
        }

        if (structured.rests.length > 0) {
          lines.push("Rests:");
          for (const rest of structured.rests) {
            lines.push(`  km ${rest.at_km}: ${rest.reason}`);
          }
          lines.push("");
        }

        if (structured.hr_signal) {
          lines.push(
            `HR signal: ${structured.hr_signal.assessment} (${structured.hr_signal.high_intensity_share_pct}% of moving time at ≥88% of ${structured.hr_signal.max_hr} bpm, ${MAX_HR_SOURCE_TEXT[structured.hr_signal.max_hr_source]})`,
          );
        }

        if (similar) {
          if (lines[lines.length - 1] !== "") lines.push("");
          lines.push(...similarLines(similar, structured.date));
        }

        if (lines[lines.length - 1] !== "") lines.push("");
        lines.push(...planLines(structured.planned));

        for (const warning of structured.warnings) {
          lines.push(`Warning: ${warning}`);
        }

        return { text: lines.join("\n"), structured };
      };
      // A long workout lists as many steps as fit; the verdict covers them all.
      const { text, structured } = fitListToBudget(planned.steps.length, build);
      warnOnSchemaDrift(name, IntervalAnalysisOutputSchema, structured);
      return {
        content: [{ type: "text" as const, text }],
        structuredContent: structured,
      };
    } catch (error) {
      if (error instanceof IntervalAnalysisError) {
        noteToolFailure(error);
        return {
          content: [{ type: "text" as const, text: `❌ ${error.message}` }],
          isError: true,
        };
      }
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, {
              context: `compute interval analysis for activity ${id}`,
              notFound: `Activity ${id} was not found.`,
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
