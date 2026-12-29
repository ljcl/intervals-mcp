import { type CSSProperties } from "react";
import styles from "./Swatch.module.css";

/** The mark that a key stands for. */
export type SwatchShape =
  | "line"
  | "dash"
  | "bar"
  | "band"
  | "dot"
  | "ring"
  /** A square on its corner, such as a pin on a map. */
  | "diamond"
  /** An upright tick across a bar, such as a grade-adjusted pace. */
  | "mark";

export interface SwatchProps {
  color: string;
  /** Draw the key as the chart draws the series. */
  shape?: SwatchShape;
}

/** The colored key beside a name. Decorative: the name carries the meaning. */
export function Swatch({ color, shape = "line" }: SwatchProps) {
  return (
    <span
      className={styles.swatch}
      data-shape={shape}
      style={{ "--swatch": color } as CSSProperties}
      aria-hidden="true"
    />
  );
}
