import { type SpeedDisplay } from "@intervals-mcp/data";
import { type ChartMode } from "@intervals-mcp/design-system";
import { BarTrack, Note, RowGrid, RowGridRow, Swatch } from "@intervals-mcp/ui";
import styles from "./PaceRows.module.css";
import {
  describeSplit,
  extremesText,
  isPartKm,
  paceScale,
  paceText,
  signedMetres,
  splitLabel,
} from "./paceRows";
import { type ChartSplitRow, type ChartSplits } from "./types";

interface SplitsViewProps {
  splits: ChartSplits;
  speed: SpeedDisplay;
  /** Show the 5 km groups in place of each km. */
  grouped: boolean;
  mode: ChartMode;
  /** Show this stretch on the streams chart. */
  onSelect: (row: ChartSplitRow) => void;
}

/** One bar for each km of a run, with its GAP, heart rate and elevation. */
export function SplitsView({
  splits,
  speed,
  grouped,
  mode,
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
  // A phone has the height for each km or for this line. The rows name the two.
  const extremes =
    mode === "mobile" && !grouped ? null : extremesText(splits, speed);

  return (
    <>
      {extremes && <Note>{extremes}</Note>}
      <RowGrid
        label={grouped ? "5 km groups" : "Km splits"}
        columns={[
          "auto auto minmax(60px, 1fr)",
          hasHr && "auto",
          hasElevation && "auto",
        ]
          .filter(Boolean)
          .join(" ")}
        head={[
          "Km",
          "Pace",
          hasGap && (
            <span className={styles.key}>
              <Swatch color="var(--color-text-primary)" shape="mark" />
              grade-adjusted
            </span>
          ),
          ...(hasHr ? ["bpm"] : []),
          ...(hasElevation ? ["Rise"] : []),
        ]}
      >
        {rows.map((row, i) => (
          <RowGridRow
            key={row.startM}
            label={`${describeSplit(row, speed, markOf(i))}. Show on the chart`}
            onClick={() => onSelect(row)}
          >
            <span className={styles.label}>
              {splitLabel(row)}
              {markOf(i) && <span className={styles.rank}>{markOf(i)}</span>}
            </span>
            <span className={styles.pace}>
              {paceText(row.paceSecPerKm, speed)}
            </span>
            <PaceBar
              to={scale(row.paceSecPerKm)}
              mark={scale(row.gapPaceSecPerKm)}
              faint={isPartKm(row)}
            />
            {hasHr && <span>{row.avgHr ?? "—"}</span>}
            {hasElevation && <span>{signedMetres(row.elevationChangeM)}</span>}
          </RowGridRow>
        ))}
      </RowGrid>
    </>
  );
}

/** The bar of a pace: the faster, the longer. No pace has no bar. */
export function PaceBar({
  to,
  mark,
  faint,
}: {
  to: number | null;
  mark: number | null;
  faint?: boolean;
}) {
  return (
    <BarTrack
      to={to ?? 0}
      mark={mark ?? undefined}
      faint={faint}
      color="var(--chart-pace)"
    />
  );
}
