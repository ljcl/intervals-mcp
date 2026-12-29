import {
  fitnessSourceLabel,
  formatShortDate,
  formatSignedTsb,
  isPastWindow,
  lookbackLabel,
} from "@intervals-mcp/data";
import { type Stat } from "@intervals-mcp/ui";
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
 * One chart row per date. Recorded days carry `ctl`/`atl`/`form`; projected
 * days carry the `plan*` keys instead, so Recharts draws the continuation as
 * its own dashed series. The handover day carries **both**, otherwise the
 * dashed line starts one day adrift of the solid one it continues. A day with
 * no record has a row of nulls: the axis stays a calendar and the line breaks.
 */
export interface ChartRow {
  date: string;
  load: number | null;
  ctl: number | null;
  atl: number | null;
  /** In the athlete's own unit: see {@link formOf}. */
  form: number | null;
  planCtl: number | null;
  planAtl: number | null;
  planForm: number | null;
  planLoad: number | null;
}

/** A day's form in the unit that the athlete's intervals.icu shows. */
export function formOf(
  data: Pick<FitnessTrendData, "formUnit">,
  day: TrendDay,
): number | null {
  return data.formUnit === "percent" ? (day.formPercent ?? null) : day.tsb;
}

/** "-22.4", or "-47%" for an athlete who reads form as a percentage. */
export function formatForm(
  data: Pick<FitnessTrendData, "formUnit">,
  form: number,
): string {
  return data.formUnit === "percent"
    ? `${formatSignedTsb(Math.round(form))}%`
    : formatSignedTsb(form);
}

/**
 * A sentence of the text tool with its dates as a card writes them: "3 Jul".
 * The feed's own card sentences have them already.
 */
export function cardText(data: FitnessTrendData, text: string): string {
  const year = isPastWindow(data) ? "full" : "none";
  return text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (iso) =>
    formatShortDate(iso, year),
  );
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

/** What the dashed half of the chart is called: in the legend, or the heading on a phone. */
export function planLabel(data: FitnessTrendData): string {
  return isPlanned(data) ? "Taper plan" : projectionLabel(data);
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

/**
 * What a day after the handover is, in a word or two: "taper plan",
 * "calendar plan", "planned loads" or "rest". Null for a recorded day, so a
 * prescribed number never reads as recorded.
 */
export function dayKind(data: FitnessTrendData, date: string): string | null {
  const handover = handoverDate(data);
  if (handover && date <= handover) return null;
  return isPlanned(data)
    ? "taper plan"
    : projectionDayLabel(data, date)
        .replace(/ projection$/, "")
        .toLowerCase();
}

/** True when the forward half is a solved plan rather than rest. */
export function isPlanned(data: FitnessTrendData): boolean {
  return Boolean(data.taper && data.taper.days.length > 0);
}

const nextDate = (iso: string) =>
  new Date(Date.parse(iso) + 86_400_000).toISOString().slice(0, 10);

export function buildChartRows(data: FitnessTrendData): ChartRow[] {
  const blank = {
    load: null,
    ctl: null,
    atl: null,
    form: null,
    planCtl: null,
    planAtl: null,
    planForm: null,
    planLoad: null,
  };
  const rows: ChartRow[] = [];
  const add = (row: ChartRow) => {
    const last = rows.at(-1);
    if (last)
      for (let d = nextDate(last.date); d < row.date; d = nextDate(d))
        rows.push({ ...blank, date: d });
    rows.push(row);
  };

  for (const day of data.series)
    add({
      ...blank,
      date: day.date,
      load: day.load,
      ctl: day.ctl,
      atl: day.atl,
      form: formOf(data, day),
    });

  const plan = planDays(data);
  const handover = rows.at(-1);
  if (plan.length > 0 && handover) {
    handover.planCtl = handover.ctl;
    handover.planAtl = handover.atl;
    handover.planForm = handover.form;
  }

  for (const day of plan)
    add({
      ...blank,
      date: day.date,
      planCtl: day.ctl,
      planAtl: day.atl,
      planForm: formOf(data, day),
      planLoad: day.load,
    });

  return rows;
}

/** One day's numbers, recorded or projected, or null for a day with neither. */
export interface DayValues {
  recorded: boolean;
  ctl: number;
  atl: number;
  form: number | null;
  load: number | null;
}

export function dayValues(row: ChartRow): DayValues | null {
  if (row.ctl !== null && row.atl !== null)
    return {
      recorded: true,
      ctl: row.ctl,
      atl: row.atl,
      form: row.form,
      load: row.load,
    };
  if (row.planCtl === null || row.planAtl === null) return null;
  return {
    recorded: false,
    ctl: row.planCtl,
    atl: row.planAtl,
    form: row.planForm,
    load: row.planLoad,
  };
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

/** Fill of each kind. Freshness is a state of form, not a warning. */
export const BAND_COLORS: Record<TrendBand["kind"], string> = {
  "deep-fatigue": "var(--chart-warning)",
  fresh: "var(--chart-form)",
  "steep-ramp": "var(--chart-warning)",
};

/** The name in the plot, and in the narration. */
export const BAND_LABELS: Record<TrendBand["kind"], string> = {
  "deep-fatigue": "Deep fatigue",
  fresh: "Fresh",
  "steep-ramp": "Steep ramp",
};

/** A ramp is about fitness. The other two are about form. */
export const isFormBand = (band: TrendBand) => band.kind !== "steep-ramp";

/**
 * True when the server reported form as already positive today: it sets
 * `tsbPositiveDate` to today (`endDate`) then, not to the first projected day.
 */
export function isPositiveToday(data: FitnessTrendData): boolean {
  return data.tsbPositiveDate !== null && data.tsbPositiveDate === data.endDate;
}

/** Form first: it answers "am I fresh or tired". A missing number is left out. */
export function buildStats(data: FitnessTrendData): Stat[] {
  const { current, ctl7dDelta } = data;
  if (!current || !hasRecordedLoad(data)) return [];
  const last = data.series.find((day) => day.date === current.date);
  const form = formOf(data, current) ?? (last ? formOf(data, last) : null);
  const percent = data.formUnit === "percent";
  return [
    ...(form !== null
      ? [
          {
            label: "Form",
            value: formatSignedTsb(percent ? Math.round(form) : form),
            ...(percent ? { unit: "%" } : {}),
            lead: true,
          },
        ]
      : []),
    { label: "Fitness", value: `${current.ctl}` },
    { label: "Fatigue", value: `${current.atl}` },
    ...(ctl7dDelta != null
      ? [{ label: "7-day fitness", value: formatSignedTsb(ctl7dDelta) }]
      : []),
  ];
}

/**
 * Where the dashed half takes form, for the heading of the form panel: "+12
 * on 19 Jul", or the day it is above 0 and what that takes. Null when there
 * is nothing to say.
 */
export function formAhead(data: FitnessTrendData): string | null {
  const landing = data.taper?.days.at(-1);
  if (data.taper && landing) {
    const form =
      data.formUnit === "percent"
        ? formOf(data, landing)
        : data.taper.achievedTsb;
    return form === null
      ? null
      : `${formatForm(data, form)} on ${formatShortDate(data.taper.targetDate)}`;
  }
  const date = data.tsbPositiveDate ?? data.restPositiveDate;
  if (!date || isPositiveToday(data)) return null;
  const source = data.tsbPositiveDate ? data.tsbPositiveSource : "rest";
  const kind = source ? SOURCE_LABELS[source] : projectionDayLabel(data, date);
  const how =
    kind === SOURCE_LABELS.rest
      ? " if resting"
      : kind === SOURCE_LABELS.plannedLoads
        ? " (estimate)"
        : "";
  return `Above 0 on ${formatShortDate(date)}${how}`;
}

/** "target form +12", and where the plan lands when it cannot reach that. */
export function taperTarget(data: FitnessTrendData, plan: TaperPlan): string {
  // The target is always in points: an athlete who reads form as a
  // percentage must not take it for one.
  const unit = data.formUnit === "percent" ? " points" : "";
  const target = `target form ${formatSignedTsb(plan.targetTsb)}${unit}`;
  return Math.abs(plan.achievedTsb - plan.targetTsb) >= 0.1
    ? `${target}, lands on ${formatSignedTsb(plan.achievedTsb)}${unit}`
    : target;
}

/** "From intervals.icu", with the last day's date when it is not today's. */
export function sourceLine(data: FitnessTrendData): string {
  const source = fitnessSourceLabel(data.source);
  const date = data.current?.date;
  return date && date !== data.endDate
    ? `${source}, as of ${formatShortDate(date)}`
    : source;
}

/**
 * "90 days · 2 May to 30 Jul", plus the taper target when one was solved —
 * the card is otherwise detached from the tool call that produced it. A
 * past window (#80) spells out the last day's year ("90 days · 13 Jan to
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
      : `${formatShortDate(first.date, startYear)} to ${formatShortDate(last.date, endYear)}`;
  const base = `${data.days} day${data.days === 1 ? "" : "s"} · ${span}`;
  return data.taper
    ? `${base} · taper to ${formatShortDate(data.taper.targetDate)}`
    : base;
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
