import preview from "@intervals-mcp/design-system/preview";
import { mobileStory } from "@intervals-mcp/ui";
import { expect, waitFor } from "storybook/test";
import {
  layoffWeeks,
  mockRunOnlyTrainingLoadData,
  mockTrainingLoadData,
} from "./__fixtures__/weeks";
import { LoadChart } from "./LoadChart";

const meta = preview.meta({
  component: LoadChart,
  parameters: { cardPart: true },
});

const shown = { showTrend: true, showWarnings: true, showLoad: true };

/** Four-digit weekly loads, the widest labels. */
const heavyLoadData = {
  ...mockTrainingLoadData,
  weeks: mockTrainingLoadData.weeks.map((week) => ({
    ...week,
    load: week.load * 4,
    loadByType: Object.fromEntries(
      Object.entries(week.loadByType).map(([type, load]) => [type, load * 4]),
    ),
  })),
};

/** The labels of each plot's Y axis, once the charts are in. */
async function yLabels(root: HTMLElement): Promise<string[][]> {
  // ResponsiveContainer needs a resize tick before the chart mounts.
  await waitFor(() =>
    expect(
      root.querySelector(".recharts-yAxis-tick-labels text"),
    ).not.toBeNull(),
  );
  return [...root.querySelectorAll(".recharts-yAxis-tick-labels")].map((axis) =>
    [...axis.querySelectorAll("text")].map((text) => text.textContent ?? ""),
  );
}

const plotEdges = (root: HTMLElement) =>
  [...root.querySelectorAll(".recharts-cartesian-grid")]
    .map((grid) => grid.getBoundingClientRect())
    .map(({ left, right }) => [Math.round(left), Math.round(right)]);

const dashed = (root: HTMLElement, plot: number) =>
  root
    .querySelectorAll(".recharts-surface")
    [plot]!.querySelectorAll('path[stroke-dasharray="3 2"]').length;

export const Default = meta.story({
  args: { data: mockTrainingLoadData, ...shown },
  play: async ({ canvas, canvasElement }) => {
    // Axis ticks come from the shared UTC formatter, the same one behind the
    // header subtitle and the narration. `toLocaleDateString` rendered "Jun
    // 22" beside a "22 Jun" header in an en-US host. `preserveStartEnd` always
    // draws the last tick, so this one is reliably on screen.
    await expect(canvas.getByText("22 Jun")).toBeInTheDocument();

    // One scale in each plot, and the plots line up.
    const labels = await yLabels(canvasElement);
    await expect(labels).toEqual([
      ["0", "20", "40", "60"],
      ["0", "250", "500"],
    ]);
    const [distance, load] = plotEdges(canvasElement);
    await expect(distance).toEqual(load);

    // The week in progress holds only the days so far, so it is dashed in both
    // plots: one bar of distance, and a run and a ride.
    await expect(dashed(canvasElement, 0)).toBe(1);
    await expect(dashed(canvasElement, 1)).toBe(2);
  },
});

/** Run-only scope: the rides are gone, so the skipped week has no load. */
export const RunOnly = meta.story({
  args: { data: mockRunOnlyTrainingLoadData, ...shown },
  play: async ({ canvas, canvasElement }) => {
    await yLabels(canvasElement);
    await expect(canvas.queryByText("Other sports")).toBeNull();
    await expect(dashed(canvasElement, 1)).toBe(1);
  },
});

/** Four-digit loads fit in the same axis, so the plots still line up. */
export const HeavyLoad = meta.story({
  args: { data: heavyLoadData, ...shown },
  play: async ({ canvasElement }) => {
    const labels = await yLabels(canvasElement);
    await expect(labels[1]!.some((text) => text.length >= 4)).toBe(true);
    const [distance, load] = plotEdges(canvasElement);
    await expect(distance).toEqual(load);
    for (const text of canvasElement.querySelectorAll(
      ".recharts-yAxis-tick-labels text",
    )) {
      const plot = text.closest("svg")!.getBoundingClientRect();
      await expect(text.getBoundingClientRect().left).toBeGreaterThanOrEqual(
        plot.left,
      );
    }
  },
});

export const TrendHidden = meta.story({
  args: { data: mockTrainingLoadData, ...shown, showTrend: false },
});

export const WarningsHidden = meta.story({
  args: { data: mockTrainingLoadData, ...shown, showWarnings: false },
});

/** The load panel leaves; the distance takes its height and gets the dates. */
export const LoadHidden = meta.story({
  args: { data: mockTrainingLoadData, ...shown, showLoad: false },
});

/**
 * A layoff that is still going on: the bars and the trend line run on to
 * the current week instead of stopping at the last run.
 */
export const Layoff = meta.story({
  args: {
    data: { ...mockTrainingLoadData, weeks: layoffWeeks },
    ...shown,
  },
  play: async ({ canvas }) => {
    // `preserveStartEnd` always draws the last tick: the current week, not the
    // last week with a run.
    await expect(canvas.getByText("29 Jun")).toBeInTheDocument();
  },
});

export const Empty = meta.story({
  args: { data: { ...mockTrainingLoadData, weeks: [] }, ...shown },
});

export const Mobile = meta.story({
  args: { data: mockTrainingLoadData, ...shown, mode: "mobile" },
  ...mobileStory(),
});
