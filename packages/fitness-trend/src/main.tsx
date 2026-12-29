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
import { buildBaseArgs } from "./normalize";
import {
  type FitnessTrendData,
  type FitnessTrendToolArgs as ToolArgs,
} from "./types";
import { VIEW_TOOLS } from "./viewToolDeclarations";
import "./global.css";

const LoadingSkeleton = ({ progress }: { progress?: string | null }) => (
  <LoadingState label="Loading fitness trend" progress={progress}>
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
  const baseArgs = buildBaseArgs(toolArgs);
  const initialRunOnly = toolArgs.runOnly ?? false;

  const { data, loading, error, progress, retry } =
    useServerToolData<FitnessTrendData>(app, "get-fitness-trend-data", {
      ...baseArgs,
      runOnly: initialRunOnly,
    });

  return (
    <AppShell hostCtx={hostCtx} mode={mode} app={app} fill>
      {loading ? (
        <LoadingSkeleton progress={progress} />
      ) : error || !data ? (
        <ErrorState
          title="Fitness trend"
          message={error ?? "No fitness trend data available"}
          onRetry={retry}
        />
      ) : (
        <App
          app={app}
          data={data}
          baseArgs={baseArgs}
          initialRunOnly={initialRunOnly}
          mode={mode}
          viewToolRegistry={viewToolRegistry}
        />
      )}
    </AppShell>
  );
}

const TOOL_ARG_KEYS = [
  "days",
  "runOnly",
  "newest",
  "projectDays",
  "calendarPlan",
  "plannedLoads",
  "targetDate",
  "targetTsb",
];

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppRoot<ToolArgs>
      title="Fitness trend"
      appInfo={{ name: "Fitness Trend", version: "1.0.0" }}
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
