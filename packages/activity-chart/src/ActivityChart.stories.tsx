import { formatTime } from "@intervals-mcp/data";
import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import {
  desktopStory,
  fullscreenStory,
  type ModelContextApp,
  mobileStory,
  ViewToolRegistry,
  type ViewToolResult,
} from "@intervals-mcp/ui";
import { type ComponentProps, useState } from "react";
import { expect, fireEvent, waitFor } from "storybook/test";
import { dynamicsRun } from "./__fixtures__/dynamics-run";
import { gappyRun } from "./__fixtures__/gappy-run";
import { hrDropoutRun } from "./__fixtures__/hr-dropout-run";
import {
  manualEntry,
  manualRun,
  timeOnlyRecording,
} from "./__fixtures__/manual-entry";
import { poolSwim } from "./__fixtures__/pool-swim";
import { tempoRun } from "./__fixtures__/tempo-run";
import { ActivityChart } from "./ActivityChart";
import { extractMeta, toChartData, toLapData } from "./normalize";
import { type ActivityStreamData } from "./types";

const meta = preview.meta({ component: ActivityChart });

const argsOf = (run: ActivityStreamData) => ({
  data: toChartData(run),
  meta: extractMeta(run),
  laps: toLapData(run),
  splits: run.splits,
});

const descText = (canvasElement: HTMLElement) =>
  canvasElement.querySelector("desc")?.textContent ?? "";

/** The names of the panels on screen, from top to bottom. */
const panelNames = (canvasElement: HTMLElement) =>
  [...canvasElement.querySelectorAll("section h3 > span:first-child")].map(
    (name) => name.textContent,
  );

/** Every plot has two labels or more, and none is on top of another. */
async function expectReadableYAxes(canvasElement: HTMLElement) {
  await waitFor(async () => {
    const axes = [
      ...canvasElement.querySelectorAll("section .recharts-yAxis-tick-labels"),
    ];
    await expect(axes.length).toBeGreaterThan(0);
    for (const axis of axes) {
      const boxes = [...axis.querySelectorAll("text")]
        .map((label) => label.getBoundingClientRect())
        .sort((a, b) => a.top - b.top);
      await expect(boxes.length).toBeGreaterThan(1);
      for (const [i, box] of boxes.entries())
        if (i > 0)
          await expect(box.top).toBeGreaterThanOrEqual(
            boxes[i - 1]!.bottom - 1,
          );
    }
  });
}

/** Plots, one per panel; the strip with the zoom handles is not one. */
const plots = (canvasElement: HTMLElement) => [
  ...canvasElement.querySelectorAll(".recharts-cartesian-grid"),
];

/**
 * The default view: which run, how it went, and a plot for each metric with
 * its own unit. The plots line up, and the laps run through all of them.
 */
export const TempoRun = meta.story({
  ...desktopStory(),
  args: argsOf(tempoRun),
  play: async ({ canvas, canvasElement }) => {
    await waitFor(() => expect(plots(canvasElement)).toHaveLength(3));
    await expect(canvas.getByText("Run · 10 Jul 2026")).toBeVisible();
    for (const label of ["Distance", "Moving time", "Avg pace", "Avg HR"])
      await expect(canvas.getByText(label)).toBeVisible();
    await expect(canvas.getByText(tempoRun.splits!.verdict!)).toBeVisible();
    await expect(panelNames(canvasElement)).toEqual([
      "Pace",
      "Heart rate",
      "Elevation",
    ]);
    const boxes = plots(canvasElement).map((el) => el.getBoundingClientRect());
    for (const box of boxes) {
      await expect(Math.abs(box.left - boxes[0]!.left)).toBeLessThan(1);
      await expect(Math.abs(box.right - boxes[0]!.right)).toBeLessThan(1);
    }
    const paceTicks = canvasElement
      .querySelector("section")!
      .querySelectorAll(".recharts-yAxis-tick-labels text");
    await expect(paceTicks.length).toBeGreaterThan(1);
    for (const tick of paceTicks)
      await expect(tick.textContent).toMatch(/^\d+:\d{2}$/);
  },
});

export const PoolSwim = meta.story({
  ...desktopStory(),
  args: argsOf(poolSwim),
});

export const DarkTempoRun = meta.story({
  ...desktopStory(),
  globals: { ...desktopStory().globals, ...darkGlobals },
  args: argsOf(tempoRun),
});

/** A feed from before `summary`: the type alone, and no empty stats. */
export const OlderFeed = meta.story({
  ...mobileStory(),
  args: {
    ...argsOf({ ...tempoRun, summary: undefined, splits: undefined }),
    mode: "mobile",
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText("Run")).toBeVisible();
    await expect(canvasElement.querySelector("dl")).toBeNull();
    await waitFor(() => expect(plots(canvasElement)).toHaveLength(3));
  },
});

/**
 * Each metric has a panel of its own, which its toggle opens and closes. The
 * narration follows, so it proves that the line left the chart (#164).
 */
export const MetricTogglesOpenPanels = meta.story({
  ...desktopStory(),
  args: argsOf(tempoRun),
  play: async ({ canvas, canvasElement, userEvent }) => {
    await waitFor(() =>
      expect(descText(canvasElement)).toContain("Heart rate ranges"),
    );
    await userEvent.click(canvas.getByText("Choose metrics"));
    const heartRate = await canvas.findByRole("button", {
      name: "Toggle Heart rate",
    });
    await expect(heartRate).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(heartRate);

    await expect(heartRate).toHaveAttribute("aria-pressed", "false");
    await waitFor(() =>
      expect(panelNames(canvasElement)).toEqual(["Pace", "Elevation"]),
    );
    await expect(descText(canvasElement)).not.toContain("Heart rate ranges");
    await expect(descText(canvasElement)).toContain("Pace ranges");

    await userEvent.click(
      await canvas.findByRole("button", { name: "Toggle Cadence" }),
    );
    await waitFor(() =>
      expect(panelNames(canvasElement)).toEqual([
        "Pace",
        "Cadence",
        "Elevation",
      ]),
    );

    // One press opens all that was recorded, whatever the presets are.
    await userEvent.click(canvas.getByRole("button", { name: "All metrics" }));
    await waitFor(() => expect(plots(canvasElement)).toHaveLength(6));
  },
});

/** With every panel closed, the card says so and keeps the toggles. */
export const NoPanelChosen = meta.story({
  ...desktopStory(),
  args: argsOf(tempoRun),
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByText("Choose metrics"));
    for (const name of ["Pace", "Heart rate", "Elevation"])
      await userEvent.click(
        await canvas.findByRole("button", { name: `Toggle ${name}` }),
      );
    await expect(
      canvas.getByText("Choose a metric below to draw it."),
    ).toBeVisible();
    await expect(plots(canvasElement)).toHaveLength(0);
  },
});

/**
 * The toggles from the keyboard: Space opens a panel, and the focus stays on
 * its toggle, so that the next press closes it again.
 */
export const MetricTogglesByKeyboard = meta.story({
  ...desktopStory(),
  args: argsOf(tempoRun),
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByText("Choose metrics"));
    const cadence = await canvas.findByRole("button", {
      name: "Toggle Cadence",
    });
    cadence.focus();
    await userEvent.keyboard(" ");
    await waitFor(() => expect(panelNames(canvasElement)).toContain("Cadence"));
    await expect(cadence).toHaveFocus();
    await userEvent.keyboard(" ");
    await waitFor(() =>
      expect(panelNames(canvasElement)).not.toContain("Cadence"),
    );
  },
});

/** The row above the chart, which says what is on screen. */
const windowRow = (canvas: { getByTestId: (id: string) => HTMLElement }) =>
  canvas.getByTestId("chart-window");

/** One cursor for all panels: the arrow keys step it through the samples. */
export const CursorByKeyboard = meta.story({
  ...desktopStory(),
  args: argsOf(tempoRun),
  play: async ({ canvas, canvasElement, userEvent }) => {
    await waitFor(() => expect(plots(canvasElement)).toHaveLength(3));
    const row = windowRow(canvas);
    const height = row.parentElement!.getBoundingClientRect().height;
    await expect(row).toHaveTextContent("Whole run");

    const cursor = canvas.getByRole("slider", { name: "Point on the chart" });
    cursor.focus();
    await userEvent.keyboard("{Home}{PageUp}{ArrowRight}{ArrowLeft}");
    await expect(row).toHaveTextContent(
      /^Whole run · \d+\.\d\d km · \d\d:\d\d$/,
    );
    await expect(row.parentElement!.getBoundingClientRect().height).toBe(
      height,
    );
    // Every panel gives its value there, and a screen reader hears them all.
    const [pace, heartRate, altitude] = canvasElement.querySelectorAll("h3");
    await expect(pace).toHaveTextContent(/\d:\d\d \/km$/);
    await expect(heartRate).toHaveTextContent(/\d bpm$/);
    await expect(altitude).toHaveTextContent(/\d m$/);
    await expect(cursor).toHaveAttribute(
      "aria-valuetext",
      expect.stringMatching(
        /km · .*, Pace .* \/km, Heart rate \d+ bpm, Elevation/,
      ),
    );
  },
});

/**
 * A finger's point stays after the touch, so its values can be read. A second
 * tap there, a tap beside the chart, Escape or another window takes it away.
 */
export const TouchedPointMobile = meta.story({
  ...mobileStory(),
  args: { ...argsOf(tempoRun), mode: "mobile" },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await waitFor(() => expect(plots(canvasElement)).toHaveLength(3));
    const cursor = canvas.getByRole("slider", { name: "Point on the chart" });
    const box = cursor.getBoundingClientRect();
    const at = (x: number, y = 40) => ({
      pointerType: "touch",
      clientX: box.left + box.width / 2 + x,
      clientY: box.top + y,
    });
    const tap = async (x = 0) => {
      await fireEvent.pointerDown(cursor, at(x));
      await fireEvent.pointerUp(cursor, at(x));
      await fireEvent.pointerLeave(cursor, at(x));
    };
    const row = windowRow(canvas);
    const chosen = () => expect(row).toHaveTextContent(/km · \d\d:\d\d$/);
    const cleared = () =>
      expect(row).toHaveTextContent("touch the chart for values");

    await tap();
    await chosen();
    await expect(canvasElement.querySelector("h3")).toHaveTextContent(/\/km$/);
    await tap(5);
    await cleared();

    await tap();
    await chosen();
    await fireEvent.pointerDown(canvas.getByText("Tempo 3-2-1"));
    await cleared();

    await tap();
    await chosen();
    cursor.focus();
    await userEvent.keyboard("{Escape}");
    await cleared();

    // A scroll of the chat starts on the chart, and the browser takes it over.
    await fireEvent.pointerDown(cursor, at(0));
    await fireEvent.pointerMove(cursor, at(2, 70));
    await fireEvent.pointerCancel(cursor, at(2, 70));
    await cleared();

    // A sideways drag moves the point.
    await fireEvent.pointerDown(cursor, at(0));
    await fireEvent.pointerMove(cursor, at(40, 45));
    await fireEvent.pointerUp(cursor, at(40, 45));
    await chosen();

    // A zoom has its own text in the row.
    canvasElement
      .querySelector<HTMLElement>(".recharts-brush-traveller")!
      .focus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    await waitFor(() => expect(row).toHaveTextContent(/^00:20–\d\d:\d\d$/));
  },
});

// The tempo streams re-typed as a ride: speed in km/h, not pace.
const tempoRide = {
  ...tempoRun,
  activityType: "Ride",
  name: "Hilly ride",
  splits: undefined,
};

export const CyclingRide = meta.story({
  ...desktopStory(),
  args: argsOf(tempoRide),
  play: async ({ canvas, canvasElement }) => {
    await waitFor(() =>
      expect(panelNames(canvasElement)).toEqual([
        "Power",
        "Heart rate",
        "Elevation",
      ]),
    );
    await expect(canvas.getByText("Avg speed")).toBeVisible();
  },
});

export const DarkPoolSwim = meta.story({
  ...desktopStory(),
  globals: { ...desktopStory().globals, ...darkGlobals },
  args: argsOf(poolSwim),
});

/**
 * Synthetic run with deliberate gaps in
 * heartrate, velocity (pace), cadence, and altitude. The lines must break
 * at each gap instead of drawing a fabricated zero, spike, or interpolated
 * value, and the Recovery band (null distance) must still shade correctly.
 */
export const GappyRun = meta.story({
  ...desktopStory(),
  args: argsOf(gappyRun),
});

export const GappyRunMobile = meta.story({
  args: {
    ...argsOf(gappyRun),
    mode: "mobile",
  },
  ...mobileStory(),
  play: async ({ canvasElement }) => {
    await expectReadableYAxes(canvasElement);
  },
});

/** The tempo run with a stop of 15 min at 25:00, where the watch was paused. */
const pausedRun: ActivityStreamData = {
  ...tempoRun,
  name: "Run with a coffee stop",
  streams: {
    ...tempoRun.streams,
    time: tempoRun.streams.time!.map((t) => (t > 1500 ? t + 900 : t)),
  },
};

/** Nothing was recorded in a pause, so no line goes through it. */
export const PausedRun = meta.story({
  ...desktopStory(),
  args: argsOf(pausedRun),
  play: async ({ canvasElement }) => {
    const parts = (metric: string) =>
      canvasElement
        .querySelector(`path[class*="-curve"][stroke="var(--chart-${metric})"]`)
        ?.getAttribute("d")
        ?.match(/M/g)?.length;
    await waitFor(() => expect(parts("pace")).toBe(2));
    // The sensor dropout of this run is a break too.
    await expect(parts("heartrate")).toBe(3);
    await expect(parts("altitude")).toBe(2);
  },
});

/**
 * A real heart-rate dropout (#46): intervals.icu sends 0 bpm while the sensor
 * has lost contact, and the server now sends those samples as null. The
 * heart-rate line breaks into two subpaths around the dropout, where it once
 * dived to 0, and the narrated range starts at a real reading, not at 0.
 */
async function expectHeartRateGap(canvasElement: HTMLElement) {
  const heartRatePath = () =>
    canvasElement.querySelector(
      'path.recharts-line-curve[stroke="var(--chart-heartrate)"]',
    );
  // ResponsiveContainer needs a resize tick before the chart mounts.
  await waitFor(() => expect(heartRatePath()).not.toBeNull());
  const moveCommands = heartRatePath()?.getAttribute("d")?.match(/M/g) ?? [];
  await expect(moveCommands).toHaveLength(2);

  const descText = canvasElement.querySelector("desc")?.textContent ?? "";
  await expect(descText).toContain("Heart rate ranges from");
  await expect(descText).not.toContain("Heart rate ranges from 0 ");
}

export const HeartRateDropout = meta.story({
  ...desktopStory(),
  args: argsOf(hrDropoutRun),
  play: async ({ canvasElement }) => {
    await expectHeartRateGap(canvasElement);
  },
});

export const HeartRateDropoutMobile = meta.story({
  args: {
    ...argsOf(hrDropoutRun),
    mode: "mobile",
  },
  ...mobileStory(),
  play: async ({ canvasElement }) => {
    await expectHeartRateGap(canvasElement);
  },
});

export const MobileRun = meta.story({
  args: {
    ...argsOf(tempoRun),
    mode: "mobile",
  },
  ...mobileStory(),
  play: async ({ canvasElement }) => {
    await expectReadableYAxes(canvasElement);
  },
});

export const MobileRunDark = meta.story({
  ...mobileStory(),
  globals: { ...mobileStory().globals, ...darkGlobals },
  args: { ...argsOf(tempoRun), mode: "mobile" },
});

export const MobileSwim = meta.story({
  args: {
    ...argsOf(poolSwim),
    mode: "mobile",
  },
  ...mobileStory(),
  play: async ({ canvasElement }) => {
    await expectReadableYAxes(canvasElement);
  },
});

/**
 * A session of many short reps: a name is drawn only where it has the room,
 * so that no two run together.
 */
const denseLaps = Array.from({ length: 16 }, (_, i) => {
  const start = i * 195;
  return {
    name: i % 2 === 0 ? `Rep ${i / 2 + 1}` : "Recovery",
    startTime: start,
    endTime: start + 195,
    startDistance: 0,
    endDistance: 0,
    distance: 0,
    isRest: i % 2 === 1,
  };
});

export const DenseIntervalLabels = meta.story({
  args: {
    data: toChartData(tempoRun),
    meta: extractMeta(tempoRun),
    laps: denseLaps,
    mode: "mobile",
  },
  ...mobileStory(),
  play: async ({ canvas, canvasElement }) => {
    await waitFor(() => expect(plots(canvasElement)).toHaveLength(3));
    const drawn = canvas
      .getAllByText(/^(Rep \d|Recovery)$/)
      .map((el) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        return text.getBoundingClientRect();
      })
      .sort((a, b) => a.left - b.left);
    await expect(drawn.length).toBeGreaterThan(1);
    await expect(drawn.length).toBeLessThan(denseLaps.length);
    for (const [i, box] of drawn.entries())
      if (i > 0) await expect(box.left).toBeGreaterThan(drawn[i - 1]!.right);
  },
});

/**
 * A manual entry has no streams at all. The server sends the degraded payload
 * (`noStreams: true`, empty `time`) instead of an error, so the card keeps its
 * title and says so, with no retry: a retry cannot succeed (#65). Before, it
 * rendered bare axes with an empty legend and an empty preset selector, which
 * read as a broken app rather than "nothing to chart" (ljcl/strava-mcp#248).
 */
export const NoStreams = meta.story({
  ...desktopStory(),
  args: argsOf(manualEntry),
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText("Evening Strength Session")).toBeVisible();
    await expect(
      canvas.getByText(
        "This activity has no recorded streams, so there is nothing to chart.",
      ),
    ).toBeVisible();
    // No axis frame, and none of the controls that imply plottable series.
    await expect(canvasElement.querySelector(".recharts-surface")).toBeNull();
    await expect(canvas.queryByRole("radio", { name: "Form" })).toBeNull();
    // The ErrorState's retry control is what a dead retry looked like.
    await expect(
      canvas.queryByRole("button", { name: "Try again" }),
    ).toBeNull();
    await expect(canvas.queryByRole("alert")).toBeNull();
  },
});

/**
 * The harder case: a time stream exists, so the payload parses into chart
 * points, but no metric was recorded. `data.length` alone would let this
 * through — the empty guard has to test the metric set too.
 */
export const TimeStreamOnly = meta.story({
  ...desktopStory(),
  args: argsOf(timeOnlyRecording),
  play: async ({ canvas, canvasElement }) => {
    await expect(toChartData(timeOnlyRecording).length).toBeGreaterThan(0);
    await expect(canvas.getByText("Treadmill Shakeout")).toBeVisible();
    await expect(canvasElement.querySelector(".recharts-surface")).toBeNull();
  },
});

export const MobileNoStreams = meta.story({
  args: {
    ...argsOf(manualRun),
    mode: "mobile",
  },
  ...mobileStory(),
  play: async ({ canvas }) => {
    // It still says which run it was, and how far.
    await expect(canvas.getByText("Run · 11 Jul 2026")).toBeVisible();
    await expect(canvas.getByText("Distance")).toBeVisible();
    await expect(canvas.queryByText("Avg HR")).toBeNull();
    await expect(
      canvas.getByText(
        "This activity has no recorded streams, so there is nothing to chart.",
      ),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Try again" }),
    ).toBeNull();
  },
});

/**
 * The strip with the zoom handles (#35). The window is one state for all
 * panels: it survives another preset and Smooth, has a name on screen, and has a
 * way back.
 */
export const BrushZoom = meta.story({
  ...desktopStory(),
  args: argsOf(tempoRun),
  play: async ({ canvas, canvasElement, userEvent }) => {
    // ResponsiveContainer needs a resize tick before the chart mounts.
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll(".recharts-brush-traveller"),
      ).toHaveLength(2),
    );
    // The shape of the run is in the strip, so a part of it can be found.
    await expect(
      canvasElement.querySelector(".recharts-brush .recharts-area-curve"),
    ).not.toBeNull();

    const row = windowRow(canvas);
    canvasElement
      .querySelector<HTMLElement>(".recharts-brush-traveller")!
      .focus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}{ArrowRight}");
    await waitFor(() => expect(row).toHaveTextContent(/^00:30–\d\d:\d\d$/));

    const zoomed = row.textContent;
    await userEvent.click(canvas.getByRole("radio", { name: "Form" }));
    await expect(row).toHaveTextContent(zoomed!);

    // The handles stay with the window, so the next key moves one step.
    const end = canvasElement.querySelectorAll<HTMLElement>(
      ".recharts-brush-traveller",
    )[1]!;
    end.focus();
    await userEvent.keyboard("{ArrowLeft>30/}");
    const right = () => end.getBoundingClientRect().right;
    const before = right();
    const window = row.textContent;
    await expect(window).not.toBe(zoomed);
    await userEvent.click(canvas.getByRole("button", { name: "Smooth" }));
    await waitFor(() =>
      expect(descText(canvasElement)).toContain("Values are smoothed."),
    );
    await expect(row).toHaveTextContent(window!);
    await expect(Math.abs(right() - before)).toBeLessThan(1);

    await userEvent.click(canvas.getByRole("button", { name: "Show all" }));
    await expect(row).toHaveTextContent("Whole run");
    await expect(canvas.queryByRole("button", { name: "Show all" })).toBeNull();
    // The button is gone, so the focus moves to the chart it changed.
    await expect(
      canvas.getByRole("slider", { name: "Point on the chart" }),
    ).toHaveFocus();
    // The handles go back too.
    await waitFor(() => {
      const strip = canvasElement
        .querySelector(".recharts-brush > rect")!
        .getBoundingClientRect();
      const [from, to] = [
        ...canvasElement.querySelectorAll(".recharts-brush-traveller rect"),
      ].map((handle) => handle.getBoundingClientRect());
      return Promise.all([
        expect(Math.abs(from!.left - strip.left)).toBeLessThan(2),
        expect(Math.abs(to!.right - strip.right)).toBeLessThan(2),
      ]);
    });
  },
});

/**
 * The "Form" preset: pace, cadence and the four running dynamics, one plot
 * each, so that no two scales share an axis. The narration gives averages for
 * the dynamics. An activity without them offers no toggle for them.
 */
export const RunningDynamicsForm = meta.story({
  ...desktopStory(),
  args: argsOf(dynamicsRun),
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole("radio", { name: "Form" }));
    await waitFor(() =>
      expect(descText(canvasElement)).toContain("Ground contact time averages"),
    );
    await expect(descText(canvasElement)).toContain(
      "Vertical oscillation averages",
    );
    await expect(descText(canvasElement)).toContain("Vertical ratio averages");
    await expect(descText(canvasElement)).toContain("Step length averages");
    await expect(panelNames(canvasElement)).toEqual([
      "Pace",
      "Cadence",
      "Ground contact time",
      "Vertical oscillation",
      "Vertical ratio",
      "Step length",
    ]);
    // One axis of its own for each.
    await expect(
      canvasElement.querySelectorAll("section .recharts-yAxis"),
    ).toHaveLength(6);

    await userEvent.click(canvas.getByText("Choose metrics"));
    for (const name of [
      "Ground contact time",
      "Vertical oscillation",
      "Vertical ratio",
      "Step length",
    ])
      await expect(
        await canvas.findByRole("button", { name: `Toggle ${name}` }),
      ).toBeVisible();
  },
});

const phone = mobileStory();
export const RunningDynamicsFormMobile = meta.story({
  ...phone,
  parameters: {
    ...phone.parameters,
    tallCard: "six panels, which the athlete opened with a pill",
  },
  args: { ...argsOf(dynamicsRun), mode: "mobile" },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole("radio", { name: "Form" }));
    await waitFor(() =>
      expect(descText(canvasElement)).toContain("Ground contact time averages"),
    );
    await expect(plots(canvasElement)).toHaveLength(6);

    // Nine toggles wrap onto more rows and do not pass the edge of the card.
    await userEvent.click(canvas.getByText("Choose metrics"));
    const toggles = (
      await canvas.findByRole("button", {
        name: "Toggle Ground contact time",
      })
    ).closest('[role="group"]');
    await expect(toggles).not.toBeNull();
    await expect(toggles!.scrollWidth).toBeLessThanOrEqual(
      toggles!.clientWidth + 1,
    );
  },
});

/** Grade has a panel of its own, also on a phone. */
export const TerrainMobile = meta.story({
  ...mobileStory(),
  args: { ...argsOf(tempoRun), mode: "mobile" },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole("radio", { name: "Terrain" }));
    await waitFor(() =>
      expect(panelNames(canvasElement)).toEqual(["Pace", "Grade", "Elevation"]),
    );
    await expect(descText(canvasElement)).toContain("Grade ranges");
    await expectReadableYAxes(canvasElement);
  },
});

/**
 * #267: a card that mounts on desktop and then narrows to mobile is smoothed,
 * since the Smooth toggle it could have used is hidden there.
 */
function NarrowsAfterMount(props: ComponentProps<typeof ActivityChart>) {
  const [mode, setMode] = useState(props.mode);
  return (
    <>
      <ActivityChart {...props} mode={mode} />
      <button type="button" onClick={() => setMode("mobile")}>
        Narrow to mobile
      </button>
    </>
  );
}

export const SmoothedAfterNarrowingToMobile = meta.story({
  ...desktopStory(),
  args: argsOf(tempoRun),
  render: (args) => <NarrowsAfterMount {...args} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    await waitFor(() =>
      expect(descText(canvasElement)).toContain("Pace ranges"),
    );
    await expect(descText(canvasElement)).not.toContain("Values are smoothed.");

    await userEvent.click(
      canvas.getByRole("button", { name: "Narrow to mobile" }),
    );

    await waitFor(() =>
      expect(descText(canvasElement)).toContain("Values are smoothed."),
    );
  },
});

/**
 * `set-brush-window` driven the way the host drives it: through a real
 * `ViewToolRegistry`, with a stub app that records the model context the chart
 * reports back. One button per call, so each play function reads the tool's
 * reply and the state the chart then describes.
 */
function ModelDriven({
  calls,
  ...props
}: ComponentProps<typeof ActivityChart> & {
  calls: Record<string, Record<string, unknown>>;
}) {
  // Stable across renders: a registry rebuilt each render would have the
  // handler installed on an instance the buttons no longer hold.
  const [registry] = useState(() => new ViewToolRegistry());
  const [said, setSaid] = useState<ViewToolResult | null>(null);
  const [context, setContext] = useState("");
  const [app] = useState<ModelContextApp>(() => ({
    getHostCapabilities: () => ({ updateModelContext: {} }),
    updateModelContext: async ({ content }) => {
      setContext(content[0]?.text ?? "");
    },
  }));
  return (
    <>
      <ActivityChart {...props} viewToolRegistry={registry} app={app} />
      {Object.entries(calls).map(([id, args]) => (
        <button
          key={id}
          type="button"
          data-testid={id}
          onClick={() =>
            void registry.invoke("set-brush-window", args).then(setSaid)
          }
        >
          {id}
        </button>
      ))}
      <p data-testid="tool-said">{said?.text}</p>
      <p data-testid="tool-error">
        {said ? String(said.isError === true) : ""}
      </p>
      <p data-testid="model-context">{context}</p>
    </>
  );
}

function toolOutput(canvasElement: HTMLElement) {
  const read = (id: string) =>
    canvasElement.querySelector(`[data-testid='${id}']`)?.textContent ?? "";
  return {
    said: () => read("tool-said"),
    isError: () => read("tool-error") === "true",
    context: () => read("model-context"),
    click: (id: string) =>
      canvasElement
        .querySelector<HTMLButtonElement>(`[data-testid='${id}']`)!
        .click(),
  };
}

const swimCalls = {
  "call-time-window": { fromSeconds: 60, toSeconds: 120 },
  "call-km-window": { fromKm: 0.1, toKm: 0.2 },
  "call-mixed": { fromKm: 1, toSeconds: 60 },
};

/**
 * #65: a time window on a swim. The swim's axis is distance and Brush is
 * index-based, so the window maps through the time values to indices. The
 * reply describes seconds, not km, and the zoom lands on the samples inside
 * [60 s, 120 s], which the context summary then reports on the brush's own
 * distance axis.
 */
export const SwimTimeWindowZoom = meta.story({
  ...desktopStory(),
  args: argsOf(poolSwim),
  render: (args) => <ModelDriven {...args} calls={swimCalls} />,
  play: async ({ canvasElement }) => {
    const out = toolOutput(canvasElement);
    const data = toChartData(poolSwim);
    const inWindow = data.filter((p) => p.time >= 60 && p.time <= 120);
    const first = inWindow[0]!;
    const last = inWindow[inWindow.length - 1]!;
    await waitFor(() =>
      expect(
        canvasElement.querySelector("[data-testid='call-time-window']"),
      ).not.toBeNull(),
    );

    out.click("call-time-window");
    await waitFor(() => expect(out.said()).toMatch(/^Zoomed the chart to /));
    await expect(out.isError()).toBe(false);
    await expect(out.said()).toContain(
      `${formatTime(first.time)}–${formatTime(last.time)}`,
    );
    await expect(out.said()).not.toContain("km");
    // The chart really zoomed to those samples, in the brush's own units.
    await waitFor(
      () =>
        expect(out.context()).toContain(
          `Zoomed to ${(first.distance! / 1000).toFixed(2)}–${(last.distance! / 1000).toFixed(2)} km.`,
        ),
      { timeout: 3000 },
    );
  },
});

/** A distance window on a swim still reads in km, as before. */
export const SwimDistanceWindowZoom = meta.story({
  ...desktopStory(),
  args: argsOf(poolSwim),
  render: (args) => <ModelDriven {...args} calls={swimCalls} />,
  play: async ({ canvasElement }) => {
    const out = toolOutput(canvasElement);
    await waitFor(() =>
      expect(
        canvasElement.querySelector("[data-testid='call-km-window']"),
      ).not.toBeNull(),
    );
    out.click("call-km-window");
    await waitFor(() => expect(out.said()).toMatch(/km of Pool Swim\.$/));
    await expect(out.isError()).toBe(false);
  },
});

/** Mixing the two forms is a mistake worth naming, not a silent pick. */
export const MixedZoomAxesRefused = meta.story({
  ...desktopStory(),
  args: argsOf(poolSwim),
  render: (args) => <ModelDriven {...args} calls={swimCalls} />,
  play: async ({ canvasElement }) => {
    const out = toolOutput(canvasElement);
    await waitFor(() =>
      expect(
        canvasElement.querySelector("[data-testid='call-mixed']"),
      ).not.toBeNull(),
    );
    out.click("call-mixed");
    await waitFor(() => expect(out.isError()).toBe(true));
    await expect(out.said()).toBe(
      "Pass either fromKm/toKm or fromSeconds/toSeconds, not both.",
    );
    // Refused means untouched: no zoom reached the model context.
    await expect(out.context()).not.toContain("Zoomed to");
  },
});

/**
 * #65: a stream-less activity has nothing to zoom, and reset is no exception.
 * Every call, reset included, answers the same no-streams error.
 */
export const EmptyChartZoomRefused = meta.story({
  ...desktopStory(),
  args: argsOf(manualEntry),
  render: (args) => (
    <ModelDriven
      {...args}
      calls={{
        "call-window": { fromSeconds: 0, toSeconds: 60 },
        "call-reset": { reset: true },
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const out = toolOutput(canvasElement);
    const noStreams = "This activity has no recorded streams to zoom.";

    out.click("call-window");
    await waitFor(() => expect(out.said()).toBe(noStreams));
    await expect(out.isError()).toBe(true);

    out.click("call-reset");
    await waitFor(() => expect(out.isError()).toBe(true));
    await expect(out.said()).toBe(noStreams);
  },
});

/** The chart takes the height that the rest of the card leaves (#625). */
export const Fullscreen = meta.story({
  ...fullscreenStory("portrait"),
  args: {
    ...argsOf(dynamicsRun),
    mode: "mobile",
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    // The preset and the zoom survive leaving fullscreen and coming back.
    const filled = () => canvasElement.querySelector("[data-fill]");
    const handle = () =>
      canvasElement.querySelector<HTMLElement>(".recharts-brush-traveller")!;
    await waitFor(() => expect(handle()).not.toBeNull());
    await userEvent.click(canvas.getByRole("radio", { name: "Form" }));
    // The first time on the axis: where the zoom starts.
    const from = () =>
      canvasElement.querySelector(".recharts-xAxis-tick-labels text")
        ?.textContent;
    const start = from();
    handle().focus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    await waitFor(() => expect(from()).not.toBe(start));
    const zoomed = from();

    for (const [button, fills] of [
      ["Exit fullscreen", false],
      ["Enter fullscreen", true],
    ] as const) {
      await userEvent.click(canvas.getByRole("button", { name: button }));
      await waitFor(() => expect(filled() !== null).toBe(fills));
      await waitFor(() => expect(from()).toBe(zoomed));
      await expect(canvas.getByRole("radio", { name: "Form" })).toBeChecked();
    }
  },
});

/** The plots alone: the numbers of the run wait for the upright phone. */
export const FullscreenLandscape = meta.story({
  ...fullscreenStory("landscape"),
  args: {
    ...argsOf(tempoRun),
    mode: "mobile",
  },
  // A name on its plot covers the start of the run.
  play: async ({ canvasElement }) => {
    for (const name of canvasElement.querySelectorAll("section h3"))
      await expect(name.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        name.nextElementSibling!.getBoundingClientRect().top + 1,
      );
  },
});

/** Claude's side panel: the list of metrics is under the fold. */
export const FullscreenPanel = meta.story({
  ...fullscreenStory("panel", { scrolls: true }),
  args: {
    ...argsOf(tempoRun),
    mode: "mobile",
  },
});
