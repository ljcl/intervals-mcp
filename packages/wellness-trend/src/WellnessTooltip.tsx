import { Tooltip, TooltipEntry } from "@intervals-mcp/ui";
import { pointLabel, type SeriesSpec } from "./normalize";
import { type WellnessTrendData, type WellnessTrendPoint } from "./types";

/** One series' value on one day; a gap day says so. */
export function SeriesValue({
  spec,
  point,
  label = spec.label,
}: {
  spec: SeriesSpec;
  point: WellnessTrendPoint;
  label?: string;
}) {
  const value = point[spec.key];
  return (
    <TooltipEntry
      color={spec.color}
      label={label}
      value={value == null ? "No record" : `${value}`}
      unit={value == null ? "" : spec.unit}
    />
  );
}

interface WellnessTooltipProps {
  active?: boolean;
  payload?: { payload?: WellnessTrendPoint }[];
  data: WellnessTrendData;
  spec: SeriesSpec;
}

/** The panel's own value on the hovered day. */
export function WellnessTooltip({
  active,
  payload,
  data,
  spec,
}: WellnessTooltipProps) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <Tooltip timestamp={pointLabel(data, point)}>
      <SeriesValue spec={spec} point={point} />
    </Tooltip>
  );
}
