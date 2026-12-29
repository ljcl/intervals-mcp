import { formatShortDate } from "@intervals-mcp/data";
import {
  activeDot,
  annotationText,
  CHART_MARGIN,
  GRID_DASHARRAY,
  getChartTokens,
  gridProps,
  lineCursor,
  PLANNED_DASHARRAY,
  xAxisProps,
  yAxisProps,
} from "@intervals-mcp/design-system";
import {
  ChartFrame,
  ChartPanel,
  type PanelSeries,
  pressedPoint,
} from "@intervals-mcp/ui";
import { useMemo } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  Tooltip as RechartsTooltip,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import { buildTrendA11y } from "./a11y";
import {
  BAND_COLORS,
  BAND_LABELS,
  buildChartRows,
  dayKind,
  formAhead,
  handoverDate,
  isFormBand,
  isPlanned,
  loadsAfterDate,
  planDays,
  restAfterDate,
} from "./normalize";
import styles from "./TrendChart.module.css";
import { TrendTooltip } from "./TrendTooltip";
import { type FitnessTrendData, type TrendBand } from "./types";

export interface TrendChartProps {
  data: FitnessTrendData;
  /** Draw the fitness (CTL) area. */
  showCtl: boolean;
  /** Draw the fatigue (ATL) line. */
  showAtl: boolean;
  /** Draw the form (TSB) panel. */
  showTsb: boolean;
  /** Draw the dashed forward half (taper plan, calendar plan, or rest projection). */
  showPlan: boolean;
  mode?: "mobile" | "desktop";
  /** The day the row under the chart shows, marked on both panels. */
  selectedDate?: string | null;
  onSelectDate?: (date: string) => void;
}

/** One line of a panel: its recorded days, then its dashed days. */
interface Curve {
  key: "ctl" | "atl" | "form";
  planKey: "planCtl" | "planAtl" | "planForm";
  label: string;
  color: string;
}

const FITNESS: Curve = {
  key: "ctl",
  planKey: "planCtl",
  label: "Fitness",
  color: "var(--chart-fitness)",
};
const FATIGUE: Curve = {
  key: "atl",
  planKey: "planAtl",
  label: "Fatigue",
  color: "var(--chart-fatigue)",
};
const FORM: Curve = {
  key: "form",
  planKey: "planForm",
  label: "Form",
  color: "var(--chart-form)",
};

const plotText = { className: styles.plotText, style: annotationText };

/** Room for the widest band name, "Deep fatigue". */
const BAND_NAME_PX = 68;

/**
 * A band's name. It ends at the band's right edge, because a band is often
 * narrower than its name, and starts there when the plot has no room before it.
 * It takes the side of the plot that the lines leave free: form is low in deep
 * fatigue and high when fresh.
 */
function bandName(band: TrendBand, plotLeft: number) {
  return ({
    viewBox,
  }: {
    viewBox?: { x?: number; y?: number; width?: number; height?: number };
  }) => {
    const { x = 0, y = 0, width = 0, height = 0 } = viewBox ?? {};
    const right = x + width;
    const fits = right - BAND_NAME_PX >= plotLeft;
    return (
      <text
        {...plotText}
        x={fits ? right - 2 : x + 2}
        y={band.kind === "deep-fatigue" ? y + 7 : y + height - 5}
        textAnchor={fits ? "end" : "start"}
      >
        {BAND_LABELS[band.kind]}
      </text>
    );
  };
}

/**
 * Two panels on one date axis: fitness with fatigue, and form, which has its
 * own scale. Each band is in the panel that it is about.
 */
export function TrendChart({
  data,
  showCtl,
  showAtl,
  showTsb,
  showPlan,
  mode = "desktop",
  selectedDate = null,
  onSelectDate,
}: TrendChartProps) {
  const isMobile = mode === "mobile";
  const tokens = getChartTokens(mode);

  const rows = useMemo(() => buildChartRows(data), [data]);
  const a11y = useMemo(
    () => buildTrendA11y(data, { showCtl, showAtl, showTsb, showPlan }),
    [data, showCtl, showAtl, showTsb, showPlan],
  );
  const bands = useMemo(() => {
    const dates = new Set(rows.map((row) => row.date));
    return data.bands.filter(
      (band) => dates.has(band.startDate) && dates.has(band.endDate),
    );
  }, [data.bands, rows]);

  const handover = handoverDate(data);
  // Where a calendar projection stops following a plan: the later days are
  // rest, or the athlete's own loads. With nothing planned
  // that is the handover itself, whose own label then says "rest".
  const restAfter = restAfterDate(data);
  const loadsAfter = loadsAfterDate(data);
  const partLine = loadsAfter ?? (restAfter !== handover ? restAfter : null);
  // The label goes on the roomier side of the line: a plan of a few days
  // leaves no space before it, a rest of a few days none after it.
  const planDates = planDays(data).map((day) => day.date);
  const partLabelRight =
    partLine !== null &&
    planDates.indexOf(partLine) + 1 <= planDates.length / 2;

  const loadCurves = [
    ...(showCtl ? [FITNESS] : []),
    ...(showAtl ? [FATIGUE] : []),
  ];
  const panels = [
    ...(loadCurves.length > 0 ? [loadCurves] : []),
    ...(showTsb ? [[FORM]] : []),
  ];

  const panel = (curves: Curve[], index: number) => {
    const isForm = curves[0] === FORM;
    const first = index === 0;
    const last = index === panels.length - 1;
    const shaded = bands.filter((band) => isFormBand(band) === isForm);
    // The newest of each kind has the name.
    const named = new Set(
      new Map(shaded.map((band) => [band.kind, band])).values(),
    );
    return (
      <ChartPanel
        key={isForm ? "form" : "load"}
        series={curves.map(
          ({ label, color }): PanelSeries => ({ label, color }),
        )}
        unit={
          isForm && data.formUnit === "percent" ? "% of fitness" : undefined
        }
        value={isForm && showPlan ? formAhead(data) : undefined}
      >
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            // With no tooltip its arrow keys would move dots that nothing explains.
            accessibilityLayer={!isMobile}
            title={first ? a11y.title : "Form"}
            desc={
              first ? a11y.desc : "The form line of the chart described above."
            }
            data={rows}
            syncId="fitness-trend"
            onClick={(_, event) => {
              const row = pressedPoint(event, rows);
              if (row) onSelectDate?.(row.date);
            }}
            // Without dates below it, half of the lowest label hangs under the plot.
            margin={last ? CHART_MARGIN : { ...CHART_MARGIN, bottom: 8 }}
          >
            <CartesianGrid {...gridProps} />
            <XAxis
              {...xAxisProps(mode)}
              dataKey="date"
              hide={!last}
              tickFormatter={(date: string) => formatShortDate(date)}
            />
            <YAxis
              {...yAxisProps}
              tickCount={4}
              domain={isForm ? ["auto", "auto"] : [0, "auto"]}
            />

            {shaded.map((band) => (
              <ReferenceArea
                key={`${band.kind}-${band.startDate}`}
                x1={band.startDate}
                x2={band.endDate}
                fill={BAND_COLORS[band.kind]}
                fillOpacity={0.16}
                label={
                  named.has(band)
                    ? bandName(band, CHART_MARGIN.left + yAxisProps.width)
                    : undefined
                }
              />
            ))}

            {isForm && (
              <ReferenceLine
                y={0}
                stroke="var(--color-border-primary)"
                strokeDasharray={GRID_DASHARRAY}
                ifOverflow="extendDomain"
                label={{
                  value: "Fitness = fatigue",
                  position: "insideBottomLeft",
                  // Close to its line: a band's name can be right above it.
                  offset: 2,
                  ...plotText,
                }}
              />
            )}
            {showPlan && handover && planDates.length > 0 && (
              <ReferenceLine
                x={handover}
                stroke="var(--color-border-primary)"
                strokeDasharray={PLANNED_DASHARRAY}
                label={
                  first
                    ? {
                        value: isPlanned(data)
                          ? "plan"
                          : (dayKind(data, planDates[0]!) ?? undefined),
                        position: "insideTopRight",
                        ...plotText,
                      }
                    : undefined
                }
              />
            )}
            {showPlan && partLine && (
              <ReferenceLine
                x={partLine}
                stroke="var(--color-border-primary)"
                strokeDasharray={PLANNED_DASHARRAY}
                label={
                  first
                    ? {
                        value: loadsAfter ? "planned loads" : "rest",
                        // The longer label can fit on neither side on a phone,
                        // so it goes under the handover label, where the chart
                        // is wide.
                        position:
                          partLabelRight && !loadsAfter
                            ? "insideTopLeft"
                            : "insideTopRight",
                        dy: loadsAfter ? 12 : 0,
                        ...plotText,
                      }
                    : undefined
                }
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
                cursor={lineCursor}
                // One tooltip has both panels' values.
                content={first ? <TrendTooltip data={data} /> : () => null}
              />
            )}

            {curves.map((curve) => {
              const shared = {
                type: "monotone" as const,
                dataKey: curve.key,
                stroke: curve.color,
                strokeWidth:
                  curve === FATIGUE
                    ? tokens.secondaryStrokeWidth
                    : tokens.strokeWidth,
                dot: false,
                activeDot: { ...activeDot, fill: curve.color },
                connectNulls: false,
                isAnimationActive: false,
              };
              return curve === FITNESS ? (
                <Area
                  key={curve.key}
                  {...shared}
                  fill={curve.color}
                  fillOpacity={0.12}
                />
              ) : (
                <Line key={curve.key} {...shared} />
              );
            })}
            {showPlan &&
              curves.map((curve) => (
                <Line
                  key={curve.planKey}
                  type="monotone"
                  dataKey={curve.planKey}
                  stroke={curve.color}
                  strokeWidth={
                    curve === FATIGUE
                      ? tokens.secondaryStrokeWidth
                      : tokens.strokeWidth
                  }
                  strokeDasharray={PLANNED_DASHARRAY}
                  dot={false}
                  activeDot={{ ...activeDot, fill: curve.color }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))}
          </ComposedChart>
        </ResponsiveContainer>
      </ChartPanel>
    );
  };

  return <ChartFrame>{panels.map(panel)}</ChartFrame>;
}
