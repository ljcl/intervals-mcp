/**
 * Breaks from running and the return after each one (#699), for
 * `get-running-breaks`. Pure: the tool reads the activities and the wellness
 * days. Facts side by side: no cause, and no advice on how fast to come back.
 */
import { round } from "./formatters";
import {
  type IntervalsActivity,
  type IntervalsWellness,
} from "./intervalsClient";
import { activitiesInPeriod, aggregateRunTotals, localDate } from "./runTotals";
import { addDays, daysBetween } from "./utils/localDate";
import { isPaceActivity } from "./utils/running";

/** Days in a row with no run that make a break, unless the caller says. */
export const DEFAULT_BREAK_DAYS = 10;
/** The days up to the last run whose weekly average is the level before. */
const BEFORE_BREAK_DAYS = 28;
/**
 * Days the activities must reach before the period: the level of a break on
 * its first day, and as many again to know that the level is a real one.
 */
export const BREAK_LOOKBACK_DAYS = 2 * BEFORE_BREAK_DAYS;
/** Wellness days read around the last run: before it, and after it. */
export const NOTE_DAYS_BEFORE = 14;
const NOTE_DAYS_AFTER = 7;
/** Weeks of the return that are listed; the count to the level goes on. */
export const MAX_RETURN_WEEKS = 8;
const MAX_NOTES = 4;
const NOTE_MAX_CHARS = 200;
/** intervals.icu's injury score: 1 is "None", 2 "Niggle". */
const NIGGLE_SCORE = 2;

export type ReturnStatus =
  "reached" | "not_yet" | "next_break_first" | "no_level" | "still_in_break";

export interface ReturnWeek {
  week: number;
  start: string;
  /** Under 7 for the week that is not over. */
  days: number;
  runs: number;
  km: number;
}

export interface BreakNote {
  date: string;
  injury: number | null;
  comment: string | null;
}

export interface RunningBreak {
  lastRun: string;
  /** First and last day without a run. */
  start: string;
  end: string;
  days: number;
  /** The first run after it; null while the break goes on. */
  returnRun: string | null;
  beforeKmPerWeek: number;
  /** Why the level is not a real one, so that nothing is measured by it. */
  beforeNote: "no_earlier_run" | "another_break" | "no_distance" | null;
  status: ReturnStatus;
  /** The first week back with at least the weekly distance from before. */
  weeksToLevel: number | null;
  returnWeeks: ReturnWeek[];
  otherTraining: {
    activities: number;
    seconds: number;
    load: number;
    /** Activities with no load, which count as 0 in `load`. */
    withoutLoad: number;
    types: string[];
  };
  /** Activities in the break that intervals.icu gives no data for. */
  stravaStubs: number;
  /**
   * Strava stubs and runs without a distance in the weeks compared, before
   * and after: each can make a weekly distance too low.
   */
  distanceUnknown: number;
  notes: BreakNote[];
  notesLeftOut: number;
}

const isRun = (a: IntervalsActivity) => isPaceActivity(a.type ?? "");

/** Comments and injury scores around the last run, the scored ones first. */
function notesAround(
  lastRun: string,
  wellness: IntervalsWellness[],
): Pick<RunningBreak, "notes" | "notesLeftOut"> {
  const oldest = addDays(lastRun, -NOTE_DAYS_BEFORE);
  const newest = addDays(lastRun, NOTE_DAYS_AFTER);
  const all = wellness.flatMap((day): BreakNote[] => {
    if (day.id < oldest || day.id > newest) return [];
    const injury =
      day.injury != null && day.injury >= NIGGLE_SCORE ? day.injury : null;
    const text = day.comments?.replace(/\s+/g, " ").trim();
    if (injury === null && !text) return [];
    const cut =
      text && text.length > NOTE_MAX_CHARS
        ? `${text.slice(0, NOTE_MAX_CHARS)}...`
        : text;
    return [{ date: day.id, injury, comment: cut || null }];
  });
  const distance = (n: BreakNote) => Math.abs(daysBetween(lastRun, n.date));
  const kept = [...all]
    .sort(
      (a, b) =>
        Number(b.injury !== null) - Number(a.injury !== null) ||
        distance(a) - distance(b),
    )
    .slice(0, MAX_NOTES)
    .sort((a, b) => a.date.localeCompare(b.date));
  return { notes: kept, notesLeftOut: all.length - kept.length };
}

/**
 * The return week by week, up to `until`, and the first one at the level. Both
 * are compared as they are shown, so an equal number is never "not back".
 */
function returnFrom(
  activities: IntervalsActivity[],
  returnRun: string,
  until: string,
  level: number,
): { weeks: ReturnWeek[]; weeksToLevel: number | null; end: string } {
  const weeks: ReturnWeek[] = [];
  let lastDay = returnRun;
  let weeksToLevel: number | null = null;
  for (let n = 1; ; n += 1) {
    const start = addDays(returnRun, 7 * (n - 1));
    if (start > until) break;
    const full = addDays(start, 6);
    const end = full > until ? until : full;
    lastDay = end;
    const totals = aggregateRunTotals(activities, start, end);
    const km = round(totals.distance_km, 1);
    if (n <= MAX_RETURN_WEEKS) {
      weeks.push({
        week: n,
        start,
        days: daysBetween(start, end) + 1,
        runs: totals.runs,
        km,
      });
    }
    if (weeksToLevel === null && km >= level) weeksToLevel = n;
    if (weeksToLevel !== null && n >= MAX_RETURN_WEEKS) break;
  }
  return { weeks, weeksToLevel, end: lastDay };
}

/**
 * The breaks with a day in `[oldest, today]`, newest first: one that began
 * before `oldest` is still the break the athlete is in. `activities` must reach {@link BREAK_LOOKBACK_DAYS} before `oldest`. Days before the first run
 * that is known are no break: nothing says that the athlete ran before them.
 * Today never counts as a day without a run, because it is not over.
 */
export function findBreaks(
  activities: IntervalsActivity[],
  wellness: IntervalsWellness[],
  {
    oldest,
    today,
    minDays,
  }: { oldest: string; today: string; minDays: number },
): RunningBreak[] {
  const runDays = [
    ...new Set(
      activities
        .filter((a) => a.source !== "STRAVA" && isRun(a))
        .map(localDate),
    ),
  ].sort();
  const allGaps = runDays.map((lastRun, i) => {
    const returnRun = runDays[i + 1] ?? null;
    return {
      lastRun,
      returnRun,
      days: daysBetween(lastRun, returnRun ?? today) - 1,
    };
  });
  const gaps = allGaps.filter((gap) => gap.days >= minDays);
  const isStub = (a: IntervalsActivity) => a.source === "STRAVA";
  const unknownDistance = (from: string, to: string) =>
    activities.filter(
      (a) =>
        localDate(a) >= from &&
        localDate(a) <= to &&
        (isStub(a) || (isRun(a) && !a.distance)),
    ).length;

  return gaps
    .map((gap, i): RunningBreak => {
      const { lastRun, returnRun, days } = gap;
      const start = addDays(lastRun, 1);
      const end = addDays(lastRun, days);
      const beforeStart = addDays(lastRun, 1 - BEFORE_BREAK_DAYS);
      const level = round(
        aggregateRunTotals(activities, beforeStart, lastRun).distance_km /
          (BEFORE_BREAK_DAYS / 7),
        1,
      );
      const next = gaps[i + 1];
      const back = returnRun
        ? returnFrom(activities, returnRun, next?.lastRun ?? today, level)
        : { weeks: [], weeksToLevel: null, end: null };
      // A fixed length: a larger minDays must not hide the break that made
      // the level low.
      const breakBefore = allGaps.some(
        (g) =>
          g.days >= DEFAULT_BREAK_DAYS &&
          g.returnRun !== null &&
          g.returnRun > beforeStart &&
          g.returnRun <= lastRun,
      );
      const beforeNote = breakBefore
        ? "another_break"
        : runDays[0]! >= beforeStart
          ? "no_earlier_run"
          : level === 0
            ? "no_distance"
            : null;
      const other = activitiesInPeriod(activities, start, end).filter(
        (a) => !isRun(a),
      );
      return {
        lastRun,
        start,
        end,
        days,
        returnRun,
        beforeKmPerWeek: level,
        beforeNote,
        status: !returnRun
          ? "still_in_break"
          : beforeNote
            ? "no_level"
            : back.weeksToLevel !== null
              ? "reached"
              : next
                ? "next_break_first"
                : "not_yet",
        weeksToLevel: beforeNote ? null : back.weeksToLevel,
        returnWeeks: back.weeks,
        otherTraining: {
          activities: other.length,
          seconds: other.reduce((sum, a) => sum + (a.moving_time ?? 0), 0),
          load: Math.round(
            other.reduce((sum, a) => sum + (a.icu_training_load ?? 0), 0),
          ),
          withoutLoad: other.filter((a) => !a.icu_training_load).length,
          types: [...new Set(other.map((a) => a.type ?? "Unknown"))].sort(),
        },
        stravaStubs: activities.filter(
          (a) => isStub(a) && localDate(a) >= start && localDate(a) <= end,
        ).length,
        distanceUnknown:
          unknownDistance(beforeStart, lastRun) +
          (returnRun && back.end ? unknownDistance(returnRun, back.end) : 0),
        ...notesAround(lastRun, wellness),
      };
    })
    .filter((b) => b.end >= oldest)
    .reverse();
}
