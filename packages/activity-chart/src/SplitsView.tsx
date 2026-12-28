import { type SpeedDisplay } from "@intervals-mcp/data";
import { PillButton } from "@intervals-mcp/ui";
import { type CSSProperties } from "react";
import styles from "./PaceRows.module.css";
import {
  describeSplit,
  extremesText,
  paceScale,
  paceText,
  signedMetres,
  splitLabel,
} from "./paceRows";
import { type ChartSplitRow, type ChartSplits } from "./types";

/** Past this many km the list opens in 5 km groups: Claude clips a tall card. */
export const MAX_INLINE_SPLITS = 12;

interface SplitsViewProps {
  splits: ChartSplits;
  speed: SpeedDisplay;
  /** Show the 5 km groups in place of each km. */
  grouped: boolean;
  onGroupedChange: (grouped: boolean) => void;
  /** Show this stretch on the streams chart. */
  onSelect: (row: ChartSplitRow) => void;
}

/** One bar for each km of a run, with its GAP, heart rate and elevation. */
export function SplitsView({
  splits,
  speed,
  grouped,
  onGroupedChange,
  onSelect,
}: SplitsViewProps) {
  const rows = grouped ? splits.groups : splits.rows;
  const scale = paceScale(
    rows.flatMap((row) => [row.paceSecPerKm, row.gapPaceSecPerKm]),
  );
  const has = (key: "gapPaceSecPerKm" | "avgHr" | "elevationChangeM") =>
    rows.some((row) => row[key] !== null);
  const hasGap = has("gapPaceSecPerKm");
  const hasHr = has("avgHr");
  const hasElevation = has("elevationChangeM");
  const markOf = (index: number) =>
    grouped || splits.fastest === splits.slowest
      ? null
      : index + 1 === splits.fastest
        ? "fastest"
        : index + 1 === splits.slowest
          ? "slowest"
          : null;
  const extremes = extremesText(splits, speed);

  return (
    <div
      className={styles.rows}
      data-hr={hasHr || undefined}
      data-last={hasElevation || undefined}
    >
      {splits.verdict && <p className={styles.verdict}>{splits.verdict}</p>}
      {extremes && <p className={styles.note}>{extremes}</p>}
      <div className={styles.head} aria-hidden="true">
        <span>Km</span>
        <span>Pace</span>
        <span className={styles.key}>
          {hasGap && (
            <>
              <span className={styles.keyMark} /> grade-adjusted
            </>
          )}
        </span>
        {hasHr && <span>bpm</span>}
        {hasElevation && <span>Elev</span>}
      </div>
      <ol
        className={styles.list}
        aria-label={grouped ? "5 km groups" : "Km splits"}
      >
        {rows.map((row, i) => {
          const mark = markOf(i);
          const bar = scale(row.paceSecPerKm);
          const gap = scale(row.gapPaceSecPerKm);
          return (
            <li key={row.startM}>
              <button
                type="button"
                className={styles.row}
                data-interactive=""
                onClick={() => onSelect(row)}
                aria-label={`${describeSplit(row, speed, mark)}. Show on the chart`}
              >
                <span className={styles.label}>{splitLabel(row)}</span>
                <span className={styles.pace}>
                  {paceText(row.paceSecPerKm, speed)}
                </span>
                <span className={styles.track}>
                  {bar !== null && (
                    <span
                      className={styles.bar}
                      data-partial={row.partial || undefined}
                      style={{ "--bar": `${bar}%` } as CSSProperties}
                    >
                      {mark ??
                        (row.endM - row.startM < 1000 ? "partial" : null)}
                    </span>
                  )}
                  {gap !== null && (
                    <span
                      className={styles.mark}
                      style={{ "--at": `${gap}%` } as CSSProperties}
                    />
                  )}
                </span>
                {hasHr && <span>{row.avgHr ?? "—"}</span>}
                {hasElevation && (
                  <span>{signedMetres(row.elevationChangeM)}</span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
      {splits.rows.length > MAX_INLINE_SPLITS && (
        <div className={styles.more}>
          <PillButton onClick={() => onGroupedChange(!grouped)}>
            {grouped
              ? `Show all ${splits.rows.length} km splits`
              : "Show 5 km groups"}
          </PillButton>
        </div>
      )}
    </div>
  );
}
