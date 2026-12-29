import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import {
  desktopStory,
  fullscreenStory,
  ModelDriven,
  mobileStory,
  modelDrivenProbes,
} from "@intervals-mcp/ui";
import { expect, waitFor, within } from "storybook/test";
import {
  baselineRun,
  compareData,
  compareDataLongRuns,
  compareDataManualSide,
  compareDataOld,
  compareDataRides,
  compareDataTreadmill,
  compareDataWalks,
  compareDataWithTakeaway,
  gappyPair,
  hrOnlyPair,
  longRunPair,
  manualRun,
  noPowerRide,
  noPowerRun,
  raceRun,
  ridePair,
  walkPair,
} from "./__fixtures__/runs";
import { CompareActivities } from "./CompareActivities";
import { type ActivityStreamData, type CompareData } from "./types";

const meta = preview.meta({ component: CompareActivities });

const desktop = desktopStory();
const mobile = mobileStory();

/** The cells of one table row, as text. */
const cells = (root: HTMLElement, row: string) =>
  [...root.querySelectorAll(`tr[data-row='${row}'] > *`)].map((cell) =>
    cell.textContent?.trim(),
  );

const axisTicks = (root: HTMLElement) =>
  [...root.querySelectorAll(".recharts-yAxis-tick-labels text")].map(
    (tick) => tick.textContent,
  );

/**
 * The first view answers "was it better, and where?": the verdict, both
 * activities with the difference, then each km.
 */
export const SteadyVsRace = meta.story({
  ...desktop,
  args: { a: baselineRun, b: raceRun, compare: compareData },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText(/^Constant offset:/)).toBeVisible();
    await expect(cells(canvasElement, "pace")).toEqual([
      "Pace /km",
      "5:16",
      "5:00",
      "-0:16 faster",
    ]);
    // The server gives no difference in time, so the card shows none.
    await expect(cells(canvasElement, "time")).toEqual([
      "Time",
      "52:30",
      "50:00",
      "",
    ]);
    const list = canvas.getByRole("list", {
      name: "Each km, run 2 against run 1",
    });
    await expect(within(list).getAllByRole("listitem")).toHaveLength(9);
    await expect(
      within(list).getByText(
        "Km 3: run 2 is 18 seconds per km faster, 5:14 against 5:32. Heart rate 9 bpm higher, 170 against 161.",
      ),
    ).toBeInTheDocument();
  },
});

export const DarkSteadyVsRace = meta.story({
  ...desktop,
  globals: { ...desktop.globals, ...darkGlobals },
  args: { a: baselineRun, b: raceRun, compare: compareData },
});

/**
 * Interaction test (ljcl/strava-mcp#164): the metric pills swap which stream pair is
 * overlaid and the axis pills re-align the grid. The SVG <desc> narration is
 * rebuilt from the active metric, so "bpm" appearing there proves the
 * heart-rate overlay really rendered (and the browser-mode test exercises
 * that state).
 */
export const SwitchMetricAndAxis = meta.story({
  ...desktop,
  // Interaction-only test: keep it a runnable browser-mode test, but off the
  // autodocs page where Overlay already shows the lines.
  tags: ["!autodocs"],
  args: { a: baselineRun, b: raceRun, compare: compareData },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const descText = () =>
      canvasElement.querySelector("desc")?.textContent ?? "";
    await userEvent.click(canvas.getByRole("radio", { name: "Overlay" }));
    // ResponsiveContainer needs a resize tick before the chart mounts.
    await waitFor(() => expect(descText()).toContain("min/km"));

    const hrPill = canvas.getByRole("radio", { name: "Heart rate" });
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

/** The two lines, where a column head of the table hides and shows its own. */
export const Overlay = meta.story({
  ...desktop,
  args: { a: baselineRun, b: raceRun, compare: compareData },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const lines = () =>
      canvasElement.querySelectorAll(".recharts-line-curve").length;
    // Nothing to hide while the card shows the km.
    await expect(canvas.queryByRole("button", { name: /Run 1/ })).toBeNull();
    await userEvent.click(canvas.getByRole("radio", { name: "Overlay" }));
    await waitFor(() => expect(lines()).toBe(2));

    const head = canvas.getByRole("button", {
      name: "Show Run 1, Bay Run • Steady, 1 Jun 2026",
    });
    await expect(head).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(head);
    await expect(head).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(lines()).toBe(1));
    await userEvent.click(head);
    await waitFor(() => expect(lines()).toBe(2));
  },
});

/**
 * Two runs with the same name and level averages: only the km show that the
 * second one faded. One km has no heart rate, and the server has a warning and
 * two notes.
 */
export const LongRunsSameName = meta.story({
  ...desktop,
  args: { a: longRunPair[0], b: longRunPair[1], compare: compareDataLongRuns },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("16 Nov 25")).toBeVisible();
    await expect(canvas.getByText("10 May 26")).toBeVisible();
    const km = () =>
      within(canvas.getByRole("list", { name: /^Each km/ })).getAllByRole(
        "listitem",
      );
    await expect(km()).toHaveLength(12);
    await userEvent.click(
      canvas.getByRole("button", { name: "Show all 21 km" }),
    );
    await expect(km()).toHaveLength(21);
    // A gap stays a gap.
    await expect(
      canvas.getByText(/^Km 14: .* No heart rate in both\.$/),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText(/^Activity 1's elevation gain is from/),
    ).toBeVisible();
    await expect(
      canvas.getByText(/^Activity 2: You marked 1 part/),
    ).toBeVisible();
  },
});

/** The overlay still renders when the comparison fetch fails. */
export const WithoutSummary = meta.story({
  ...desktop,
  args: {
    a: { ...baselineRun, summary: { date: "2026-06-01" } },
    b: { ...raceRun, summary: { date: "2026-06-15" } },
    compare: null,
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText("15 Jun 26")).toBeVisible();
    await expect(canvas.queryByRole("radio", { name: "By km" })).toBeNull();
    await waitFor(() =>
      expect(canvasElement.querySelector("desc")).not.toBeNull(),
    );
  },
});

/**
 * The comparison is slower than the streams (it reads FIT files for the
 * weather, #315). Skeletons hold its place, so that no chart is replaced under
 * the reader, and the overlay is one tap away.
 */
export const SummaryLoading = meta.story({
  ...desktop,
  args: {
    a: baselineRun,
    b: raceRun,
    compare: null,
    compareLoading: true,
  },
});

export const SummaryLoadingOverlay = meta.story({
  ...desktop,
  tags: ["!autodocs"],
  args: {
    a: baselineRun,
    b: raceRun,
    compare: null,
    compareLoading: true,
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole("radio", { name: "Overlay" }));
    await waitFor(() =>
      expect(canvasElement.querySelector("desc")?.textContent).toContain(
        "min/km",
      ),
    );
  },
});

/**
 * #315: two walks have no run pace, so the card shows each side's km/h, the
 * same figure the text tool prints, and the weather note beside the HR rise.
 */
export const WalkPair = meta.story({
  ...desktop,
  args: { a: walkPair[0], b: walkPair[1], compare: compareDataWalks },
  play: async ({ canvas, canvasElement }) => {
    await expect(cells(canvasElement, "speed")).toEqual([
      "Speed km/h",
      "5.2",
      "5.0",
      "",
    ]);
    await expect(canvas.getByText(/The dew point differs/)).toBeVisible();
    // One line for each warning, and none in the color of a failure.
    const warnings = canvas.getAllByText(/is not a running activity/);
    await expect(warnings).toHaveLength(2);
    for (const warning of warnings) {
      await expect(warning.closest("[data-tone]")).toHaveAttribute(
        "data-tone",
        "care",
      );
    }
  },
});

export const MobileWalkPair = meta.story({
  ...mobile,
  parameters: {
    ...mobile.parameters,
    tallCard:
      "a long weather note and a warning for each side, under the chart",
  },
  args: {
    a: walkPair[0],
    b: walkPair[1],
    compare: compareDataWalks,
    mode: "mobile",
  },
});

/** Two rides less than 1 km/h apart: each tick says a different speed. */
export const RidePair = meta.story({
  ...desktop,
  args: { a: ridePair[0], b: ridePair[1], compare: compareDataRides },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(axisTicks(canvasElement).length).toBeGreaterThan(2),
    );
    const ticks = axisTicks(canvasElement);
    await expect(new Set(ticks).size).toBe(ticks.length);
    for (const tick of ticks) await expect(tick).toMatch(/^\d+\.\d$/);
  },
});

/**
 * Treadmill pair: heart rate only, time axis, no axis/metric toggles. There
 * are no splits, so the overlay opens and the server's reason is under it.
 */
export const HeartRateOnly = meta.story({
  ...desktop,
  args: { a: hrOnlyPair[0], b: hrOnlyPair[1], compare: compareDataTreadmill },
  play: async ({ canvas, canvasElement }) => {
    await waitFor(() =>
      expect(canvasElement.querySelector("desc")?.textContent).toContain("bpm"),
    );
    await expect(canvas.queryByRole("radio")).toBeNull();
    await expect(
      canvas.getByText(/^No table by km: activity 1 has no splits/),
    ).toBeVisible();
  },
});

/**
 * Task 2: null-safe rendering. Each side has a gap in a different stream.
 * The overlay's two lines must each break at their own gap independently,
 * never fill it with an interpolated or fabricated value.
 */
export const GappyStreams = meta.story({
  ...desktop,
  args: { a: gappyPair[0], b: gappyPair[1], compare: null },
});

/** A server older than the table for each km: the numbers and the overlay. */
export const OldPayload = meta.story({
  ...desktop,
  args: { a: baselineRun, b: raceRun, compare: compareDataOld },
  play: async ({ canvas, canvasElement }) => {
    await expect(cells(canvasElement, "hr")).toEqual([
      "Heart rate bpm",
      "156",
      "164",
      "+8",
    ]);
    await expect(canvas.queryByRole("radio", { name: "By km" })).toBeNull();
    await waitFor(() =>
      expect(canvasElement.querySelector("desc")).not.toBeNull(),
    );
  },
});

export const MobileOldPayload = meta.story({
  ...mobile,
  args: { a: baselineRun, b: raceRun, compare: compareDataOld, mode: "mobile" },
});

/**
 * #65: one side recorded no streams (a manual entry). The server sends that as
 * a `noStreams` payload, not an error, so the table still loads and the
 * overlay says there is nothing to draw. Nothing here is an error, so there
 * is no retry to offer: it could not succeed.
 */
export const OneSideNoStreams = meta.story({
  ...desktop,
  args: { a: baselineRun, b: manualRun, compare: compareDataManualSide },
  play: async ({ canvas, canvasElement }) => {
    // The table survives.
    await expect(cells(canvasElement, "distance")).toEqual([
      "Distance km",
      "9.97",
      "8.00",
      "-1.97",
    ]);
    // A manual entry has no elevation data, so there is no "0 m" climb.
    await expect(cells(canvasElement, "climb")).toEqual([]);
    // The overlay explains itself instead of drawing one lonely line.
    await expect(
      canvas.getByText(
        "These activities have no overlapping streams to overlay.",
      ),
    ).toBeVisible();
    await expect(
      canvas.getByText("No table by km: activity 2 has no streams."),
    ).toBeVisible();
    await expect(canvas.queryByRole("alert")).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: "Try again" }),
    ).toBeNull();
  },
});

export const MobileOneSideNoStreams = meta.story({
  ...mobile,
  args: {
    a: baselineRun,
    b: manualRun,
    compare: compareDataManualSide,
    mode: "mobile",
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
  ...desktop,
  tags: ["!autodocs"],
  args: { a: baselineRun, b: noPowerRun, compare: compareData },
  render: ({ a, b, compare }) => (
    <ModelDrivenCompare a={a} b={b} compare={compare} />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, summary, isError, button } = modelDrivenProbes(canvasElement);
    const pressed = (name: string) => canvas.getByRole("radio", { name });

    // The card opens on the km, and a call brings the overlay to the front.
    await expect(pressed("By km")).toHaveAttribute("aria-checked", "true");
    await waitFor(
      () => expect(summary()).toContain("View: the difference in each km."),
      { timeout: 3000 },
    );

    await userEvent.click(button("call-heart-rate-by-time"));
    await waitFor(() => expect(said()).toBe("Comparing heart rate by time."));
    await expect(isError()).toBe(false);
    await expect(pressed("Overlay")).toHaveAttribute("aria-checked", "true");
    await expect(pressed("Heart rate")).toHaveAttribute("aria-checked", "true");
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
  ...desktop,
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
  ...desktop,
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

/** The verdict with all its numbers is long, so a short one is better. */
const longVerdict = {
  ...mobile.parameters,
  tallCard: "the verdict in full, from a server that does not send it in short",
};

export const MobileCompare = meta.story({
  ...mobile,
  parameters: longVerdict,
  args: { a: baselineRun, b: raceRun, compare: compareData, mode: "mobile" },
  play: async ({ canvas, canvasElement, userEvent }) => {
    // Three rows answer the question; the rest is one tap away.
    await expect(cells(canvasElement, "efficiency")[3]).toBe("+0.1% unchanged");
    await expect(cells(canvasElement, "time")).toEqual([]);
    const more = canvas.getByRole("button", {
      name: "More: time, distance, climb, cadence",
    });
    await userEvent.click(more);
    await expect(cells(canvasElement, "climb")).toEqual([
      "Climb m",
      "84",
      "82",
      "-2",
    ]);
    await userEvent.click(
      canvas.getByRole("button", { name: "Fewer numbers" }),
    );
    await expect(cells(canvasElement, "time")).toEqual([]);
  },
});

/** The server's short sentence leads, and the numbers behind it are folded. */
export const MobileTakeaway = meta.story({
  ...mobile,
  args: {
    a: baselineRun,
    b: raceRun,
    compare: compareDataWithTakeaway,
    mode: "mobile",
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText(/^The gap was there/)).toBeVisible();
    await expect(canvas.getByText(/^Constant offset:/)).not.toBeVisible();
    const about = canvas.getByText("About these numbers");
    await userEvent.click(about);
    await expect(canvas.getByText(/^Constant offset:/)).toBeVisible();
    await userEvent.click(about);
  },
});

export const MobileDark = meta.story({
  ...mobile,
  globals: { ...mobile.globals, ...darkGlobals },
  args: {
    a: baselineRun,
    b: raceRun,
    compare: compareDataWithTakeaway,
    mode: "mobile",
  },
});

export const MobileLongRuns = meta.story({
  ...mobile,
  parameters: {
    ...mobile.parameters,
    tallCard: "12 km, a warning and two notes about the elevation",
  },
  args: {
    a: longRunPair[0],
    b: longRunPair[1],
    compare: compareDataLongRuns,
    mode: "mobile",
  },
});

type PlayContext = Parameters<
  NonNullable<typeof SwitchMetricAndAxis.input.play>
>[0];

const showOverlay = async ({
  canvas,
  canvasElement,
  userEvent,
}: PlayContext) => {
  await userEvent.click(canvas.getByRole("radio", { name: "Overlay" }));
  await waitFor(() =>
    expect(canvasElement.querySelector("desc")).not.toBeNull(),
  );
};

export const MobileOverlay = meta.story({
  ...mobile,
  args: {
    a: baselineRun,
    b: raceRun,
    compare: compareDataWithTakeaway,
    mode: "mobile",
  },
  play: showOverlay,
});

/** The chart takes the height that the rest of the card leaves (#625). */
export const Fullscreen = meta.story({
  ...fullscreenStory("portrait"),
  args: {
    a: baselineRun,
    b: raceRun,
    compare: compareDataWithTakeaway,
    mode: "mobile",
  },
  play: async (context) => {
    await showOverlay(context);
    // One row: a second one takes its height from the chart.
    const group = context.canvas.getByRole("radiogroup", { name: "Metric" });
    await expect(group.offsetHeight).toBeLessThan(44);
  },
});

export const FullscreenLandscape = meta.story({
  ...fullscreenStory("landscape"),
  args: {
    a: baselineRun,
    b: raceRun,
    compare: compareDataWithTakeaway,
    mode: "mobile",
  },
  play: showOverlay,
});

/** At 320 px the chart keeps half of the card, so the card scrolls. */
export const FullscreenPanel = meta.story({
  ...fullscreenStory("panel", { scrolls: true }),
  args: { a: baselineRun, b: raceRun, compare: compareData, mode: "mobile" },
  play: showOverlay,
});

/** The first view in Claude's side panel: every km, with no chart to fill. */
export const FullscreenPanelByKm = meta.story({
  ...fullscreenStory("panel", { scrolls: true }),
  args: {
    a: longRunPair[0],
    b: longRunPair[1],
    compare: compareDataLongRuns,
    mode: "mobile",
  },
});
