import { formatShortDate } from "@intervals-mcp/data";
import { Tooltip, TooltipEntry } from "@intervals-mcp/ui";
import { type ChartRow, dayKind, dayValues, formatForm } from "./normalize";
import { type FitnessTrendData } from "./types";

interface TrendTooltipProps {
  data: FitnessTrendData;
  active?: boolean;
  payload?: { payload?: ChartRow }[];
}

/**
 * One day of both panels. A projected day names what it is beside its date: a
 * number that looks recorded but is prescribed would be the worst outcome.
 */
export function TrendTooltip({ data, active, payload }: TrendTooltipProps) {
  const row = active ? payload?.[0]?.payload : undefined;
  const values = row && dayValues(row);
  if (!row || !values) return null;
  const { ctl, atl, form, load, recorded } = values;
  const shape = recorded ? "line" : "dash";
  const kind = dayKind(data, row.date);
  return (
    <Tooltip
      timestamp={[formatShortDate(row.date), kind].filter(Boolean).join(" · ")}
    >
      {form !== null && (
        <TooltipEntry
          color="var(--chart-form)"
          shape={shape}
          label="Form"
          value={formatForm(data, form)}
        />
      )}
      <TooltipEntry
        color="var(--chart-fitness)"
        shape={shape}
        label="Fitness"
        value={`${ctl}`}
      />
      <TooltipEntry
        color="var(--chart-fatigue)"
        shape={shape}
        label="Fatigue"
        value={`${atl}`}
      />
      {load !== null && load > 0 && (
        <TooltipEntry
          label={recorded ? "Load" : "Planned load"}
          value={`${load}`}
        />
      )}
    </Tooltip>
  );
}
