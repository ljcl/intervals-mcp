import { type CSSProperties, type ReactNode } from "react";
import styles from "./Rows.module.css";

/** Heading of a part under the chart. An `h3`: the card's title is the `h2`. */
export function SectionHeading({
  children,
  note,
}: {
  children: ReactNode;
  /** Beside the heading, quieter: "last 4 weeks". */
  note?: ReactNode;
}) {
  return (
    <div className={styles.headingRow}>
      <h3 className={styles.heading}>{children}</h3>
      {note != null && <span className={styles.headingNote}>{note}</span>}
    </div>
  );
}

export interface RowGridProps {
  /**
   * CSS grid columns, shared by the heads and every row, so that the numbers
   * line up: `"auto auto minmax(60px, 1fr) auto"`.
   */
  columns: string;
  /** Column names. A screen reader does not get them: name the value in the row. */
  head?: ReactNode[];
  /** The list's accessible name: "Kilometre splits". */
  label: string;
  /** Lower rows, for a long list that is read and not tapped. */
  dense?: boolean;
  children: ReactNode;
}

/** A list of rows on one grid: splits, reps, zones, weeks. */
export function RowGrid({
  columns,
  head,
  label,
  dense,
  children,
}: RowGridProps) {
  return (
    <div
      className={styles.grid}
      data-dense={dense || undefined}
      style={{ "--columns": columns } as CSSProperties}
    >
      {head && (
        <div className={styles.head} aria-hidden="true">
          {head.map((cell, i) => (
            // The columns do not move.
            // biome-ignore lint/suspicious/noArrayIndexKey: a head has no id
            <span key={i}>{cell}</span>
          ))}
        </div>
      )}
      {/* The role: Safari drops a list with no marker from the tree. */}
      {/* biome-ignore lint/a11y/noRedundantRoles: see above */}
      <ul className={styles.list} role="list" aria-label={label}>
        {children}
      </ul>
    </div>
  );
}

export interface RowGridRowProps {
  /** One element per column. */
  children: ReactNode;
  /** Makes the whole row a button. */
  onClick?: () => void;
  /** The button's accessible name, which says what a press does. */
  label?: string;
  selected?: boolean;
}

export function RowGridRow({
  children,
  onClick,
  label,
  selected,
}: RowGridRowProps) {
  return (
    <li className={styles.item}>
      {onClick ? (
        <button
          type="button"
          className={styles.row}
          data-interactive=""
          data-selected={selected || undefined}
          aria-label={label}
          aria-pressed={selected}
          onClick={onClick}
        >
          {children}
        </button>
      ) : (
        <div className={styles.row} data-selected={selected || undefined}>
          {children}
        </div>
      )}
    </li>
  );
}

/** A bar in a row. Every position is a share of the track, 0 to 1. */
export interface BarTrackProps {
  /** Where the bar starts: 0, or the middle for a signed value. */
  from?: number;
  to: number;
  color: string;
  /** An upright tick across the bar, such as a grade-adjusted pace. */
  mark?: number;
  /** The line that a signed bar starts from. */
  zero?: number;
  /** A value that is not ranked with the others, such as a part km. */
  faint?: boolean;
}

const pct = (share: number) => `${Math.min(Math.max(share, 0), 1) * 100}%`;

/** Decorative: the row says the number in text. */
export function BarTrack({
  from = 0,
  to,
  color,
  mark,
  zero,
  faint,
}: BarTrackProps) {
  const [start, end] = from <= to ? [from, to] : [to, from];
  return (
    <span className={styles.track} aria-hidden="true">
      <span
        className={styles.bar}
        data-faint={faint || undefined}
        style={{ left: pct(start), right: pct(1 - end), background: color }}
      />
      {zero !== undefined && (
        <span className={styles.zero} style={{ left: pct(zero) }} />
      )}
      {mark !== undefined && (
        <span className={styles.mark} style={{ left: pct(mark) }} />
      )}
    </span>
  );
}
