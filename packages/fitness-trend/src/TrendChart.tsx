import { formatShortDate } from "@intervals-mcp/data";
import { GRID_DASHARRAY, getChartTokens } from "@intervals-mcp/design-system";
import { EmptyState, pressedPoint } from "@intervals-mcp/ui";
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
import styles from "./chartView.module.css";
import {
  BAND_COLORS,
  buildChartRows,
  handoverDate,
  hasRecordedLoad,
  isPlanned,
  loadsAfterDate,
  planDays,
  projectionDayLabel,
  projectionLabel,
  restAfterDate,
} from "./normalize";
import { TrendTooltip } from "./TrendTooltip";
import { type FitnessTrendData, type TrendBand } from "./types";

/** Dashes marking the forward half — plan or projection, never recorded. */
const PLAN_DASHARRAY = "5 4";

export interface TrendChartProps {
  data: FitnessTrendData;
  /** Draw the fitness (CTL) area. */
  showCtl: boolean;
  /** Draw the fatigue (ATL) line. */
  showAtl: boolean;
  /** Draw the form (TSB) line on the right axis. */
  showTsb: boolean;
  /** Draw the dashed forward half (taper plan, calendar plan, or rest projection). */
  showPlan: boolean;
  /**
   * Band kinds to leave unshaded. Kinds rather than a boolean because a window
   * can carry fatigue and ramp bands at once, and they read as one smear when
   * neither can be switched off.
   */
  hiddenBandKinds?: TrendBand["kind"][];
  mode?: "mobile" | "desktop";
  /** The day the row under the chart shows, marked on the chart. */
  selectedDate?: string | null;
  onSelectDate?: (date: string) => void;
}

export function TrendChart({
  data,
  showCtl,
  showAtl,
  showTsb,
  showPlan,
  hiddenBandKinds = [],
  mode = "desktop",
  selectedDate = null,
  onSelectDate,
}: TrendChartProps) {
  const isMobile = mode === "mobile";
  const tokens = {
    ...getChartTokens(mode),
    marginRight: isMobile ? 4 : 8,
    // Two axes leave no room to pull in on mobile: a negative left margin
    // clips "100" to "0".
    marginLeft: 0,
    marginTop: 8,
    // Bottom margin must fit tick label descenders; see docs/mcp-apps.md.
    marginBottom: 24,
  };

  const rows = useMemo(() => buildChartRows(data), [data]);
  const a11y = useMemo(
    () =>
      buildTrendA11y(data, {
        showCtl,
        showAtl,
        showTsb,
        showPlan,
        hiddenBandKinds,
      }),
    [data, showCtl, showAtl, showTsb, showPlan, hiddenBandKinds],
  );
  const handover = handoverDate(data);
  const planned = isPlanned(data);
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

  // The categorical axis is keyed on the date, so a band spans the rows of
  // its own dates; one whose dates are not charted is skipped.
  const bands = useMemo(() => {
    const dates = new Set(rows.map((row) => row.date));
    return data.bands.filter(
      (band) =>
        !hiddenBandKinds.includes(band.kind) &&
        dates.has(band.startDate) &&
        dates.has(band.endDate),
    );
  }, [data.bands, rows, hiddenBandKinds]);

  if (!hasRecordedLoad(data)) {
    return (
      <EmptyState>
        No training load recorded in this window. CTL and ATL have nothing to
        build from yet.
      </EmptyState>
    );
  }

  return (
    <div className={styles.container}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          // With no tooltip its arrow keys would move dots that nothing explains.
          accessibilityLayer={!isMobile}
          title={a11y.title}
          desc={a11y.desc}
          data={rows}
          onClick={(_, event) => {
            const row = pressedPoint(event, rows);
            if (row) onSelectDate?.(row.date);
          }}
          margin={{
            top: tokens.marginTop,
            right: tokens.marginRight,
            bottom: tokens.marginBottom,
            left: tokens.marginLeft,
          }}
        >
          <CartesianGrid
            strokeDasharray={GRID_DASHARRAY}
            stroke="var(--color-border-tertiary)"
            vertical={false}
          />
          <XAxis
            dataKey="date"
            tickFormatter={(date: string) => formatShortDate(date)}
            tick={{
              fontSize: tokens.axisFont,
              fill: "var(--color-text-tertiary)",
            }}
            tickLine={false}
            axisLine={{ stroke: "var(--color-border-secondary)" }}
            interval="preserveStartEnd"
            minTickGap={isMobile ? 40 : 28}
          />
          <YAxis
            yAxisId="load"
            domain={[0, "auto"]}
            tick={{
              fontSize: tokens.axisFont,
              fill: "var(--color-text-tertiary)",
            }}
            tickLine={false}
            axisLine={false}
            width={isMobile ? 36 : 40}
            label={
              isMobile
                ? undefined
                : {
                    value: "CTL / ATL",
                    angle: -90,
                    position: "insideLeft",
                    style: { fontSize: 11, fill: "var(--color-text-tertiary)" },
                  }
            }
          />
          <YAxis
            yAxisId="form"
            orientation="right"
            tick={{
              fontSize: tokens.axisFont,
              fill: "var(--color-text-tertiary)",
            }}
            tickLine={false}
            axisLine={false}
            width={isMobile ? 32 : 38}
            hide={!showTsb}
            label={
              isMobile
                ? undefined
                : {
                    value: "TSB",
                    angle: 90,
                    position: "insideRight",
                    style: { fontSize: 11, fill: "var(--color-text-tertiary)" },
                  }
            }
          />

          {bands.map((band) => (
            <ReferenceArea
              key={`${band.kind}-${band.startDate}`}
              yAxisId="load"
              x1={band.startDate}
              x2={band.endDate}
              fill={BAND_COLORS[band.kind]}
              fillOpacity={0.12}
              ifOverflow="extendDomain"
            />
          ))}

          {showTsb && (
            <ReferenceLine
              yAxisId="form"
              y={0}
              stroke="var(--chart-grade)"
              strokeDasharray={GRID_DASHARRAY}
            />
          )}
          {showPlan && handover && rows.length > data.series.length && (
            <ReferenceLine
              yAxisId="load"
              x={handover}
              stroke="var(--color-border-primary)"
              strokeDasharray={PLAN_DASHARRAY}
              label={{
                value: planned
                  ? "plan"
                  : data.projectionSource && restAfter !== handover
                    ? "calendar plan"
                    : projectionLabel(data) === "Planned loads projection"
                      ? "planned loads"
                      : "rest",
                position: "insideTopRight",
                style: { fontSize: 10, fill: "var(--color-text-tertiary)" },
              }}
            />
          )}
          {showPlan && partLine && (
            <ReferenceLine
              yAxisId="load"
              x={partLine}
              stroke="var(--color-border-primary)"
              strokeDasharray={PLAN_DASHARRAY}
              label={{
                value: loadsAfter ? "planned loads" : "rest",
                // The longer label can fit on neither side on a phone, so it
                // goes under the hand-over label, where the chart is wide.
                position:
                  partLabelRight && !loadsAfter
                    ? "insideTopLeft"
                    : "insideTopRight",
                dy: loadsAfter ? 12 : 0,
                style: { fontSize: 10, fill: "var(--color-text-tertiary)" },
              }}
            />
          )}

          {selectedDate && (
            <ReferenceLine
              yAxisId="load"
              x={selectedDate}
              stroke="var(--color-border-primary)"
            />
          )}

          {!isMobile && (
            <RechartsTooltip
              content={
                <TrendTooltip
                  planned={planned}
                  projection={(date) => projectionDayLabel(data, date)}
                />
              }
            />
          )}

          {showCtl && (
            <Area
              yAxisId="load"
              type="monotone"
              dataKey="ctl"
              name="Fitness"
              stroke="var(--chart-pace)"
              strokeWidth={tokens.strokeWidth}
              fill="var(--chart-pace)"
              fillOpacity={0.16}
              dot={false}
              connectNulls={false}
            />
          )}
          {showAtl && (
            <Line
              yAxisId="load"
              type="monotone"
              dataKey="atl"
              name="Fatigue"
              stroke="var(--chart-heartrate)"
              strokeWidth={tokens.secondaryStrokeWidth}
              dot={false}
              connectNulls={false}
            />
          )}
          {showTsb && (
            <Line
              yAxisId="form"
              type="monotone"
              dataKey="tsb"
              name="Form"
              stroke="var(--chart-power)"
              strokeWidth={tokens.secondaryStrokeWidth}
              dot={false}
              connectNulls={false}
            />
          )}

          {showPlan && showCtl && (
            <Line
              yAxisId="load"
              type="monotone"
              dataKey="planCtl"
              name="Fitness (plan)"
              stroke="var(--chart-pace)"
              strokeWidth={tokens.strokeWidth}
              strokeDasharray={PLAN_DASHARRAY}
              dot={false}
              connectNulls={false}
            />
          )}
          {showPlan && showAtl && (
            <Line
              yAxisId="load"
              type="monotone"
              dataKey="planAtl"
              name="Fatigue (plan)"
              stroke="var(--chart-heartrate)"
              strokeWidth={tokens.secondaryStrokeWidth}
              strokeDasharray={PLAN_DASHARRAY}
              dot={false}
              connectNulls={false}
            />
          )}
          {showPlan && showTsb && (
            <Line
              yAxisId="form"
              type="monotone"
              dataKey="planTsb"
              name="Form (plan)"
              stroke="var(--chart-power)"
              strokeWidth={tokens.secondaryStrokeWidth}
              strokeDasharray={PLAN_DASHARRAY}
              dot={false}
              connectNulls={false}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
