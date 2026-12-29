import {
  axisTick,
  GRID_DASHARRAY,
  getChartTokens,
  yAxisTitle,
} from "@intervals-mcp/design-system";
import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import { buildZonesA11y } from "./a11y";
import styles from "./chartView.module.css";
import { buildZoneRows } from "./normalize";
import { type ZoneSet } from "./types";
import { ZoneTooltip } from "./ZoneTooltip";

interface ZoneChartProps {
  set: ZoneSet;
  activityName: string;
  /** The activity's type: a pace set's bounds read as pace or speed by it. */
  activityType: string;
  mode?: "mobile" | "desktop";
}

/** Z1 renders lightest, deeper zones darker — effort reads left to right. */
const ZONE_OPACITIES = [0.35, 0.5, 0.65, 0.8, 1];

const SET_COLORS: Record<ZoneSet["type"], string> = {
  heartrate: "var(--chart-heartrate)",
  power: "var(--chart-power)",
  pace: "var(--chart-pace)",
};

export function ZoneChart({
  set,
  activityName,
  activityType,
  mode = "desktop",
}: ZoneChartProps) {
  const isMobile = mode === "mobile";
  const tokens = getChartTokens(mode);

  const rows = useMemo(
    () => buildZoneRows(set, activityType),
    [set, activityType],
  );
  const a11y = useMemo(
    () => buildZonesA11y(set, activityName, activityType),
    [set, activityName, activityType],
  );
  const color = SET_COLORS[set.type];
  const opacityFor = (index: number) =>
    ZONE_OPACITIES[
      Math.min(
        ZONE_OPACITIES.length - 1,
        Math.round(
          (index / Math.max(1, rows.length - 1)) * (ZONE_OPACITIES.length - 1),
        ),
      )
    ]!;

  return (
    <div className={styles.container}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          accessibilityLayer
          title={a11y.title}
          desc={a11y.desc}
          data={rows}
          margin={{
            top: isMobile ? 20 : 16,
            right: isMobile ? 8 : 16,
            // Bottom margin must fit tick label descenders; see docs/mcp-apps.md.
            bottom: 24,
            left: 0,
          }}
        >
          <CartesianGrid
            strokeDasharray={GRID_DASHARRAY}
            stroke="var(--color-border-tertiary)"
            vertical={false}
          />
          <XAxis
            dataKey="label"
            tick={axisTick(mode)}
            tickLine={false}
            axisLine={{ stroke: "var(--color-border-secondary)" }}
          />
          <YAxis
            domain={[0, "auto"]}
            tick={axisTick(mode)}
            tickLine={false}
            axisLine={false}
            width={isMobile ? "auto" : 40}
            label={yAxisTitle(mode, "min")}
          />
          <RechartsTooltip content={<ZoneTooltip color={color} />} />
          <Bar dataKey="minutes" radius={[4, 4, 0, 0]}>
            {rows.map((row, i) => (
              <Cell key={row.label} fill={color} fillOpacity={opacityFor(i)} />
            ))}
            <LabelList
              dataKey="pct"
              position="top"
              formatter={(v: string | number | boolean | null | undefined) =>
                `${v}%`
              }
              style={{
                fontSize: tokens.labelFontSize,
                fill: "var(--color-text-tertiary)",
              }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
