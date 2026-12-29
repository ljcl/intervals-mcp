import { formatShortDate, RECENT_DAYS } from "@intervals-mcp/data";
import {
  activeDot,
  CHART_MARGIN,
  getChartTokens,
  gridProps,
  lineCursor,
  xAxisProps,
  yAxisProps,
} from "@intervals-mcp/design-system";
import { ChartFrame, ChartPanel, pressedPoint } from "@intervals-mcp/ui";
import { useMemo } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  Tooltip as RechartsTooltip,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import { buildSeriesA11y } from "./a11y";
import {
  AVERAGE_COLOR,
  chartedSeries,
  type SeriesSpec,
  type UsualRangeView,
  usualRangeView,
} from "./normalize";
import { type WellnessTrendData } from "./types";
import styles from "./WellnessChart.module.css";
import { WellnessTooltip } from "./WellnessTooltip";

interface WellnessChartProps {
  data: WellnessTrendData;
  mode?: "mobile" | "desktop";
  /** The day or week the row under the chart shows, marked on every panel. */
  selectedDate: string;
  onSelectDate: (date: string) => void;
}

/**
 * One panel per series on a shared date axis: ms, bpm and hours never share a
 * y axis. A day with no record is a null point and `connectNulls` is off, so it
 * is a gap. A daily panel shades the athlete's usual range and draws the 7-day
 * average that is compared with it.
 */
export function WellnessChart({
  data,
  mode = "desktop",
  selectedDate,
  onSelectDate,
}: WellnessChartProps) {
  const series = useMemo(() => chartedSeries(data), [data]);
  return (
    <ChartFrame size={series.length > 2 ? "tall" : "default"}>
      {series.map((spec, i) => (
        <SeriesPanel
          key={spec.key}
          data={data}
          spec={spec}
          showDates={i === series.length - 1}
          mode={mode}
          selectedDate={selectedDate}
          onSelectDate={onSelectDate}
        />
      ))}
    </ChartFrame>
  );
}

function UsualHeading({ heading }: { heading: UsualRangeView["heading"] }) {
  const { average, status, detail } = heading;
  return (
    <span className={styles.usual}>
      <span>
        {average !== null && (
          <>
            <span className={styles.average}>{average}</span> ·{" "}
          </>
        )}
        {status}
      </span>
      <span>{detail}</span>
    </span>
  );
}

interface SeriesPanelProps extends Required<WellnessChartProps> {
  spec: SeriesSpec;
  showDates: boolean;
}

function SeriesPanel({
  data,
  spec,
  showDates,
  mode,
  selectedDate,
  onSelectDate,
}: SeriesPanelProps) {
  const isMobile = mode === "mobile";
  const tokens = getChartTokens(mode);
  const a11y = useMemo(() => buildSeriesA11y(data, spec), [data, spec]);
  const usual = useMemo(() => usualRangeView(data, spec), [data, spec]);
  // The feed has a point for every day, so these are the days averaged.
  const averaged = data.points.slice(-RECENT_DAYS);

  return (
    <div className={styles.slot} data-dates={showDates || undefined}>
      <ChartPanel
        series={[{ label: spec.label, color: spec.color }]}
        unit={usual?.average != null ? undefined : spec.unit}
        value={usual && <UsualHeading heading={usual.heading} />}
      >
        <div className={styles.chart}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              // With no tooltip its arrow keys would move dots that nothing explains.
              accessibilityLayer={!isMobile}
              title={a11y.title}
              desc={a11y.desc}
              data={data.points}
              syncId="wellness"
              onClick={(_, event) => {
                const point = pressedPoint(event, data.points);
                if (point) onSelectDate(point.date);
              }}
              // Half of the lowest y label hangs under the plot.
              margin={{ ...CHART_MARGIN, bottom: 8 }}
            >
              <CartesianGrid {...gridProps} />
              <XAxis
                {...xAxisProps(mode)}
                dataKey="date"
                hide={!showDates}
                tickFormatter={(date: string) => formatShortDate(date)}
              />
              <YAxis
                {...yAxisProps}
                domain={["auto", "auto"]}
                tickCount={3}
                interval={0}
              />
              {usual?.band && (
                <ReferenceArea
                  y1={usual.band.low}
                  y2={usual.band.high}
                  fill="var(--band-usual)"
                  fillOpacity={1}
                  ifOverflow="extendDomain"
                />
              )}
              <ReferenceLine
                x={selectedDate}
                stroke="var(--color-border-primary)"
                // The first day can be a rounding error outside the axis.
                ifOverflow="visible"
              />
              {!isMobile && (
                <RechartsTooltip
                  cursor={lineCursor}
                  content={<WellnessTooltip data={data} spec={spec} />}
                />
              )}
              <Line
                type="linear"
                dataKey={spec.key}
                name={spec.label}
                stroke={spec.color}
                strokeWidth={tokens.secondaryStrokeWidth}
                // A day between two gaps has no neighbour to draw a line to.
                dot={{
                  r: 2 * tokens.dotScale,
                  fill: spec.color,
                  strokeWidth: 0,
                }}
                activeDot={{ ...activeDot, fill: spec.color }}
                connectNulls={false}
                isAnimationActive={false}
              />
              {usual?.average != null && averaged.length > 1 && (
                <ReferenceLine
                  segment={[
                    { x: averaged[0]!.date, y: usual.average },
                    { x: averaged.at(-1)!.date, y: usual.average },
                  ]}
                  stroke={AVERAGE_COLOR}
                  strokeWidth={3}
                  ifOverflow="extendDomain"
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </ChartPanel>
    </div>
  );
}
