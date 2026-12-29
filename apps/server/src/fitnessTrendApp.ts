/**
 * Payload mapping for the `view-fitness-trend` MCP App.
 *
 * The app renders the same CTL/ATL/TSB series, warning bands, and solved
 * taper the `get-fitness-trend` text tool prints — `fitnessTrend.ts` is the
 * only place either of them computes anything, so the chart and the prose
 * cannot drift. This module is the wire shape in between: camelCase, and
 * carrying only what the chart draws.
 */

import { type CardTakeaway, formatShortDate } from "@intervals-mcp/data";
import { type CalendarPlanEnd } from "./calendarPlan";
import { type CardText } from "./cardText";
import {
  DEEP_FATIGUE_FORM_PCT,
  DEEP_FATIGUE_TSB,
  type FitnessTrendDay,
  formState,
} from "./fitnessTrend";
import { formatSigned } from "./formatters";
import { type FitnessTrendLoadResult } from "./loadFitnessTrend";
import { type LoadSource, type ProjectedDay } from "./plannedLoads";

export interface TrendBandData {
  kind: "deep-fatigue" | "fresh" | "steep-ramp";
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
}

export interface TaperWeekData {
  week: number;
  startDate: string;
  endDate: string;
  days: number;
  dailyLoad: number;
  weekLoad: number;
  pctOfRecent: number | null;
}

/** A trend day on the app's wire: the chart plots load, CTL, ATL and form. */
export interface FitnessTrendAppDay
  extends Omit<FitnessTrendDay, "form_percent"> {
  /**
   * Form as a percentage of fitness, on the scale of the bands. Only for an
   * athlete whose intervals.icu shows form that way (#512): a year of days
   * would carry it for nothing. Null when CTL is 0.
   */
  formPercent?: number | null;
}

/** A projected day also says where its load is from (#618). */
export interface ProjectedAppDay extends FitnessTrendAppDay {
  loadSource?: LoadSource;
}

export interface TaperPlanData {
  targetDate: string;
  targetTsb: number;
  achievedTsb: number;
  feasible: boolean;
  note: string | null;
  weeks: TaperWeekData[];
  days: FitnessTrendAppDay[];
  totalLoad: number;
  recentDailyLoad: number;
}

export interface FitnessTrendAppData extends CardText {
  days: number;
  /** How the athlete's intervals.icu shows form. The bands follow it. */
  formUnit: "points" | "percent";
  series: FitnessTrendAppDay[];
  projection: ProjectedAppDay[];
  taper: TaperPlanData | null;
  current: FitnessTrendAppDay | null;
  tsbPositiveDate: string | null;
  /**
   * CTL change over the 7 calendar days to the last series day, from
   * `ctlDelta`, the same number `get-fitness-trend` prints as
   * `ctl_7d_delta`; null when the day 7 before is not in the series. The app
   * narrates this rather than deriving it from `series`.
   */
  ctl7dDelta: number | null;
  bands: TrendBandData[];
  flags: string[];
  activitiesIncluded: number;
  activitiesMissingLoad: number;
  /**
   * Date `current`/the projection seed are known for (mirrors the text
   * tool's `as_of`); optional since older consumers of this payload never
   * carried it.
   */
  asOf?: string | null;
  /**
   * The window's last day: today in the server's time zone, or `newest` for
   * a past window. A `tsbPositiveDate` equal to it means form is already
   * positive today (only a window that ends today has one). Optional for the
   * same reason as {@link FitnessTrendAppData.asOf}.
   */
  endDate?: string;
  /**
   * False for a past window (newest before today): no projection or taper.
   * Optional since older payloads never carried it.
   */
  endsToday?: boolean;
  /**
   * Where `current` CTL/ATL came from (mirrors the text tool's `source`):
   * `"intervals.icu"` for the whole-body path, `"computed"` for run-only.
   * Optional for the same reason as {@link FitnessTrendAppData.asOf}.
   */
  source?: "intervals.icu" | "computed";
  /** True when `series`/`current` are the run-only (computed) scope. */
  runOnly?: boolean;
  /** Activity types the series' load covers (whole-body: with nonzero load; run-only: the run types). */
  activityTypesIncluded?: string[];
  /** The text tool's warnings, for the model and for an app from before `notices`. */
  warnings?: string[];
  /** "intervals.icu calendar" when `projection` is intervals.icu's own from the plan, else null. */
  projectionSource?: string | null;
  /**
   * Where the calendar plan ends, when `projection` runs past it: the later
   * days are rest (#579). Null when the plan covers the projection.
   */
  calendarPlanEnd?: CalendarPlanEnd | null;
  /** First day form turns positive after that end; `tsbPositiveDate` is then null. */
  restPositiveDate?: string | null;
  /** Last day of the calendar plan when plannedLoads carry on after it (#618). */
  plannedLoadsAfter?: string | null;
  /** The part of the projection `tsbPositiveDate` is in. */
  tsbPositiveSource?: LoadSource | null;
}

/** The card's order when two bands run to the last day: what needs care first. */
const BAND_ORDER = ["deep-fatigue", "steep-ramp", "fresh"] as const;

/**
 * The card's sentence: the band that the last day is in, else the state of
 * form and the 7-day change of fitness. It says "is" only for today's
 * numbers. The flags of the text tool say the same with what to do about it,
 * which a card leaves to the chat.
 */
function fitnessTakeaway({
  current,
  series,
  bands,
  ctl7dDelta,
  formDisplay,
  endDate,
  endsToday,
}: FitnessTrendLoadResult): CardTakeaway | null {
  if (!current) return null;
  const now = endsToday && current.date === endDate;
  const day = formatShortDate(current.date);
  const lastDays = (days: number) =>
    now ? `the last ${days} days` : `the ${days} days to ${day}`;
  const percent = formDisplay === "percent" && current.form_percent !== null;
  // The state is of the number as shown, so 0% never reads as "above fitness".
  const shown = percent ? Math.round(current.form_percent!) : current.tsb;
  const form = `Form ${now ? "is" : "was"} ${formatSigned(
    shown,
  )}${percent ? "%" : ""}${now ? "" : ` on ${day}`}`;

  const currentBands = bands.filter((b) => b.end_date === current.date);
  const band = BAND_ORDER.flatMap((kind) =>
    currentBands.filter((b) => b.kind === kind),
  )[0];
  switch (band?.kind) {
    case "deep-fatigue": {
      const limit =
        formDisplay === "percent"
          ? `${DEEP_FATIGUE_FORM_PCT}% of fitness`
          : `${DEEP_FATIGUE_TSB}`;
      return {
        text: `Deep fatigue: form ${now ? "has been" : "was"} at or below ${limit} for ${lastDays(band.days)}.`,
        level: "care",
      };
    }
    case "steep-ramp":
      return {
        text: `Steep ramp: fitness rose ${ctl7dDelta} in ${lastDays(7)}.`,
        level: "care",
      };
    case "fresh":
      return {
        // The days before the window have no band: form can be fresh for longer.
        text: `${form}, fresh since ${formatShortDate(band.start_date)}${band.start_date === series[0]?.date ? " or earlier" : ""}.`,
        level: "info",
      };
  }
  const change =
    ctl7dDelta === null
      ? ""
      : ctl7dDelta === 0
        ? ` Fitness did not change in ${lastDays(7)}.`
        : ` Fitness went ${ctl7dDelta > 0 ? "up" : "down"} ${Math.abs(ctl7dDelta)} in ${lastDays(7)}.`;
  return {
    text: `${form}: ${formState(shown)}.${change}`,
    level: "info",
  };
}

/** Map a computed trend to the app's wire shape. */
export function mapFitnessTrendApp(
  trend: FitnessTrendLoadResult,
  { days, runOnly }: { days: number; runOnly: boolean },
): FitnessTrendAppData {
  const percent = trend.formDisplay === "percent";
  const appDay = ({
    form_percent,
    ...day
  }: FitnessTrendDay): FitnessTrendAppDay => ({
    ...day,
    ...(percent && { formPercent: form_percent }),
  });
  const projectedAppDay = ({
    load_source,
    ...day
  }: FitnessTrendDay & Partial<ProjectedDay>): ProjectedAppDay => ({
    ...appDay(day),
    ...(load_source ? { loadSource: load_source } : {}),
  });
  const takeaway = fitnessTakeaway(trend);
  return {
    days,
    formUnit: percent ? "percent" : "points",
    ...(takeaway && { takeaway }),
    notices: trend.notices,
    about: trend.about,
    series: trend.series.map(appDay),
    projection: trend.projection.map(projectedAppDay),
    taper: trend.taper
      ? {
          targetDate: trend.taper.target_date,
          targetTsb: trend.taper.target_tsb,
          achievedTsb: trend.taper.achieved_tsb,
          feasible: trend.taper.feasible,
          note: trend.taper.note,
          weeks: trend.taper.weeks.map((week) => ({
            week: week.week,
            startDate: week.start_date,
            endDate: week.end_date,
            days: week.days,
            dailyLoad: week.daily_load,
            weekLoad: week.week_load,
            pctOfRecent: week.pct_of_recent,
          })),
          days: trend.taper.days.map(appDay),
          totalLoad: trend.taper.total_load,
          recentDailyLoad: trend.taper.recent_daily_load,
        }
      : null,
    current: trend.current ? appDay(trend.current) : null,
    tsbPositiveDate: trend.tsbPositiveDate,
    ctl7dDelta: trend.ctl7dDelta,
    bands: trend.bands.map((band) => ({
      kind: band.kind,
      startDate: band.start_date,
      endDate: band.end_date,
      days: band.days,
      reason: band.reason,
    })),
    flags: trend.flags,
    activitiesIncluded: trend.activitiesIncluded,
    activitiesMissingLoad: trend.activitiesMissingLoad,
    asOf: trend.asOf,
    endDate: trend.endDate,
    endsToday: trend.endsToday,
    source: trend.source,
    runOnly,
    activityTypesIncluded: trend.activityTypesIncluded,
    warnings: trend.warnings,
    projectionSource: trend.projectionSource,
    calendarPlanEnd: trend.calendarPlanEnd,
    restPositiveDate: trend.restPositiveDate,
    plannedLoadsAfter: trend.plannedLoadsAfter,
    tsbPositiveSource: trend.tsbPositiveSource,
  };
}
