import { Skeleton, Swatch } from "@intervals-mcp/ui";
import { useState } from "react";
import styles from "./CompareTable.module.css";
import { type CompareRow } from "./compareRows";
import { type RunSide } from "./runSides";

interface CompareTableProps {
  sides: [RunSide, RunSide];
  rows: CompareRow[];
  /** The numbers are on their way: a skeleton holds their place. */
  loading?: boolean;
  /** Rows to start with, on a card that a phone would clip. All of them if not set. */
  foldedRows?: number;
  /** "HR" for heart rate, which leaves the numbers their room on a phone. */
  short?: boolean;
  /** Which lines are off the chart, when there is a chart to take them off. */
  hidden?: { a: boolean; b: boolean };
  onToggle: (side: "a" | "b") => void;
}

/**
 * The two activities side by side. A column head is the key of its color, and
 * over a chart it also shows and hides its line.
 */
export function CompareTable({
  sides,
  rows,
  loading = false,
  foldedRows,
  short = false,
  hidden,
  onToggle,
}: CompareTableProps) {
  const [open, setOpen] = useState(false);
  const folds = foldedRows !== undefined && rows.length > foldedRows + 1;
  const shown = folds && !open ? rows.slice(0, foldedRows) : rows;
  const more = rows.slice(foldedRows).map((row) => row.label);

  return (
    <div className={styles.box}>
      <table className={styles.table}>
        <colgroup>
          <col className={styles.metricCol} />
          <col />
          <col />
          <col className={styles.changeCol} />
        </colgroup>
        <thead>
          <tr>
            <td />
            {sides.map((side) => (
              <th key={side.key} scope="col">
                {hidden ? (
                  <button
                    type="button"
                    className={styles.head}
                    aria-pressed={!hidden[side.key]}
                    aria-label={`Show ${side.fullName}`}
                    onClick={() => onToggle(side.key)}
                  >
                    <HeadText side={side} />
                  </button>
                ) : (
                  <div className={styles.head}>
                    <HeadText side={side} />
                  </div>
                )}
              </th>
            ))}
            {rows.length > 0 ? (
              <th scope="col" className={styles.changeHead}>
                Change
              </th>
            ) : (
              <td />
            )}
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <tr key={row.key} data-row={row.key}>
              <th scope="row">
                {short && row.key === "hr" ? "HR" : row.label}
                {row.unit && <span className={styles.unit}> {row.unit}</span>}
              </th>
              <td>{row.a}</td>
              <td>{row.b}</td>
              <td>
                {row.change && <span>{row.change}</span>}
                {row.change && row.word && (
                  <span className={styles.word}> {row.word}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {loading && <Skeleton variant="bar" />}
      {folds && (
        <button
          type="button"
          className={styles.more}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Fewer numbers" : `More: ${more.join(", ").toLowerCase()}`}
        </button>
      )}
    </div>
  );
}

function HeadText({ side }: { side: RunSide }) {
  return (
    <>
      <span className={styles.number}>
        <Swatch color={side.color} />
        {side.label}
      </span>
      {side.showName && (
        <span className={styles.name} title={side.name}>
          {side.name}
        </span>
      )}
      {side.date && <span className={styles.date}>{side.date}</span>}
    </>
  );
}
