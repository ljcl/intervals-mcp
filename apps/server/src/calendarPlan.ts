/**
 * Where the plan behind a calendar projection ends (#579). intervals.icu has
 * a wellness row for every future day, planned or not, so the rows alone read
 * as "following the plan" long after the last synced workout. This module is
 * the one home of that end date and of the sentences that name it: the text
 * tool, the fitness-trend card and the view tool's own text all use it.
 */
import { CallCancelledError } from "./callScope";
import { type FitnessTrendDay } from "./fitnessTrend";
import { listPlannedWorkouts } from "./intervalsClient";
import { addDays, daysBetween } from "./utils/localDate";

/**
 * How far past the projection the calendar is read, and the longest stretch
 * with no workout that still reads as rest inside a plan. A longer one is the
 * end of what was planned, even with a lone workout after it.
 */
export const PLAN_GAP_DAYS = 14;

/** The same when the projection itself has nothing planned. */
const FIRST_GAP_DAYS = 2;

/** Dates named in the no-load warning; the rest are counted. */
const NAMED_DATES = 5;

export interface CalendarPlanEnd {
  /** Last planned day in the projection; null when none of it is planned. */
  date: string | null;
  /** False when the calendar read failed and `date` is only the last day with a load. */
  certain: boolean;
  /**
   * The next planned day, when it comes after a gap too long to be rest. It
   * can be inside the projection: the days from `date` to it are then rest.
   */
  nextDate: string | null;
  /**
   * Later empty stretches, when the plan resumes inside the projection and
   * stops again: a race weeks after the last workout, with nothing after it.
   */
  laterRest: RestStretch[];
}

/** Projected days that are only rest: after `after`, before `until`. */
export interface RestStretch {
  after: string;
  /** Null when no planned day follows. */
  until: string | null;
}

export interface CalendarPlanCoverage {
  /** Null when the plan covers the whole projection. */
  end: CalendarPlanEnd | null;
  /** Projected days that have a planned workout but no load, oldest first. */
  daysWithoutLoad: string[];
  /** False when the calendar could not be read. */
  read: boolean;
}

/**
 * Finds the last planned day of `projection` (intervals.icu's own rows after
 * `today`, oldest first). A row with a load is planned too, whatever put the
 * load there: the calendar read returns only events of the WORKOUT category.
 * The plan ends at the first gap longer than {@link PLAN_GAP_DAYS}, so a race
 * weeks after the last workout does not make the empty weeks before it look
 * planned; later gaps are in `laterRest`. `workoutDates` null means that the calendar could not be read.
 */
export function calendarPlanCoverage(
  projection: FitnessTrendDay[],
  today: string,
  workoutDates: string[] | null,
): CalendarPlanCoverage {
  const read = workoutDates !== null;
  const lastProjected = projection.at(-1)?.date;
  if (!lastProjected) return { end: null, daysWithoutLoad: [], read };

  const planned = new Set(workoutDates ?? []);
  const active = new Set([
    ...planned,
    ...projection.filter((day) => day.load > 0).map((day) => day.date),
  ]);
  const gaps: { after: string | null; until: string | null }[] = [];
  let last: string | null = null;
  for (const next of [...active].sort()) {
    const outside = next > lastProjected;
    // With nothing planned in the projection only a rest day or two before
    // the first workout is no gap: all of a longer projection is rest.
    const allowed = outside && last === null ? FIRST_GAP_DAYS : PLAN_GAP_DAYS;
    if (last !== lastProjected && daysBetween(last ?? today, next) > allowed) {
      gaps.push({ after: last, until: next });
    }
    last = next;
    if (outside) break;
  }
  if (last === null || last < lastProjected) {
    gaps.push({ after: last, until: null });
  }

  const [first, ...later] = gaps;
  return {
    end: first
      ? {
          date: first.after,
          certain: read,
          nextDate: first.until,
          laterRest: later.flatMap(({ after, until }) =>
            after === null ? [] : [{ after, until }],
          ),
        }
      : null,
    daysWithoutLoad: projection
      .filter((day) => day.load === 0 && planned.has(day.date))
      .map((day) => day.date),
    read,
  };
}

/**
 * {@link calendarPlanCoverage} on the athlete's calendar. A failed read does
 * not fail the projection, which needs only the wellness rows; a cancelled
 * call still stops.
 */
export async function loadCalendarPlanCoverage(
  apiKey: string,
  projection: FitnessTrendDay[],
  today: string,
): Promise<CalendarPlanCoverage> {
  const lastProjected = projection.at(-1)?.date;
  if (!lastProjected) return { end: null, daysWithoutLoad: [], read: true };
  let workoutDates: string[] | null;
  try {
    const workouts = await listPlannedWorkouts(apiKey, {
      oldest: addDays(today, 1),
      newest: addDays(lastProjected, PLAN_GAP_DAYS),
    });
    workoutDates = workouts.map((w) => w.start_date_local.slice(0, 10));
  } catch (error) {
    if (error instanceof CallCancelledError) throw error;
    workoutDates = null;
  }
  return calendarPlanCoverage(projection, today, workoutDates);
}

/** The projected stretches with nothing planned, oldest first. */
function restStretches(end: CalendarPlanEnd, today: string): RestStretch[] {
  return [{ after: end.date ?? today, until: end.nextDate }, ...end.laterRest];
}

/** Whether a projected day is in a stretch with nothing planned, so only rest. */
export function isPastPlan(
  end: CalendarPlanEnd,
  today: string,
  date: string,
): boolean {
  return restStretches(end, today).some(
    ({ after, until }) => date > after && (until === null || date < until),
  );
}

/** "after 2026-07-03 until 2026-07-12, and after 2026-07-12": the rest days, in short. */
export function restStretchesText(
  end: CalendarPlanEnd,
  today: string,
  lastProjected: string,
): string {
  return restStretches(end, today)
    .map(
      ({ after, until }) =>
        `after ${after}${until !== null && until <= lastProjected ? ` until ${until}` : ""}`,
    )
    .join(", and ");
}

/** The warning when the calendar read failed and no plan end was found. */
export const CALENDAR_UNREAD_NOTE =
  "The planned workouts on the intervals.icu calendar could not be read, so it is not certain where the plan ends.";

/** The warning that names where the plan ends and what the later days are. */
export function calendarPlanEndNote(
  end: CalendarPlanEnd,
  lastProjected: string,
  restPositiveDate: string | null,
): string {
  const { date, certain, nextDate, laterRest } = end;
  // A planned day after the gap but inside the projection: a race, often.
  const resumes = nextDate !== null && nextDate <= lastProjected;
  const upTo = resumes ? `before ${nextDate}` : `to ${lastProjected}`;
  const rest = resumes ? "those days count" : "all of it counts";
  let note: string;
  if (date === null) {
    note = certain
      ? `The intervals.icu calendar has no planned workouts in the projection (${upTo}), so ${rest} as rest.`
      : `${CALENDAR_UNREAD_NOTE} No projected day has a load (${upTo}), so ${rest} as rest.`;
  } else {
    note = certain
      ? `The intervals.icu calendar has planned workouts up to ${date}. Later projected days (${upTo}) count as rest because no workout is planned there yet.`
      : `${CALENDAR_UNREAD_NOTE} The last projected day with a load is ${date}; later days (${upTo}) have none and count as rest.`;
  }
  if (nextDate) note += ` The next planned day is ${nextDate}.`;
  for (const { after, until } of laterRest) {
    const span =
      until !== null && until <= lastProjected
        ? `before ${until}`
        : `to ${lastProjected}`;
    note += ` The days after ${after} (${span}) count as rest too.`;
  }
  if (restPositiveDate)
    note += ` Form turns positive on ${restPositiveDate} only if those days are rest; it is not a result of the plan.`;
  return note;
}

/** The warning for planned days the projection counts as rest, or null. */
export function daysWithoutLoadNote(dates: string[]): string | null {
  if (dates.length === 0) return null;
  const more = dates.length - NAMED_DATES;
  const named = `${dates.slice(0, NAMED_DATES).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  return `${dates.length} projected ${dates.length === 1 ? "day has" : "days have"} a planned workout with no training load (${named}). The projection counts ${dates.length === 1 ? "it" : "them"} as rest, so form can come out too high.`;
}
