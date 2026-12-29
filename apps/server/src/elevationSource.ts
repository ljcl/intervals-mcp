/**
 * Which elevation stream an analysis reads: the one home of that choice.
 * intervals.icu keeps the recorded altitude (`altitude`, barometric on most
 * watches) and, when the activity has "Use elevation correction" on, a
 * corrected one from map data (`fixed_altitude`). Its own
 * `total_elevation_gain` and `grade_smooth` follow the corrected stream
 * (docs/api-notes.md), so hill, split and aerobic analysis read it too,
 * unless the caller asks for the recorded one, or the two streams are too far
 * apart, in gain (#682) or over one stretch (#692): then the recorded one is
 * nearer the ground.
 */
import { formatSigned } from "./formatters";
import { hasRealSample } from "./hillAnalysis";
import { type IntervalsActivity } from "./intervalsClient";
import { type IntervalsStreams } from "./intervalsStreams";
import { ascentFromAltitude } from "./splitAnalysis";

/** `corrected` is `fixed_altitude`; `barometric` is the recorded `altitude`. */
export type ElevationSource = "corrected" | "barometric";

/** The `elevationSource` input of the hill, split and aerobic tools:
 * one source, or `both` side by side. */
export const ELEVATION_SOURCE_CHOICES = [
  "corrected",
  "barometric",
  "both",
] as const;

/**
 * What a caller wants from {@link resolveElevation}: one source, or `auto`,
 * which is the corrected one unless it is too far from the recorded one.
 */
export type ElevationChoice = ElevationSource | "auto";

/** The choice behind a tool's headline: `both` and no input are `auto`. */
export function elevationChoice(
  input: (typeof ELEVATION_SOURCE_CHOICES)[number] | undefined,
): ElevationChoice {
  return input === undefined || input === "both" ? "auto" : input;
}

/**
 * When a `both` call says the two sources disagree too much to trust the
 * result: the one place to tune the sensitivity warning. Each tool compares
 * the number its headline rests on.
 */
export const ELEVATION_SENSITIVITY = {
  /** get-aerobic-analysis: decoupling, percentage points. */
  decouplingPts: 5,
  /** get-split-analysis: the grade-adjusted second-half change, points. */
  gapDeltaPts: 3,
  /** get-hill-analysis: total climb gain, percent of the larger total... */
  climbGainPct: 25,
  /** ...and metres, so a few metres on a flat run do not warn. */
  climbGainMinM: 10,
  /** `auto` reads the recorded altitude when one stream's gain is more than
   * this many times the other's... */
  autoGainRatio: 1.5,
  /** ...and they are at least this many metres apart (docs/api-notes.md). */
  autoGainMinM: 20,
  /** `auto` reads it too when, over this distance, the two streams' changes
   * differ... */
  autoStepWindowM: 300,
  /** ...by at least this many metres: a false climb, or a bridge (#692). */
  autoStepMinM: 30,
} as const;

/** The least share of the corrected samples the recorded altitude must cover,
 * with values that still change, before its gain can overrule the corrected
 * one. */
const RECORDED_COVERAGE_MIN = 0.9;

/** A recorded altitude that moves this many metres from one sample to the next
 * is a sensor fault (a spike, or the end of a stuck stretch): the most on 60
 * real runs was 3.4 m (docs/api-notes.md). */
const RECORDED_JUMP_M = 10;

export interface ResolvedElevation {
  /** The stream to analyse; undefined when the activity has no altitude. */
  altitude: (number | null)[] | undefined;
  /** Null when `altitude` is undefined or has no recorded sample. */
  source: ElevationSource | null;
  /** Why the recorded stream was read when the caller did not ask for it by
   * name; else null. */
  note: string | null;
  /** Both gains when `auto` read the recorded stream because they are too far
   * apart; else null. The activity's own total and GAP then follow the
   * corrected one. */
  apart: ElevationsApart | null;
}

/** Both streams' gains in metres (`streamGainM`). */
export interface ElevationGains {
  corrected: number;
  recorded: number;
}

/** The two gains, and the one stretch that parts the streams when the gains
 * themselves are close enough. */
export interface ElevationsApart extends ElevationGains {
  step?: ElevationStep;
}

/** What each stream changes by, in metres, over one stretch of the run. */
interface ElevationStep extends ElevationGains {
  fromM: number;
  toM: number;
}

type ElevationStreams = Pick<
  IntervalsStreams,
  "altitude" | "fixed_altitude" | "distance"
>;

/**
 * True when the recorded altitude can overrule the corrected one: it covers
 * the run and is never stuck on one value for a tenth of it. A dead sensor
 * gives no gain, which says nothing about the ground. (The longest stretch on
 * one value was 5% on 60 real runs, level ones too: docs/api-notes.md.)
 */
function recordedIsUsable(
  streams: Pick<IntervalsStreams, "altitude" | "fixed_altitude">,
): boolean {
  const real = (values: (number | null)[] | undefined) =>
    (values ?? []).filter((v) => v != null);
  const recorded = real(streams.altitude);
  let stuck = 0;
  let longest = 0;
  for (const [i, value] of recorded.entries()) {
    stuck = i > 0 && value === recorded[i - 1] ? stuck + 1 : 0;
    longest = Math.max(longest, stuck);
  }
  return (
    recorded.length - longest >=
    real(streams.fixed_altitude).length * RECORDED_COVERAGE_MIN
  );
}

/**
 * The stretch of at most `autoStepWindowM` over which the two streams'
 * changes differ most; null under `autoStepMinM`. Each sample is compared with
 * the one a window before it, so slow drift of the recorded altitude does not
 * count. Either stream can be the level one: on a bridge the map data reads
 * the water. Null too when the recorded altitude jumps (`RECORDED_JUMP_M`),
 * because the difference can then be its own fault.
 */
function largestStep(streams: ElevationStreams): ElevationStep | null {
  const { distance, altitude, fixed_altitude: fixed } = streams;
  if (!distance || !altitude || !fixed) return null;
  const { autoStepWindowM, autoStepMinM } = ELEVATION_SENSITIVITY;
  const samples = distance.flatMap((at, i) => {
    const corrected = fixed[i];
    const recorded = altitude[i];
    return at == null || corrected == null || recorded == null
      ? []
      : [{ at, corrected, recorded }];
  });
  const jumps = samples.some(
    ({ recorded }, i) =>
      i > 0 && Math.abs(recorded - samples[i - 1]!.recorded) >= RECORDED_JUMP_M,
  );
  if (jumps) return null;
  let worst: ElevationStep | null = null;
  let most = 0;
  let start = 0;
  for (const end of samples) {
    while (end.at - samples[start]!.at > autoStepWindowM) start++;
    const from = samples[start]!;
    const corrected = end.corrected - from.corrected;
    const recorded = end.recorded - from.recorded;
    const apart = Math.abs(corrected - recorded);
    if (apart < autoStepMinM || apart <= most) continue;
    most = apart;
    worst = { fromM: from.at, toM: end.at, corrected, recorded };
  }
  return worst;
}

/**
 * Both streams' gains when the corrected one cannot be trusted: the gains are
 * too far apart (`ELEVATION_SENSITIVITY.autoGainRatio` and `autoGainMinM`),
 * or one stretch is ({@link largestStep}). Null when they roughly agree or the
 * recorded altitude is not usable.
 */
function streamsFarApart(streams: ElevationStreams): ElevationsApart | null {
  if (!recordedIsUsable(streams)) return null;
  const corrected = streamGainM(streams.fixed_altitude);
  const recorded = streamGainM(streams.altitude);
  if (corrected == null || recorded == null) return null;
  const { autoGainRatio, autoGainMinM } = ELEVATION_SENSITIVITY;
  const larger = Math.max(corrected, recorded);
  const smaller = Math.min(corrected, recorded);
  if (larger > smaller * autoGainRatio && larger - smaller >= autoGainMinM)
    return { corrected, recorded };
  const step = largestStep(streams);
  return step ? { corrected, recorded, step } : null;
}

/** Where a step is: "from km 0.0 to 0.3". */
export function stretchPhrase({ fromM, toM }: ElevationStep): string {
  const km = (metres: number) => (metres / 1000).toFixed(1);
  return `from km ${km(fromM)} to ${km(toM)}`;
}

/** What parts the two streams, as the start of a sentence. */
function apartPhrase({ corrected, recorded, step }: ElevationsApart): string {
  if (!step)
    return `climbs ${corrected} m and the recorded altitude ${recorded} m`;
  return `changes by ${formatSigned(step.corrected, 0)} m ${stretchPhrase(step)} and the recorded altitude by ${formatSigned(step.recorded, 0)} m`;
}

/**
 * Picks the elevation stream. Corrected elevation needs all three: the
 * caller wants it, the activity has correction on, and `fixed_altitude` has
 * a recorded sample. On `auto` it also needs the two streams' gains to
 * roughly agree, over the run and over each short stretch, because map data
 * invents climbs beside water and on bridges (docs/api-notes.md). Otherwise the recorded `altitude` is used, with a note
 * unless the caller asked for it by name.
 */
export function resolveElevation(
  activity: Pick<IntervalsActivity, "use_elevation_correction">,
  streams: ElevationStreams,
  choice: ElevationChoice = "auto",
): ResolvedElevation {
  const useCorrected = choice !== "barometric";
  const correctionOn = activity.use_elevation_correction === true;
  const hasCorrected = hasRealSample(streams.fixed_altitude);
  if (useCorrected && correctionOn && hasCorrected) {
    const apart = choice === "auto" ? streamsFarApart(streams) : null;
    if (apart) {
      return {
        altitude: streams.altitude,
        source: "barometric",
        note: `The corrected elevation ${apartPhrase(apart)}, too far apart to trust the correction, so this uses the recorded altitude stream.`,
        apart,
      };
    }
    return {
      altitude: streams.fixed_altitude,
      source: "corrected",
      note: null,
      apart: null,
    };
  }
  const hasRecorded = hasRealSample(streams.altitude);
  let note: string | null = null;
  if (useCorrected && hasRecorded) {
    note = !correctionOn
      ? "Elevation correction is off for this activity in intervals.icu, so this uses the recorded altitude stream."
      : "Elevation correction is on, but the activity has no corrected altitude stream, so this uses the recorded altitude stream.";
  }
  return {
    altitude: streams.altitude,
    source: hasRecorded ? "barometric" : null,
    note,
    apart: null,
  };
}

/**
 * The warning for a tool that prints intervals.icu's own GAP and has the
 * streams at hand: that GAP follows the corrected elevation, so it cannot
 * change with the source. Null when `auto` keeps the corrected stream.
 */
export function correctedGapWarning(
  activity: Pick<IntervalsActivity, "use_elevation_correction">,
  streams: ElevationStreams,
): string | null {
  if (
    activity.use_elevation_correction !== true ||
    !hasRealSample(streams.fixed_altitude)
  )
    return null;
  const apart = streamsFarApart(streams);
  return apart
    ? `GAP here is intervals.icu's own, from the corrected elevation. That ${apartPhrase(apart)}, too far apart to trust this GAP. get-split-analysis gives GAP from the recorded altitude.`
    : null;
}

/**
 * The activity's own total ascent, or null when it does not describe the
 * stream the analysis read: with correction on, intervals.icu's total
 * follows the corrected stream when there is one, so an analysis of the
 * recorded altitude gets a total summed from that stream.
 */
export function recordedGainFor(
  activity: Pick<
    IntervalsActivity,
    "use_elevation_correction" | "total_elevation_gain"
  >,
  streams: Pick<IntervalsStreams, "fixed_altitude">,
  source: ElevationSource | null,
): number | null {
  if (
    source === "barometric" &&
    activity.use_elevation_correction === true &&
    hasRealSample(streams.fixed_altitude)
  )
    return null;
  return activity.total_elevation_gain ?? null;
}

/**
 * The source of the activity's own `total_elevation_gain`, for a tool that
 * prints that total and reads no stream: intervals.icu's total follows the
 * corrected stream when the activity has correction on (docs/api-notes.md).
 * Null when the activity has no total.
 */
export function activityGainSource(
  activity: Pick<
    IntervalsActivity,
    "use_elevation_correction" | "total_elevation_gain"
  >,
): ElevationSource | null {
  if (activity.total_elevation_gain == null) return null;
  return activity.use_elevation_correction === true
    ? "corrected"
    : "barometric";
}

/** A source in a sentence: "corrected elevation" or "the recorded altitude". */
export function elevationSourcePhrase(source: ElevationSource): string {
  return source === "corrected"
    ? "corrected elevation"
    : "the recorded (barometric) altitude";
}

/**
 * The sentence for two runs whose elevation comes from different sources: a
 * corrected run against a barometric run is not a like-for-like climb
 * comparison (on one run the two sources gave 331 m and 230 m). Null when
 * they agree or either has none.
 */
export function mixedElevationNote(
  source1: ElevationSource | null,
  source2: ElevationSource | null,
  what: string,
): string | null {
  if (source1 == null || source2 == null || source1 === source2) return null;
  return `Activity 1's ${what} is from ${elevationSourcePhrase(source1)} and activity 2's from ${elevationSourcePhrase(source2)}, so the two are not like for like.`;
}

/** The text tools' line for the elevation stream in use; none without one. */
export function elevationLines(
  elevation: Pick<ResolvedElevation, "source" | "note">,
): string[] {
  if (elevation.source == null) return [];
  const label =
    elevation.source === "corrected"
      ? "corrected (intervals.icu elevation correction)"
      : "barometric (recorded altitude)";
  return [
    `Elevation source: ${label}${elevation.note ? `. ${elevation.note}` : ""}`,
  ];
}

/** Both elevation streams for a `both` call. A source is null when the
 * activity cannot give it; `note` says why, else it is null. */
export interface BothElevations {
  corrected: ResolvedElevation | null;
  barometric: ResolvedElevation | null;
  note: string | null;
}

/**
 * Resolves each source on its own (`resolveElevation`). Corrected is null
 * when the activity cannot give it (correction off, or no corrected
 * stream); barometric when the recorded altitude has no sample. A call
 * then reports the one source it has, with the note, and no error.
 */
export function resolveBothElevations(
  activity: Pick<IntervalsActivity, "use_elevation_correction">,
  streams: ElevationStreams,
): BothElevations {
  const wanted = resolveElevation(activity, streams, "corrected");
  const recorded = resolveElevation(activity, streams, "barometric");
  const corrected = wanted.source === "corrected" ? wanted : null;
  const barometric = recorded.source === "barometric" ? recorded : null;
  let note: string | null = null;
  if (!corrected) {
    const why =
      activity.use_elevation_correction === true
        ? "the activity has no corrected altitude stream"
        : "elevation correction is off for this activity in intervals.icu";
    note = barometric
      ? `The corrected elevation stream is not available (${why}), so this shows the barometric result only.`
      : `The activity has no altitude stream (${why}, and no recorded altitude), so there is no elevation source to compare.`;
  }
  return { corrected, barometric, note };
}

/**
 * Total ascent of one altitude stream, in whole metres, by the rule the
 * split totals use (`ascentFromAltitude`). Both sources are summed the same
 * way, so a `both` call compares like with like. Null with no sample.
 */
export function streamGainM(
  altitude: (number | null)[] | undefined,
): number | null {
  const samples = (altitude ?? []).filter(
    (a): a is number => a != null && Number.isFinite(a),
  );
  return samples.length > 0 ? Math.round(ascentFromAltitude(samples)) : null;
}

/** The `both` header line, e.g. `Gain: corrected +78 m, barometric +79 m`;
 * none without a comparison. */
export function elevationGainLines(
  comparison: Record<
    ElevationSource,
    { elevation_gain_m: number | null } | null
  > | null,
): string[] {
  if (!comparison) return [];
  const part = (source: ElevationSource) => {
    const gain = comparison[source]?.elevation_gain_m;
    return gain == null ? `${source} n/a` : `${source} +${gain} m`;
  };
  return [
    `Gain: ${part("corrected")}, ${part("barometric")} (summed from each altitude stream)`,
  ];
}

/** How far apart the two sources are, and the warning when too far. */
export interface ElevationSensitivity {
  difference: number;
  warning: string | null;
}

const distrust = (subject: string) =>
  `Do not trust the ${subject} for this run.`;

/** get-aerobic-analysis: decoupling under each source. */
export function decouplingSensitivity(
  correctedPct: number,
  barometricPct: number,
): ElevationSensitivity {
  const difference =
    Math.round(Math.abs(correctedPct - barometricPct) * 10) / 10;
  const limit = ELEVATION_SENSITIVITY.decouplingPts;
  return {
    difference,
    warning:
      difference > limit
        ? `Decoupling differs by ${difference} points between elevation sources (${formatSigned(correctedPct, 1)}% corrected, ${formatSigned(barometricPct, 1)}% barometric), more than ${limit}. ${distrust("GAP-based result")}`
        : null,
  };
}

/** get-split-analysis: the grade-adjusted half-to-half change under each
 * source. Null when either source has no grade-adjusted verdict. */
export function gapDeltaSensitivity(
  correctedPct: number | null,
  barometricPct: number | null,
): ElevationSensitivity | null {
  if (correctedPct == null || barometricPct == null) return null;
  const difference =
    Math.round(Math.abs(correctedPct - barometricPct) * 10) / 10;
  const limit = ELEVATION_SENSITIVITY.gapDeltaPts;
  return {
    difference,
    warning:
      difference > limit
        ? `The grade-adjusted second-half change differs by ${difference} points between elevation sources (${formatSigned(correctedPct, 1)}% corrected, ${formatSigned(barometricPct, 1)}% barometric), more than ${limit}. ${distrust("grade-adjusted verdict")}`
        : null,
  };
}

/** get-hill-analysis: total climb gain under each source, as a percent of
 * the larger total; it warns only when the metres apart also pass the
 * floor. */
export function climbGainSensitivity(
  correctedM: number,
  barometricM: number,
): ElevationSensitivity {
  const larger = Math.max(correctedM, barometricM);
  const difference =
    larger > 0
      ? Math.round((Math.abs(correctedM - barometricM) / larger) * 100)
      : 0;
  const limit = ELEVATION_SENSITIVITY.climbGainPct;
  const metres = Math.abs(correctedM - barometricM);
  return {
    difference,
    warning:
      difference > limit && metres >= ELEVATION_SENSITIVITY.climbGainMinM
        ? `Climb gain differs by ${difference}% between elevation sources (+${correctedM} m corrected, +${barometricM} m barometric), more than ${limit}%. ${distrust("climb list")}`
        : null,
  };
}
