import { cadencePaceRegression } from "@intervals-mcp/data";
import {
  CardHeader,
  CardRow,
  CardStack,
  EmptyState,
  FillTop,
  Note,
  Pill,
  PillGroup,
  SourceNote,
  StatStrip,
  useModelContextSync,
  useServerToolFetcher,
  useViewTool,
  type ViewToolRegistry,
} from "@intervals-mcp/ui";
import { type useApp } from "@modelcontextprotocol/ext-apps/react";
import { useCallback, useMemo, useState } from "react";
import { buildCadenceContextSummary } from "./contextSummary";
import {
  assignOverlayColors,
  buildCadenceSubtitle,
  buildStats,
  computeSummaryStats,
  emptyText,
  halfLabels,
  halvesText,
  leftOutText,
  newestRunId,
  overlayPoints,
  overlayRunStatus,
  TREND_WINDOW_DAYS,
} from "./normalize";
import { OverlayView } from "./OverlayView";
import { PaceView } from "./PaceView";
import { RunSelectList } from "./RunSelectList";
import { describeSetView, resolveSetView, type SetViewArgs } from "./setView";
import { TrendView } from "./TrendView";
import {
  type CadenceTrendData,
  MAX_COMPARE_RUNS,
  type OverlayRunStatus,
  type OverlayStreamData,
  type OverlayXMode,
  type RunStreamState,
  type ViewId,
} from "./types";

const NONE: ReadonlySet<string> = new Set();

const VIEWS: Array<{ id: ViewId; label: string }> = [
  { id: "trend", label: "Over time" },
  { id: "pace", label: "By pace" },
  { id: "compare", label: "Compare" },
];

const aboutTrend = (days: number, compared: boolean): string[] => {
  const { later, earlier } = halfLabels(days);
  return [
    "Cadence changes with pace, so a higher number is not better by itself. By pace shows the change for each 1:00 /km faster.",
    `${compared ? `${later} is compared with ${earlier}. ` : ""}Each run counts once, however long it is.`,
    `The average line covers the ${TREND_WINDOW_DAYS} days up to each run. It stops across a longer break.`,
  ];
};

interface AppProps {
  app: ReturnType<typeof useApp>["app"];
  data: CadenceTrendData;
  mode?: "mobile" | "desktop";
  viewToolRegistry?: ViewToolRegistry | null;
}

export function App({
  app,
  data,
  mode = "desktop",
  viewToolRegistry = null,
}: AppProps) {
  const [activeView, setActiveView] = useState<ViewId>("trend");
  const [selectedRunIds, setSelectedRunIds] = useState<Set<string>>(new Set());
  // Here and not in the view, so that `set-view` can choose it too.
  const [xMode, setXMode] = useState<OverlayXMode>("distance");
  // The legend's switched-off runs, here so that `set-view` can report them and
  // show a run again when the model selects it.
  const [hiddenRuns, setHiddenRuns] = useState<ReadonlySet<string>>(NONE);

  // Hidden runs belong to one visit to the comparison: leaving it shows every
  // run again next time.
  const showView = useCallback((view: ViewId) => {
    setActiveView(view);
    if (view !== "compare") setHiddenRuns(NONE);
  }, []);

  const toggleHidden = useCallback((runId: string) => {
    setHiddenRuns((prev) => {
      const next = new Set(prev);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  }, []);

  // Keyed, so that each run has its own loading, error and retry.
  const { entries, request, retry } = useServerToolFetcher<OverlayStreamData>(
    app,
    "get-activity-streams-raw",
    (runId) => ({ id: runId }),
  );

  /**
   * The athlete's own tap. The comparison opens on the newest run, so that it
   * never opens empty; `set-view` keeps exactly the runs that the model named.
   */
  const openView = (view: ViewId) => {
    const newest = newestRunId(data.activities);
    if (view === "compare" && selectedRunIds.size === 0 && newest)
      setSelectedRunIds(new Set([newest]));
    showView(view);
  };

  const halves = useMemo(
    () => computeSummaryStats(data.activities, data.days),
    [data],
  );
  const stats = useMemo(
    () =>
      buildStats(
        halves,
        data.days,
        cadencePaceRegression(data.activities)?.slope ?? null,
      ),
    [halves, data],
  );

  const toggleRunSelection = useCallback((runId: string) => {
    setSelectedRunIds((prev) => {
      const next = new Set(prev);
      if (next.has(runId)) {
        next.delete(runId);
      } else if (next.size < MAX_COMPARE_RUNS) {
        next.add(runId);
      }
      return next;
    });
  }, []);

  // One state per requested run, keyed back to the run it belongs to. Only
  // the selected runs are ever requested, so this stays at most a handful.
  const streams = useMemo(() => {
    const map = new Map<string, RunStreamState>();
    for (const run of data.activities) {
      const entry = entries.get(run.id);
      if (!entry) continue;
      map.set(run.id, {
        run,
        points: entry.data ? overlayPoints(entry.data) : null,
        loading: entry.loading,
        error: entry.error,
        progress: entry.progress,
        noStreams: entry.data?.noStreams === true,
      });
    }
    return map;
  }, [data.activities, entries]);

  // Each selected run's place in the comparison, read the way the view reads
  // it, so the model is told only about lines that are drawn.
  const overlayStatus = useMemo(() => {
    const map = new Map<string, OverlayRunStatus>();
    for (const id of selectedRunIds) {
      map.set(id, overlayRunStatus(streams.get(id), hiddenRuns.has(id)));
    }
    return map;
  }, [selectedRunIds, streams, hiddenRuns]);

  // In selection order, so the context summary lists runs in the same order
  // the comparison colours them.
  const selectedRuns = useMemo(() => {
    const byId = new Map(data.activities.map((a) => [a.id, a]));
    return [...selectedRunIds].flatMap((id) => {
      const run = byId.get(id);
      return run ? [run] : [];
    });
  }, [data.activities, selectedRunIds]);

  const colors = useMemo(
    () => assignOverlayColors(selectedRunIds),
    [selectedRunIds],
  );

  // The comparison needs a cadence stream.
  const selectableRuns = useMemo(
    () => data.activities.filter((a) => a.averageCadence > 0),
    [data.activities],
  );

  /**
   * `set-view`: the model switches the view, chooses the runs to compare, or
   * picks the comparison's axis. Installed here rather than declared here (see
   * `viewToolDeclarations.ts`). `runIds` replaces the selection, in the order
   * given, so the line colours follow it, and shows any of those runs the
   * legend had hidden: the model asked to see them.
   */
  useViewTool(viewToolRegistry, "set-view", (args) => {
    const result = resolveSetView(
      args as SetViewArgs,
      data.activities,
      activeView,
    );
    if (result.kind === "error") return { text: result.text, isError: true };

    const chosen = new Set(result.runIds);
    const hiddenAfter = new Set(
      [...hiddenRuns].filter((id) => !chosen.has(id)),
    );
    const text = describeSetView(result, data.activities, {
      selectedRunIds,
      xAxis: xMode,
      runStatus: (id) => overlayRunStatus(streams.get(id), hiddenAfter.has(id)),
    });
    showView(result.view);
    if (result.runIds) {
      setSelectedRunIds(new Set(result.runIds));
      // Leaving the comparison has already shown every run again.
      if (result.view === "compare" && hiddenAfter.size !== hiddenRuns.size) {
        setHiddenRuns(hiddenAfter);
      }
    }
    if (result.xAxis) setXMode(result.xAxis);
    return { text };
  });

  useModelContextSync(
    app ?? undefined,
    () =>
      buildCadenceContextSummary({
        days: data.days,
        activeView,
        selectedRuns,
        halves: halvesText(halves, data.days),
        overlayAxis: xMode,
        overlayStatus,
        excludedNoCadence: data.excludedNoCadence,
        excludedShort: data.excludedShort,
        noPaceCount: data.noPaceCount,
        paceZoneSource: data.paceZoneSource,
      }),
    [
      data.days,
      activeView,
      selectedRuns,
      halves,
      xMode,
      overlayStatus,
      data.excludedNoCadence,
      data.excludedShort,
      data.noPaceCount,
      data.paceZoneSource,
    ],
  );

  const header = (
    <CardHeader
      title="Cadence trends"
      subtitle={buildCadenceSubtitle(halves.runCount, data.days)}
    />
  );

  if (selectableRuns.length === 0) {
    return (
      <CardStack>
        {header}
        <EmptyState>{emptyText(data)}</EmptyState>
      </CardStack>
    );
  }

  const leftOut = leftOutText(data, activeView);
  return (
    <CardStack>
      <FillTop>
        {header}
        {/* Above the numbers: each view answers its own question, so all that
            is below follows the pills. */}
        <CardRow>
          <PillGroup label="View">
            {VIEWS.map((v) => (
              <Pill
                key={v.id}
                active={activeView === v.id}
                onClick={() => openView(v.id)}
              >
                {v.label}
              </Pill>
            ))}
          </PillGroup>
          {activeView === "compare" && (
            <PillGroup label="X-axis">
              <Pill
                active={xMode === "distance"}
                onClick={() => setXMode("distance")}
              >
                Distance
              </Pill>
              <Pill active={xMode === "time"} onClick={() => setXMode("time")}>
                Time
              </Pill>
            </PillGroup>
          )}
        </CardRow>
        {activeView === "trend" && <StatStrip stats={stats} />}
      </FillTop>
      {activeView === "trend" && (
        <>
          <TrendView activities={data.activities} mode={mode} />
          {leftOut && <Note>{leftOut}</Note>}
          <SourceNote about={aboutTrend(data.days, halves.delta !== null)} />
        </>
      )}
      {activeView === "pace" && <PaceView data={data} mode={mode} />}
      {activeView === "compare" && (
        <>
          <OverlayView
            selectedRunIds={selectedRunIds}
            streams={streams}
            requestStream={request}
            retryStream={retry}
            xMode={xMode}
            hiddenRuns={hiddenRuns}
            onToggleHidden={toggleHidden}
            mode={mode}
          />
          <RunSelectList
            runs={selectableRuns}
            selectedRunIds={selectedRunIds}
            onToggleRun={toggleRunSelection}
            colors={colors}
            leftOut={leftOut}
            mode={mode}
          />
        </>
      )}
    </CardStack>
  );
}
