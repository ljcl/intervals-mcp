import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import {
  desktopStory,
  ErrorState,
  fullscreenStory,
  mobileStory,
} from "@intervals-mcp/ui";
import { expect, waitFor } from "storybook/test";
import {
  cappedHeatmap,
  denseHeatmap,
  emptyHeatmap,
  partialHeatmap,
  yearHeatmap,
} from "./__fixtures__/heatmap";
import { stubBasemap } from "./__fixtures__/stubBasemap";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { RunHeatmap } from "./RunHeatmap";

/**
 * `basemapEnabled: false` pins a story to the grid; the Basemap stories draw
 * MapLibre on a style that needs no network (`stubBasemap`).
 */
const meta = preview.meta({ component: RunHeatmap });

/** What the host puts round the card on a phone. */
const mobile = mobileStory();
const desktop = desktopStory();

export const Year = meta.story({
  ...desktop,
  args: { data: yearHeatmap, basemapEnabled: false },
  play: async ({ canvas, userEvent }) => {
    await expect(
      canvas.getByRole("heading", { name: "Run heatmap" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("img", { name: /from 1 run to 44 runs/ }),
    ).toBeVisible();
    // A place frames the map there and says what its line holds.
    await userEvent.click(
      canvas.getByRole("button", { name: /Mill River Path/ }),
    );
    await expect(
      canvas.getByText(
        /^44 runs here, latest 20 Dec 2026 \(Sunday long run\), on River path\.$/,
      ),
    ).toBeInTheDocument();
    await expect(canvas.getByText("Corridor: River path")).toBeVisible();
    await expect(canvas.getByText("Unnamed path")).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: /^Show Unnamed path near / }),
    ).toBeVisible();
    await expect(
      canvas.getByText("9 runs had no GPS and are not drawn."),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("radio", { name: "Everywhere" }));
    await expect(
      canvas.getByRole("radio", { name: "Everywhere" }),
    ).toHaveAttribute("aria-checked", "true");
  },
});

export const DarkYear = meta.story({
  ...desktop,
  args: { data: yearHeatmap, basemapEnabled: false },
  globals: { ...desktop.globals, ...darkGlobals },
});

export const MobileYear = meta.story({
  args: { data: yearHeatmap, mode: "mobile", basemapEnabled: false },
  ...mobile,
});

export const NotTheWholeRange = meta.story({
  ...desktop,
  args: { data: partialHeatmap, basemapEnabled: false },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/TRACK_INDEX=on/)).toBeVisible();
    // A line cannot have more runs than the map.
    await expect(
      canvas.getByRole("img", { name: /from 1 run to 40 runs/ }),
    ).toBeVisible();
    // The dates are those of the runs drawn, not those asked for.
    await expect(canvas.getByText("8 Oct 2026 to 24 Dec 2026")).toBeVisible();
  },
});

export const NoRuns = meta.story({
  ...desktop,
  args: { data: emptyHeatmap, basemapEnabled: false },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText(/3 runs had none/)).toBeVisible();
    await expect(
      canvasElement.querySelector("[data-card-stack] button"),
    ).toBeNull();
  },
});

export const LoadingWithProgress = meta.story({
  ...desktop,
  args: { data: yearHeatmap },
  render: () => (
    <LoadingSkeleton
      label="Loading run heatmap"
      progress="Finding the lines the runs share"
    />
  ),
});

export const LoadFailed = meta.story({
  ...desktop,
  args: { data: yearHeatmap },
  render: () => (
    <ErrorState
      title="Run heatmap"
      message="intervals.icu did not answer in time."
      onRetry={() => {}}
    />
  ),
});

export const Basemap = meta.story({
  ...desktop,
  ...stubBasemap,
  args: { data: yearHeatmap },
});

export const DarkBasemap = meta.story({
  ...desktop,
  ...stubBasemap,
  args: { data: yearHeatmap },
  globals: { ...desktop.globals, ...darkGlobals },
});

export const MobileBasemap = meta.story({
  ...mobile,
  ...stubBasemap,
  args: { data: yearHeatmap, mode: "mobile" },
});

/** The size of the measured synthetic year, 102 KB: the drawing time is measured on this one (docs/mcp-apps.md). */
export const MobileFullYearBasemap = meta.story({
  ...mobile,
  ...stubBasemap,
  args: { data: denseHeatmap, mode: "mobile" },
});

/** Just under the 250 KB payload cap, timed as the one above. */
export const MobilePayloadCapBasemap = meta.story({
  ...mobile,
  ...stubBasemap,
  args: { data: cappedHeatmap, mode: "mobile" },
});

export const FullscreenPanel = meta.story({
  ...fullscreenStory("panel", { scrolls: true }),
  ...stubBasemap,
  args: { data: yearHeatmap, mode: "mobile" },
});

/** The tooltip stays on its line where the frame is not the box's shape. */
export const FullscreenGrid = meta.story({
  ...fullscreenStory("portrait", { scrolls: true }),
  args: { data: yearHeatmap, mode: "mobile", basemapEnabled: false },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: /Reservoir Street/ }),
    );
    const picked = await waitFor(() => {
      const path = canvasElement.querySelector(
        "path[stroke='var(--color-text-primary)']",
      );
      if (!path) throw new Error("no picked line");
      return path.getBoundingClientRect();
    });
    const at = canvasElement
      .querySelector("[data-framed]")!
      .getBoundingClientRect();
    const middle = at.top + at.height / 2;
    await expect(middle).toBeGreaterThan(picked.top - 2);
    await expect(middle).toBeLessThan(picked.bottom + 2);
  },
});
