/**
 * Payload mapping for the `view-fitness-trend` MCP App.
 *
 * The app renders the same CTL/ATL/TSB series, warning bands, and solved
 * taper the `get-fitness-trend` text tool prints — `fitnessTrend.ts` is the
 * only place either of them computes anything, so the chart and the prose
 * cannot drift. This module is the wire shape in between: camelCase, and
 * carrying only what the chart draws.
 */

import { type CalendarPlanEnd } from "./calendarPlan";
import { type FitnessTrendDay, type FitnessTrendResult } from "./fitnessTrend";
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

/**
 * A trend day on the app's wire: the chart plots load, CTL, ATL and TSB.
 * `form_percent` stays out: the app does not read it, and a year of days
 * would carry it for nothing (the text tool has it, #512).
 */
export type FitnessTrendAppDay = Omit<FitnessTrendDay, "form_percent">;

const appDay = ({
  form_percent: _formPercent,
  ...day
}: FitnessTrendDay): FitnessTrendAppDay => day;

/** A projected day also says where its load is from (#618). */
export interface ProjectedAppDay extends FitnessTrendAppDay {
  loadSource?: LoadSource;
}

const projectedAppDay = ({
  load_source,
  ...day
}: FitnessTrendDay & Partial<ProjectedDay>): ProjectedAppDay => ({
  ...appDay(day),
  ...(load_source ? { loadSource: load_source } : {}),
});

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

export interface FitnessTrendAppData {
  days: number;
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
  /** Notes worth surfacing alongside the chart (gaps, computed-locally disclaimer, etc). */
  warnings?: string[];
  /** Where `projection` came from; see {@link FitnessTrendAppMeta.projectionSource}. */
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

export interface FitnessTrendAppMeta {
  /** Lookback window the caller asked for. */
  days: number;
  /** The window's last day; see {@link FitnessTrendAppData.endDate}. */
  endDate?: string;
  /** Defaults to true; see {@link FitnessTrendAppData.endsToday}. */
  endsToday?: boolean;
  /** The loader's 7-day CTL change, read over its lookback before the window. */
  ctl7dDelta: number | null;
  /** Count of activities within the window whose load fed the series. */
  activitiesIncluded: number;
  /** Count of activities within the window with no usable load, excluded from the series. */
  activitiesMissingLoad: number;
  /** Defaults to `"intervals.icu"`, the app's original (whole-body only) behavior. */
  source?: "intervals.icu" | "computed";
  /** Defaults to false. */
  runOnly?: boolean;
  /** Activity types the series' load covers; see {@link FitnessTrendAppData.activityTypesIncluded}. */
  activityTypesIncluded?: string[];
  /** Notes worth surfacing alongside the chart, carried through onto {@link FitnessTrendAppData.warnings}. */
  warnings?: string[];
  /** "intervals.icu calendar" when the projection is intervals.icu's own from the plan, else null. */
  projectionSource?: string | null;
  /** See {@link FitnessTrendAppData.calendarPlanEnd}. */
  calendarPlanEnd?: CalendarPlanEnd | null;
  /** See {@link FitnessTrendAppData.restPositiveDate}. */
  restPositiveDate?: string | null;
  /** See {@link FitnessTrendAppData.plannedLoadsAfter}. */
  plannedLoadsAfter?: string | null;
  /** See {@link FitnessTrendAppData.tsbPositiveSource}. */
  tsbPositiveSource?: LoadSource | null;
}

/** Map a computed trend to the app's wire shape. */
export function mapFitnessTrendApp(
  trend: FitnessTrendResult,
  meta: FitnessTrendAppMeta,
): FitnessTrendAppData {
  return {
    days: meta.days,
    series: trend.days.map(appDay),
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
    ctl7dDelta: meta.ctl7dDelta,
    bands: trend.bands.map((band) => ({
      kind: band.kind,
      startDate: band.start_date,
      endDate: band.end_date,
      days: band.days,
      reason: band.reason,
    })),
    flags: trend.flags,
    activitiesIncluded: meta.activitiesIncluded,
    activitiesMissingLoad: meta.activitiesMissingLoad,
    asOf: trend.current?.date ?? null,
    ...(meta.endDate !== undefined ? { endDate: meta.endDate } : {}),
    endsToday: meta.endsToday ?? true,
    source: meta.source ?? "intervals.icu",
    runOnly: meta.runOnly ?? false,
    activityTypesIncluded: meta.activityTypesIncluded ?? [],
    warnings: meta.warnings ?? [],
    projectionSource: meta.projectionSource ?? null,
    calendarPlanEnd: meta.calendarPlanEnd ?? null,
    restPositiveDate: meta.restPositiveDate ?? null,
    plannedLoadsAfter: meta.plannedLoadsAfter ?? null,
    tsbPositiveSource: meta.tsbPositiveSource ?? null,
  };
}
