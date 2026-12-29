import { type ReactNode } from "react";
import styles from "./StatStrip.module.css";

export interface Stat {
  /** Sentence case, as short as it stays true: "This week". */
  label: string;
  /** The number, preformatted, without its unit. */
  value: string;
  /** After the number, smaller: "km", "bpm", "/km". */
  unit?: string;
  /** What the number is compared with, or what it covers: "of 5 runs". */
  note?: string;
  delta?: {
    /** Signed, with what it is measured against: "+12% on average". */
    text: string;
    /**
     * Leave it out when neither direction is better, as with cadence or
     * fitness in a taper. `care` is a state to look at, never a failure.
     */
    tone?: "good" | "care";
  };
  /** The number that answers the card's question. One per strip. */
  lead?: boolean;
}

/**
 * The numbers a card leads with, four at most. A missing number is left out by
 * the app, never printed as a dash or as 0. On a narrow card the columns are
 * equal; the values share one baseline also when a label wraps.
 */
export function StatStrip({ stats }: { stats: Stat[] }) {
  if (stats.length === 0) return null;
  return (
    <div className={styles.box}>
      <dl className={styles.strip} data-count={stats.length}>
        {stats.map((stat) => (
          <StatItem key={stat.label} {...stat} />
        ))}
      </dl>
    </div>
  );
}

function StatItem({ label, value, unit, note, delta, lead }: Stat): ReactNode {
  return (
    <div className={styles.stat} data-lead={lead || undefined}>
      <dt className={styles.label}>{label}</dt>
      <dd className={styles.value}>
        {value}
        {unit && <span className={styles.unit}> {unit}</span>}
      </dd>
      {(note || delta) && (
        <dd className={styles.under} data-tone={delta?.tone}>
          {[delta?.text, note].filter(Boolean).join(" ")}
        </dd>
      )}
    </div>
  );
}
