import { type ReactNode } from "react";
import styles from "./CardHeader.module.css";

export interface CardHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Compact (mobile) type scale and padding. */
  compact?: boolean;
}

/**
 * Card title + subtitle header shared by the MCP Apps, so no app re-declares
 * the header block in its own module CSS.
 *
 * The title is a real heading element. An app that renders its title as
 * styled text instead gives a screen-reader user no heading list and no way
 * to jump to the card's content. It is an `h2`, not an `h1`: the card is
 * embedded in the host's own chrome, which owns the page's h1.
 */
export function CardHeader({ title, subtitle, compact }: CardHeaderProps) {
  return (
    <div className={styles.header} data-compact={compact || undefined}>
      <h2 className={styles.title}>{title}</h2>
      {subtitle != null && <div className={styles.subtitle}>{subtitle}</div>}
    </div>
  );
}
