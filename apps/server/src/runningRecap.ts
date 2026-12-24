/**
 * The pure rules of `get-running-recap`: which days a recap reads, which
 * earlier days it is compared with, its month rows, and its streaks, weeks
 * and standout runs. Totals come from `runTotals.ts` and weeks from
 * `trainingLoad.ts`, so no number here has a second definition.
 */

import { type IntervalsActivity } from "./intervalsClient";
import {
  activitiesInPeriod,
  aggregateRunTotals,
  localDate,
  type RunTotals,
} from "./runTotals";
import { aggregateWeeks, type WeekBucket } from "./trainingLoad";
import {
  addDays,
  daysBetween,
  startOfMonth,
  startOfWeekMonday,
  startOfYear,
  validateRange,
} from "./utils/localDate";
import { isPaceActivity } from "./utils/running";

/** Longest range one recap reads: a leap year. */
export const MAX_RECAP_DAYS = 366;

export type RecapUnit = "month" | "year";

export interface DateSpan {
  oldest: string;
  newest: string;
}

export interface RecapPeriod extends DateSpan {
  /** The last day read: `newest`, or today while the period is unfinished. */
  through: string;
  /** False when the period includes today or later days: today is not over. */
  finished: boolean;
  /** Days read, `oldest` to `through`, both included. */
  days: number;
  /** Days in the whole period. */
  totalDays: number;
  /** The period before, cut to the same number of days while unfinished. */
  previous: DateSpan & { days: number };
}

/** The first of the month `n` months after (or before) the month of `ymd`. */
function addMonths(ymd: string, n: number): string {
  const month = Number(ymd.slice(0, 4)) * 12 + Number(ymd.slice(5, 7)) - 1 + n;
  return `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}-01`;
}

/** How many calendar months the span is, or null when it is not whole months. */
function wholeMonths({ oldest, newest }: DateSpan): number | null {
  const end = addDays(newest, 1);
  if (oldest !== startOfMonth(oldest) || end !== startOfMonth(end)) return null;
  const index = (ymd: string) =>
    Number(ymd.slice(0, 4)) * 12 + Number(ymd.slice(5, 7));
  return index(end) - index(oldest);
}

function spanOf(
  input: { period?: RecapUnit; oldest?: string; newest?: string },
  today: string,
): DateSpan {
  if (input.oldest) {
    return { oldest: input.oldest, newest: input.newest ?? today };
  }
  return input.period === "month"
    ? {
        oldest: startOfMonth(today),
        newest: addDays(addMonths(today, 1), -1),
      }
    : {
        oldest: startOfYear(today),
        newest: `${today.slice(0, 4)}-12-31`,
      };
}

/**
 * Resolves the input to the days read and the days compared with. Whole
 * calendar months are compared with as many calendar months before them, so
 * a month reads the month before and a year the year before; any other range
 * is compared with the same number of days before it. While the period is
 * unfinished, the comparison stops after as many days as have been read, or
 * at its own end when it is shorter (31 days of March against February).
 */
export function resolveRecapPeriod(
  input: { period?: RecapUnit; oldest?: string; newest?: string },
  today: string,
): RecapPeriod | { error: string } {
  if (input.newest && !input.oldest) {
    return { error: "newest needs oldest: give the range's first day too." };
  }
  if (input.period && input.oldest) {
    return {
      error:
        "Send period or oldest/newest, not both: period is the current month or year, a range is any other.",
    };
  }
  const span = spanOf(input, today);
  if (span.oldest > today) {
    return {
      error: `oldest ${span.oldest} is after today (${today}), so there are no runs to recap.`,
    };
  }
  const invalid = validateRange(span.oldest, span.newest, MAX_RECAP_DAYS);
  if (invalid) return { error: invalid.message };

  const finished = span.newest < today;
  const through = finished ? span.newest : today;
  const days = daysBetween(span.oldest, through) + 1;
  const totalDays = daysBetween(span.oldest, span.newest) + 1;

  const months = wholeMonths(span);
  const before = months
    ? addMonths(span.oldest, -months)
    : addDays(span.oldest, -totalDays);
  const lastBefore = addDays(span.oldest, -1);
  const sameDays = addDays(before, days - 1);
  const until = finished || sameDays > lastBefore ? lastBefore : sameDays;

  return {
    ...span,
    through,
    finished,
    days,
    totalDays,
    previous: {
      oldest: before,
      newest: until,
      days: daysBetween(before, until) + 1,
    },
  };
}

/** One calendar month's totals, cut to the days the recap reads. */
export interface RecapMonth extends RunTotals {
  /** YYYY-MM. */
  month: string;
  oldest: string;
  newest: string;
  /** False for a month cut by the period's edge, or not over yet. */
  complete: boolean;
}

export interface Streak {
  length: number;
  /** First and last day; for weeks, the Mondays of the first and last week. */
  first: string;
  last: string;
}

export interface RecapWeek {
  bucket: WeekBucket;
  /** False for a week cut by the period's edge, or not over yet. */
  complete: boolean;
}

export interface Recap {
  totals: RunTotals;
  months: RecapMonth[];
  /** YYYY-MM of the month with the most, null with no runs. */
  biggestMonthByDistance: string | null;
  biggestMonthByTime: string | null;
  activeDays: number;
  longestDayStreak: Streak | null;
  longestWeekStreak: Streak | null;
  biggestWeek: RecapWeek | null;
  longestRun: IntervalsActivity | null;
  hilliestRun: IntervalsActivity | null;
  /** Runs marked as a race in intervals.icu, newest first. */
  races: IntervalsActivity[];
}

/** The item with the highest value above 0; the first of equals. */
function top<T>(items: T[], value: (item: T) => number): T | null {
  let best: T | null = null;
  for (const item of items) {
    if (value(item) > (best === null ? 0 : value(best))) best = item;
  }
  return best;
}

/** The longest unbroken row of `dates` (ascending) `step` days apart; the latest of equals. */
export function longestStreak(dates: string[], step: number): Streak | null {
  let best: Streak | null = null;
  let first = "";
  let length = 0;
  let last: string | null = null;
  for (const date of dates) {
    if (last === null || addDays(last, step) !== date) {
      first = date;
      length = 0;
    }
    length += 1;
    last = date;
    if (length >= (best?.length ?? 0)) best = { length, first, last };
  }
  return best;
}

/** One row per calendar month of the days read, months with no runs included. */
function monthRows(
  activities: IntervalsActivity[],
  { oldest, through, finished }: RecapPeriod,
): RecapMonth[] {
  const rows: RecapMonth[] = [];
  for (let m = startOfMonth(oldest); m <= through; m = addMonths(m, 1)) {
    const end = addDays(addMonths(m, 1), -1);
    const first = m < oldest ? oldest : m;
    const last = end > through ? through : end;
    rows.push({
      month: m.slice(0, 7),
      oldest: first,
      newest: last,
      complete: first === m && last === end && (finished || last !== through),
      ...aggregateRunTotals(activities, first, last),
    });
  }
  return rows;
}

/**
 * The recap of one period. Every number reads the runs from `oldest` to
 * `through` only, so a week across the edge counts just its days inside the
 * period (and is marked not complete), and a streak starts or ends there.
 */
export function buildRecap(
  activities: IntervalsActivity[],
  period: RecapPeriod,
): Recap {
  const { oldest, through, finished } = period;
  const runs = activitiesInPeriod(activities, oldest, through).filter((a) =>
    isPaceActivity(a.type ?? ""),
  );
  const totals = aggregateRunTotals(activities, oldest, through);
  const months = monthRows(activities, period);
  const days = [...new Set(runs.map(localDate))].sort();
  const weeks = aggregateWeeks(runs, [], startOfWeekMonday(through));
  const biggest = top(weeks, (w) => w.distanceM);
  const sunday = biggest && addDays(biggest.weekStarting, 6);

  return {
    totals,
    months,
    biggestMonthByDistance: top(months, (m) => m.distance_km)?.month ?? null,
    biggestMonthByTime: top(months, (m) => m.moving_time_s)?.month ?? null,
    activeDays: days.length,
    longestDayStreak: longestStreak(days, 1),
    longestWeekStreak: longestStreak(
      weeks.filter((w) => w.runs > 0).map((w) => w.weekStarting),
      7,
    ),
    biggestWeek:
      biggest && sunday
        ? {
            bucket: biggest,
            complete:
              biggest.weekStarting >= oldest &&
              (finished ? sunday <= through : sunday < through),
          }
        : null,
    longestRun: runs.find((a) => a.id === totals.longest_run?.id) ?? null,
    hilliestRun: top(runs, (a) => a.total_elevation_gain ?? 0),
    races: runs.filter((a) => a.race === true),
  };
}
