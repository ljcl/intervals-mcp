import { formatShortDate, lookbackLabel } from "@intervals-mcp/data";
import { getChartTokens } from "@intervals-mcp/design-system";
import {
  AskDay,
  CardHeader,
  CardRow,
  CardStack,
  EmptyState,
  ErrorState,
  FillTop,
  Legend,
  LegendItem,
  LoadingState,
  Note,
  Pill,
  PillGroup,
  Skeleton,
  SourceNote,
  StatStrip,
  scopeOf,
  Takeaway,
  useAskClaude,
  useModelContextSync,
  useServerToolFetcher,
  useViewTool,
  type ViewToolRegistry,
} from "@intervals-mcp/ui";
import { type useApp } from "@modelcontextprotocol/ext-apps/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { buildFitnessTrendContextSummary } from "./contextSummary";
import { DayReadout } from "./DayReadout";
import {
  askAboutMessage,
  buildChartRows,
  buildStats,
  buildTrendSubtitle,
  cardText,
  dayKind,
  dayValues,
  handoverDate,
  hasRecordedLoad,
  isPlanned,
  planDays,
  projectionLabel,
  sourceLine,
} from "./normalize";
import {
  describeSetScope,
  hiddenSeriesNames,
  landingFor,
  planInfo,
  resolveSetScope,
  type Scope,
  type SeriesKey,
  type SeriesVisibility,
  type SetScopeArgs,
} from "./setScope";
import { TaperPlanList } from "./TaperPlanList";
import { TrendChart } from "./TrendChart";
import { type FitnessTrendBaseArgs, type FitnessTrendData } from "./types";

interface AppProps {
  app: ReturnType<typeof useApp>["app"];
  /** The scope fetched at mount (whichever `initialRunOnly` names). */
  data: FitnessTrendData;
  /** Args shared by both scopes; `runOnly` is layered on per fetch. */
  baseArgs: FitnessTrendBaseArgs;
  /** Which scope `data` belongs to: the toggle's starting position. */
  initialRunOnly: boolean;
  mode?: "mobile" | "desktop";
  viewToolRegistry?: ViewToolRegistry | null;
}

export function App({
  app,
  data: initialData,
  baseArgs,
  initialRunOnly,
  mode = "desktop",
  viewToolRegistry = null,
}: AppProps) {
  const isMobile = mode === "mobile";
  const initialScope = scopeOf(initialRunOnly);
  const otherScope: Scope =
    initialScope === "wholeBody" ? "runOnly" : "wholeBody";
  const [scope, setScope] = useState<Scope>(initialScope);

  const [showCtl, setShowCtl] = useState(true);
  const [showAtl, setShowAtl] = useState(true);
  const [showTsb, setShowTsb] = useState(true);
  const [showPlan, setShowPlan] = useState(true);

  // The other scope's result is fetched on demand and cached by the shared
  // keyed store, so flipping back to it (or to the initial scope, already
  // held in `initialData`) never re-fetches.
  const fetcher = useServerToolFetcher<FitnessTrendData>(
    app,
    "get-fitness-trend-data",
    (key) => ({ ...baseArgs, runOnly: key === "runOnly" }),
  );
  const { request } = fetcher;
  useEffect(() => {
    if (scope === otherScope) request(otherScope);
  }, [scope, otherScope, request]);

  const otherEntry = fetcher.entries.get(otherScope);
  const scopeData = (which: Scope): FitnessTrendData | null =>
    which === initialScope ? initialData : (otherEntry?.data ?? null);
  const data = scopeData(scope);
  // Read the entry's own state. "No data yet" is not loading: a failed fetch
  // has no data either, and reading it as loading kept the skeleton up
  // forever. No entry at all means the request effect has not run yet.
  const otherLoading =
    scope === otherScope && (!otherEntry || otherEntry.loading);
  const otherError = scope === otherScope ? (otherEntry?.error ?? null) : null;
  const retryOther = useCallback(
    () => fetcher.retry(otherScope),
    [fetcher, otherScope],
  );

  // Named by the values `set-scope` accepts, so the model's summary says what
  // it can switch back. Memoised: the array is a dependency of the context sync, and one
  // rebuilt each render would restart the debounce on every render.
  const hiddenSeries = useMemo(
    () =>
      hiddenSeriesNames(
        { fitness: showCtl, fatigue: showAtl, form: showTsb, plan: showPlan },
        planInfo(data),
      ),
    [showCtl, showAtl, showTsb, showPlan, data],
  );

  /**
   * The model's way into the scope pills and the series (declared in
   * `viewToolDeclarations.ts`). Switching scope sets the same state the pills
   * do, so the effect above requests the other scope through the keyed
   * fetcher; nothing here fetches. The plan and what the card renders are
   * read from the scope the call lands on, since the scope the model is
   * switching to may differ from the one on screen: the reply says "showing"
   * only for a chart that is drawn, and a scope still loading or failed to
   * load is reported as such.
   */
  useViewTool(viewToolRegistry, "set-scope", (args) => {
    const call = args as SetScopeArgs;
    const nextScope = call.scope ?? scope;
    const nextData = scopeData(nextScope);
    const plan = planInfo(nextData);
    // The initial scope is never fetched, so only the other one can have failed.
    const landing = landingFor(
      nextScope,
      nextData,
      nextScope === initialScope ? null : (otherEntry?.error ?? null),
    );
    const result = resolveSetScope(call, plan, landing);
    if (result.kind === "error") return { text: result.text, isError: true };

    const setters: Record<SeriesKey, (shown: boolean) => void> = {
      fitness: setShowCtl,
      fatigue: setShowAtl,
      form: setShowTsb,
      plan: setShowPlan,
    };
    const entries = Object.entries(result.visible) as [SeriesKey, boolean][];
    for (const [series, shown] of entries) setters[series](shown);
    setScope(nextScope);

    // What the call left alone stays as it is, and is described as such.
    const next: SeriesVisibility = {
      fitness: showCtl,
      fatigue: showAtl,
      form: showTsb,
      plan: showPlan,
      ...result.visible,
    };
    return {
      text: describeSetScope(landing, next, plan),
      ...(landing.status === "failed" ? { isError: true } : {}),
    };
  });

  useModelContextSync(
    app ?? undefined,
    () => (data ? buildFitnessTrendContextSummary(data, hiddenSeries) : null),
    [data, hiddenSeries],
  );

  const drawn = data !== null && hasRecordedLoad(data);

  // The day under the chart: the last recorded one until another is chosen.
  // The planned days go with the plan, and a day with no record is no choice.
  const askRows = useMemo(() => {
    if (!data || !hasRecordedLoad(data)) return [];
    const handover = handoverDate(data);
    return buildChartRows(data).filter(
      (row) =>
        dayValues(row) && (showPlan || !handover || row.date <= handover),
    );
  }, [data, showPlan]);
  const askDates = useMemo(() => askRows.map((row) => row.date), [askRows]);
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  const lastRecorded = data ? handoverDate(data) : null;
  const askDate =
    [chosenDate, lastRecorded].find((d) => d && askDates.includes(d)) ??
    askDates.at(-1);
  const askRow = askRows.find((row) => row.date === askDate);
  const askValues = askRow && dayValues(askRow);
  const claude = useAskClaude(app, `${scope} ${askDate}`);
  // The hidden plan keeps its space on the axis, and a press there is no choice.
  const chooseDate = (date: string) => {
    if (askDates.includes(date)) setChosenDate(date);
  };

  // The panel headings and the lines in the plot name what is drawn, so the
  // legend has what is hidden, and a press brings it back. A desktop card has
  // room for the plan's own toggle.
  const hasPlan = drawn && planDays(data).length > 0;
  const toggles = [
    {
      label: "Fitness",
      color: "var(--chart-fitness)",
      shown: showCtl,
      set: setShowCtl,
      listed: !showCtl,
    },
    {
      label: "Fatigue",
      color: "var(--chart-fatigue)",
      shown: showAtl,
      set: setShowAtl,
      listed: !showAtl,
    },
    {
      label: "Form",
      color: "var(--chart-form)",
      shown: showTsb,
      set: setShowTsb,
      listed: !showTsb,
    },
    {
      label: !data || isPlanned(data) ? "Taper plan" : projectionLabel(data),
      color: "var(--color-text-secondary)",
      shape: "dash" as const,
      shown: showPlan,
      set: setShowPlan,
      listed: hasPlan && (!isMobile || !showPlan),
    },
  ].filter(({ listed }) => listed);

  return (
    <CardStack>
      <FillTop>
        <CardHeader
          title="Fitness trend"
          subtitle={
            data
              ? buildTrendSubtitle(data)
              : lookbackLabel(baseArgs.days, baseArgs.newest)
          }
        />
        <CardRow>
          <PillGroup label="Load scope">
            <Pill
              active={scope === "wholeBody"}
              onClick={() => setScope("wholeBody")}
            >
              Whole body
            </Pill>
            <Pill
              active={scope === "runOnly"}
              onClick={() => setScope("runOnly")}
            >
              Runs only
            </Pill>
          </PillGroup>
        </CardRow>
        {drawn && data.takeaway && (
          <Takeaway level={data.takeaway.level}>{data.takeaway.text}</Takeaway>
        )}
        {data && <StatStrip stats={buildStats(data)} />}
      </FillTop>
      {otherLoading ? (
        <LoadingState
          label="Loading fitness trend"
          progress={otherEntry?.progress}
        >
          <Skeleton variant="bar" />
          <Skeleton variant="chart" />
        </LoadingState>
      ) : otherError || !data ? (
        <ErrorState
          message={otherError ?? "No fitness trend data available"}
          onRetry={retryOther}
        />
      ) : !drawn ? (
        <EmptyState>
          No training load recorded in this window, so there is no fitness or
          fatigue to show.
        </EmptyState>
      ) : !showCtl && !showAtl && !showTsb ? (
        <EmptyState>
          All lines are hidden. Press one below to show it.
        </EmptyState>
      ) : (
        <>
          <TrendChart
            data={data}
            showCtl={showCtl}
            showAtl={showAtl}
            showTsb={showTsb}
            showPlan={showPlan}
            mode={mode}
            selectedDate={claude.available || isMobile ? askDate : null}
            onSelectDate={chooseDate}
          />
          {askDate && askValues && (
            <AskDay
              claude={claude}
              dates={askDates}
              date={askDate}
              label={`Ask Claude about ${formatShortDate(askDate)}`}
              heading={
                askValues.recorded
                  ? formatShortDate(askDate, "full")
                  : `${formatShortDate(askDate)} · ${dayKind(data, askDate)}`
              }
              onSelect={setChosenDate}
              message={(date) =>
                askAboutMessage(data, date, scope === "runOnly")
              }
            >
              {isMobile && (
                <DayReadout
                  data={data}
                  values={askValues}
                  inStats={askDate === data.current?.date}
                />
              )}
            </AskDay>
          )}
        </>
      )}
      {toggles.length > 0 && (
        <Legend size={getChartTokens(mode).legendSize}>
          {toggles.map(({ label, color, shape, shown, set }) => (
            <LegendItem
              key={label}
              color={color}
              shape={shape}
              label={label}
              hidden={!shown}
              onClick={() => set(!shown)}
            />
          ))}
        </Legend>
      )}
      {data && (
        <>
          {data.notices
            ? data.notices.map((notice) => (
                <Note key={notice} tone="care">
                  {notice}
                </Note>
              ))
            : // An older feed does not say which of its notes matter today.
              data.warnings?.map((warning) => (
                <Note key={warning}>{cardText(data, warning)}</Note>
              ))}
          {drawn && showPlan && data.taper && (
            <TaperPlanList data={data} plan={data.taper} />
          )}
          <SourceNote about={data.about}>{sourceLine(data)}</SourceNote>
        </>
      )}
    </CardStack>
  );
}
