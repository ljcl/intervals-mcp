import {
  AppRoot,
  AppShell,
  type ConnectedHostRoot,
  ErrorState,
  LoadingState,
  Skeleton,
  useServerToolData,
} from "@intervals-mcp/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CompareActivities } from "./CompareActivities";
import { parseToolArgs, type ToolArgs } from "./toolArgs";
import { type ActivityStreamData, type CompareData } from "./types";
import { VIEW_TOOLS } from "./viewToolDeclarations";
import "./global.css";

const LoadingSkeleton = () => (
  <LoadingState label="Loading activity comparison">
    <Skeleton variant="bar" />
    <Skeleton variant="chart" />
  </LoadingState>
);

function AppContent({
  app,
  toolArgs,
  hostCtx,
  mode,
  viewToolRegistry,
}: ConnectedHostRoot<ToolArgs>) {
  const streamsA = useServerToolData<ActivityStreamData>(
    app,
    "get-activity-streams-raw",
    { id: toolArgs.activityId1 },
  );
  const streamsB = useServerToolData<ActivityStreamData>(
    app,
    "get-activity-streams-raw",
    { id: toolArgs.activityId2 },
  );
  // The aggregate summary is an enhancement: the overlay renders without it,
  // so a failed compare fetch drops only the table, the By km view and the
  // notes.
  const compare = useServerToolData<CompareData>(
    app,
    "get-compare-activities-data",
    {
      activityId1: toolArgs.activityId1,
      activityId2: toolArgs.activityId2,
    },
  );

  // The compare fetch reads FIT files for weather and can be slow: the
  // overlay does not wait for it, the table and By km show their own skeleton.
  const loading = streamsA.loading || streamsB.loading;
  const streamError = streamsA.error ?? streamsB.error;
  const retryStreams = () => {
    if (streamsA.error || !streamsA.data) streamsA.retry();
    if (streamsB.error || !streamsB.data) streamsB.retry();
  };

  return (
    <AppShell hostCtx={hostCtx} mode={mode} app={app} fill>
      {loading ? (
        <LoadingSkeleton />
      ) : streamError || !streamsA.data || !streamsB.data ? (
        <ErrorState
          title="Activity comparison"
          message={streamError ?? "No activity data available"}
          onRetry={retryStreams}
        />
      ) : (
        <CompareActivities
          a={streamsA.data}
          b={streamsB.data}
          compare={compare.data}
          compareLoading={compare.loading}
          mode={mode}
          app={app ?? undefined}
          viewToolRegistry={viewToolRegistry}
        />
      )}
    </AppShell>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppRoot<ToolArgs>
      title="Activity comparison"
      appInfo={{ name: "Compare Activities", version: "1.0.0" }}
      parseToolInput={parseToolArgs}
      missingArgsMessage="Two activity ids are needed to compare activities; the host provided fewer."
      viewTools={VIEW_TOOLS}
      loading={<LoadingSkeleton />}
    >
      {(root) => <AppContent {...root} />}
    </AppRoot>
  </StrictMode>,
);
