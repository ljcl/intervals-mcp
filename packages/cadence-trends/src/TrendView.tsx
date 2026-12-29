import {
  activeDot,
  CHART_MARGIN,
  getChartTokens,
  gridProps,
  lineCursor,
  xAxisProps,
  yAxisProps,
} from "@intervals-mcp/design-system";
import { ChartFrame, ChartPanel } from "@intervals-mcp/ui";
import { useCallback, useMemo } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Scatter,
  XAxis,
  YAxis,
} from "recharts";
import { buildTrendA11y } from "./a11y";
import {
  dayTimestamp,
  runsByDay,
  TREND_WINDOW_DAYS,
  timeRollingAverage,
  trendTickLabel,
  trendTimeAxis,
} from "./normalize";
import { SharedTooltip } from "./SharedTooltip";
import { type RunSummary } from "./types";

interface TrendViewProps {
  activities: RunSummary[];
  mode?: "mobile" | "desktop";
}

/** Each run's cadence on its day, with the 14-day average. */
export function TrendView({ activities, mode = "desktop" }: TrendViewProps) {
  const tokens = getChartTokens(mode);

  const sorted = useMemo(
    () =>
      activities
        .filter((a) => a.averageCadence > 0)
        .sort((a, b) => dayTimestamp(a.date) - dayTimestamp(b.date)),
    [activities],
  );

  // The average line breaks across a gap longer than its window. Each row
  // stays one run (the dots and the shared tooltip index rows), so the break
  // comes from alternating stretches between two Lines: each Line is null on
  // the other's stretches, and without connectNulls it stops there instead of
  // bridging the gap.
  const chartData = useMemo(() => {
    const averages = new Map(
      timeRollingAverage(sorted, TREND_WINDOW_DAYS).map((p) => [p.id, p]),
    );
    return sorted.map((a) => {
      const avg = averages.get(a.id);
      const cadence = avg?.cadence ?? null;
      const even = (avg?.segment ?? 0) % 2 === 0;
      return {
        ...a,
        dateTs: dayTimestamp(a.date),
        trendEven: even ? cadence : null,
        trendOdd: even ? null : cadence,
      };
    });
  }, [sorted]);

  // Runs on one day share an x, and the axis tooltip picks one row for all of
  // them, so the tooltip lists the whole day (#66).
  const sameDay = useMemo(() => runsByDay(sorted), [sorted]);
  const runsOnDay = useCallback(
    (run: RunSummary) => sameDay.get(dayTimestamp(run.date)) ?? [run],
    [sameDay],
  );

  const timeAxis = useMemo(
    () => trendTimeAxis(chartData.map((r) => r.dateTs)),
    [chartData],
  );
  const a11y = useMemo(() => buildTrendA11y(sorted), [sorted]);

  return (
    <ChartFrame>
      <ChartPanel
        unit="spm"
        series={[
          { label: "Each run", color: "var(--chart-cadence)", shape: "dot" },
          // One run has no line.
          ...(sorted.length > 1
            ? [
                {
                  label: `${TREND_WINDOW_DAYS}-day average`,
                  color: "var(--chart-trend)",
                },
              ]
            : []),
        ]}
      >
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            accessibilityLayer
            title={a11y.title}
            desc={a11y.desc}
            data={chartData}
            margin={CHART_MARGIN}
          >
            <CartesianGrid {...gridProps} />
            <XAxis
              {...xAxisProps(mode)}
              dataKey="dateTs"
              type="number"
              scale="time"
              domain={timeAxis.domain}
              ticks={timeAxis.ticks}
              tickFormatter={(ts: number) =>
                trendTickLabel(ts, timeAxis.domain)
              }
              padding={{ left: 8, right: 8 }}
            />
            <YAxis
              {...yAxisProps}
              domain={["auto", "auto"]}
              allowDecimals={false}
            />
            <RechartsTooltip
              cursor={lineCursor}
              content={<SharedTooltip runsAt={runsOnDay} />}
            />
            {(["trendEven", "trendOdd"] as const).map((dataKey) => (
              <Line
                key={dataKey}
                type="monotone"
                dataKey={dataKey}
                stroke="var(--chart-trend)"
                strokeWidth={tokens.secondaryStrokeWidth}
                dot={false}
                activeDot={{ ...activeDot, r: 3 }}
                connectNulls={false}
              />
            ))}
            {/* Animation off: Recharts grows each symbol from 0 and rekeys it
                per frame, so for about 400 ms a dot has no hit area. */}
            <Scatter
              dataKey="averageCadence"
              fill="var(--chart-cadence)"
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartPanel>
    </ChartFrame>
  );
}
