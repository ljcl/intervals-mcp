/**
 * The `splits` field of the activity-chart payload (#622): get-split-analysis's
 * numbers for one run, renamed to the app's camelCase and nothing more, so the
 * card and the text cannot show two different paces for a km. The app draws
 * these values and derives none.
 */

import { type Split } from "./splitAnalysis";
import { type LoadedSplitAnalysis } from "./tools/getSplitAnalysis";

/** One bar of the Splits view: a km, or a 5 km group of a long run. */
export interface ChartSplitRow {
  /** Metres from the start, where the row begins and ends. */
  startM: number;
  endM: number;
  distanceM: number;
  /** True for a trailing row shorter than the others. */
  partial: boolean;
  movingTimeS: number;
  /** Seconds per km; null with no moving time. */
  paceSecPerKm: number | null;
  /** Grade-adjusted; null when the run has no grade or GAP data. */
  gapPaceSecPerKm: number | null;
  /** Net altitude change in metres; null with no altitude. */
  elevationChangeM: number | null;
  avgHr: number | null;
}

export interface ChartSplits {
  /** get-split-analysis's sentence on the two halves; null without a verdict. */
  verdict: string | null;
  rows: ChartSplitRow[];
  /** The same run in 5 km groups, for a list too long to show inline. */
  groups: ChartSplitRow[];
  /** 1-based km of the fastest and slowest full km. */
  fastest: number | null;
  slowest: number | null;
}

const toRow = (split: Split): ChartSplitRow => ({
  startM: split.startM,
  endM: split.endM,
  distanceM: split.distanceM,
  partial: split.partial,
  movingTimeS: split.movingTimeS,
  paceSecPerKm: split.paceSecPerKm,
  gapPaceSecPerKm: split.gapPaceSecPerKm,
  elevationChangeM: split.elevationChangeM,
  avgHr: split.avgHr,
});

export function buildChartSplits(analysis: LoadedSplitAnalysis): ChartSplits {
  return {
    verdict: analysis.verdict?.interpretation ?? null,
    rows: analysis.splits.map(toRow),
    groups: analysis.groups.map(toRow),
    fastest: analysis.fastestSplitIndex,
    slowest: analysis.slowestSplitIndex,
  };
}
