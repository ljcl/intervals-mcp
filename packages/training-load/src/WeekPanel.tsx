import { formatShortDate } from "@intervals-mcp/data";
import { type LoadRow } from "./normalize";
import { WeekDetails, weekHeading } from "./WeekDetails";
import styles from "./WeekPanel.module.css";

interface WeekPanelProps {
  rows: LoadRow[];
  /** Index in `rows` of the week shown. */
  index: number;
  onSelect: (weekStarting: string) => void;
}

/**
 * The week a finger chose, under the chart: a tooltip on a phone hides the
 * bars and goes away with the next touch. The arrows give the keyboard, and a
 * thumb on a narrow bar, a way to every week.
 */
export function WeekPanel({ rows, index, onSelect }: WeekPanelProps) {
  const week = rows[index]!;
  const step = (to: number, label: string, arrow: string) => (
    <button
      type="button"
      className={styles.step}
      aria-label={label}
      // Not `disabled`: at the last week that takes the focus off the button.
      aria-disabled={!rows[to]}
      onClick={() => rows[to] && onSelect(rows[to].weekStarting)}
    >
      {arrow}
    </button>
  );
  const runs = week.runList ?? [];

  return (
    <section className={styles.panel} aria-label="Selected week">
      <div className={styles.head}>
        {step(index - 1, "Previous week", "‹")}
        <h3 className={styles.heading} aria-live="polite">
          {weekHeading(week)}
        </h3>
        {step(index + 1, "Next week", "›")}
      </div>
      <div className={styles.values}>
        <WeekDetails week={week} />
      </div>
      {week.runs === 0 ? (
        <p className={styles.none}>No runs this week.</p>
      ) : (
        runs.length > 0 && (
          <ul className={styles.runs} aria-label="Runs">
            {runs.map((run, i) => (
              <li key={run.id ?? i} className={styles.run}>
                <span className={styles.day}>{formatShortDate(run.date)}</span>
                <span className={styles.name}>{run.name}</span>
                <span className={styles.km}>{run.km} km</span>
              </li>
            ))}
          </ul>
        )
      )}
    </section>
  );
}
