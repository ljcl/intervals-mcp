import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import {
  desktopStory,
  fullscreenStory,
  ModelDriven,
  mobileStory,
  modelDrivenProbes,
  type ToolCall,
} from "@intervals-mcp/ui";
import { type App as McpApp } from "@modelcontextprotocol/ext-apps";
import { expect, waitFor, within } from "storybook/test";
import { rawStreamsPayload } from "./__fixtures__/overlay-streams";
import {
  allZonesFeed,
  feed,
  noCadenceFeed,
  oldFeed,
  oneRunFeed,
} from "./__fixtures__/runs";
import { App } from "./App";
import { buildCadenceSubtitle } from "./normalize";

const meta = preview.meta({ component: App });

type CallServerTool = McpApp["callServerTool"];

const appWith = (callServerTool: CallServerTool) =>
  ({
    getHostCapabilities: () => ({}),
    callServerTool,
  }) as unknown as McpApp;

/** Answers `get-activity-streams-raw`; the runs in `streamless` recorded none. */
const answering =
  (...streamless: string[]): CallServerTool =>
  async ({ arguments: args }) => {
    const id = String(args?.id);
    const payload = rawStreamsPayload(id);
    if (streamless.includes(id))
      Object.assign(payload, { streams: { time: [] }, noStreams: true });
    return { content: [{ type: "text", text: JSON.stringify(payload) }] };
  };

const streamsApp = appWith(answering());

const lineCount = (root: HTMLElement) =>
  root.querySelectorAll("path.recharts-line-curve").length;

type Play = NonNullable<typeof Default.input.play>;

const openView =
  (name: "By pace" | "Compare"): Play =>
  async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("radio", { name }));
  };

/** The comparison opens on the newest run: a line, not a request to choose. */
const compareOpensOnNewest: Play = async (context) => {
  const { canvas, canvasElement } = context;
  await openView("Compare")(context);
  const group = canvas.getByRole("group", { name: /1 of 4 selected/ });
  await expect(
    within(group).getByRole("button", { name: /^Easy 6k, 2 Mar/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await waitFor(() => expect(lineCount(canvasElement)).toBe(1));
};

export const Default = meta.story({
  ...desktopStory(),
  args: { app: null, data: feed },
  play: async ({ canvas }) => {
    // The card opens with a title (ljcl/strava-mcp#247): scrolled back in a transcript, a
    // bare chart cannot say which runs or window it belongs to.
    await expect(canvas.getByText("Cadence trends")).toBeVisible();
    await expect(
      canvas.getByText(buildCadenceSubtitle(feed.activities.length, 42)),
    ).toBeVisible();

    // A change of cadence is not good or bad.
    const change = canvas.getByText("+3 spm, was 169");
    await expect(change).toBeVisible();
    await expect(change).not.toHaveAttribute("data-tone");
    await expect(canvas.getByText("Per 1:00 /km faster")).toBeVisible();
    await expect(
      canvas.getByText("Left out: 2 runs with no cadence, 1 run under 1 km."),
    ).toBeVisible();
  },
});

/** A press on a dot names its run and chooses nothing. */
export const PressReadsOneRun = meta.story({
  ...mobileStory(),
  args: { app: streamsApp, data: feed, mode: "mobile" },
  play: async (context) => {
    const { canvas, canvasElement, userEvent } = context;
    const dots = () =>
      canvasElement.querySelectorAll(".recharts-scatter path.recharts-symbols");
    await waitFor(() => expect(dots()).toHaveLength(feed.activities.length));
    const box = dots()[2]!.getBoundingClientRect();
    const coords = {
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    };
    // The browser sends the move before the press, and Recharts reads the
    // run from it.
    await userEvent.pointer([
      { target: dots()[2]!, coords },
      { keys: "[MouseLeft]", target: dots()[2]!, coords },
    ]);
    await waitFor(() =>
      expect(
        canvasElement.querySelector(".recharts-tooltip-wrapper"),
      ).toHaveTextContent("Tempo Intervals"),
    );
    await openView("Compare")(context);
    await expect(
      canvas.getByRole("button", { name: /^Easy 6k, 2 Mar/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      canvas.queryByRole("button", { name: /^Tempo Intervals/ }),
    ).toBeNull();
  },
});

export const ByPace = meta.story({
  ...desktopStory(),
  args: { app: null, data: feed },
  play: openView("By pace"),
});

export const Compare = meta.story({
  ...desktopStory(),
  args: { app: streamsApp, data: feed },
  play: async (context) => {
    await compareOpensOnNewest(context);
    const { canvas, canvasElement, userEvent } = context;
    await userEvent.click(canvas.getByRole("button", { name: /^Long Run/ }));
    await waitFor(() => expect(lineCount(canvasElement)).toBe(2));
    await userEvent.click(canvas.getByRole("radio", { name: "Time" }));
    await expect(await canvas.findByText("0 min")).toBeVisible();
  },
});

/**
 * Keyboard-accessible run selection (ljcl/strava-mcp#169): focus a row,
 * activate it, and its `aria-pressed` and the count follow. A second
 * activation removes the run. With none left, the card says what to do.
 */
export const KeyboardRunSelection = meta.story({
  ...desktopStory(),
  args: { app: streamsApp, data: feed },
  play: async (context) => {
    await compareOpensOnNewest(context);
    const { canvas, userEvent } = context;
    const group = canvas.getByRole("group", { name: /compare runs/i });
    const row = within(group).getByRole("button", { name: /^Intervals 5x1k/ });
    await expect(row).toHaveAttribute("aria-pressed", "false");

    row.focus();
    await expect(row).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(row).toHaveAttribute("aria-pressed", "true");
    await expect(group).toHaveAccessibleName(/2 of 4 selected/);
    await expect(
      await canvas.findByRole("button", { name: "Toggle Intervals 5x1k" }),
    ).toBeVisible();

    await userEvent.keyboard(" ");
    await expect(row).toHaveAttribute("aria-pressed", "false");
    await expect(group).toHaveAccessibleName(/1 of 4 selected/);
    await expect(
      canvas.queryByRole("button", { name: "Toggle Intervals 5x1k" }),
    ).toBeNull();

    await userEvent.click(
      within(group).getByRole("button", { name: /^Easy 6k, 2 Mar/ }),
    );
    await expect(
      canvas.getByText("Choose a run below to see its cadence here."),
    ).toBeVisible();
  },
});

/**
 * #65, end to end through the keyed fetcher: the server answers a stream-less
 * run with a `noStreams` payload, not an error. The comparison names that run
 * and draws the other, and offers no retry.
 */
export const OverlayRunWithoutStreams = meta.story({
  ...desktopStory(),
  args: { app: appWith(answering("i10013")), data: feed },
  play: async (context) => {
    await compareOpensOnNewest(context);
    const { canvas, canvasElement, userEvent } = context;
    await userEvent.click(
      canvas.getByRole("button", { name: /^Intervals 5x1k/ }),
    );
    await expect(
      await canvas.findByText("No recorded streams for Intervals 5x1k."),
    ).toBeVisible();
    await expect(lineCount(canvasElement)).toBe(1);
    await expect(
      canvas.queryByRole("button", { name: "Try again" }),
    ).toBeNull();
  },
});

const CALLS: ToolCall[] = [
  {
    id: "call-overlay-runs",
    label: "call set-view with runs",
    args: { runIds: ["i10013", "i10003"] },
  },
  {
    id: "call-time-axis",
    label: "call set-view with axis",
    args: { xAxis: "time" },
  },
  {
    id: "call-distance-axis",
    label: "call set-view with the distance axis",
    args: { xAxis: "distance" },
  },
  {
    id: "call-streamless-run",
    label: "call set-view with a run that has no streams",
    args: { runIds: ["i10006", "i10003"] },
  },
  {
    id: "call-unknown-run",
    label: "call set-view with an unknown run",
    args: { runIds: ["i99999"] },
  },
  {
    id: "call-old-name",
    label: "call set-view with an old view name",
    args: { view: "zones" },
  },
  {
    id: "call-empty-comparison",
    label: "call set-view with the comparison and no runs",
    args: { view: "overlay", runIds: [] },
  },
];

/**
 * Host-driven view tool (#68): the model calls `set-view` and the card
 * switches view, replaces the chosen runs and picks the axis. Asserted through
 * what the athlete would see (the active pill, the legend, the drawn lines)
 * and what the model is told (the reply and the context summary).
 *
 * The reply is claimed only for what is drawn: it goes out before a new run's
 * fetch starts, so it says the run is still loading; a stream-less run
 * (Threshold Run), and one the legend hides, are named as such.
 */
export const ModelDrivenView = meta.story({
  ...desktopStory(),
  args: { app: null, data: feed },
  render: (args) => (
    <ModelDriven
      tool="set-view"
      calls={CALLS}
      host={{ callServerTool: answering("i10006") }}
    >
      {(app, registry) => (
        <App {...args} app={app} viewToolRegistry={registry} />
      )}
    </ModelDriven>
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, summary, button } = modelDrivenProbes(canvasElement);
    const click = (testId: string) => userEvent.click(button(testId));

    await expect(
      canvas.getByRole("radio", { name: "Over time" }),
    ).toHaveAttribute("aria-checked", "true");

    await waitFor(() =>
      expect(summary()).toContain(
        "Last 3 weeks: 172 spm on average, against 169 spm in the 3 weeks before.",
      ),
    );

    // Runs without a view: the selection is replaced, in the order given, and
    // the card moves to the comparison to show them. Nothing is drawn when the
    // reply goes out, so it claims nothing; the summary follows the lines.
    await click("call-overlay-runs");
    await waitFor(() =>
      expect(said()).toBe(
        "Showing the comparison by distance, with no run drawn. Intervals 5x1k and Tempo Intervals are still loading.",
      ),
    );
    await expect(
      canvas.getByRole("radio", { name: "Compare" }),
    ).toHaveAttribute("aria-checked", "true");
    await expect(
      await canvas.findByRole("button", { name: /Toggle Intervals 5x1k/ }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: /Toggle Tempo Intervals/ }),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll("path.recharts-line-curve").length,
      ).toBe(2),
    );
    await waitFor(() =>
      expect(summary()).toContain(
        "Comparing: Intervals 5x1k (178 spm), Tempo Intervals (172 spm).",
      ),
    );

    // The axis alone: the pills follow the tool, and the model's summary
    // carries the axis once the debounce has fired.
    await click("call-time-axis");
    await waitFor(() =>
      expect(said()).toBe(
        "Showing the comparison of Intervals 5x1k and Tempo Intervals by time.",
      ),
    );
    await expect(canvas.getByRole("radio", { name: "Time" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await waitFor(() => expect(summary()).toContain("X-axis: time."));

    // A run the athlete hid in the legend is named as hidden, not shown...
    await userEvent.click(
      canvas.getByRole("button", { name: /Toggle Tempo Intervals/ }),
    );
    await click("call-distance-axis");
    await waitFor(() =>
      expect(said()).toBe(
        "Showing the comparison of Intervals 5x1k by distance. Tempo Intervals is hidden in the legend.",
      ),
    );
    await waitFor(() =>
      expect(summary()).toContain("Hidden in the legend: Tempo Intervals."),
    );

    // ...until the model selects it again, which shows it: both runs are
    // loaded already, so both are drawn as the reply goes out.
    await click("call-overlay-runs");
    await waitFor(() =>
      expect(said()).toBe(
        "Showing the comparison of Intervals 5x1k and Tempo Intervals by distance.",
      ),
    );
    await expect(
      canvas.getByRole("button", { name: /Toggle Tempo Intervals/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll("path.recharts-line-curve").length,
      ).toBe(2),
    );

    // A newly selected run is still loading when the reply goes out; once it
    // arrives with no streams, the summary and the next reply say so.
    await click("call-streamless-run");
    await waitFor(() =>
      expect(said()).toBe(
        "Showing the comparison of Tempo Intervals by distance. Threshold Run is still loading.",
      ),
    );
    await expect(
      await canvas.findByText("No recorded streams for Threshold Run."),
    ).toBeVisible();
    await waitFor(() =>
      expect(summary()).toContain(
        "Comparing: Tempo Intervals (172 spm). No recorded streams: Threshold Run.",
      ),
    );
    await click("call-distance-axis");
    await waitFor(() =>
      expect(said()).toBe(
        "Showing the comparison of Tempo Intervals by distance. Threshold Run has no recorded streams.",
      ),
    );

    // An id that is not in the chart is refused by name and changes nothing.
    await click("call-unknown-run");
    await waitFor(() =>
      expect(said()).toBe(
        'Not runs in this chart: i99999. Run ids come from list-activities (for example "i189807578") and must fall within the chart\'s window. Nothing was changed.',
      ),
    );
    await expect(
      canvas.getByRole("button", { name: /Toggle Tempo Intervals/ }),
    ).toBeVisible();

    // The name of a view that By pace replaced still opens it.
    await click("call-old-name");
    await waitFor(() => expect(said()).toBe("Showing cadence by pace."));
    await expect(
      canvas.getByRole("radio", { name: "By pace" }),
    ).toHaveAttribute("aria-checked", "true");

    // The model's own empty choice stands: no run is chosen for it.
    await click("call-empty-comparison");
    await waitFor(() =>
      expect(said()).toBe(
        "Showing the comparison by distance, with no runs selected.",
      ),
    );
    await expect(
      canvas.getByText("Choose a run below to see its cadence here."),
    ).toBeVisible();
  },
});

/** No run with cadence: the reason, and no controls that do nothing. */
export const NoCadence = meta.story({
  ...mobileStory(),
  args: { app: null, data: noCadenceFeed, mode: "mobile" },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(/Left out: 12 runs with no cadence\./),
    ).toBeVisible();
    await expect(canvas.queryByRole("radio")).toBeNull();
  },
});

/** One run: its own cadence, and no comparison with a half that has none. */
export const OneRun = meta.story({
  ...mobileStory(),
  args: { app: streamsApp, data: oneRunFeed, mode: "mobile" },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText("Average")).toBeVisible();
    await expect(canvas.queryByText(/Last 3 weeks/)).toBeNull();
    await expect(canvas.queryByText("Per 1:00 /km faster")).toBeNull();
    await expect(canvas.queryByText("14-day average")).toBeNull();
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll(".recharts-scatter path"),
      ).toHaveLength(1),
    );
  },
});

/** A server that sends only the runs: the same card, with no notes. */
export const OldPayload = meta.story({
  ...mobileStory(),
  args: { app: null, data: oldFeed, mode: "mobile" },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("+3 spm, was 169")).toBeVisible();
    await expect(canvas.queryByText(/Left out/)).toBeNull();
  },
});

const desktop = desktopStory();
export const Dark = meta.story({
  ...desktop,
  globals: { ...desktop.globals, ...darkGlobals },
  args: { app: null, data: feed },
});

export const Mobile = meta.story({
  ...mobileStory(),
  args: { app: null, data: feed, mode: "mobile" },
});

export const ByPaceMobile = meta.story({
  ...mobileStory(),
  args: { app: null, data: feed, mode: "mobile" },
  play: openView("By pace"),
});

const tall = mobileStory();
export const ByPaceAllZonesMobile = meta.story({
  ...tall,
  parameters: {
    ...tall.parameters,
    tallCard: "a run in each of the athlete's seven pace zones",
  },
  args: { app: null, data: allZonesFeed, mode: "mobile" },
  play: async (context) => {
    await openView("By pace")(context);
    await expect(
      within(
        context.canvas.getByRole("list", { name: "Cadence by pace zone" }),
      ).getAllByRole("listitem"),
    ).toHaveLength(7);
    await expect(context.canvas.queryByText(/No runs in/)).toBeNull();
  },
});

export const CompareMobile = meta.story({
  ...mobileStory(),
  args: { app: streamsApp, data: feed, mode: "mobile" },
  play: compareOpensOnNewest,
});

/** Two runs: the legend tells their lines apart, and hides one of them. */
export const CompareTwoMobile = meta.story({
  ...mobileStory(),
  args: { app: streamsApp, data: feed, mode: "mobile" },
  play: async (context) => {
    await compareOpensOnNewest(context);
    const { canvas, canvasElement, userEvent } = context;
    await userEvent.click(
      canvas.getByRole("button", { name: /^Long Run, 1 Mar/ }),
    );
    await waitFor(() => expect(lineCount(canvasElement)).toBe(2));
    await expect(
      canvas.getByRole("button", { name: "Toggle Long Run" }),
    ).toBeVisible();
  },
});

const mobile = mobileStory();
const mobileDark = {
  ...mobile,
  globals: { ...mobile.globals, ...darkGlobals },
};

export const MobileDark = meta.story({
  ...mobileDark,
  args: { app: null, data: feed, mode: "mobile" },
});

export const ByPaceMobileDark = meta.story({
  ...mobileDark,
  args: { app: null, data: feed, mode: "mobile" },
  play: openView("By pace"),
});

/** The chart takes the height that the rest of the card leaves (#625). */
export const Fullscreen = meta.story({
  ...fullscreenStory("portrait"),
  args: { app: null, data: feed, mode: "mobile" },
});

export const FullscreenLandscape = meta.story({
  ...fullscreenStory("landscape", { scrolls: true }),
  args: { app: null, data: feed, mode: "mobile" },
  play: async ({ canvas }) => {
    // The numbers are side by side, not on top of each other.
    const [last, average, slope] = [
      "Last 3 weeks",
      "Average",
      "Per 1:00 /km faster",
    ].map((label) => canvas.getByText(label).getBoundingClientRect());
    await expect(last!.right).toBeLessThan(average!.left);
    await expect(average!.right).toBeLessThan(slope!.left);
  },
});

export const FullscreenPanel = meta.story({
  ...fullscreenStory("panel"),
  args: { app: null, data: feed, mode: "mobile" },
});

export const FullscreenByPace = meta.story({
  ...fullscreenStory("panel", { scrolls: true }),
  args: { app: null, data: feed, mode: "mobile" },
  play: openView("By pace"),
});

const chooseFourRuns: Play = async (context) => {
  await openView("Compare")(context);
  const { canvas, userEvent } = context;
  await userEvent.click(canvas.getByRole("button", { name: /^Show all/ }));
  for (const name of [/^Long Run, 1 Mar/, /^Intervals 5x1k/, /^Easy 7k/])
    await userEvent.click(canvas.getByRole("button", { name }));
  await expect(canvas.getByText(/^Left out: 2 runs/)).toBeVisible();
  await userEvent.click(canvas.getByRole("button", { name: "Show fewer" }));
};

/** Four runs, one of which fails: the plot stays as high as inline (#625). */
export const FullscreenOverlay = meta.story({
  ...fullscreenStory("panel", { scrolls: true }),
  args: {
    app: appWith(async (params, options) => {
      if (params.arguments?.id === "i10015") throw new Error("offline");
      return answering()(params, options);
    }),
    data: feed,
    mode: "mobile",
  },
  play: async (context) => {
    await chooseFourRuns(context);
    const { canvas, canvasElement } = context;
    await canvas.findByRole("button", { name: "Try again" });
    await waitFor(() =>
      expect(
        canvasElement
          .querySelector(".recharts-surface")!
          .getBoundingClientRect().height,
      ).toBeGreaterThan(250),
    );
  },
});

/** While the runs load, the placeholder stays inside the chart's box. */
export const FullscreenOverlayLoading = meta.story({
  ...fullscreenStory("landscape", { scrolls: true }),
  args: {
    app: appWith(() => new Promise(() => {})),
    data: feed,
    mode: "mobile",
  },
  play: async (context) => {
    await chooseFourRuns(context);
    const box =
      context.canvasElement.querySelector<HTMLElement>("[data-fill-chart]")!;
    await waitFor(() =>
      expect(box.querySelector("[role='status']")).not.toBeNull(),
    );
    await expect(box.scrollHeight).toBeLessThanOrEqual(box.clientHeight + 1);
  },
});
