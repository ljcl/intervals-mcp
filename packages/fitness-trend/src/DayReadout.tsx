import styles from "./DayReadout.module.css";
import { type DayValues, formatForm } from "./normalize";
import { type FitnessTrendData } from "./types";

/**
 * One day's numbers in a line under the chart, for a phone. On the day that
 * the stats above are for, it gives only what they do not: the load.
 */
export function DayReadout({
  data,
  values: { ctl, atl, form, load },
  inStats,
}: {
  data: FitnessTrendData;
  values: DayValues;
  inStats: boolean;
}) {
  const entries: [string, string | null][] = [
    ["Load", load === null ? null : `${load}`],
  ];
  if (!inStats)
    entries.unshift(
      ["Form", form === null ? null : formatForm(data, form)],
      ["Fitness", `${ctl}`],
      ["Fatigue", `${atl}`],
    );
  return (
    <div className={styles.line}>
      {entries.map(
        ([label, value]) =>
          value !== null && (
            <span key={label}>
              {label} <span className={styles.value}>{value}</span>
            </span>
          ),
      )}
      {inStats && <span>The other numbers are above</span>}
    </div>
  );
}
