import { formatShortDate } from "@intervals-mcp/data";
import { GRID_DASHARRAY, getChartTokens } from "@intervals-mcp/design-system";
import { pressedPoint } from "@intervals-mcp/ui";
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
import styles from "./chartView.module.css";
import { chartedSeries, type SeriesSpec, usualRangeView } from "./normalize";
import { type WellnessTrendData } from "./types";
import { WellnessTooltip } from "./WellnessTooltip";

interface WellnessChartProps {
  data: WellnessTrendData;
  mode?: "mobile" | "desktop";
  /** The day or week the row under the chart shows, marked on every panel. */
  selectedDate?: string | null;
  onSelectDate?: (date: string) => void;
}

/**
 * One panel per series, stacked on a shared date axis (synced cursor and
 * tooltip, desktop only; ticks on the bottom panel only). Three units (ms, bpm, hours)
 * never share a y axis, so each panel scales to its own values. A day with
 * no record is a null point and `connectNulls` is off, so it is a gap.
 * On a daily chart each panel shades the athlete's usual range, and its
 * caption gives get-wellness's own words for the 7-day average against it.
 */
export function WellnessChart({
  data,
  mode = "desktop",
  selectedDate = null,
  onSelectDate,
}: WellnessChartProps) {
  const series = useMemo(() => chartedSeries(data), [data]);
  return (
    <div className={styles.panels}>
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
    </div>
  );
}

interface SeriesPanelProps {
  data: WellnessTrendData;
  spec: SeriesSpec;
  showDates: boolean;
  mode: "mobile" | "desktop";
  selectedDate: string | null;
  onSelectDate?: (date: string) => void;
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
  const tick = {
    fontSize: tokens.axisFont,
    fill: "var(--color-text-tertiary)",
  };

  return (
    <div className={styles.panel} data-dates={showDates || undefined}>
      <span className={styles.panelLabel}>
        <span
          className={styles.swatch}
          style={{ backgroundColor: spec.color }}
        />
        {spec.label}, {spec.unit}
      </span>
      {usual && (
        <span className={styles.usual}>
          {usual.band && (
            <span
              className={styles.bandSwatch}
              style={{ backgroundColor: spec.color }}
            />
          )}
          {usual.text}
        </span>
      )}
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
              if (point) onSelectDate?.(point.date);
            }}
            // Bottom margin must fit tick label descenders; see docs/mcp-apps.md.
            // Room for the last date tick at the right, and for the half of
            // the lowest y tick that hangs below the plot.
            margin={{
              top: 8,
              right: 24,
              bottom: showDates ? 24 : 8,
              left: 0,
            }}
          >
            <CartesianGrid
              strokeDasharray={GRID_DASHARRAY}
              stroke="var(--color-border-tertiary)"
              vertical={false}
            />
            <XAxis
              dataKey="date"
              hide={!showDates}
              tickFormatter={(date: string) => formatShortDate(date)}
              tick={tick}
              tickLine={false}
              axisLine={{ stroke: "var(--color-border-secondary)" }}
              interval="preserveStartEnd"
              minTickGap={isMobile ? 40 : 28}
            />
            <YAxis
              domain={["auto", "auto"]}
              tick={tick}
              tickLine={false}
              axisLine={false}
              tickCount={3}
              width={isMobile ? 36 : 40}
            />
            {usual?.band && (
              <ReferenceArea
                y1={usual.band.low}
                y2={usual.band.high}
                fill={spec.color}
                fillOpacity={0.14}
                ifOverflow="extendDomain"
              />
            )}
            {selectedDate && (
              <ReferenceLine
                x={selectedDate}
                stroke="var(--color-border-primary)"
              />
            )}
            {!isMobile && (
              <RechartsTooltip
                content={<WellnessTooltip data={data} spec={spec} />}
              />
            )}
            <Line
              type="linear"
              dataKey={spec.key}
              name={spec.label}
              stroke={spec.color}
              strokeWidth={tokens.strokeWidth}
              // A day between two gaps has no neighbour to draw a line to.
              dot={{ r: 2 * tokens.dotScale, fill: spec.color, strokeWidth: 0 }}
              connectNulls={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
