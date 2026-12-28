import { formatShortDate } from "@intervals-mcp/data";
import { type AskClaude, AskNote } from "@intervals-mcp/ui";
import { type LoadRow } from "./normalize";
import { type WeekRun } from "./types";
import { WeekDetails, weekHeading } from "./WeekDetails";
import styles from "./WeekPanel.module.css";

interface WeekPanelProps {
  rows: LoadRow[];
  /** Index in `rows` of the week shown. */
  index: number;
  onSelect: (weekStarting: string) => void;
  claude: AskClaude;
}

/** The message a tap on a run sends. The id makes the run certain. */
export function openRunMessage(run: WeekRun): string {
  return `Open the chart for my run "${run.name}" on ${formatShortDate(run.date, "full")} (activity ${run.id}).`;
}

/**
 * The week a finger chose, under the chart: a tooltip on a phone hides the
 * bars and goes away with the next touch. The arrows give the keyboard, and a
 * thumb on a narrow bar, a way to every week.
 */
export function WeekPanel({ rows, index, onSelect, claude }: WeekPanelProps) {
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
  const canOpen = claude.available && runs.some((run) => run.id);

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
          <>
            <ul className={styles.runs} aria-label="Runs">
              {runs.map((run, i) => {
                const cells = (
                  <>
                    <span className={styles.day}>
                      {formatShortDate(run.date)}
                    </span>
                    <span className={styles.name}>{run.name}</span>
                    <span className={styles.km}>{run.km} km</span>
                  </>
                );
                return (
                  <li key={run.id ?? i}>
                    {claude.available && run.id ? (
                      <button
                        type="button"
                        className={styles.run}
                        aria-label={`Ask Claude to open ${run.name}, ${formatShortDate(run.date)}, ${run.km} km`}
                        onClick={() => claude.ask(openRunMessage(run))}
                      >
                        {cells}
                      </button>
                    ) : (
                      <span className={styles.run}>{cells}</span>
                    )}
                  </li>
                );
              })}
            </ul>
            {canOpen && (
              <>
                <p className={styles.none}>
                  Tap a run to ask Claude to open its chart.
                </p>
                <AskNote note={claude.note} />
              </>
            )}
          </>
        )
      )}
    </section>
  );
}
