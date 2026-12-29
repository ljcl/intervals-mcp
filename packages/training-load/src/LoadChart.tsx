import {
  barCursor,
  CHART_MARGIN,
  getChartTokens,
  gridProps,
  xAxisProps,
  yAxisProps,
} from "@intervals-mcp/design-system";
import {
  ChartFrame,
  ChartPanel,
  EmptyState,
  type PanelSeries,
} from "@intervals-mcp/ui";
import { type MouseEvent, useMemo } from "react";
import {
  Bar,
  BarStack,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Tooltip as RechartsTooltip,
  ReferenceArea,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import { buildLoadA11y } from "./a11y";
import styles from "./LoadChart.module.css";
import { LoadTooltip } from "./LoadTooltip";
import {
  buildLoadRows,
  countWarningWeeks,
  isPastWindow,
  isRunType,
  type LoadRow,
  loadTypes,
} from "./normalize";
import { type TrainingLoadData } from "./types";

/** Cross-training: load's own hue, lighter, on the same scale as the runs. */
const OTHER_SPORTS =
  "color-mix(in srgb, var(--chart-load) 55%, var(--color-background-primary))";

/** Room for the sign above a spike bar that reaches the top of the plot. */
const DISTANCE_MARGIN = { ...CHART_MARGIN, top: 16 };

/** A partial week: its days so far, not a drop. */
const PARTIAL = { fillOpacity: 0.35, strokeDasharray: "3 2" } as const;

export interface LoadChartProps {
  data: TrainingLoadData;
  /** Draw the rolling-average trend line. */
  showTrend: boolean;
  /** Mark volume-spike weeks. */
  showWarnings: boolean;
  /** Draw the panel of weekly training load. */
  showLoad: boolean;
  mode?: "mobile" | "desktop";
  /** Monday of the week that the panel under the chart shows. */
  selectedWeek?: string | null;
  onSelectWeek?: (weekStarting: string) => void;
}

/**
 * The week whose column was pressed, its date label included. Measured here:
 * for a press outside the plot, Recharts reports the week of the press before
 * it.
 */
function pressedWeek(
  event: MouseEvent<Element>,
  rows: LoadRow[],
): LoadRow | undefined {
  const plot = event.currentTarget
    .querySelector(".recharts-cartesian-grid")
    ?.getBoundingClientRect();
  if (!plot?.width) return undefined;
  const across = (event.clientX - plot.left) / plot.width;
  return rows[Math.floor(across * rows.length)];
}

/** One `Cell` per week, so that a partial week is light and dashed. */
const weekCells = (
  rows: LoadRow[],
  fillOf: (row: LoadRow) => string,
  strokeOf = fillOf,
) =>
  rows.map((row) => (
    <Cell
      key={row.weekStarting}
      fill={fillOf(row)}
      stroke={row.inProgress ? strokeOf(row) : undefined}
      {...(row.inProgress && PARTIAL)}
    />
  ));

/** The sign above a spike week, so that color is not alone. */
function spikeSign(rows: LoadRow[]) {
  return ({
    index = -1,
    x,
    y,
    width,
  }: {
    index?: number;
    x?: number | string;
    y?: number | string;
    width?: number | string;
  }) => {
    if (!rows[index]?.warning) return null;
    const left = Number(x) + Number(width) / 2;
    return (
      <path
        className={styles.spike}
        d={`M${left} ${Number(y) - 13}l5.5 10h-11zM${left} ${Number(y) - 9.5}v3`}
      />
    );
  };
}

/**
 * Two panels on one week axis: how far, and how hard. The distance counts runs
 * only, so it is the load panel that follows the scope.
 */
export function LoadChart({
  data,
  showTrend,
  showWarnings,
  showLoad,
  mode = "desktop",
  selectedWeek = null,
  onSelectWeek,
}: LoadChartProps) {
  const { weeks } = data;
  const isMobile = mode === "mobile";
  const past = isPastWindow(data);
  const rows = useMemo(() => buildLoadRows(weeks, !past), [weeks, past]);
  const types = useMemo(() => loadTypes(weeks), [weeks]);
  const a11y = useMemo(
    () =>
      buildLoadA11y(data, { showTrend, showWarnings, showLoad }, selectedWeek),
    [data, showTrend, showWarnings, showLoad, selectedWeek],
  );

  if (rows.length === 0) {
    return <EmptyState>No runs in this period.</EmptyState>;
  }

  const selectedLabel = rows.find(
    (row) => row.weekStarting === selectedWeek,
  )?.weekLabel;
  const chart = {
    // With no tooltip its arrow keys would move dots that nothing explains.
    accessibilityLayer: !isMobile,
    data: rows,
    syncId: "training-load",
    onClick: (_: unknown, event: MouseEvent<Element>) => {
      const week = pressedWeek(event, rows);
      if (week) onSelectWeek?.(week.weekStarting);
    },
  };
  // The column, not the bar: a week with no run has no bar.
  const selection = selectedLabel && (
    <ReferenceArea
      x1={selectedLabel}
      x2={selectedLabel}
      fill="var(--color-text-primary)"
      fillOpacity={0.08}
      // The last column ends at the plot's edge, where a rounding error of the
      // default ("discard") drops it.
      ifOverflow="visible"
    />
  );
  const distanceSeries: PanelSeries[] = [
    {
      label: "Run distance, km",
      color: "var(--chart-distance)",
      shape: "bar",
    },
  ];
  if (showTrend)
    distanceSeries.push({ label: "3-week trend", color: "var(--chart-trend)" });
  if (showWarnings && countWarningWeeks(weeks) > 0)
    distanceSeries.push({
      label: "Spike",
      color: "var(--chart-warning)",
      shape: "bar",
    });
  const loadSeries: PanelSeries[] = [
    { label: "Run load", color: "var(--chart-load)", shape: "bar" },
  ];
  if (types.some((type) => !isRunType(type)))
    loadSeries.push({
      label: "Other sports",
      color: OTHER_SPORTS,
      shape: "bar",
    });

  return (
    <div className={styles.chart}>
      <ChartFrame>
        <ChartPanel
          share={3}
          series={distanceSeries}
          value={
            // A phone has no room for it: the panel under the chart says it.
            !isMobile && rows.some((row) => row.inProgress)
              ? `Dashed: ${past ? "partial week" : "this week so far"}`
              : undefined
          }
        >
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              {...chart}
              title={a11y.title}
              desc={a11y.desc}
              // Without dates below it, half of the "0" hangs under the plot.
              margin={
                showLoad ? { ...DISTANCE_MARGIN, bottom: 8 } : DISTANCE_MARGIN
              }
            >
              <CartesianGrid {...gridProps} />
              <XAxis
                {...xAxisProps(mode)}
                dataKey="weekLabel"
                hide={showLoad}
              />
              <YAxis
                {...yAxisProps}
                domain={[0, "auto"]}
                tickCount={4}
                interval={0}
              />
              {selection}
              {!isMobile && (
                <RechartsTooltip
                  cursor={barCursor}
                  // One tooltip has both panels' values.
                  content={
                    <LoadTooltip
                      showWarnings={showWarnings}
                      showLoad={showLoad}
                    />
                  }
                />
              )}
              <Bar
                dataKey="distanceKm"
                radius={[3, 3, 0, 0]}
                isAnimationActive={false}
                label={showWarnings ? spikeSign(rows) : false}
              >
                {weekCells(rows, (row) =>
                  showWarnings && row.warning
                    ? "var(--chart-warning)"
                    : "var(--chart-distance)",
                )}
              </Bar>
              {showTrend && (
                <Line
                  type="monotone"
                  dataKey="trendKm"
                  stroke="var(--chart-trend)"
                  strokeWidth={getChartTokens(mode).strokeWidth}
                  dot={false}
                  activeDot={false}
                  isAnimationActive={false}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </ChartPanel>
        {showLoad && (
          <ChartPanel
            share={2}
            series={loadSeries}
            value={
              data.weeklyAverage
                ? `average ${data.weeklyAverage.load.toLocaleString()} a week`
                : undefined
            }
          >
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                {...chart}
                title="Weekly training load"
                desc="The load bars of the chart described above."
                margin={CHART_MARGIN}
              >
                <CartesianGrid {...gridProps} />
                <XAxis {...xAxisProps(mode)} dataKey="weekLabel" />
                <YAxis
                  {...yAxisProps}
                  domain={[0, "auto"]}
                  tickCount={3}
                  interval={0}
                />
                {selection}
                {!isMobile && (
                  <RechartsTooltip cursor={barCursor} content={() => null} />
                )}
                <BarStack stackId="load" radius={[3, 3, 0, 0]}>
                  {types.map((type) => {
                    const fill = isRunType(type)
                      ? "var(--chart-load)"
                      : OTHER_SPORTS;
                    return (
                      <Bar
                        key={type}
                        dataKey={(row: LoadRow) => row.loadByType[type] ?? 0}
                        name={type}
                        isAnimationActive={false}
                      >
                        {weekCells(
                          rows,
                          () => fill,
                          () => "var(--chart-load)",
                        )}
                      </Bar>
                    );
                  })}
                </BarStack>
              </ComposedChart>
            </ResponsiveContainer>
          </ChartPanel>
        )}
      </ChartFrame>
    </div>
  );
}
