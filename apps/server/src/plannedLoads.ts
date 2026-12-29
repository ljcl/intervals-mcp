/**
 * The athlete's own future loads (`plannedLoads`) in a projection: how far it
 * runs, which entries it cannot use, and how it goes on from the
 * intervals.icu calendar when the synced workouts stop before race day
 * (#618). The text tool and the fitness-trend card both read it through
 * `loadFitnessTrend`.
 */
import { formatShortDate } from "@intervals-mcp/data";
import { type CardNote, cardDates } from "./cardText";
import {
  type FitnessTrendDay,
  type PlannedLoad,
  projectLoads,
  resolvePlannedLoads,
} from "./fitnessTrend";
import { addDays, daysBetween } from "./utils/localDate";

/** The longest projection. */
export const MAX_PROJECT_DAYS = 60;
/** `projectDays` of a calendar projection when nothing says otherwise. */
export const DEFAULT_CALENDAR_PROJECT_DAYS = 14;
/** Dates named in a warning; the rest are counted. */
const NAMED_DATES = 10;

/** What a projected day's load is: from the calendar, from `plannedLoads`, or none known. */
export type LoadSource = "calendar" | "plannedLoads" | "rest";

export interface ProjectedDay extends FitnessTrendDay {
  load_source: LoadSource;
}

/**
 * `projectDays` when the caller gives none: out to the latest `plannedLoads`
 * date, at most {@link MAX_PROJECT_DAYS}; without one after today, `fallback`.
 */
export function resolveProjectDays(
  projectDays: number | undefined,
  plannedLoads: PlannedLoad[] | undefined,
  today: string,
  fallback: number,
): number {
  if (projectDays !== undefined) return projectDays;
  const last = (plannedLoads ?? [])
    .map((p) => p.date)
    .sort()
    .at(-1);
  if (last === undefined || last <= today) return fallback;
  return Math.min(daysBetween(today, last), MAX_PROJECT_DAYS);
}

const entries = (count: number) =>
  `${count} ${count === 1 ? "entry" : "entries"}`;

const plannedLoadsAre = (count: number) =>
  count === 1 ? "1 planned load is" : `${count} planned loads are`;

/** Warns about `plannedLoads` entries outside the projection. */
export function plannedLoadWarnings(
  plannedLoads: PlannedLoad[] | undefined,
  today: string,
  projectDays: number,
): CardNote[] {
  const warnings: CardNote[] = [];
  const stale = (plannedLoads ?? []).filter((p) => p.date <= today);
  if (stale.length > 0) {
    warnings.push({
      text: `plannedLoads has ${entries(stale.length)} on or before today (${today}); only dates after today count toward the projection.`,
      card: `${plannedLoadsAre(stale.length)} not after today, so the projection leaves ${stale.length === 1 ? "it" : "them"} out.`,
    });
  }
  const lastProjected = addDays(today, projectDays);
  const beyond = (plannedLoads ?? []).filter((p) => p.date > lastProjected);
  if (beyond.length > 0) {
    warnings.push({
      text: `plannedLoads has ${entries(beyond.length)} beyond the ${projectDays}-day projection (after ${lastProjected}); they will not be applied.`,
      card: `${plannedLoadsAre(beyond.length)} after ${formatShortDate(lastProjected)}, where the projection ends, and not used.`,
    });
  }
  return warnings;
}

/**
 * Says for each projected day where its load came from. A day after the last
 * `plannedLoads` entry has no known load, so it is rest, as is every day of a
 * projection with none.
 */
export function withLoadSource(
  projection: FitnessTrendDay[],
  plannedLoads: PlannedLoad[],
  today: string,
): ProjectedDay[] {
  const last =
    plannedLoads
      .map((p) => p.date)
      .sort()
      .at(-1) ?? "";
  return projection.map((day) => ({
    ...day,
    load_source: day.date > today && day.date <= last ? "plannedLoads" : "rest",
  }));
}

/** Names the entries on days that the calendar covers, if any. */
export function coveredLoadsWarnings(ignored: PlannedLoad[]): CardNote[] {
  if (ignored.length === 0) return [];
  const dates = [...new Set(ignored.map((p) => p.date))].sort();
  const more = dates.length - NAMED_DATES;
  const named = `${dates.slice(0, NAMED_DATES).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  return [
    {
      text: `plannedLoads has ${entries(ignored.length)} on days that the calendar plan covers (${named}); the calendar is used there, so ${ignored.length === 1 ? "it is" : "they are"} ignored.`,
      card: cardDates(
        `${plannedLoadsAre(ignored.length)} on days that the calendar plan covers (${named}); the calendar is used there.`,
      ),
    },
  ];
}

/** The projection's {@link LoadSource}s as date ranges: a label on every day is 1.5 KB more. */
export function projectionParts(
  projection: ProjectedDay[],
): { source: LoadSource; from: string; to: string }[] {
  const parts: { source: LoadSource; from: string; to: string }[] = [];
  for (const { date, load_source: source } of projection) {
    const last = parts.at(-1);
    if (last?.source === source) last.to = date;
    else parts.push({ source, from: date, to: date });
  }
  return parts;
}

export interface ContinuedProjection {
  projection: ProjectedDay[];
  tsbPositiveDate: string | null;
  /**
   * Last day read from the calendar; the days after it follow
   * `plannedLoads`. Null when the calendar covers none of the projection.
   */
  handover: string | null;
  warnings: CardNote[];
}

/**
 * The calendar's own days up to `planEnd`, then the CTL/ATL recurrence over
 * the given loads. The calendar part is intervals.icu's rows as read, so it
 * is equal to a projection without `plannedLoads`; the later part starts from
 * the unrounded values of its last row. A load the calendar holds after
 * `planEnd` (a race weeks later) stays, and wins over an entry for that day.
 */
export function continueWithPlannedLoads(input: {
  today: string;
  lastProjected: string;
  /** intervals.icu's rows after today, oldest first. */
  calendar: FitnessTrendDay[];
  /** Unrounded CTL/ATL of those rows, by date. */
  calendarSeeds: Map<string, { ctl: number; atl: number }>;
  /** The last planned day (`CalendarPlanEnd.date`), or null for none. */
  planEnd: string | null;
  /** False when the planned workouts could not be read: `planEnd` is then only the last day with a load. */
  certain: boolean;
  /** Entries inside the projection only. */
  plannedLoads: PlannedLoad[];
  /** Projects given loads from today, when the calendar covers no day. */
  projectFromToday: (loads: PlannedLoad[]) => {
    projection: FitnessTrendDay[];
    tsbPositiveDate: string | null;
  };
}): ContinuedProjection {
  const { today, lastProjected, planEnd, plannedLoads } = input;
  const calendarPart = input.calendar.filter(
    (day) => planEnd !== null && day.date <= planEnd,
  );
  const handover = calendarPart.at(-1)?.date ?? null;
  const later = input.calendar.filter(
    (day) => day.load > 0 && (handover === null || day.date > handover),
  );
  const calendarDates = new Set(later.map((day) => day.date));
  const [ignored, used] = [true, false].map((covered) =>
    plannedLoads.filter(
      (p) =>
        ((handover !== null && p.date <= handover) ||
          calendarDates.has(p.date)) === covered,
    ),
  ) as [PlannedLoad[], PlannedLoad[]];
  const loads = [
    ...used,
    ...later.map((day) => ({ date: day.date, load: day.load })),
  ];

  let rest: { projection: FitnessTrendDay[]; tsbPositiveDate: string | null };
  if (handover === null) {
    rest = input.projectFromToday(loads);
  } else {
    const start = addDays(handover, 1);
    const projected = projectLoads(
      input.calendarSeeds.get(handover)!,
      start,
      resolvePlannedLoads(start, daysBetween(handover, lastProjected), loads),
    );
    rest = {
      projection: projected.days,
      tsbPositiveDate: projected.tsbPositiveDate,
    };
  }

  const warnings = coveredLoadsWarnings(ignored);
  const from = handover === null ? "" : "after it ";
  const plan =
    handover === null
      ? input.certain
        ? "The intervals.icu calendar has no planned workouts at the start of the projection."
        : `No projected day${later[0] ? ` before ${later[0].date}` : ""} has a load on the calendar.`
      : input.certain
        ? `The intervals.icu calendar has planned workouts up to ${handover}.`
        : later[0]
          ? `The calendar has loads up to ${handover}, then none until ${later[0].date}.`
          : `The last day with a load on the calendar is ${handover}.`;
  const estimate = `${plan} The days ${from}to ${lastProjected} are an estimate`;
  const except =
    later.length > 0
      ? `, except for the calendar's own load on ${later.map((day) => day.date).join(", ")}`
      : "";
  warnings.push({
    text: `${estimate}: they follow plannedLoads, each read as running load, and a day with no entry is rest${except}.`,
    card: cardDates(
      `${estimate} from the planned loads, and a day with none is rest${except}.`,
    ),
  });

  return {
    projection: [
      ...calendarPart.map((day) => ({
        ...day,
        load_source: "calendar" as const,
      })),
      ...withLoadSource(rest.projection, used, handover ?? today).map((day) =>
        calendarDates.has(day.date)
          ? { ...day, load_source: "calendar" as const }
          : day,
      ),
    ],
    tsbPositiveDate:
      calendarPart.find((day) => day.tsb >= 0)?.date ?? rest.tsbPositiveDate,
    handover,
    warnings,
  };
}
