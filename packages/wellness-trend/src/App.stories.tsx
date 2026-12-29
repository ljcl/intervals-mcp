import { formatShortDate } from "@intervals-mcp/data";
import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { fullscreenStory, MobileCardShell } from "@intervals-mcp/ui";
import { type useApp } from "@modelcontextprotocol/ext-apps/react";
import { expect, waitFor } from "storybook/test";
import {
  dailyData,
  emptyData,
  sdnnNoSleepData,
  weeklyData,
} from "./__fixtures__/wellness";
import { App } from "./App";

const meta = preview.meta({ component: App });

/** 30 days with whole-day gaps on 7-8 and 19 Oct: three panels, one date axis, with the usual range shaded. */
export const Default = meta.story({
  args: { app: null, data: dailyData },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText("Wellness trend")).toBeVisible();
    await expect(canvas.getByText("1 Oct to 30 Oct 2026")).toBeVisible();
    await expect(canvas.getByText("HRV (rMSSD), ms")).toBeVisible();
    // ResponsiveContainer needs a resize tick before the charts mount.
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll(".recharts-line-curve"),
      ).toHaveLength(3),
    );
    // HRV and resting HR shade a usual range; sleep has too few days for one.
    // The span is the caption: the SVG narration holds the same words.
    await expect(
      canvasElement.querySelectorAll(".recharts-reference-area"),
    ).toHaveLength(2);
    await expect(
      canvas.getByText(/above your usual range 44\.9 to 52\.3 ms/, {
        selector: "span",
      }),
    ).toBeVisible();
    await expect(
      canvas.getByText(/no usual range yet \(19 of 60 days/, {
        selector: "span",
      }),
    ).toBeVisible();
  },
});

export const Mobile = meta.story({
  args: { app: null, data: dailyData, mode: "mobile" },
  globals: {
    viewport: { value: "claudeIosCard" },
  },
  parameters: { layout: "fullscreen" },
  decorators: [
    (StoryFn) => (
      <MobileCardShell>
        <StoryFn />
      </MobileCardShell>
    ),
  ],
});

/** Past 90 days: weekly averages, one empty week as a gap. */
export const Weekly = meta.story({
  args: { app: null, data: weeklyData },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("11 May to 8 Nov 2026 · weekly averages"),
    ).toBeVisible();
  },
});

export const WeeklyMobile = meta.story({
  args: { app: null, data: weeklyData, mode: "mobile" },
  globals: {
    viewport: { value: "claudeIosCard" },
  },
  parameters: { layout: "fullscreen" },
  decorators: [
    (StoryFn) => (
      <MobileCardShell>
        <StoryFn />
      </MobileCardShell>
    ),
  ],
});

/** An SDNN device with no sleep: the HRV panel names SDNN, no sleep panel. */
export const SdnnNoSleep = meta.story({
  args: { app: null, data: sdnnNoSleepData },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("HRV (SDNN), ms")).toBeVisible();
    await expect(canvas.queryByText("Sleep, h")).toBeNull();
  },
});

/** Records exist but carry none of the three: the empty state, no frame. */
export const Empty = meta.story({
  args: { app: null, data: emptyData },
  play: async ({ canvas, canvasElement }) => {
    await expect(
      canvas.getByText(
        "No HRV, resting heart rate or sleep recorded in this range.",
      ),
    ).toBeVisible();
    await expect(canvasElement.querySelector(".recharts-wrapper")).toBeNull();
  },
});

export const Dark = meta.story({
  args: { app: null, data: dailyData },
  globals: darkGlobals,
});

/** The chart takes the height that the rest of the card leaves (#625). */
export const Fullscreen = meta.story({
  ...fullscreenStory("portrait"),
  args: { app: null, data: dailyData, mode: "mobile" },
});

export const FullscreenLandscape = meta.story({
  ...fullscreenStory("landscape"),
  args: { app: null, data: dailyData, mode: "mobile" },
});

export const FullscreenPanel = meta.story({
  ...fullscreenStory("panel"),
  args: { app: null, data: dailyData, mode: "mobile" },
});

/** What the asking host was sent; each story clears it. */
const asked: string[] = [];
/** A host that takes messages, or with `refuses`, one that turns them down. */
const askingApp = (refuses = false) =>
  ({
    getHostCapabilities: () => ({ message: {} }),
    sendMessage: async (params: { content: Array<{ text: string }> }) => {
      asked.push(params.content[0]!.text);
      return refuses ? { isError: true } : {};
    },
  }) as unknown as ReturnType<typeof useApp>["app"];

/** The button asks about the marked day; the arrows and a press move it (#623). */
export const AskAboutDayMobile = meta.story({
  args: { app: askingApp(), data: dailyData, mode: "mobile" },
  globals: { viewport: { value: "claudeIosCard" } },
  parameters: { layout: "fullscreen" },
  decorators: [
    (StoryFn) => (
      <MobileCardShell>
        <StoryFn />
      </MobileCardShell>
    ),
  ],
  play: async ({ canvas, canvasElement, userEvent }) => {
    asked.length = 0;
    const button = (name: string | RegExp) =>
      canvas.getByRole("button", { name });
    const day = () => button(/^Ask Claude about/).textContent;
    const last = day();
    await userEvent.click(button("Previous day"));
    await expect(day()).not.toBe(last);
    await userEvent.click(button("Next day"));
    await expect(day()).toBe(last);

    // A press at the plot's left edge chooses the first day.
    await waitFor(() =>
      expect(
        canvasElement.querySelector(".recharts-cartesian-grid"),
      ).not.toBeNull(),
    );
    const plot = canvasElement
      .querySelector(".recharts-cartesian-grid")!
      .getBoundingClientRect();
    await userEvent.pointer({
      keys: "[MouseLeft]",
      target: canvasElement.querySelector(".recharts-surface")!,
      coords: { clientX: plot.left + 1, clientY: plot.top + 20 },
    });
    await waitFor(() =>
      expect(day()).toBe(
        `Ask Claude about ${formatShortDate(dailyData.points[0]!.date)}`,
      ),
    );
    await expect(button("Previous day")).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await userEvent.click(button(/^Ask Claude about/));
    await expect(
      await canvas.findByText("Continue in the chat."),
    ).toBeVisible();
    await expect(asked).toHaveLength(1);
    await expect(asked[0]).toContain(dailyData.points[0]!.date);
  },
});

/** Weekly averages: the button and the arrows name a week. */
export const AskAboutWeekMobile = meta.story({
  args: { app: askingApp(), data: weeklyData, mode: "mobile" },
  globals: { viewport: { value: "claudeIosCard" } },
  parameters: { layout: "fullscreen" },
  decorators: [
    (StoryFn) => (
      <MobileCardShell>
        <StoryFn />
      </MobileCardShell>
    ),
  ],
  play: async ({ canvas, userEvent }) => {
    asked.length = 0;
    await expect(
      canvas.getByRole("button", { name: "Previous week" }),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: /^Ask Claude: week of/ }),
    );
    await waitFor(() => expect(asked[0]).toContain("in the week of"));
    // An average of few days must be seen as one.
    await expect(canvas.getByText(/^Week of .* \(\d days?\)$/)).toBeVisible();
  },
});

/** With the ask row, a fullscreen card on a phone still fits its three plots. */
export const FullscreenAsk = meta.story({
  ...fullscreenStory("portrait"),
  args: { app: askingApp(), data: dailyData, mode: "mobile" },
});

/** The same on its side, where the row must not push the plots off. */
export const FullscreenAskLandscape = meta.story({
  ...fullscreenStory("landscape"),
  args: { app: askingApp(), data: dailyData, mode: "mobile" },
});

/** The narrowest card: the week's date stays readable between the arrows. */
export const FullscreenAskPanel = meta.story({
  ...fullscreenStory("panel"),
  args: { app: askingApp(), data: weeklyData, mode: "mobile" },
  play: async ({ canvas }) => {
    const label = canvas
      .getByRole("button", { name: /^Ask Claude: week of/ })
      .querySelector("span")!;
    await expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
  },
});

/**
 * On a phone a press opens no tooltip over the panels: the row under them shows
 * every series on that day, and a gap says so (#623).
 */
export const DayValuesMobile = AskAboutDayMobile.extend({
  args: { app: null },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { points } = dailyData;
    const values = () =>
      canvasElement.querySelector("[data-values]")!.textContent;
    await waitFor(() =>
      expect(
        canvasElement.querySelector(".recharts-cartesian-grid"),
      ).not.toBeNull(),
    );
    await expect(canvas.queryByRole("button", { name: /^Ask/ })).toBeNull();

    // Again until it lands: the chart can still be taking its size.
    await waitFor(async () => {
      const plot = canvasElement
        .querySelector(".recharts-cartesian-grid")!
        .getBoundingClientRect();
      await userEvent.pointer({
        keys: "[MouseLeft]",
        target: canvasElement.querySelector(".recharts-surface")!,
        coords: { clientX: plot.left + 1, clientY: plot.top + 20 },
      });
      await expect(values()).toContain(
        formatShortDate(points[0]!.date, "full"),
      );
    });
    await expect(values()).toContain(`${points[0]!.hrv} ms HRV`);
    await expect(values()).toContain(`${points[0]!.restingHr} bpm Resting HR`);

    const gap = points.findIndex((p) => p.hrv == null && p.restingHr == null);
    for (let i = 0; i < gap; i++) {
      await userEvent.click(canvas.getByRole("button", { name: "Next day" }));
    }
    await expect(values()).toContain("No record  HRV");
    await expect(
      canvasElement.querySelector(".recharts-tooltip-wrapper"),
    ).toBeNull();
  },
});
