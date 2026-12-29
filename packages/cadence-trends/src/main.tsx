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
import { App } from "./App";
import { parseToolArgs, type ToolArgs } from "./toolArgs";
import { type CadenceTrendData } from "./types";
import { VIEW_TOOLS } from "./viewToolDeclarations";
import "./global.css";

const LoadingSkeleton = ({ progress }: { progress?: string | null }) => (
  <LoadingState label="Loading cadence trends" progress={progress}>
    <Skeleton variant="bar" />
    <Skeleton variant="pills" />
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
  const { data, loading, error, progress, retry } =
    useServerToolData<CadenceTrendData>(app, "get-cadence-trend-data", {
      days: toolArgs.days,
    });

  return (
    <AppShell hostCtx={hostCtx} mode={mode} app={app} fill>
      {loading ? (
        <LoadingSkeleton progress={progress} />
      ) : error || !data ? (
        <ErrorState
          title="Cadence trends"
          message={error ?? "No cadence data available"}
          onRetry={retry}
        />
      ) : (
        <App
          app={app}
          data={data}
          mode={mode}
          viewToolRegistry={viewToolRegistry}
        />
      )}
    </AppShell>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppRoot<ToolArgs>
      title="Cadence trends"
      appInfo={{ name: "Cadence Trends", version: "1.0.0" }}
      // Every argument is optional, so no input can be unusable and no
      // `missingArgsMessage` applies — the window falls back to a default.
      parseToolInput={parseToolArgs}
      viewTools={VIEW_TOOLS}
      loading={<LoadingSkeleton />}
    >
      {(root) => <AppContent {...root} />}
    </AppRoot>
  </StrictMode>,
);
