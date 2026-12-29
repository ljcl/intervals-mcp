import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { formatKm, formatPace, formatShortDate } from "@intervals-mcp/data";
import { Note, PillButton, SectionHeading } from "@intervals-mcp/ui";
import { type CSSProperties, useId, useMemo, useState } from "react";
import { dayTimestamp } from "./normalize";
import styles from "./RunSelectList.module.css";
import { MAX_COMPARE_RUNS, type RunSummary } from "./types";

interface RunSelectListProps {
  /** Candidate runs to choose from (already filtered to those with cadence). */
  runs: RunSummary[];
  selectedRunIds: Set<string>;
  onToggleRun: (runId: string) => void;
  /** Each chosen run's line colour, which marks its row. */
  colors: ReadonlyMap<string, string>;
  /** Which runs are not in the list; read with the whole list. */
  leftOut?: string | null;
  mode?: "mobile" | "desktop";
}

/** Runs shown before "Show all"; a phone card has room for fewer. */
const FOLDED_ROWS = { mobile: 3, desktop: 5 } as const;

/**
 * The runs to compare, newest first: one Tab stop, the arrow keys to move, and
 * a press to add or remove a run. At the limit the other rows are disabled, so
 * that the limit is visible. A chosen run is always in the list, also when it
 * is older than the rows that show.
 */
export function RunSelectList({
  runs,
  selectedRunIds,
  onToggleRun,
  colors,
  leftOut,
  mode = "desktop",
}: RunSelectListProps) {
  const headingId = useId();
  const statusId = useId();
  const [showAll, setShowAll] = useState(false);

  const ordered = useMemo(
    () => [...runs].sort((a, b) => dayTimestamp(b.date) - dayTimestamp(a.date)),
    [runs],
  );
  if (ordered.length === 0) return null;

  const atCap = selectedRunIds.size >= MAX_COMPARE_RUNS;
  const folded = FOLDED_ROWS[mode];
  const shown = showAll
    ? ordered
    : ordered.filter((run, i) => i < folded || selectedRunIds.has(run.id));

  return (
    <div className={styles.picker}>
      <SectionHeading
        note={
          <span id={statusId} aria-live="polite">
            {selectedRunIds.size} of {MAX_COMPARE_RUNS} selected
          </span>
        }
      >
        <span id={headingId}>Compare runs</span>
      </SectionHeading>
      <ToggleGroup
        multiple
        orientation="vertical"
        value={[...selectedRunIds]}
        aria-labelledby={`${headingId} ${statusId}`}
        className={styles.list}
      >
        {shown.map((run) => {
          const selected = selectedRunIds.has(run.id);
          const facts = [
            formatShortDate(run.date),
            run.distance > 0 && formatKm(run.distance * 1000, 1),
            run.averagePace != null && `${formatPace(run.averagePace)} /km`,
          ].filter(Boolean);
          const cadence = `${Math.round(run.averageCadence)} spm`;
          return (
            <Toggle
              key={run.id}
              value={run.id}
              pressed={selected}
              disabled={!selected && atCap}
              onPressedChange={() => onToggleRun(run.id)}
              className={styles.run}
              style={{ "--run": colors.get(run.id) } as CSSProperties}
              aria-label={[run.name, ...facts, cadence].join(", ")}
            >
              <span className={styles.mark} />
              <span className={styles.name}>{run.name}</span>
              <span className={styles.facts}>{facts.join(" · ")}</span>
              <span className={styles.cadence}>{cadence}</span>
            </Toggle>
          );
        })}
      </ToggleGroup>
      {leftOut && shown.length === ordered.length && <Note>{leftOut}</Note>}
      {ordered.length > folded && (
        <PillButton onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show fewer" : `Show all ${ordered.length} runs`}
        </PillButton>
      )}
    </div>
  );
}
