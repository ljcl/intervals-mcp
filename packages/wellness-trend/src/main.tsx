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
import { type WellnessToolArgs, type WellnessTrendData } from "./types";
import "./global.css";

const LoadingSkeleton = ({ progress }: { progress?: string | null }) => (
  <LoadingState label="Loading wellness trend" progress={progress}>
    <Skeleton variant="chart" />
  </LoadingState>
);

function AppContent({
  app,
  toolArgs,
  hostCtx,
  mode,
}: ConnectedHostRoot<WellnessToolArgs>) {
  const { data, loading, error, progress, retry } =
    useServerToolData<WellnessTrendData>(
      app,
      "get-wellness-trend-data",
      toolArgs,
    );

  return (
    <AppShell hostCtx={hostCtx} mode={mode} app={app} fill>
      {loading ? (
        <LoadingSkeleton progress={progress} />
      ) : error || !data ? (
        <ErrorState
          title="Wellness trend"
          message={error ?? "No wellness data available"}
          onRetry={retry}
        />
      ) : (
        <App app={app} data={data} mode={mode} />
      )}
    </AppShell>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppRoot<WellnessToolArgs>
      title="Wellness trend"
      appInfo={{ name: "Wellness Trend", version: "1.0.0" }}
      // Both arguments are optional (the range defaults to the last 30
      // days), so no input is unusable and no `missingArgsMessage` applies.
      parseToolInput={(args) =>
        windowToolArgs(args, ["oldest", "newest"]) as WellnessToolArgs
      }
      loading={<LoadingSkeleton />}
    >
      {(root) => <AppContent {...root} />}
    </AppRoot>
  </StrictMode>,
);
