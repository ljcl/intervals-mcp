import { RECENT_DAYS } from "@intervals-mcp/data";
import styles from "./DayReadout.module.css";
import { chartedSeries, formatValue, isWeekly } from "./normalize";
import { type WellnessTrendData, type WellnessTrendPoint } from "./types";

/** The chosen day's values. The date is in the heading between the arrows. */
export function DayReadout({
  data,
  point,
}: {
  data: WellnessTrendData;
  point: WellnessTrendPoint;
}) {
  const series = chartedSeries(data);
  if (series.every(({ key }) => point[key] == null))
    return <div className={styles.values}>No record</div>;
  return (
    <div className={styles.values}>
      {series.map((spec) => {
        const value = point[spec.key];
        return (
          <span key={spec.key}>
            {spec.shortLabel}{" "}
            {value == null ? (
              "no record"
            ) : (
              <span className={styles.value}>{formatValue(spec, value)}</span>
            )}
          </span>
        );
      })}
      {/* An average of few days must be seen as one. */}
      {isWeekly(data) && (
        <span>
          {point.days ?? 0} of {RECENT_DAYS} days
        </span>
      )}
    </div>
  );
}
