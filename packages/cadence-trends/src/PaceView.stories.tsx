import { formatPace, formatShortDate } from "@intervals-mcp/data";
import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { CardStack, desktopStory, mobileStory } from "@intervals-mcp/ui";
import { expect, waitFor, within } from "storybook/test";
import { feed, oldFeed, oneRunFeed, steepFitFeed } from "./__fixtures__/runs";
import { PaceView } from "./PaceView";

const meta = preview.meta({
  component: PaceView,
  parameters: { cardPart: true },
  args: { data: feed },
  render: (args) => (
    <CardStack>
      <PaceView {...args} />
    </CardStack>
  ),
});

const runMarks = (root: HTMLElement) => [
  ...root.querySelectorAll<SVGPathElement>(
    ".recharts-scatter path.recharts-symbols",
  ),
];

const rowTexts = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((row) => row.textContent);

/**
 * The slope in words, a dot or a ring for each run with a pace, and a row for
 * each zone that holds one, slowest first.
 */
export const Default = meta.story({
  ...desktopStory(),
  play: async ({ canvas, canvasElement }) => {
    await expect(
      canvas.getByText(
        /^Cadence rises [\d.]+ spm for each 1:00 \/km faster\.$/,
      ),
    ).toBeVisible();
    const paced = feed.activities.filter((r) => r.averagePace !== null);
    await waitFor(() =>
      expect(runMarks(canvasElement)).toHaveLength(paced.length),
    );
    // Seven runs are from before the last three weeks.
    await expect(
      runMarks(canvasElement).filter(
        (mark) => mark.getAttribute("fill") !== "var(--chart-cadence)",
      ),
    ).toHaveLength(7);

    await expect(
      rowTexts(canvas.getByRole("list", { name: "Cadence by pace zone" })),
    ).toEqual([
      "Z26:14-5:31 /km168 spm on average, 164-171 spm, 6 runs",
      "Z35:31-5:08 /km169 spm on average, 166-174 spm, 5 runs",
      "Z5b4:40-4:20 /km174 spm on average, 172-176 spm, 3 runs",
      "Z5cfaster than 4:20 /km177 spm on average, 176-178 spm, 2 runs",
    ]);
    await expect(
      canvas.getByText(
        "No runs in Z1, Z4 and Z5a. Left out: 2 runs with no cadence, 1 run under 1 km, 1 run with no pace.",
      ),
    ).toBeVisible();
    await expect(canvas.getByText("your Run pace zones")).toBeVisible();
  },
});

/** Each dot names its own run. */
export const HoverNamesRun = meta.story({
  ...desktopStory(),
  play: async ({ canvasElement, userEvent }) => {
    const paced = feed.activities.filter((r) => r.averagePace !== null);
    await waitFor(() =>
      expect(runMarks(canvasElement)).toHaveLength(paced.length),
    );
    // No other run is at the place of these two.
    for (const id of ["i10031", "i10011"]) {
      const at = paced.findIndex((r) => r.id === id);
      await userEvent.hover(runMarks(canvasElement)[at]!);
      const tooltip = canvasElement.querySelector(".recharts-tooltip-wrapper");
      await waitFor(() => expect(tooltip).toHaveTextContent(paced[at]!.name));
      await expect(tooltip).toHaveTextContent(
        formatShortDate(paced[at]!.date, "full"),
      );
      await expect(tooltip).toHaveTextContent(
        `${formatPace(paced[at]!.averagePace!)} /km`,
      );
    }
  },
});

/** An older feed has no zones: the fixed ones, also slowest first. */
export const FixedZones = meta.story({
  ...desktopStory(),
  args: { data: oldFeed },
  play: async ({ canvas }) => {
    const rows = rowTexts(
      canvas.getByRole("list", { name: "Cadence by pace zone" }),
    );
    await expect(rows.map((row) => row?.match(/^[A-Z][a-z]+/)?.[0])).toEqual([
      "Easyslower",
      "Moderate",
      "Tempo",
    ]);
    await expect(canvas.getByText("fixed zones")).toBeVisible();
    await expect(canvas.getByText("No runs in Threshold.")).toBeVisible();
  },
});

/** One run has a place on the chart and no line, and the card says why. */
export const OneRun = meta.story({
  ...desktopStory(),
  args: { data: oneRunFeed },
  play: async ({ canvas, canvasElement }) => {
    await expect(
      canvas.getByText(
        "There is no line yet: it needs two runs at different paces.",
      ),
    ).toBeVisible();
    await waitFor(() => expect(runMarks(canvasElement)).toHaveLength(1));
    await expect(
      canvasElement.querySelector(".recharts-reference-line"),
    ).toBeNull();
  },
});

/** The line is drawn whole, also where it ends above the highest run. */
export const LineAboveEveryRun = meta.story({
  ...desktopStory(),
  args: { data: steepFitFeed },
  play: async ({ canvas, canvasElement }) => {
    await waitFor(() =>
      expect(runMarks(canvasElement)).toHaveLength(
        steepFitFeed.activities.length,
      ),
    );
    await expect(canvas.getByText("Trend")).toBeVisible();
    const line = canvasElement.querySelector(".recharts-reference-line-line");
    await expect(line).not.toBeNull();
    const plot = canvasElement.querySelector(".recharts-cartesian-grid")!;
    const { top, bottom } = line!.getBoundingClientRect();
    await expect(top).toBeGreaterThanOrEqual(plot.getBoundingClientRect().top);
    await expect(bottom).toBeLessThanOrEqual(
      plot.getBoundingClientRect().bottom,
    );
  },
});

/** Every run was on a treadmill with no speed. */
export const NoPace = meta.story({
  ...desktopStory(),
  args: {
    data: {
      ...feed,
      activities: feed.activities.filter((r) => r.averagePace === null),
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(/^No run in this window has a pace/),
    ).toBeVisible();
  },
});

const desktop = desktopStory();
export const Dark = meta.story({
  ...desktop,
  globals: { ...desktop.globals, ...darkGlobals },
});

export const Mobile = meta.story({
  ...mobileStory(),
  args: { mode: "mobile" },
});

export const FixedZonesMobile = meta.story({
  ...mobileStory(),
  args: {
    data: { ...oldFeed, paceZoneSource: "default" as const },
    mode: "mobile",
  },
});
