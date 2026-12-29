import { type CSSProperties } from "react";
import styles from "./reference.module.css";

/** A square of one color: a value, or `var(--token)`. */
export function Chip({ color, small }: { color: string; small?: boolean }) {
  return (
    <span
      className={styles.chip}
      data-size={small ? "small" : undefined}
      style={{ "--chip": color } as CSSProperties}
    />
  );
}
