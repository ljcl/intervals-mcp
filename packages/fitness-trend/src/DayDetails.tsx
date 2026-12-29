import { formatSignedTsb } from "@intervals-mcp/data";
import { TooltipEntry } from "@intervals-mcp/ui";
import styles from "./DayDetails.module.css";
import { type ChartRow } from "./normalize";

export interface DayDetailsProps {
  row: Partial<ChartRow>;
  /** True when the forward half is a solved taper rather than rest. */
  planned?: boolean;
  /** Names a forward day with no taper: "Rest projection" or "Calendar plan projection". */
  projection?: (date: string) => string;
}

/**
 * One day's numbers: the desktop tooltip and the row under the chart on a
 * phone show the same ones. A projected day has no recorded `ctl`, so it
 * reads its values off the `plan*` keys and says which it is: a number that
 * looks recorded but is prescribed would be the worst outcome.
 */
export function DayDetails({ row, planned, projection }: DayDetailsProps) {
  const recorded = row.ctl != null;
  const ctl = recorded ? row.ctl : row.planCtl;
  const atl = recorded ? row.atl : row.planAtl;
  const tsb = recorded ? row.tsb : row.planTsb;
  const load = recorded ? row.load : row.planLoad;

  return (
    <>
      {!recorded && (
        <div className={styles.projected}>
          {planned
            ? "Planned"
            : row.date && projection
              ? projection(row.date)
              : "Rest projection"}
        </div>
      )}
      {ctl != null && (
        <TooltipEntry
          color="var(--chart-pace)"
          label="Fitness"
          value={`${ctl}`}
          unit=""
        />
      )}
      {atl != null && (
        <TooltipEntry
          color="var(--chart-heartrate)"
          label="Fatigue"
          value={`${atl}`}
          unit=""
        />
      )}
      {tsb != null && (
        <TooltipEntry
          color="var(--chart-power)"
          label="Form"
          value={formatSignedTsb(tsb)}
          unit=""
        />
      )}
      {load != null && load > 0 && (
        <TooltipEntry
          color="var(--color-text-tertiary)"
          label={recorded ? "Load" : "Planned load"}
          value={`${load}`}
          unit=""
        />
      )}
    </>
  );
}
