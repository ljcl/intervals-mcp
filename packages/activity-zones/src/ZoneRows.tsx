import { BarTrack, RowGrid, RowGridRow } from "@intervals-mcp/ui";
import { buildZoneListLabel } from "./a11y";
import { buildZoneRows } from "./normalize";
import { type ZoneSet } from "./types";
import styles from "./ZoneRows.module.css";

interface ZoneRowsProps {
  set: ZoneSet;
  activityName: string;
  /** The activity's type: a pace set's bounds read as pace or speed by it. */
  activityType: string;
}

/** A row per zone, in the color of its part of the intensity bar above. */
export function ZoneRows({ set, activityName, activityType }: ZoneRowsProps) {
  const rows = buildZoneRows(set, activityType);
  return (
    <div className={styles.rows}>
      <RowGrid
        label={buildZoneListLabel(set, activityName)}
        columns="auto minmax(0, 1fr) auto auto"
        head={[
          "Zone",
          "Range",
          <span key="time" className={styles.time}>
            Time
          </span>,
          "Share",
        ]}
      >
        {rows.map((row) => (
          <RowGridRow key={row.label}>
            <span className={styles.name}>{row.label}</span>
            <span className={styles.zone}>
              {row.range}
              <BarTrack
                to={row.barShare}
                color={`var(--chart-intensity-${row.intensity})`}
              />
            </span>
            <span className={styles.time}>{row.time}</span>
            <span className={styles.share}>{row.share}</span>
          </RowGridRow>
        ))}
      </RowGrid>
    </div>
  );
}
