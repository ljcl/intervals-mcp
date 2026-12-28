import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { type McpUiDisplayMode } from "@modelcontextprotocol/ext-apps";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import { AppShell, type DisplayModeApp } from "./AppShell";
import { CardHeader } from "./CardHeader";
import { EmptyState } from "./EmptyState";
import { FillChart, FillTop } from "./FillLayout";
import { type HostCtx } from "./useMobileMode";

const meta = preview.meta({
  component: AppShell,
});

const content = (
  <>
    <CardHeader title="Morning Run" subtitle="Run · 10.2 km" />
    <EmptyState>Card content renders here</EmptyState>
  </>
);

export const Desktop = meta.story({
  render: () => (
    <AppShell hostCtx={{}} mode="desktop">
      {content}
    </AppShell>
  ),
});

export const Dark = meta.story({
  globals: darkGlobals,
  render: () => (
    <AppShell hostCtx={{}} mode="desktop">
      {content}
    </AppShell>
  ),
});

export const Mobile = meta.story({
  render: () => (
    <AppShell hostCtx={{}} mode="mobile">
      {content}
    </AppShell>
  ),
  globals: {
    viewport: { value: "claudeIosCard" },
  },
  parameters: { layout: "fullscreen" },
});

export const MobileWithSafeAreaInsets = meta.story({
  render: () => (
    <AppShell
      hostCtx={{
        safeAreaInsets: { top: 12, right: 10, bottom: 24, left: 10 },
      }}
      mode="mobile"
    >
      {content}
    </AppShell>
  ),
  globals: {
    viewport: { value: "claudeIosCard" },
  },
  parameters: { layout: "fullscreen" },
});

export const DesktopWithSafeAreaInsets = meta.story({
  render: () => (
    <AppShell
      hostCtx={{
        safeAreaInsets: { top: 12, right: 10, bottom: 24, left: 10 },
      }}
      mode="desktop"
    >
      {content}
    </AppShell>
  ),
});

/** Grants every request, so the toggle's local echo drives the state. */
const grantingApp: DisplayModeApp = {
  requestDisplayMode: ({ mode }) => Promise.resolve({ mode }),
};

/**
 * The fullscreen toggle (ljcl/strava-mcp#35) renders only when the host advertises
 * fullscreen in availableDisplayModes AND an app is connected; clicking it
 * requests the mode and flips to an exit control on success.
 */
export const FullscreenCapableHost = meta.story({
  render: () => (
    <AppShell
      hostCtx={{ availableDisplayModes: ["inline", "fullscreen"] }}
      mode="desktop"
      app={grantingApp}
    >
      {content}
    </AppShell>
  ),
  play: async ({ canvas, userEvent }) => {
    const enter = canvas.getByRole("button", { name: "Enter fullscreen" });
    await expect(enter).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(enter);

    const exit = await canvas.findByRole("button", { name: "Exit fullscreen" });
    await expect(exit).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(exit);
    await canvas.findByRole("button", { name: "Enter fullscreen" });
  },
});

/** No availableDisplayModes from the host → no dead toggle. */
export const HostWithoutFullscreen = meta.story({
  render: () => (
    <AppShell hostCtx={{}} mode="desktop" app={grantingApp}>
      {content}
    </AppShell>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("button")).toBeNull();
  },
});

/**
 * A host that reports its display mode once and does not send it again
 * after a request (#54). The toggle shows the mode that each request
 * returned, so it can still enter fullscreen and exit it.
 */
export const HostNeverResendsMode = meta.story({
  render: () => (
    <AppShell
      hostCtx={{
        displayMode: "inline",
        availableDisplayModes: ["inline", "fullscreen"],
      }}
      mode="desktop"
      app={grantingApp}
    >
      {content}
    </AppShell>
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Enter fullscreen" }),
    );
    const exit = await canvas.findByRole("button", { name: "Exit fullscreen" });
    await userEvent.click(exit);
    await canvas.findByRole("button", { name: "Enter fullscreen" });
  },
});

/**
 * Stands in for a host that sends its new display mode after every change,
 * also when it leaves fullscreen through its own controls.
 */
function ResendingHost() {
  const [hostCtx, setHostCtx] = useState<HostCtx>({
    displayMode: "inline",
    availableDisplayModes: ["inline", "fullscreen"],
  });
  const setMode = (mode: McpUiDisplayMode) =>
    setHostCtx((ctx) => ({ ...ctx, displayMode: mode }));
  const app: DisplayModeApp = {
    requestDisplayMode: ({ mode }) => {
      setMode(mode);
      return Promise.resolve({ mode });
    },
  };
  return (
    <>
      <AppShell hostCtx={hostCtx} mode="desktop" app={app}>
        {content}
      </AppShell>
      <button type="button" onClick={() => setMode("inline")}>
        Host leaves fullscreen
      </button>
    </>
  );
}

/**
 * The mode the host reports next wins over the toggle's echo of its last
 * request (#54). When the host leaves fullscreen by itself, the toggle
 * offers to enter fullscreen again.
 */
export const HostLeavesFullscreen = meta.story({
  // Interaction-only test: keep it off the autodocs page.
  tags: ["!autodocs"],
  render: () => <ResendingHost />,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Enter fullscreen" }),
    );
    await canvas.findByRole("button", { name: "Exit fullscreen" });
    await userEvent.click(
      canvas.getByRole("button", { name: "Host leaves fullscreen" }),
    );
    await canvas.findByRole("button", { name: "Enter fullscreen" });
  },
});

/** Grants fullscreen and sends no context; its own close control does. */
function QuietHost() {
  const [reports, setReports] = useState(0);
  return (
    <>
      <AppShell
        hostCtx={{
          displayMode: "inline",
          displayModeReports: reports,
          availableDisplayModes: ["inline", "fullscreen"],
          // Of the inline card, and never sent again.
          containerDimensions: { width: 360, height: 300 },
        }}
        mode="mobile"
        app={grantingApp}
        fill
      >
        <div>
          <FillTop>
            <CardHeader title="Morning Run" subtitle="Run · 10.2 km" compact />
          </FillTop>
          <FillChart>Chart</FillChart>
        </div>
      </AppShell>
      <button type="button" onClick={() => setReports((n) => n + 1)}>
        Host reports inline
      </button>
    </>
  );
}

/**
 * The card takes the window's height, not the old one of the inline card, and
 * a report of `inline` ends the fill even when the host named that mode before
 * (#625).
 */
export const FillsTheWindow = meta.story({
  tags: ["!autodocs"],
  render: () => <QuietHost />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const card = () => canvasElement.querySelector<HTMLElement>("[data-fill]");
    await expect(card()).toBeNull();
    await userEvent.click(
      canvas.getByRole("button", { name: "Enter fullscreen" }),
    );
    await waitFor(() => expect(card()).not.toBeNull());
    await expect(card()!.offsetHeight).toBe(window.innerHeight);
    await userEvent.click(
      canvas.getByRole("button", { name: "Host reports inline" }),
    );
    await waitFor(() => expect(card()).toBeNull());
  },
});

/** A card with no chart to fill (the route map) keeps its own height. */
export const FullscreenWithoutFill = meta.story({
  render: () => (
    <AppShell hostCtx={{ displayMode: "fullscreen" }} mode="mobile">
      {content}
    </AppShell>
  ),
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector("[data-fill]")).toBeNull();
  },
});
