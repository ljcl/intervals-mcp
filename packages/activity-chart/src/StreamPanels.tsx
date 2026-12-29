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
  breakAtPauses,
  nearestIndex,
  type XKey,
  xExtent,
  xTicks,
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
  xKey: XKey;
  extent: [number, number];
  /** The lowest panel, which has the labels of the shared X axis. */
  last: boolean;
  /** The narration of all panels, on the first one. */
  title?: string;
  desc?: string;
}

/** The lowest label is centred on the lower edge of the plot. */
const UPPER_MARGIN = { ...CHART_MARGIN, bottom: 8 };

/** Memoized: a move of the cursor must not draw the lines again. */
const MetricPlot = memo(function MetricPlot({
  points,
  metric,
  meta,
  mode,
  xKey,
  extent,
  last,
  title,
  desc,
}: MetricPlotProps) {
  const tokens = getChartTokens(mode);
  const margin = last ? CHART_MARGIN : UPPER_MARGIN;
  // Measured, because a phone's plot has the room for two labels, not four.
  const [box, setBox] = useState(80);
  const height =
    box - margin.top - margin.bottom - (last ? xAxisProps(mode).height : 0);
  const scale = useMemo(
    () => yScale(points, metric, meta, height) ?? { domain: [0, 1], ticks: [] },
    [points, metric, meta, height],
  );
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
    <ResponsiveContainer
      width="100%"
      height="100%"
      onResize={(_, tall) => setBox(tall)}
    >
      <ComposedChart
        // The cursor over all panels is the one way in for the keyboard.
        accessibilityLayer={false}
        role="img"
        title={title}
        desc={desc}
        data={points}
        margin={margin}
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

/** How far a finger moves before it is a drag, and how near to the point a tap
 * is to take it away. */
const DRAG_PX = 8;
const SAME_PLACE_PX = 16;

const percent = (share: number) => `${share * 100}%`;

export interface StreamPanelsProps {
  /** The part of the activity on screen. */
  points: ChartDataPoint[];
  /** The longest step in time, in seconds, that is not a pause of the watch. */
  longestStep: number;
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
  longestStep,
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
  // On distance a pause has no width, so there is nothing to leave open.
  const drawn = useMemo(
    () => (xKey === "time" ? breakAtPauses(points, longestStep) : points),
    [points, longestStep, xKey],
  );

  const at = cursor === null ? undefined : points[cursor]?.[xKey];
  const span = extent[1] - extent[0];

  const pointAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const across = (event.clientX - box.left) / box.width;
    onCursor(nearestIndex(points, xKey, extent[0] + across * span));
  };

  // Where a finger went down. A scroll of the chat also starts with a touch,
  // so only a tap or a sideways drag chooses a point.
  const touch = useRef<{ x: number; y: number; drags: boolean } | null>(null);
  const down = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse") pointAt(event);
    else touch.current = { x: event.clientX, y: event.clientY, drags: false };
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse") return pointAt(event);
    const from = touch.current;
    if (!from) return;
    const across = Math.abs(event.clientX - from.x);
    from.drags ||=
      across > DRAG_PX && across > Math.abs(event.clientY - from.y);
    if (from.drags) pointAt(event);
  };
  const up = (event: PointerEvent<HTMLElement>) => {
    const from = touch.current;
    touch.current = null;
    if (!from || from.drags) return;
    const box = event.currentTarget.getBoundingClientRect();
    const line =
      at === undefined
        ? Number.NaN
        : box.left + (box.width * (at - extent[0])) / span;
    // A second tap at the same place takes the point away.
    if (Math.abs(event.clientX - line) < SAME_PLACE_PX) onCursor(null);
    else pointAt(event);
  };

  const step = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      onCursor(null);
      return;
    }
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
                points={drawn}
                metric={metric}
                meta={meta}
                mode={mode}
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
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          touch.current = null;
        }}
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
