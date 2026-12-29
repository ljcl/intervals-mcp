import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import {
  fullscreenStory,
  ModelDriven,
  mobileStory,
  modelDrivenProbes,
} from "@intervals-mcp/ui";
import { expect, waitFor } from "storybook/test";
import {
  baselineRun,
  compareData,
  compareDataManualSide,
  compareDataWalks,
  gappyPair,
  hrOnlyPair,
  manualRun,
  noPowerRide,
  noPowerRun,
  raceRun,
  walkPair,
} from "./__fixtures__/runs";
import { CompareActivities } from "./CompareActivities";
import { type ActivityStreamData, type CompareData } from "./types";

const meta = preview.meta({ component: CompareActivities });

export const SteadyVsRace = meta.story({
  args: {
    a: baselineRun,
    b: raceRun,
    compare: compareData,
  },
});

export const DarkSteadyVsRace = meta.story({
  globals: darkGlobals,
  args: {
    a: baselineRun,
    b: raceRun,
    compare: compareData,
  },
});

/**
 * Interaction test (ljcl/strava-mcp#164): the metric pills swap which stream pair is
 * overlaid and the axis pills re-align the grid. The SVG <desc> narration is
 * rebuilt from the active metric, so "bpm" appearing there proves the
 * heart-rate overlay really rendered (and the browser-mode test exercises
 * that state).
 */
export const SwitchMetricAndAxis = meta.story({
  // Interaction-only test: keep it a runnable browser-mode test, but off the
  // autodocs page where SteadyVsRace already shows the overlay.
  tags: ["!autodocs"],
  args: {
    a: baselineRun,
    b: raceRun,
    compare: compareData,
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const descText = () =>
      canvasElement.querySelector("desc")?.textContent ?? "";
    // ResponsiveContainer needs a resize tick before the chart mounts.
    await waitFor(() => expect(descText()).toContain("min/km"));

    const hrPill = canvas.getByRole("radio", { name: "Heart Rate" });
    await userEvent.click(hrPill);
    await expect(hrPill).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(descText()).toContain("bpm"));

    // Both fixtures record distance, so the axis defaults to Distance.
    const timePill = canvas.getByRole("radio", { name: "Time" });
    await expect(timePill).toHaveAttribute("aria-checked", "false");
    await userEvent.click(timePill);
    await expect(timePill).toHaveAttribute("aria-checked", "true");
    await expect(
      canvas.getByRole("radio", { name: "Distance" }),
    ).toHaveAttribute("aria-checked", "false");
  },
});

/** The overlay still renders when the aggregate summary fetch fails. */
export const WithoutSummary = meta.story({
  args: {
    a: baselineRun,
    b: raceRun,
    compare: null,
  },
});

/**
 * The summary fetch is slower than the streams (it reads FIT files for the
 * weather): the overlay draws while a skeleton holds the delta bar (#315).
 */
export const SummaryLoading = meta.story({
  args: {
    a: baselineRun,
    b: raceRun,
    compare: null,
    compareLoading: true,
  },
});

/**
 * #315: two walks have no run pace, so the card shows each side's km/h, the
 * same figure the text tool prints, and the weather note beside the HR rise.
 */
export const WalkPair = meta.story({
  args: {
    a: walkPair[0],
    b: walkPair[1],
    compare: compareDataWalks,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("5.2km/h")).toBeVisible();
    await expect(canvas.getByText("5.0km/h")).toBeVisible();
    await expect(canvas.getByText(/The dew point differs/)).toBeVisible();
  },
});

export const MobileWalkPair = meta.story({
  args: {
    a: walkPair[0],
    b: walkPair[1],
    compare: compareDataWalks,
    mode: "mobile",
  },
  ...mobileStory(),
});

/** Treadmill pair: heart rate only, time axis, no axis/metric toggles. */
export const HeartRateOnly = meta.story({
  args: {
    a: hrOnlyPair[0],
    b: hrOnlyPair[1],
    compare: null,
  },
});

/**
 * Task 2: null-safe rendering. Each side has a gap in a different stream.
 * The overlay's two lines must each break at their own gap independently,
 * never fill it with an interpolated or fabricated value.
 */
export const GappyStreams = meta.story({
  args: {
    a: gappyPair[0],
    b: gappyPair[1],
    compare: null,
  },
});

/**
 * #65: one side recorded no streams (a manual entry). The server sends that as
 * a `noStreams` payload, not an error, so the delta tiles still load and the
 * overlay says there is nothing to draw. Nothing here is an error, so there
 * is no retry to offer: it could not succeed.
 */
export const OneSideNoStreams = meta.story({
  args: {
    a: baselineRun,
    b: manualRun,
    compare: compareDataManualSide,
  },
  play: async ({ canvas }) => {
    // The summary tiles survive.
    await expect(canvas.getByText("Distance")).toBeVisible();
    // A manual entry has no elevation data, so there is no "0 m" tile.
    await expect(canvas.queryByText("Elevation")).not.toBeInTheDocument();
    // The overlay explains itself instead of drawing one lonely line.
    await expect(
      canvas.getByText(
        "These activities have no overlapping streams to overlay.",
      ),
    ).toBeVisible();
    await expect(canvas.queryByRole("alert")).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: "Try again" }),
    ).toBeNull();
  },
});

/**
 * Host-driven view tool (#68): the model calls `set-metric` and the card
 * moves its metric and axis pills. Asserted through what the athlete would
 * see (the pill state) and what the model is told (the reply and the context
 * summary).
 */
function ModelDrivenCompare({
  a,
  b,
  compare,
}: {
  a: ActivityStreamData;
  b: ActivityStreamData;
  compare: CompareData | null;
}) {
  return (
    <ModelDriven
      tool="set-metric"
      calls={[
        {
          id: "call-heart-rate-by-time",
          label: "call set-metric with heart rate and time",
          args: { metric: "heartrate", axis: "time" },
        },
        {
          id: "call-cadence",
          label: "call set-metric with cadence",
          args: { metric: "cadence" },
        },
        {
          id: "call-pace",
          label: "call set-metric with pace",
          args: { metric: "pace" },
        },
        {
          id: "call-power",
          label: "call set-metric with power",
          args: { metric: "power" },
        },
      ]}
    >
      {(app, registry) => (
        <CompareActivities
          a={a}
          b={b}
          compare={compare}
          app={app}
          viewToolRegistry={registry}
        />
      )}
    </ModelDriven>
  );
}

/**
 * One side recorded no power: the model can pick any other shared metric and
 * either axis, keeps the axis when it names only a metric, and is refused a
 * metric the pair does not share, with the ones left listed as values it can
 * send.
 */
export const ModelDrivenMetric = meta.story({
  tags: ["!autodocs"],
  args: { a: baselineRun, b: noPowerRun, compare: compareData },
  render: ({ a, b, compare }) => (
    <ModelDrivenCompare a={a} b={b} compare={compare} />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, summary, isError, button } = modelDrivenProbes(canvasElement);
    const pressed = (name: string) => canvas.getByRole("radio", { name });

    await expect(pressed("Pace")).toHaveAttribute("aria-checked", "true");
    await expect(pressed("Distance")).toHaveAttribute("aria-checked", "true");

    await userEvent.click(button("call-heart-rate-by-time"));
    await waitFor(() => expect(said()).toBe("Comparing heart rate by time."));
    await expect(isError()).toBe(false);
    await expect(pressed("Heart Rate")).toHaveAttribute("aria-checked", "true");
    await expect(pressed("Pace")).toHaveAttribute("aria-checked", "false");
    await expect(pressed("Time")).toHaveAttribute("aria-checked", "true");
    // The model is told what the card now shows once the debounce fires.
    await waitFor(
      () => expect(summary()).toContain("Overlay: heart rate vs time."),
      { timeout: 3000 },
    );

    // A metric alone leaves the axis where it was.
    await userEvent.click(button("call-cadence"));
    await waitFor(() => expect(said()).toBe("Comparing cadence by time."));
    await expect(pressed("Cadence")).toHaveAttribute("aria-checked", "true");
    await expect(pressed("Time")).toHaveAttribute("aria-checked", "true");

    // Power was not recorded by both: refused, and the card stays put.
    await userEvent.click(button("call-power"));
    await waitFor(() =>
      expect(said()).toBe(
        "These activities did not both record power. Available metrics: pace, heartrate (shown as heart rate), cadence, altitude.",
      ),
    );
    await expect(isError()).toBe(true);
    await expect(canvas.queryByRole("radio", { name: "Power" })).toBeNull();
    await expect(pressed("Cadence")).toHaveAttribute("aria-checked", "true");
  },
});

/**
 * A run against a ride is a mixed pair, so the card calls pace "Speed": the
 * model's reply says so, and the metrics it is offered still name the value
 * it must send.
 */
export const ModelDrivenMetricMixedSport = meta.story({
  tags: ["!autodocs"],
  args: { a: baselineRun, b: noPowerRide, compare: compareData },
  render: ({ a, b, compare }) => (
    <ModelDrivenCompare a={a} b={b} compare={compare} />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, summary, isError, button } = modelDrivenProbes(canvasElement);
    const pressed = (name: string) => canvas.getByRole("radio", { name });

    await userEvent.click(button("call-heart-rate-by-time"));
    await waitFor(() => expect(said()).toBe("Comparing heart rate by time."));

    await userEvent.click(button("call-pace"));
    await waitFor(() => expect(said()).toBe("Comparing speed by time."));
    await expect(pressed("Speed")).toHaveAttribute("aria-checked", "true");
    await waitFor(
      () => expect(summary()).toContain("Overlay: speed vs time."),
      { timeout: 3000 },
    );

    await userEvent.click(button("call-power"));
    await waitFor(() =>
      expect(said()).toBe(
        "These activities did not both record power. Available metrics: pace (shown as speed), heartrate (shown as heart rate), cadence, altitude.",
      ),
    );
    await expect(isError()).toBe(true);
  },
});

/**
 * A side with no streams leaves nothing to overlay, so the model is told
 * there is nothing to choose instead of being handed an empty list.
 */
export const ModelDrivenMetricNoStreams = meta.story({
  tags: ["!autodocs"],
  args: { a: baselineRun, b: manualRun, compare: compareDataManualSide },
  render: ({ a, b, compare }) => (
    <ModelDrivenCompare a={a} b={b} compare={compare} />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, isError, button } = modelDrivenProbes(canvasElement);

    await userEvent.click(button("call-heart-rate-by-time"));
    await waitFor(() =>
      expect(said()).toBe(
        "These activities have no overlapping streams, so there is no metric or axis to choose.",
      ),
    );
    await expect(isError()).toBe(true);
    await expect(
      canvas.getByText(
        "These activities have no overlapping streams to overlay.",
      ),
    ).toBeVisible();
  },
});

export const MobileCompare = meta.story({
  args: {
    a: baselineRun,
    b: raceRun,
    compare: compareData,
    mode: "mobile",
  },
  ...mobileStory(),
});

/** The chart takes the height that the rest of the card leaves (#625). */
export const Fullscreen = meta.story({
  ...fullscreenStory("portrait"),
  args: { a: baselineRun, b: raceRun, compare: compareData, mode: "mobile" },
  play: async ({ canvas }) => {
    // One row: a second one leaves no room for a font that wraps the tiles.
    const group = canvas.getByRole("radiogroup", { name: "Metric" });
    await expect(group.offsetHeight).toBeLessThan(44);
  },
});

export const FullscreenLandscape = meta.story({
  ...fullscreenStory("landscape"),
  args: { a: baselineRun, b: raceRun, compare: compareData, mode: "mobile" },
});

/** Seven tiles and seven pills at 320 px: the chart keeps half, so the card scrolls. */
export const FullscreenPanel = meta.story({
  ...fullscreenStory("panel", { scrolls: true }),
  args: { a: baselineRun, b: raceRun, compare: compareData, mode: "mobile" },
});
