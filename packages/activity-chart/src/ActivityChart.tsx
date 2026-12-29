import { formatTime } from "@intervals-mcp/data";
import {
  CardHeader,
  CardStack,
  EmptyState,
  FillTop,
  type KeyedFetchState,
  type ModelContextApp,
  Pill,
  PillButton,
  PillGroup,
  StatStrip,
  Takeaway,
  useModelContextSync,
  useViewTool,
  type ViewToolRegistry,
} from "@intervals-mcp/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import styles from "./ActivityChart.module.css";
import { describeDynamicsSeries, seriesAverage } from "./a11y";
import { xKeyOf } from "./axis";
import {
  describeZoomWindow,
  indexRangeForValues,
  resolveZoomRequest,
  type Zoom,
} from "./brushWindow";
import { buildChartContextSummary } from "./contextSummary";
import {
  DYNAMICS_METRICS,
  hiddenBy,
  metricsWithData,
  presetsFor,
} from "./metrics";
import { type ChartLap } from "./normalize";
import { repsSummary, sentence, splitsSummary } from "./paceRows";
import { RepsView } from "./RepsView";
import { SplitsView } from "./SplitsView";
import { StreamsView } from "./StreamsView";
import { cardSubtitle, summaryStats } from "./summary";
import {
  type ActivityMeta,
  CHART_VIEWS,
  type ChartDataPoint,
  type ChartSplitRow,
  type ChartSplits,
  type ChartView,
  type MetricKey,
  type RepsData,
} from "./types";

const VIEW_LABELS: Record<ChartView, string> = {
  streams: "Streams",
  splits: "Splits",
  reps: "Reps",
};

/** With more km than this, the list opens in 5 km groups: Claude clips a tall
 * card, and a row that takes a tap is higher on a phone. */
const MAX_INLINE_SPLITS = { desktop: 12, mobile: 10 };

/** The Reps view's data, fetched when the view first opens. */
export interface RepsFeed {
  reps: KeyedFetchState<RepsData> | undefined;
  similar: KeyedFetchState<RepsData> | undefined;
  retryReps: () => void;
  retrySimilar: () => void;
}

interface ActivityChartProps {
  data: ChartDataPoint[];
  meta: ActivityMeta;
  laps?: ChartLap[];
  /** Km splits; without them there is no Splits view. */
  splits?: ChartSplits;
  /** Set for an interval session; without it there is no Reps view. */
  repsFeed?: RepsFeed;
  /** Called while the Reps view is on screen, so its data can be fetched. */
  onRepsOpen?: () => void;
  initialView?: ChartView;
  mode?: "mobile" | "desktop";
  app?: ModelContextApp;
  /** Where `set-brush-window`'s implementation is installed. */
  viewToolRegistry?: ViewToolRegistry | null;
}

export function ActivityChart({
  data,
  meta,
  laps,
  splits,
  repsFeed,
  onRepsOpen,
  initialView = "streams",
  mode = "desktop",
  viewToolRegistry = null,
  app,
}: ActivityChartProps) {
  const isMobile = mode === "mobile";
  const available = useMemo(() => metricsWithData(data), [data]);
  const [hidden, setHidden] = useState<Set<MetricKey>>(() => {
    const presets = presetsFor(meta, available);
    const first = presets.find((p) => p.id === "effort") ?? presets[0];
    return first ? hiddenBy(first, available) : new Set();
  });
  // Derived for a phone, so that a card that narrows is smoothed too.
  const [smooth, setSmooth] = useState(false);
  const smoothed = isMobile || smooth;
  // One window for every panel, the handles, a split and the model's tool. Its
  // indexes stay valid with smoothing, which keeps the number of points.
  const [zoom, setZoom] = useState<Zoom | null>(null);

  // A chart with nothing to plot shows the EmptyState instead of axes: a
  // manual entry (`data` empty), or a time stream with no metric on it.
  const hasNothingToChart = data.length === 0 || available.size === 0;

  // The views this activity has. One it does not have opens on the streams.
  const views: ChartView[] = hasNothingToChart
    ? []
    : [
        "streams",
        ...(splits?.rows.length ? (["splits"] as const) : []),
        ...(repsFeed ? (["reps"] as const) : []),
      ];
  const [askedView, setView] = useState<ChartView>(initialView);
  const view = views.includes(askedView) ? askedView : "streams";
  const isLong = (splits?.rows.length ?? 0) > MAX_INLINE_SPLITS[mode];
  const [askedGrouped, setGrouped] = useState(true);
  const grouped = isLong && askedGrouped;

  useEffect(() => {
    if (view === "reps") onRepsOpen?.();
  }, [view, onRepsOpen]);

  useViewTool(viewToolRegistry, "show-chart-view", (args) => {
    const asked = CHART_VIEWS.find((v) => v === args.view);
    if (!asked)
      return {
        text: `Pass view: ${views.join(", ") || "none available"}.`,
        isError: true,
      };
    if (!views.includes(asked))
      return {
        text:
          asked === "reps"
            ? "This activity is not an interval session, so it has no reps view."
            : `This activity has no ${asked} view.`,
        isError: true,
      };
    setView(asked);
    return { text: `Showing the ${VIEW_LABELS[asked]} view of ${meta.name}.` };
  });

  const viewsRef = useRef<HTMLDivElement>(null);

  /** Show a split on the streams chart: its row counts from the first sample. */
  const zoomToSplit = (row: ChartSplitRow) => {
    const distances = data.map((p) => p.distance);
    const base = distances.find((d) => d !== undefined) ?? 0;
    const range = indexRangeForValues(
      distances,
      base + row.startM,
      base + row.endM,
    );
    if (range) setZoom({ range, split: row });
    setView("streams");
    // The pressed row goes away with its view: the focus goes to the pill of
    // the one that opens, which also says so to a screen reader.
    viewsRef.current?.querySelector<HTMLElement>('[role="radio"]')?.focus();
  };

  /**
   * `set-brush-window`: the model zooms the chart to the part of the
   * run under discussion — "the surge in the last km" — instead of asking the
   * user to drag the handles there. Installed rather than declared here: the
   * tool is registered before `connect()`, long before this component mounts.
   *
   * It writes the same `zoom` the handles do, so a
   * model-driven zoom survives preset, metric, and smooth toggles exactly as
   * a dragged one does.
   */
  useViewTool(viewToolRegistry, "set-brush-window", (args) => {
    // First, so reset on an empty chart answers the same error as any call:
    // there is no brush on screen to move.
    if (hasNothingToChart) {
      return {
        text: "This activity has no recorded streams to zoom.",
        isError: true,
      };
    }
    const request = resolveZoomRequest(args, data, meta);
    if ("error" in request) return { text: request.error, isError: true };
    setZoom(request.range && { range: request.range });
    setView("streams");
    return { text: request.text };
  });

  // For the model: what the run looked like, so also the dynamics that are not
  // on screen. The narration of the chart (a11y.ts) has only those that are.
  const dynamicsSummary = useMemo(() => {
    const parts = DYNAMICS_METRICS.filter((key) => available.has(key))
      .map((key) => {
        const average = seriesAverage(data, key);
        return average === null ? null : describeDynamicsSeries(key, average);
      })
      .filter((text): text is string => text !== null);
    return parts.length ? parts.join(" ") : null;
  }, [available, data]);

  const viewSummary =
    view === "splits" && splits
      ? splitsSummary(splits, grouped, meta.speed)
      : view === "reps"
        ? repsSummary(
            repsFeed?.reps?.data ?? null,
            repsFeed?.similar?.data?.similar ?? null,
            meta.speed,
          )
        : null;

  useModelContextSync(
    app,
    () =>
      buildChartContextSummary({
        activityName: meta.name,
        availableMetrics: [...available],
        hidden,
        smooth: smoothed,
        paceLabel: meta.speed.label.toLowerCase(),
        // The brush's own axis, so the summary matches the tick labels.
        zoomWindow: describeZoomWindow(
          data,
          xKeyOf(meta, data),
          zoom?.range ?? {},
          formatTime,
        ),
        dynamicsSummary,
        viewSummary,
      }),
    [
      meta,
      hidden,
      smoothed,
      available,
      data,
      zoom,
      dynamicsSummary,
      viewSummary,
    ],
  );

  // Rests at the wall of a pool cover no distance, so they have no band.
  // Older feeds carry no RECOVERY type, only a 0 m lap.
  const bandLaps = useMemo(
    () =>
      (laps ?? []).filter(
        (lap) => !(meta.isSwimming && (lap.isRest || lap.distance === 0)),
      ),
    [laps, meta.isSwimming],
  );

  // The verdict on the halves of a run is no answer to how the reps went, so
  // the Reps view has no line until its own sentence is there.
  const fade = repsFeed?.reps?.data?.fade?.summary;
  const takeaway = view === "reps" ? fade && sentence(fade) : splits?.verdict;

  return (
    <CardStack>
      <FillTop>
        <CardHeader title={meta.name} subtitle={cardSubtitle(meta)} />
        <div className={styles.summary} data-view={view}>
          {takeaway && <Takeaway>{takeaway}</Takeaway>}
          <StatStrip stats={summaryStats(meta)} />
        </div>
        {views.length > 1 && (
          <div ref={viewsRef} className={styles.views}>
            <PillGroup label="View">
              {views.map((v) => (
                <Pill key={v} active={v === view} onClick={() => setView(v)}>
                  {VIEW_LABELS[v]}
                </Pill>
              ))}
            </PillGroup>
            {view === "splits" && isLong && (
              <PillButton onClick={() => setGrouped(!grouped)}>
                {grouped
                  ? `Show all ${splits?.rows.length} km`
                  : "Show 5 km groups"}
              </PillButton>
            )}
          </div>
        )}
      </FillTop>

      {hasNothingToChart ? (
        <EmptyState>
          This activity has no recorded streams, so there is nothing to chart.
        </EmptyState>
      ) : view === "splits" && splits ? (
        <SplitsView
          splits={splits}
          speed={meta.speed}
          grouped={grouped}
          mode={mode}
          onSelect={zoomToSplit}
        />
      ) : view === "reps" && repsFeed ? (
        <RepsView
          reps={repsFeed.reps}
          similar={repsFeed.similar}
          onRetryReps={repsFeed.retryReps}
          onRetrySimilar={repsFeed.retrySimilar}
          speed={meta.speed}
        />
      ) : (
        <StreamsView
          data={data}
          meta={meta}
          laps={bandLaps}
          mode={mode}
          available={available}
          hidden={hidden}
          onHiddenChange={setHidden}
          smooth={smoothed}
          onSmoothChange={setSmooth}
          zoom={zoom}
          onZoom={setZoom}
        />
      )}
    </CardStack>
  );
}
