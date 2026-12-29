import { type CSSProperties, type ReactNode } from "react";
import styles from "./ChartFrame.module.css";
import { FillChart } from "./FillLayout";
import { Swatch, type SwatchShape } from "./Swatch";

/**
 * The chart's place in the card: one height on a phone and one on a desktop,
 * and in fullscreen what the card has left. `size="tall"` is for a chart of
 * three or more panels.
 */
export function ChartFrame({
  children,
  size = "default",
}: {
  children: ReactNode;
  size?: "default" | "tall";
}) {
  return (
    <FillChart className={styles.frame} data-size={size}>
      {children}
    </FillChart>
  );
}

export interface PanelSeries {
  label: string;
  color: string;
  shape?: SwatchShape;
}

export interface ChartPanelProps {
  /** What the panel draws. Each name has its key beside it, so no legend repeats it. */
  series: PanelSeries[];
  /** The plot's one unit: "bpm", "min/km". */
  unit?: string;
  /** Right of the names: the value that the panel stands for now. */
  value?: ReactNode;
  /** Height of the plot against the other panels'. */
  share?: number;
  /** A `ResponsiveContainer`, full width and height. */
  children: ReactNode;
}

/**
 * One plot with one unit and its name above it. Two scales in one plot make
 * the reader guess which line goes with which axis: stack two panels instead.
 * Their plots line up, because every Y axis has the width of `yAxisProps`.
 */
export function ChartPanel({
  series,
  unit,
  value,
  share = 1,
  children,
}: ChartPanelProps) {
  return (
    <section
      className={styles.panel}
      style={{ "--share": share } as CSSProperties}
    >
      <h3 className={styles.heading}>
        {series.map(({ label, color, shape }) => (
          <span key={label} className={styles.name}>
            <Swatch color={color} shape={shape} />
            {label}
          </span>
        ))}
        {unit && <span className={styles.unit}>{unit}</span>}
        {value != null && <span className={styles.value}>{value}</span>}
      </h3>
      <div className={styles.plot}>
        <div className={styles.fit}>{children}</div>
      </div>
    </section>
  );
}
