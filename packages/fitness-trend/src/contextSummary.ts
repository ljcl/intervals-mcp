import { formatSignedTsb } from "@intervals-mcp/data";
import {
  finalRestAfter,
  formatForm,
  formOf,
  isPastWindow,
  isPlanned,
  isPositiveToday,
  loadsAfterDate,
  planDays,
  planEndDoubt,
  positivePart,
  projectionLabel,
  restAfterDate,
  restAfterLoads,
  restUntilDate,
} from "./normalize";
import { type FitnessTrendData, type TrendDay } from "./types";

/**
 * One-line summary of what the chart is showing, synced to the host so the
 * model can talk about the visible state without re-calling the data tool.
 * `hiddenSeries` names the series turned off, by the values `set-scope`
 * accepts, so the model can say what the athlete is not looking at and
 * switch it back.
 */
export function buildFitnessTrendContextSummary(
  data: FitnessTrendData,
  hiddenSeries: readonly string[] = [],
): string | null {
  const current = data.current;
  if (!current) return null;

  // Also in the unit the card shows, so that the model does not call -47% -22.4.
  const isPercent = data.formUnit === "percent";
  const formText = (day: TrendDay, tsb = day.tsb, note = "") => {
    const percent = isPercent ? formOf(data, day) : null;
    const shown =
      percent === null
        ? ""
        : ` (${formatForm(data, percent)} of fitness${note})`;
    return `${formatSignedTsb(tsb)}${shown}`;
  };
  const dayCount = `${data.days} day${data.days === 1 ? "" : "s"}`;
  // A past window (#80) names its last day; its note arrives in `warnings`.
  const pastEnd = isPastWindow(data) ? data.endDate : undefined;
  const parts = [
    pastEnd
      ? `Fitness trend, ${dayCount} to ${pastEnd}.`
      : `Fitness trend, last ${dayCount}.`,
    `On ${current.date}: fitness (CTL) ${current.ctl}, fatigue (ATL) ${current.atl}, form (TSB) ${formText(current, current.tsb, ", as the card shows it")}.`,
  ];

  const plan = planDays(data);
  const landing = plan[plan.length - 1];
  if (data.taper && landing) {
    const taper = data.taper;
    parts.push(
      `Taper plan of ${taper.weeks.length} week${taper.weeks.length === 1 ? "" : "s"} to ${taper.targetDate}, targeting form ${formatSignedTsb(taper.targetTsb)}${isPercent ? " points" : ""} and landing on ${formText(landing, taper.achievedTsb)}.`,
    );
    if (!taper.feasible && taper.note) parts.push(taper.note);
  } else if (landing && !isPlanned(data)) {
    const restAfter = restAfterDate(data);
    const restUntil = restUntilDate(data);
    const finalRest = finalRestAfter(data);
    const planEnd = plan.find((day) => day.date === restAfter);
    // Form on the last planned day is where the plan leads; the rest of the
    // line is not (#579).
    const loadsAfter = plan.find((day) => day.date === loadsAfterDate(data));
    const lastLoad = restAfterLoads(data);
    const toEnd = lastLoad
      ? `to ${lastLoad}, then rest to ${landing.date}`
      : `to ${landing.date}`;
    const span = loadsAfter
      ? `Calendar plan projection to ${loadsAfter.date}, at form ${formText(loadsAfter)}, then the planned loads (an estimate) ${toEnd}`
      : planEnd
        ? `Calendar plan projection to ${planEnd.date}${planEndDoubt(data)}, at form ${formText(planEnd)}, then rest ${restUntil ? `until the next planned day, ${restUntil}${finalRest ? `, and again after ${finalRest}` : ""}; it ends on ${landing.date}` : `to ${landing.date}`}`
        : `${projectionLabel(data)} ${toEnd}`;
    parts.push(
      isPositiveToday(data)
        ? `${span}; form is already positive today (${data.tsbPositiveDate}).`
        : data.tsbPositiveDate
          ? `${span}; form turns positive on ${data.tsbPositiveDate}${positivePart(data)}.`
          : data.restPositiveDate
            ? `${span}; form turns positive on ${data.restPositiveDate}, only by resting.`
            : `${span}, reaching form ${formText(landing)}.`,
    );
  }

  parts.push(
    data.flags.length > 0
      ? `Flags: ${data.flags.join(" ")}`
      : "No fatigue or ramp flags.",
  );

  if (data.activitiesMissingLoad > 0) {
    parts.push(
      `${data.activitiesMissingLoad} of ${data.activitiesIncluded} activities in the window have no training load recorded.`,
    );
  }

  if (data.source) {
    parts.push(
      data.runOnly
        ? "Scope: runs only, computed locally."
        : "Scope: whole body, from intervals.icu.",
    );
  }

  if (hiddenSeries.length > 0) {
    parts.push(`Hidden series: ${hiddenSeries.join(", ")}.`);
  }

  if (data.warnings && data.warnings.length > 0) {
    parts.push(`Notes: ${data.warnings.join(" ")}`);
  }

  return parts.join(" ");
}
