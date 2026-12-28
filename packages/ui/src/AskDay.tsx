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
}

/**
 * Asks Claude about one day of a chart. A press on the chart chooses the day,
 * and the arrows give the keyboard, and a thumb on a dense chart, a way to
 * every day. Shows nothing on a host that takes no messages.
 */
export function AskDay({
  claude,
  dates,
  date,
  onSelect,
  message,
  label,
  unit = "day",
}: AskDayProps) {
  if (!claude.available) return null;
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
    <div className={styles.row}>
      {step(index - 1, `Previous ${unit}`, "‹")}
      {/* Live: an arrow keeps the focus, and only this text says the new day. */}
      <span className={styles.ask} aria-live="polite">
        <PillButton onClick={() => claude.ask(message(date))}>
          {label}
        </PillButton>
      </span>
      {step(index + 1, `Next ${unit}`, "›")}
      <AskNote note={claude.note} />
    </div>
  );
}
