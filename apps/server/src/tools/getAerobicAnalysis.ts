import { z } from "zod";
import { ignoreWarnings } from "../activityIgnore";
import {
  type AerobicAnalysis,
  AerobicAnalysisError,
  type AerobicStreams,
  computeAerobicAnalysis,
  interpretDecoupling,
  UNSTEADY_DECOUPLING,
} from "../aerobicAnalysis";
import {
  decouplingSensitivity,
  ELEVATION_SOURCE_CHOICES,
  type ElevationSource,
  elevationGainLine,
  elevationLines,
  type ResolvedElevation,
  resolveBothElevations,
  resolveElevation,
  streamGainM,
} from "../elevationSource";
import { formatSigned, round } from "../formatters";
import {
  type GapModel,
  gapModelLine,
  gradeAdjustedSpeeds,
  resolveGapModel,
} from "../hillAnalysis";
import { unsteadyRunKind } from "../intervalAnalysis";
import {
  getActivity,
  getSportSettings,
  type IntervalsActivity,
  type IntervalsSportSettings,
} from "../intervalsClient";
import {
  IntervalsStreamsUnavailableError,
  type IntervalsStreamType,
  loadIntervalsStreams,
} from "../intervalsStreams";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import { formatPaceSeconds, isPaceActivity } from "../utils/running";
import { READ_ONLY } from "./_annotations";
import { noteToolFailure, toolErrorText } from "./_errors";
import { intervalsActivityIdInput } from "./_ids";
import { AerobicAnalysisOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "get-aerobic-analysis";

const description = `
Measures aerobic durability and efficiency for one activity: aerobic
decoupling (the drift in output per heartbeat from the first to the second
half of the moving time), the efficiency factor (metres per minute per beat
on the gap and pace bases, watts per beat on the power basis) and, on the
power basis, the intensity factor. Use it for long steady runs: "did my
aerobic system hold up?" or "was this easy run easy?".

To compare two runs' efficiency, use compare-activities; for pacing drift
over km splits, get-split-analysis.

Notes:
- Decoupling under +5% is excellent, +5 to +10% moderate, over +10% beyond
  current capacity for the duration; negative means the second half was
  more efficient. A rep session or a time trial gets no band.
- The gap basis corrects speed for grade, from corrected elevation when
  the activity has it, so an out-uphill, back-downhill course is not drift.
  With no elevation data it uses raw pace and warns. The elevation source
  can swing decoupling a lot: elevationSource "both" adds
  elevation_comparison and warns when the sources disagree.
- Without basis, includeBreakdown or elevationSource, intervals.icu's own
  decoupling and efficiency factor are reported when the activity has
  both, and basis is null: it does not say which basis it used. Otherwise
  both are computed from streams, with intervals.icu's in intervals_icu.
- Stopped time is excluded before the split.
- On the power basis, an Apple Watch power stream is Apple's estimate, not a
  power meter reading; the response warns.
- Works for any endurance activity with heart rate. The default basis is gap
  on a run; on any other sport it is power when the activity recorded power,
  else pace, and a gap request uses pace. Sport settings and FTP are the
  activity's own sport's.
`;

const inputSchema = z.object({
  id: intervalsActivityIdInput("The intervals.icu activity id to analyse."),
  basis: z
    .enum(["gap", "pace", "power"])
    .optional()
    .describe(
      'Output basis, computed from streams: "gap" is grade-adjusted speed (hills do not count as drift), "pace" raw velocity_smooth, "power" the watts stream. Omit it to take intervals.icu\'s own values when the activity has both, else "gap" on a run and, on another sport, "power" when it recorded power, else "pace". "gap" is runs only: another sport gets "pace".',
    ),
  excludeWarmupMinutes: z
    .number()
    .min(0)
    .max(120)
    .optional()
    .describe(
      "Moving minutes to drop from the start before splitting halves. Defaults to the activity's icu_warmup_time, then the athlete's sport-settings warmup_time for its sport, then 5 minutes.",
    ),
  excludeCooldownMinutes: z
    .number()
    .min(0)
    .max(120)
    .optional()
    .describe(
      "Moving minutes to drop from the end before splitting halves. Defaults to the activity's icu_cooldown_time, then the athlete's sport-settings cooldown_time for its sport, then 5 minutes.",
    ),
  thresholdPower: z
    .number()
    .positive()
    .optional()
    .describe(
      "Threshold power (FTP) in watts for the intensity factor, power basis only. Defaults to the activity's icu_ftp, then the athlete's sport-settings ftp for its sport.",
    ),
  elevationSource: z
    .enum(ELEVATION_SOURCE_CHOICES)
    .optional()
    .describe(
      'Gap basis only: the altitude grade comes from. "corrected" (default) is intervals.icu\'s corrected elevation when the activity has elevation correction on, else the recorded altitude; "barometric" the recorded altitude; "both" each source\'s result side by side, or the barometric result with a note when there is no corrected stream. Setting it computes from streams.',
    ),
  includeBreakdown: z
    .boolean()
    .default(false)
    .describe(
      "Compute from streams (on the default basis unless basis is set) even when intervals.icu already reports both decoupling and efficiency factor; its values then stay in intervals_icu.",
    ),
});

type GetAerobicAnalysisInput = z.infer<typeof inputSchema>;
type Basis = "gap" | "pace" | "power";

const BASE_STREAM_TYPES: IntervalsStreamType[] = [
  "time",
  "heartrate",
  "velocity_smooth",
  "watts",
];
/** The gap basis also needs what grade is computed from. */
const GRADE_STREAM_TYPES: IntervalsStreamType[] = [
  "distance",
  "altitude",
  "fixed_altitude",
  "grade_smooth",
  "ga_velocity",
];

const BASIS_LABELS: Record<Basis, string> = {
  gap: "grade-adjusted pace:HR (GAP:Hr)",
  pace: "pace:HR (Pa:Hr)",
  power: "power:HR (Pw:Hr)",
};

const EF_UNITS: Record<Basis, string> = {
  gap: "m/min per beat (grade-adjusted)",
  pace: "m/min per beat",
  power: "W/beat",
};

const toMinutes = (seconds: number) => Math.round(seconds / 60);
/** Bare `m:ss`, no unit suffix; the structured field name (`*_min_per_km`)
 * carries the unit, `formatPaceSeconds` is the one home for the rendering. */
const paceMinPerKm = (metersPerSecond: number) =>
  metersPerSecond > 0 ? formatPaceSeconds(1000 / metersPerSecond) : null;

function halfOut(half: AerobicAnalysis["firstHalf"], basis: Basis) {
  const isSpeed = basis !== "power";
  return {
    avg_output: round(half.avgOutput, 2),
    avg_pace_min_per_km: isSpeed ? paceMinPerKm(half.avgOutput) : null,
    avg_hr: round(half.avgHeartrate, 0),
    output_per_beat: round(half.ratio * (isSpeed ? 60 : 1), 3),
    minutes: toMinutes(half.seconds),
  };
}

/** What {@link streamAerobicAnalysis} computed, and on which basis. */
export interface StreamAerobicResult {
  analysis: AerobicAnalysis;
  /** "gap" falls back to "pace" when the activity has no elevation data. */
  basis: Basis;
  /** The fallback and noisy-elevation warnings; the analysis has its own. */
  warnings: string[];
  /** The elevation stream the gap basis read; null on any other basis, and
   * when grade came from intervals.icu's grade stream (no altitude). */
  elevationSource: ElevationSource | null;
  /** Why a request for corrected elevation got the recorded one; else null. */
  elevationNote: string | null;
  /** The model behind the gap basis's speeds; null on any other basis. */
  gapModel: GapModel | null;
  /** Why the activity's own GAP model was not used; else null. */
  gapNote: string | null;
}

/**
 * Decoupling and efficiency factor computed from the activity's streams on
 * `basis`. The warm-up is excluded as this tool does by default (the
 * activity's `icu_warmup_time`, then `sportSettings`' `warmup_time`, then 5
 * minutes) unless `excludeWarmupSeconds` is set; the cool-down the
 * same way from `icu_cooldown_time` and `cooldown_time` (#296). The gap basis
 * reads corrected elevation when the activity has it, unless
 * `useCorrectedElevation` is false (`resolveElevation`), and intervals.icu's
 * own grade-adjusted speed when the activity has it (`resolveGapModel`). The one home of the
 * stream path, shared with get-running-summary, which fills intervals.icu's
 * missing values from it on the gap basis. Throws
 * `IntervalsStreamsUnavailableError` for an activity with no streams and
 * `AerobicAnalysisError` for streams it cannot analyse (no heart rate).
 */
export async function streamAerobicAnalysis(
  apiKey: string,
  id: string,
  activity: IntervalsActivity,
  sportSettings: IntervalsSportSettings | null,
  options: {
    basis: Basis;
    excludeWarmupSeconds?: number;
    excludeCooldownSeconds?: number;
    thresholdPower?: number | null;
    useCorrectedElevation?: boolean;
  },
): Promise<StreamAerobicResult> {
  let basis = options.basis;
  const streams = await loadIntervalsStreams(
    apiKey,
    id,
    basis === "gap"
      ? [...BASE_STREAM_TYPES, ...GRADE_STREAM_TYPES]
      : BASE_STREAM_TYPES,
  );
  const warnings: string[] = [];
  let speed = streams.velocity_smooth;
  let elevationSource: ElevationSource | null = null;
  let elevationNote: string | null = null;
  let gapModel: GapModel | null = null;
  let gapNote: string | null = null;
  if (basis === "gap") {
    const elevation = resolveElevation(
      activity,
      streams,
      options.useCorrectedElevation ?? true,
    );
    const resolved = resolveGapModel(activity, streams, elevation.source);
    const gap = gradeAdjustedSpeeds({
      time: streams.time,
      distance: streams.distance ?? [],
      altitude: elevation.altitude,
      grade_smooth: streams.grade_smooth,
      velocity_smooth: streams.velocity_smooth,
      ga_velocity: resolved.gaVelocity,
    });
    if (gap) {
      speed = gap.speeds;
      gapModel = gap.model;
      gapNote = resolved.note;
      if (gap.warning) warnings.push(gap.warning);
      // intervals.icu's own speeds follow the elevation `resolveGapModel`
      // checked, so the source is named for them too.
      if (gap.gradeSource === "computed" || gap.model === "strava") {
        elevationSource = elevation.source;
        elevationNote = elevation.note;
      }
    } else {
      basis = "pace";
      warnings.push(
        "No elevation data, so the grade-adjusted basis is unavailable: this uses raw pace, and hills count as drift.",
      );
    }
  }
  const streamsForAnalysis: AerobicStreams = {
    time: streams.time,
    heartrate: streams.heartrate,
    watts: basis === "power" ? streams.watts : undefined,
    velocity_smooth: basis === "power" ? undefined : speed,
    moving: streams.moving,
  };
  const analysis = computeAerobicAnalysis(streamsForAnalysis, {
    excludeWarmupSeconds:
      options.excludeWarmupSeconds ??
      activity.icu_warmup_time ??
      sportSettings?.warmup_time ??
      300,
    excludeCooldownSeconds:
      options.excludeCooldownSeconds ??
      activity.icu_cooldown_time ??
      sportSettings?.cooldown_time ??
      300,
    thresholdPower: options.thresholdPower ?? null,
  });
  return {
    analysis,
    basis,
    warnings,
    elevationSource,
    elevationNote,
    gapModel,
    gapNote,
  };
}

/** One source's gap-basis result for `elevation_comparison`. */
function sourceOut(analysis: AerobicAnalysis, gainM: number | null) {
  return {
    elevation_gain_m: gainM,
    decoupling_pct: round(analysis.decouplingPct, 1),
    first_half_gap_pace_min_per_km: paceMinPerKm(analysis.firstHalf.avgOutput),
    second_half_gap_pace_min_per_km: paceMinPerKm(
      analysis.secondHalf.avgOutput,
    ),
    efficiency_factor: round(analysis.efficiencyFactor, 3),
  };
}

type AerobicSourceOut = ReturnType<typeof sourceOut>;

/**
 * Each source's gap-basis result side by side (elevationSource: "both").
 * The source the headline used reuses its result; the stream read is the
 * cached superset, so the other source costs no request. A source the
 * activity does not have is null, with the note.
 */
async function aerobicComparison(
  apiKey: string,
  id: string,
  activity: IntervalsActivity,
  sportSettings: IntervalsSportSettings | null,
  options: Parameters<typeof streamAerobicAnalysis>[4],
  primary: StreamAerobicResult,
) {
  const streams = await loadIntervalsStreams(apiKey, id, [
    ...BASE_STREAM_TYPES,
    ...GRADE_STREAM_TYPES,
  ]);
  const both = resolveBothElevations(activity, streams);
  const forSource = async (source: ElevationSource) => {
    const resolved = both[source];
    if (!resolved) return null;
    const result =
      primary.elevationSource === source
        ? primary
        : await streamAerobicAnalysis(apiKey, id, activity, sportSettings, {
            ...options,
            useCorrectedElevation: source === "corrected",
          });
    // Grade from intervals.icu's grade stream has no source to compare.
    if (result.basis !== "gap" || result.elevationSource !== source) {
      return null;
    }
    return sourceOut(result.analysis, streamGainM(resolved.altitude));
  };
  const corrected = await forSource("corrected");
  const barometric = await forSource("barometric");
  const sensitivity =
    corrected && barometric
      ? decouplingSensitivity(
          corrected.decoupling_pct,
          barometric.decoupling_pct,
        )
      : null;
  return {
    corrected,
    barometric,
    decoupling_difference_pts: sensitivity?.difference ?? null,
    note: both.note,
    sensitivity_warning: sensitivity?.warning ?? null,
  };
}

type AerobicComparison = Awaited<ReturnType<typeof aerobicComparison>>;

/** The text of `elevation_comparison`: one line per source. */
function comparisonLines(comparison: AerobicComparison): string[] {
  const lines = ["By elevation source (gap basis):"];
  const line = (source: ElevationSource, r: AerobicSourceOut | null) =>
    r
      ? `  ${`${source}:`.padEnd(11)} decoupling ${formatSigned(r.decoupling_pct, 1)}%, GAP ${r.first_half_gap_pace_min_per_km ?? "n/a"} then ${r.second_half_gap_pace_min_per_km ?? "n/a"} /km, EF ${r.efficiency_factor}`
      : `  ${`${source}:`.padEnd(11)} not available`;
  lines.push(
    line("corrected", comparison.corrected),
    line("barometric", comparison.barometric),
  );
  if (comparison.note) lines.push(`  ${comparison.note}`);
  return lines;
}

export const getAerobicAnalysisTool = {
  name,
  title: "Aerobic analysis",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: AerobicAnalysisOutputSchema,
  execute: async (
    {
      id,
      basis: requestedBasis,
      excludeWarmupMinutes,
      excludeCooldownMinutes,
      thresholdPower,
      elevationSource,
      includeBreakdown,
    }: GetAerobicAnalysisInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    try {
      progress(`Fetching activity ${id}`);
      const activity = await getActivity(apiKey, id);
      const type = activity.type ?? "Workout";
      const displayName = activity.name ?? type;
      // The activity's own sport group: intervals.icu resolves any type to
      // its group (docs/api-notes.md), so a ride reads the ride settings.
      const sportSettings = await getSportSettings(apiKey, type).catch(
        () => null,
      );
      const isRun = isPaceActivity(type);

      const decouplingFromApi = activity.decoupling ?? null;
      const efficiencyFromApi = activity.icu_efficiency_factor ?? null;
      // intervals.icu's own pair is the headline only when the caller asked
      // for no basis, no breakdown and no elevation source: it never says
      // which basis or elevation it used, so it cannot answer a request for
      // a specific one (#74).
      const useApiValues =
        requestedBasis == null &&
        !includeBreakdown &&
        elevationSource == null &&
        decouplingFromApi != null &&
        efficiencyFromApi != null;

      // GAP is a running model: another sport defaults to power when it
      // recorded a power stream, else raw pace (#300).
      const defaultBasis: Basis = isRun
        ? "gap"
        : activity.stream_types?.includes("watts")
          ? "power"
          : "pace";
      let basis: Basis | null = useApiValues
        ? null
        : (requestedBasis ?? defaultBasis);
      const warnings: string[] = ignoreWarnings(activity, {
        hr: true,
        pace: basis !== "power",
      });
      if (basis === "gap" && !isRun) {
        basis = "pace";
        warnings.push(
          `Grade-adjusted pace is a running model, so this ${type} uses raw pace.`,
        );
      }
      // Only the gap basis can fall back (to pace), so power is settled here.
      const resolvedThresholdPower =
        basis === "power"
          ? (thresholdPower ?? activity.icu_ftp ?? sportSettings?.ftp ?? null)
          : null;
      let analysis: AerobicAnalysis | null = null;
      let elevation: Pick<ResolvedElevation, "source" | "note"> = {
        source: null,
        note: null,
      };
      let gapModel: GapModel | null = null;
      let gapNote: string | null = null;
      let comparison: AerobicComparison | null = null;

      if (basis != null) {
        progress(`Fetching streams for "${displayName}"`);
        const options = {
          basis,
          excludeWarmupSeconds:
            excludeWarmupMinutes != null
              ? excludeWarmupMinutes * 60
              : undefined,
          excludeCooldownSeconds:
            excludeCooldownMinutes != null
              ? excludeCooldownMinutes * 60
              : undefined,
          thresholdPower: resolvedThresholdPower,
          useCorrectedElevation: elevationSource !== "barometric",
        };
        let result: StreamAerobicResult;
        try {
          result = await streamAerobicAnalysis(
            apiKey,
            id,
            activity,
            sportSettings,
            options,
          );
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
        progress("Computing aerobic analysis", { important: true });
        analysis = result.analysis;
        basis = result.basis;
        warnings.push(...result.warnings);
        elevation = {
          source: result.elevationSource,
          note: result.elevationNote,
        };
        gapModel = result.gapModel;
        gapNote = result.gapNote;
        if (elevationSource === "both" && basis === "gap") {
          comparison = await aerobicComparison(
            apiKey,
            id,
            activity,
            sportSettings,
            options,
            result,
          );
          if (comparison.sensitivity_warning) {
            warnings.push(comparison.sensitivity_warning);
          }
        }
      }
      if (elevationSource === "both" && basis !== "gap") {
        warnings.push(
          `elevationSource "both" compares the gap basis only; this ${basis ? `uses the ${basis} basis` : "reports intervals.icu's own values"}, which read no elevation.`,
        );
      }

      if (basis === "power" && resolvedThresholdPower == null) {
        warnings.push(
          `No threshold power is set on the activity or the athlete's ${type} sport settings; intensity factor cannot be computed.`,
        );
      }
      const isAppleWatch = (activity.device_name ?? "").startsWith("Watch");
      if (basis === "power" && isAppleWatch) {
        warnings.push(
          `Recording device "${activity.device_name}" looks like an Apple Watch; power is Apple's own estimate, not a power meter reading.`,
        );
      }

      const source = analysis ? ("computed" as const) : "intervals.icu";
      const decouplingPct = analysis
        ? analysis.decouplingPct
        : (decouplingFromApi as number);
      const efficiencyFactor = analysis
        ? analysis.efficiencyFactor
        : (efficiencyFromApi as number);
      // A band beside the warning would still read as a verdict (#582, #662).
      const unsteady = unsteadyRunKind(activity);
      if (unsteady) warnings.push(UNSTEADY_DECOUPLING[unsteady].note);
      const interpretation = unsteady
        ? UNSTEADY_DECOUPLING[unsteady].verdict
        : interpretDecoupling(decouplingPct);

      const structured = {
        activity_id: id,
        name: displayName,
        date: activity.start_date_local,
        type,
        basis,
        elevation_source: elevation.source,
        elevation_note: elevation.note,
        gap_model: gapModel,
        gap_note: gapNote,
        decoupling_pct: round(decouplingPct, 1),
        decoupling_source: source,
        interpretation,
        efficiency_factor: round(efficiencyFactor, 3),
        efficiency_factor_source: source,
        intensity_factor:
          analysis?.intensityFactor != null
            ? round(analysis.intensityFactor, 3)
            : null,
        threshold_power_w: resolvedThresholdPower,
        intervals_icu:
          decouplingFromApi != null || efficiencyFromApi != null
            ? {
                decoupling_pct:
                  decouplingFromApi != null
                    ? round(decouplingFromApi, 1)
                    : null,
                efficiency_factor:
                  efficiencyFromApi != null
                    ? round(efficiencyFromApi, 3)
                    : null,
              }
            : null,
        breakdown:
          analysis && basis
            ? {
                first_half: halfOut(analysis.firstHalf, basis),
                second_half: halfOut(analysis.secondHalf, basis),
                normalized_output: round(analysis.normalizedOutput, 2),
                normalized_pace_min_per_km:
                  basis === "power"
                    ? null
                    : paceMinPerKm(analysis.normalizedOutput),
                moving_minutes: toMinutes(analysis.movingSeconds),
                excluded_stopped_minutes: toMinutes(
                  analysis.excludedStoppedSeconds,
                ),
                excluded_warmup_minutes: toMinutes(
                  analysis.excludedWarmupSeconds,
                ),
                excluded_cooldown_minutes: toMinutes(
                  analysis.excludedCooldownSeconds,
                ),
              }
            : null,
        elevation_comparison: comparison,
        units: {
          pace: "min/km" as const,
          power: "W" as const,
          efficiency_factor: basis ? EF_UNITS[basis] : "not reported",
        },
        warnings: [...(analysis?.warnings ?? []), ...warnings],
      };
      warnOnSchemaDrift(name, AerobicAnalysisOutputSchema, structured);

      const lines = [
        `Aerobic Analysis: ${structured.name} (${structured.date})`,
        basis
          ? `Basis: ${BASIS_LABELS[basis]}`
          : "Basis: not reported (intervals.icu's own values)",
        ...elevationLines(elevation),
        ...(gapModel ? [gapModelLine({ model: gapModel, note: gapNote })] : []),
        ...(comparison
          ? [
              elevationGainLine({
                corrected: comparison.corrected?.elevation_gain_m ?? null,
                barometric: comparison.barometric?.elevation_gain_m ?? null,
              }),
            ]
          : []),
        "",
        `Decoupling: ${formatSigned(structured.decoupling_pct, 1)}%: ${interpretation} [${source}]`,
      ];
      if (structured.breakdown) {
        const b = structured.breakdown;
        const outputStr = (h: typeof b.first_half) =>
          h.avg_pace_min_per_km
            ? `${h.avg_pace_min_per_km} /km`
            : `${h.avg_output} W`;
        lines.push(
          `  First half:  ${outputStr(b.first_half)} @ ${b.first_half.avg_hr} bpm`,
          `  Second half: ${outputStr(b.second_half)} @ ${b.second_half.avg_hr} bpm`,
          "",
          basis === "power"
            ? `Normalized power: ${b.normalized_output} W`
            : `Normalized ${basis === "gap" ? "grade-adjusted " : ""}pace: ${b.normalized_pace_min_per_km} /km`,
        );
      } else {
        lines.push("");
      }
      lines.push(
        basis
          ? `Efficiency factor: ${structured.efficiency_factor} ${structured.units.efficiency_factor} [${source}]`
          : `Efficiency factor: ${structured.efficiency_factor} [intervals.icu; unit not reported]`,
      );
      if (structured.intensity_factor != null) {
        lines.push(
          `Intensity factor: ${structured.intensity_factor} (threshold ${structured.threshold_power_w} W)`,
        );
      }
      if (comparison) lines.push("", ...comparisonLines(comparison), "");
      if (structured.breakdown) {
        const b = structured.breakdown;
        const exclusions = [
          b.excluded_stopped_minutes > 0
            ? `${b.excluded_stopped_minutes} min stopped`
            : null,
          b.excluded_warmup_minutes > 0
            ? `${b.excluded_warmup_minutes} min warm-up`
            : null,
          b.excluded_cooldown_minutes > 0
            ? `${b.excluded_cooldown_minutes} min cool-down`
            : null,
        ].filter(Boolean);
        lines.push(
          `Analysed ${b.moving_minutes} min of moving time${exclusions.length > 0 ? ` (excluded ${exclusions.join(", ")})` : ""}.`,
        );
        const icu = structured.intervals_icu;
        if (icu) {
          const parts = [
            icu.decoupling_pct != null
              ? `decoupling ${formatSigned(icu.decoupling_pct, 1)}%`
              : null,
            icu.efficiency_factor != null
              ? `efficiency factor ${icu.efficiency_factor}`
              : null,
          ].filter(Boolean);
          lines.push(
            `intervals.icu's own values (basis and unit not reported, so not comparable with the above): ${parts.join(", ")}.`,
          );
        }
      } else {
        lines.push(
          "Breakdown not computed (both values came from intervals.icu); pass a basis or includeBreakdown: true to compute them from streams.",
        );
      }
      if (!unsteady)
        lines.push(
          "Bands: <+5% excellent, +5-10% moderate, >+10% over capacity; negative = warmed into it.",
        );
      for (const warning of structured.warnings) {
        lines.push(`Warning: ${warning}`);
      }

      return {
        content: [{ type: "text" as const, text: lines.join("\n") }],
        structuredContent: structured,
      };
    } catch (error) {
      if (error instanceof AerobicAnalysisError) {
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
              context: `compute aerobic analysis for activity ${id}`,
              notFound: `Activity ${id} was not found.`,
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
