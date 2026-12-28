import { Tooltip } from "@intervals-mcp/ui";
import { WeekDetails, type WeekDetailsData, weekHeading } from "./WeekDetails";

interface LoadTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: WeekDetailsData }>;
}

export function LoadTooltip({ active, payload }: LoadTooltipProps) {
  const week = payload?.[0]?.payload;
  if (!active || !week) return null;
  return (
    <Tooltip timestamp={weekHeading(week)}>
      <WeekDetails week={week} />
    </Tooltip>
  );
}
