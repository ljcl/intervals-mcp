import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { ErrorState, MobileCardShell } from "@intervals-mcp/ui";
import { expect } from "storybook/test";
import {
  cappedHeatmap,
  denseHeatmap,
  emptyHeatmap,
  partialHeatmap,
  yearHeatmap,
} from "./__fixtures__/heatmap";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { RunHeatmap } from "./RunHeatmap";

/**
 * `basemapEnabled: false` pins a story to the offline grid, so the story
 * tests read no tiles; the Basemap stories show the default view.
 */
const meta = preview.meta({ component: RunHeatmap });

/** What the host puts round the card on a phone. */
const mobile = {
  globals: { viewport: { value: "claudeIosCard" } },
  parameters: { layout: "fullscreen" as const },
  decorators: [
    (StoryFn: React.ComponentType) => (
      <MobileCardShell>
        <StoryFn />
      </MobileCardShell>
    ),
  ],
};

export const Year = meta.story({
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
    await userEvent.click(canvas.getByRole("radio", { name: "Everywhere" }));
    await expect(
      canvas.getByRole("radio", { name: "Everywhere" }),
    ).toHaveAttribute("aria-checked", "true");
  },
});

export const DarkYear = meta.story({
  args: { data: yearHeatmap, basemapEnabled: false },
  globals: darkGlobals,
});

export const MobileYear = meta.story({
  args: { data: yearHeatmap, mode: "mobile", basemapEnabled: false },
  ...mobile,
});

export const NotTheWholeRange = meta.story({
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
  args: { data: emptyHeatmap, basemapEnabled: false },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/3 runs had none/)).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
});

export const LoadingWithProgress = meta.story({
  args: { data: yearHeatmap },
  render: () => (
    <LoadingSkeleton
      label="Loading run heatmap"
      progress="Finding the lines the runs share"
    />
  ),
});

export const LoadFailed = meta.story({
  args: { data: yearHeatmap },
  render: () => (
    <ErrorState
      message="intervals.icu did not answer in time."
      onRetry={() => {}}
    />
  ),
});

export const Basemap = meta.story({ args: { data: yearHeatmap } });

export const DarkBasemap = meta.story({
  args: { data: yearHeatmap },
  globals: darkGlobals,
});

export const MobileBasemap = meta.story({
  args: { data: yearHeatmap, mode: "mobile" },
  ...mobile,
});

/** The size of the measured synthetic year, 102 KB: the drawing time is measured on this one (docs/mcp-apps.md). */
export const MobileFullYearBasemap = meta.story({
  args: { data: denseHeatmap, mode: "mobile" },
  ...mobile,
});

/** Just under the 250 KB payload cap, timed as the one above. */
export const MobilePayloadCapBasemap = meta.story({
  args: { data: cappedHeatmap, mode: "mobile" },
  ...mobile,
});
