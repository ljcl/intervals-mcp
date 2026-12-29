import {
  computeZoneStats,
  PACE_ZONES,
  type PaceZone,
} from "@intervals-mcp/data";
import {
  axisTick,
  GRID_DASHARRAY,
  getChartTokens,
  yAxisTitle,
} from "@intervals-mcp/design-system";
import { EmptyState } from "@intervals-mcp/ui";
import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ErrorBar,
  LabelList,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import { buildZonesA11y } from "./a11y";
import styles from "./chartView.module.css";
import { buildZoneRows, shortZoneLabel, zoneOpacities } from "./normalize";
import { type RunSummary } from "./types";

interface ZonesViewProps {
  activities: RunSummary[];
  /** The feed's pace zones; the fixed `PACE_ZONES` when it has none. */
  zones?: PaceZone[];
  mode?: "mobile" | "desktop";
}

export function ZonesView({
  activities,
  zones = PACE_ZONES,
  mode = "desktop",
}: ZonesViewProps) {
  const isMobile = mode === "mobile";
  const tokens = getChartTokens(mode);

  const zoneStats = useMemo(
    () => computeZoneStats(activities, zones),
    [activities, zones],
  );
  const opacities = useMemo(() => zoneOpacities(zones), [zones]);

  const chartData = useMemo(() => buildZoneRows(zoneStats), [zoneStats]);

  const a11y = useMemo(() => buildZonesA11y(chartData), [chartData]);

  if (chartData.length === 0) {
    return <EmptyState>No runs with cadence data in this period.</EmptyState>;
  }

  return (
    <div className={styles.container}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          accessibilityLayer
          title={a11y.title}
          desc={a11y.desc}
          data={chartData}
          margin={{
            top: isMobile ? 20 : 16,
            right: isMobile ? 8 : 16,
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
            dataKey="zone"
            tickFormatter={shortZoneLabel}
            interval={0}
            tick={axisTick(mode)}
            tickLine={false}
            axisLine={{ stroke: "var(--color-border-secondary)" }}
          />
          <YAxis
            domain={["auto", "auto"]}
            tick={axisTick(mode)}
            tickLine={false}
            axisLine={false}
            width={isMobile ? "auto" : 40}
            label={yAxisTitle(mode, "spm")}
          />
          <Bar dataKey="mean" radius={[4, 4, 0, 0]}>
            {chartData.map((row) => (
              <Cell
                key={row.zone}
                fill="var(--chart-cadence)"
                fillOpacity={opacities[row.zoneIndex] ?? 0.4}
              />
            ))}
            <ErrorBar
              dataKey="error"
              direction="y"
              width={tokens.errorBarWidth}
              stroke="var(--color-text-tertiary)"
              strokeWidth={1.5}
            />
            <LabelList
              dataKey="count"
              position="top"
              formatter={(v: string | number | boolean | null | undefined) =>
                `n=${v}`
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
