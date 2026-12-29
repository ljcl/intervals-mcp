import {
  formatDurationShort,
  formatPace,
  formatShortDate,
} from "@intervals-mcp/data";
import { Tooltip, TooltipEntry } from "@intervals-mcp/ui";
import styles from "./SharedTooltip.module.css";
import { type RunSummary } from "./types";

interface SharedTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: RunSummary }>;
  /**
   * Every run drawn at the hovered run's x, the hovered one included. The
   * trend's day axis puts a day's runs at one x and Recharts' axis tooltip
   * picks one row for all of them, so the trend passes the whole day here;
   * left out, the tooltip names the hovered run alone.
   */
  runsAt?: (run: RunSummary) => RunSummary[];
}

/** Only cadence has a mark on the chart, so only it has a key. */
function RunEntries({ run }: { run: RunSummary }) {
  return (
    <>
      <div className={styles.heading}>{run.name}</div>
      <TooltipEntry
        color="var(--chart-cadence)"
        shape="dot"
        label="cadence"
        value={`${Math.round(run.averageCadence)}`}
        unit="spm"
      />
      {run.averagePace != null && run.averagePace > 0 && (
        <TooltipEntry
          label="pace"
          value={formatPace(run.averagePace)}
          unit="/km"
        />
      )}
    </>
  );
}

export function SharedTooltip({ active, payload, runsAt }: SharedTooltipProps) {
  const run = active ? payload?.[0]?.payload : undefined;
  if (!run) return null;
  const runs = runsAt?.(run) ?? [run];

  return (
    <Tooltip timestamp={formatShortDate(run.date, "short")}>
      {runs.map((r) => (
        <RunEntries key={r.id} run={r} />
      ))}
      {/* For one run only: the tooltip of a day with several stays short. */}
      {runs.length === 1 && (
        <>
          {run.distance > 0 && (
            <TooltipEntry
              label="distance"
              value={run.distance.toFixed(2)}
              unit="km"
            />
          )}
          {run.duration > 0 && (
            <TooltipEntry
              label="time"
              value={formatDurationShort(run.duration)}
            />
          )}
        </>
      )}
    </Tooltip>
  );
}
