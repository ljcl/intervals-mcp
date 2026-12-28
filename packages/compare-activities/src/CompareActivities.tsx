import {
  formatTime,
  percentileRange,
  type SpeedDisplay,
  type SpeedSport,
  speedDisplayForSport,
} from "@intervals-mcp/data";
import { GRID_DASHARRAY, getChartTokens } from "@intervals-mcp/design-system";
import {
  CardHeader,
  EmptyState,
  FillChart,
  FillTop,
  Legend,
  LegendItem,
  type ModelContextApp,
  Pill,
  PillGroup,
  Skeleton,
  TooltipEntry,
  Tooltip as UiTooltip,
  useFill,
  useModelContextSync,
  useViewTool,
  type ViewToolRegistry,
} from "@intervals-mcp/ui";
import { useMemo, useState } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { buildCompareA11yDescription, buildCompareA11yTitle } from "./a11y";
import {
  alignedKey,
  alignSeries,
  type PairCadenceUnit,
  paceCategory,
  pairCadenceUnit,
  sharedAxes,
  sharedMetrics,
  toMetricSeries,
} from "./align";
import styles from "./CompareActivities.module.css";
import { buildCompareContextSummary } from "./contextSummary";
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
  type CompareSide,
  type MetricKey,
} from "./types";

/** Activity 1 = blue, activity 2 = orange: a colorblind-safe category pair. */
const COLOR_A = "var(--chart-pace)";
const COLOR_B = "var(--chart-cadence)";

function metricLabel(metric: MetricKey, display: SpeedDisplay): string {
  switch (metric) {
    case "pace":
      return display.label;
    case "heartrate":
      return "Heart Rate";
    case "power":
      return "Power";
    case "cadence":
      return "Cadence";
    case "altitude":
      return "Altitude";
  }
}

function metricUnit(
  metric: MetricKey,
  display: SpeedDisplay,
  cadenceUnit: PairCadenceUnit,
): string {
  switch (metric) {
    case "pace":
      return display.unit;
    case "heartrate":
      return "bpm";
    case "power":
      return "W";
    case "cadence":
      return cadenceUnit;
    case "altitude":
      return "m";
  }
}

function formatMetricValue(
  value: number,
  metric: MetricKey,
  display: SpeedDisplay,
): string {
  if (metric === "pace") return display.format(value);
  if (metric === "heartrate" || metric === "cadence") {
    return String(Math.round(value));
  }
  return value.toFixed(1);
}

/** Km ticks for the distance axis (streams carry metres). */
function formatKm(metres: number): string {
  const km = metres / 1000;
  return `${km >= 10 ? Math.round(km) : Math.round(km * 10) / 10}km`;
}

/* ── Tooltip ──────────────────────────────────────────────────── */

interface TooltipPayloadEntry {
  dataKey: string;
  name: string;
  value: number | null;
  color: string;
}

interface CompareTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadEntry[];
  label?: number;
  metric: MetricKey;
  category: SpeedSport;
  cadenceUnit: PairCadenceUnit;
  axis: AxisKey;
}

export function CompareTooltip({
  active,
  payload,
  label,
  metric,
  category,
  cadenceUnit,
  axis,
}: CompareTooltipProps) {
  if (!active || !payload?.length) return null;
  const entries = payload.filter(
    (e): e is TooltipPayloadEntry & { value: number } => e.value != null,
  );
  if (!entries.length) return null;

  const display = speedDisplayForSport(category);
  const unit = metricUnit(metric, display, cadenceUnit);
  const aEntry = entries.find((e) => e.dataKey === alignedKey("a", metric));
  const bEntry = entries.find((e) => e.dataKey === alignedKey("b", metric));

  // Δ = activity 2 − activity 1 at this point. Pace deltas read best in
  // seconds per km or per 100 m; everything else in the metric's own unit.
  let delta: { value: string; unit: string } | null = null;
  if (aEntry && bEntry) {
    const diff = bEntry.value - aEntry.value;
    delta =
      metric === "pace" && display.reversed
        ? {
            value: `${diff > 0 ? "+" : ""}${Math.round(diff * 60)}`,
            unit: display.unit === "min/km" ? "s/km" : "s/100m",
          }
        : {
            value: `${diff > 0 ? "+" : ""}${
              metric === "heartrate" || metric === "cadence"
                ? Math.round(diff)
                : diff.toFixed(1)
            }`,
            unit,
          };
  }

  return (
    <UiTooltip
      timestamp={
        axis === "distance" ? formatKm(label ?? 0) : formatTime(label ?? 0)
      }
    >
      {entries.map((entry) => (
        <TooltipEntry
          key={entry.dataKey}
          color={entry.color}
          label={entry.name}
          value={formatMetricValue(entry.value, metric, display)}
          unit={unit}
        />
      ))}
      {delta && (
        <TooltipEntry
          color="var(--color-text-tertiary)"
          label="Δ 2−1"
          value={delta.value}
          unit={delta.unit}
        />
      )}
    </UiTooltip>
  );
}

/* ── Delta summary bar ────────────────────────────────────────── */

interface DeltaTile {
  key: string;
  label: string;
  a: string;
  b: string;
  delta: string;
  /** Colors the delta: better = success, worse = danger. */
  trend?: "better" | "worse";
}

function signed(value: number, digits = 0): string {
  const rounded = digits === 0 ? Math.round(value) : value.toFixed(digits);
  return `${value > 0 ? "+" : ""}${rounded}`;
}

/**
 * One side's speed in the pair's unit: the server's own `/100m` pace or km/h
 * when it sent one, else km/h from distance over moving time, which a mixed
 * pair's run or swim side needs (the overlay draws that pair in km/h too).
 */
function sideSpeed(side: CompareSide, sport: SpeedSport): string | null {
  if (sport === "swim") {
    return side.pace_min_per_100m && `${side.pace_min_per_100m}/100m`;
  }
  const display = speedDisplayForSport("other");
  const kmh =
    side.speed_kmh ??
    display.fromMps(
      side.moving_time_s > 0
        ? (side.distance_km * 1000) / side.moving_time_s
        : null,
    );
  return kmh == null ? null : `${display.format(kmh)}km/h`;
}

export function buildDeltaTiles(compare: CompareData): DeltaTile[] {
  const { activity_1: a1, activity_2: a2, differences, efficiency } = compare;
  const tiles: DeltaTile[] = [
    {
      key: "distance",
      label: "Distance",
      a: `${a1.distance_km}km`,
      b: `${a2.distance_km}km`,
      delta: `${signed(differences.distance_km, 2)}km`,
    },
    {
      key: "time",
      label: "Time",
      a: formatTime(a1.moving_time_s),
      b: formatTime(a2.moving_time_s),
      delta: "",
    },
  ];

  if (
    a1.pace_min_per_km &&
    a2.pace_min_per_km &&
    differences.pace_delta_min_per_km
  ) {
    tiles.push({
      key: "pace",
      label: "Pace",
      a: a1.pace_min_per_km,
      b: a2.pace_min_per_km,
      delta: `${differences.pace_delta_min_per_km}/km`,
      trend:
        differences.pace_delta_interpretation === "faster"
          ? "better"
          : differences.pace_delta_interpretation === "slower"
            ? "worse"
            : undefined,
    });
  } else {
    const sport = paceCategory(a1.type, a2.type);
    const speedA = sport === "run" ? null : sideSpeed(a1, sport);
    const speedB = sport === "run" ? null : sideSpeed(a2, sport);
    if (speedA && speedB) {
      tiles.push({
        key: "speed",
        label: speedDisplayForSport(sport).label,
        a: speedA,
        b: speedB,
        delta: "",
      });
    }
  }
  if (
    a1.average_hr != null &&
    a2.average_hr != null &&
    differences.avg_hr != null
  ) {
    tiles.push({
      key: "hr",
      label: "Avg HR",
      a: `${a1.average_hr}`,
      b: `${a2.average_hr}`,
      delta: `${signed(differences.avg_hr)}bpm`,
    });
  }
  if (
    a1.cadence_spm != null &&
    a2.cadence_spm != null &&
    differences.cadence_spm != null
  ) {
    tiles.push({
      key: "cadence",
      label: "Cadence",
      a: `${a1.cadence_spm}`,
      b: `${a2.cadence_spm}`,
      delta: `${signed(differences.cadence_spm)}spm`,
    });
  }
  // An activity with no elevation data (an indoor run) has no gain, not 0 m.
  if (
    a1.elevation_gain_m != null &&
    a2.elevation_gain_m != null &&
    differences.elevation_gain_m != null
  ) {
    tiles.push({
      key: "elevation",
      label: "Elevation",
      a: `${Math.round(a1.elevation_gain_m)}m`,
      b: `${Math.round(a2.elevation_gain_m)}m`,
      delta: `${signed(differences.elevation_gain_m)}m`,
    });
  }
  if (efficiency) {
    tiles.push({
      key: "efficiency",
      label: "Efficiency",
      a: efficiency.activity_1.toFixed(2),
      b: efficiency.activity_2.toFixed(2),
      delta: `${signed(efficiency.change_percent, 1)}%`,
      trend:
        efficiency.interpretation === "improved"
          ? "better"
          : efficiency.interpretation === "declined"
            ? "worse"
            : undefined,
    });
  }
  return tiles;
}

/* ── Main view ────────────────────────────────────────────────── */

interface CompareActivitiesProps {
  a: ActivityStreamData;
  b: ActivityStreamData;
  /** Aggregate summary; the overlay still renders without it. */
  compare: CompareData | null;
  /** The summary is still loading: a skeleton holds the delta bar's place. */
  compareLoading?: boolean;
  mode?: "mobile" | "desktop";
  app?: ModelContextApp;
  viewToolRegistry?: ViewToolRegistry | null;
}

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
  const isCompact = isMobile;
  const fills = useFill() !== null;
  const tokens = useMemo(
    () => ({
      ...getChartTokens(mode),
      marginRight: isMobile ? 24 : 12,
      marginLeft: isMobile ? 0 : -8,
      marginTop: isMobile ? 8 : 5,
      // Bottom margin must fit tick label descenders; see docs/mcp-apps.md.
      marginBottom: 24,
    }),
    [mode, isMobile],
  );

  const category = paceCategory(a.activityType, b.activityType);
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
  const [hidden, setHidden] = useState<{ a: boolean; b: boolean }>({
    a: false,
    b: false,
  });

  const aligned = useMemo(
    () => alignSeries(seriesA, seriesB, axis),
    [seriesA, seriesB, axis],
  );

  /**
   * `set-metric`: the model chooses the overlay metric and axis from what
   * both activities recorded. Installed here rather than declared here (see
   * `viewToolDeclarations.ts`).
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
    return { text: describeSetMetric(nextMetric, nextAxis, labelOf) };
  });

  useModelContextSync(
    app,
    () =>
      buildCompareContextSummary({
        compare,
        metric,
        axis,
        paceLabel: display.label.toLowerCase(),
      }),
    [compare, metric, axis, display],
  );

  const tiles = useMemo(
    () => (compare ? buildDeltaTiles(compare) : []),
    [compare],
  );

  const toggleLine = (side: "a" | "b") =>
    setHidden((prev) => ({ ...prev, [side]: !prev[side] }));

  // Screen-reader narration, computed outside the chart memo so the
  // memo's dependency is the resulting string.
  const a11yDescription = useMemo(
    () =>
      metric
        ? buildCompareA11yDescription({
            nameA: a.name,
            nameB: b.name,
            metric,
            axis,
            category,
            cadenceUnit,
            data: aligned,
            hidden,
          })
        : "",
    [a.name, b.name, metric, axis, category, cadenceUnit, aligned, hidden],
  );

  // Pace axis domain: 2nd to 98th percentile across both lines, so a stop or
  // a sprint does not squash the rest flat. Outliers clip at the plot edge.
  const paceDomain = useMemo(
    () =>
      metric === "pace"
        ? percentileRange(aligned.flatMap((p) => [p.aPace, p.bPace]))
        : null,
    [aligned, metric],
  );

  const chart = useMemo(() => {
    if (!metric || aligned.length === 0) return null;
    const reversed = metric === "pace" && display.reversed;
    return (
      <ResponsiveContainer
        width="100%"
        {...(fills ? { height: "100%" } : { aspect: tokens.chartAspect })}
      >
        <ComposedChart
          accessibilityLayer
          title={buildCompareA11yTitle(a.name, b.name)}
          desc={a11yDescription}
          data={aligned}
          margin={{
            top: tokens.marginTop,
            right: tokens.marginRight,
            bottom: tokens.marginBottom,
            left: tokens.marginLeft,
          }}
        >
          <CartesianGrid
            horizontal={true}
            vertical={false}
            strokeDasharray={GRID_DASHARRAY}
            stroke="var(--color-border-tertiary)"
          />
          <XAxis
            dataKey="x"
            type="number"
            domain={[0, "dataMax"]}
            tickFormatter={axis === "distance" ? formatKm : formatTime}
            stroke="var(--color-text-tertiary)"
            fontSize={tokens.axisFont}
            interval="preserveStartEnd"
            minTickGap={40}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            domain={paceDomain ?? ["auto", "auto"]}
            allowDataOverflow={paceDomain !== null}
            reversed={reversed}
            stroke="var(--color-text-tertiary)"
            fontSize={tokens.axisFont}
            tickCount={isMobile ? 4 : 5}
            tickFormatter={(v: number) =>
              metric === "pace" && display.reversed
                ? display.format(v)
                : String(Math.round(v))
            }
            axisLine={false}
            tickLine={false}
            width={isMobile ? "auto" : 48}
          />
          <Tooltip
            content={
              <CompareTooltip
                metric={metric}
                category={category}
                cadenceUnit={cadenceUnit}
                axis={axis}
              />
            }
            isAnimationActive={false}
            allowEscapeViewBox={{ x: false, y: false }}
            wrapperStyle={{ pointerEvents: "none", zIndex: 10 }}
          />
          {!hidden.a && (
            <Line
              type="monotone"
              dataKey={alignedKey("a", metric)}
              name={a.name}
              stroke={COLOR_A}
              dot={false}
              strokeWidth={tokens.strokeWidth}
              connectNulls={false}
            />
          )}
          {!hidden.b && (
            <Line
              type="monotone"
              dataKey={alignedKey("b", metric)}
              name={b.name}
              stroke={COLOR_B}
              dot={false}
              strokeWidth={tokens.strokeWidth}
              connectNulls={false}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    );
  }, [
    aligned,
    metric,
    axis,
    category,
    display,
    cadenceUnit,
    hidden,
    isMobile,
    fills,
    paceDomain,
    tokens,
    a.name,
    b.name,
    a11yDescription,
  ]);

  const subtitle = compare
    ? `${compare.activity_1.date} vs ${compare.activity_2.date} · ${compare.activity_2.type}`
    : b.activityType;

  return (
    <div
      className={styles.compareActivities}
      data-compact={isCompact || undefined}
    >
      <FillTop>
        <CardHeader
          title={
            <>
              {a.name} <span className={styles.vs}>vs</span> {b.name}
            </>
          }
          subtitle={subtitle}
          compact={isCompact}
        />

        {compareLoading && <Skeleton variant="bar" />}

        {tiles.length > 0 && (
          <div className={styles.deltaBar}>
            {tiles.map((tile) => (
              <div key={tile.key} className={styles.tile}>
                <div className={styles.tileLabel}>{tile.label}</div>
                <div className={styles.tileValues}>
                  <span className={styles.tileA}>{tile.a}</span>
                  <span className={styles.tileArrow}>→</span>
                  <span className={styles.tileB}>{tile.b}</span>
                </div>
                {tile.delta && (
                  <div className={styles.tileDelta} data-trend={tile.trend}>
                    {tile.delta}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </FillTop>

      {compare?.weather_note && (
        <div className={styles.note}>{compare.weather_note}</div>
      )}

      {compare?.warnings?.length ? (
        <div className={styles.warning}>{compare.warnings.join(" ")}</div>
      ) : null}

      {chart ? (
        <FillChart>{chart}</FillChart>
      ) : (
        <EmptyState>
          These activities have no overlapping streams to overlay.
        </EmptyState>
      )}

      <div className={styles.footer}>
        <div className={styles.footerControls}>
          {metrics.length > 1 && (
            <PillGroup label="Metric">
              {metrics.map((key) => (
                <Pill
                  key={key}
                  active={key === metric}
                  onClick={() => setMetric(key)}
                >
                  {/* Short in fullscreen, so that a phone shows one row. The
                      row this saves is spare room for the tiles. */}
                  {fills && key === "heartrate"
                    ? "HR"
                    : metricLabel(key, display)}
                </Pill>
              ))}
            </PillGroup>
          )}
          {axes.length > 1 && (
            <PillGroup label="X-axis">
              {axes.map((key) => (
                <Pill
                  key={key}
                  active={key === axis}
                  onClick={() => setAxis(key)}
                >
                  {key === "distance" ? "Distance" : "Time"}
                </Pill>
              ))}
            </PillGroup>
          )}
        </div>
        <Legend size={tokens.legendSize}>
          <LegendItem
            color={COLOR_A}
            label={a.name}
            hidden={hidden.a}
            onClick={() => toggleLine("a")}
          />
          <LegendItem
            color={COLOR_B}
            label={b.name}
            hidden={hidden.b}
            onClick={() => toggleLine("b")}
          />
        </Legend>
      </div>
    </div>
  );
}
