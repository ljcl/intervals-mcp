import { formatPace, formatShortDate } from "@intervals-mcp/data";
import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { CardStack, desktopStory, mobileStory } from "@intervals-mcp/ui";
import { expect, waitFor } from "storybook/test";
import {
  mockRuns,
  runsOverThreeDays,
  runsWithGap,
  runsWithNullPace,
  runsWithSameDay,
} from "./__fixtures__/runs";
import { TrendView } from "./TrendView";
import { type RunSummary } from "./types";

const meta = preview.meta({
  component: TrendView,
  parameters: { cardPart: true },
  render: (args) => (
    <CardStack>
      <TrendView {...args} />
    </CardStack>
  ),
});

/** The plot order the view derives: cadence-bearing runs, oldest first. */
const plotted = [...mockRuns]
  .filter((a) => a.averageCadence > 0)
  .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

/** Every run's dot, in plot order. */
const runMarks = (root: HTMLElement) => [
  ...root.querySelectorAll<SVGPathElement>(
    ".recharts-scatter path.recharts-symbols",
  ),
];

/** Point at a mark's centre, as a hovering mouse would. */
const hoverMark = (
  userEvent: { pointer: (input: object) => Promise<void> },
  mark: SVGPathElement,
) => {
  const box = mark.getBoundingClientRect();
  return userEvent.pointer({
    target: mark,
    coords: {
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    },
  });
};

const tooltipOf = (root: HTMLElement) =>
  root.querySelector(".recharts-tooltip-wrapper");

/**
 * Hover every mark and check the tooltip names that mark's
 * run. Run dates are unique, so the date is what proves which run it is, and
 * a stale tooltip from the previous dot cannot satisfy the next one. Done
 * for every dot because a wrong tooltip depended on which dot it was.
 */
const expectHoverNamesRuns = async (
  root: HTMLElement,
  userEvent: { pointer: (input: object) => Promise<void> },
  runs: RunSummary[],
) => {
  const marks = runMarks(root);
  await expect(marks).toHaveLength(runs.length);
  for (const [i, run] of runs.entries()) {
    await hoverMark(userEvent, marks[i]!);
    await waitFor(() =>
      expect(tooltipOf(root)).toHaveTextContent(
        formatShortDate(run.date, "full"),
      ),
    );
    await expect(tooltipOf(root)).toHaveTextContent(run.name);
    if (run.averagePace == null) {
      await expect(tooltipOf(root)).not.toHaveTextContent("pace");
    } else {
      await expect(tooltipOf(root)).toHaveTextContent(
        formatPace(run.averagePace),
      );
    }
  }
};

/** Cadence alone: one axis, one dot for each run, and the average line. */
export const Default = meta.story({
  ...desktopStory(),
  args: { activities: mockRuns },
  play: async ({ canvas, canvasElement }) => {
    await waitFor(() =>
      expect(runMarks(canvasElement)).toHaveLength(plotted.length),
    );
    await expect(
      canvasElement.querySelectorAll(".recharts-yAxis"),
    ).toHaveLength(1);
    await expect(canvas.getByText("14-day average")).toBeVisible();
  },
});

/**
 * Hovering a run's dot shows that run's tooltip, for every dot. (Easy 6k
 * appears twice; the date tells them apart.)
 */
export const HoverNamesRun = meta.story({
  ...desktopStory(),
  args: { activities: mockRuns },
  play: async ({ canvasElement, userEvent }) => {
    await waitFor(() =>
      expect(runMarks(canvasElement)).toHaveLength(plotted.length),
    );
    await expectHoverNamesRuns(canvasElement, userEvent, plotted);
  },
});

/** A mark's centre x, read from its `translate(x, y)` transform. */
const markX = (mark: SVGPathElement) =>
  Number(
    /translate\(([-\d.]+)/.exec(mark.getAttribute("transform") ?? "")?.[1],
  );

/**
 * A three-week break in running (7 Jan to 31 Jan) is a stretch of empty
 * chart: the x axis is time, not run order. The 24 days across the break
 * must sit about eight times as far apart as the 3 days between the first
 * two runs; a category axis would space every run equally.
 */
export const WithGap = meta.story({
  ...desktopStory(),
  args: {
    activities: runsWithGap,
  },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(runMarks(canvasElement).length).toBeGreaterThan(0),
    );

    // Date order: runs on 1, 4, 7 Jan then 31 Jan.
    const xs = runMarks(canvasElement).slice(0, 4).map(markX);
    const across = xs[3]! - xs[2]!;
    const within = xs[1]! - xs[0]!;
    await expect(across / within).toBeGreaterThan(6);
  },
});

/** The x axis's tick labels, left to right. */
const tickLabels = (root: HTMLElement) =>
  Array.from(
    root.querySelectorAll(
      ".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value",
    ),
    (tick) => tick.textContent ?? "",
  );

/**
 * Four runs over three days, two of them on 1 Jan. The axis ticks whole
 * days, so no day's label repeats; left to Recharts it ticked every run's x
 * and read "1 Jan, 1 Jan, 2 Jan, 4 Jan" (#145).
 */
export const ThreeDaySpan = meta.story({
  ...desktopStory(),
  args: {
    activities: runsOverThreeDays,
  },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(tickLabels(canvasElement).length).toBeGreaterThan(1),
    );

    const labels = tickLabels(canvasElement);
    await expect(new Set(labels).size).toBe(labels.length);
    await expect(labels[0]).toBe("1 Jan");
    await expect(labels.at(-1)).toBe("4 Jan");
  },
});

/** Each drawn stretch of the rolling-average line, as its x extent. */
const trendStretches = (root: HTMLElement) =>
  Array.from(root.querySelectorAll(".recharts-line-curve")).flatMap((path) =>
    (path.getAttribute("d") ?? "")
      .split(/(?=M)/)
      .filter(Boolean)
      .map((stretch) => {
        // Every command's arguments are x,y pairs: the even numbers are x.
        const xs = (stretch.match(/-?[\d.]+(?:e[-+]?\d+)?/g) ?? [])
          .map(Number)
          .filter((_, i) => i % 2 === 0);
        return { from: Math.min(...xs), to: Math.max(...xs) };
      }),
  );

/**
 * The 14-day rolling average breaks across the 24 days without running
 * (7 to 31 Jan) instead of joining the runs either side (#148): two
 * stretches of line, neither crossing the gap. The break must not cost the
 * dots their runs, so every dot still names its own run.
 */
export const AverageBreaksAtGap = meta.story({
  ...desktopStory(),
  args: {
    activities: runsWithGap,
  },
  play: async ({ canvasElement, userEvent }) => {
    const inPlotOrder = [...runsWithGap].sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    await waitFor(() =>
      expect(runMarks(canvasElement).length).toBe(inPlotOrder.length),
    );
    await waitFor(() => expect(trendStretches(canvasElement)).toHaveLength(2));

    const xs = runMarks(canvasElement).map(markX);
    const [before, after] = trendStretches(canvasElement);
    await expect(before!.from).toBeCloseTo(xs[0]!, 0);
    await expect(before!.to).toBeCloseTo(xs[2]!, 0);
    await expect(after!.from).toBeCloseTo(xs[3]!, 0);
    await expect(after!.to).toBeCloseTo(xs.at(-1)!, 0);

    await expectHoverNamesRuns(canvasElement, userEvent, inPlotOrder);
  },
});

/** Two runs recorded no speed: each keeps its dot, and its tooltip has no pace. */
export const WithNullPace = meta.story({
  ...desktopStory(),
  args: { activities: runsWithNullPace },
  play: async ({ canvasElement, userEvent }) => {
    await waitFor(() =>
      expect(runMarks(canvasElement)).toHaveLength(runsWithNullPace.length),
    );
    await expect(
      runsWithNullPace.filter((r) => r.averagePace == null),
    ).toHaveLength(2);
    await expectHoverNamesRuns(canvasElement, userEvent, runsWithNullPace);
  },
});

/**
 * Two runs on one day (Long Run and a Shakeout on 11 Jan) sit at one x on the
 * day axis, and Recharts' axis tooltip picks one data row for both dots. The
 * tooltip lists every run that day, so hovering either dot names both, each
 * with its cadence and pace. Every other dot still names its own run.
 */
export const SameDayRuns = meta.story({
  ...desktopStory(),
  args: {
    activities: runsWithSameDay,
  },
  play: async ({ canvasElement, userEvent }) => {
    const inPlotOrder = [...runsWithSameDay]
      .filter((a) => a.averageCadence > 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    await waitFor(() =>
      expect(runMarks(canvasElement).length).toBe(inPlotOrder.length),
    );

    const sameDay = inPlotOrder.filter((r) => r.date === "2026-01-11");
    await expect(sameDay.map((r) => r.name)).toEqual(["Long Run", "Shakeout"]);
    for (const hovered of sameDay) {
      await hoverMark(
        userEvent,
        runMarks(canvasElement)[inPlotOrder.indexOf(hovered)]!,
      );
      await waitFor(() =>
        expect(tooltipOf(canvasElement)).toHaveTextContent("Shakeout"),
      );
      for (const run of sameDay) {
        await expect(tooltipOf(canvasElement)).toHaveTextContent(run.name);
        await expect(tooltipOf(canvasElement)).toHaveTextContent(
          `${run.averageCadence} spm`,
        );
        await expect(tooltipOf(canvasElement)).toHaveTextContent(
          formatPace(run.averagePace!),
        );
      }
      // Move off so the next hover starts from a closed tooltip.
      await hoverMark(userEvent, runMarks(canvasElement)[0]!);
      await waitFor(() =>
        expect(tooltipOf(canvasElement)).not.toHaveTextContent("Shakeout"),
      );
    }

    await expectHoverNamesRuns(canvasElement, userEvent, inPlotOrder);
  },
});

const desktop = desktopStory();
export const Dark = meta.story({
  ...desktop,
  globals: { ...desktop.globals, ...darkGlobals },
  args: {
    activities: mockRuns,
  },
});

export const Mobile = meta.story({
  args: {
    activities: mockRuns,
    mode: "mobile",
  },
  ...mobileStory(),
});

export const WithGapMobile = meta.story({
  ...mobileStory(),
  args: { ...WithGap.input.args, mode: "mobile" },
  play: WithGap.input.play,
});

export const HoverNamesRunMobile = meta.story({
  ...mobileStory(),
  args: { ...HoverNamesRun.input.args, mode: "mobile" },
  play: HoverNamesRun.input.play,
});

export const WithNullPaceMobile = meta.story({
  ...mobileStory(),
  args: { ...WithNullPace.input.args, mode: "mobile" },
  play: WithNullPace.input.play,
});

export const ThreeDaySpanMobile = meta.story({
  ...mobileStory(),
  args: { ...ThreeDaySpan.input.args, mode: "mobile" },
  play: ThreeDaySpan.input.play,
});

export const AverageBreaksAtGapMobile = meta.story({
  ...mobileStory(),
  args: { ...AverageBreaksAtGap.input.args, mode: "mobile" },
  play: AverageBreaksAtGap.input.play,
});
