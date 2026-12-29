import { formatShortDate } from "@intervals-mcp/data";
import {
  BAND_LABELS,
  finalRestAfter,
  formatForm,
  formOf,
  isFormBand,
  isPastWindow,
  isPlanned,
  loadsAfterDate,
  planDays,
  planEndDoubt,
  projectionLabel,
  restAfterDate,
  restAfterLoads,
  restUntilDate,
} from "./normalize";
import { type FitnessTrendData, type TrendDay } from "./types";

/**
 * Narration spells the year out: "14 Sep 2025". Dates are date-only ISO
 * strings and `formatShortDate` reads the day as written, so the narrated
 * day never shifts by the viewer's (or CI's) timezone.
 */
const fullDate = (iso: string) => formatShortDate(iso, "full");

export interface ChartA11y {
  title: string;
  desc: string;
}

/**
 * What the chart is currently drawing, so the narration can describe what a
 * sighted user actually sees rather than everything that was fetched.
 */
export interface TrendVisibility {
  showCtl: boolean;
  showAtl: boolean;
  showTsb: boolean;
  showPlan: boolean;
}

const ALL_VISIBLE: TrendVisibility = {
  showCtl: true,
  showAtl: true,
  showTsb: true,
  showPlan: true,
};

/**
 * Screen-reader narration for the fitness-trend chart. Recharts'
 * accessibilityLayer gives keyboard focus and arrow-key tooltip stepping, but
 * the SVG carries no accessible name or summary of its own; this feeds the
 * chart's `title`/`desc` props, per the convention in the sibling apps.
 * What is hidden is left out: a series, the plan, and the bands of a panel
 * that is not drawn.
 */
export function buildTrendA11y(
  data: FitnessTrendData,
  visibility: TrendVisibility = ALL_VISIBLE,
): ChartA11y {
  const title = "Fitness, fatigue, and form";
  const first = data.series[0];
  const last = data.series[data.series.length - 1];
  if (!first || !last) {
    return { title, desc: "No days to display." };
  }

  /** "+12", or "+22% of fitness" for an athlete who reads a percentage. */
  const formText = (day: TrendDay) => {
    const form = formOf(data, day);
    if (form === null) return "unknown";
    return `${formatForm(data, form)}${data.formUnit === "percent" ? " of fitness" : ""}`;
  };

  const parts = [
    `${data.series.length} day${data.series.length === 1 ? "" : "s"} from ${fullDate(first.date)} to ${fullDate(last.date)}.`,
  ];

  const latest = [
    ...(visibility.showCtl ? [`fitness (CTL) ${last.ctl}`] : []),
    ...(visibility.showAtl ? [`fatigue (ATL) ${last.atl}`] : []),
    ...(visibility.showTsb ? [`form (TSB) ${formText(last)}`] : []),
  ];
  if (latest.length > 0) {
    const joined = latest.join(", ");
    parts.push(
      `${joined.charAt(0).toUpperCase()}${joined.slice(1)} on ${fullDate(last.date)}.`,
    );
  }

  // The server's number, not one derived from `series` by index: a
  // whole-body series skips days with no wellness, so 7 rows back can be 9
  // calendar days back, and the text tool would print a different change.
  const direction = visibility.showCtl ? (data.ctl7dDelta ?? null) : null;
  if (direction !== null) {
    const rounded = Math.round(direction * 10) / 10;
    // A past window's week is history (#80): name its last day, as the text
    // tool does ("7 days to DATE").
    const week = isPastWindow(data)
      ? `over the 7 days to ${fullDate(last.date)}`
      : "over the last 7 days";
    parts.push(
      rounded > 0
        ? `Fitness rose ${rounded} ${week}.`
        : rounded < 0
          ? `Fitness fell ${Math.abs(rounded)} ${week}.`
          : `Fitness held level ${week}.`,
    );
  }

  const plan = visibility.showPlan ? planDays(data) : [];
  if (plan.length > 0) {
    const landing = plan[plan.length - 1]!;
    const restAfter = restAfterDate(data);
    const restUntil = restUntilDate(data);
    const finalRest = finalRestAfter(data);
    const planEnd = plan.find((day) => day.date === restAfter);
    const loadsAfter = plan.find((day) => day.date === loadsAfterDate(data));
    const lastLoad = restAfterLoads(data);
    const restText = lastLoad ? `, with rest after ${fullDate(lastLoad)}` : "";
    parts.push(
      loadsAfter
        ? `A dashed ${plan.length}-day projection continues the curves to ${fullDate(landing.date)}: the calendar plan to ${fullDate(loadsAfter.date)}, at form ${formText(loadsAfter)}, then the planned loads${restText}, reaching form ${formText(landing)}.`
        : planEnd
          ? `A dashed ${plan.length}-day projection continues the curves to ${fullDate(landing.date)}: the calendar plan to ${fullDate(planEnd.date)}${planEndDoubt(data)}, at form ${formText(planEnd)}, then rest${restUntil ? ` until ${fullDate(restUntil)}` : ""}${finalRest ? ` and again after ${fullDate(finalRest)}` : ""}, reaching form ${formText(landing)}.`
          : isPlanned(data)
            ? `A dashed ${plan.length}-day taper plan continues the curves to ${fullDate(landing.date)}, landing on form ${formText(landing)}.`
            : `A dashed ${plan.length}-day ${projectionLabel(data).toLowerCase()} continues the curves to ${fullDate(landing.date)}${restText}, reaching form ${formText(landing)}.`,
    );
  }

  const shownBands = data.bands.filter((band) =>
    isFormBand(band)
      ? visibility.showTsb
      : visibility.showCtl || visibility.showAtl,
  );
  if (shownBands.length > 0) {
    const described = shownBands
      .map(
        (band) =>
          `${BAND_LABELS[band.kind].toLowerCase()} from ${fullDate(band.startDate)} to ${fullDate(band.endDate)}`,
      )
      .join(", ");
    parts.push(
      `${shownBands.length} shaded period${shownBands.length === 1 ? "" : "s"}: ${described}.`,
    );
  } else {
    parts.push("No periods are shaded for fatigue, freshness, or ramp risk.");
  }

  return { title, desc: parts.join(" ") };
}
