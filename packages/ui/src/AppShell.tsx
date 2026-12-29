import {
  type App,
  type McpUiDisplayMode,
} from "@modelcontextprotocol/ext-apps";
import { type CSSProperties, type ReactNode, useState } from "react";
import styles from "./AppShell.module.css";
import { ErrorState } from "./ErrorState";
import { type Fill, FillContext, fillFor, useCardBox } from "./FillLayout";
import {
  type AppMode,
  type HostRoot,
  type UseHostRootOptions,
  useHostRoot,
} from "./hostRoot";
import { type HostCtx } from "./useMobileMode";
import { type ViewToolRegistry } from "./viewTools";

/**
 * Compute the outer card chrome (safe-area insets, margin, width clamp), and
 * in fullscreen the height of the card.
 */
function cardStyle(
  hostCtx: HostCtx,
  mode: AppMode,
  fill: Fill | null,
  height: number,
): CSSProperties {
  const safeAreaInsets = hostCtx.safeAreaInsets;
  const basePad =
    fill === "wide"
      ? { y: 8, x: 14 }
      : mode === "mobile"
        ? { y: 16, x: 14 }
        : { y: 24, x: 20 };
  // Small outer margin on mobile so the card's border isn't clipped by
  // the host iframe edge (seen on Claude iOS where the chat card gives
  // the app iframe zero surrounding padding).
  // In fullscreen no chat card surrounds it.
  const outerMargin = mode === "mobile" && !fill ? 3 : 0;

  return {
    boxSizing: "border-box",
    // Anchor for the absolutely-positioned fullscreen toggle.
    position: "relative",
    // Always fill the iframe minus the outer margin so nothing inside
    // can force the card wider than the host viewport (the cause of
    // the horizontal scroll we saw on Claude iOS).
    width: `calc(100% - ${outerMargin * 2}px)`,
    margin: outerMargin,
    background: "var(--color-background-primary)",
    border: "var(--border-width-regular) solid var(--color-border-tertiary)",
    borderRadius: "var(--border-radius-lg)",
    paddingBottom: `calc(${basePad.y}px + ${safeAreaInsets?.bottom ?? 0}px)`,
    paddingLeft: `calc(${basePad.x}px + ${safeAreaInsets?.left ?? 0}px)`,
    paddingRight: `calc(${basePad.x}px + ${safeAreaInsets?.right ?? 0}px)`,
    paddingTop: `calc(${basePad.y}px + ${safeAreaInsets?.top ?? 0}px)`,
    // A filled card scrolls when a list under its chart does not fit.
    overflowX: "hidden",
    overflowY: fill ? "auto" : "hidden",
    ...(fill && { height, "--fill-height": `${height}px` }),
  };
}

/**
 * The one `App` method the fullscreen toggle needs, kept structural so
 * stories and tests can pass a two-line fake instead of a connected app.
 */
export interface DisplayModeApp {
  requestDisplayMode(params: {
    mode: McpUiDisplayMode;
  }): Promise<{ mode: McpUiDisplayMode }>;
}

const EXPAND_PATH = "M9 1h4v4M13 1L8.5 5.5M5 13H1V9M1 13l4.5-4.5";
const COMPRESS_PATH = "M13 5H9V1M9 5l4.5-4.5M1 9h4v4M5 9L.5 13.5";

/**
 * The display mode: the one the host reports, or after a request the one that
 * `requestDisplayMode` returned (`echo`). This covers hosts that grant a
 * request without re-sending context. The next report from the host replaces
 * the echo, also when it names the mode that the host named before.
 */
function useDisplayMode(
  hostCtx: HostCtx,
): [McpUiDisplayMode, (echo: McpUiDisplayMode) => void] {
  const [localMode, setLocalMode] = useState<McpUiDisplayMode | null>(null);
  // Drop the echo when the host reports a mode. Doing this during render,
  // not in an effect, keeps a stale echo off the screen.
  const report = `${hostCtx.displayMode} ${hostCtx.displayModeReports ?? 0}`;
  const [lastReport, setLastReport] = useState(report);
  if (report !== lastReport) {
    setLastReport(report);
    setLocalMode(null);
  }
  return [localMode ?? hostCtx.displayMode ?? "inline", setLocalMode];
}

interface FullscreenToggleProps {
  app: DisplayModeApp;
  isFullscreen: boolean;
  onMode: (mode: McpUiDisplayMode) => void;
}

/** Enter/exit-fullscreen control. */
function FullscreenToggle({
  app,
  isFullscreen,
  onMode,
}: FullscreenToggleProps) {
  const toggle = async () => {
    const next: McpUiDisplayMode = isFullscreen ? "inline" : "fullscreen";
    try {
      const result = await app.requestDisplayMode({ mode: next });
      onMode(result.mode);
    } catch {
      // Host declined or errored; keep showing the current state.
    }
  };

  return (
    <button
      type="button"
      className={styles.fullscreenToggle}
      aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
      aria-pressed={isFullscreen}
      onClick={toggle}
    >
      <svg
        aria-hidden="true"
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      >
        <path d={isFullscreen ? COMPRESS_PATH : EXPAND_PATH} />
      </svg>
    </button>
  );
}

export interface AppShellProps {
  hostCtx: HostCtx;
  mode: AppMode;
  children: ReactNode;
  /**
   * Connected app (or a `DisplayModeApp` fake). When provided AND the host
   * advertises fullscreen in `availableDisplayModes`, the card renders the
   * shared fullscreen toggle in its top-right corner.
   */
  app?: DisplayModeApp | null;
  /**
   * In fullscreen, give the card the height there is, which its `FillChart`
   * takes up. A card with no `FillChart` leaves this out and scrolls.
   */
  fill?: boolean;
}

/**
 * Outer card shell shared by every MCP App. Wraps content in the bordered
 * card with safe-area-aware padding, outer margin, and width clamp that
 * the host chrome rules in docs/mcp-apps.md depend on staying identical. With an
 * `app` and a fullscreen-capable host it also owns the display-mode toggle,
 * so every app gets the control at once.
 */
export function AppShell({
  hostCtx,
  mode,
  children,
  app,
  fill: canFill = false,
}: AppShellProps) {
  const [displayMode, setEcho] = useDisplayMode(hostCtx);
  const isFullscreen = displayMode === "fullscreen";
  const { width, height } = useCardBox();
  const fill = canFill && isFullscreen ? fillFor(width, height) : null;
  const canFullscreen =
    app != null &&
    (hostCtx.availableDisplayModes?.includes("fullscreen") ?? false);
  return (
    // `data-app-mode` is what the shared controls' touch styles key on, so a
    // pill or an icon button gets its 44 px tap area without a prop.
    <div
      className={styles.card}
      style={cardStyle(hostCtx, mode, fill, height)}
      data-app-mode={mode}
      data-fill={fill ?? undefined}
      data-has-toggle={canFullscreen || undefined}
    >
      {canFullscreen && (
        <FullscreenToggle
          app={app}
          isFullscreen={isFullscreen}
          onMode={setEcho}
        />
      )}
      <FillContext value={fill}>{children}</FillContext>
    </div>
  );
}

/** `HostRoot` narrowed to the connected, args-in-hand case `AppRoot` renders. */
export interface ConnectedHostRoot<TArgs> {
  app: App;
  hostCtx: HostCtx;
  mode: AppMode;
  toolArgs: TArgs;
  /** Where the content component installs its `useViewTool` handlers. */
  viewToolRegistry: ViewToolRegistry | null;
}

export interface AppRootViewProps<TArgs> extends HostRoot<TArgs> {
  /** The card's name, above an error that comes before its content. */
  title: string;
  /** Skeleton shown while connecting and waiting for the host's tool input. */
  loading: ReactNode;
  /** Rendered once the app is connected and the tool input parsed. */
  children: (root: ConnectedHostRoot<TArgs>) => ReactNode;
}

/**
 * The pre-content state machine, as a pure function of `HostRoot`: connect
 * error, unusable input, waiting for input (including the pin for
 * `"latest"`), connected. Split from `AppRoot`
 * so every branch is renderable without a live host — the story smoke tests
 * and their axe checks are what hold the convention in place.
 *
 * Each pre-content state renders inside the same `AppShell` as the loaded app
 * so the card chrome is stable from first paint.
 */
export function AppRootView<TArgs>({
  app,
  hostCtx,
  mode,
  toolArgs,
  pendingLatest,
  connectError,
  argsError,
  viewToolRegistry,
  title,
  loading,
  children,
}: AppRootViewProps<TArgs>) {
  if (connectError) {
    return (
      <AppShell hostCtx={hostCtx} mode={mode}>
        <ErrorState
          title={title}
          message={`Connection error: ${connectError.message}`}
        />
      </AppShell>
    );
  }
  // Ahead of the waiting branch: unusable input leaves `toolArgs` null, and
  // waiting on a skeleton for input that already arrived never resolves.
  if (argsError) {
    return (
      <AppShell hostCtx={hostCtx} mode={mode}>
        <ErrorState title={title} message={argsError} />
      </AppShell>
    );
  }
  // Waiting for the tool result that pins "latest" is still waiting for
  // input: the content (and so its fetch) must not start with the word.
  if (!app || toolArgs === null || pendingLatest) {
    return (
      <AppShell hostCtx={hostCtx} mode={mode}>
        {loading}
      </AppShell>
    );
  }

  return <>{children({ app, hostCtx, mode, toolArgs, viewToolRegistry })}</>;
}

export type AppRootProps<TArgs> = UseHostRootOptions<TArgs> &
  Pick<AppRootViewProps<TArgs>, "title" | "loading" | "children">;

/**
 * Root every MCP App's `main.tsx` mounts: connects to the host, then renders
 * the shared state machine above. Centralising both is what stops the eight
 * apps re-litigating what a missing id should look like.
 *
 * `children` is a render prop rather than an element so it only runs once the
 * app and args are non-null — the content component never re-checks them.
 */
export function AppRoot<TArgs>({
  title,
  loading,
  children,
  ...options
}: AppRootProps<TArgs>) {
  const root = useHostRoot<TArgs>(options);
  return (
    <AppRootView {...root} title={title} loading={loading}>
      {children}
    </AppRootView>
  );
}
