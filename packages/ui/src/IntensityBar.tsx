import { formatShare } from "./formatShare";
import styles from "./IntensityBar.module.css";
import { Swatch } from "./Swatch";

export interface IntensityBarProps {
  /** `intensitySplit` from `@intervals-mcp/data`: shares of 0 to 100. */
  split: { easyPct: number; moderatePct: number; hardPct: number };
}

const PARTS = [
  { key: "easyPct", name: "Easy", color: "var(--chart-intensity-easy)" },
  {
    key: "moderatePct",
    name: "Moderate",
    color: "var(--chart-intensity-moderate)",
  },
  { key: "hardPct", name: "Hard", color: "var(--chart-intensity-hard)" },
] as const;

/**
 * Easy, moderate and hard time as one bar, with the three shares in text. The
 * colors are one hue from pale to dark: hard is more, not bad.
 */
export function IntensityBar({ split }: IntensityBarProps) {
  return (
    <div className={styles.box}>
      <div className={styles.bar} aria-hidden="true">
        {PARTS.map(
          ({ key, color }) =>
            split[key] > 0 && (
              <span
                key={key}
                style={{ flexGrow: split[key], background: color }}
              />
            ),
        )}
      </div>
      <dl className={styles.shares}>
        {PARTS.map(({ key, name, color }) => (
          <div key={key} className={styles.share}>
            <dt className={styles.name}>
              <Swatch color={color} shape="bar" />
              {name}
            </dt>
            <dd className={styles.value}>{formatShare(split[key])}</dd>
          </div>
        ))}
      </dl>
      <p className={styles.rule}>
        Easy is zones 1-2, moderate 3, hard 4 and up.
      </p>
    </div>
  );
}
