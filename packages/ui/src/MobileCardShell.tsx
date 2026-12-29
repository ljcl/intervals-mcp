import { type CSSProperties, type ReactNode } from "react";
import { AppShell, type DisplayModeApp } from "./AppShell";
import { type AppMode } from "./hostRoot";
import { type HostCtx } from "./useMobileMode";

/**
 * Storybook decorator body for `claudeIosCard` mobile stories: renders the
 * story inside the REAL `AppShell` with a mobile host context, so previews
 * carry exactly the chrome that ships in the host iframe — width clamp,
 * safe-area-aware padding, 3px outer margin, and overflow clipping. The
 * hand-rolled copies this replaces had drifted (no width clamp, no
 * safe-area padding).
 *
 * Lives in `@intervals-mcp/ui` rather than the design-system preview module
 * because `AppShell` is a ui component and design-system sits below ui in
 * the package boundary graph.
 */
export function MobileCardShell({ children }: { children: ReactNode }) {
  return <InlineCardShell mode="mobile">{children}</InlineCardShell>;
}

/** A host that offers fullscreen, as Claude does, so its button is there. */
const canFullscreen = {
  hostCtx: {
    availableDisplayModes: ["inline", "fullscreen"],
  } satisfies HostCtx,
  app: {
    requestDisplayMode: ({ mode }) => Promise.resolve({ mode }),
  } satisfies DisplayModeApp,
};

function InlineCardShell({
  mode,
  children,
}: {
  mode: AppMode;
  children: ReactNode;
}) {
  return (
    <AppShell {...canFullscreen} mode={mode}>
      {children}
    </AppShell>
  );
}

/**
 * The same for a fullscreen story: the card fills the story's viewport, and
 * the toggle leaves fullscreen and enters it again.
 */
function FullscreenCardShell({ children }: { children: ReactNode }) {
  return (
    <AppShell
      {...canFullscreen}
      hostCtx={{ ...canFullscreen.hostCtx, displayMode: "fullscreen" }}
      mode="mobile"
      fill
    >
      {children}
    </AppShell>
  );
}

/**
 * Story settings for a card on a phone: spread them into the story. `layout:
 * fullscreen` removes Storybook's outer padding, so the card sits against the
 * iframe edge with only our 3px outer margin, as it ships. `box` is the size
 * the app gives a view that does not set its own height.
 */
export function mobileStory(box?: CSSProperties) {
  return {
    globals: { viewport: { value: "claudeIosCard" } },
    parameters: { layout: "fullscreen" as const },
    decorators: [
      (StoryFn: () => ReactNode) => (
        <MobileCardShell>
          {box ? (
            <div style={box}>
              <StoryFn />
            </div>
          ) : (
            <StoryFn />
          )}
        </MobileCardShell>
      ),
    ],
  };
}

/**
 * Story settings for a card in Claude on the web: the same shell and host at
 * 760 px. Every desktop story of an app spreads them, so that it shows the
 * card that ships and not the content on a bare canvas.
 */
export function desktopStory() {
  return {
    globals: { viewport: { value: "claudeWebCard" } },
    parameters: { layout: "fullscreen" as const },
    decorators: [
      (StoryFn: () => ReactNode) => (
        <InlineCardShell mode="desktop">
          <StoryFn />
        </InlineCardShell>
      ),
    ],
  };
}

const FULLSCREEN_VIEWPORTS = {
  portrait: "fullscreenPortrait",
  landscape: "fullscreenLandscape",
  panel: "fullscreenPanel",
} as const;

/**
 * Story settings for a card in fullscreen at one size: spread them into the
 * story. `checkFill` (design-system) then measures the card. `scrolls`: a list
 * under the chart may not fit.
 */
export function fullscreenStory(
  size: keyof typeof FULLSCREEN_VIEWPORTS,
  { scrolls = false }: { scrolls?: boolean } = {},
) {
  return {
    globals: { viewport: { value: FULLSCREEN_VIEWPORTS[size] } },
    parameters: { layout: "fullscreen" as const, fillScrolls: scrolls },
    decorators: [
      (StoryFn: () => ReactNode) => (
        <FullscreenCardShell>
          <StoryFn />
        </FullscreenCardShell>
      ),
    ],
  };
}
