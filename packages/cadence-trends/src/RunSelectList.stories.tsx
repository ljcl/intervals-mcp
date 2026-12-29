import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { CardStack, desktopStory, mobileStory } from "@intervals-mcp/ui";
import { expect, fn, within } from "storybook/test";
import { feed, mockRuns } from "./__fixtures__/runs";
import { assignOverlayColors } from "./normalize";
import { RunSelectList } from "./RunSelectList";

const chosen = (...ids: string[]) => ({
  selectedRunIds: new Set(ids),
  colors: assignOverlayColors(ids),
});

const meta = preview.meta({
  component: RunSelectList,
  parameters: { cardPart: true },
  args: { runs: mockRuns, onToggleRun: fn(), ...chosen() },
  render: (args) => (
    <CardStack>
      <RunSelectList {...args} />
    </CardStack>
  ),
});

const rowNames = (group: HTMLElement) =>
  within(group)
    .getAllByRole("button")
    .map((row) => row.getAttribute("aria-label"));

/** The newest runs first, each with its date: two runs can share a name. */
export const Default = meta.story({
  ...desktopStory(),
  play: async ({ canvas, userEvent }) => {
    const group = canvas.getByRole("group", { name: /compare runs/i });
    await expect(rowNames(group)).toEqual([
      "Easy 6k, 9 Feb, 6.2 km, 5:30 /km, 174 spm",
      "Long Run, 8 Feb, 16.0 km, 5:30 /km, 172 spm",
      "Intervals 5x1k, 5 Feb, 10.5 km, 4:00 /km, 178 spm",
      "Easy 7k, 3 Feb, 7.0 km, 5:40 /km, 170 spm",
      "Tempo 8k, 31 Jan, 8.0 km, 4:30 /km, 176 spm",
    ]);

    await userEvent.click(
      canvas.getByRole("button", { name: "Show all 15 runs" }),
    );
    await expect(rowNames(group)).toHaveLength(15);
    await userEvent.click(canvas.getByRole("button", { name: "Show fewer" }));
    await expect(rowNames(group)).toHaveLength(5);
  },
});

/** An older chosen run is in the list too, after the newest ones. */
export const OlderRunSelected = meta.story({
  ...desktopStory(),
  args: chosen("i10013", "i10003"),
  play: async ({ canvas }) => {
    const group = canvas.getByRole("group", { name: /2 of 4 selected/ });
    await expect(rowNames(group)).toHaveLength(6);
    await expect(
      within(group).getByRole("button", { name: /Tempo Intervals/ }),
    ).toHaveAttribute("aria-pressed", "true");
  },
});

/**
 * The group is one Tab stop: the arrow keys move in it, and Enter adds the
 * focused run.
 */
export const KeyboardActivation = meta.story({
  ...desktopStory(),
  play: async ({ args, canvas, userEvent }) => {
    const rows = within(
      canvas.getByRole("group", { name: /compare runs/i }),
    ).getAllByRole("button");
    rows[0]!.focus();
    await expect(rows[0]).toHaveAttribute("aria-pressed", "false");

    await userEvent.keyboard("{ArrowDown}");
    await expect(rows[1]).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    await expect(args.onToggleRun).toHaveBeenCalledTimes(1);
    await expect(args.onToggleRun).toHaveBeenCalledWith("i10014");

    // The next stop is the button after the list, not the next row.
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: "Show all 15 runs" }),
    ).toHaveFocus();
  },
});

/** At the limit the other rows are disabled, so that it is visible. */
export const AtCap = meta.story({
  ...desktopStory(),
  args: chosen("i10015", "i10014", "i10013", "i10012"),
  play: async ({ canvas }) => {
    const group = canvas.getByRole("group", { name: /4 of 4 selected/ });
    // A chosen run stays enabled: it can be removed.
    await expect(
      within(group).getByRole("button", { name: /Intervals 5x1k/ }),
    ).toBeEnabled();
    await expect(
      within(group).getByRole("button", { name: /Tempo 8k/ }),
    ).toBeDisabled();
  },
});

/** A treadmill run has no distance or pace, and a long name is cut. */
export const MissingFacts = meta.story({
  ...mobileStory(),
  args: {
    ...chosen("i10031"),
    runs: feed.activities.filter((r) => ["i10030", "i10031"].includes(r.id)),
    mode: "mobile",
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: "Treadmill, 19 Feb, 169 spm" }),
    ).toBeVisible();
    await expect(canvas.queryByRole("button", { name: /Show/ })).toBeNull();
  },
});

const desktop = desktopStory();
export const Dark = meta.story({
  ...desktop,
  globals: { ...desktop.globals, ...darkGlobals },
  args: chosen("i10013", "i10003"),
});

export const Mobile = meta.story({
  ...mobileStory(),
  args: { ...chosen("i10014"), mode: "mobile" },
});
