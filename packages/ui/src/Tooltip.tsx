import { type ReactNode } from "react";
import { Swatch, type SwatchShape } from "./Swatch";
import styles from "./Tooltip.module.css";

interface TooltipProps {
  timestamp?: string;
  children: ReactNode;
}

export function Tooltip({ timestamp, children }: TooltipProps) {
  return (
    <div className={styles.tooltip}>
      {timestamp && <div className={styles.timestamp}>{timestamp}</div>}
      {children}
    </div>
  );
}

interface TooltipEntryProps {
  /** Left out for a value with no mark on the chart, which gets no key. */
  color?: string;
  shape?: SwatchShape;
  label: string;
  value: string;
  unit?: string;
}

export function TooltipEntry({
  color,
  shape,
  label,
  value,
  unit,
}: TooltipEntryProps) {
  return (
    <div className={styles.entry}>
      {color && <Swatch color={color} shape={shape} />}
      <span className={styles.value}>
        <span className={styles.valueBold}>{value}</span>{" "}
        <span className={styles.unit}>
          {unit} {label}
        </span>
      </span>
    </div>
  );
}
