import { percentileRange } from "@intervals-mcp/data";
import {
  CHART_MARGIN,
  type ChartMode,
  Y_AXIS_WIDTH,
} from "@intervals-mcp/design-system";
import { memo, useMemo } from "react";
import {
  Area,
  Brush,
  ComposedChart,
  ResponsiveContainer,
  YAxis,
} from "recharts";
import { type BrushRange } from "./brushWindow";
import { type Metric } from "./metrics";
import { type ActivityMeta, type ChartDataPoint } from "./types";
import styles from "./ZoomBrush.module.css";

interface ZoomBrushProps {
  /**
   * The whole activity as recorded. Keep its identity: with new data Recharts
   * puts the handles back at the two ends, whatever `range` is.
   */
  data: ChartDataPoint[];
  /** Drawn in the strip, so that a hard part can be found by its shape. */
  metric: Metric;
  meta: ActivityMeta;
  mode: ChartMode;
  range: BrushRange;
  onChange: (range: BrushRange) => void;
}

/** The whole activity in a strip, with two handles for the part on screen. */
export const ZoomBrush = memo(function ZoomBrush({
  data,
  metric,
  meta,
  mode,
  range,
  onChange,
}: ZoomBrushProps) {
  const isMobile = mode === "mobile";
  const reversed = metric.key === "pace" && meta.speed.reversed;
  // A stop would squash the rest, so the shape keeps to the usual values. The
  // chart cannot clip it: under the strip the plot itself has no height.
  const shape = useMemo(() => {
    const [low, high] = percentileRange(data.map((p) => p[metric.key])) ?? [
      0, 1,
    ];
    return data.map((point) => {
      const value = point[metric.key];
      return {
        value: value == null ? null : Math.min(high, Math.max(low, value)),
      };
    });
  }, [data, metric]);
  return (
    <div
      className={styles.strip}
      data-zoomed={
        range.startIndex > 0 || range.endIndex < data.length - 1 || undefined
      }
    >
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          accessibilityLayer={false}
          data={shape}
          // It starts and ends where the plots do. Between its ends it runs on
          // samples, not on time, so a pause has no width in it.
          margin={{ ...CHART_MARGIN, left: Y_AXIS_WIDTH, top: 0, bottom: 0 }}
        >
          <Brush
            className={styles.brush}
            ariaLabel="Zoom handle"
            height={isMobile ? 44 : 32}
            travellerWidth={isMobile ? 12 : 8}
            startIndex={range.startIndex}
            endIndex={range.endIndex}
            onChange={onChange}
            stroke="var(--color-border-secondary)"
            fill="transparent"
          >
            <ComposedChart>
              <YAxis hide domain={["dataMin", "dataMax"]} reversed={reversed} />
              <Area
                dataKey="value"
                baseValue={reversed ? "dataMax" : "dataMin"}
                stroke={metric.color}
                strokeOpacity={0.6}
                fill={metric.color}
                fillOpacity={0.15}
                isAnimationActive={false}
              />
            </ComposedChart>
          </Brush>
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
});
