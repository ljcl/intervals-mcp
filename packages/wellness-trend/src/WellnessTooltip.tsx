import { Tooltip, TooltipEntry } from "@intervals-mcp/ui";
import { type SeriesSpec, shortPointLabel } from "./normalize";
import { type WellnessTrendData, type WellnessTrendPoint } from "./types";

interface WellnessTooltipProps {
  active?: boolean;
  payload?: { payload?: WellnessTrendPoint }[];
  data: WellnessTrendData;
  spec: SeriesSpec;
}

/** One line, because all the panels show theirs together. */
export function WellnessTooltip({
  active,
  payload,
  data,
  spec,
}: WellnessTooltipProps) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  const value = point[spec.key];
  return (
    <Tooltip>
      <TooltipEntry
        color={spec.color}
        label={shortPointLabel(data, point)}
        value={value == null ? "No record" : `${value}`}
        unit={value == null ? "" : spec.unit}
      />
    </Tooltip>
  );
}
