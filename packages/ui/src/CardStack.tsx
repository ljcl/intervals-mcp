import { type ReactNode } from "react";
import styles from "./CardStack.module.css";

/**
 * The one column of a card, and the root element of every app. It owns the
 * space between the parts, so a part sets no outer margin and no side padding:
 * `AppShell` alone insets the content, and everything starts at one left edge.
 *
 * Order of the parts: header, scope pills (which data), `Takeaway`,
 * `StatStrip`, view pills (how it is drawn), `ChartFrame`, readout, legend,
 * `Note`s, rows, `SourceNote`, actions. See "Card anatomy" in
 * docs/mcp-apps.md.
 */
export function CardStack({ children }: { children: ReactNode }) {
  return (
    // The Storybook cohesion checks measure what carries this mark.
    <div className={styles.stack} data-card-stack="">
      {children}
    </div>
  );
}

/** Controls that share a line, such as two pill groups. It wraps. */
export function CardRow({ children }: { children: ReactNode }) {
  return <div className={styles.row}>{children}</div>;
}
