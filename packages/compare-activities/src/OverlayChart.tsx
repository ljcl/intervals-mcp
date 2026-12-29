import {
  formatTime,
  percentileRange,
  type SpeedDisplay,
  type SpeedSport,
  speedDisplayForSport,
} from "@intervals-mcp/data";
import {
  activeDot,
  CHART_MARGIN,
  getChartTokens,
  gridProps,
  lineCursor,
  xAxisProps,
  yAxisProps,
} from "@intervals-mcp/design-system";
import {
  type AppMode,
  ChartFrame,
  ChartPanel,
  TooltipEntry,
  Tooltip as UiTooltip,
} from "@intervals-mcp/ui";
import { useMemo } from "react";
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
import { alignedKey, type PairCadenceUnit, speedTicks } from "./align";
import { type RunSide } from "./runSides";
import { type AlignedPoint, type AxisKey, type MetricKey } from "./types";

export function metricLabel(metric: MetricKey, display: SpeedDisplay): string {
  switch (metric) {
    case "pace":
      return display.label;
    case "heartrate":
      return "Heart rate";
    case "power":
      return "Power";
    case "cadence":
      return "Cadence";
    case "altitude":
      return "Elevation";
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
  return String(Math.round(value));
}

/** Km ticks for the distance axis (streams carry metres). */
function formatKmTick(metres: number): string {
  const km = metres / 1000;
  return `${km >= 10 ? Math.round(km) : Math.round(km * 10) / 10} km`;
}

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

  // Activity 2 minus activity 1 at this point. Pace deltas read best in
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
              metric === "pace" ? diff.toFixed(1) : Math.round(diff)
            }`,
            unit,
          };
  }

  return (
    <UiTooltip
      timestamp={
        axis === "distance" ? formatKmTick(label ?? 0) : formatTime(label ?? 0)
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
          label="difference"
          value={delta.value}
          unit={delta.unit}
        />
      )}
    </UiTooltip>
  );
}

/* ── Chart ────────────────────────────────────────────────────── */

interface OverlayChartProps {
  sides: [RunSide, RunSide];
  data: AlignedPoint[];
  metric: MetricKey;
  axis: AxisKey;
  category: SpeedSport;
  cadenceUnit: PairCadenceUnit;
  hidden: { a: boolean; b: boolean };
  mode: AppMode;
}

/** One metric of both activities on a shared distance or time axis. */
export function OverlayChart({
  sides,
  data,
  metric,
  axis,
  category,
  cadenceUnit,
  hidden,
  mode,
}: OverlayChartProps) {
  const display = speedDisplayForSport(category);
  const tokens = getChartTokens(mode);

  // The 2nd to 98th percentile across both lines, so a stop or a sprint does
  // not squash the rest flat. Outliers clip at the plot edge.
  const ticks = useMemo(() => {
    if (metric !== "pace") return undefined;
    const range = percentileRange(data.flatMap((p) => [p.aPace, p.bPace]));
    return range ? speedTicks(range, display.reversed) : undefined;
  }, [data, metric, display]);
  const description = useMemo(
    () =>
      buildCompareA11yDescription({
        nameA: sides[0].fullName,
        nameB: sides[1].fullName,
        metric,
        axis,
        category,
        cadenceUnit,
        data,
        hidden,
      }),
    [sides, metric, axis, category, cadenceUnit, data, hidden],
  );

  // The pills re-render the card; a chart of 240 points does not need to.
  const chart = useMemo(
    () => (
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          accessibilityLayer
          title={buildCompareA11yTitle(sides[0].fullName, sides[1].fullName)}
          desc={description}
          data={data}
          margin={CHART_MARGIN}
        >
          <CartesianGrid {...gridProps} />
          <XAxis
            {...xAxisProps(mode)}
            dataKey="x"
            type="number"
            domain={[0, "dataMax"]}
            tickFormatter={axis === "distance" ? formatKmTick : formatTime}
          />
          <YAxis
            {...yAxisProps}
            domain={ticks ? [ticks[0]!, ticks.at(-1)!] : ["auto", "auto"]}
            ticks={ticks}
            interval={0}
            allowDataOverflow={ticks !== undefined}
            reversed={metric === "pace" && display.reversed}
            tickCount={5}
            tickFormatter={(v: number) => formatMetricValue(v, metric, display)}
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
            cursor={lineCursor}
            isAnimationActive={false}
            allowEscapeViewBox={{ x: false, y: false }}
            wrapperStyle={{ pointerEvents: "none", zIndex: 10 }}
          />
          {sides
            .filter((side) => !hidden[side.key])
            .map((side) => (
              <Line
                key={side.key}
                type="monotone"
                dataKey={alignedKey(side.key, metric)}
                name={side.label}
                stroke={side.color}
                dot={false}
                activeDot={activeDot}
                strokeWidth={tokens.strokeWidth}
                connectNulls={false}
              />
            ))}
        </ComposedChart>
      </ResponsiveContainer>
    ),
    [
      sides,
      data,
      metric,
      axis,
      category,
      cadenceUnit,
      hidden,
      mode,
      display,
      tokens,
      ticks,
      description,
    ],
  );

  return (
    <ChartFrame>
      <ChartPanel
        series={sides.filter((side) => !hidden[side.key])}
        unit={`${metricLabel(metric, display)}, ${metricUnit(metric, display, cadenceUnit)}`}
      >
        {chart}
      </ChartPanel>
    </ChartFrame>
  );
}
