import { Tooltip, TooltipEntry } from "@intervals-mcp/ui";
import { formatKmTotal, type LoadRow, weekHeading } from "./normalize";

interface LoadTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: LoadRow }>;
  /** The spike colour is on. */
  showWarnings: boolean;
  showLoad: boolean;
}

/**
 * The two numbers of the week under the pointer. The rest is in the panel
 * under the chart, where it hides no other week.
 */
export function LoadTooltip({
  active,
  payload,
  showWarnings,
  showLoad,
}: LoadTooltipProps) {
  const week = payload?.[0]?.payload;
  if (!active || !week) return null;
  const spike = showWarnings && week.warning;
  return (
    <Tooltip
      timestamp={[
        weekHeading(week),
        week.partialLabel,
        spike ? "volume spike" : null,
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      <TooltipEntry
        color={spike ? "var(--chart-warning)" : "var(--chart-distance)"}
        shape="bar"
        label="distance"
        value={formatKmTotal(week.distanceKm)}
        unit="km"
      />
      {showLoad && (
        <TooltipEntry
          color="var(--chart-load)"
          shape="bar"
          label="load"
          value={week.load.toLocaleString()}
        />
      )}
    </Tooltip>
  );
}
