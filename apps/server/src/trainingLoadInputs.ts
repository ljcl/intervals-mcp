/**
 * Shared fetch + classify for `get-training-load` and the training-load MCP
 * App: the whole-week window, activities for it (run-only or whole-body),
 * current CTL/ATL/TSB, and the activity types load was summed over. The one
 * home `get-training-load` and `get-training-load-data` build these inputs
 * through, so the two surfaces can never disagree on the window, runway, the
 * run filter, or how `current` was read (see AGENTS.md's "derived numbers
 * have exactly one home").
 */
import { type CardNote } from "./cardText";
import {
  buildRunOnlyFitnessTrend,
  type FitnessTrendDay,
  RUN_ONLY_RUNWAY_DAYS,
  RUN_TYPES,
} from "./fitnessTrend";
import { loadWellnessFitnessSeries } from "./fitnessTrendWellness";
import { type IntervalsActivity, listActivities } from "./intervalsClient";
import { NO_PROGRESS, type ReportProgress } from "./progress";
import {
  missingLoadCardNotes,
  missingLoadWarnings,
  type TrainingLoadWindow,
  trainingLoadWindow,
  typesWithLoad,
} from "./trainingLoad";
import { addDays, type WindowEnd } from "./utils/localDate";

export interface TrainingLoadInputs {
  /** The whole-week window read, from `trainingLoadWindow`. */
  lookback: TrainingLoadWindow;
  /** Run activities (Run/TrailRun/VirtualRun) inside `lookback`, for volume/warnings. */
  runs: IntervalsActivity[];
  /**
   * Runs from `lookback.baselineStartDate` up to the window: only the recent
   * average the first weeks' warnings compare with (#60), never reported.
   */
  baselineRuns: IntervalsActivity[];
  /**
   * Activities `icu_training_load` is summed over: the same runs (run-only)
   * or every window activity (whole-body).
   */
  loadActivities: IntervalsActivity[];
  /** Most recent CTL/ATL/TSB. */
  current: { date: string; ctl: number; atl: number; tsb: number } | null;
  source: "intervals.icu" | "computed";
  /** Activity types `loadActivities` was summed over. */
  activityTypesIncluded: string[];
  /**
   * Warnings for activities with no training load, from `missingLoadWarnings`:
   * the window's, and run-only the runs before it that `current` is built from.
   */
  missingLoad: string[];
  /** The same for the card, from `missingLoadCardNotes`. */
  missingLoadNotes: CardNote[];
}

const localDay = (a: IntervalsActivity) => a.start_date_local.split("T")[0]!;
const isRun = (a: IntervalsActivity) => RUN_TYPES.includes(a.type ?? "");
/** A day's CTL/ATL/TSB, without the fields the training-load tools do not send. */
const fitnessOf = (day: FitnessTrendDay | null | undefined) =>
  day ? { date: day.date, ctl: day.ctl, atl: day.atl, tsb: day.tsb } : null;

/**
 * Every activity of `lookback`, its runs, and the runs of the 4 weeks before
 * it. One listing from the baseline start, split by date: the baseline runs
 * only feed the warnings, the window's activities everything else. No upper
 * bound: aggregateWeeks keeps a week after the last one that only a time-zone
 * mismatch can produce. The daily brief reads its volume spikes from this
 * too, so both send one cached request.
 */
export async function loadWindowActivities(
  apiKey: string,
  lookback: TrainingLoadWindow,
  progress: ReportProgress = NO_PROGRESS,
): Promise<{
  activities: IntervalsActivity[];
  runs: IntervalsActivity[];
  baselineRuns: IntervalsActivity[];
}> {
  const { baselineStartDate, startDate, endDate } = lookback;
  progress(`Listing activities ${baselineStartDate} to ${endDate}…`, {
    important: true,
  });
  const listed = await listActivities(
    apiKey,
    { oldest: baselineStartDate, newest: endDate },
    progress,
  );
  const activities = listed.filter((a) => localDay(a) >= startDate);
  return {
    activities,
    runs: activities.filter(isRun),
    baselineRuns: listed.filter((a) => isRun(a) && localDay(a) < startDate),
  };
}

/**
 * Fetches and classifies training-load inputs for `days` back from
 * `end.endDate` (today, or the caller's `newest`, from `resolveWindowEnd`),
 * rounded up to whole weeks to the week holding that day
 * (`trainingLoadWindow`). Both paths also read the runs of the 4 weeks
 * before the window (`baselineRuns`), the volume-spike baseline. Run-only
 * fetches a runway before the window (`RUN_ONLY_RUNWAY_DAYS`) so
 * `buildRunOnlyFitnessTrend`'s local CTL/ATL has settled, the same runway
 * `get-fitness-trend`'s run-only path uses; it covers those 4 weeks.
 * Whole-body reads CTL/ATL straight off intervals.icu wellness via
 * `loadWellnessFitnessSeries` instead.
 */
export async function loadTrainingLoadInputs(
  apiKey: string,
  options: { days: number; runOnly: boolean; end: WindowEnd },
  progress: ReportProgress = NO_PROGRESS,
): Promise<TrainingLoadInputs> {
  const { days, runOnly, end } = options;
  const lookback = trainingLoadWindow(days, end.endDate, end.endsToday);
  const { baselineStartDate, startDate: windowStart, endDate } = lookback;
  const inWindow = (a: IntervalsActivity) =>
    localDay(a) >= windowStart && localDay(a) <= endDate;
  const inBaseline = (a: IntervalsActivity) =>
    localDay(a) >= baselineStartDate && localDay(a) < windowStart;

  if (runOnly) {
    // Counted back from the window's last day (today, or newest) by the
    // requested days, as get-fitness-trend counts it, so `current` matches
    // that tool's run-only value for the same newest. The
    // window's first Monday is at most 13 days further back than `days`
    // reaches, so at least 137 runway days still come before it.
    const runwayDays = days + RUN_ONLY_RUNWAY_DAYS;
    const runwayStart = addDays(endDate, -(runwayDays - 1));

    progress(`Listing activities ${runwayStart} to ${endDate}…`, {
      important: true,
    });
    const activities = await listActivities(
      apiKey,
      { oldest: runwayStart, newest: endDate },
      progress,
    );
    const runActivities = activities.filter(isRun);
    const windowRuns = runActivities.filter(inWindow);

    const trend = buildRunOnlyFitnessTrend(runActivities, { endDate, days });

    return {
      lookback,
      runs: windowRuns,
      baselineRuns: runActivities.filter(inBaseline),
      loadActivities: windowRuns,
      current: fitnessOf(trend.current),
      source: "computed",
      activityTypesIncluded: [...RUN_TYPES],
      missingLoad: missingLoadWarnings(runActivities, { runOnly, windowStart }),
      missingLoadNotes: missingLoadCardNotes(runActivities, { windowStart }),
    };
  }

  const { activities, runs, baselineRuns } = await loadWindowActivities(
    apiKey,
    lookback,
    progress,
  );

  progress(`Fetching wellness ${windowStart} to ${endDate}…`);
  const { series } = await loadWellnessFitnessSeries(apiKey, {
    oldest: windowStart,
    newest: endDate,
  });

  return {
    lookback,
    runs,
    baselineRuns,
    loadActivities: activities,
    current: fitnessOf(series.at(-1)),
    source: "intervals.icu",
    activityTypesIncluded: typesWithLoad(activities),
    missingLoad: missingLoadWarnings(activities, { runOnly, windowStart }),
    missingLoadNotes: missingLoadCardNotes(activities, { windowStart }),
  };
}
