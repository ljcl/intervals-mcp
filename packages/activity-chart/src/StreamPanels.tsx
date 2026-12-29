import {
  CHART_MARGIN,
  type ChartMode,
  getChartTokens,
  gridProps,
  xAxisProps,
  Y_AXIS_WIDTH,
  yAxisProps,
} from "@intervals-mcp/design-system";
import { ChartPanel } from "@intervals-mcp/ui";
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import {
  nearestIndex,
  type XKey,
  xExtent,
  xTicks,
  type YScale,
  yScale,
} from "./axis";
import { lapMarks } from "./lapLabels";
import { formatMetric, type Metric, metricName, metricUnit } from "./metrics";
import { type ChartLap } from "./normalize";
import { formatX } from "./readout";
import styles from "./StreamPanels.module.css";
import { type ActivityMeta, type ChartDataPoint } from "./types";

interface MetricPlotProps {
  points: ChartDataPoint[];
  metric: Metric;
  meta: ActivityMeta;
  mode: ChartMode;
  scale: YScale;
  xKey: XKey;
  extent: [number, number];
  /** The lowest panel, which has the labels of the shared X axis. */
  last: boolean;
  /** The narration of all panels, on the first one. */
  title?: string;
  desc?: string;
}

/** Memoized: a move of the cursor must not draw the lines again. */
const MetricPlot = memo(function MetricPlot({
  points,
  metric,
  meta,
  mode,
  scale,
  xKey,
  extent,
  last,
  title,
  desc,
}: MetricPlotProps) {
  const tokens = getChartTokens(mode);
  const series = {
    dataKey: metric.key,
    type: "monotone",
    stroke: metric.color,
    connectNulls: false,
    dot: false,
    activeDot: false,
    isAnimationActive: false,
  } as const;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart
        // The cursor over all panels is the one way in for the keyboard.
        accessibilityLayer={false}
        role="img"
        title={title}
        desc={desc}
        data={points}
        // The lowest label is centred on the lower edge of the plot.
        margin={last ? CHART_MARGIN : { ...CHART_MARGIN, bottom: 8 }}
      >
        <CartesianGrid {...gridProps} syncWithTicks />
        <XAxis
          {...xAxisProps(mode)}
          hide={!last}
          dataKey={xKey}
          type="number"
          domain={extent}
          ticks={xTicks(extent, xKey, mode === "mobile" ? 4 : 8)}
          tickFormatter={(x: number) => formatX(x, xKey)}
        />
        <YAxis
          {...yAxisProps}
          domain={scale.domain}
          ticks={scale.ticks}
          interval={0}
          allowDataOverflow
          reversed={metric.key === "pace" && meta.speed.reversed}
          tickFormatter={(value: number) =>
            metric.key === "pace" && meta.speed.reversed
              ? formatMetric(metric, value, meta.speed)
              : String(value)
          }
        />
        {metric.key === "altitude" ? (
          <Area {...series} fill={metric.color} fillOpacity={0.2} />
        ) : (
          <Line {...series} strokeWidth={tokens.secondaryStrokeWidth} />
        )}
      </ComposedChart>
    </ResponsiveContainer>
  );
});

/** The width of the plots, which start and end at the same x. */
function usePlotWidth(mode: ChartMode) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(mode === "mobile" ? 270 : 660);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const box = entry?.contentRect.width ?? 0;
      if (box > 0) setWidth(box - Y_AXIS_WIDTH - CHART_MARGIN.right);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

const percent = (share: number) => `${share * 100}%`;

export interface StreamPanelsProps {
  /** The part of the activity on screen. */
  points: ChartDataPoint[];
  /** One panel each, from top to bottom. */
  metrics: Metric[];
  meta: ActivityMeta;
  laps: ChartLap[];
  mode: ChartMode;
  xKey: XKey;
  /** The chosen point, as an index in `points`. */
  cursor: number | null;
  onCursor: (index: number | null) => void;
  /** What a panel's heading says of its metric now. */
  reading: (metric: Metric) => ReactNode;
  /** The chosen point in words, for a screen reader. */
  cursorText: string;
  title: string;
  desc: string;
}

/**
 * One plot per metric on one X axis, so that every plot has one unit. The laps
 * and the cursor run through all of them.
 */
export function StreamPanels({
  points,
  metrics,
  meta,
  laps,
  mode,
  xKey,
  cursor,
  onCursor,
  reading,
  cursorText,
  title,
  desc,
}: StreamPanelsProps) {
  const { ref, width } = usePlotWidth(mode);
  const extent = useMemo(() => xExtent(points, xKey), [points, xKey]);
  const marks = useMemo(
    () => lapMarks(laps, xKey, extent, width),
    [laps, xKey, extent, width],
  );
  const scales = useMemo(
    () =>
      new Map(
        metrics.map((metric) => [
          metric.key,
          yScale(points, metric, meta, 3.5) ?? {
            domain: [0, 1],
            ticks: [],
          },
        ]),
      ) as Map<string, YScale>,
    [metrics, points, meta],
  );

  const at = cursor === null ? undefined : points[cursor]?.[xKey];
  const span = extent[1] - extent[0];

  const pointAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const across = (event.clientX - box.left) / box.width;
    onCursor(nearestIndex(points, xKey, extent[0] + across * span));
  };
  const step = (event: KeyboardEvent) => {
    const end = points.length - 1;
    const from = cursor ?? -1;
    const page = Math.max(1, Math.round(end / 10));
    const to = {
      ArrowRight: from + 1,
      ArrowUp: from + 1,
      ArrowLeft: from - 1,
      ArrowDown: from - 1,
      PageUp: from + page,
      PageDown: from - page,
      Home: 0,
      End: end,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    onCursor(Math.min(end, Math.max(0, to)));
  };

  return (
    <div
      ref={ref}
      className={styles.stack}
      data-laps={marks.length > 0 || undefined}
      style={
        {
          "--axis-left": `${Y_AXIS_WIDTH}px`,
          "--axis-right": `${CHART_MARGIN.right}px`,
        } as CSSProperties
      }
    >
      {marks.length > 0 && (
        <div className={styles.laps} aria-hidden="true">
          {marks.map(({ id, from, to, label, shade }) => (
            <span
              key={id}
              className={styles.lap}
              data-shade={shade ?? undefined}
              style={{ left: percent(from), width: percent(to - from) }}
            >
              {label}
            </span>
          ))}
        </div>
      )}
      {metrics.map((metric, i) => {
        const last = i === metrics.length - 1;
        return (
          <ChartPanel
            key={metric.key}
            // The lowest one also holds the X axis.
            share={(i === 0 ? 1.2 : 1) + (last ? 0.3 : 0)}
            unit={metricUnit(metric, meta)}
            value={reading(metric)}
            series={[
              {
                label: metricName(metric, meta.speed),
                color: metric.color,
                shape: metric.key === "altitude" ? "band" : "line",
              },
            ]}
          >
            <div className={styles.plot} aria-hidden={i > 0 || undefined}>
              <MetricPlot
                points={points}
                metric={metric}
                meta={meta}
                mode={mode}
                scale={scales.get(metric.key)!}
                xKey={xKey}
                extent={extent}
                last={last}
                {...(i === 0 && { title, desc })}
              />
            </div>
          </ChartPanel>
        );
      })}
      <div
        className={styles.cursor}
        role="slider"
        tabIndex={0}
        aria-label="Point on the chart"
        aria-valuemin={0}
        aria-valuemax={points.length - 1}
        aria-valuenow={cursor ?? 0}
        aria-valuetext={cursorText}
        onKeyDown={step}
        onPointerDown={pointAt}
        onPointerMove={pointAt}
        onPointerLeave={(event) => {
          // A finger's point stays, so that its values can be read.
          if (event.pointerType === "mouse") onCursor(null);
        }}
      >
        {at !== undefined && span > 0 && (
          <span
            className={styles.line}
            style={{ left: percent((at - extent[0]) / span) }}
          />
        )}
      </div>
    </div>
  );
}
