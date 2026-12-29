import { Tooltip } from "@intervals-mcp/ui";
import { DayDetails, type DayDetailsProps } from "./DayDetails";

interface TrendTooltipProps extends Omit<DayDetailsProps, "row"> {
  active?: boolean;
  payload?: { payload?: DayDetailsProps["row"] }[];
}

/** One tooltip for both halves of the chart. */
export function TrendTooltip({
  active,
  payload,
  ...details
}: TrendTooltipProps) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <Tooltip timestamp={row.label ?? ""}>
      <DayDetails row={row} {...details} />
    </Tooltip>
  );
}
