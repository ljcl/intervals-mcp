import {
  type AppMode,
  AppRoot,
  AppShell,
  ErrorState,
  type HostCtx,
  LoadingState,
  Skeleton,
  useServerToolData,
  type ViewToolRegistry,
  windowToolArgs,
} from "@intervals-mcp/ui";
import { type useApp } from "@modelcontextprotocol/ext-apps/react";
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

interface AppContentProps {
  app: ReturnType<typeof useApp>["app"];
  toolArgs: ToolArgs;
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

function Root() {
  return (
    <AppRoot<ToolArgs>
      appInfo={{ name: "Fitness Trend", version: "1.0.0" }}
      // Every argument is optional, so no input can be unusable and no
      // `missingArgsMessage` applies — the window falls back to a default.
      // The server's argument aliases too, so the chart reads the window the
      // text answered for (#227).
      parseToolInput={(args) => windowToolArgs(args, TOOL_ARG_KEYS) as ToolArgs}
      viewTools={VIEW_TOOLS}
      loading={<LoadingSkeleton />}
    >
      {({ app, toolArgs, hostCtx, mode, viewToolRegistry }) => (
        <AppContent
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
