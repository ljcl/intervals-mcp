import {
  type AppMode,
  AppRoot,
  AppShell,
  ErrorState,
  type HostCtx,
  LoadingState,
  Skeleton,
  useServerToolData,
  useServerToolFetcher,
  type ViewToolRegistry,
} from "@intervals-mcp/ui";
import { type useApp } from "@modelcontextprotocol/ext-apps/react";
import { StrictMode, useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { ActivityChart } from "./ActivityChart";
import { type ChartToolArgs, parseChartToolArgs } from "./chartToolArgs";
import { extractMeta, toChartData, toLapData } from "./normalize";
import { type ActivityStreamData, type RepsData } from "./types";
import { VIEW_TOOLS } from "./viewToolDeclarations";
import "./global.css";

const LoadingSkeleton = () => (
  <LoadingState label="Loading activity chart">
    <Skeleton variant="chart" />
  </LoadingState>
);

interface AppContentProps {
  app: ReturnType<typeof useApp>["app"];
  toolArgs: ChartToolArgs;
  hostCtx: HostCtx;
  mode: AppMode;
  viewToolRegistry: ViewToolRegistry | null;
}

function AppContent({
  app,
  toolArgs,
  hostCtx,
  mode,
  viewToolRegistry,
}: AppContentProps) {
  const {
    data: streamData,
    loading,
    error,
    retry,
  } = useServerToolData<ActivityStreamData>(app, "get-activity-streams-raw", {
    id: toolArgs.id,
  });

  const derived = useMemo(
    () =>
      streamData
        ? {
            meta: extractMeta(streamData),
            data: toChartData(streamData),
            laps: toLapData(streamData),
          }
        : null,
    [streamData],
  );

  // Two calls: the reps alone answer at once, the search takes longer.
  const {
    entries,
    request,
    retry: retryKey,
  } = useServerToolFetcher<RepsData>(app, "get-activity-reps-data", (key) => ({
    id: toolArgs.id,
    findSimilar: key === "similar",
  }));
  const [repsOpen, setRepsOpen] = useState(false);
  const openReps = useCallback(() => setRepsOpen(true), []);
  const reps = entries.get("reps");
  const hasReps = Boolean(reps?.data);
  useEffect(() => {
    if (!repsOpen) return;
    request("reps");
    if (hasReps) request("similar");
  }, [repsOpen, hasReps, request]);

  return (
    <AppShell hostCtx={hostCtx} mode={mode} app={app} fill>
      {loading ? (
        <LoadingSkeleton />
      ) : error || !derived ? (
        <ErrorState
          message={error ?? "No activity data available"}
          onRetry={retry}
        />
      ) : (
        <ActivityChart
          data={derived.data}
          meta={derived.meta}
          laps={derived.laps}
          splits={streamData?.splits}
          initialView={toolArgs.view}
          onRepsOpen={openReps}
          repsFeed={
            streamData?.isIntervals
              ? {
                  reps,
                  similar: entries.get("similar"),
                  retryReps: () => retryKey("reps"),
                  retrySimilar: () => retryKey("similar"),
                }
              : undefined
          }
          mode={mode}
          app={app ?? undefined}
          viewToolRegistry={viewToolRegistry}
        />
      )}
    </AppShell>
  );
}

function Root() {
  return (
    <AppRoot<ChartToolArgs>
      appInfo={{ name: "Activity Chart", version: "1.0.0" }}
      parseToolInput={parseChartToolArgs}
      missingArgsMessage="No activity id was provided to the chart view."
      viewTools={VIEW_TOOLS}
      loading={<LoadingSkeleton />}
    >
      {({ app, toolArgs, hostCtx, mode, viewToolRegistry }) => (
        <AppContent
          // A new activity starts over: the reps are fetched once per mount.
          key={toolArgs.id}
          app={app}
          toolArgs={toolArgs}
          hostCtx={hostCtx}
          mode={mode}
          viewToolRegistry={viewToolRegistry}
        />
      )}
    </AppRoot>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
