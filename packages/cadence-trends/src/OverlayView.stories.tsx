import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { CardStack, desktopStory, mobileStory } from "@intervals-mcp/ui";
import { type ComponentProps, useState } from "react";
import { expect, fn, waitFor } from "storybook/test";
import {
  allFailedStreams,
  allRunsWithoutStreams,
  duplicateNameStreams,
  gappyStreams,
  mockStreams,
  oneRunWithoutStreams,
  partiallyFailedStreams,
  partiallyLoadedStreams,
  progressStreams,
} from "./__fixtures__/overlay-streams";
import { OverlayView } from "./OverlayView";

const noop = () => {};

// The app owns the axis and the legend's hidden runs, so stories that do not
// exercise them show the defaults and ignore changes.
const meta = preview.meta({
  component: OverlayView,
  parameters: { cardPart: true },
  args: {
    xMode: "distance" as const,
    hiddenRuns: new Set<string>(),
    onToggleHidden: noop,
  },
  render: (args) => (
    <CardStack>
      <OverlayView {...args} />
    </CardStack>
  ),
});

/** Holds the hidden runs the way the app does, so the legend can be pressed. */
function WithAppState(
  props: Omit<
    ComponentProps<typeof OverlayView>,
    "hiddenRuns" | "onToggleHidden"
  >,
) {
  const [hiddenRuns, setHiddenRuns] = useState<ReadonlySet<string>>(new Set());
  const toggleHidden = (runId: string) =>
    setHiddenRuns((prev) => {
      const next = new Set(prev);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  return (
    <CardStack>
      <OverlayView
        {...props}
        hiddenRuns={hiddenRuns}
        onToggleHidden={toggleHidden}
      />
    </CardStack>
  );
}

const desktop = desktopStory();

const bothRuns = new Set(["i10003", "i10013"]);
const twoLongRuns = new Set(["i10004", "i10009"]);

export const EmptyState = meta.story({
  ...desktopStory(),
  args: {
    selectedRunIds: new Set<string>(),
    streams: new Map(),
    requestStream: noop,
    retryStream: noop,
  },
});

export const WithData = meta.story({
  ...desktopStory(),
  args: {
    selectedRunIds: bothRuns,
    streams: mockStreams,
    requestStream: noop,
    retryStream: noop,
  },
});

/** The x axis has one unit, distance or time. */
export const ByTime = meta.story({
  ...desktopStory(),
  args: {
    xMode: "time" as const,
    selectedRunIds: bothRuns,
    streams: mockStreams,
    requestStream: noop,
    retryStream: noop,
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("0 min")).toBeVisible();
    await expect(canvas.queryByText(/^\d+ km$/)).toBeNull();
  },
});

/**
 * A run's legend toggle hides its line. Recharts drops a hidden Line's path
 * from the SVG, so the curve count is the ground truth that the toggle really
 * removed the series.
 */
export const HideRun = meta.story({
  ...desktopStory(),
  args: {
    selectedRunIds: bothRuns,
    streams: mockStreams,
    requestStream: noop,
    retryStream: noop,
  },
  render: ({
    hiddenRuns: _hiddenRuns,
    onToggleHidden: _onToggleHidden,
    ...rest
  }) => <WithAppState {...rest} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const curveCount = () =>
      canvasElement.querySelectorAll("path.recharts-line-curve").length;
    // ResponsiveContainer needs a resize tick before the lines mount.
    await waitFor(() => expect(curveCount()).toBe(2));

    const runToggle = canvas.getByRole("button", {
      name: /Toggle Tempo Intervals/,
    });
    await userEvent.click(runToggle);
    await expect(runToggle).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(curveCount()).toBe(1));
  },
});

/**
 * Dark host theme (ljcl/strava-mcp#117): the overlay tooltip must render via the shared
 * themed Tooltip, not Recharts' default white box. Hover a line to verify.
 */
export const WithDataDark = meta.story({
  args: {
    selectedRunIds: bothRuns,
    streams: mockStreams,
    requestStream: noop,
    retryStream: noop,
  },
  ...desktop,
  globals: { ...desktop.globals, ...darkGlobals },
});

/** One run drawn, the other still loading: the chart stays up. */
export const Loading = meta.story({
  ...desktopStory(),
  args: {
    selectedRunIds: bothRuns,
    streams: partiallyLoadedStreams,
    requestStream: noop,
    retryStream: noop,
  },
});

/** Nothing drawn yet: skeleton instead of an empty axis frame. */
export const LoadingFirstRun = meta.story({
  ...desktopStory(),
  args: {
    selectedRunIds: bothRuns,
    streams: new Map(),
    requestStream: noop,
    retryStream: noop,
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByRole("status")).toBeInTheDocument();
    await expect(canvasElement.querySelector(".recharts-surface")).toBeNull();
  },
});

/**
 * Nothing drawn yet, and a run's fetch has sent progress (#55). The skeleton
 * shows that line, the same way the app's first load does.
 */
export const LoadingWithProgress = meta.story({
  ...desktopStory(),
  args: {
    selectedRunIds: bothRuns,
    streams: progressStreams,
    requestStream: noop,
    retryStream: noop,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("status")).toHaveTextContent(
      "Reading streams for Intervals 5x1k",
    );
  },
});

/**
 * A failed run used to vanish from the overlay, leaving the user with a
 * silently-incomplete comparison and a console.error (ljcl/strava-mcp#250). It now reports
 * the failure by name with a retry, while the runs that did load stay drawn.
 */
export const OneRunFailed = meta.story({
  ...desktopStory(),
  args: {
    selectedRunIds: bothRuns,
    streams: partiallyFailedStreams,
    requestStream: noop,
    retryStream: fn(),
  },
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll("path.recharts-line-curve").length,
      ).toBe(1),
    );
    await expect(
      canvas.getByText("Could not load stream data for Intervals 5x1k."),
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.retryStream).toHaveBeenCalledWith("i10013");
  },
});

/** Every selected run failed: the error replaces the chart entirely. */
export const AllRunsFailed = meta.story({
  ...desktopStory(),
  args: {
    selectedRunIds: bothRuns,
    streams: allFailedStreams,
    requestStream: noop,
    retryStream: fn(),
  },
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    await expect(canvasElement.querySelector(".recharts-surface")).toBeNull();
    await expect(
      canvas.getByText(
        "Could not load stream data for 2 of the selected runs.",
      ),
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.retryStream).toHaveBeenCalledTimes(2);
  },
});

/**
 * One selected run recorded no streams (#65). It is named in a note and left
 * out of the lines, the other run stays drawn, and there is no retry: a retry
 * cannot succeed, so the "Try again" an error would offer would be dead.
 */
export const RunWithoutStreams = meta.story({
  ...desktopStory(),
  args: {
    selectedRunIds: bothRuns,
    streams: oneRunWithoutStreams,
    requestStream: noop,
    retryStream: fn(),
  },
  play: async ({ canvas, canvasElement }) => {
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll("path.recharts-line-curve").length,
      ).toBe(1),
    );
    await expect(
      canvas.getByText("No recorded streams for Intervals 5x1k."),
    ).toBeVisible();
    // Only the run with streams is in the legend.
    await expect(
      canvas.queryByRole("button", { name: /Toggle Intervals 5x1k/ }),
    ).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: "Try again" }),
    ).toBeNull();
    await expect(canvas.queryByRole("alert")).toBeNull();
  },
});

/** The one chosen run has no streams: its name, and what to do. */
export const OnlyRunWithoutStreams = meta.story({
  ...desktopStory(),
  args: {
    selectedRunIds: new Set(["i10013"]),
    streams: allRunsWithoutStreams,
    requestStream: noop,
    retryStream: noop,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(
        "No recorded streams for Intervals 5x1k. Choose another run below.",
      ),
    ).toBeVisible();
  },
});

/** Every selected run is stream-less: an empty state, not bare axes. */
export const NoSelectedRunHasStreams = meta.story({
  ...desktopStory(),
  args: {
    selectedRunIds: bothRuns,
    streams: allRunsWithoutStreams,
    requestStream: noop,
    retryStream: fn(),
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(
      canvas.getByText(
        "None of the selected runs has recorded streams to compare.",
      ),
    ).toBeVisible();
    await expect(canvasElement.querySelector(".recharts-surface")).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: "Try again" }),
    ).toBeNull();
    await expect(canvas.queryByRole("alert")).toBeNull();
  },
});

/**
 * A run with a mid-run cadence/pace dropout: the line for that run breaks
 * across the gap instead of bridging it or dipping to a fake zero, while
 * the intact run keeps drawing normally.
 */
export const WithGaps = meta.story({
  ...desktopStory(),
  args: {
    selectedRunIds: bothRuns,
    streams: gappyStreams,
    requestStream: noop,
    retryStream: noop,
  },
  play: async ({ canvasElement }) => {
    // Both runs still draw one <path> each (recharts keeps one path per
    // <Line>, even with connectNulls off): the gap shows up as a second
    // "M" (moveto) command inside that path's `d`, splitting it into two
    // disjoint subpaths instead of bridging across the null samples or
    // flattening them to zero.
    await waitFor(async () => {
      const paths = canvasElement.querySelectorAll("path.recharts-line-curve");
      await expect(paths.length).toBe(2);
      const moveCommandCounts = Array.from(paths).map(
        (path) => (path.getAttribute("d")?.match(/M/g) ?? []).length,
      );
      await expect(Math.max(...moveCommandCounts)).toBeGreaterThan(1);
    });
  },
});

/**
 * Two selected runs are both named "Long Run". Each is labelled with its own
 * date (11 Jan, 25 Jan) so the legend, and the tooltip it shares a name
 * with, can tell them apart; a run with a unique name stays bare.
 */
export const DuplicateNames = meta.story({
  ...desktopStory(),
  args: {
    selectedRunIds: twoLongRuns,
    streams: duplicateNameStreams,
    requestStream: noop,
    retryStream: noop,
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll("path.recharts-line-curve").length,
      ).toBe(2),
    );
    await expect(
      canvas.getByRole("button", { name: "Toggle Long Run · 11 Jan 2026" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Toggle Long Run · 25 Jan 2026" }),
    ).toBeVisible();

    const surface = canvasElement.querySelector(".recharts-wrapper")!;
    const box = surface.getBoundingClientRect();
    await userEvent.pointer({
      target: surface,
      coords: {
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 3,
      },
    });
    await waitFor(async () => {
      const tooltip = canvasElement.querySelector(".recharts-tooltip-wrapper");
      await expect(tooltip).toHaveTextContent("Long Run · 11 Jan 2026");
      await expect(tooltip).toHaveTextContent("Long Run · 25 Jan 2026");
    });
  },
});

export const Mobile = meta.story({
  args: {
    selectedRunIds: bothRuns,
    streams: mockStreams,
    requestStream: noop,
    retryStream: noop,
    mode: "mobile",
  },
  ...mobileStory(),
});

export const DuplicateNamesMobile = meta.story({
  ...mobileStory(),
  args: { ...DuplicateNames.input.args, mode: "mobile" },
  play: DuplicateNames.input.play,
});
