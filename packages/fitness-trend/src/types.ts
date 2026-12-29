import { type CardNotice, type CardTakeaway } from "@intervals-mcp/data";

/** One day of the performance-management chart. */
export interface TrendDay {
  /** ISO date, YYYY-MM-DD. */
  date: string;
  /** Training load recorded (or planned) that day; intervals.icu units, unitless. */
  load: number;
  /** Chronic training load — "fitness". */
  ctl: number;
  /** Acute training load — "fatigue". */
  atl: number;
  /** Training stress balance — "form", CTL − ATL. */
  tsb: number;
  /**
   * Form as a percentage of fitness, when `formUnit` is "percent". Null on a
   * day with no fitness.
   */
  formPercent?: number | null;
}

/** A dated stretch of the series the server thinks is worth annotating. */
export interface TrendBand {
  kind: "deep-fatigue" | "fresh" | "steep-ramp";
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
}

/** One week of the solved taper plan. */
export interface TaperWeek {
  week: number;
  startDate: string;
  endDate: string;
  days: number;
  dailyLoad: number;
  weekLoad: number;
  /** Percentage of the athlete's trailing 28-day average, when there is one. */
  pctOfRecent: number | null;
}

/** Load plan landing on a target form, solved server-side. */
export interface TaperPlan {
  targetDate: string;
  targetTsb: number;
  /** Form the plan lands on — equals targetTsb unless it had to be clamped. */
  achievedTsb: number;
  feasible: boolean;
  note: string | null;
  weeks: TaperWeek[];
  days: TrendDay[];
  totalLoad: number;
  recentDailyLoad: number;
}

/** What the host called `view-fitness-trend` with; every argument is optional. */
export interface FitnessTrendToolArgs {
  days?: number;
  runOnly?: boolean;
  newest?: string;
  projectDays?: number;
  /** Project from the plan on the intervals.icu calendar instead of rest. */
  calendarPlan?: boolean;
  /** The athlete's own future loads; after the calendar plan when both are set. */
  plannedLoads?: PlannedLoad[];
  targetDate?: string;
  targetTsb?: number;
}

export interface PlannedLoad {
  date: string;
  load: number;
}

/**
 * Args shared by both the whole-body and run-only scopes; `runOnly` is
 * layered on per fetch by whichever scope is being requested.
 */
export interface FitnessTrendBaseArgs {
  days: number;
  /** The window's last day, for a past block; omitted, the window ends today. */
  newest?: string;
  /** Omitted with `plannedLoads`: the server then runs to their latest date. */
  projectDays?: number;
  calendarPlan?: boolean;
  plannedLoads?: PlannedLoad[];
  targetDate?: string;
  targetTsb?: number;
}

/** Where the calendar plan ends, when the projection runs past it. */
export interface CalendarPlanEnd {
  /** Last planned day in the projection; null when none of it is planned. */
  date: string | null;
  /** False when the calendar could not be read: `date` is the last day with a load. */
  certain: boolean;
  /**
   * The next planned day after a gap too long to be rest, inside the
   * projection or past it. Absent in older payloads.
   */
  nextDate?: string | null;
  /** Later empty stretches in the projection. Absent in older payloads. */
  laterRest?: { after: string; until: string | null }[];
}

/** Where a projected day's load is from; absent in older payloads. */
export type LoadSource = "calendar" | "plannedLoads" | "rest";

export interface ProjectedDay extends TrendDay {
  loadSource?: LoadSource;
}

/** Response from the get-fitness-trend-data tool. */
export interface FitnessTrendData {
  /** Lookback window in days. */
  days: number;
  /** Recorded days, oldest first. */
  series: TrendDay[];
  /** Past the last recorded day: zero-load decay, or the calendar plan (see `projectionSource`). */
  projection: ProjectedDay[];
  /**
   * `"intervals.icu calendar"` when `projection` is intervals.icu's own from
   * the planned workouts on the calendar; null or absent for a rest projection.
   */
  projectionSource?: string | null;
  /**
   * Set when a calendar projection runs past the last planned day: the later
   * days are rest (#579). Null or absent when the plan covers it.
   */
  calendarPlanEnd?: CalendarPlanEnd | null;
  /**
   * First day form turns positive after that end, so only by resting;
   * `tsbPositiveDate` is then null.
   */
  restPositiveDate?: string | null;
  /**
   * Last day of the calendar plan when `plannedLoads` carry on after it
   * (#618). Null or absent otherwise.
   */
  plannedLoadsAfter?: string | null;
  /** The part of the projection `tsbPositiveDate` is in. Absent in older payloads. */
  tsbPositiveSource?: LoadSource | null;
  /** Solved taper, when the caller named a target date. */
  taper: TaperPlan | null;
  current: TrendDay | null;
  /**
   * `endDate` when form is already positive today, else the first projected
   * date it returns positive, if it does.
   */
  tsbPositiveDate: string | null;
  /** The window's last day: today in the server's time zone, or newest. */
  endDate?: string;
  /**
   * False for a past window (newest before today): no projection or taper.
   * Optional since older payloads never carried it.
   */
  endsToday?: boolean;
  /**
   * CTL change over the 7 calendar days to the last series day, computed
   * server-side by date (the text tool's `ctl_7d_delta`); null when the day
   * 7 before is missing. Optional since older payloads never carried it.
   */
  ctl7dDelta?: number | null;
  bands: TrendBand[];
  /**
   * How the athlete's intervals.icu shows form. The bands use the limits of
   * the same scale. Absent in older payloads: points.
   */
  formUnit?: "points" | "percent";
  /** The card's answer in one sentence. Absent in older payloads. */
  takeaway?: CardTakeaway;
  /** What changes how the card reads today. Absent in older payloads. */
  notices?: CardNotice[];
  /** What is true of these numbers on every call. Absent in older payloads. */
  about?: string[];
  /** The bands that run to the window's last day — what the text tool prints. */
  flags: string[];
  activitiesIncluded: number;
  activitiesMissingLoad: number;
  /**
   * Where `current`/`series` came from: `"intervals.icu"` for the
   * whole-body wellness path, `"computed"` for run-only (locally derived).
   * Optional since older payloads never carried it.
   */
  source?: "intervals.icu" | "computed";
  /** True when this payload is the run-only (computed) scope. */
  runOnly?: boolean;
  /** Activity types `series`' load covers. */
  activityTypesIncluded?: string[];
  /** The text tool's notes, `notices` and `about` in one list. The card shows them only without `notices`. */
  warnings?: string[];
}
