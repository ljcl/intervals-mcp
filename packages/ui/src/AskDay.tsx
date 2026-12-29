import { type ReactNode } from "react";
import styles from "./AskDay.module.css";
import { type AskClaude } from "./askClaude";
import { IconButton } from "./IconButton";
import { PillButton } from "./Pill";

/**
 * Says what happened to a message. Always mounted, so that it is announced,
 * and one line high when empty, so that a tap does not move the card.
 */
export function AskNote({ note }: { note: string | null }) {
  return (
    <p role="status" className={styles.note}>
      {note}
    </p>
  );
}

export interface AskDayProps {
  claude: AskClaude;
  /** The dates on the chart, oldest first. */
  dates: string[];
  /** The chosen one, from `dates`. */
  date: string;
  onSelect: (date: string) => void;
  /** The message for the chosen date. */
  message: (date: string) => string;
  /**
   * The button's accessible name, which starts with "Ask Claude" and names the
   * chosen date. The date is on screen beside it.
   */
  label: string;
  /** What one step of the arrows is. */
  unit?: "day" | "week";
  /** The chosen date, between the arrows. */
  heading: string;
  /**
   * The chosen day's values. On a phone a tooltip hides the chart and goes
   * away with the next touch, so the row shows them and they stay.
   */
  children?: ReactNode;
}

/**
 * Asks Claude about one day of a chart. A press on the chart chooses the day,
 * and the arrows give the keyboard, and a thumb on a dense chart, a way to
 * every day. On a host that takes no messages it only shows the values, or
 * nothing when it has none.
 */
export function AskDay({
  claude,
  dates,
  date,
  onSelect,
  message,
  label,
  unit = "day",
  heading,
  children,
}: AskDayProps) {
  if (!claude.available && !children) return null;
  const index = dates.indexOf(date);
  const step = (to: number, name: string, arrow: string) => (
    <IconButton
      label={name}
      inert={!dates[to]}
      onClick={() => dates[to] && onSelect(dates[to])}
    >
      {arrow}
    </IconButton>
  );
  return (
    <div className={styles.readout} data-values={children ? true : undefined}>
      <div className={styles.bar}>
        {step(index - 1, `Previous ${unit}`, "‹")}
        {/* Live, as the values are: an arrow keeps the focus when the day changes. */}
        <span className={styles.heading} aria-live="polite">
          {heading}
        </span>
        {step(index + 1, `Next ${unit}`, "›")}
        {claude.available && (
          <span className={styles.ask}>
            <PillButton label={label} onClick={() => claude.ask(message(date))}>
              Ask Claude
            </PillButton>
          </span>
        )}
      </div>
      {children && (
        <div className={styles.values} aria-live="polite" aria-atomic="true">
          {children}
        </div>
      )}
      {claude.available && <AskNote note={claude.note} />}
    </div>
  );
}
