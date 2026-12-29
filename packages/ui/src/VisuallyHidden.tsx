import { type ReactNode } from "react";
import styles from "./VisuallyHidden.module.css";

/** Text for a screen reader only: a unit or a name that the eye gets from the layout. */
export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span className={styles.hidden}>{children}</span>;
}
