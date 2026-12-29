import {
  formatDurationShort,
  formatKm,
  formatShortDate,
} from "@intervals-mcp/data";
import {
  type AskClaude,
  AskDay,
  capitalised,
  IntensityBar,
  Note,
  RowGrid,
  RowGridRow,
  useFill,
} from "@intervals-mcp/ui";
import { type ReactNode } from "react";
import {
  askAboutWeek,
  buildLoadBreakdown,
  cardText,
  formatKmTotal,
  type LoadRow,
  openRunMessage,
  weekHeading,
} from "./normalize";
import styles from "./WeekPanel.module.css";

interface WeekPanelProps {
  rows: LoadRow[];
  /** The week shown, one of `rows`. */
  week: LoadRow;
  onSelect: (weekStarting: string) => void;
  claude: AskClaude;
  runOnly: boolean;
  mode: "mobile" | "desktop";
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <span>
    {name} <span className={styles.value}>{children}</span>
  </span>
);

/** What the bars show, in one line, so that a step moves nothing. */
function WeekLine({ week }: { week: LoadRow }) {
  return (
    <div className={styles.line}>
      {week.partialLabel && <span>{capitalised(week.partialLabel)}</span>}
      <span>
        <span className={styles.value}>{formatKmTotal(week.distanceKm)}</span>{" "}
        km
      </span>
      {week.timeHours > 0 && (
        <span className={styles.value}>
          {formatDurationShort(week.timeHours * 3600)}
        </span>
      )}
      <span>
        <span className={styles.value}>{week.load.toLocaleString()}</span> load
      </span>
    </div>
  );
}

/** The rest of the week's numbers. */
function WeekFacts({ week }: { week: LoadRow }) {
  const breakdown = buildLoadBreakdown(week);
  return (
    <div className={styles.line}>
      {week.longRun && (
        <span>
          <Fact name="Longest run">{formatKm(week.longRun.km * 1000)}</Fact>,{" "}
          {Math.round(week.longRun.pct)}% of the week
        </span>
      )}
      {week.elevationM > 0 && (
        <Fact name="Climb">{week.elevationM.toLocaleString()} m</Fact>
      )}
      {week.trendKm !== null && (
        <Fact name="3-week trend">{formatKmTotal(week.trendKm)} km</Fact>
      )}
      {breakdown.length > 1 &&
        breakdown.map(({ type, load }) => (
          <Fact key={type} name={`${type} load`}>
            {load.toLocaleString()}
          </Fact>
        ))}
    </div>
  );
}

/**
 * The chosen week under the chart: a tooltip hides the bars, and on a phone it
 * goes away with the next touch. The rest of the week is folded on an inline
 * phone card, which has no room for it.
 */
export function WeekPanel({
  rows,
  week,
  onSelect,
  claude,
  runOnly,
  mode,
}: WeekPanelProps) {
  const roomy = useFill() !== null || mode === "desktop";
  const runs = week.runList ?? [];
  const summary = [
    `${week.runs} ${week.runs === 1 ? "run" : "runs"}`,
    week.intensity && `${Math.round(week.intensity.easyPct)}% easy`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className={styles.panel} aria-label="Selected week">
      <AskDay
        claude={claude}
        dates={rows.map((row) => row.weekStarting)}
        date={week.weekStarting}
        unit="week"
        heading={weekHeading(week)}
        label={`Ask Claude about the week of ${week.weekLabel}`}
        message={(monday) => askAboutWeek(monday, runOnly)}
        onSelect={onSelect}
      >
        <WeekLine week={week} />
      </AskDay>
      {week.warningReasons.map((reason) => (
        <Note key={reason} tone="care">
          {cardText(reason)}
        </Note>
      ))}
      {week.runs === 0 ? (
        <div className={styles.numbers}>
          <p className={styles.hint}>No runs this week.</p>
          <WeekFacts week={week} />
        </div>
      ) : (
        <details className={styles.week} open={roomy}>
          <summary className={styles.summary}>{summary}</summary>
          <div className={styles.details}>
            {runs.length > 0 && (
              <div>
                <RowGrid label="Runs" columns="auto minmax(0, 1fr) auto">
                  {runs.map((run, i) => {
                    const { id, name, date, km } = run;
                    const day = formatShortDate(date);
                    const distance = formatKm(km * 1000);
                    return (
                      <RowGridRow
                        key={id ?? i}
                        {...(claude.available &&
                          id && {
                            label: `Ask Claude to open ${name}, ${day}, ${distance}`,
                            onClick: () => claude.ask(openRunMessage(run)),
                          })}
                      >
                        <span>{day}</span>
                        <span className={styles.name}>{name}</span>
                        <span>{distance}</span>
                      </RowGridRow>
                    );
                  })}
                </RowGrid>
                {claude.available && runs.some((run) => run.id) && (
                  <p className={styles.hint}>
                    Press a run to ask Claude to open its chart.
                  </p>
                )}
              </div>
            )}
            <div className={styles.numbers}>
              {week.intensity ? (
                <IntensityBar split={week.intensity} />
              ) : (
                <p className={styles.hint}>
                  No run this week has heart rate zone times.
                </p>
              )}
              <WeekFacts week={week} />
            </div>
          </div>
        </details>
      )}
    </section>
  );
}
