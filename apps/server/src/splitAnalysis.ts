/**
 * Even-split math for `get-split-analysis`. Pure functions over the
 * intervals.icu stream adapter's named arrays (`intervalsStreams.ts`),
 * unit-tested next to `hillAnalysis.ts`. Splits are kilometres only.
 *
 * Answers the most common post-run question — "did I positive-split this, and
 * how much of the slowdown was just the hills?" — by binning the streams into
 * fixed-km splits and comparing the two halves twice: once on the clock,
 * once on grade-adjusted pace. A hilly back half slows raw pace without any
 * fade, and a course that flattens out hides fade; reporting both is what
 * separates the two.
 *
 * Grade handling, null-sample handling, and grade-adjusted distance are
 * `hillAnalysis.ts`'s (`computeGrades`, `normalizeHillStreams`,
 * `gapBasis`): there is one definition of grade-adjusted pace in this
 * server, and the climb tool and this one share it.
 */

import { round } from "./formatters";
import {
  computeGrades,
  type GapBasis,
  type GapModel,
  type GradeSource,
  gapBasis,
  type HillStreams,
  hasRealSample,
  MAX_SAMPLE_GAP_SECONDS,
  type NormalizedHillStreams,
  normalizeHillStreams,
  POWER_COVERAGE_MIN,
} from "./hillAnalysis";

/** Streams as returned by the intervals.icu stream adapter. Same shape the climbs use. */
export type SplitStreams = HillStreams;

/** Raised for inputs the analysis cannot work with; message is user-facing. */
export class SplitAnalysisError extends Error {}

/** Metres per split (kilometres only). */
export const SPLIT_LENGTH_M = 1000;

/**
 * Half-to-half pace change (%) inside which a run counts as evenly paced.
 * Wide enough to absorb GPS distance noise and a single traffic light, narrow
 * enough that a real fade still reads as one.
 */
export const EVEN_SPLIT_PCT = 2;

/** Km splits per row when a long run is folded into groups. */
export const SPLITS_PER_GROUP = 5;

/** Minimum moving seconds per half before a verdict is worth stating. */
export const MIN_HALF_MOVING_SECONDS = 120;

/**
 * Fraction of a km below which a trailing remainder is folded into the
 * previous split instead of becoming one. A GPS track ending at 5000.4 m would
 * otherwise produce a 40 cm "split" whose extrapolated pace is meaningless.
 */
export const MIN_TRAILING_SPLIT_FRACTION = 0.05;

/**
 * Metres the altitude must move against the current direction before a turn
 * counts ({@link ascentFromAltitude}), so sample noise is not summed as
 * climbing.
 */
export const ASCENT_HYSTERESIS_M = 3;

export type SplitShape = "even" | "positive" | "negative";

/** {@link GradeSource}, or `none` when the activity has no elevation data. */
export type SplitGradeSource = GradeSource | "none";

/** Where `totals.elevationGainM` came from. */
export type ElevationGainSource = "intervals.icu" | "computed";

export interface SplitAnalysisOptions {
  /** The activity's own `total_elevation_gain` (m), preferred when known. */
  recordedElevationGainM?: number | null;
}

export interface Split {
  /** 1-based split number. */
  index: number;
  /** Cumulative metres at the split's start and end. */
  startM: number;
  endM: number;
  /** Metres actually covered — short on a trailing partial split. */
  distanceM: number;
  /** True when the split is shorter than a full km (the run ended). */
  partial: boolean;
  movingTimeS: number;
  elapsedTimeS: number;
  /** Moving pace in seconds per km (extrapolated on a partial split). */
  paceSecPerKm: number | null;
  /** Grade-adjusted (flat-equivalent) pace in seconds per km. */
  gapPaceSecPerKm: number | null;
  elevationChangeM: number | null;
  avgGradePct: number | null;
  avgHr: number | null;
  /** Raw stream cadence (one-leg spm for runs; the tool doubles for display). */
  avgCadence: number | null;
  avgWatts: number | null;
}

export interface SplitVerdict {
  /** Shape on the clock: positive = second half slower. */
  shape: SplitShape;
  /** Shape once grade is corrected for — the terrain-free read. Null without elevation data. */
  gapShape: SplitShape | null;
  firstHalfPaceSecPerKm: number;
  secondHalfPaceSecPerKm: number;
  firstHalfGapPaceSecPerKm: number | null;
  secondHalfGapPaceSecPerKm: number | null;
  /** % pace change, second half vs first. Positive = slower. */
  deltaPct: number;
  /** Same, grade-adjusted. Null without usable grade data. */
  gapDeltaPct: number | null;
  /**
   * Percentage points of `deltaPct` the terrain accounts for
   * (`deltaPct − gapDeltaPct`). Positive = the back half was hillier.
   */
  terrainPct: number | null;
  /** Net altitude change over each half — the terrain the pace was run on. */
  firstHalfElevationChangeM: number | null;
  secondHalfElevationChangeM: number | null;
  interpretation: string;
}

export interface SplitAnalysis {
  splits: Split[];
  /** The same splits in groups of {@link SPLITS_PER_GROUP}, binned from the
   * streams rather than averaged from rounded splits. */
  groups: Split[];
  verdict: SplitVerdict | null;
  /** First sample at or past the midpoint of distance, where the verdict's
   * halves are cut. */
  halfwayIndex: number;
  gradeSource: SplitGradeSource;
  /** The model behind the grade-adjusted paces; null when there are none. */
  gapModel: GapModel | null;
  fastestSplitIndex: number | null;
  slowestSplitIndex: number | null;
  totals: {
    distanceM: number;
    movingTimeS: number;
    elapsedTimeS: number;
    /** Total ascent; null with neither a recorded value nor altitude. */
    elevationGainM: number | null;
    elevationGainSource: ElevationGainSource | null;
    avgPaceSecPerKm: number | null;
    avgGapPaceSecPerKm: number | null;
  };
  warnings: string[];
}

/** Running accumulator for one distance bucket. */
export interface Bin {
  startM: number;
  endM: number;
  distanceM: number;
  movingTimeS: number;
  /** Sum of the capped weights: the power-coverage denominator. */
  weightS: number;
  elapsedTimeS: number;
  hrSum: number;
  hrW: number;
  cadSum: number;
  cadW: number;
  wattsSum: number;
  wattsW: number;
  /** Grade-adjusted distance: the sum of `gapBasis`' metres. */
  gapDistanceM: number;
  /** The seconds that distance is divided by: the sum of its seconds. */
  gapTimeS: number;
  startAlt: number | null;
  endAlt: number | null;
}

function emptyBin(startM: number, endM: number): Bin {
  return {
    startM,
    endM,
    distanceM: 0,
    movingTimeS: 0,
    weightS: 0,
    elapsedTimeS: 0,
    hrSum: 0,
    hrW: 0,
    cadSum: 0,
    cadW: 0,
    wattsSum: 0,
    wattsW: 0,
    gapDistanceM: 0,
    gapTimeS: 0,
    startAlt: null,
    endAlt: null,
  };
}

/**
 * Accumulate the streams into buckets bounded by `edges` (cumulative metres,
 * ascending). A sample interval straddling a boundary is divided between the
 * buckets in proportion to the distance falling in each, so a coarse stream
 * does not dump a whole 40 m interval into whichever split it happened to end
 * in — and so the same core can bin per-km splits and exact halves alike.
 * `gap` is `gapBasis`' grade-adjusted metres and seconds per sample; null
 * (no GAP data) leaves every bucket without a grade-adjusted pace rather
 * than calling it flat.
 */
export function binByDistance(
  streams: NormalizedHillStreams,
  gap: Pick<GapBasis, "metres" | "seconds"> | null,
  edges: number[],
): Bin[] {
  const bins: Bin[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    bins.push(emptyBin(edges[i]!, edges[i + 1]!));
  }
  if (bins.length === 0) return bins;

  const { time, distance, altitude, heartrate, watts } = streams;
  const cadence = streams.cadence;
  const moving = streams.moving;
  const lastEdge = edges[edges.length - 1]!;

  /** Bucket a point at cumulative distance `d` belongs to. */
  const binAt = (d: number): Bin | undefined => {
    if (d >= lastEdge) return bins[bins.length - 1];
    for (const bin of bins) {
      if (d >= bin.startM && d < bin.endM) return bin;
    }
    return undefined;
  };

  const observeAltitude = (bin: Bin, alt: number | undefined) => {
    if (alt == null) return;
    if (bin.startAlt === null) bin.startAlt = alt;
    bin.endAlt = alt;
  };

  observeAltitude(binAt(distance[0]!) ?? bins[0]!, altitude?.[0]);

  for (let i = 1; i < distance.length; i++) {
    const dt = (time[i] ?? 0) - (time[i - 1] ?? 0);
    if (dt <= 0) continue;
    const d0 = distance[i - 1]!;
    const d1 = distance[i]!;
    const isMoving = !(moving && moving[i] === false);
    // Averages weight a long gap as MAX_SAMPLE_GAP_SECONDS, so a paused
    // recording cannot dominate the split it resumed in.
    const weight = Math.min(dt, MAX_SAMPLE_GAP_SECONDS);

    const dd = d1 - d0;
    if (dd <= 0) {
      // Standing still: time lands wholly in the bucket the athlete is in.
      const bin = binAt(d0);
      if (!bin) continue;
      bin.elapsedTimeS += dt;
      if (isMoving) {
        bin.movingTimeS += dt;
        bin.weightS += weight;
        // intervals.icu's GAP speed can be above zero on a sample that
        // added no distance; Minetti's metres are zero here.
        if (gap) {
          bin.gapDistanceM += Math.max(0, gap.metres[i]!);
          bin.gapTimeS += gap.seconds[i]!;
        }
      }
      observeAltitude(bin, altitude?.[i]);
      continue;
    }

    const hr = heartrate?.[i];
    const cad = cadence?.[i];
    // Run power of exactly 0 while moving is a stream dropout, not a real
    // observation; including it drags the average toward zero.
    const w = watts?.[i];

    for (const bin of bins) {
      const overlap =
        Math.min(d1, bin === bins[bins.length - 1] ? Infinity : bin.endM) -
        Math.max(d0, bin.startM);
      if (overlap <= 0) continue;
      const share = Math.min(overlap / dd, 1);

      bin.distanceM += dd * share;
      if (gap) {
        bin.gapDistanceM += gap.metres[i]! * share;
        bin.gapTimeS += gap.seconds[i]! * share;
      }
      bin.elapsedTimeS += dt * share;
      if (!isMoving) continue;

      const binWeight = weight * share;
      bin.movingTimeS += dt * share;
      bin.weightS += binWeight;
      if (hr != null && hr > 0) {
        bin.hrSum += hr * binWeight;
        bin.hrW += binWeight;
      }
      if (cad != null && cad > 0) {
        bin.cadSum += cad * binWeight;
        bin.cadW += binWeight;
      }
      if (w != null && w > 0) {
        bin.wattsSum += w * binWeight;
        bin.wattsW += binWeight;
      }
    }

    const endBin = binAt(d1);
    if (endBin) observeAltitude(endBin, altitude?.[i]);
  }

  return bins;
}

/** Seconds per km from a bin's moving time and distance. */
function paceFromBin(bin: Bin): number | null {
  if (bin.movingTimeS <= 0 || bin.distanceM <= 0) return null;
  return bin.movingTimeS / (bin.distanceM / SPLIT_LENGTH_M);
}

/**
 * Grade-adjusted seconds per km: the bin's moving time over its
 * grade-adjusted distance, the same basis as {@link paceFromBin}, so a flat
 * bin's GAP is its pace (#298).
 */
function gapPaceFromBin(bin: Bin): number | null {
  if (bin.gapTimeS <= 0 || bin.gapDistanceM <= 0) return null;
  return bin.gapTimeS / (bin.gapDistanceM / SPLIT_LENGTH_M);
}

function shapeOf(deltaPct: number): SplitShape {
  if (deltaPct > EVEN_SPLIT_PCT) return "positive";
  if (deltaPct < -EVEN_SPLIT_PCT) return "negative";
  return "even";
}

const pct = (value: number) => `${Math.abs(round(value, 1))}%`;

/**
 * The sentence the whole tool exists for: what the clock says, what the
 * terrain explains, and what is left over as fade or as strength.
 */
export function interpretSplit(
  shape: SplitShape,
  gapShape: SplitShape | null,
  deltaPct: number,
  gapDeltaPct: number | null,
): string {
  if (gapDeltaPct === null) {
    const clock =
      shape === "positive"
        ? `Second half ${pct(deltaPct)} slower than the first: a positive split.`
        : shape === "negative"
          ? `Second half ${pct(deltaPct)} faster than the first: a negative split.`
          : `Halves within ${EVEN_SPLIT_PCT}% of each other: an even split.`;
    return `${clock} No elevation data, so none of this is corrected for terrain.`;
  }

  const terrainPct = deltaPct - gapDeltaPct;

  if (shape === "positive") {
    if (gapShape === "positive") {
      // Both slower, but the hills can still own part of it — saying "not
      // terrain" while reporting a terrain share of 4 points contradicts the
      // number right above it.
      return terrainPct >= EVEN_SPLIT_PCT
        ? `Second half ${pct(deltaPct)} slower on the clock; the terrain explains ${pct(terrainPct)} of that and the remaining ${pct(gapDeltaPct)} grade-adjusted is fade.`
        : `Second half ${pct(deltaPct)} slower on the clock and still ${pct(gapDeltaPct)} slower grade-adjusted: that is fade, not terrain.`;
    }
    if (gapShape === "even") {
      return `Second half ${pct(deltaPct)} slower on the clock, but grade-adjusted the halves are within ${EVEN_SPLIT_PCT}%: the slowdown was the terrain, not fade.`;
    }
    return `Second half ${pct(deltaPct)} slower on the clock yet ${pct(gapDeltaPct)} faster grade-adjusted: the back half was hillier and you pushed harder into it.`;
  }

  if (shape === "even") {
    if (gapShape === "negative") {
      return `Even split on the clock, ${pct(gapDeltaPct)} faster grade-adjusted: the back half was harder ground held at the same pace.`;
    }
    if (gapShape === "positive") {
      return `Even split on the clock, but ${pct(gapDeltaPct)} slower grade-adjusted: the back half was easier ground and it took the same pace to hold it.`;
    }
    return `Halves within ${EVEN_SPLIT_PCT}% of each other on the clock and grade-adjusted: evenly paced on even terrain.`;
  }

  if (gapShape === "negative") {
    return `Second half ${pct(deltaPct)} faster on the clock and ${pct(gapDeltaPct)} faster grade-adjusted: a real negative split.`;
  }
  if (gapShape === "even") {
    return `Second half ${pct(deltaPct)} faster on the clock, but grade-adjusted the halves are within ${EVEN_SPLIT_PCT}%: the back half was easier ground rather than a stronger finish.`;
  }
  return `Second half ${pct(deltaPct)} faster on the clock yet ${pct(gapDeltaPct)} slower grade-adjusted: a downhill finish, not a stronger one.`;
}

/** Bin a bucket's altitude change, when altitude was recorded. */
function elevationChange(bin: Bin): number | null {
  return bin.startAlt != null && bin.endAlt != null
    ? round(bin.endAlt - bin.startAlt, 1)
    : null;
}

/**
 * The climbs in an altitude track, as sample index pairs from valley to
 * peak. A climb or descent only counts as turned once the altitude has moved
 * {@link ASCENT_HYSTERESIS_M} back from its extreme, so noise smaller than
 * that is no climb. Negate the altitude for the descents.
 */
export function climbLegs(
  altitude: number[],
): { start: number; end: number }[] {
  const legs: { start: number; end: number }[] = [];
  let climbing = true;
  let low = 0;
  let high = 0;
  // A leg clears the hysteresis, except the opening stretch and a climb
  // still open at the end.
  const close = () => {
    if (altitude[high]! - altitude[low]! >= ASCENT_HYSTERESIS_M)
      legs.push({ start: low, end: high });
  };
  altitude.forEach((a, i) => {
    if (climbing) {
      if (a > altitude[high]!) high = i;
      else if (altitude[high]! - a >= ASCENT_HYSTERESIS_M) {
        close();
        climbing = false;
        low = i;
      } else if (a < altitude[low]!) {
        low = i;
      }
    } else if (a < altitude[low]!) {
      low = i;
    } else if (a - altitude[low]! >= ASCENT_HYSTERESIS_M) {
      climbing = true;
      high = i;
    }
  });
  if (climbing && altitude.length > 0) close();
  return legs;
}

/**
 * Total ascent from the altitude samples: each climb of {@link climbLegs}
 * adds its full valley-to-peak height, so a climb that also descends inside
 * one split still counts, which summing each split's net change did not.
 */
export function ascentFromAltitude(altitude: number[]): number {
  return climbLegs(altitude).reduce(
    (gain, { start, end }) => gain + altitude[end]! - altitude[start]!,
    0,
  );
}

/** One row per bin; `fullM` is the length below which a row is partial. */
function splitsFromBins(bins: Bin[], base: number, fullM: number): Split[] {
  return bins.map((bin, i) => {
    const partial = bin.endM - bin.startM < fullM - 1;
    const change = elevationChange(bin);
    return {
      index: i + 1,
      startM: Math.round(bin.startM - base),
      endM: Math.round(bin.endM - base),
      distanceM: Math.round(bin.distanceM),
      partial,
      movingTimeS: Math.round(bin.movingTimeS),
      elapsedTimeS: Math.round(bin.elapsedTimeS),
      paceSecPerKm: roundOrNull(paceFromBin(bin)),
      gapPaceSecPerKm: roundOrNull(gapPaceFromBin(bin)),
      elevationChangeM: change,
      avgGradePct:
        change != null && bin.distanceM > 0
          ? round((change / bin.distanceM) * 100, 1)
          : null,
      avgHr: bin.hrW > 0 ? Math.round(bin.hrSum / bin.hrW) : null,
      avgCadence: bin.cadW > 0 ? round(bin.cadSum / bin.cadW, 1) : null,
      // Omit power when coverage is too thin to be meaningful.
      avgWatts:
        bin.wattsW > 0 &&
        bin.weightS > 0 &&
        bin.wattsW / bin.weightS >= POWER_COVERAGE_MIN
          ? Math.round(bin.wattsSum / bin.wattsW)
          : null,
    };
  });
}

/**
 * Fixed-km splits plus the two-halves verdict. Halves are binned at the
 * exact midpoint of recorded distance rather than by grouping splits, so an
 * odd split count or a short trailing split cannot skew the comparison.
 */
export function computeSplitAnalysis(
  streams: SplitStreams,
  options: SplitAnalysisOptions = {},
): SplitAnalysis {
  if (
    !streams.distance ||
    streams.distance.length < 2 ||
    !streams.time ||
    !hasRealSample(streams.distance)
  ) {
    throw new SplitAnalysisError(
      "No distance and time streams are available: split analysis needs both.",
    );
  }

  const normalized = normalizeHillStreams(streams);
  const distance = normalized.distance;
  const totalM = distance[distance.length - 1]! - distance[0]!;
  if (totalM <= 0) {
    throw new SplitAnalysisError(
      "The activity covers no distance: there is nothing to split.",
    );
  }

  const warnings: string[] = [];
  // Grade comes from hillAnalysis (an altitude window, else intervals.icu's
  // grade_smooth), averaged over distance by gapGrades. With neither
  // stream there is no grade at all: every grade-adjusted figure is null, so
  // the verdict is on the clock only rather than an uncorrected one dressed
  // up as corrected.
  const hasElevation = Boolean(normalized.altitude || normalized.grade_smooth);
  let gradeSource: SplitGradeSource = "none";
  let grades: number[] | null = null;
  if (hasElevation) {
    const computed = computeGrades(normalized);
    gradeSource = computed.source;
    grades = computed.grades;
  }
  // intervals.icu's own GAP speed needs no grade from here, so an activity
  // can have a grade-adjusted pace without an elevation stream.
  const gap = gapBasis(normalized, grades);
  let noisyElevation = false;
  if (gap?.warning) {
    warnings.push(gap.warning);
    noisyElevation = true;
  }
  if (!gap) {
    warnings.push(
      "No elevation or grade stream: there is no grade-adjusted pace, so the verdict is on the clock only.",
    );
  }

  const base = distance[0]!;
  const end = base + totalM;
  const splitEdges: number[] = [];
  for (let edge = base; edge < end; edge += SPLIT_LENGTH_M) {
    splitEdges.push(edge);
  }
  splitEdges.push(end);
  // Fold a sliver of a trailing split into the one before it.
  const trailing = end - splitEdges[splitEdges.length - 2]!;
  if (
    splitEdges.length > 2 &&
    trailing < SPLIT_LENGTH_M * MIN_TRAILING_SPLIT_FRACTION
  ) {
    splitEdges.splice(splitEdges.length - 2, 1);
  }

  const splits = splitsFromBins(
    binByDistance(normalized, gap, splitEdges),
    base,
    SPLIT_LENGTH_M,
  );
  const groups = splitsFromBins(
    binByDistance(
      normalized,
      gap,
      splitEdges.filter(
        (_, i) => i % SPLITS_PER_GROUP === 0 || i === splitEdges.length - 1,
      ),
    ),
    base,
    SPLITS_PER_GROUP * SPLIT_LENGTH_M,
  );
  if (splits.length === 1 && splits[0]!.partial) {
    warnings.push(
      "The activity is shorter than one km; the single split covers the whole activity.",
    );
  }

  // Fastest/slowest ignore a partial split: its extrapolated pace is not
  // comparable to a full one over the same ground.
  const fullSplits = splits.filter((split) => !split.partial);
  const ranked = fullSplits
    .filter((split) => split.paceSecPerKm != null)
    .sort((a, b) => a.paceSecPerKm! - b.paceSecPerKm!);

  const totalBin = binByDistance(normalized, gap, [base, base + totalM])[0]!;
  const halfBins = binByDistance(normalized, gap, [
    base,
    base + totalM / 2,
    base + totalM,
  ]);

  const verdict = buildVerdict(halfBins, warnings);
  if (verdict && noisyElevation && verdict.gapDeltaPct != null) {
    verdict.interpretation +=
      " The elevation track is noisy, so the grade-adjusted part is approximate.";
  }

  // The activity's own total ascent is what get-activity reports (in whole
  // metres, as here), so prefer it; the samples are a fallback for an
  // activity without one.
  const recordedGain = options.recordedElevationGainM;
  const elevationGainSource: ElevationGainSource | null =
    recordedGain != null
      ? "intervals.icu"
      : normalized.altitude
        ? "computed"
        : null;
  const elevationGainM =
    recordedGain != null
      ? Math.round(recordedGain)
      : normalized.altitude
        ? Math.round(ascentFromAltitude(normalized.altitude))
        : null;

  return {
    splits,
    groups,
    verdict,
    halfwayIndex: distance.findIndex((d) => d >= base + totalM / 2),
    gradeSource,
    gapModel: gap?.model ?? null,
    fastestSplitIndex: ranked[0]?.index ?? null,
    slowestSplitIndex: ranked[ranked.length - 1]?.index ?? null,
    totals: {
      distanceM: Math.round(totalM),
      movingTimeS: Math.round(totalBin.movingTimeS),
      elapsedTimeS: Math.round(totalBin.elapsedTimeS),
      elevationGainM,
      elevationGainSource,
      avgPaceSecPerKm: roundOrNull(paceFromBin(totalBin)),
      avgGapPaceSecPerKm: roundOrNull(gapPaceFromBin(totalBin)),
    },
    warnings,
  };
}

function roundOrNull(value: number | null): number | null {
  return value == null ? null : Math.round(value);
}

function buildVerdict(
  halfBins: Bin[],
  warnings: string[],
): SplitVerdict | null {
  const [first, second] = halfBins;
  if (!first || !second) return null;

  const firstPace = paceFromBin(first);
  const secondPace = paceFromBin(second);
  if (firstPace == null || secondPace == null || firstPace <= 0) return null;

  if (
    first.movingTimeS < MIN_HALF_MOVING_SECONDS ||
    second.movingTimeS < MIN_HALF_MOVING_SECONDS
  ) {
    warnings.push(
      `Each half holds under ${Math.round(MIN_HALF_MOVING_SECONDS / 60)} minutes of moving time: too short for a pacing verdict to mean much.`,
    );
    return null;
  }

  const firstGap = gapPaceFromBin(first);
  const secondGap = gapPaceFromBin(second);
  const deltaPct = ((secondPace - firstPace) / firstPace) * 100;
  const gapDeltaPct =
    firstGap != null && secondGap != null && firstGap > 0
      ? ((secondGap - firstGap) / firstGap) * 100
      : null;

  const shape = shapeOf(deltaPct);
  const gapShape = gapDeltaPct == null ? null : shapeOf(gapDeltaPct);

  return {
    shape,
    gapShape,
    firstHalfPaceSecPerKm: Math.round(firstPace),
    secondHalfPaceSecPerKm: Math.round(secondPace),
    firstHalfGapPaceSecPerKm: roundOrNull(firstGap),
    secondHalfGapPaceSecPerKm: roundOrNull(secondGap),
    deltaPct: round(deltaPct, 1),
    gapDeltaPct: gapDeltaPct == null ? null : round(gapDeltaPct, 1),
    terrainPct: gapDeltaPct == null ? null : round(deltaPct - gapDeltaPct, 1),
    firstHalfElevationChangeM: elevationChange(first),
    secondHalfElevationChangeM: elevationChange(second),
    interpretation: interpretSplit(shape, gapShape, deltaPct, gapDeltaPct),
  };
}
