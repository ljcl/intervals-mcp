import {
  cadencePaceRegression,
  cadencePaceZoneText,
  cadenceSlopeText,
  computeZoneStats,
  formatPace,
} from "@intervals-mcp/data";
import {
  annotationText,
  CHART_MARGIN,
  gridProps,
  PLANNED_DASHARRAY,
  xAxisProps,
  yAxisProps,
} from "@intervals-mcp/design-system";
import {
  ChartFrame,
  ChartPanel,
  capitalised,
  EmptyState,
  Note,
  RowGrid,
  RowGridRow,
  SectionHeading,
  Takeaway,
  VisuallyHidden,
} from "@intervals-mcp/ui";
import { useMemo } from "react";
import {
  CartesianGrid,
  Cell,
  Tooltip as RechartsTooltip,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  XAxis,
  YAxis,
} from "recharts";
import { buildScatterA11y } from "./a11y";
import {
  halfLabels,
  isLaterHalf,
  laterHalfStart,
  leftOutText,
  listNames,
  paceAxis,
  paceZoneRows,
  shortZoneLabel,
  zoneSourceText,
} from "./normalize";
import { SharedTooltip } from "./SharedTooltip";
import { type CadenceTrendData, type RunSummary } from "./types";

type PacedRun = RunSummary & { averagePace: number };

interface PaceViewProps {
  data: CadenceTrendData;
  mode?: "mobile" | "desktop";
}

/** Cadence against pace: the runs, the line through them, and each pace zone. */
export function PaceView({ data, mode = "desktop" }: PaceViewProps) {
  const runs = useMemo(
    () =>
      data.activities.filter(
        (a): a is PacedRun =>
          a.averageCadence > 0 && a.averagePace != null && a.averagePace > 0,
      ),
    [data.activities],
  );
  if (runs.length === 0) {
    return (
      <EmptyState>
        No run in this window has a pace, so there is nothing to show by pace.
      </EmptyState>
    );
  }
  // The same line that view-cadence-trends' text states.
  const fit = cadencePaceRegression(runs);
  return (
    <>
      <Takeaway>
        {fit
          ? `${capitalised(cadenceSlopeText(fit.slope))}.`
          : "There is no line yet: it needs two runs at different paces."}
      </Takeaway>
      <PaceChart runs={runs} fit={fit} days={data.days} mode={mode} />
      <PaceZones data={data} />
    </>
  );
}

function PaceChart({
  runs,
  fit,
  days,
  mode,
}: {
  runs: PacedRun[];
  fit: ReturnType<typeof cadencePaceRegression>;
  days: number;
  mode: "mobile" | "desktop";
}) {
  // The same split as the card's first number, so that a change at one pace
  // can be told from a change of pace.
  const { rows, both } = useMemo(() => {
    const start = laterHalfStart(days);
    const split = runs.map((run) => ({
      ...run,
      later: isLaterHalf(run, start),
    }));
    return {
      rows: split,
      both: split.some((r) => r.later) && split.some((r) => !r.later),
    };
  }, [runs, days]);
  const halves = halfLabels(days);
  const paces = runs.map((a) => a.averagePace);
  const axis = paceAxis(paces);
  const ends = [Math.max(...paces), Math.min(...paces)];
  const a11y = useMemo(
    () =>
      buildScatterA11y(
        runs,
        fit?.slope ?? null,
        both ? halfLabels(days) : null,
      ),
    [runs, fit, both, days],
  );
  const color = "var(--chart-cadence)";

  return (
    <ChartFrame>
      <ChartPanel
        unit="spm"
        series={[
          ...(both
            ? ([
                { label: halves.later, color, shape: "dot" },
                { label: "Before", color, shape: "ring" },
              ] as const)
            : ([{ label: "Each run", color, shape: "dot" }] as const)),
          ...(fit
            ? ([
                { label: "Trend", color: "var(--chart-trend)", shape: "dash" },
              ] as const)
            : []),
        ]}
      >
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart
            accessibilityLayer
            title={a11y.title}
            desc={a11y.desc}
            margin={CHART_MARGIN}
          >
            <CartesianGrid {...gridProps} />
            <XAxis
              {...xAxisProps(mode)}
              height={40}
              dataKey="averagePace"
              type="number"
              reversed
              domain={axis.domain}
              ticks={axis.ticks}
              tickFormatter={formatPace}
              padding={{ left: 8, right: 8 }}
              label={{
                value: "Pace, min/km (faster to the right)",
                position: "insideBottom",
                offset: 0,
                style: annotationText,
              }}
            />
            <YAxis
              {...yAxisProps}
              dataKey="averageCadence"
              type="number"
              domain={["auto", "auto"]}
              allowDecimals={false}
            />
            <RechartsTooltip cursor={false} content={<SharedTooltip />} />
            {fit && (
              <ReferenceLine
                segment={
                  ends.map((x) => ({
                    x,
                    y: fit.slope * x + fit.intercept,
                  })) as [{ x: number; y: number }, { x: number; y: number }]
                }
                stroke="var(--chart-trend)"
                strokeDasharray={PLANNED_DASHARRAY}
                strokeWidth={1.5}
                // An end of the line can be above or below every run.
                ifOverflow="extendDomain"
              />
            )}
            {/* Animation off: Recharts grows each symbol from 0 and rekeys it
                per frame, so for about 400 ms a dot has no hit area. */}
            <Scatter data={rows} isAnimationActive={false}>
              {rows.map((run) => (
                <Cell
                  key={run.id}
                  fill={
                    run.later || !both
                      ? color
                      : "var(--color-background-primary)"
                  }
                  stroke={color}
                  strokeWidth={2}
                />
              ))}
            </Scatter>
          </ScatterChart>
        </ResponsiveContainer>
      </ChartPanel>
    </ChartFrame>
  );
}

function PaceZones({ data }: { data: CadenceTrendData }) {
  const { rows, empty } = useMemo(
    () => paceZoneRows(computeZoneStats(data.activities, data.paceZones)),
    [data.activities, data.paceZones],
  );
  const note = [
    empty.length > 0 && `No runs in ${listNames(empty)}.`,
    leftOutText(data, "pace"),
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <SectionHeading note={zoneSourceText(data.paceZoneSource)}>
        Cadence by pace zone
      </SectionHeading>
      <RowGrid
        label="Cadence by pace zone"
        columns="auto minmax(0, auto) auto auto auto"
        head={["Zone", "Pace", "Average", "Range", "Runs"]}
      >
        {rows.map(({ zone, mean, min, max, count }) => (
          <RowGridRow key={zone.label}>
            <span>{shortZoneLabel(zone.label)}</span>
            <span>{cadencePaceZoneText(zone)}</span>
            <strong>
              {mean}
              <VisuallyHidden> spm on average, </VisuallyHidden>
            </strong>
            <span>
              {min === max ? min : `${min}-${max}`}
              <VisuallyHidden> spm, </VisuallyHidden>
            </span>
            <span>
              {count}
              <VisuallyHidden>{count === 1 ? " run" : " runs"}</VisuallyHidden>
            </span>
          </RowGridRow>
        ))}
      </RowGrid>
      {note && <Note>{note}</Note>}
    </>
  );
}
