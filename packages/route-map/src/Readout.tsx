import styles from "./Readout.module.css";
import { type Reading } from "./reading";

/**
 * The values at the chosen point, in one place under the map. It keeps its
 * height when no point is chosen, so that nothing below it jumps.
 */
export function Readout({
  reading,
  values,
  touch,
}: {
  reading: Reading | null;
  /** How many values a point can have, which sets the height. */
  values: number;
  touch: boolean;
}) {
  return (
    <div
      className={styles.readout}
      data-readout=""
      data-long={values > 2 || undefined}
    >
      {reading ? (
        <>
          {reading.where && (
            <strong className={styles.where}>{reading.where}</strong>
          )}
          {reading.values.map(({ key, label, text }) => (
            <span key={key} className={styles.value}>
              <span className={styles.label}>{label}</span> {text}
            </span>
          ))}
        </>
      ) : (
        <span className={styles.label}>
          {touch ? "Tap" : "Point at"} the map or the profile for the values at
          a point.
        </span>
      )}
    </div>
  );
}
