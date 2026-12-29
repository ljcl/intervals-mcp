import { formatShortDate } from "@intervals-mcp/data";
import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import {
  asked,
  askingApp,
  desktopStory,
  fullscreenStory,
  mobileStory,
} from "@intervals-mcp/ui";
import { type StoryContext } from "storybook/internal/csf";
import { expect, waitFor } from "storybook/test";
import {
  dailyData,
  emptyData,
  notSyncedData,
  oldFeedData,
  sdnnNoSleepData,
  TODAY,
  weeklyData,
} from "./__fixtures__/wellness";
import { App } from "./App";

const meta = preview.meta({ component: App });

type Playing = Pick<StoryContext, "canvas" | "canvasElement">;

const charts = (canvasElement: HTMLElement) =>
  // ResponsiveContainer needs a resize tick before the charts mount.
  waitFor(() =>
    expect(canvasElement.querySelectorAll(".recharts-line-curve")).toHaveLength(
      3,
    ),
  );

/** Each measure against usual, with no tap, and three equal plots. */
const showsEachAgainstUsual = async ({ canvas, canvasElement }: Playing) => {
  await expect(canvas.getByText("1 Oct to 30 Oct 2026")).toBeVisible();
  await expect(canvas.getByText(dailyData.takeaway!.text)).toBeVisible();
  await charts(canvasElement);
  const headings = canvas.getAllByRole("heading", { level: 3 });
  await expect(headings.map((h) => h.textContent)).toEqual([
    "HRV (rMSSD)58.4 ms · above usualUsual 44.9 to 52.3 ms",
    "Resting HR50.0 bpm · within usualUsual 48.9 to 52.7 bpm",
    "Sleep7.1 h · no usual range yet19 of 60 days have a value, 30 needed",
  ]);
  for (const heading of headings) await expect(heading).toBeVisible();

  // Sleep has too few days for a band, but it has an average.
  await expect(
    canvasElement.querySelectorAll(".recharts-reference-area"),
  ).toHaveLength(2);
  const heights = [
    ...canvasElement.querySelectorAll(".recharts-cartesian-grid"),
  ].map((plot) => plot.getBoundingClientRect().height);
  await expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(2);

  // Above or below usual is not good or bad.
  const colors = [...headings, canvas.getByText(dailyData.takeaway!.text)]
    .flatMap((el) => [el, ...el.querySelectorAll("*")])
    .map((el) => getComputedStyle(el).color);
  const probe = document.createElement("span");
  canvasElement.append(probe);
  for (const token of ["success", "danger", "warning"]) {
    probe.style.color = `var(--color-text-${token})`;
    await expect(colors).not.toContain(getComputedStyle(probe).color);
  }
  probe.remove();
};

/**
 * 30 days with whole-day gaps on 7-8 and 19 Oct: three panels, one date axis,
 * the usual range shaded and the last 7 days' average as a thick line.
 */
export const Default = meta.story({
  args: { app: null, today: TODAY, data: dailyData },
  ...desktopStory(),
  play: showsEachAgainstUsual,
});

export const Mobile = meta.story({
  args: { app: null, today: TODAY, data: dailyData, mode: "mobile" },
  ...mobileStory(),
  play: showsEachAgainstUsual,
});

export const MobileDark = meta.story({
  args: { app: askingApp(), today: TODAY, data: dailyData, mode: "mobile" },
  ...mobileStory(),
  globals: { ...mobileStory().globals, ...darkGlobals },
});

/** Before the watch has synced, the card opens on yesterday and says so. */
export const TodayNotSynced = meta.story({
  args: { app: askingApp(), today: TODAY, data: notSyncedData, mode: "mobile" },
  ...mobileStory(),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const readout = () => canvasElement.querySelector("[data-values]")!;
    await expect(canvas.getByText("Today has not synced yet.")).toBeVisible();
    await expect(readout()).toHaveTextContent("29 Oct");
    await expect(readout()).toHaveTextContent("HRV 58.2 ms");
    await expect(readout()).not.toHaveTextContent(/no record/i);

    // The empty day is still there to choose.
    await userEvent.click(canvas.getByRole("button", { name: "Next day" }));
    await expect(readout()).toHaveTextContent("30 Oct");
    await expect(readout()).toHaveTextContent("No record");
  },
});

/** A feed with no takeaway: the same card without that line. */
export const OldFeed = meta.story({
  args: { app: null, today: TODAY, data: oldFeedData, mode: "mobile" },
  ...mobileStory(),
  play: async ({ canvas, canvasElement }) => {
    await charts(canvasElement);
    await expect(canvas.queryByText(/^Over the last 7 days/)).toBeNull();
    await expect(
      canvas.getByText("above usual", { exact: false }),
    ).toBeVisible();
  },
});

/** Past 90 days: weekly averages, one empty week as a gap. */
export const Weekly = meta.story({
  args: { app: null, data: weeklyData },
  ...desktopStory(),
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("11 May to 8 Nov 2026 · weekly averages"),
    ).toBeVisible();
    // Weekly points have no usual range, so nothing names one.
    await expect(canvas.queryByText(/usual/i)).toBeNull();
  },
});

export const WeeklyMobile = meta.story({
  args: { app: null, data: weeklyData, mode: "mobile" },
  ...mobileStory(),
});

/** An SDNN device with no sleep: the HRV panel names SDNN, no sleep panel. */
export const SdnnNoSleep = meta.story({
  args: { app: null, data: sdnnNoSleepData },
  ...desktopStory(),
  play: async ({ canvas }) => {
    await expect(canvas.getByText("HRV (SDNN)")).toBeVisible();
    await expect(canvas.queryByText("Sleep")).toBeNull();
  },
});

/** Records exist but carry none of the three: the empty state, no frame. */
export const Empty = meta.story({
  args: { app: null, data: emptyData },
  ...desktopStory(),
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
  args: { app: null, today: TODAY, data: dailyData },
  ...desktopStory(),
  globals: { ...desktopStory().globals, ...darkGlobals },
});

/** The chart takes the height that the rest of the card leaves (#625). */
export const Fullscreen = meta.story({
  ...fullscreenStory("portrait"),
  args: { app: null, today: TODAY, data: dailyData, mode: "mobile" },
});

export const FullscreenLandscape = meta.story({
  ...fullscreenStory("landscape"),
  args: { app: null, today: TODAY, data: dailyData, mode: "mobile" },
});

export const FullscreenPanel = meta.story({
  ...fullscreenStory("panel"),
  args: { app: null, today: TODAY, data: dailyData, mode: "mobile" },
});

/** The button asks about the marked day; the arrows and a press move it (#623). */
export const AskAboutDayMobile = meta.story({
  args: { app: askingApp(), data: dailyData, mode: "mobile" },
  ...mobileStory(),
  play: async ({ canvas, canvasElement, userEvent }) => {
    asked.length = 0;
    const button = (name: string | RegExp) =>
      canvas.getByRole("button", { name });
    const day = () => button(/^Ask Claude about/).ariaLabel;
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
  ...mobileStory(),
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
    await expect(canvas.getByText("6 of 7 days")).toBeVisible();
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
export const DayValuesMobile = meta.story({
  args: { app: null, today: TODAY, data: dailyData, mode: "mobile" },
  ...mobileStory(),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { points } = dailyData;
    const values = () =>
      canvasElement.querySelector("[data-values]")!.textContent!;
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
      await expect(values()).toContain(formatShortDate(points[0]!.date));
    });
    await expect(values()).toContain(`HRV ${points[0]!.hrv} ms`);
    await expect(values()).toContain(`Resting HR ${points[0]!.restingHr} bpm`);
    // The heading has the date, so the values do not repeat it.
    await expect(values().split(formatShortDate(points[0]!.date))).toHaveLength(
      2,
    );

    const gap = points.findIndex((p) => p.hrv == null && p.restingHr == null);
    for (let i = 0; i < gap; i++) {
      await userEvent.click(canvas.getByRole("button", { name: "Next day" }));
    }
    await expect(values()).toContain("No record");
    await expect(
      canvasElement.querySelector(".recharts-tooltip-wrapper"),
    ).toBeNull();
  },
});

/**
 * The first day keeps its mark. At this width its place on the axis is a
 * rounding error before the plot, where Recharts drops a line by default.
 */
export const FirstDayMarked = meta.story({
  ...desktopStory(),
  tags: ["!autodocs"],
  args: { app: null, today: TODAY, data: dailyData },
  render: (args) => (
    <div style={{ width: 536 }}>
      <App {...args} />
    </div>
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    await charts(canvasElement);
    const previous = canvas.getByRole("button", { name: "Previous day" });
    while (previous.getAttribute("aria-disabled") !== "true")
      await userEvent.click(previous);
    await expect(
      canvasElement.querySelectorAll(
        '.recharts-reference-line-line[stroke="var(--color-border-primary)"]',
      ),
    ).toHaveLength(3);
  },
});
