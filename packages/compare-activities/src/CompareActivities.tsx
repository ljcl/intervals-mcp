import { speedDisplayForSport } from "@intervals-mcp/data";
import {
  type AppMode,
  CardHeader,
  CardRow,
  CardStack,
  EmptyState,
  type ModelContextApp,
  Note,
  Pill,
  PillGroup,
  Skeleton,
  SourceNote,
  Takeaway,
  useFill,
  useModelContextSync,
  useViewTool,
  type ViewToolRegistry,
} from "@intervals-mcp/ui";
import { useMemo, useState } from "react";
import {
  alignSeries,
  paceCategory,
  pairCadenceUnit,
  sharedAxes,
  sharedMetrics,
  toMetricSeries,
} from "./align";
import styles from "./CompareActivities.module.css";
import { CompareTable } from "./CompareTable";
import { cardWarnings, elevationNotes, withSideNames } from "./cardText";
import { compareRows } from "./compareRows";
import { buildCompareContextSummary } from "./contextSummary";
import { KmRows } from "./KmRows";
import { metricLabel, OverlayChart } from "./OverlayChart";
import { comparisonTitle, runSides } from "./runSides";
import {
  describeSetMetric,
  NOTHING_TO_CHOOSE,
  resolveSetMetric,
  type SetMetricArgs,
} from "./setMetric";
import {
  type ActivityStreamData,
  type AxisKey,
  type CompareData,
  type MetricKey,
  type ViewKey,
} from "./types";

interface CompareActivitiesProps {
  a: ActivityStreamData;
  b: ActivityStreamData;
  /** The server's comparison; the overlay still renders without it. */
  compare: CompareData | null;
  /** The comparison is still loading: a skeleton holds its place. */
  compareLoading?: boolean;
  mode?: AppMode;
  app?: ModelContextApp;
  viewToolRegistry?: ViewToolRegistry | null;
}

const NONE_HIDDEN = { a: false, b: false };

export function CompareActivities({
  a,
  b,
  compare,
  compareLoading = false,
  mode = "desktop",
  app,
  viewToolRegistry = null,
}: CompareActivitiesProps) {
  const isMobile = mode === "mobile";
  const fill = useFill();

  const category = paceCategory(a.activityType, b.activityType);
  const isRunPair = category === "run";
  const display = speedDisplayForSport(category);
  const cadenceUnit = pairCadenceUnit(a.activityType, b.activityType);

  const seriesA = useMemo(() => toMetricSeries(a, category), [a, category]);
  const seriesB = useMemo(() => toMetricSeries(b, category), [b, category]);
  const metrics = useMemo(
    () => sharedMetrics(seriesA, seriesB),
    [seriesA, seriesB],
  );
  const axes = useMemo(() => sharedAxes(seriesA, seriesB), [seriesA, seriesB]);

  const [metric, setMetric] = useState<MetricKey | null>(metrics[0] ?? null);
  const [axis, setAxis] = useState<AxisKey>(axes[0] ?? "time");
  const [hidden, setHidden] = useState(NONE_HIDDEN);
  /** Null until someone chooses, so that the view can follow the data. */
  const [chosenView, setView] = useState<ViewKey | null>(null);

  const km = compare?.km_comparison;
  const kmLoading = compareLoading && isRunPair && metric !== null;
  const hasKm = kmLoading || Boolean(km?.rows.length);
  const view: ViewKey = hasKm ? (chosenView ?? "km") : "overlay";
  const hasOverlay = metric !== null;

  const aligned = useMemo(
    () => alignSeries(seriesA, seriesB, axis),
    [seriesA, seriesB, axis],
  );

  /**
   * `set-metric`: the model chooses the overlay metric and axis from what
   * both activities recorded, and the card shows the overlay. Installed here
   * rather than declared here (see `viewToolDeclarations.ts`).
   */
  useViewTool(viewToolRegistry, "set-metric", (args) => {
    const labelOf = (key: MetricKey) => metricLabel(key, display);
    const result = resolveSetMetric(
      args as SetMetricArgs,
      metrics,
      axes,
      labelOf,
    );
    if (result.kind === "error") return { text: result.text, isError: true };

    // What the call left alone stays as it is, and is described as such.
    const nextMetric = result.metric ?? metric;
    const nextAxis = result.axis ?? axis;
    // Unreachable once `resolveSetMetric` has accepted: it refuses a pair
    // with no shared metric, which is the only way `metric` starts null.
    if (!nextMetric) return { text: NOTHING_TO_CHOOSE, isError: true };

    setMetric(nextMetric);
    setAxis(nextAxis);
    setView("overlay");
    return { text: describeSetMetric(nextMetric, nextAxis, labelOf) };
  });

  useModelContextSync(
    app,
    () =>
      buildCompareContextSummary({
        compare,
        view,
        metric,
        axis,
        paceLabel: display.label.toLowerCase(),
      }),
    [compare, view, metric, axis, display],
  );

  const dateA = compare?.activity_1.date ?? a.summary?.date;
  const dateB = compare?.activity_2.date ?? b.summary?.date;
  const thisYear = new Date().getFullYear();
  const [sides, title] = useMemo(() => {
    const first = { name: a.name, type: a.activityType, date: dateA };
    const second = { name: b.name, type: b.activityType, date: dateB };
    return [runSides(first, second, thisYear), comparisonTitle(first, second)];
  }, [a.name, a.activityType, dateA, b.name, b.activityType, dateB, thisYear]);
  const rows = useMemo(() => (compare ? compareRows(compare) : []), [compare]);

  const inWords = (text: string) => withSideNames(text, sides);
  const verdict = km?.verdict ? inWords(km.interpretation) : null;
  const takeaway =
    compare?.takeaway ?? (verdict && { text: verdict, level: "info" as const });
  // With a short takeaway the full verdict, with its numbers, is in the notes.
  const about = [
    compare?.takeaway && verdict,
    compare?.efficiency?.note,
  ].filter((line) => line != null);

  const controls = [
    hasKm && (
      <PillGroup key="view" label="View">
        <Pill active={view === "km"} onClick={() => setView("km")}>
          By km
        </Pill>
        <Pill active={view === "overlay"} onClick={() => setView("overlay")}>
          Overlay
        </Pill>
      </PillGroup>
    ),
    view === "overlay" && axes.length > 1 && hasOverlay && (
      <PillGroup key="axis" label="X-axis">
        {axes.map((key) => (
          <Pill key={key} active={key === axis} onClick={() => setAxis(key)}>
            {key === "distance" ? "Distance" : "Time"}
          </Pill>
        ))}
      </PillGroup>
    ),
    view === "overlay" && metrics.length > 1 && (
      <PillGroup key="metric" label="Metric">
        {metrics.map((key) => (
          <Pill
            key={key}
            active={key === metric}
            onClick={() => setMetric(key)}
          >
            {/* Short on a phone, so that the pills fit one row. */}
            {isMobile && key === "heartrate" ? "HR" : metricLabel(key, display)}
          </Pill>
        ))}
      </PillGroup>
    ),
  ].filter(Boolean);

  // Pace, heart rate and efficiency; over a fullscreen chart the first two.
  const isTallChart = fill === "tall" && view === "overlay" && hasOverlay;
  const foldedRows =
    isMobile && fill !== "wide" ? (isTallChart ? 2 : 3) : undefined;

  return (
    <CardStack>
      <CardHeader title={title} subtitle={a.name === b.name ? a.name : null} />
      {takeaway && <Takeaway level={takeaway.level}>{takeaway.text}</Takeaway>}

      <div className={styles.body}>
        <CompareTable
          sides={sides}
          rows={rows}
          loading={compareLoading}
          foldedRows={foldedRows}
          short={isMobile}
          hidden={view === "overlay" && hasOverlay ? hidden : undefined}
          onToggle={(side) =>
            setHidden((prev) => ({ ...prev, [side]: !prev[side] }))
          }
        />

        <div className={styles.view}>
          {controls.length > 0 && <CardRow>{controls}</CardRow>}

          {view === "km" ? (
            km ? (
              <KmRows rows={km.rows} sides={sides} wide={!isMobile} />
            ) : (
              <Skeleton variant="chart" />
            )
          ) : metric ? (
            <OverlayChart
              sides={sides}
              data={aligned}
              metric={metric}
              axis={axis}
              category={category}
              cadenceUnit={cadenceUnit}
              hidden={hidden}
              mode={mode}
            />
          ) : (
            <EmptyState>
              These activities have no overlapping streams to overlay.
            </EmptyState>
          )}
        </div>
      </div>

      {compare &&
        cardWarnings(compare).map((warning) => (
          <Note key={warning} tone="care">
            {inWords(warning)}
          </Note>
        ))}
      {compare?.weather_note && <Note>{inWords(compare.weather_note)}</Note>}
      {elevationNotes(
        compare?.elevation_note,
        view === "km" ? km?.basis_note : null,
      ).map((note) => (
        <Note key={note}>{inWords(note)}</Note>
      ))}
      {km && !km.verdict && <Note>{inWords(km.interpretation)}</Note>}
      {/* A pair that is not two runs has a warning that says so already. */}
      {isRunPair && !km && compare?.km_comparison_note && (
        <Note>No table by km: {inWords(compare.km_comparison_note)}.</Note>
      )}
      {about.length > 0 && <SourceNote about={about} />}
    </CardStack>
  );
}
