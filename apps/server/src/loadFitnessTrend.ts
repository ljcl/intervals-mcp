/**
 * Shared fetch + solve for the CTL/ATL/TSB fitness trend, whole-body or
 * run-only. `get-fitness-trend` (the text tool) and the fitness-trend MCP
 * App's data handler (`view-fitness-trend`/`get-fitness-trend-data` in
 * `server.ts`) both build the series through this one function, so the two
 * surfaces can never disagree for the same inputs (see AGENTS.md's "derived
 * numbers have exactly one home").
 *
 * Whole-body reads CTL/ATL straight off intervals.icu's own wellness record
 * (`loadWellnessFitnessSeries`), never recomputed. Run-only has no per-sport
 * CTL/ATL from intervals.icu, so it is computed locally from Run/TrailRun/
 * VirtualRun training load (`buildRunOnlyFitnessTrend`), zero-seeded well
 * before the window so the 42-day CTL average has settled.
 */

import { type CardNotice, formatShortDate } from "@intervals-mcp/data";
import {
  CALENDAR_UNREAD_NOTE,
  type CalendarPlanEnd,
  calendarPlanEndNote,
  daysWithoutLoadNote,
  isPastPlan,
  loadCalendarPlanCoverage,
} from "./calendarPlan";
import {
  type CardNote,
  cardDates,
  cardNotes,
  sameNote,
  textNotes,
} from "./cardText";
import {
  ATL_TIME_CONSTANT_DAYS,
  buildRunOnlyFitnessTrend,
  CTL_TIME_CONSTANT_DAYS,
  computeFlags,
  ctlDelta,
  type FitnessTrendDay,
  type FormDisplay,
  type PlannedLoad,
  projectFromWellness,
  RECENT_LOAD_DAYS,
  RUN_ONLY_RUNWAY_DAYS,
  RUN_TYPES,
  TAPER_IGNORES_LOADS,
  type TaperPlan,
  TREND_LOOKBACK_DAYS,
  type TrendBand,
  trendBands,
  tsbDelta,
} from "./fitnessTrend";
import { loadWellnessFitnessSeries } from "./fitnessTrendWellness";
import { plural } from "./formatters";
import { loadFormDisplay } from "./formDisplay";
import { type IntervalsActivity, listActivities } from "./intervalsClient";
import {
  continueWithPlannedLoads,
  coveredLoadsWarnings,
  type LoadSource,
  type ProjectedDay,
  plannedLoadWarnings,
  withLoadSource,
} from "./plannedLoads";
import { NO_PROGRESS, type ReportProgress } from "./progress";
import {
  missingLoadCardNotes,
  missingLoadWarnings,
  typesWithLoad,
} from "./trainingLoad";
import { addDays, type WindowEnd } from "./utils/localDate";

/** Beyond this the solved plan is a training block, not a taper. */
const LONG_PLAN_DAYS = 28;

const localDay = (isoDateTime: string) => isoDateTime.split("T")[0]!;

export interface LoadFitnessTrendOptions {
  /** Days to look back and display, counted back from `end.endDate`. */
  days: number;
  /** The window's last day and whether it is today, from `resolveWindowEnd`. */
  end: WindowEnd;
  /**
   * Compute CTL/ATL/TSB from run load only instead of intervals.icu's
   * whole-body wellness CTL/ATL. Default false.
   */
  runOnly?: boolean;
  /**
   * Project this many days past today (zero load unless plannedLoads says
   * otherwise). Ignored for a past window.
   */
  projectDays?: number;
  /** Planned future load to project with instead of rest. Ignored for a past window. */
  plannedLoads?: PlannedLoad[];
  /**
   * Project from the planned workouts on the intervals.icu calendar: its own
   * future wellness rows over `projectDays`, instead of rest. `plannedLoads`
   * then carry on after the last planned day (#618). Whole-body, window
   * ending today only; otherwise ignored with a warning.
   */
  calendarPlan?: boolean;
  /** Solve a load taper landing on a target TSB. Ignored for a past window. */
  taper?: { targetDate: string; targetTsb: number };
}

export interface FitnessTrendLoadResult {
  /** The window's last day: today, or newest. */
  endDate: string;
  /** False for a past window (newest before today): no projection or taper. */
  endsToday: boolean;
  windowStart: string;
  /** Where `current` CTL/ATL came from. */
  source: "intervals.icu" | "computed";
  /** Displayed daily series, oldest first, trimmed to `days`. */
  series: FitnessTrendDay[];
  current: FitnessTrendDay | null;
  projection: ProjectedDay[];
  /**
   * `endDate` when form is positive today, else the first projected day it
   * turns positive. On a calendar projection only a day the plan reaches
   * counts: a later one is in `restPositiveDate`.
   */
  tsbPositiveDate: string | null;
  /** Which part of the projection `tsbPositiveDate` is in; null for the window's last day or no date. */
  tsbPositiveSource: LoadSource | null;
  /**
   * Last day of the calendar part when `plannedLoads` carry on after it
   * (#618); else null.
   */
  plannedLoadsAfter: string | null;
  /** False when the calendar read failed and that day is only the last one with a load. */
  plannedLoadsAfterCertain: boolean;
  /**
   * Where the calendar plan ends, when the projection runs past it as rest
   * (#579). Null when `plannedLoads` cover the later days.
   */
  calendarPlanEnd: CalendarPlanEnd | null;
  /** First day form turns positive after the plan's end, so only by resting. */
  restPositiveDate: string | null;
  /** Where `projection` came from: "intervals.icu calendar", else null (rest or plannedLoads). */
  projectionSource: string | null;
  taper: TaperPlan | null;
  /** Date `current` is known for; can trail `endDate` when wellness lags. */
  asOf: string | null;
  activityTypesIncluded: string[];
  activitiesIncluded: number;
  activitiesMissingLoad: number;
  warnings: string[];
  /** The same facts for the card: those of this call, and the standing ones. */
  notices: CardNotice[];
  about: string[];
  bands: TrendBand[];
  flags: string[];
  /** CTL/TSB change over the 7 days to the series' last day; null without that prior day. */
  ctl7dDelta: number | null;
  tsb7dDelta: number | null;
  /**
   * How the athlete's intervals.icu shows form (`icu_form_as_percent`). On
   * `percent`, the deep-fatigue and fresh bands and flags use the percent
   * limits (#512).
   */
  formDisplay: FormDisplay;
}

/**
 * The part of the projection a positive form comes from. After the calendar
 * part a synced load can still be on the day, but the form there follows from
 * `plannedLoads`.
 */
function tsbSource(
  projection: ProjectedDay[],
  date: string | null,
  endDate: string,
  /** Last day of the calendar part; null when the projection has none. */
  calendarTo: string | null,
): LoadSource | null {
  // Unsynced days up to today are in the projection too, but today is no part of it.
  if (!date || date === endDate) return null;
  const source = projection.find((day) => day.date === date)?.load_source;
  if (!source) return null;
  return source === "calendar" && (calendarTo === null || date > calendarTo)
    ? "plannedLoads"
    : source;
}

/**
 * What the three lines are, for a reader who does not know the terms. The
 * whole-body ones are intervals.icu's own, on the days the athlete set there.
 */
const fitnessAbout = (formDisplay: FormDisplay, runOnly: boolean): string =>
  `Fitness is an average of your daily load over about ${CTL_TIME_CONSTANT_DAYS} days, and fatigue the same over ${ATL_TIME_CONSTANT_DAYS}${runOnly ? "" : ", unless you set other days in intervals.icu"}. Form is fitness minus fatigue${formDisplay === "percent" ? ", as a percentage of fitness" : ""}.`;

/** The one line for a taper card that was given loads. */
const taperIgnoresLoads = (text: string): CardNote => ({
  text,
  card: "The planned loads are not used, because this is a taper plan.",
});

/** Why the lines have gaps, and the days up to today that have no data yet. */
function gapCardNote({
  gaps,
  days,
  unsyncedFrom,
  endDate,
  projectedAsRest,
}: {
  gaps: number;
  days: number;
  unsyncedFrom: string | null;
  endDate: string;
  projectedAsRest: boolean;
}): string {
  const missing = `${gaps} of ${plural(days, "day")} ${gaps === 1 ? "has" : "have"} no fitness or fatigue, so the lines have a gap there.`;
  if (unsyncedFrom === null) return missing;
  const one = unsyncedFrom === endDate;
  const span = one ? endDate : `${unsyncedFrom} to ${endDate}`;
  return `${missing} ${cardDates(span)} ${one ? "has" : "have"} not synced yet${projectedAsRest ? ` and ${one ? "counts" : "count"} as rest` : ""}.`;
}

/**
 * Fetches and solves the CTL/ATL/TSB trend for one scope (whole-body or
 * run-only). Both `get-fitness-trend` and the fitness-trend MCP App's data
 * handler call this and format its result their own way (text vs. camelCase
 * JSON); neither re-derives any of it. The window ends on `end.endDate`
 * (today, or `newest`); a past window has no projection and no taper, and
 * its first warning says so.
 */
export async function loadFitnessTrend(
  apiKey: string,
  options: LoadFitnessTrendOptions,
  progress: ReportProgress = NO_PROGRESS,
): Promise<FitnessTrendLoadResult> {
  const { days, runOnly = false } = options;
  const { endDate, today, endsToday } = options.end;
  // A past window projects and solves nothing: the inputs for them are
  // dropped here, the one home for that rule (#80).
  const projectDays = endsToday ? (options.projectDays ?? 0) : 0;
  let plannedLoads = endsToday ? options.plannedLoads : undefined;
  const taper = endsToday ? options.taper : undefined;
  const windowStart = addDays(endDate, -(days - 1));
  const missingLoad = (activities: IntervalsActivity[]): CardNote[] => [
    ...missingLoadWarnings(activities, { runOnly, windowStart }).map(
      (text) => ({ text, card: null }),
    ),
    ...missingLoadCardNotes(activities, { windowStart }),
  ];
  const formDisplay: FormDisplay = await loadFormDisplay(apiKey);

  // Calendar projection is whole-body and forward only; say so when it is not.
  const calendarPlan = !!options.calendarPlan && !runOnly && endsToday;
  let projectionSource: string | null = null;
  let calendarPlanEnd: CalendarPlanEnd | null = null;
  let restPositiveDate: string | null = null;
  let plannedLoadsAfter: string | null = null;
  let plannedLoadsAfterCertain = true;
  let labelled: ProjectedDay[] | null = null;
  const lastProjected = addDays(endDate, projectDays);
  const usableLoads = (plannedLoads ?? []).filter(
    (p) => p.date > endDate && p.date <= lastProjected,
  );

  let source: "intervals.icu" | "computed";
  let displaySeries: FitnessTrendDay[];
  // Prior days for the 7-day CTL change and the ramp bands only.
  let lookback: FitnessTrendDay[];
  let current: FitnessTrendDay | null;
  let projection: FitnessTrendDay[];
  let tsbPositiveDate: string | null;
  let taperPlan: TaperPlan | null;
  let activityTypesIncluded: string[];
  let activitiesIncluded: number;
  let activitiesMissingLoad: number;
  const notes: CardNote[] = endsToday
    ? plannedLoadWarnings(plannedLoads, endDate, projectDays).map((note) =>
        // A taper card draws no projection for them to be outside of.
        taper ? { ...note, card: null } : note,
      )
    : [
        {
          text: `This window ends on ${endDate}, before today (${today}). It is a past block: CTL/ATL/TSB are as of its last day with data, and there is no projection or taper plan.`,
          card: `This window ends on ${formatShortDate(endDate)}, before today, so it has no projection.`,
        },
      ];
  notes.push({
    text: null,
    card: fitnessAbout(formDisplay, runOnly),
    standing: true,
  });

  if (options.calendarPlan && !calendarPlan) {
    const loads = runOnly && endsToday && !taper && usableLoads.length > 0;
    // Only a projection has days that count as rest: a taper has its own loads.
    const rest =
      projectDays > 0 && !taper
        ? `, so days ahead ${loads ? "without a planned load " : ""}count as rest`
        : "";
    notes.push({
      text: `calendarPlan is ignored: ${runOnly ? "run-only CTL/ATL are computed locally, with no intervals.icu projection" : "a window that ends before today has no projection"}.${loads ? " Days without a plannedLoads entry count as rest, also where the calendar has workouts." : ""}`,
      // A past window has said already that it has no projection.
      card: endsToday
        ? `The calendar plan is not used for runs only${rest}.`
        : null,
    });
  } else if (calendarPlan && projectDays === 0) {
    notes.push({
      text: "calendarPlan needs projectDays above 0 to read the plan; no projection was made.",
      card: "The calendar plan is not used, because no days ahead were asked for.",
    });
  }
  if (calendarPlan) plannedLoads = undefined;

  if (runOnly) {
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
    const runActivities = activities.filter((a) =>
      RUN_TYPES.includes(a.type ?? ""),
    );

    const trend = buildRunOnlyFitnessTrend(runActivities, {
      endDate,
      days,
      fitnessOptions: {
        projectDays,
        plannedLoads,
        taper,
      },
    });

    // The runway settles CTL; trim the display (and the bands/flags read
    // off it) back to the requested window.
    displaySeries = trend.days.slice(-days);
    lookback = trend.days.slice(-(days + TREND_LOOKBACK_DAYS), -days);
    current = trend.current;
    projection = trend.projection;
    tsbPositiveDate = trend.tsbPositiveDate;
    taperPlan = trend.taper;
    if (taper && plannedLoads?.length)
      notes.push(taperIgnoresLoads(TAPER_IGNORES_LOADS));

    source = "computed";
    activityTypesIncluded = [...RUN_TYPES];
    const inWindow = runActivities.filter((a) => {
      const date = localDay(a.start_date_local);
      return date >= windowStart && date <= endDate;
    });
    activitiesIncluded = inWindow.length;
    activitiesMissingLoad = inWindow.filter(
      (a) => a.icu_training_load == null,
    ).length;

    notes.push({
      text:
        `Run-only CTL/ATL is computed locally from Run/TrailRun/VirtualRun ` +
        `training load, zero-seeded ${RUN_ONLY_RUNWAY_DAYS} days before ` +
        `the window (from ${runwayStart}) so the 42-day CTL average has ` +
        `settled by ${windowStart}; it will not exactly match intervals.icu's ` +
        `own (whole-body) fitness page.`,
      card: "These numbers are computed here from the load of runs only. The fitness page of intervals.icu counts every sport, so it shows other values.",
      standing: true,
    });
    notes.push(...missingLoad(runActivities));
  } else {
    progress(`Fetching wellness ${windowStart} to ${endDate}…`, {
      important: true,
    });
    const {
      series,
      seed,
      asOfDate,
      gapDates,
      lookback: wellnessLookback,
      planned,
      plannedSeeds,
    } = await loadWellnessFitnessSeries(
      apiKey,
      { oldest: windowStart, newest: endDate },
      {
        futureDays: calendarPlan ? projectDays : 0,
        lookbackDays: taper
          ? Math.max(TREND_LOOKBACK_DAYS, RECENT_LOAD_DAYS)
          : TREND_LOOKBACK_DAYS,
      },
    );

    displaySeries = series;
    lookback = wellnessLookback;
    current = series.at(-1) ?? null;

    // Days between the most recent day with recorded CTL/ATL and today:
    // wellness that has not synced yet, not a zero-load day. Always the
    // trailing slice of `gapDates` below, so it is folded into that one
    // warning rather than reported a second time. A past window has nothing
    // to sync or project (a trailing gap there is only a gap), so no seed.
    const projected = projectFromWellness(
      {
        series,
        seed: endsToday ? seed : null,
        asOfDate,
        endDate,
        lookback: wellnessLookback,
      },
      { projectDays, plannedLoads, taper },
    );
    projection = projected.projection;
    tsbPositiveDate = projected.tsbPositiveDate;
    if (calendarPlan && projectDays > 0) {
      // intervals.icu's rows are read as given, never rerun through
      // projectLoads: its ctlLoad and atlLoad differ, and that feeds one
      // load into both. Not solved with a taper, which stays rest-based.
      projectionSource = "intervals.icu calendar";
      projection = planned;
      tsbPositiveDate =
        current?.date === endDate && current.tsb >= 0
          ? endDate
          : (planned.find((day) => day.tsb >= 0)?.date ?? null);
      progress("Reading the planned workouts…");
      const coverage = await loadCalendarPlanCoverage(apiKey, planned, endDate);
      const planEnd = coverage.end;
      const covered = planEnd
        ? (planEnd.date ?? endDate)
        : (planned.at(-1)?.date ?? endDate);
      // The calendar's own load wins on its day, so an entry there is not used.
      const calendarLoads = new Set(
        planned.filter((day) => day.load > 0).map((day) => day.date),
      );
      const isIgnored = (p: PlannedLoad) =>
        p.date <= covered || calendarLoads.has(p.date);
      // The calendar part has its own seed; without it, today's is needed.
      if (
        (seed || covered > endDate) &&
        !usableLoads.every((p) => isIgnored(p))
      ) {
        const continued = continueWithPlannedLoads({
          today: endDate,
          lastProjected,
          calendar: planned,
          calendarSeeds: plannedSeeds,
          planEnd: covered > endDate ? covered : null,
          certain: coverage.read,
          plannedLoads: usableLoads,
          projectFromToday: (loads) =>
            projectFromWellness(
              { series, seed, asOfDate, endDate },
              { projectDays, plannedLoads: loads },
            ),
        });
        labelled = continued.projection;
        projection = labelled;
        if (tsbPositiveDate !== endDate)
          tsbPositiveDate = continued.tsbPositiveDate;
        plannedLoadsAfter = continued.handover;
        plannedLoadsAfterCertain = coverage.read;
        // Nothing followed the calendar: this is a plannedLoads projection.
        if (plannedLoadsAfter === null) projectionSource = null;
        if (!coverage.read) notes.push(sameNote(CALENDAR_UNREAD_NOTE, true));
        notes.push(...continued.warnings);
      } else if (planEnd) {
        calendarPlanEnd = planEnd;
        // The rows go on after the last planned day, but as rest: a date
        // there is not where the plan leads.
        if (tsbPositiveDate && tsbPositiveDate > (planEnd.date ?? endDate)) {
          restPositiveDate = tsbPositiveDate;
          tsbPositiveDate = null;
        }
        notes.push(
          sameNote(
            calendarPlanEndNote(
              planEnd,
              planned.at(-1)!.date,
              restPositiveDate,
            ),
          ),
        );
      } else if (!coverage.read) {
        notes.push(sameNote(CALENDAR_UNREAD_NOTE, true));
      }
      if (!labelled) {
        notes.push(...coveredLoadsWarnings(usableLoads.filter(isIgnored)));
        // Without a CTL/ATL to start from, the other entries are lost too.
        if (!usableLoads.every(isIgnored)) {
          notes.push({
            text: "plannedLoads could not be applied: the window has no recorded CTL/ATL to start from. Use a larger days value.",
            card: "The planned loads are not used: this window has no fitness or fatigue to start from.",
          });
        }
      }
      // A race with no load on the calendar can have one in plannedLoads.
      const loaded = new Set(
        projection.filter((day) => day.load > 0).map((day) => day.date),
      );
      const noLoad = daysWithoutLoadNote(
        coverage.daysWithoutLoad.filter((date) => !loaded.has(date)),
      );
      if (noLoad) notes.push(sameNote(noLoad, true));
      if (!labelled && planned.length < projectDays) {
        notes.push(
          sameNote(
            `intervals.icu returned ${planned.length} of ${projectDays} projected days; dates it has no row for are left out.`,
            true,
          ),
        );
      }
    }
    taperPlan = projected.taper;
    // Its one warning: a taper is solved, so the loads are not read.
    notes.push(...projected.warnings.map(taperIgnoresLoads));
    const unsyncedDays = projected.unsyncedDays;

    if (!seed || !asOfDate) {
      // A calendar projection needs no wellness up to today.
      if (taper || (projectDays > 0 && projection.length === 0)) {
        notes.push({
          text: "No wellness CTL/ATL is available in the window, so there is nothing to project or solve a taper from.",
          // The card has no chart then, and says why.
          card: null,
        });
      }
    }

    source = "intervals.icu";
    if (gapDates.length > 0) {
      const many = gapDates.length !== 1;
      const willProject = projectDays > 0 && !taper;
      // A calendar projection is intervals.icu's own rows, with no rest catch-up.
      const projectionBasis = projectionSource
        ? `; the projection is intervals.icu's own, from its calendar plan${plannedLoadsAfter ? `, up to ${plannedLoadsAfter}` : ""}`
        : `; the projection assumes rest for ${unsyncedDays === 1 ? "it" : "them"} before continuing forward`;
      const trailingClause =
        unsyncedDays > 0
          ? ` The most recent ${unsyncedDays} ${unsyncedDays === 1 ? "day" : "days"} ` +
            `(${addDays(asOfDate!, 1)} to ${endDate}) ${unsyncedDays === 1 ? "has" : "have"} not ` +
            `synced yet${willProject ? projectionBasis : ""}.`
          : "";
      notes.push({
        text:
          `${gapDates.length} of ${days} day${many ? "s" : ""} in the window ` +
          `have no wellness CTL/ATL recorded; ${many ? "those are gaps" : "that is a gap"}, ` +
          `not zero load, and ${many ? "are" : "is"} left out of the series.` +
          trailingClause,
        // With no day at all the card has no lines, and says why.
        card:
          series.length === 0
            ? null
            : gapCardNote({
                gaps: gapDates.length,
                days,
                unsyncedFrom: unsyncedDays > 0 ? addDays(asOfDate!, 1) : null,
                endDate,
                projectedAsRest: willProject && !projectionSource,
              }),
        // A gap in the past is a fact; a missing today makes the numbers old.
        care: unsyncedDays > 0,
      });
    }

    progress(`Listing activities ${windowStart} to ${endDate}…`);
    const activities = await listActivities(
      apiKey,
      { oldest: windowStart, newest: endDate },
      progress,
    );
    activityTypesIncluded = typesWithLoad(activities);
    activitiesIncluded = activities.length;
    activitiesMissingLoad = activities.filter(
      (a) => a.icu_training_load == null,
    ).length;

    notes.push({
      text:
        "Some activity types (e.g. strength/weight training) may count " +
        "toward fatigue (ATL) only, not fitness (CTL), depending on this " +
        "athlete's intervals.icu settings.",
      card: "Load counts every sport. Some, such as strength training, can count toward fatigue only; your intervals.icu settings decide that.",
      standing: true,
    });
    notes.push(...missingLoad(activities));
  }

  if (activitiesIncluded === 0) {
    notes.push({
      text: runOnly
        ? "No matching run activities in the window."
        : "No activities in the window.",
      card: `No ${runOnly ? "runs" : "activities"} in this window.`,
    });
  }
  if (taperPlan && taperPlan.days.length > LONG_PLAN_DAYS) {
    notes.push({
      text: `${taperPlan.days.length} days is a training block rather than a taper; the plan still steps down each week, so treat its early weeks as maintenance load.`,
      card: `This plan is ${taperPlan.days.length} days long, so it is a training block rather than a taper.`,
    });
  }

  labelled ??= projectionSource
    ? projection.map((day) => ({
        ...day,
        load_source:
          calendarPlanEnd && isPastPlan(calendarPlanEnd, endDate, day.date)
            ? ("rest" as const)
            : ("calendar" as const),
      }))
    : withLoadSource(projection, usableLoads, endDate);

  const bandOptions = { endsToday, endDate, lookback, formDisplay };
  return {
    endDate,
    endsToday,
    windowStart,
    source,
    series: displaySeries,
    current,
    projection: labelled,
    tsbPositiveDate,
    tsbPositiveSource: tsbSource(
      labelled,
      tsbPositiveDate,
      endDate,
      projectionSource
        ? (plannedLoadsAfter ?? labelled.at(-1)?.date ?? null)
        : null,
    ),
    plannedLoadsAfter,
    plannedLoadsAfterCertain,
    calendarPlanEnd,
    restPositiveDate,
    projectionSource,
    taper: taperPlan,
    asOf: current?.date ?? null,
    activityTypesIncluded,
    activitiesIncluded,
    activitiesMissingLoad,
    warnings: textNotes(notes),
    ...cardNotes(notes),
    bands: trendBands(displaySeries, bandOptions),
    flags: computeFlags(displaySeries, bandOptions),
    ctl7dDelta: ctlDelta(displaySeries, 7, lookback),
    tsb7dDelta: tsbDelta(displaySeries, 7, lookback),
    formDisplay,
  };
}
