import { type RunHeatmapData } from "@intervals-mcp/data";
import {
  type AppMode,
  AppRoot,
  AppShell,
  ErrorState,
  type HostCtx,
  useServerToolData,
  type ViewToolRegistry,
} from "@intervals-mcp/ui";
import { type useApp } from "@modelcontextprotocol/ext-apps/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { RouteMap } from "./RouteMap";
import { RouteView } from "./RouteView";
import { RunHeatmap } from "./RunHeatmap";
import { SuggestionMap } from "./SuggestionMap";
import { type PageView, parseToolArgs } from "./toolArgs";
import {
  type AppArgs,
  type RouteMapData,
  type RouteSuggestionsData,
  type ToolArgs,
} from "./types";
import { VIEW_TOOLS } from "./viewToolDeclarations";
import "./global.css";

interface ContentProps {
  app: ReturnType<typeof useApp>["app"];
  hostCtx: HostCtx;
  mode: AppMode;
  viewToolRegistry: ViewToolRegistry | null;
}

function ActivityContent({
  app,
  toolArgs,
  hostCtx,
  mode,
  viewToolRegistry,
}: ContentProps & { toolArgs: ToolArgs }) {
  const { data, loading, error, progress, retry } =
    useServerToolData<RouteMapData>(app, "get-route-map-data", {
      ...toolArgs,
    });

  return (
    <AppShell hostCtx={hostCtx} mode={mode} app={app}>
      {loading ? (
        <LoadingSkeleton progress={progress} />
      ) : error || !data ? (
        <ErrorState
          message={error ?? "No route map data available"}
          onRetry={retry}
        />
      ) : (
        <RouteMap
          data={data}
          mode={mode}
          app={app ?? undefined}
          viewToolRegistry={viewToolRegistry}
        />
      )}
    </AppShell>
  );
}

function SuggestionContent({
  app,
  args,
  hostCtx,
  mode,
  viewToolRegistry,
}: ContentProps & { args: Record<string, unknown> }) {
  const { data, loading, error, progress, retry } =
    useServerToolData<RouteSuggestionsData>(app, "get-route-suggestions-data", {
      ...args,
    });

  return (
    <AppShell hostCtx={hostCtx} mode={mode} app={app}>
      {loading ? (
        <LoadingSkeleton
          label="Loading route suggestions"
          progress={progress}
        />
      ) : error || !data ? (
        <ErrorState
          message={error ?? "No route suggestions available"}
          onRetry={retry}
        />
      ) : (
        <SuggestionMap
          data={data}
          mode={mode}
          app={app ?? undefined}
          viewToolRegistry={viewToolRegistry}
        />
      )}
    </AppShell>
  );
}

function HeatmapContent({
  app,
  args,
  hostCtx,
  mode,
  viewToolRegistry,
}: ContentProps & { args: Record<string, unknown> }) {
  const { data, loading, error, progress, retry } =
    useServerToolData<RunHeatmapData>(app, "get-run-heatmap-data", { ...args });

  return (
    <AppShell hostCtx={hostCtx} mode={mode} app={app}>
      {loading ? (
        <LoadingSkeleton label="Loading run heatmap" progress={progress} />
      ) : error || !data ? (
        <ErrorState
          message={error ?? "No run heatmap available"}
          onRetry={retry}
        />
      ) : (
        <RunHeatmap
          data={data}
          mode={mode}
          app={app ?? undefined}
          viewToolRegistry={viewToolRegistry}
        />
      )}
    </AppShell>
  );
}

function AppContent({
  toolArgs,
  ...rest
}: ContentProps & { toolArgs: AppArgs }) {
  if (!("kind" in toolArgs))
    return <ActivityContent toolArgs={toolArgs} {...rest} />;
  switch (toolArgs.kind) {
    case "route":
      return <RouteView args={toolArgs} {...rest} />;
    case "heatmap":
      return <HeatmapContent args={toolArgs.args} {...rest} />;
    case "suggestion":
      return <SuggestionContent args={toolArgs.args} {...rest} />;
  }
}

const pageView = document.documentElement.dataset.view as PageView;

function Root() {
  return (
    <AppRoot<AppArgs>
      appInfo={{ name: "Route Map", version: "1.0.0" }}
      parseToolInput={(raw) => parseToolArgs(raw, pageView)}
      viewTools={VIEW_TOOLS}
      loading={
        <LoadingSkeleton
          label={pageView === "heatmap" ? "Loading run heatmap" : undefined}
        />
      }
    >
      {({ app, toolArgs, hostCtx, mode, viewToolRegistry }) => (
        <AppContent
          app={app}
          toolArgs={toolArgs}
          hostCtx={hostCtx}
          viewToolRegistry={viewToolRegistry}
          mode={mode}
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
