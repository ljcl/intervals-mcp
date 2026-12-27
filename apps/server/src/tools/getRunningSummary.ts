import { z } from "zod";
import {
  type ActivityWeather,
  formatWeatherLine,
  loadActivityWeather,
} from "../activityWeather";
import { hrZoneRangeText, resolveHrZones } from "../activityZones";
import {
  AerobicAnalysisError,
  interpretDecoupling,
  UNSTEADY_DECOUPLING,
  type UnsteadyRunKind,
} from "../aerobicAnalysis";
import {
  type ElevationSource,
  elevationSourcePhrase,
} from "../elevationSource";
import {
  formatDuration,
  formatSigned,
  INDOOR_NOTE,
  round,
  STRAVA_STUB_NOTE,
} from "../formatters";
import { type GapModel } from "../hillAnalysis";
import { unsteadyRunKind } from "../intervalAnalysis";
import {
  formatLapLine,
  LAP_MOVING_TIME_NOTE,
  type LapEntry,
  mapIntervalsToLaps,
} from "../intervalLaps";
import {
  getActivity as getActivityClient,
  getSportSettings,
  type IntervalsActivity,
  type IntervalsSportSettings,
} from "../intervalsClient";
import { IntervalsStreamsUnavailableError } from "../intervalsStreams";
import { planOfActivity, type WorkoutPlan } from "../plannedWorkouts";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import {
  assessCadence,
  assessRunningDynamics,
  PACE_ACTIVITY_TYPES,
} from "../utils/running";
import { READ_ONLY } from "./_annotations";
import { notARunText, toolErrorText } from "./_errors";
import { intervalsActivityIdInput } from "./_ids";
import { loadPairedWorkout } from "./_pairedWorkout";
import { fitListToBudget } from "./_responseBudget";
import {
  type ActivityDetail,
  formatAchievementsLine,
  formatGearLine,
  formatHrRecoveryLine,
  formatLoadLine,
  formatMetricsLine,
  mapActivityDetail,
  resolveActivityGearName,
  truncateDescription,
} from "./getActivity";
import {
  type StreamAerobicResult,
  streamAerobicAnalysis,
} from "./getAerobicAnalysis";
import { RunningSummaryOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "get-running-summary";

const description = `
Returns a run-focused summary of one intervals.icu activity: get-activity's
detail plus a cadence assessment, HR zone time and percent, ground contact
time and vertical oscillation assessments, the lap table, and the planned
workout when the run is paired with one. The best single call for "how was my
run?" and "what was this run meant to be?".

It already includes the laps and HR zone time, so skip get-activity-laps and
get-activity-zones. Use get-running-dynamics for per-interval dynamics, the
analysis tools (get-split-analysis, get-hill-analysis, get-interval-analysis,
get-aerobic-analysis) for deeper questions, and get-activity for other
sports.

Notes:
- Accepts Run, TrailRun and VirtualRun only; other types return an error
  that points to get-activity.
- When intervals.icu has no decoupling or efficiency factor, both are
  computed from the streams on the grade-adjusted basis and marked
  computed, as get-aerobic-analysis computes them.
- planned gives the plan, not whether its paces were hit: use
  get-interval-analysis for that. load_vs_planned_pct compares training load
  only.
- Weather: temperature, humidity and dew point from the FIT file, and
  intervals.icu's modelled wind (with head and tailwind share) and rain,
  each when there is one.
- HR zones use the activity's own bounds, else the Run sport settings; the
  zone summary is left out, with a note, when neither matches.
- The text lists at most 20 laps; structuredContent.laps has all of them, up
  to the response size limit (about 80+ laps). get-activity-laps with fromLap
  lists the rest.
`;

const inputSchema = z.object({
  id: intervalsActivityIdInput("The intervals.icu activity id."),
});

type GetRunningSummaryInput = z.infer<typeof inputSchema>;

const MAX_LAP_LINES = 20;

interface HrZoneSummaryEntry {
  zone: number;
  min_bpm: number | null;
  max_bpm: number | null;
  seconds: number;
  percent: number;
}

interface HrZoneSummary {
  source: "activity" | "sport_settings";
  total_seconds: number;
  zones: HrZoneSummaryEntry[];
}

interface DynamicsAssessment {
  vertical_oscillation: string | null;
  ground_contact_time: string | null;
}

/**
 * `ActivityDetail` minus `intervals`: `laps` (below, from the same
 * `icu_intervals`) replaces it rather than shipping the same interval
 * breakdown twice in different shapes.
 */
export interface RunningSummary extends Omit<ActivityDetail, "intervals"> {
  /** Where `decoupling_pct` comes from; null when it is null. */
  decoupling_source: AerobicSource | null;
  /** Where `efficiency_factor` comes from; null when it is null. */
  efficiency_factor_source: AerobicSource | null;
  /** The basis of the computed values ("pace" without elevation data). */
  aerobic_basis: "gap" | "pace" | null;
  /** Why a missing value was not computed, or a warning on one that is there. */
  aerobic_note: string | null;
  /** The altitude stream the computed values read; null when none did. */
  elevation_source: ElevationSource | null;
  elevation_note: string | null;
  /** The GAP model of the computed values; null off the gap basis. */
  gap_model: GapModel | null;
  gap_note: string | null;
  cadence_assessment: string | null;
  hr_zone_summary: HrZoneSummary | null;
  hr_zone_note: string | null;
  dynamics_assessment: DynamicsAssessment | null;
  planned?: RunPlan;
  laps: LapEntry[];
}

/** What the run was meant to be, or why that is not known (#587). */
export interface RunPlan {
  status: "found" | "not_paired" | "unavailable";
  reason: string | null;
  workout: WorkoutPlan | null;
}

async function loadRunPlan(
  apiKey: string,
  activity: IntervalsActivity,
): Promise<RunPlan> {
  const plan = await loadPairedWorkout(apiKey, activity, name);
  return plan.status === "found"
    ? {
        status: "found",
        reason: null,
        workout: planOfActivity(plan.event, activity),
      }
    : { status: plan.status, reason: plan.reason, workout: null };
}

type AerobicSource = "intervals.icu" | "computed";

/**
 * The stream analysis behind a missing decoupling or efficiency factor:
 * `result` when it ran, `note` when the activity cannot be analysed (no
 * streams, no heart rate). Any other failure propagates, as the stream
 * loader's contract requires.
 */
export interface ComputedAerobic {
  result: StreamAerobicResult | null;
  note: string | null;
}

/**
 * Computes decoupling and efficiency factor from the streams on the gap
 * basis when intervals.icu has either one missing; null when it has both.
 */
async function computeMissingAerobic(
  apiKey: string,
  id: string,
  activity: IntervalsActivity,
  sportSettings: IntervalsSportSettings | null,
): Promise<ComputedAerobic | null> {
  if (activity.decoupling != null && activity.icu_efficiency_factor != null)
    return null;
  try {
    return {
      result: await streamAerobicAnalysis(apiKey, id, activity, sportSettings, {
        basis: "gap",
      }),
      note: null,
    };
  } catch (error) {
    if (error instanceof IntervalsStreamsUnavailableError)
      return {
        result: null,
        note: "not computed: the activity has no streams",
      };
    if (error instanceof AerobicAnalysisError)
      return { result: null, note: `not computed: ${error.message}` };
    throw error;
  }
}

/**
 * The decoupling and efficiency factor fields: intervals.icu's own where it
 * has them, else the computed ones, each with its source.
 */
function aerobicFields(
  detail: Pick<ActivityDetail, "decoupling_pct" | "efficiency_factor">,
  computed: ComputedAerobic | null,
  unsteady: UnsteadyRunKind | null,
): Pick<
  RunningSummary,
  | "decoupling_pct"
  | "decoupling_source"
  | "efficiency_factor"
  | "efficiency_factor_source"
  | "aerobic_basis"
  | "aerobic_note"
  | "elevation_source"
  | "elevation_note"
  | "gap_model"
  | "gap_note"
> {
  const result = computed?.result ?? null;
  const decoupling =
    detail.decoupling_pct ??
    (result ? round(result.analysis.decouplingPct, 1) : null);
  const efficiency =
    detail.efficiency_factor ??
    (result ? round(result.analysis.efficiencyFactor, 3) : null);
  const usedComputed =
    result !== null &&
    (detail.decoupling_pct == null || detail.efficiency_factor == null);
  const warnings = result
    ? [...result.warnings, ...result.analysis.warnings]
    : [];
  if (unsteady && decoupling != null)
    warnings.push(UNSTEADY_DECOUPLING[unsteady].note);
  return {
    decoupling_pct: decoupling,
    decoupling_source:
      detail.decoupling_pct != null
        ? "intervals.icu"
        : decoupling != null
          ? "computed"
          : null,
    efficiency_factor: efficiency,
    efficiency_factor_source:
      detail.efficiency_factor != null
        ? "intervals.icu"
        : efficiency != null
          ? "computed"
          : null,
    aerobic_basis:
      usedComputed && result && result.basis !== "power" ? result.basis : null,
    aerobic_note:
      [
        // A sentence only when another one follows it.
        computed?.note && warnings.length > 0
          ? `${computed.note.replace(/\.$/, "")}.`
          : computed?.note,
        ...warnings,
      ]
        .filter(Boolean)
        .join(" ") || null,
    // Named only for values this tool computed: intervals.icu does not say
    // what its own decoupling and efficiency factor read.
    elevation_source: usedComputed ? result.elevationSource : null,
    elevation_note: usedComputed ? result.elevationNote : null,
    gap_model: usedComputed ? result.gapModel : null,
    gap_note: usedComputed ? result.gapNote : null,
  };
}

/**
 * HR zone summary from `resolveHrZones`, the bounds `get-activity`'s
 * `hr_zones` use too; only the output shape differs (adds `source` and
 * per-zone `percent`). No summary, with the resolver's note, when no bounds
 * match the recorded zone times.
 */
function buildHrZoneSummary(
  activity: IntervalsActivity,
  sportSettings: IntervalsSportSettings | null,
  type: string,
): { summary: HrZoneSummary | null; note: string | null } {
  const { set, source, note } = resolveHrZones(activity, sportSettings, type);
  if (!set) return { summary: null, note };
  return {
    summary: {
      source,
      total_seconds: set.totalSeconds,
      zones: set.buckets.map((bucket) => ({
        zone: bucket.zone,
        min_bpm: bucket.min,
        max_bpm: bucket.max,
        seconds: bucket.seconds,
        percent: bucket.pct,
      })),
    },
    note: null,
  };
}

/**
 * Maps one raw intervals.icu activity (with `icu_intervals` populated) plus
 * the athlete's Run sport settings into the running summary: get-activity's
 * `mapActivityDetail` plus run-specific assessments and laps. `gearName` is
 * passed on to `mapActivityDetail` (from `resolveActivityGearName`).
 * Exported for direct testing.
 */
export function mapRunningSummary(
  activity: IntervalsActivity,
  sportSettings: IntervalsSportSettings | null,
  gearName: string | null = activity.gear?.name ?? null,
  computedAerobic: ComputedAerobic | null = null,
  weather?: ActivityWeather | null,
  planned?: RunPlan,
): RunningSummary {
  const type = activity.type ?? "Workout";
  // `intervals` is dropped: `laps` below carries the same icu_intervals
  // breakdown in the shape this tool wants, and shipping both duplicates it.
  const { intervals: _intervals, ...detail } = mapActivityDetail(
    activity,
    sportSettings,
    gearName,
    weather,
  );

  const { summary: hrZoneSummary, note: hrZoneNote } = buildHrZoneSummary(
    activity,
    sportSettings,
    type,
  );

  const dyn = detail.running_dynamics;
  const dynamicsAssessment: DynamicsAssessment | null = dyn
    ? (() => {
        const rd = assessRunningDynamics(
          dyn.vertical_oscillation_mm,
          dyn.stance_time_ms,
        );
        return {
          vertical_oscillation: rd.vertical_oscillation?.message ?? null,
          ground_contact_time: rd.ground_contact_time?.message ?? null,
        };
      })()
    : null;

  const laps =
    activity.icu_intervals && activity.icu_intervals.length > 0
      ? mapIntervalsToLaps(activity, activity.icu_intervals)
      : [];

  return {
    ...detail,
    ...aerobicFields(detail, computedAerobic, unsteadyRunKind(activity)),
    cadence_assessment: assessCadence(detail.average_cadence_spm),
    hr_zone_summary: hrZoneSummary,
    hr_zone_note: hrZoneNote,
    dynamics_assessment: dynamicsAssessment,
    ...(planned && { planned }),
    laps,
  };
}

function formatHrZoneSummaryLine(d: RunningSummary): string | null {
  if (d.hr_zone_summary) {
    const zones = d.hr_zone_summary.zones
      .map((z) => {
        const range =
          z.max_bpm == null
            ? `${z.min_bpm}+`
            : z.min_bpm != null
              ? hrZoneRangeText({ min: z.min_bpm, max: z.max_bpm })
              : `<=${z.max_bpm}`;
        return `Z${z.zone} ${range} ${formatDuration(z.seconds)} (${z.percent}%)`;
      })
      .join(", ");
    return `HR zones: ${zones}`;
  }
  if (d.hr_zone_note) return `HR zones: ${d.hr_zone_note}`;
  return null;
}

const BASIS_TEXT: Record<"gap" | "pace", string> = {
  gap: "grade-adjusted",
  pace: "raw pace, no elevation data",
};

const GAP_MODEL_TEXT: Record<GapModel, string> = {
  strava: "Strava",
  minetti: "Minetti",
};

/**
 * The computed decoupling and efficiency factor, on their own line so they
 * never read as intervals.icu's (the load line has those), or why a missing
 * one was not computed. Only the note, if there is one, when intervals.icu has
 * both.
 */
function formatComputedAerobicLine(d: RunningSummary): string | null {
  const parts: string[] = [];
  // No band on a run that is not steady: the note says why (#582, #662).
  const band =
    d.decoupling_pct == null ||
    Object.values(UNSTEADY_DECOUPLING).some(({ note }) =>
      d.aerobic_note?.includes(note),
    )
      ? null
      : interpretDecoupling(d.decoupling_pct).split(":")[0];
  if (d.decoupling_source === "computed" && d.decoupling_pct != null)
    parts.push(
      `decoupling ${formatSigned(d.decoupling_pct, 1)}%${band ? ` (${band})` : ""}`,
    );
  if (d.efficiency_factor_source === "computed" && d.efficiency_factor != null)
    parts.push(`EF ${d.efficiency_factor} m/min per beat`);
  const note = d.aerobic_note ? ` Note: ${d.aerobic_note}` : "";
  if (parts.length === 0)
    return d.aerobic_note ? `Aerobic: ${d.aerobic_note}` : null;
  const basis = d.aerobic_basis ? `, ${BASIS_TEXT[d.aerobic_basis]}` : "";
  const sources = [
    d.gap_model ? `${GAP_MODEL_TEXT[d.gap_model]} GAP model` : null,
    d.elevation_source ? elevationSourcePhrase(d.elevation_source) : null,
  ].filter((part) => part != null);
  const sourceText = sources.length > 0 ? `, ${sources.join(", ")}` : "";
  const sourceNotes = [d.gap_note, d.elevation_note]
    .filter((text) => text != null)
    .map((text) => ` ${text}`)
    .join("");
  return `Aerobic (computed from the streams${basis}${sourceText}; intervals.icu has none): ${parts.join(", ")}.${note}${sourceNotes}`;
}

function formatDynamicsAssessmentLine(d: RunningSummary): string | null {
  if (!d.dynamics_assessment) return null;
  const parts: string[] = [];
  if (d.dynamics_assessment.vertical_oscillation)
    parts.push(`VO ${d.dynamics_assessment.vertical_oscillation}`);
  if (d.dynamics_assessment.ground_contact_time)
    parts.push(`GCT ${d.dynamics_assessment.ground_contact_time}`);
  if (parts.length === 0) return null;
  return `Dynamics assessment: ${parts.join("; ")}`;
}

const TARGET_TEXT: Record<WorkoutPlan["target_source"], string | null> = {
  steps: null,
  some_steps: "Some main steps have no set target",
  text: "No main step has a set target; any target is in the text",
  none: "No target is set for the main steps",
};

/** The plan on one line, with its load ratio named as load. */
function formatPlanLine(plan: RunPlan, runDate: string): string {
  const w = plan.workout;
  if (!w)
    return plan.status === "not_paired"
      ? "Planned: not linked to a planned workout"
      : `Planned: ${plan.reason}`;
  const amounts = [
    w.planned_distance_km === null ? null : `${w.planned_distance_km} km`,
    w.planned_time_s === null ? null : formatDuration(w.planned_time_s),
    w.planned_load === null ? null : `load ${Math.round(w.planned_load)}`,
    w.load_vs_planned_pct === null
      ? null
      : `actual load was ${w.load_vs_planned_pct}% of planned (load only, not pace)`,
  ].filter((part) => part !== null);
  const moved =
    w.date === runDate.slice(0, 10) ? "" : ` (planned for ${w.date})`;
  return [
    `Planned: "${w.name}"${moved}${amounts.length > 0 ? `, ${amounts.join(", ")}` : ""}`,
    w.steps.length > 0 ? `Steps: ${w.steps.join("; ")}` : null,
    TARGET_TEXT[w.target_source],
    w.description && `Plan description: "${w.description}"`,
    w.warning,
  ]
    .filter(Boolean)
    .map((part) => part!.replace(/\.$/, ""))
    .join(". ");
}

/** Builds the tool's text response. Exported for direct testing. */
export function formatRunningSummaryText(
  d: RunningSummary,
  lapTotal = d.laps.length,
): string {
  const lines = [`${d.date} ${d.type} ${d.name} [${d.id}]`];
  if (d.is_strava_stub) lines.push(STRAVA_STUB_NOTE);
  if (d.indoor) lines.push(INDOOR_NOTE);

  lines.push(formatMetricsLine(d));

  if (d.planned) lines.push(formatPlanLine(d.planned, d.date));

  const achievementsLine = formatAchievementsLine(d);
  if (achievementsLine) lines.push(achievementsLine);

  const loadLine = formatLoadLine(d);
  if (loadLine) lines.push(loadLine);

  const aerobicLine = formatComputedAerobicLine(d);
  if (aerobicLine) lines.push(aerobicLine);

  const hrRecoveryLine = formatHrRecoveryLine(d);
  if (hrRecoveryLine) lines.push(hrRecoveryLine);

  const weatherLine = formatWeatherLine(d.weather);
  if (weatherLine) lines.push(weatherLine);

  if (d.cadence_assessment)
    lines.push(`Cadence assessment: ${d.cadence_assessment}`);

  const dynamicsLine = formatDynamicsAssessmentLine(d);
  if (dynamicsLine) lines.push(dynamicsLine);

  const hrZonesLine = formatHrZoneSummaryLine(d);
  if (hrZonesLine) lines.push(hrZonesLine);

  const gearLine = formatGearLine(d);
  if (gearLine) lines.push(gearLine);

  if (d.description) {
    lines.push(`Description: ${truncateDescription(d.description)}`);
  }

  if (d.laps.length > 0) {
    lines.push(`Laps (${LAP_MOVING_TIME_NOTE}):`);
    const shown = d.laps.slice(0, MAX_LAP_LINES);
    for (const lap of shown) lines.push(formatLapLine(lap, "spm"));
    const remaining = lapTotal - shown.length;
    if (remaining > 0)
      lines.push(
        `(${remaining} more: get-activity-laps with fromLap ${shown.length + 1} lists the rest)`,
      );
    if (d.laps.length < lapTotal)
      lines.push(
        `structuredContent.laps keeps the first ${d.laps.length} of ${lapTotal} laps, to stay under the response size limit.`,
      );
  }

  return lines.join("\n");
}

export const getRunningSummaryTool = {
  name,
  title: "Running summary",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: RunningSummaryOutputSchema,
  execute: async (
    { id }: GetRunningSummaryInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    try {
      progress(`Fetching activity ${id}`);
      // Same independent-fetch shape as get-activity: sport settings degrade
      // to null on failure rather than failing the call.
      const [activity, sportSettingsResult] = await Promise.all([
        getActivityClient(apiKey, id),
        getSportSettings(apiKey, "Run").catch(
          (): IntervalsSportSettings | null => null,
        ),
      ]);

      const type = activity.type ?? "Workout";
      // The one run-type set: runs are the types with a pace.
      if (!PACE_ACTIVITY_TYPES.has(type)) {
        return {
          content: [
            {
              type: "text" as const,
              text: notARunText(name, activity, id, type),
            },
          ],
          isError: true,
        };
      }

      // After the run-type check, so a rejected non-run sends no further
      // read. The streams are read only when intervals.icu lacks decoupling
      // or the efficiency factor.
      progress(
        `Reading gear, weather, the plan and streams for "${activity.name ?? id}"`,
      );
      const [gearName, computedAerobic, weather, planned] = await Promise.all([
        resolveActivityGearName(apiKey, activity),
        computeMissingAerobic(apiKey, id, activity, sportSettingsResult),
        loadActivityWeather(apiKey, id, activity),
        loadRunPlan(apiKey, activity),
      ]);
      const summary = mapRunningSummary(
        activity,
        sportSettingsResult,
        gearName,
        computedAerobic,
        weather,
        planned,
      );
      warnOnSchemaDrift(name, RunningSummaryOutputSchema, summary);

      // The text caps its lap lines; the structured laps need the budget (#234).
      const { text, structured } = fitListToBudget(summary.laps.length, (n) => {
        const shown = { ...summary, laps: summary.laps.slice(0, n) };
        return {
          text: formatRunningSummaryText(shown, summary.laps.length),
          structured: shown,
        };
      });

      return {
        content: [{ type: "text" as const, text }],
        structuredContent: structured,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, {
              context: `summarise run ${id}`,
              notFound: `Activity ${id} was not found.`,
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
