import { type ChartMode, getChartTokens } from "@intervals-mcp/design-system";
import {
  FillChart,
  Legend,
  LegendItem,
  Pill,
  PillButton,
  PillGroup,
} from "@intervals-mcp/ui";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { buildChartA11yDescription, buildChartA11yTitle } from "./a11y";
import { longestStep, xKeyOf } from "./axis";
import { type BrushRange, type Zoom } from "./brushWindow";
import {
  activePreset,
  hiddenBy,
  METRICS,
  type Metric,
  metricName,
  presetsFor,
  readMetric,
} from "./metrics";
import { type ChartLap, smoothData } from "./normalize";
import { signedMetres, splitName } from "./paceRows";
import { describePoint, pointPosition, windowSpan } from "./readout";
import { StreamPanels } from "./StreamPanels";
import styles from "./StreamsView.module.css";
import {
  type ActivityMeta,
  type ChartDataPoint,
  type ChartSplitRow,
  type MetricKey,
} from "./types";
import { ZoomBrush } from "./ZoomBrush";

interface StreamsViewProps {
  /** As recorded. `smooth` changes the panels alone. */
  data: ChartDataPoint[];
  meta: ActivityMeta;
  laps: ChartLap[];
  mode: ChartMode;
  available: ReadonlySet<MetricKey>;
  hidden: ReadonlySet<MetricKey>;
  onHiddenChange: (hidden: Set<MetricKey>) => void;
  smooth: boolean;
  onSmoothChange: (smooth: boolean) => void;
  /** Null when the whole activity is on screen. */
  zoom: Zoom | null;
  onZoom: (zoom: Zoom | null) => void;
}

/** What a split says of a metric: the server's own number for that stretch. */
function splitReading(
  split: ChartSplitRow,
  metric: Metric,
  meta: ActivityMeta,
): string | null {
  switch (metric.key) {
    case "pace":
      return split.paceSecPerKm === null
        ? null
        : `avg ${readMetric(metric, split.paceSecPerKm / 60, meta)}`;
    case "heartrate":
      return split.avgHr === null
        ? null
        : `avg ${readMetric(metric, split.avgHr, meta)}`;
    case "altitude":
      return split.elevationChangeM === null
        ? null
        : signedMetres(split.elevationChangeM);
    default:
      return null;
  }
}

/** The recorded streams: a panel for each metric, over one window. */
export function StreamsView({
  data,
  meta,
  laps,
  mode,
  available,
  hidden,
  onHiddenChange,
  smooth,
  onSmoothChange,
  zoom,
  onZoom,
}: StreamsViewProps) {
  const isMobile = mode === "mobile";
  const presets = useMemo(() => presetsFor(meta, available), [meta, available]);
  const preset = activePreset(presets, available, hidden);
  const shown = useMemo(
    () => METRICS.filter(({ key }) => available.has(key) && !hidden.has(key)),
    [available, hidden],
  );
  const recorded = METRICS.filter(({ key }) => available.has(key));
  const strip = recorded.find(({ key }) => key === "pace") ?? recorded[0];

  const xKey = xKeyOf(meta, data);
  const range = useMemo<BrushRange>(
    () => zoom?.range ?? { startIndex: 0, endIndex: data.length - 1 },
    [zoom, data.length],
  );
  // The handles follow the finger, and the panels follow when they can.
  const { startIndex, endIndex } = useDeferredValue(range);
  const lines = useMemo(
    () => (smooth ? smoothData(data) : data),
    [data, smooth],
  );
  const points = useMemo(
    () => lines.slice(startIndex, endIndex + 1),
    [lines, startIndex, endIndex],
  );
  const step = useMemo(() => longestStep(data), [data]);

  // An index in `data`. A new window takes the point away: the row then has
  // the times of the window, and the headings the numbers of its split.
  const [chosen, setChosen] = useState<number | null>(null);
  const [chosenIn, setChosenIn] = useState(zoom);
  if (chosenIn !== zoom) {
    setChosenIn(zoom);
    setChosen(null);
  }
  const cursor =
    chosen !== null && chosen >= startIndex && chosen <= endIndex
      ? chosen - startIndex
      : null;
  const point = cursor === null ? undefined : points[cursor];

  const [choosing, setChoosing] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const isChosen = chosen !== null;
  // A touched point stays, so a tap beside the chart and its controls is one
  // way to take it away.
  useEffect(() => {
    if (!isChosen) return;
    const clear = ({ target }: PointerEvent) => {
      if (!rootRef.current?.contains(target as Node)) setChosen(null);
    };
    document.addEventListener("pointerdown", clear);
    return () => document.removeEventListener("pointerdown", clear);
  }, [isChosen]);
  const changeRange = useCallback(
    (next: BrushRange) =>
      onZoom(
        next.startIndex <= 0 && next.endIndex >= data.length - 1
          ? null
          : { range: next },
      ),
    [onZoom, data.length],
  );
  const showAll = () => {
    onZoom(null);
    // The button goes away with the zoom.
    rootRef.current
      ?.querySelector<HTMLElement>('[aria-label="Point on the chart"]')
      ?.focus();
  };

  const reading = (metric: Metric): ReactNode =>
    point
      ? readMetric(metric, point[metric.key], meta)
      : zoom?.split && splitReading(zoom.split, metric, meta);

  const desc = useMemo(
    () =>
      buildChartA11yDescription({
        meta,
        data: points,
        visibleMetrics: shown.map(({ key }) => key),
        lapCount: laps.length,
        smoothed: smooth,
      }),
    [meta, points, shown, laps.length, smooth],
  );

  const whole = meta.isSwimming
    ? "Whole swim"
    : meta.speed.sport === "run"
      ? "Whole run"
      : "Whole activity";
  const windowText =
    zoom && windowSpan(data[range.startIndex], data[range.endIndex], xKey);
  const name = zoom?.split ? splitName(zoom.split) : zoom ? null : whole;
  const detail = point ? pointPosition(point, meta) : windowText;

  return (
    <div ref={rootRef} className={styles.view}>
      <div className={styles.controls}>
        {presets.length > 1 && (
          <PillGroup label="Panels">
            {presets.map((p) => (
              <Pill
                key={p.id}
                active={p === preset}
                onClick={() => onHiddenChange(hiddenBy(p, available))}
              >
                {p.label}
              </Pill>
            ))}
          </PillGroup>
        )}
        {/* A phone always smooths: raw traces are noise at that size. */}
        {!isMobile && (
          <PillGroup label="Smoothing" multiple>
            <Pill active={smooth} onClick={() => onSmoothChange(!smooth)}>
              Smooth
            </Pill>
          </PillGroup>
        )}
        <div className={styles.window}>
          <p data-testid="chart-window">
            {name && <strong>{name}</strong>}
            {name && detail && " · "}
            {detail}
            {!zoom && !point && (
              <span className={styles.hint}>
                {" · "}
                {isMobile ? "touch" : "point at"} the chart for values
              </span>
            )}
          </p>
          {zoom && <PillButton onClick={showAll}>Show all</PillButton>}
        </div>
      </div>

      <FillChart
        className={styles.chart}
        style={{ "--panels": Math.max(shown.length, 1) } as CSSProperties}
      >
        {shown.length === 0 ? (
          <p className={styles.none}>Choose a metric below to draw it.</p>
        ) : (
          <StreamPanels
            points={points}
            longestStep={step}
            metrics={shown}
            meta={meta}
            laps={laps}
            mode={mode}
            xKey={xKey}
            cursor={cursor}
            onCursor={(index) =>
              setChosen(index === null ? null : index + startIndex)
            }
            reading={reading}
            cursorText={
              point ? describePoint(point, shown, meta) : "No point chosen"
            }
            title={buildChartA11yTitle(meta)}
            desc={desc}
          />
        )}
        {strip && (
          <ZoomBrush
            data={data}
            metric={strip}
            meta={meta}
            mode={mode}
            range={range}
            onChange={changeRange}
          />
        )}
      </FillChart>

      {recorded.length > 1 && (
        <details
          className={styles.metrics}
          onToggle={(event) => setChoosing(event.currentTarget.open)}
        >
          <summary>Choose metrics</summary>
          {choosing && (
            <>
              <Legend size={getChartTokens(mode).legendSize}>
                {recorded.map((metric) => (
                  <LegendItem
                    key={metric.key}
                    color={metric.color}
                    shape={metric.key === "altitude" ? "band" : "line"}
                    label={metricName(metric, meta.speed)}
                    hidden={hidden.has(metric.key)}
                    onClick={() => {
                      const next = new Set(hidden);
                      if (!next.delete(metric.key)) next.add(metric.key);
                      onHiddenChange(next);
                    }}
                  />
                ))}
              </Legend>
              <div className={styles.all}>
                <PillButton onClick={() => onHiddenChange(new Set())}>
                  All metrics
                </PillButton>
              </div>
            </>
          )}
        </details>
      )}
    </div>
  );
}
