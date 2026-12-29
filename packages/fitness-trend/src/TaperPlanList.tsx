import { formatShortDate } from "@intervals-mcp/data";
import { Note, RowGrid, RowGridRow, SectionHeading } from "@intervals-mcp/ui";
import { cardText, taperTarget } from "./normalize";
import { type FitnessTrendData, type TaperPlan } from "./types";

/**
 * The solved plan in words, under the chart. The dashed curves show the shape;
 * this says what to do each week, with the numbers that get-fitness-trend
 * prints, since both read one server-side solve.
 */
export function TaperPlanList({
  data,
  plan,
}: {
  data: FitnessTrendData;
  plan: TaperPlan;
}) {
  const title = `Plan to ${formatShortDate(plan.targetDate)}`;
  return (
    <>
      <SectionHeading note={taperTarget(data, plan)}>{title}</SectionHeading>
      <RowGrid label={title} columns="minmax(0, 1fr) auto">
        {plan.weeks.map((week) => (
          <RowGridRow key={week.startDate}>
            <span>
              {formatShortDate(week.startDate)} –{" "}
              {formatShortDate(week.endDate)}
            </span>
            <span>
              {Math.round(week.weekLoad)} load
              {week.pctOfRecent !== null && ` · ${week.pctOfRecent}% of recent`}
            </span>
          </RowGridRow>
        ))}
      </RowGrid>
      {!plan.feasible && plan.note && (
        <Note tone="care">{cardText(data, plan.note)}</Note>
      )}
    </>
  );
}
