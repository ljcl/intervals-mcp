import { FillTop, type Stat, StatStrip } from "@intervals-mcp/ui";
import { type ReactNode } from "react";
import styles from "./CardTop.module.css";

/** The numbers and the pills above a map. On a phone on its side they share a
 * row, which leaves the height to the map. */
export function CardTop({
  stats,
  before = false,
  children,
}: {
  stats: Stat[];
  /** The pills choose what the numbers are of, so they come first. */
  before?: boolean;
  children?: ReactNode;
}) {
  const pills = children && <div className={styles.pills}>{children}</div>;
  return (
    <FillTop>
      {before && pills}
      {stats.length > 0 && (
        <div className={styles.stats}>
          <StatStrip stats={stats} />
        </div>
      )}
      {!before && pills}
    </FillTop>
  );
}
