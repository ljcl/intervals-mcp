import {
  AppRoot,
  AppShell,
  type ConnectedHostRoot,
  ErrorState,
  LoadingState,
  Skeleton,
  useServerToolData,
  windowToolArgs,
} from "@intervals-mcp/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { buildDataArgs } from "./normalize";
import { type TrainingLoadData } from "./types";
import { VIEW_TOOLS } from "./viewToolDeclarations";
import "./global.css";

interface ToolArgs {
  days?: number;
  runOnly?: boolean;
  newest?: string;
}

const LoadingSkeleton = ({ progress }: { progress?: string | null }) => (
  <LoadingState label="Loading training load" progress={progress}>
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
  const dataArgs = buildDataArgs(toolArgs);
  const { data, loading, error, progress, retry } =
    useServerToolData<TrainingLoadData>(
      app,
      "get-training-load-data",
      dataArgs,
    );

  return (
    <AppShell hostCtx={hostCtx} mode={mode} app={app} fill>
      {loading ? (
        <LoadingSkeleton progress={progress} />
      ) : error || !data ? (
        <ErrorState
          title="Training load"
          message={error ?? "No training load data available"}
          onRetry={retry}
        />
      ) : (
        <App
          app={app}
          data={data}
          dataArgs={dataArgs}
          mode={mode}
          viewToolRegistry={viewToolRegistry}
        />
      )}
    </AppShell>
  );
}

const TOOL_ARG_KEYS = ["days", "runOnly", "newest"];

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppRoot<ToolArgs>
      title="Training load"
      appInfo={{ name: "Training Load", version: "1.0.0" }}
      // Every argument is optional, so no input can be unusable and no
      // `missingArgsMessage` applies — the window falls back to a default.
      // The server's argument aliases too, so the chart reads the window the
      // text answered for (#227).
      parseToolInput={(args) => windowToolArgs(args, TOOL_ARG_KEYS) as ToolArgs}
      viewTools={VIEW_TOOLS}
      loading={<LoadingSkeleton />}
    >
      {(root) => <AppContent {...root} />}
    </AppRoot>
  </StrictMode>,
);
