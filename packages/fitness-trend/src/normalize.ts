import {
  formatShortDate,
  formatSignedTsb,
  isPastWindow,
  lookbackLabel,
} from "@intervals-mcp/data";
import { type SummaryStat } from "@intervals-mcp/ui";
import {
  type FitnessTrendBaseArgs,
  type FitnessTrendData,
  type FitnessTrendToolArgs,
  type LoadSource,
  type TaperPlan,
  type TrendBand,
  type TrendDay,
} from "./types";

/**
 * What the app asks `get-fitness-trend-data` for, from what the host called
 * `view-fitness-trend` with, before `runOnly` is layered on per scope.
 * `newest` must travel: the data tool ends the window today without it, so
 * dropping it would chart today's window under a past-block request. The
 * other scope's fetch spreads these, so it gets the same window. Defaults
 * match the view tool's.
 */
export function buildBaseArgs(
  toolArgs: FitnessTrendToolArgs,
): FitnessTrendBaseArgs {
  return {
    days: toolArgs.days ?? 90,
    ...(toolArgs.newest ? { newest: toolArgs.newest } : {}),
    // With plannedLoads the server runs to their latest date, so it must see
    // that no length was asked for.
    ...(toolArgs.projectDays !== undefined || !toolArgs.plannedLoads?.length
      ? { projectDays: toolArgs.projectDays ?? 14 }
      : {}),
    ...(toolArgs.calendarPlan ? { calendarPlan: true } : {}),
    ...(toolArgs.plannedLoads?.length
      ? { plannedLoads: toolArgs.plannedLoads }
      : {}),
    ...(toolArgs.targetDate ? { targetDate: toolArgs.targetDate } : {}),
    ...(toolArgs.targetTsb !== undefined
      ? { targetTsb: toolArgs.targetTsb }
      : {}),
  };
}

// A past window has no projection or taper (#80).
export { isPastWindow };

/**
 * One chart row per date. Recorded days carry `ctl`/`atl`/`tsb`; projected
 * days carry the `plan*` keys instead, so Recharts draws the continuation as
 * its own dashed series. The handover day carries **both**, otherwise the
 * dashed line starts one day adrift of the solid one it continues.
 */
export interface ChartRow {
  date: string;
  label: string;
  load: number | null;
  ctl: number | null;
  atl: number | null;
  tsb: number | null;
  planCtl: number | null;
  planAtl: number | null;
  planTsb: number | null;
  planLoad: number | null;
}

/**
 * The forward half of the chart: the solved taper when there is one, else the
 * rest projection. A taper is strictly more informative — it is the same
 * curves under a plan the athlete could follow — so it wins when both exist.
 */
export function planDays(data: FitnessTrendData): TrendDay[] {
  return data.taper && data.taper.days.length > 0
    ? data.taper.days
    : data.projection;
}

/**
 * The last day before the drawn projection is only rest, or null when it is
 * one thing throughout. On a calendar projection that is the last planned
 * day, or the handover day when nothing is planned (#579).
 */
export function restAfterDate(data: FitnessTrendData): string | null {
  if (isPlanned(data) || !data.projectionSource || !data.calendarPlanEnd)
    return null;
  return data.calendarPlanEnd.date ?? handoverDate(data);
}

/**
 * The planned day that ends the rest after {@link restAfterDate}, when it is
 * inside the drawn projection: a race weeks after the last workout. Null when
 * the rest lasts to the end.
 */
export function restUntilDate(data: FitnessTrendData): string | null {
  const next = data.calendarPlanEnd?.nextDate;
  const last = planDays(data).at(-1)?.date;
  if (restAfterDate(data) === null || !next || !last || next > last)
    return null;
  return next;
}

/** Whether a projected day is after the plan's end and before it resumes. */
function isRestDay(data: FitnessTrendData, date: string): boolean {
  const after = restAfterDate(data);
  if (after === null) return false;
  return [
    { after, until: restUntilDate(data) },
    ...(data.calendarPlanEnd?.laterRest ?? []),
  ].some((r) => date > r.after && (r.until === null || date < r.until));
}

/** The last planned day when the plan resumes after a gap and stops again. */
export function finalRestAfter(data: FitnessTrendData): string | null {
  const last = planDays(data).at(-1)?.date;
  if (restAfterDate(data) === null || !last) return null;
  const rest = data.calendarPlanEnd?.laterRest?.at(-1);
  return rest && (rest.until === null || rest.until > last) ? rest.after : null;
}

/** Follows the plan's end date in a sentence when the calendar could not be read. */
export function planEndDoubt(data: FitnessTrendData): string {
  return data.calendarPlanEnd?.certain === false
    ? " (the last day with a load; the calendar could not be read)"
    : "";
}

/**
 * The last day of the calendar plan when the athlete's own loads carry on
 * after it (#618), or null. `restAfterDate` is null then: the later days are
 * not rest.
 */
export function loadsAfterDate(data: FitnessTrendData): string | null {
  return isPlanned(data) ? null : (data.plannedLoadsAfter ?? null);
}

/**
 * The last day with a known load when the athlete's own loads stop before the
 * projection does; the days after it are rest. Null without such days.
 */
export function restAfterLoads(data: FitnessTrendData): string | null {
  if (isPlanned(data) || !hasPlannedLoads(data)) return null;
  if (data.projection.at(-1)?.loadSource !== "rest") return null;
  return (
    data.projection.filter((day) => day.loadSource !== "rest").at(-1)?.date ??
    null
  );
}

/** Where form turns positive, after its date, when the projection follows the athlete's own loads. */
export function positivePart(data: FitnessTrendData): string {
  if (isPlanned(data) || !hasPlannedLoads(data)) return "";
  if (data.tsbPositiveSource === "rest")
    return ", by resting after the last planned load";
  if (!loadsAfterDate(data)) return "";
  return data.tsbPositiveSource === "calendar"
    ? ", in the calendar plan"
    : ", in the planned loads part";
}

/** Whether the drawn projection follows the athlete's own loads anywhere. */
function hasPlannedLoads(data: FitnessTrendData): boolean {
  return data.projection.some((day) => day.loadSource === "plannedLoads");
}

const SOURCE_LABELS: Record<LoadSource, string> = {
  calendar: "Calendar plan projection",
  plannedLoads: "Planned loads projection",
  rest: "Rest projection",
};

/**
 * What a projection (no taper) is called: planned loads, rest, intervals.icu's calendar plan,
 * or the plan and then rest when it runs past the last planned day.
 */
export function projectionLabel(data: FitnessTrendData): string {
  if (loadsAfterDate(data)) return "Calendar plan, then planned loads";
  if (hasPlannedLoads(data)) return SOURCE_LABELS.plannedLoads;
  if (!data.projectionSource) return "Rest projection";
  if (!data.calendarPlanEnd) return "Calendar plan projection";
  if (restUntilDate(data)) return "Calendar plan with a rest gap";
  return data.calendarPlanEnd.date
    ? "Calendar plan, then rest"
    : "Rest projection";
}

/** The same for one projected day, so a day after the plan never reads as planned. */
export function projectionDayLabel(
  data: FitnessTrendData,
  date: string,
): string {
  if (hasPlannedLoads(data)) {
    const day = data.projection.find((d) => d.date === date);
    return SOURCE_LABELS[day?.loadSource ?? "plannedLoads"];
  }
  if (restAfterDate(data) === null) return projectionLabel(data);
  return isRestDay(data, date) ? "Rest projection" : "Calendar plan projection";
}

/** True when the forward half is a solved plan rather than rest. */
export function isPlanned(data: FitnessTrendData): boolean {
  return Boolean(data.taper && data.taper.days.length > 0);
}

export function buildChartRows(data: FitnessTrendData): ChartRow[] {
  const blank = {
    load: null,
    ctl: null,
    atl: null,
    tsb: null,
    planCtl: null,
    planAtl: null,
    planTsb: null,
    planLoad: null,
  };

  const rows: ChartRow[] = data.series.map((day) => ({
    ...blank,
    date: day.date,
    label: formatShortDate(day.date),
    load: day.load,
    ctl: day.ctl,
    atl: day.atl,
    tsb: day.tsb,
  }));

  const plan = planDays(data);
  const handover = rows[rows.length - 1];
  if (plan.length > 0 && handover) {
    handover.planCtl = handover.ctl;
    handover.planAtl = handover.atl;
    handover.planTsb = handover.tsb;
  }

  for (const day of plan) {
    rows.push({
      ...blank,
      date: day.date,
      label: formatShortDate(day.date),
      planCtl: day.ctl,
      planAtl: day.atl,
      planTsb: day.tsb,
      planLoad: day.load,
    });
  }

  return rows;
}

/**
 * Whether the window holds anything to chart. A zero-filled series is not
 * empty by row count but plots a flat line at zero, which is a worse answer
 * than saying so. Whole-body CTL/ATL is read from wellness directly, so a
 * rest day can carry zero load while still holding real (non-zero) fitness
 * and fatigue built up from earlier days; either signal is enough to chart.
 */
export function hasRecordedLoad(data: FitnessTrendData): boolean {
  return data.series.some(
    (day) => day.load > 0 || day.ctl !== 0 || day.atl !== 0,
  );
}

/**
 * Axis date of the last recorded day, where the plan takes over. The axis is
 * keyed on the date, not its day-month label, which repeats across a year.
 */
export function handoverDate(data: FitnessTrendData): string | null {
  return data.series[data.series.length - 1]?.date ?? null;
}

/** Fill colors per band kind. Fatigue reads as a warning, freshness does not. */
export const BAND_COLORS: Record<TrendBand["kind"], string> = {
  "deep-fatigue": "var(--chart-heartrate)",
  fresh: "var(--color-text-success)",
  "steep-ramp": "var(--chart-cadence)",
};

/** Short human name per band kind, for legends and narration. */
export const BAND_LABELS: Record<TrendBand["kind"], string> = {
  "deep-fatigue": "Deep fatigue",
  fresh: "Fresh",
  "steep-ramp": "Steep ramp",
};

/**
 * Band kinds present in the window with their counts, in the server's order
 * (fatigue, freshness, ramp) — one legend toggle each, so overlapping shades
 * can be told apart.
 */
export function countBandKinds(
  bands: TrendBand[],
): { kind: TrendBand["kind"]; count: number }[] {
  const counts = new Map<TrendBand["kind"], number>();
  for (const band of bands) {
    counts.set(band.kind, (counts.get(band.kind) ?? 0) + 1);
  }
  return [...counts].map(([kind, count]) => ({ kind, count }));
}

/**
 * True when the server reported form as already positive today: it sets
 * `tsbPositiveDate` to today (`endDate`) then, not to the first projected day.
 */
export function isPositiveToday(data: FitnessTrendData): boolean {
  return data.tsbPositiveDate !== null && data.tsbPositiveDate === data.endDate;
}

/** SummaryBar row: today's fitness, fatigue, form, and what comes next. */
export function buildSummaryStats(data: FitnessTrendData): SummaryStat[] {
  const current = data.current;
  const stats: SummaryStat[] = [
    { label: "Fitness", value: current ? `${current.ctl}` : "—" },
    { label: "Fatigue", value: current ? `${current.atl}` : "—" },
    { label: "Form", value: current ? formatSignedTsb(current.tsb) : "—" },
  ];

  if (data.taper) {
    stats.push({
      label: `Form on ${formatShortDate(data.taper.targetDate)}`,
      value: formatSignedTsb(data.taper.achievedTsb),
    });
  } else if (data.tsbPositiveDate) {
    // A date in the athlete's own part of a mixed projection says so (#618).
    const estimated =
      loadsAfterDate(data) && data.tsbPositiveSource === "plannedLoads";
    const resting = hasPlannedLoads(data) && data.tsbPositiveSource === "rest";
    stats.push({
      label: resting
        ? "Fresh if resting"
        : estimated
          ? "Fresh on (est.)"
          : "Fresh on",
      value: isPositiveToday(data)
        ? "Today"
        : formatShortDate(data.tsbPositiveDate),
    });
  } else if (data.restPositiveDate) {
    stats.push({
      label: "Fresh if resting",
      value: formatShortDate(data.restPositiveDate),
    });
  } else {
    stats.push({ label: "Activities", value: `${data.activitiesIncluded}` });
  }

  return stats;
}

/**
 * "90 days · 2 May – 30 Jul", plus the taper target when one was solved —
 * the card is otherwise detached from the tool call that produced it. A
 * past window (#80) spells out the last day's year ("90 days · 13 Jan –
 * 12 Apr 2026"), so an old block never reads as this year's. With no days,
 * the window itself ("Last 90 days", or "90 days to 12 Apr 2026").
 */
export function buildTrendSubtitle(data: FitnessTrendData): string {
  const past = isPastWindow(data);
  const first = data.series[0];
  const last = data.series[data.series.length - 1];
  if (!first || !last) {
    return lookbackLabel(data.days, past ? data.endDate : undefined);
  }

  const endYear = past ? "full" : "none";
  // The start names its year only when it differs from the end's.
  const startYear =
    past && first.date.slice(0, 4) !== last.date.slice(0, 4) ? "full" : "none";
  const span =
    first.date === last.date
      ? formatShortDate(first.date, endYear)
      : `${formatShortDate(first.date, startYear)} – ${formatShortDate(last.date, endYear)}`;
  const base = `${data.days} day${data.days === 1 ? "" : "s"} · ${span}`;
  return data.taper
    ? `${base} · taper to ${formatShortDate(data.taper.targetDate)}`
    : base;
}

/** "35/day, 28% of recent" — one week of the plan, for the plan list. */
export function formatTaperWeek(week: TaperPlan["weeks"][number]): string {
  const recent =
    week.pctOfRecent === null ? "" : `, ${week.pctOfRecent}% of recent`;
  return `${week.dailyLoad}/day${recent}`;
}

/**
 * The message that asks Claude about one charted day. The days after the
 * handover are a plan or a projection, with no training to look back on. It
 * names the run-only scope, because the text tool reads whole-body load.
 */
export function askAboutMessage(
  data: FitnessTrendData,
  date: string,
  runOnly: boolean,
): string {
  const handover = handoverDate(data);
  const scope = runOnly ? " Count run load only." : "";
  return handover && date > handover
    ? `What is planned for ${date}, and what form does my fitness trend show for that day?${scope}`
    : `What training did I do in the week up to ${date}, and how did it change my fitness, fatigue and form?${scope}`;
}
