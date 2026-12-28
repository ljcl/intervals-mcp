import { formatTime } from "@intervals-mcp/data";
import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import {
  fullscreenStory,
  MobileCardShell,
  type ModelContextApp,
  ViewToolRegistry,
  type ViewToolResult,
} from "@intervals-mcp/ui";
import { type ComponentProps, useState } from "react";
import { expect, waitFor } from "storybook/test";
import { dynamicsRun } from "./__fixtures__/dynamics-run";
import { gappyRun } from "./__fixtures__/gappy-run";
import { hrDropoutRun } from "./__fixtures__/hr-dropout-run";
import { manualEntry, timeOnlyRecording } from "./__fixtures__/manual-entry";
import { poolSwim } from "./__fixtures__/pool-swim";
import { tempoRun } from "./__fixtures__/tempo-run";
import { ActivityChart } from "./ActivityChart";
import { extractMeta, toChartData, toLapData } from "./normalize";

const meta = preview.meta({ component: ActivityChart });

export const TempoRun = meta.story({
  args: {
    data: toChartData(tempoRun),
    meta: extractMeta(tempoRun),
    laps: toLapData(tempoRun),
  },
});

export const PoolSwim = meta.story({
  args: {
    data: toChartData(poolSwim),
    meta: extractMeta(poolSwim),
    laps: toLapData(poolSwim),
  },
});

export const DarkTempoRun = meta.story({
  globals: darkGlobals,
  args: {
    data: toChartData(tempoRun),
    meta: extractMeta(tempoRun),
    laps: toLapData(tempoRun),
  },
});

/**
 * Interaction test (ljcl/strava-mcp#164): toggling a legend item hides its series. The SVG
 * <desc> narration is rebuilt from the visible metrics, so it doubles as a
 * semantic assertion that the heart-rate line really left the chart (and
 * the browser-mode test exercises the toggled-off state).
 */
export const LegendToggleHidesSeries = meta.story({
  args: {
    data: toChartData(tempoRun),
    meta: extractMeta(tempoRun),
    laps: toLapData(tempoRun),
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const descText = () =>
      canvasElement.querySelector("desc")?.textContent ?? "";
    // ResponsiveContainer needs a resize tick before the chart mounts.
    await waitFor(() => expect(descText()).toContain("Heart rate ranges"));

    const hrToggle = canvas.getByRole("button", { name: "Toggle Heart Rate" });
    await expect(hrToggle).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(hrToggle);

    await expect(hrToggle).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(descText()).not.toContain("Heart rate ranges"));
    // Pace is untouched by the toggle and stays drawn.
    await expect(descText()).toContain("Pace ranges");
  },
});

/**
 * Keyboard parity for the legend's hover isolation (ljcl/strava-mcp#251). Hovering a legend
 * entry dims the other series; before this, a keyboard user tabbing to the
 * same control got the focus ring and none of the isolation. The dimming is
 * driven by `data-hovered` on the chart area, so that is what is asserted.
 */
export const LegendFocusIsolatesSeries = meta.story({
  args: {
    data: toChartData(tempoRun),
    meta: extractMeta(tempoRun),
    laps: toLapData(tempoRun),
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const area = () => canvasElement.querySelector("[data-hovered]");
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Toggle Heart Rate" }),
      ).toBeInTheDocument(),
    );
    await expect(area()).toBeNull();

    const hrToggle = canvas.getByRole("button", { name: "Toggle Heart Rate" });
    hrToggle.focus();
    await waitFor(() =>
      expect(area()).toHaveAttribute("data-hovered", "heartrate"),
    );

    // ...and blurring clears it, so focus does not leave the chart stuck dim.
    await userEvent.tab();
    await waitFor(() => expect(area()).toBeNull());
  },
});

// The tempo streams re-typed as a ride: speed in km/h, not pace.
const tempoRide = { ...tempoRun, activityType: "Ride" };

export const CyclingRide = meta.story({
  args: {
    data: toChartData(tempoRide),
    meta: extractMeta(tempoRide),
    laps: toLapData(tempoRide),
  },
});

export const DarkPoolSwim = meta.story({
  globals: darkGlobals,
  args: {
    data: toChartData(poolSwim),
    meta: extractMeta(poolSwim),
    laps: toLapData(poolSwim),
  },
});

/**
 * Task 2: null-safe rendering. Synthetic run with deliberate gaps in
 * heartrate, velocity (pace), cadence, and altitude. The lines must break
 * at each gap instead of drawing a fabricated zero, spike, or interpolated
 * value, and the Recovery band (null distance) must still shade correctly.
 */
export const GappyRun = meta.story({
  args: {
    data: toChartData(gappyRun),
    meta: extractMeta(gappyRun),
    laps: toLapData(gappyRun),
  },
});

export const GappyRunMobile = meta.story({
  args: {
    data: toChartData(gappyRun),
    meta: extractMeta(gappyRun),
    laps: toLapData(gappyRun),
    mode: "mobile",
  },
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
  args: {
    data: toChartData(hrDropoutRun),
    meta: extractMeta(hrDropoutRun),
    laps: toLapData(hrDropoutRun),
  },
  play: async ({ canvasElement }) => {
    await expectHeartRateGap(canvasElement);
  },
});

export const HeartRateDropoutMobile = meta.story({
  args: {
    data: toChartData(hrDropoutRun),
    meta: extractMeta(hrDropoutRun),
    laps: toLapData(hrDropoutRun),
    mode: "mobile",
  },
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
  play: async ({ canvasElement }) => {
    await expectHeartRateGap(canvasElement);
  },
});

export const MobileRun = meta.story({
  args: {
    data: toChartData(tempoRun),
    meta: extractMeta(tempoRun),
    laps: toLapData(tempoRun),
    mode: "mobile",
  },
  globals: {
    viewport: { value: "claudeIosCard" },
  },
  // layout: fullscreen removes Storybook's outer padding so the preview
  // matches what actually ships: the card sits directly against the
  // iframe edge, with only our 3px outer margin.
  parameters: { layout: "fullscreen" },
  decorators: [
    (StoryFn) => (
      <MobileCardShell>
        <StoryFn />
      </MobileCardShell>
    ),
  ],
});

export const MobileSwim = meta.story({
  args: {
    data: toChartData(poolSwim),
    meta: extractMeta(poolSwim),
    laps: toLapData(poolSwim),
    mode: "mobile",
  },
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

/**
 * The x-axis brush (ljcl/strava-mcp#35) renders with both travellers, and the zoom window
 * survives a preset switch because the range is controlled state joined to
 * the chart-tree memo deps (an uncontrolled Brush would reset to full range
 * whenever the tree rebuilds).
 */
/**
 * Overlap avoidance: a workout with many short back-to-back reps used to stack
 * its lap labels into an unreadable smear (labels sit at each band's top-left,
 * so contiguous narrow bands crowd their neighbours). `selectLapLabels` now
 * drops labels that can't clear the previous one, so only a legible subset
 * renders. Shown in the narrow mobile card, where a 16-band interval workout
 * cannot fit every label; the play test asserts the dense run is thinned.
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
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(
        canvasElement.querySelector(".recharts-reference-area"),
      ).not.toBeNull(),
    );
    // Band labels render as recharts-label <text> nodes carrying the lap name.
    const drawn = [
      ...canvasElement.querySelectorAll("text.recharts-label"),
    ].filter((el) => /Rep|Recovery/.test(el.textContent ?? ""));
    // Not every one of the 16 bands can label itself at 360px wide, so the
    // dense run is thinned rather than stacked into an unreadable smear.
    await expect(drawn.length).toBeGreaterThan(0);
    await expect(drawn.length).toBeLessThan(denseLaps.length);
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
  args: {
    data: toChartData(manualEntry),
    meta: extractMeta(manualEntry),
    laps: toLapData(manualEntry),
  },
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
  args: {
    data: toChartData(timeOnlyRecording),
    meta: extractMeta(timeOnlyRecording),
    laps: toLapData(timeOnlyRecording),
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(toChartData(timeOnlyRecording).length).toBeGreaterThan(0);
    await expect(canvas.getByText("Treadmill Shakeout")).toBeVisible();
    await expect(canvasElement.querySelector(".recharts-surface")).toBeNull();
  },
});

export const MobileNoStreams = meta.story({
  args: {
    data: toChartData(manualEntry),
    meta: extractMeta(manualEntry),
    laps: toLapData(manualEntry),
    mode: "mobile",
  },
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
  play: async ({ canvas }) => {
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

export const BrushZoom = meta.story({
  args: {
    data: toChartData(tempoRun),
    meta: extractMeta(tempoRun),
    laps: toLapData(tempoRun),
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    // ResponsiveContainer needs a resize tick before the chart mounts.
    await waitFor(() =>
      expect(canvasElement.querySelector(".recharts-brush")).not.toBeNull(),
    );
    await expect(
      canvasElement.querySelectorAll(".recharts-brush-traveller"),
    ).toHaveLength(2);

    // Switching presets rebuilds the memoized tree; the brush must survive.
    const formPill = canvas.getByRole("radio", { name: "Form" });
    await userEvent.click(formPill);
    await waitFor(() =>
      expect(canvasElement.querySelector(".recharts-brush")).not.toBeNull(),
    );
  },
});

/**
 * Task 3: running-dynamics overlays. The "Form" preset draws ground contact
 * time, vertical oscillation, vertical ratio, and step length alongside
 * cadence/pace/heart rate, each on its own hidden Y axis (the scales differ
 * too widely to share one). The <desc> narration switches from a min-max
 * range to an average for these four, and the legend offers all four only
 * because `dynamicsRun` recorded them: an activity without dynamics never
 * offers them at all.
 */
export const RunningDynamicsForm = meta.story({
  args: {
    data: toChartData(dynamicsRun),
    meta: extractMeta(dynamicsRun),
    laps: toLapData(dynamicsRun),
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await waitFor(() =>
      expect(canvas.getByRole("radio", { name: "Form" })).toBeInTheDocument(),
    );
    await userEvent.click(canvas.getByRole("radio", { name: "Form" }));

    const descText = () =>
      canvasElement.querySelector("desc")?.textContent ?? "";
    await waitFor(() =>
      expect(descText()).toContain("Ground contact time averages"),
    );
    await expect(descText()).toContain("Vertical oscillation averages");
    await expect(descText()).toContain("Vertical ratio averages");
    await expect(descText()).toContain("Step length averages");

    await expect(
      canvas.getByRole("button", { name: "Toggle Ground Contact Time" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Toggle Vertical Oscillation" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Toggle Vertical Ratio" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Toggle Step Length" }),
    ).toBeVisible();

    // Every dynamics axis is `hide`, so none of them render: only the
    // left/right visible axes exist, no matter how many series are drawn.
    await expect(
      canvasElement.querySelectorAll(".recharts-yAxis").length,
    ).toBeLessThanOrEqual(2);
  },
});

export const RunningDynamicsFormMobile = meta.story({
  args: {
    data: toChartData(dynamicsRun),
    meta: extractMeta(dynamicsRun),
    laps: toLapData(dynamicsRun),
    mode: "mobile",
  },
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
  play: async ({ canvas, canvasElement, userEvent }) => {
    await waitFor(() =>
      expect(canvas.getByRole("radio", { name: "Form" })).toBeInTheDocument(),
    );
    await userEvent.click(canvas.getByRole("radio", { name: "Form" }));

    const descText = () =>
      canvasElement.querySelector("desc")?.textContent ?? "";
    await waitFor(() =>
      expect(descText()).toContain("Ground contact time averages"),
    );

    // Mobile drops the Smooth control and Grade, but not dynamics; only the
    // left/right axes are ever visible regardless of screen size: the four
    // dynamics axes stay hidden, so the narrow card never overlaps axes.
    await expect(
      canvasElement.querySelectorAll(".recharts-yAxis").length,
    ).toBeLessThanOrEqual(2);

    // The Form preset's legend carries four dynamics toggles on top of the
    // usual series; on the narrow mobile card the footer's `flex-wrap: wrap`
    // (ActivityChart.module.css) must let the legend wrap onto extra rows
    // rather than overflow horizontally past the card edge.
    const legendGroup = canvas
      .getByRole("button", { name: "Toggle Ground Contact Time" })
      .closest('[role="group"]');
    await expect(legendGroup).not.toBeNull();
    await expect(legendGroup!.scrollWidth).toBeLessThanOrEqual(
      legendGroup!.clientWidth + 1,
    );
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
  args: {
    data: toChartData(tempoRun),
    meta: extractMeta(tempoRun),
    laps: toLapData(tempoRun),
  },
  render: (args) => <NarrowsAfterMount {...args} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const descText = () =>
      canvasElement.querySelector("desc")?.textContent ?? "";
    await waitFor(() => expect(descText()).toContain("Pace ranges"));
    await expect(descText()).not.toContain("Values are smoothed.");

    await userEvent.click(
      canvas.getByRole("button", { name: "Narrow to mobile" }),
    );

    await waitFor(() => expect(descText()).toContain("Values are smoothed."));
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
  args: {
    data: toChartData(poolSwim),
    meta: extractMeta(poolSwim),
    laps: toLapData(poolSwim),
  },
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
  args: {
    data: toChartData(poolSwim),
    meta: extractMeta(poolSwim),
    laps: toLapData(poolSwim),
  },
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
  args: {
    data: toChartData(poolSwim),
    meta: extractMeta(poolSwim),
    laps: toLapData(poolSwim),
  },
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
  args: {
    data: toChartData(manualEntry),
    meta: extractMeta(manualEntry),
    laps: toLapData(manualEntry),
  },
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
    data: toChartData(dynamicsRun),
    meta: extractMeta(dynamicsRun),
    laps: toLapData(dynamicsRun),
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

export const FullscreenLandscape = meta.story({
  ...fullscreenStory("landscape"),
  args: {
    data: toChartData(dynamicsRun),
    meta: extractMeta(dynamicsRun),
    laps: toLapData(dynamicsRun),
    mode: "mobile",
  },
});

export const FullscreenPanel = meta.story({
  ...fullscreenStory("panel"),
  args: {
    data: toChartData(dynamicsRun),
    meta: extractMeta(dynamicsRun),
    laps: toLapData(dynamicsRun),
    mode: "mobile",
  },
});
