import { type ReactNode } from "react";
import styles from "./AskDay.module.css";
import { type AskClaude } from "./askClaude";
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
  /** The button's text, which names the chosen date. */
  label: string;
  /** What one step of the arrows is. */
  unit?: "day" | "week";
  /** Names the chosen date where the button does not: a host that takes no messages. */
  heading: string;
  /**
   * The chosen day's values, for a phone. There a tooltip hides the chart and
   * goes away with the next touch, so the row shows them and they stay.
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
    <button
      type="button"
      className={styles.step}
      aria-label={name}
      // Not `disabled`: at the last day that takes the focus off the button.
      aria-disabled={!dates[to]}
      onClick={() => dates[to] && onSelect(dates[to])}
    >
      {arrow}
    </button>
  );
  return (
    <div className={styles.row} data-values={children ? true : undefined}>
      {step(index - 1, `Previous ${unit}`, "‹")}
      {/* Live, as the values are: an arrow keeps the focus when the day changes. */}
      <span className={styles.ask} aria-live="polite">
        {claude.available ? (
          <PillButton onClick={() => claude.ask(message(date))}>
            {label}
          </PillButton>
        ) : (
          <span className={styles.heading}>{heading}</span>
        )}
      </span>
      {step(index + 1, `Next ${unit}`, "›")}
      {children && (
        <div className={styles.values} aria-live="polite" aria-atomic="true">
          {children}
        </div>
      )}
      {claude.available && <AskNote note={claude.note} />}
    </div>
  );
}
