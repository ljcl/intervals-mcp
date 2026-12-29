import {
  AppRoot,
  AppShell,
  type ConnectedHostRoot,
  ErrorState,
  type IdToolArgs,
  LoadingState,
  parseIdToolArgs,
  Skeleton,
  useServerToolData,
} from "@intervals-mcp/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { type ActivityZonesData } from "./types";
import { VIEW_TOOLS } from "./viewToolDeclarations";
import "./global.css";

const LoadingSkeleton = () => (
  <LoadingState label="Loading activity zones">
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
}: ConnectedHostRoot<IdToolArgs>) {
  const { data, loading, error, retry } = useServerToolData<ActivityZonesData>(
    app,
    "get-activity-zones-data",
    { id: toolArgs.id },
  );

  return (
    <AppShell hostCtx={hostCtx} mode={mode} app={app} fill>
      {loading ? (
        <LoadingSkeleton />
      ) : error || !data ? (
        <ErrorState
          title="Time in zones"
          message={error ?? "No zone data available"}
          onRetry={retry}
        />
      ) : (
        <App app={app} data={data} viewToolRegistry={viewToolRegistry} />
      )}
    </AppShell>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppRoot<IdToolArgs>
      title="Time in zones"
      appInfo={{ name: "Activity Zones", version: "1.0.0" }}
      parseToolInput={parseIdToolArgs}
      missingArgsMessage="No activity id was provided to the zones view."
      viewTools={VIEW_TOOLS}
      loading={<LoadingSkeleton />}
    >
      {(root) => <AppContent {...root} />}
    </AppRoot>
  </StrictMode>,
);
