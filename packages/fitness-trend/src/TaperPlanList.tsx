import { formatShortDate } from "@intervals-mcp/data";
import {
  Note,
  RowGrid,
  RowGridRow,
  SectionHeading,
  VisuallyHidden,
} from "@intervals-mcp/ui";
import { cardText, taperTarget } from "./normalize";
import { type FitnessTrendData, type TaperPlan } from "./types";

/**
 * The solved plan in words, under the chart. The dashed curves show the shape;
 * this says what to do each week, with the numbers that get-fitness-trend
 * prints, since both read one server-side solve. The load per day is the number
 * to compare: a plan can start or end with a part of a week.
 */
export function TaperPlanList({
  data,
  plan,
}: {
  data: FitnessTrendData;
  plan: TaperPlan;
}) {
  const hasRecent = plan.weeks.some((week) => week.pctOfRecent !== null);
  const title = `Plan to ${formatShortDate(plan.targetDate)}`;
  return (
    <>
      <SectionHeading note={taperTarget(data, plan)}>{title}</SectionHeading>
      <RowGrid
        label={title}
        columns={`minmax(0, 1fr) repeat(${hasRecent ? 3 : 2}, auto)`}
        head={["Week", "Load", "Per day", ...(hasRecent ? ["Of recent"] : [])]}
      >
        {plan.weeks.map((week) => (
          <RowGridRow key={week.startDate}>
            <span>
              {formatShortDate(week.startDate)} –{" "}
              {formatShortDate(week.endDate)}
            </span>
            <span>
              {Math.round(week.weekLoad)}
              <VisuallyHidden> load, </VisuallyHidden>
            </span>
            <span>
              {week.dailyLoad}
              <VisuallyHidden> a day</VisuallyHidden>
            </span>
            {hasRecent && (
              <span>
                {week.pctOfRecent !== null && (
                  <>
                    <VisuallyHidden>, </VisuallyHidden>
                    {week.pctOfRecent}%
                    <VisuallyHidden> of recent</VisuallyHidden>
                  </>
                )}
              </span>
            )}
          </RowGridRow>
        ))}
      </RowGrid>
      {!plan.feasible && plan.note && (
        <Note tone="care">{cardText(data, plan.note)}</Note>
      )}
    </>
  );
}
