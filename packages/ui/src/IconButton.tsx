import { type ReactNode } from "react";
import styles from "./IconButton.module.css";

export interface IconButtonProps {
  /** The accessible name: "Previous week". */
  label: string;
  onClick: () => void;
  /**
   * Nothing to do at this end. Not the `disabled` attribute, which takes the
   * focus off the button at the last step.
   */
  inert?: boolean;
  /** An icon or a glyph, decorative. */
  children: ReactNode;
}

/** A square button with no text: 32 px, and 44 px on a phone. */
export function IconButton({
  label,
  onClick,
  inert,
  children,
}: IconButtonProps) {
  return (
    <button
      type="button"
      className={styles.button}
      aria-label={label}
      aria-disabled={inert || undefined}
      onClick={() => !inert && onClick()}
    >
      {children}
    </button>
  );
}
