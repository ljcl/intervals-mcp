import {
  BarTrack,
  PillButton,
  RowGrid,
  RowGridRow,
  VisuallyHidden,
} from "@intervals-mcp/ui";
import { useState } from "react";
import { describeKmRow } from "./a11y";
import styles from "./KmRows.module.css";
import { type RunSide } from "./runSides";
import { type KmRow } from "./types";

/** Past this many km the rest waits for a tap: a host clips a tall card. */
export const MAX_KM_ROWS = 12;

/** Shorter than this, the longest bar does not fill the track. */
const MIN_BAR_SCALE_S = 10;

const signed = (value: number, digits = 0) =>
  `${value > 0 ? "+" : ""}${value.toFixed(digits)}`;

interface KmRowsProps {
  rows: KmRow[];
  sides: [RunSide, RunSide];
  /** Room for both paces and the efficiency beside the bar. */
  wide: boolean;
}

/**
 * The difference in each km the two runs share. A bar leaves the middle toward
 * the run that was faster, in that run's color.
 */
export function KmRows({ rows, sides, wide }: KmRowsProps) {
  const [all, setAll] = useState(false);
  const [first, second] = sides;
  const scale = Math.max(
    MIN_BAR_SCALE_S,
    ...rows.map((row) => Math.abs(row.pace_delta_sec_per_km ?? 0)),
  );
  const shown = all ? rows : rows.slice(0, MAX_KM_ROWS);
  const directions = (
    <span className={styles.directions}>
      <span>{second.label} faster</span>
      <span>{first.label} faster</span>
    </span>
  );
  const number = (text: string | false | null) => (
    <span className={styles.number} aria-hidden="true">
      {text}
    </span>
  );

  return (
    <div className={styles.box}>
      <RowGrid
        dense
        label={`Each km, ${second.label.toLowerCase()} against ${first.label.toLowerCase()}`}
        columns={
          wide
            ? "auto auto auto minmax(0, 1fr) auto auto auto"
            : "auto minmax(0, 1fr) auto auto"
        }
        head={
          wide
            ? [
                "Km",
                <span key="a" className={styles.number}>
                  {first.label}
                </span>,
                <span key="b" className={styles.number}>
                  {second.label}
                </span>,
                directions,
                <span key="pace" className={styles.number}>
                  Pace
                </span>,
                <span key="hr" className={styles.number}>
                  Heart rate
                </span>,
                "Efficiency",
              ]
            : [
                "Km",
                directions,
                <span key="pace" className={styles.number}>
                  Pace
                </span>,
                "HR",
              ]
        }
      >
        {shown.map((row) => {
          const pace = row.pace_delta_sec_per_km;
          const hr = row.hr_delta_bpm;
          const efficiency = row.efficiency_delta_pct;
          return (
            <RowGridRow key={row.km}>
              <span className={styles.km}>
                <span aria-hidden="true">{row.km}</span>
                <VisuallyHidden>{describeKmRow(row, sides)}</VisuallyHidden>
              </span>
              {wide && number(row.pace_1_min_per_km)}
              {wide && number(row.pace_2_min_per_km)}
              <BarTrack
                from={0.5}
                to={0.5 + (pace ?? 0) / (2 * scale)}
                zero={0.5}
                color={(pace ?? 0) < 0 ? second.color : first.color}
              />
              {number(pace !== null && `${signed(pace)} s`)}
              {number(hr !== null && `${signed(hr)} bpm`)}
              {wide &&
                number(efficiency !== null && `${signed(efficiency, 1)}%`)}
            </RowGridRow>
          );
        })}
      </RowGrid>
      {rows.length > MAX_KM_ROWS && (
        <div className={styles.more}>
          <PillButton onClick={() => setAll(!all)}>
            {all
              ? `Show the first ${MAX_KM_ROWS} km`
              : `Show all ${rows.length} km`}
          </PillButton>
        </div>
      )}
    </div>
  );
}
