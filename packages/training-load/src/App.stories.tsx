import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import {
  asked,
  askingApp,
  desktopStory,
  fullscreenStory,
  ModelDriven,
  mobileStory,
  modelDrivenProbes,
  type ToolCall,
} from "@intervals-mcp/ui";
import { type useApp } from "@modelcontextprotocol/ext-apps/react";
import { expect, waitFor, within } from "storybook/test";
import {
  mockMissingLoadData,
  mockOldTrainingLoadData,
  mockPastTrainingLoadData,
  mockRunOnlyTrainingLoadData,
  mockSpikeTrainingLoadData,
  mockTrainingLoadData,
} from "./__fixtures__/weeks";
import { App } from "./App";
import { buildLoadSubtitle, type TrainingLoadDataArgs } from "./normalize";
import { type TrainingLoadData } from "./types";

const meta = preview.meta({ component: App });

/** What `buildDataArgs` gives a call with no arguments. */
const wholeBodyArgs: TrainingLoadDataArgs = { days: 84, runOnly: false };
const runOnlyArgs: TrainingLoadDataArgs = { days: 84, runOnly: true };
/** A call with a past `newest` (#80). */
const pastArgs: TrainingLoadDataArgs = {
  days: 84,
  runOnly: false,
  newest: "2026-06-24",
};

/** No run in the window: the chart is an EmptyState with no legend. */
const noRunsData: TrainingLoadData = {
  ...mockTrainingLoadData,
  weeks: [],
  takeaway: undefined,
  weeklyAverage: null,
  totals: {
    runs: 0,
    distanceKm: 0,
    timeHours: 0,
    elevationM: 0,
    load: 0,
    intensity: null,
    hrZoneRunsLeftOut: 0,
  },
};

/**
 * What tells the scopes apart on screen: the name of the load that is not from
 * runs, and the average load.
 */
const averageLoad = (data: TrainingLoadData) =>
  `average ${data.weeklyAverage!.load.toLocaleString()} a week`;
const wholeBodyLoad = averageLoad(mockTrainingLoadData);
const runOnlyLoad = averageLoad(mockRunOnlyTrainingLoadData);

/** The load bars and the trend line that the chart draws now. */
const loadBars = (root: HTMLElement) =>
  root.querySelectorAll(
    '.recharts-bar-rectangle path[fill*="var(--chart-load)"]',
  ).length;
const trendLines = (root: HTMLElement) =>
  root.querySelectorAll('path.recharts-line-curve[stroke="var(--chart-trend)"]')
    .length;

type HostApp = ReturnType<typeof useApp>["app"];
type CallServerTool = NonNullable<HostApp>["callServerTool"];

/** A fake host whose `get-training-load-data` answers from `pick(runOnly)`. */
const answering = (pick: (runOnly: boolean) => TrainingLoadData): HostApp =>
  ({
    callServerTool: async ({
      arguments: args,
    }: {
      arguments?: Record<string, unknown>;
    }) => ({
      content: [
        { type: "text", text: JSON.stringify(pick(Boolean(args?.runOnly))) },
      ],
    }),
    getHostCapabilities: () => undefined,
  }) as unknown as HostApp;

/**
 * A fake host app whose `callServerTool` answers `get-training-load-data`
 * from the two fixtures, keyed on `runOnly`. Same shape the real host
 * returns, so the pills' `useServerToolFetcher` fetch actually resolves in
 * Storybook instead of hanging on a null app.
 */
const toggleApp = answering((runOnly) =>
  runOnly ? mockRunOnlyTrainingLoadData : mockTrainingLoadData,
);

/** Every call the toggle host has answered, to prove a flip back is cached. */
let toggleCalls: Array<Record<string, unknown> | undefined> = [];
const countingApp = {
  callServerTool: async (...call: Parameters<CallServerTool>) => {
    toggleCalls.push(call[0].arguments);
    return toggleApp!.callServerTool(...call);
  },
  getHostCapabilities: () => undefined,
} as unknown as HostApp;

/**
 * `toggleApp`, except its first call rejects the way a host timeout does.
 * The story resets it before each run, so the switch always fails first and
 * only the retry gets through.
 */
let flakyCalls = 0;
const flakyApp = {
  callServerTool: async (...call: Parameters<CallServerTool>) => {
    flakyCalls += 1;
    if (flakyCalls === 1) {
      throw new Error("MCP error -32001: Request timed out");
    }
    return toggleApp!.callServerTool(...call);
  },
  getHostCapabilities: () => undefined,
} as unknown as HostApp;

/**
 * A fake host app whose call is still running: the server has sent one
 * progress message and no answer yet.
 */
const slowApp = {
  callServerTool: (
    _params: Parameters<CallServerTool>[0],
    options?: Parameters<CallServerTool>[1],
  ) => {
    options?.onprogress?.({ progress: 1, message: "Listed 200 activities" });
    return new Promise(() => {});
  },
  getHostCapabilities: () => undefined,
} as unknown as HostApp;

const mobile = mobileStory();
const desktop = desktopStory();

/** Whole-body load: the rides stack on the runs in the load panel. */
export const WholeBody = meta.story({
  ...desktop,
  args: { app: null, data: mockTrainingLoadData, dataArgs: wholeBodyArgs },
  play: async ({ canvas, canvasElement, userEvent }) => {
    // The card opens with a title (ljcl/strava-mcp#247): scrolled back in a transcript, a
    // bare chart cannot say which period it belongs to.
    await expect(canvas.getByText("Training load")).toBeVisible();
    await expect(
      canvas.getByText(buildLoadSubtitle(mockTrainingLoadData)),
    ).toBeVisible();
    // The pills open on the scope the data was summed over, and the load
    // panel names its sports and its average.
    await expect(
      canvas.getByRole("radio", { name: "Whole body" }),
    ).toHaveAttribute("aria-checked", "true");
    await expect(canvas.getByText(wholeBodyLoad)).toBeVisible();

    // Four numbers, each with its unit, and what is true on every call folded
    // away.
    await expect(canvas.getAllByRole("term").slice(0, 4)).toHaveLength(4);
    await expect(
      canvasElement.querySelectorAll("dl")[0]!.querySelectorAll("dt"),
    ).toHaveLength(4);
    await expect(canvas.getByText(/Load counts every sport/)).not.toBeVisible();

    // Two plots, each with one Y axis on its left.
    const plots = () => [
      ...canvasElement.querySelectorAll(".recharts-surface"),
    ];
    await waitFor(() => expect(plots()).toHaveLength(2));
    for (const plot of plots()) {
      const axes = plot.querySelectorAll(".recharts-yAxis");
      await expect(axes).toHaveLength(1);
      const grid = plot
        .querySelector(".recharts-cartesian-grid")!
        .getBoundingClientRect();
      await expect(axes[0]!.getBoundingClientRect().left).toBeLessThan(
        grid.left,
      );
      // The week in progress is dashed in both.
      await expect(
        plot.querySelectorAll('path[stroke-dasharray="3 2"]').length,
      ).toBeGreaterThan(0);
    }

    // The legend's Load toggle removes the load panel; the bars and the trend
    // line stay.
    const loadToggle = canvas.getByRole("button", { name: "Toggle Load" });
    await expect(loadToggle).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(loadToggle);

    await expect(loadToggle).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(plots()).toHaveLength(1));
    await expect(loadBars(canvasElement)).toBe(0);
    await expect(trendLines(canvasElement)).toBe(1);
  },
});

/** Run-only load: one colour of bar, and no other sport in the heading. */
export const RunOnly = meta.story({
  ...desktop,
  args: {
    app: null,
    data: mockRunOnlyTrainingLoadData,
    dataArgs: runOnlyArgs,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("radio", { name: "Runs only" }),
    ).toHaveAttribute("aria-checked", "true");
    await expect(canvas.getByText(runOnlyLoad)).toBeVisible();
    await expect(canvas.queryByText("Other sports")).toBeNull();
  },
});

/**
 * Switching scope both ways: "Runs only" fetches the other scope through the
 * fake host, with the mount's `days` and `runOnly` flipped; back to "Whole
 * body" is the mount data, never re-fetched; and "Runs only" again is the
 * cached fetch. The load panel follows the pill.
 */
export const Switching = meta.story({
  ...desktop,
  args: {
    app: countingApp,
    data: mockTrainingLoadData,
    dataArgs: wholeBodyArgs,
  },
  beforeEach: () => {
    toggleCalls = [];
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const pill = (name: string) => canvas.getByRole("radio", { name });
    await expect(canvas.getByText(wholeBodyLoad)).toBeVisible();
    await expect(canvas.getByText("Other sports")).toBeVisible();
    await waitFor(() => expect(loadBars(canvasElement)).toBeGreaterThan(0));
    const wholeBodyBars = loadBars(canvasElement);

    await userEvent.click(pill("Runs only"));
    await waitFor(() => expect(canvas.getByText(runOnlyLoad)).toBeVisible());
    await expect(pill("Runs only")).toHaveAttribute("aria-checked", "true");
    await expect(canvas.queryByText(wholeBodyLoad)).toBeNull();
    await expect(toggleCalls).toEqual([{ days: 84, runOnly: true }]);
    await expect(canvas.queryByText("Other sports")).toBeNull();
    await waitFor(() => expect(loadBars(canvasElement)).toBeGreaterThan(0));
    await expect(loadBars(canvasElement)).toBeLessThan(wholeBodyBars);

    await userEvent.click(pill("Whole body"));
    await waitFor(() => expect(canvas.getByText(wholeBodyLoad)).toBeVisible());
    await expect(canvas.queryByText(runOnlyLoad)).toBeNull();

    await userEvent.click(pill("Runs only"));
    await waitFor(() => expect(canvas.getByText(runOnlyLoad)).toBeVisible());
    await expect(toggleCalls).toHaveLength(1);
  },
});

/** Opened on runs only: "Whole body" is the scope fetched on demand. */
export const SwitchingFromRunOnly = meta.story({
  ...desktop,
  args: {
    app: toggleApp,
    data: mockRunOnlyTrainingLoadData,
    dataArgs: runOnlyArgs,
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText(runOnlyLoad)).toBeVisible();
    await userEvent.click(canvas.getByRole("radio", { name: "Whole body" }));
    await waitFor(() => expect(canvas.getByText(wholeBodyLoad)).toBeVisible());
    await expect(canvas.queryByText(runOnlyLoad)).toBeNull();
  },
});

/**
 * The panel under the chart gives each week its split and its longest run. A
 * week with runs but no HR zone times (6 Apr) shows no split, not 0%, and still
 * shows its longest run. The arrows step the weeks from the keyboard.
 */
export const IntensityAndLongRun = meta.story({
  ...desktop,
  args: { app: null, data: mockTrainingLoadData, dataArgs: wholeBodyArgs },
  play: async ({ canvas, userEvent }) => {
    const { intensity } = mockTrainingLoadData.totals;
    await expect(
      canvas.getByText("Easy time").nextElementSibling,
    ).toHaveTextContent(`${Math.round(intensity!.easyPct)}%`);

    const panel = canvas.getByRole("region", { name: "Selected week" });
    canvas.getByRole("button", { name: "Previous week" }).focus();
    const stepTo = async (heading: string) => {
      while (!panel.textContent?.includes(heading))
        await userEvent.keyboard("{Enter}");
    };
    const shares = () =>
      within(panel)
        .queryAllByRole("definition")
        .map((share) => share.textContent);

    const spike = mockTrainingLoadData.weeks[8]!.intensity!;
    await stepTo("Week of 25 May");
    await expect(shares()).toEqual(
      [spike.easyPct, spike.moderatePct, spike.hardPct].map(
        (pct) => `${Math.round(pct)}%`,
      ),
    );
    await expect(panel).toHaveTextContent(
      "Longest run 21.10 km, 39% of the week",
    );

    await stepTo("Week of 6 Apr");
    await expect(shares()).toEqual([]);
    await expect(panel).toHaveTextContent(
      "No run this week has heart rate zone times.",
    );
    await expect(panel).toHaveTextContent("Longest run 11.50 km");
  },
});

/** The same on a phone, where the split and the runs are folded away. */
export const IntensityAndLongRunMobile = meta.story({
  ...mobile,
  args: {
    app: null,
    data: mockTrainingLoadData,
    dataArgs: wholeBodyArgs,
    mode: "mobile",
  },
  play: async ({ canvas, userEvent }) => {
    const panel = within(canvas.getByRole("region", { name: "Selected week" }));
    await expect(panel.getByRole("list", { hidden: true })).not.toBeVisible();
    await userEvent.click(panel.getByText("2 runs · 75% easy"));
    await expect(panel.getByText("Moderate")).toBeVisible();
    await expect(panel.getByRole("list", { name: "Runs" })).toBeVisible();

    // It stays open for the next week, and closes again.
    await userEvent.click(
      canvas.getByRole("button", { name: "Previous week" }),
    );
    await expect(panel.getByText("Moderate")).toBeVisible();
    await userEvent.click(panel.getByText(/^4 runs/));
    await expect(panel.getByText("Moderate")).not.toBeVisible();
  },
});

export const SwitchingMobile = meta.story({
  ...Switching.input,
  ...mobile,
  args: { ...Switching.input.args, mode: "mobile" },
});

/**
 * The other scope fails to load. The card shows the error and a retry in
 * place of the stats and chart, never the first scope's numbers under the
 * second's pill, and the retry calls the tool again.
 */
export const SwitchingFails = meta.story({
  ...desktop,
  args: { app: flakyApp, data: mockTrainingLoadData, dataArgs: wholeBodyArgs },
  beforeEach: () => {
    flakyCalls = 0;
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("radio", { name: "Runs only" }));

    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(/Request timed out/),
    );
    await expect(canvas.queryByRole("status")).toBeNull();
    await expect(canvas.queryByText(wholeBodyLoad)).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: "Toggle Load" }),
    ).toBeNull();

    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(canvas.getByText(runOnlyLoad)).toBeVisible());
    await expect(flakyCalls).toBe(2);
  },
});

export const SwitchingFailsMobile = meta.story({
  ...SwitchingFails.input,
  ...mobile,
  args: { ...SwitchingFails.input.args, mode: "mobile" },
});

/**
 * The other scope is slow to load. The skeleton stands in for the stats and
 * chart and shows the server's latest progress line.
 */
export const SwitchingSlow = meta.story({
  ...desktop,
  args: { app: slowApp, data: mockTrainingLoadData, dataArgs: wholeBodyArgs },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("radio", { name: "Runs only" }));

    await waitFor(() =>
      expect(canvas.getByRole("status")).toHaveTextContent(
        "Listed 200 activities",
      ),
    );
    await expect(canvas.queryByText(wholeBodyLoad)).toBeNull();
    // The subtitle falls back to the requested window rather than keep the
    // other scope's weeks.
    await expect(canvas.getByText("Last 84 days")).toBeVisible();
  },
});

/** The training load card, with a `set-scope` button per call. */
function ModelDrivenLoad({
  data,
  mode,
  ...driven
}: {
  host: HostApp;
  mode?: "mobile" | "desktop";
  data: TrainingLoadData;
  calls: ToolCall[];
}) {
  return (
    <ModelDriven tool="set-scope" {...driven}>
      {(app, registry) => (
        <App
          app={app}
          data={data}
          dataArgs={wholeBodyArgs}
          mode={mode}
          viewToolRegistry={registry}
        />
      )}
    </ModelDriven>
  );
}

const runsOnlyWithoutLoad: ToolCall = {
  id: "call-runs-without-load",
  label: "call set-scope with runs only and load hidden",
  args: { scope: "runOnly", hide: ["load"] },
};
const runsOnly: ToolCall = {
  id: "call-runs-only",
  label: "call set-scope with runs only",
  args: { scope: "runOnly" },
};
const wholeBody: ToolCall = {
  id: "call-whole-body",
  label: "call set-scope with whole body",
  args: { scope: "wholeBody" },
};
const hideTrend: ToolCall = {
  id: "call-hide-trend",
  label: "call set-scope hiding trend",
  args: { hide: ["trend"] },
};

/**
 * The model switches the scope and hides a series. Asserted through what the
 * athlete would see (the scope pill, the legend, the drawn lines, the scope
 * note) and what the model is told (the reply and the context summary). The
 * scope switch goes through the same keyed fetch as the pill.
 */
export const ModelDrivenScope = meta.story({
  ...desktop,
  tags: ["!autodocs"],
  args: { app: null, data: mockTrainingLoadData, dataArgs: wholeBodyArgs },
  render: () => (
    <ModelDrivenLoad
      host={toggleApp}
      data={mockTrainingLoadData}
      calls={[
        runsOnlyWithoutLoad,
        {
          id: "call-trend-both-ways",
          label: "call set-scope showing and hiding trend",
          args: { show: ["trend"], hide: ["trend"] },
        },
        {
          id: "call-whole-body-with-load",
          label: "call set-scope with whole body and load shown",
          args: { scope: "wholeBody", show: ["load"] },
        },
        {
          id: "call-hide-warnings",
          label: "call set-scope hiding the warnings",
          args: { hide: ["warnings"] },
        },
      ]}
    />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, summary, isError, button } = modelDrivenProbes(canvasElement);
    const pill = (name: string) => canvas.getByRole("radio", { name });
    const load = () => canvas.getByRole("button", { name: "Toggle Load" });
    const warningBars = () =>
      canvasElement.querySelectorAll(
        '.recharts-bar-rectangle path[fill="var(--chart-warning)"]',
      ).length;

    await expect(pill("Whole body")).toHaveAttribute("aria-checked", "true");
    // ResponsiveContainer needs a resize tick before the chart mounts.
    await waitFor(() => expect(loadBars(canvasElement)).toBeGreaterThan(0));

    // Runs only with load hidden: the pill follows, the other scope is
    // fetched by the keyed store, and the load panel leaves the chart. The
    // scope has not arrived when the call lands, so the reply says it is
    // switching rather than showing.
    await userEvent.click(button("call-runs-without-load"));
    await waitFor(() =>
      expect(said()).toBe(
        "Switching to runs only; it is still loading. Hidden: load.",
      ),
    );
    await expect(isError()).toBe(false);
    await expect(pill("Runs only")).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(trendLines(canvasElement)).toBe(1));
    await expect(load()).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(loadBars(canvasElement)).toBe(0));
    // The model is told what the card now shows once the debounce fires.
    await waitFor(
      async () => {
        await expect(summary()).toContain("runs only.");
        await expect(summary()).toContain("Hidden series: load.");
      },
      { timeout: 3000 },
    );

    // A series both shown and hidden is refused by name and changes nothing.
    await userEvent.click(button("call-trend-both-ways"));
    await waitFor(() =>
      expect(said()).toBe("Cannot both show and hide trend."),
    );
    await expect(isError()).toBe(true);
    await expect(
      canvas.getByRole("button", { name: "Toggle 3-week trend" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(pill("Runs only")).toHaveAttribute("aria-checked", "true");

    // Back to whole body with load shown: the mount data is held, so the
    // chart is on screen and the reply may say it is showing.
    await userEvent.click(button("call-whole-body-with-load"));
    await waitFor(() =>
      expect(said()).toBe("Showing whole body. Nothing hidden."),
    );
    await expect(pill("Whole body")).toHaveAttribute("aria-checked", "true");
    await expect(load()).toHaveAttribute("aria-pressed", "true");
    await expect(canvas.getByText(wholeBodyLoad)).toBeVisible();
    await waitFor(() => expect(loadBars(canvasElement)).toBeGreaterThan(0));

    // The warning highlight leaves the bars it recoloured.
    await waitFor(() => expect(warningBars()).toBeGreaterThan(0));
    await userEvent.click(button("call-hide-warnings"));
    await waitFor(() =>
      expect(said()).toBe("Showing whole body. Hidden: warnings."),
    );
    await waitFor(() => expect(warningBars()).toBe(0));

    // The other scope is held by now, so a switch to it is "showing" too.
    await userEvent.click(button("call-runs-without-load"));
    await waitFor(() =>
      expect(said()).toBe("Showing runs only. Hidden: load, warnings."),
    );
  },
});

/**
 * A phone card lists only what is hidden, and a press brings it back. The
 * canvas is wide, because the buttons that stand in for the model are too small
 * for the phone checks.
 */
export const HiddenSeriesMobile = meta.story({
  ...desktop,
  tags: ["!autodocs"],
  args: { app: null, data: mockTrainingLoadData, dataArgs: wholeBodyArgs },
  render: () => (
    <ModelDrivenLoad
      host={toggleApp}
      data={mockTrainingLoadData}
      mode="mobile"
      calls={[runsOnlyWithoutLoad, wholeBody]}
    />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { button } = modelDrivenProbes(canvasElement);
    const load = () => canvas.queryByRole("button", { name: "Toggle Load" });
    await waitFor(() => expect(loadBars(canvasElement)).toBeGreaterThan(0));
    await expect(load()).toBeNull();

    await userEvent.click(button("call-runs-without-load"));
    await waitFor(() => expect(load()).not.toBeNull());
    await expect(loadBars(canvasElement)).toBe(0);

    await userEvent.click(load()!);
    await waitFor(() => expect(loadBars(canvasElement)).toBeGreaterThan(0));
    await expect(load()).toBeNull();
  },
});

/**
 * The scope the model asks for is still loading: the state is kept and the
 * reply says it is switching, never that it is showing. The hidden series is
 * still hidden once the athlete is back on a chart.
 */
export const ModelDrivenScopeLoading = meta.story({
  ...desktop,
  tags: ["!autodocs"],
  args: { app: null, data: mockTrainingLoadData, dataArgs: wholeBodyArgs },
  render: () => (
    <ModelDrivenLoad
      host={slowApp}
      data={mockTrainingLoadData}
      calls={[runsOnlyWithoutLoad, wholeBody]}
    />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, isError, button } = modelDrivenProbes(canvasElement);

    await userEvent.click(button("call-runs-without-load"));
    await waitFor(() =>
      expect(said()).toBe(
        "Switching to runs only; it is still loading. Hidden: load.",
      ),
    );
    await expect(isError()).toBe(false);
    await waitFor(() =>
      expect(canvas.getByRole("status")).toHaveTextContent(
        "Listed 200 activities",
      ),
    );

    await userEvent.click(button("call-whole-body"));
    await waitFor(() =>
      expect(said()).toBe("Showing whole body. Hidden: load."),
    );
    await expect(
      canvas.getByRole("button", { name: "Toggle Load" }),
    ).toHaveAttribute("aria-pressed", "false");
  },
});

/**
 * The scope the model asked for fails to load: the reply is an error carrying
 * what the card shows, the series change is kept, and the athlete's retry
 * brings the chart back with it.
 */
export const ModelDrivenScopeFails = meta.story({
  ...desktop,
  tags: ["!autodocs"],
  args: { app: null, data: mockTrainingLoadData, dataArgs: wholeBodyArgs },
  beforeEach: () => {
    flakyCalls = 0;
  },
  render: () => (
    <ModelDrivenLoad
      host={flakyApp}
      data={mockTrainingLoadData}
      calls={[runsOnly, hideTrend]}
    />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, isError, button } = modelDrivenProbes(canvasElement);

    await userEvent.click(button("call-runs-only"));
    await waitFor(() =>
      expect(said()).toBe(
        "Switching to runs only; it is still loading. Nothing hidden.",
      ),
    );
    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(/Request timed out/),
    );

    await userEvent.click(button("call-hide-trend"));
    await waitFor(() =>
      expect(said()).toBe(
        "Runs only failed to load: MCP error -32001: Request timed out. The card shows the error with a retry. Hidden: trend.",
      ),
    );
    await expect(isError()).toBe(true);

    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(canvas.getByText(runOnlyLoad)).toBeVisible());
    await expect(
      canvas.getByRole("button", { name: "Toggle 3-week trend" }),
    ).toHaveAttribute("aria-pressed", "false");
  },
});

/**
 * A window with no runs has no chart and no legend, so a series change is
 * refused with nothing changed. A scope on its own is accepted, and the reply says no chart is drawn.
 */
export const ModelDrivenScopeNoRuns = meta.story({
  ...desktop,
  tags: ["!autodocs"],
  args: { app: null, data: noRunsData, dataArgs: wholeBodyArgs },
  render: () => (
    <ModelDrivenLoad
      host={answering((runOnly) =>
        runOnly
          ? { ...noRunsData, runOnly: true, source: "computed" }
          : noRunsData,
      )}
      data={noRunsData}
      calls={[hideTrend, runsOnly]}
    />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, isError, button } = modelDrivenProbes(canvasElement);

    await expect(canvas.getByText("No runs in this period.")).toBeVisible();
    await userEvent.click(button("call-hide-trend"));
    await waitFor(() =>
      expect(said()).toBe(
        "Whole body has no runs in this period, so there is no chart to show or hide series on. Nothing was changed.",
      ),
    );
    await expect(isError()).toBe(true);

    await userEvent.click(button("call-runs-only"));
    await waitFor(() =>
      expect(said()).toBe(
        "Switching to runs only; it is still loading. Nothing hidden.",
      ),
    );
    await waitFor(() =>
      expect(canvas.getByRole("radio", { name: "Runs only" })).toBeVisible(),
    );
    await userEvent.click(button("call-runs-only"));
    await waitFor(() =>
      expect(said()).toBe(
        "Showing runs only: no runs in this period, so no chart is drawn.",
      ),
    );
  },
});

/**
 * Interaction test (ljcl/strava-mcp#164): the legend's trend toggle removes the
 * rolling trend line while the bars of both panels stay.
 */
export const LegendToggleHidesTrend = meta.story({
  ...desktop,
  args: { app: null, data: mockTrainingLoadData, dataArgs: wholeBodyArgs },
  play: async ({ canvas, canvasElement, userEvent }) => {
    // ResponsiveContainer needs a resize tick before the chart mounts.
    await waitFor(() => expect(trendLines(canvasElement)).toBe(1));

    const trendToggle = canvas.getByRole("button", {
      name: "Toggle 3-week trend",
    });
    await expect(trendToggle).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(trendToggle);

    await expect(trendToggle).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(trendLines(canvasElement)).toBe(0));
    await expect(
      canvasElement.querySelectorAll('path[fill="var(--chart-distance)"]')
        .length,
    ).toBeGreaterThan(0);
    await expect(loadBars(canvasElement)).toBeGreaterThan(0);
  },
});

/**
 * Last week was a volume spike: the card says so first, with the number it is
 * against, and marks the week in the chart.
 */
export const VolumeSpike = meta.story({
  ...desktop,
  args: { app: null, data: mockSpikeTrainingLoadData, dataArgs: wholeBodyArgs },
  play: async ({ canvas, canvasElement }) => {
    await expect(
      canvas.getByText(mockSpikeTrainingLoadData.takeaway!.text),
    ).toBeVisible();
    // Named beside the panel, and marked by more than its color.
    await expect(canvas.getByText("Spike")).toBeVisible();
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll(".recharts-label-list path"),
      ).toHaveLength(1),
    );
  },
});

export const VolumeSpikeMobile = meta.story({
  ...VolumeSpike.input,
  ...mobile,
  args: { ...VolumeSpike.input.args, mode: "mobile" },
});

/** A ride with no load: the notice is on the card, and its week says so too. */
export const MissingLoad = meta.story({
  ...desktop,
  args: { app: null, data: mockMissingLoadData, dataArgs: wholeBodyArgs },
  play: async ({ canvas, userEvent }) => {
    await expect(
      canvas.getByText(mockMissingLoadData.notices![0]!.text),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Previous week" }),
    );
    await expect(
      canvas.getByText(/^No training load for 18 Jun "Lunch ride"/),
    ).toBeVisible();
  },
});

export const MissingLoadMobile = meta.story({
  ...MissingLoad.input,
  ...mobile,
  parameters: {
    ...mobile.parameters,
    tallCard: "a notice, and the week that it is about",
  },
  args: { ...MissingLoad.input.args, mode: "mobile" },
});

/**
 * A feed from before the card sentences: no takeaway and no weekly average, no
 * list of runs, and the text tool's own warning as the notice.
 */
export const OldFeedMobile = meta.story({
  ...mobile,
  parameters: {
    ...mobile.parameters,
    tallCard: "an older feed's warning is a paragraph",
  },
  args: {
    app: null,
    data: mockOldTrainingLoadData,
    dataArgs: wholeBodyArgs,
    mode: "mobile",
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByText("Average")).toBeNull();
    await expect(canvas.getByText(/18 Jun "Lunch ride"/)).toBeVisible();
    await expect(canvas.getByText("2 runs · 75% easy")).toBeVisible();
  },
});

/** No activity at all in the window. */
export const NoRunsMobile = meta.story({
  ...mobile,
  args: {
    app: null,
    data: noRunsData,
    dataArgs: wholeBodyArgs,
    mode: "mobile",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No runs in this period.")).toBeVisible();
    await expect(canvas.queryByRole("region")).toBeNull();
  },
});

/**
 * A past window (#80): `newest` cut the last week off on a Wednesday. The
 * chart calls its dashed bars a partial week, not this week so far, and the
 * other scope is fetched for the same `newest`.
 */
export const PastWindow = meta.story({
  ...desktop,
  args: {
    app: countingApp,
    data: mockPastTrainingLoadData,
    dataArgs: pastArgs,
  },
  beforeEach: () => {
    toggleCalls = [];
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("Dashed: partial week")).toBeVisible();
    await expect(canvas.queryByText(/this week so far/i)).toBeNull();
    // The subtitle ends on the window's last day, year included.
    await expect(
      canvas.getByText(buildLoadSubtitle(mockPastTrainingLoadData)),
    ).toBeVisible();
    await expect(canvas.getByText(/to 24 Jun 2026 · /)).toBeVisible();

    await userEvent.click(canvas.getByRole("radio", { name: "Runs only" }));
    await waitFor(() => expect(canvas.getByText(runOnlyLoad)).toBeVisible());
    await expect(toggleCalls).toEqual([
      { days: 84, runOnly: true, newest: "2026-06-24" },
    ]);
  },
});

export const MobilePastWindow = meta.story({
  args: {
    app: null,
    data: mockPastTrainingLoadData,
    dataArgs: pastArgs,
    mode: "mobile",
  },
  ...mobile,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Partial")).toBeVisible();
  },
});

export const Dark = meta.story({
  ...desktop,
  args: { app: null, data: mockTrainingLoadData, dataArgs: wholeBodyArgs },
  globals: { ...desktop.globals, ...darkGlobals },
});

export const MobileWholeBody = meta.story({
  args: {
    app: null,
    data: mockTrainingLoadData,
    dataArgs: wholeBodyArgs,
    mode: "mobile",
  },
  ...mobile,
});

export const MobileRunOnly = meta.story({
  args: {
    app: null,
    data: mockRunOnlyTrainingLoadData,
    dataArgs: runOnlyArgs,
    mode: "mobile",
  },
  ...mobile,
});

/** The week panel opens on the newest week, and a press on a column moves it. */
export const WeekPanelMobile = meta.story({
  ...mobile,
  args: {
    app: null,
    data: mockTrainingLoadData,
    dataArgs: wholeBodyArgs,
    mode: "mobile",
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const panel = within(canvas.getByRole("region", { name: "Selected week" }));
    await expect(panel.getByText("Week of 22 Jun")).toBeVisible();
    await expect(panel.getByText("In progress")).toBeVisible();
    const bars = () => canvasElement.querySelectorAll(".recharts-rectangle");
    await waitFor(() => expect(bars().length).toBeGreaterThan(8));

    // The volume spike: its reason and its runs stay on screen.
    const spike = mockTrainingLoadData.weeks.find((w) => w.warning)!;
    const box = canvasElement
      .querySelector('.recharts-rectangle[fill="var(--chart-warning)"]')!
      .getBoundingClientRect();
    const surface = canvasElement.querySelector(".recharts-surface")!;
    const plot = surface.getBoundingClientRect();
    await userEvent.pointer({
      keys: "[MouseLeft]",
      target: surface,
      coords: {
        clientX: box.x + box.width / 2,
        clientY: plot.y + plot.height / 2,
      },
    });
    await expect(
      await panel.findByText(spike.warningReasons[0]!, { exact: false }),
    ).toBeVisible();
    await userEvent.click(panel.getByText(/^6 runs/));
    await expect(panel.getAllByRole("listitem")).toHaveLength(spike.runs);
    await userEvent.click(panel.getByText(/^6 runs/));

    // A press on an axis is no week: the chosen one stays.
    await userEvent.click(canvas.getByRole("button", { name: "Next week" }));
    await expect(panel.getByText("Week of 1 Jun")).toBeVisible();
    await userEvent.pointer({
      keys: "[MouseLeft]",
      target: surface,
      coords: { clientX: plot.x + 4, clientY: plot.y + plot.height / 2 },
    });
    await expect(panel.getByText("Week of 1 Jun")).toBeVisible();

    // The last week keeps the focus on the button.
    const next = canvas.getByRole("button", { name: "Next week" });
    while (next.getAttribute("aria-disabled") !== "true")
      await userEvent.click(next);
    await userEvent.click(next);
    await expect(next).toHaveFocus();
  },
});

/** A week with no run says so; the arrows reach it from the keyboard. */
export const WeekPanelNoRunsMobile = meta.story({
  ...mobile,
  args: {
    app: null,
    data: {
      ...mockTrainingLoadData,
      weeks: mockTrainingLoadData.weeks.slice(0, 6),
    },
    dataArgs: wholeBodyArgs,
    mode: "mobile",
  },
  play: async ({ canvas, userEvent }) => {
    const ride = mockTrainingLoadData.weeks[4]!;
    canvas.getByRole("button", { name: "Previous week" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("No runs this week.")).toBeVisible();
    await expect(canvas.queryByRole("list", { name: "Runs" })).toBeNull();
    // The one sport of the week is not a run, so the panel names it.
    await expect(canvas.getByText("Ride load")).toHaveTextContent(
      `Ride load ${ride.load}`,
    );
  },
});

/** The chart has half of the height, and the list under it scrolls (#625). */
export const Fullscreen = meta.story({
  ...fullscreenStory("portrait", { scrolls: true }),
  args: {
    app: null,
    data: mockTrainingLoadData,
    dataArgs: wholeBodyArgs,
    mode: "mobile",
  },
});

export const FullscreenLandscape = meta.story({
  ...fullscreenStory("landscape", { scrolls: true }),
  args: {
    app: null,
    data: mockTrainingLoadData,
    dataArgs: wholeBodyArgs,
    mode: "mobile",
  },
});

export const FullscreenPanel = meta.story({
  ...fullscreenStory("panel", { scrolls: true }),
  args: {
    app: null,
    data: mockTrainingLoadData,
    dataArgs: wholeBodyArgs,
    mode: "mobile",
  },
});

/** A tap on a run asks Claude to open it (#623), and the row stays usable. */
export const AskAboutRunMobile = meta.story({
  ...mobile,
  parameters: { ...mobile.parameters, tallCard: "the week is unfolded" },
  args: {
    app: askingApp(),
    data: mockTrainingLoadData,
    dataArgs: wholeBodyArgs,
    mode: "mobile",
  },
  play: async ({ canvas, userEvent }) => {
    asked.length = 0;
    const run = mockTrainingLoadData.weeks.at(-1)!.runList![0]!;
    await userEvent.click(canvas.getByText(/^2 runs/));
    const row = canvas.getByRole("button", {
      name: new RegExp(`^Ask Claude to open ${run.name}`),
    });
    await userEvent.click(row);
    await expect(
      await canvas.findByText("Continue in the chat."),
    ).toBeVisible();
    await expect(asked).toHaveLength(1);
    await expect(asked[0]).toContain(`(activity ${run.id})`);
    await userEvent.click(row);
    await waitFor(() => expect(asked).toHaveLength(2));
  },
});

/** The ask button is about the chosen week, in the scope on screen. */
export const AskAboutWeek = meta.story({
  ...desktop,
  args: {
    app: askingApp(),
    data: mockRunOnlyTrainingLoadData,
    dataArgs: runOnlyArgs,
  },
  play: async ({ canvas, userEvent }) => {
    asked.length = 0;
    await userEvent.click(
      canvas.getByRole("button", { name: "Previous week" }),
    );
    await userEvent.click(
      canvas.getByRole("button", {
        name: "Ask Claude about the week of 15 Jun",
      }),
    );
    await waitFor(() => expect(asked).toHaveLength(1));
    await expect(asked[0]).toBe(
      "What training did I do in the week of 2026-06-15, and how does it compare with my usual week? Count run load only.",
    );
  },
});

/** The host turned the message down: the card says that it did not go. */
export const AskAboutRunRefusedMobile = meta.story({
  ...mobile,
  parameters: { ...mobile.parameters, tallCard: "the week is unfolded" },
  args: {
    app: askingApp(true),
    data: mockTrainingLoadData,
    dataArgs: wholeBodyArgs,
    mode: "mobile",
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByText(/^2 runs/));
    await userEvent.click(
      canvas.getAllByRole("button", { name: /^Ask Claude to open/ })[0]!,
    );
    await expect(
      await canvas.findByText(/did not go to the chat/),
    ).toBeVisible();
  },
});

/** A host without messages: the runs are plain rows, with no ask button. */
export const NoMessagesMobile = meta.story({
  ...mobile,
  parameters: { ...mobile.parameters, tallCard: "the week is unfolded" },
  args: {
    app: toggleApp,
    data: mockTrainingLoadData,
    dataArgs: wholeBodyArgs,
    mode: "mobile",
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByText(/^2 runs/));
    await expect(canvas.getByRole("list", { name: "Runs" })).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: /Ask Claude/ }),
    ).toBeNull();
    await expect(canvas.queryByText(/Press a run/)).toBeNull();
  },
});
