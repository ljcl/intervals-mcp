import {
  type CardNotice,
  fitnessSourceLabel,
  formatKm,
  formatShortDate,
  formatSignedTsb,
  type IntensitySplit,
  isPastWindow,
  lookbackLabel,
  PACE_ACTIVITY_TYPES,
} from "@intervals-mcp/data";
import { type Stat } from "@intervals-mcp/ui";
import {
  type LongRun,
  type TrainingLoadCurrent,
  type TrainingLoadData,
  type WeekRun,
  type WeekSummary,
} from "./types";

/** What the load is summed over. */
type LoadScope = Pick<TrainingLoadData, "runOnly" | "activityTypesIncluded">;

/** A week's distance without its unit: "42.3", and "0" for a week off. */
export function formatKmTotal(km: number): string {
  return km === 0 ? "0" : km.toFixed(1);
}

/**
 * The arguments `get-training-load-data` is called with. A type alias, not an
 * interface, so it passes as the tool's `Record<string, unknown>` arguments.
 */
export type TrainingLoadDataArgs = {
  days: number;
  runOnly: boolean;
  newest?: string;
};

/**
 * What the app asks `get-training-load-data` for, from what the host called
 * `view-training-load` with. `runOnly` must travel: the data tool defaults to
 * whole-body, so dropping it would draw a whole-body chart under a run-only
 * request. `newest` must travel too: the data tool ends the window today
 * without it. The other scope's fetch spreads these, so it gets the same
 * window. Defaults match the view tool's.
 */
export function buildDataArgs(args: {
  days?: number;
  runOnly?: boolean;
  newest?: string;
}): TrainingLoadDataArgs {
  return {
    days: args.days ?? 84,
    runOnly: args.runOnly ?? false,
    ...(args.newest ? { newest: args.newest } : {}),
  };
}

// A past window: its partial last week is cut off at `endDate` (#80).
export { isPastWindow };

/**
 * What the partial last week is called: "in progress" when the window ends
 * today, "partial" when a past `newest` cuts it off.
 */
export function partialWeekWord(
  data: Pick<TrainingLoadData, "endsToday">,
): "in progress" | "partial" {
  return isPastWindow(data) ? "partial" : "in progress";
}

/**
 * An easy/moderate/hard split in words, for the narration and the model
 * context: "78% easy, 15% moderate, 7% hard".
 */
export function describeIntensity(split: IntensitySplit): string {
  return `${split.easyPct}% easy, ${split.moderatePct}% moderate, ${split.hardPct}% hard`;
}

/**
 * The window's run HR split in a sentence, as the text tool words it: zones
 * 1-2 easy, 3 moderate, 4 and above hard. Says so when no run has HR zone
 * times, rather than giving 0%, and counts the runs left out.
 */
export function describeWindowIntensity(
  totals: Pick<TrainingLoadData["totals"], "intensity" | "hrZoneRunsLeftOut">,
): string {
  if (!totals.intensity) return "No run has HR zone times.";
  const leftOut = totals.hrZoneRunsLeftOut;
  const leftOutText =
    leftOut > 0
      ? ` (${leftOut} run${leftOut === 1 ? "" : "s"} left out: no HR zone times, or a different zone count)`
      : "";
  return `Run HR zones: ${describeIntensity(totals.intensity)}${leftOutText}.`;
}

/**
 * The window's longest run and the week it falls in: the longest of the
 * weeks' long runs, the earliest week winning a tie. Null when no week has
 * one.
 */
export function longestRun(
  weeks: WeekSummary[],
): { weekStarting: string; longRun: LongRun } | null {
  let best: { weekStarting: string; longRun: LongRun } | null = null;
  for (const week of weeks) {
    if (week.longRun && (!best || week.longRun.km > best.longRun.km)) {
      best = { weekStarting: week.weekStarting, longRun: week.longRun };
    }
  }
  return best;
}

/**
 * What a runner plans from: this week against the usual one, the longest run,
 * and how much of the running was easy. A number that is not known is left
 * out. The weekly average is the server's: an older feed has none.
 */
export function buildStats(data: TrainingLoadData): Stat[] {
  const stats: Stat[] = [];
  const last = data.weeks.at(-1);
  if (last) {
    const now = last.inProgress ? "Week so far" : "This week";
    stats.push({
      label: isPastWindow(data) ? "Final week" : now,
      value: formatKmTotal(last.distanceKm),
      unit: "km",
      lead: true,
    });
  }
  // No week counts before the first one with a run: its 0 km is not an average.
  if (data.weeklyAverage?.weeks)
    stats.push({
      label: "Average",
      value: formatKmTotal(data.weeklyAverage.distanceKm),
      unit: "km",
    });
  const longest = longestRun(data.weeks);
  if (longest)
    stats.push({
      label: "Longest run",
      value: longest.longRun.km.toFixed(2),
      unit: "km",
    });
  const { intensity } = data.totals;
  if (intensity)
    stats.push({
      label: "Easy time",
      value: `${Math.round(intensity.easyPct)}%`,
    });
  return stats;
}

/** A sentence of the text tool with its dates as a card writes them: "3 Jul". */
export const cardText = (text: string): string =>
  text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (iso) => formatShortDate(iso));

/** The notices under the chart. An older feed has only the text tool's warnings. */
export function cardNotices(data: TrainingLoadData): CardNotice[] {
  return (
    data.notices ??
    (data.missingLoad ?? []).map((text) => ({
      text: cardText(text),
      level: "care" as const,
    }))
  );
}

/** What a press on the ask button sends. It names the scope for the text tool. */
export function askAboutWeek(weekStarting: string, runOnly: boolean): string {
  return `What training did I do in the week of ${weekStarting}, and how does it compare with my usual week?${runOnly ? " Count run load only." : ""}`;
}

/** What a press on a run sends. The id makes the run certain. */
export function openRunMessage(run: WeekRun): string {
  return `Open the chart for my run "${run.name}" on ${formatShortDate(run.date, "full")} (activity ${run.id}).`;
}

/** "(Ride, Run)", or nothing when no activity type carried load. */
const typeList = (types: string[]) =>
  types.length > 0 ? ` (${types.join(", ")})` : "";

/** What the load on the card is, with the types that have any. */
export function describeLoadSource({
  activityTypesIncluded,
}: LoadScope): string {
  const types = activityTypesIncluded.join(", ");
  return `Load is the training load of intervals.icu${types && `, from these activity types: ${types}`}.`;
}

/**
 * The scope in a sentence for the narration and the model context: "whole
 * body (Ride, Run)" or "runs only".
 */
export function describeLoadScope(scope: LoadScope): string {
  return scope.runOnly
    ? "runs only"
    : `whole body${typeList(scope.activityTypesIncluded)}`;
}

/**
 * "CTL 52, ATL 61, TSB -9 (from intervals.icu)", for the narration and the
 * model context. The card leaves the three to the fitness trend card.
 */
export function formatCurrentFitness(
  current: TrainingLoadCurrent,
  source: TrainingLoadData["source"],
): string {
  return `CTL ${current.ctl}, ATL ${current.atl}, TSB ${formatSignedTsb(current.tsb)} (${fitnessSourceLabel(source).toLowerCase()})`;
}

/** A week as the chart plots it. */
export interface LoadRow extends WeekSummary {
  /** X-axis tick, "22 Jun". */
  weekLabel: string;
  /** "in progress" or "partial" for the partial week; null on a complete one. */
  partialLabel: string | null;
}

/** "Week of 22 Jun". */
export const weekHeading = (week: Pick<WeekSummary, "weekStarting">): string =>
  `Week of ${formatShortDate(week.weekStarting)}`;

/**
 * One chart row per week. `endsToday` (the payload's, default true) picks the
 * word for the partial week.
 */
export function buildLoadRows(
  weeks: WeekSummary[],
  endsToday = true,
): LoadRow[] {
  return weeks.map((week) => ({
    ...week,
    weekLabel: formatShortDate(week.weekStarting),
    partialLabel: week.inProgress ? partialWeekWord({ endsToday }) : null,
  }));
}

export const isRunType = (type: string): boolean =>
  PACE_ACTIVITY_TYPES.has(type);

/** The types with load in these weeks, the runs first: the bars stack so. */
export function loadTypes(weeks: Pick<WeekSummary, "loadByType">[]): string[] {
  const types = new Set(weeks.flatMap((week) => Object.keys(week.loadByType)));
  return [...types].sort(
    (a, b) => Number(isRunType(b)) - Number(isRunType(a)) || a.localeCompare(b),
  );
}

/**
 * A week's load by activity type, largest first. Equal loads fall back to
 * the type name so the types do not reorder between renders. Empty for a week
 * of runs alone, where it would repeat the week's load.
 */
export function buildLoadBreakdown(week: {
  loadByType?: Record<string, number>;
}): Array<{ type: string; load: number }> {
  const loads = Object.entries(week.loadByType ?? {});
  if (loads.length === 1 && isRunType(loads[0]![0])) return [];
  return loads
    .map(([type, load]) => ({ type, load }))
    .sort((a, b) => b.load - a.load || a.type.localeCompare(b.type));
}

/** Count of weeks carrying at least one volume-spike warning. */
export function countWarningWeeks(weeks: WeekSummary[]): number {
  return weeks.filter((w) => w.warning).length;
}

/**
 * "13 weeks to 24 Jun · 49 runs · 382.6 km": the window and its totals. It
 * counts the weeks actually charted, since a short history still starts where
 * it starts. A past window (#80) has its year, so last year's weeks never read
 * as this year's. With no weeks, the window itself ("Last 84 days", or "87
 * days to 8 Apr 2026").
 */
export function buildLoadSubtitle(data: TrainingLoadData): string {
  const past = isPastWindow(data);
  const { weeks, endDate } = data;
  if (weeks.length === 0)
    return lookbackLabel(data.days, past ? endDate : undefined);

  const { runs, distanceKm } = data.totals;
  const span = `${weeks.length} ${weeks.length === 1 ? "week" : "weeks"}`;
  return [
    endDate
      ? `${span} to ${formatShortDate(endDate, past ? "full" : "none")}`
      : span,
    `${runs} ${runs === 1 ? "run" : "runs"}`,
    formatKm(distanceKm * 1000, 1),
  ].join(" · ");
}
