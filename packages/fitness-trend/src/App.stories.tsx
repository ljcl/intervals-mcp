import { formatShortDate } from "@intervals-mcp/data";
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
import { expect, waitFor } from "storybook/test";
import {
  mockBaseArgs,
  mockCalendarProjectionData,
  mockEmptyCalendarData,
  mockFitnessTrendData,
  mockFreshData,
  mockNoLoadData,
  mockOldFeedData,
  mockPastFitnessTrendData,
  mockPercentData,
  mockPlannedLoadsData,
  mockPlanThenLoadsData,
  mockPlanThenRestData,
  mockRestProjectionData,
  mockRunOnlyFitnessTrendData,
  mockTypicalData,
} from "./__fixtures__/trend";
import { App } from "./App";
import { buildTrendSubtitle } from "./normalize";
import { type FitnessTrendData } from "./types";

const meta = preview.meta({ component: App });

/** What a play function gets, for one that two stories share. */
type PlayContext = Parameters<
  NonNullable<(typeof WholeBody)["input"]["play"]>
>[0];

/**
 * The dashed lines where a projection starts and where its plan ends, in the
 * first panel, with no text in the plot: a name there covered the last weeks.
 */
const projectionLines = async (root: HTMLElement, lines: number) => {
  const plot = () => root.querySelector(".recharts-surface")!;
  await waitFor(() =>
    expect(
      plot().querySelectorAll(
        '.recharts-reference-line-line[stroke-dasharray="5 4"]',
      ),
    ).toHaveLength(lines),
  );
  await expect(
    plot().querySelectorAll(".recharts-reference-line text"),
  ).toHaveLength(0);
};

/** A phone card that is taller than one screen, and why. */
const tallMobileStory = (tallCard: string) => {
  const story = mobileStory();
  return { ...story, parameters: { ...story.parameters, tallCard } };
};
const mobileTaper = tallMobileStory(
  "lists the weeks of the taper plan under the chart",
);
const mobilePlanEnd = tallMobileStory(
  "the note on where the plan ends is several lines long",
);

/**
 * A fake host app whose `callServerTool` answers `get-fitness-trend-data`
 * from the two fixtures below, keyed on `runOnly`. Same shape the real host
 * returns, so the toggle's `useServerToolFetcher` fetch actually resolves in
 * Storybook instead of hanging on a null app.
 */
const toggleApp = {
  callServerTool: async ({
    arguments: args,
  }: {
    arguments?: Record<string, unknown>;
  }) => {
    const data = args?.runOnly
      ? mockRunOnlyFitnessTrendData
      : mockFitnessTrendData;
    return { content: [{ type: "text", text: JSON.stringify(data) }] };
  },
  getHostCapabilities: () => undefined,
} as unknown as ReturnType<typeof useApp>["app"];

type CallServerTool = NonNullable<
  ReturnType<typeof useApp>["app"]
>["callServerTool"];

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
} as unknown as ReturnType<typeof useApp>["app"];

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
} as unknown as ReturnType<typeof useApp>["app"];

/**
 * Ninety days of build ending deep in fatigue, with a three-week taper solved
 * to land on form +12 on race day: the dashed continuation and the plan list
 * are two views of one server-side solve.
 */
export const WholeBody = meta.story({
  ...desktopStory(),
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    // The card opens with a title (ljcl/strava-mcp#247): scrolled back in a transcript, a
    // bare chart cannot say which window it belongs to.
    await expect(canvas.getByText("Fitness trend")).toBeVisible();
    await expect(
      canvas.getByText(buildTrendSubtitle(mockFitnessTrendData)),
    ).toBeVisible();
    // The plan reads in words as well as curves.
    await expect(canvas.getByText(/Plan to/)).toBeVisible();
    await expect(canvas.getByText("29 Jun – 5 Jul")).toBeVisible();
    await expect(
      canvas
        .getAllByRole("listitem")
        .map((row) => row.textContent)
        .slice(0, 1),
    ).toEqual(["29 Jun – 5 Jul295 load, 42.2 a day, 83% of recent"]);
    // Scope toggle: whole body is active, and it says where the numbers came from.
    await expect(
      canvas.getByRole("radio", { name: "Whole body" }),
    ).toHaveAttribute("aria-checked", "true");
    await expect(canvas.getByText(/From intervals.icu/)).toBeVisible();
    // Form is first, and the heading of its panel says where the plan takes it.
    await expect(canvas.getAllByRole("term")[0]).toHaveTextContent("Form");
    await expect(canvas.getByText("+12 on 19 Jul")).toBeVisible();
    // Each panel has one Y axis.
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll(".recharts-yAxis-tick-labels"),
      ).toHaveLength(2),
    );
    // What is true on every call is folded away.
    await expect(canvas.getByText(/Load counts every sport/)).not.toBeVisible();
    await userEvent.click(canvas.getByText("About these numbers"));
    await expect(canvas.getByText(/Load counts every sport/)).toBeVisible();
  },
});

/**
 * `runOnly: true` from the start (the tool call's own default): the toggle
 * opens on "Runs only", and the source line says that it is computed here.
 */
export const RunsOnly = meta.story({
  ...desktopStory(),
  args: {
    app: null,
    data: mockRunOnlyFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: true,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("radio", { name: "Runs only" }),
    ).toHaveAttribute("aria-checked", "true");
    await expect(canvas.getByText(/Computed locally/)).toBeVisible();
    // Run-only has no taper solved in this fixture, only a rest projection.
    await expect(canvas.queryByText(/Plan to/)).toBeNull();
  },
});

/**
 * Switching scope: clicking "Runs only" fetches and caches the other scope
 * through the fake host app above; switching back to "Whole body" is instant
 * (the original mount data, never re-fetched) and still shows the taper plan.
 */
export const Switching = meta.story({
  ...desktopStory(),
  args: {
    app: toggleApp,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/From intervals.icu/)).toBeVisible();
    await expect(canvas.getByText(/Plan to/)).toBeVisible();

    const runsOnly = canvas.getByRole("radio", { name: "Runs only" });
    runsOnly.click();

    await waitFor(() =>
      expect(canvas.getByText(/Computed locally/)).toBeVisible(),
    );
    await expect(canvas.queryByText(/Plan to/)).toBeNull();

    // Switching back to whole body is instant: the mount data is cached,
    // not re-fetched, and the taper plan reappears.
    const wholeBody = canvas.getByRole("radio", { name: "Whole body" });
    wholeBody.click();
    await waitFor(() =>
      expect(canvas.getByText(/From intervals.icu/)).toBeVisible(),
    );
    await expect(canvas.getByText(/Plan to/)).toBeVisible();
  },
});

const switchingFails = {
  args: {
    app: flakyApp,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  beforeEach: () => {
    flakyCalls = 0;
  },
  play: async ({ canvas, userEvent }: PlayContext) => {
    await userEvent.click(canvas.getByRole("radio", { name: "Runs only" }));

    await waitFor(() =>
      expect(canvas.getByRole("alert")).toHaveTextContent(/Request timed out/),
    );
    await expect(canvas.queryByRole("status")).toBeNull();

    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(canvas.getByText(/Computed locally/)).toBeVisible(),
    );
    await expect(flakyCalls).toBe(2);
  },
};

/**
 * The other scope fails to load (#55). The card shows the error and a retry
 * instead of an endless skeleton, and the retry calls the tool again.
 */
export const SwitchingFails = meta.story({
  ...desktopStory(),
  ...switchingFails,
});

export const SwitchingFailsMobile = meta.story({
  ...mobileStory(),
  ...switchingFails,
  args: { ...switchingFails.args, mode: "mobile" },
});

/**
 * The other scope is slow to load. The skeleton shows the server's latest
 * progress line, so the wait says what is happening.
 */
export const SwitchingSlow = meta.story({
  ...desktopStory(),
  args: {
    app: slowApp,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("radio", { name: "Runs only" }));

    await waitFor(() =>
      expect(canvas.getByRole("status")).toHaveTextContent(
        "Listed 200 activities",
      ),
    );
  },
});

/** The fitness card, with a `set-scope` button per call. */
function ModelDrivenFitness({
  data,
  ...driven
}: {
  host: ReturnType<typeof useApp>["app"];
  data: FitnessTrendData;
  calls: ToolCall[];
}) {
  return (
    <ModelDriven tool="set-scope" {...driven}>
      {(app, registry) => (
        <App
          app={app}
          data={data}
          baseArgs={mockBaseArgs}
          initialRunOnly={false}
          viewToolRegistry={registry}
        />
      )}
    </ModelDriven>
  );
}

const runsOnlyWithoutFatigue: ToolCall = {
  id: "call-runs-without-fatigue",
  label: "call set-scope with runs only and fatigue hidden",
  args: { scope: "runOnly", hide: ["fatigue"] },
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
const hideForm: ToolCall = {
  id: "call-hide-form",
  label: "call set-scope hiding form",
  args: { hide: ["form"] },
};
const hideFatigue: ToolCall = {
  id: "call-hide-fatigue",
  label: "call set-scope hiding fatigue",
  args: { hide: ["fatigue"] },
};

/**
 * The model switches the scope and hides a series. Asserted through what the
 * athlete would see (the scope pill, the panels, the legend, the drawn lines, the plan
 * list) and what the model is told (the reply and the context summary). The
 * scope switch goes through the same keyed fetch as the pill, answered by
 * `toggleApp`.
 */
export const ModelDrivenScope = meta.story({
  ...desktopStory(),
  tags: ["!autodocs"],
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  render: () => (
    <ModelDrivenFitness
      host={toggleApp}
      data={mockFitnessTrendData}
      calls={[
        runsOnlyWithoutFatigue,
        {
          id: "call-form-both-ways",
          label: "call set-scope showing and hiding form",
          args: { show: ["form"], hide: ["form"] },
        },
        {
          id: "call-whole-body-with-fatigue",
          label: "call set-scope with whole body and fatigue shown",
          args: { scope: "wholeBody", show: ["fatigue"] },
        },
        {
          id: "call-hide-plan",
          label: "call set-scope hiding the plan",
          args: { hide: ["plan"] },
        },
      ]}
    />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, summary, isError, button } = modelDrivenProbes(canvasElement);
    const curveCount = () =>
      canvasElement.querySelectorAll("path.recharts-line-curve").length;
    const pill = (name: string) => canvas.getByRole("radio", { name });
    const fatigue = () =>
      canvas.queryByRole("button", { name: "Toggle Fatigue" });
    const panel = (name: string | RegExp) =>
      canvas.queryByRole("heading", { name });

    await expect(pill("Whole body")).toHaveAttribute("aria-checked", "true");
    await expect(panel("Fitness Fatigue")).toBeVisible();
    await expect(fatigue()).toBeNull();
    // ResponsiveContainer needs a resize tick before the chart mounts.
    await waitFor(() => expect(curveCount()).toBe(5));

    // Runs only with fatigue hidden: the pill follows, the other scope is
    // fetched by the keyed store, and the fatigue line and its dashed
    // continuation leave the chart. The scope has not arrived when the call
    // lands, so the reply says it is switching rather than showing.
    await userEvent.click(button("call-runs-without-fatigue"));
    await waitFor(() =>
      expect(said()).toBe(
        "Switching to runs only; it is still loading. Hidden: fatigue.",
      ),
    );
    await expect(isError()).toBe(false);
    await expect(pill("Runs only")).toHaveAttribute("aria-checked", "true");
    await waitFor(() =>
      expect(canvas.getByText(/Computed locally/)).toBeVisible(),
    );
    await expect(fatigue()).toHaveAttribute("aria-pressed", "false");
    await expect(panel("Fitness")).toBeVisible();
    await waitFor(() => expect(curveCount()).toBe(3));
    // The model is told what the card now shows once the debounce fires.
    await waitFor(
      async () => {
        await expect(summary()).toContain(
          "Scope: runs only, computed locally.",
        );
        await expect(summary()).toContain("Hidden series: fatigue.");
      },
      { timeout: 3000 },
    );

    // A series both shown and hidden is refused by name and changes nothing.
    await userEvent.click(button("call-form-both-ways"));
    await waitFor(() => expect(said()).toBe("Cannot both show and hide form."));
    await expect(isError()).toBe(true);
    await expect(panel(/^Form/)).toBeVisible();
    await expect(pill("Runs only")).toHaveAttribute("aria-checked", "true");

    // Back to whole body with fatigue shown: the mount data is held, so the
    // chart is on screen and the reply may say it is showing.
    await userEvent.click(button("call-whole-body-with-fatigue"));
    await waitFor(() =>
      expect(said()).toBe("Showing whole body. Nothing hidden."),
    );
    await expect(pill("Whole body")).toHaveAttribute("aria-checked", "true");
    await expect(fatigue()).toBeNull();
    await expect(panel("Fitness Fatigue")).toBeVisible();
    await expect(canvas.getByText(/From intervals.icu/)).toBeVisible();
    await waitFor(() => expect(curveCount()).toBe(5));

    // The plan answers to the name it carries on screen, and takes its week
    // list with it.
    await expect(canvas.getByText(/Plan to/)).toBeVisible();
    await userEvent.click(button("call-hide-plan"));
    await waitFor(() =>
      expect(said()).toBe("Showing whole body. Hidden: plan (taper plan)."),
    );
    await waitFor(() => expect(canvas.queryByText(/Plan to/)).toBeNull());

    // The other scope is held by now, so a switch to it is "showing" too.
    await userEvent.click(button("call-runs-without-fatigue"));
    await waitFor(() =>
      expect(said()).toBe(
        "Showing runs only. Hidden: fatigue, plan (rest projection).",
      ),
    );
  },
});

/**
 * The scope the model asks for is still loading: the state is kept and the
 * reply says it is switching, never that it is showing. The skeleton carries
 * the server's progress line meanwhile, and the hidden series is still hidden
 * once the athlete is back on a chart.
 */
export const ModelDrivenScopeLoading = meta.story({
  ...desktopStory(),
  tags: ["!autodocs"],
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  render: () => (
    <ModelDrivenFitness
      host={slowApp}
      data={mockFitnessTrendData}
      calls={[runsOnlyWithoutFatigue, wholeBody]}
    />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, isError, button } = modelDrivenProbes(canvasElement);

    await userEvent.click(button("call-runs-without-fatigue"));
    await waitFor(() =>
      expect(said()).toBe(
        "Switching to runs only; it is still loading. Hidden: fatigue.",
      ),
    );
    await expect(isError()).toBe(false);
    await waitFor(() =>
      expect(canvas.getByRole("status")).toHaveTextContent(
        "Listed 200 activities",
      ),
    );

    // The mount data is held, so going back is a chart again, with the
    // series hidden during the wait still hidden.
    await userEvent.click(button("call-whole-body"));
    await waitFor(() =>
      expect(said()).toBe("Showing whole body. Hidden: fatigue."),
    );
    await expect(
      canvas.getByRole("button", { name: "Toggle Fatigue" }),
    ).toHaveAttribute("aria-pressed", "false");
  },
});

/**
 * The scope the model asked for fails to load: the reply is an error carrying
 * what the card shows, the series change is kept, and the athlete's retry
 * brings the chart back with it.
 */
export const ModelDrivenScopeFails = meta.story({
  ...desktopStory(),
  tags: ["!autodocs"],
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  beforeEach: () => {
    flakyCalls = 0;
  },
  render: () => (
    <ModelDrivenFitness
      host={flakyApp}
      data={mockFitnessTrendData}
      calls={[runsOnly, hideForm]}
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

    await userEvent.click(button("call-hide-form"));
    await waitFor(() =>
      expect(said()).toBe(
        "Runs only failed to load: MCP error -32001: Request timed out. The card shows the error with a retry. Hidden: form.",
      ),
    );
    await expect(isError()).toBe(true);

    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(canvas.getByText(/Computed locally/)).toBeVisible(),
    );
    await expect(
      canvas.getByRole("button", { name: "Toggle Form" }),
    ).toHaveAttribute("aria-pressed", "false");
  },
});

/**
 * A window with no recorded load draws nothing, so the model is told that
 * instead of "showing". Only the scope the
 * call lands on matters: switching away from the empty chart is accepted.
 */
export const ModelDrivenScopeEmpty = meta.story({
  ...desktopStory(),
  tags: ["!autodocs"],
  args: {
    app: null,
    data: mockNoLoadData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  render: () => (
    <ModelDrivenFitness
      host={toggleApp}
      data={mockNoLoadData}
      calls={[
        {
          id: "call-show-form",
          label: "call set-scope showing form",
          args: { show: ["form"] },
        },
        runsOnly,
        hideFatigue,
      ]}
    />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, isError, button } = modelDrivenProbes(canvasElement);

    await expect(
      canvas.getByText(/No training load recorded in this window/),
    ).toBeVisible();
    await userEvent.click(button("call-show-form"));
    await waitFor(() =>
      expect(said()).toBe(
        "Whole body has no training load recorded in this window, so there is nothing to draw. Nothing was changed.",
      ),
    );
    await expect(isError()).toBe(true);
    await expect(
      canvas.getByRole("radio", { name: "Whole body" }),
    ).toHaveAttribute("aria-checked", "true");

    // The run-only scope has load, so it is not refused and arrives as a chart.
    await userEvent.click(button("call-runs-only"));
    await waitFor(() =>
      expect(said()).toBe(
        "Switching to runs only; it is still loading. Nothing hidden.",
      ),
    );
    await waitFor(() =>
      expect(canvas.getByText(/Computed locally/)).toBeVisible(),
    );
    await userEvent.click(button("call-hide-fatigue"));
    await waitFor(() =>
      expect(said()).toBe("Showing runs only. Hidden: fatigue."),
    );
  },
});

/** No target date: the forward half is the zero-load rest projection. */
export const RestProjection = meta.story({
  ...desktopStory(),
  args: {
    app: null,
    data: mockRestProjectionData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: "Toggle Rest projection" }),
    ).toBeVisible();
    await expect(canvas.queryByText(/Plan to/)).toBeNull();
  },
});

/** The forward half is intervals.icu's calendar plan, named as such. */
export const CalendarProjection = meta.story({
  ...desktopStory(),
  args: {
    app: null,
    data: mockCalendarProjectionData,
    baseArgs: { ...mockBaseArgs, calendarPlan: true },
    initialRunOnly: false,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: "Toggle Calendar plan projection" }),
    ).toBeVisible();
    await expect(canvas.queryByText("Rest projection")).toBeNull();
  },
});

const calendarPlanEndsEarly = {
  args: {
    app: null,
    data: mockPlanThenRestData,
    baseArgs: { ...mockBaseArgs, calendarPlan: true },
    initialRunOnly: false,
  },
  play: async ({ canvas, canvasElement }: PlayContext) => {
    await expect(
      canvas.getByText(/has planned workouts up to 3 Jul/),
    ).toBeVisible();
    await expect(canvas.getByText("Above 0 on 5 Jul if resting")).toBeVisible();
    await expect(canvas.getByText("Calendar plan, then rest")).toBeVisible();
    await projectionLines(canvasElement, 2);
  },
};

/** The calendar plan ends on day 5 of 14: the later days are marked as rest (#579). */
export const CalendarPlanEndsEarly = meta.story({
  ...desktopStory(),
  ...calendarPlanEndsEarly,
  play: async (context) => {
    await expect(
      context.canvas.getByRole("button", {
        name: "Toggle Calendar plan, then rest",
      }),
    ).toBeVisible();
    await calendarPlanEndsEarly.play(context);
  },
});

export const CalendarPlanEndsEarlyMobile = meta.story({
  ...mobilePlanEnd,
  ...calendarPlanEndsEarly,
  args: { ...calendarPlanEndsEarly.args, mode: "mobile" },
});

const calendarPlanThenPlannedLoads = {
  args: {
    app: null,
    data: mockPlanThenLoadsData,
    baseArgs: { ...mockBaseArgs, calendarPlan: true },
    initialRunOnly: false,
  },
  play: async ({ canvas, canvasElement }: PlayContext) => {
    await expect(canvas.getByText("Above 0 on 7 Jul (estimate)")).toBeVisible();
    await expect(
      canvas.getByText("Calendar plan, then planned loads"),
    ).toBeVisible();
    await projectionLines(canvasElement, 2);
  },
};

/** The calendar plan ends on day 5; the athlete's own loads carry on (#618). */
export const CalendarPlanThenPlannedLoads = meta.story({
  ...desktopStory(),
  ...calendarPlanThenPlannedLoads,
  play: async (context) => {
    await expect(
      context.canvas.getByRole("button", {
        name: "Toggle Calendar plan, then planned loads",
      }),
    ).toBeVisible();
    await calendarPlanThenPlannedLoads.play(context);
  },
});

export const CalendarPlanThenPlannedLoadsMobile = meta.story({
  ...mobilePlanEnd,
  ...calendarPlanThenPlannedLoads,
  args: { ...calendarPlanThenPlannedLoads.args, mode: "mobile" },
});

/** The athlete's own loads only, with no calendar plan. */
export const PlannedLoadsProjection = meta.story({
  ...desktopStory(),
  args: {
    app: null,
    data: mockPlannedLoadsData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(
      canvas.getByRole("button", { name: "Toggle Planned loads projection" }),
    ).toBeVisible();
    await projectionLines(canvasElement, 1);
  },
});

/** An empty calendar: the whole projection is rest, and the note says why. */
export const CalendarWithNoPlan = meta.story({
  ...desktopStory(),
  args: {
    app: null,
    data: mockEmptyCalendarData,
    baseArgs: { ...mockBaseArgs, calendarPlan: true },
    initialRunOnly: false,
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(
      canvas.getByRole("button", { name: "Toggle Rest projection" }),
    ).toBeVisible();
    await expect(canvas.getByText(/has no planned workouts/)).toBeVisible();
    await projectionLines(canvasElement, 1);
  },
});

/**
 * Hiding form removes its panel, and the other one takes its height. The
 * legend then has form, and a press there brings the panel back.
 */
export const HidingFormRemovesItsPanel = meta.story({
  ...desktopStory(),
  tags: ["!autodocs"],
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  render: () => (
    <ModelDrivenFitness
      host={toggleApp}
      data={mockFitnessTrendData}
      calls={[hideForm]}
    />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { button } = modelDrivenProbes(canvasElement);
    const count = (mark: string) => canvasElement.querySelectorAll(mark).length;
    const curves = () => count("path.recharts-line-curve");
    // Fatigue, form, and the three dashed continuations: fitness is an area
    // when it is recorded and a line when it is planned.
    await waitFor(() => expect(curves()).toBe(5));
    await expect(count(".recharts-surface")).toBe(2);
    // The dashed handover line is in both panels.
    await expect(
      count('.recharts-reference-line-line[stroke-dasharray="5 4"]'),
    ).toBe(2);

    await userEvent.click(button("call-hide-form"));
    await waitFor(() => expect(count(".recharts-surface")).toBe(1));
    await expect(curves()).toBe(3);
    await expect(count("path.recharts-area-area")).toBe(1);
    await expect(canvas.queryByRole("heading", { name: /^Form/ })).toBeNull();
    // The dates are now under the panel that is left.
    await expect(canvas.getByText("31 Mar")).toBeVisible();

    const form = canvas.getByRole("button", { name: "Toggle Form" });
    await expect(form).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(form);
    await waitFor(() => expect(curves()).toBe(5));
    await expect(
      canvas.queryByRole("button", { name: "Toggle Form" }),
    ).toBeNull();
  },
});

/** With every line hidden the card says so, and each one can come back. */
export const EveryLineHidden = meta.story({
  ...desktopStory(),
  tags: ["!autodocs"],
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  render: () => (
    <ModelDrivenFitness
      host={toggleApp}
      data={mockFitnessTrendData}
      calls={[
        {
          id: "call-hide-all",
          label: "call set-scope hiding every line",
          args: { hide: ["fitness", "fatigue", "form"] },
        },
      ]}
    />
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { button } = modelDrivenProbes(canvasElement);
    await userEvent.click(button("call-hide-all"));
    await expect(await canvas.findByText(/All lines are hidden/)).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Toggle Fatigue" }),
    );
    await expect(
      await canvas.findByRole("heading", { name: "Fatigue" }),
    ).toBeVisible();
  },
});

/**
 * Hiding the plan takes the dashed curves and the week list with it — the
 * list is the plan's numbers, so leaving it behind would contradict the chart.
 */
export const PlanHidden = meta.story({
  ...desktopStory(),
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText(/Plan to/)).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Toggle Taper plan" }),
    );
    await waitFor(() => expect(canvas.queryByText(/Plan to/)).toBeNull());
  },
});

/**
 * Each band is in the panel that it is about, with its name in the plot: a
 * steep ramp with fitness, deep fatigue and fresh with form.
 */
export const BandsInTheirPanels = meta.story({
  ...desktopStory(),
  args: {
    app: null,
    data: mockFreshData,
    baseArgs: { ...mockBaseArgs, projectDays: 0 },
    initialRunOnly: false,
  },
  play: async ({ canvas }) => {
    const panel = (name: string) =>
      canvas.getByRole("heading", { name }).closest("section")!;
    const shades = (name: string) =>
      panel(name).querySelectorAll(".recharts-reference-area").length;
    const ofKinds = (...kinds: string[]) =>
      mockFreshData.bands.filter((band) => kinds.includes(band.kind)).length;
    await waitFor(() =>
      expect(shades("Fitness Fatigue")).toBe(ofKinds("steep-ramp")),
    );
    await expect(shades("Form")).toBe(ofKinds("deep-fatigue", "fresh"));
    await expect(panel("Fitness Fatigue")).toHaveTextContent("Steep ramp");
    await expect(panel("Form")).toHaveTextContent("Deep fatigue");
    await expect(panel("Form")).toHaveTextContent("Fresh");
    // Nothing is ahead and nothing is hidden, so there is no legend.
    await expect(canvas.queryByRole("button", { name: /^Toggle/ })).toBeNull();
  },
});

/** An athlete who reads form as a percentage: the line and its bands do too. */
export const FormAsPercent = meta.story({
  ...desktopStory(),
  args: {
    app: null,
    data: mockPercentData,
    baseArgs: { ...mockBaseArgs, days: 60 },
    initialRunOnly: false,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("% of fitness")).toBeVisible();
    await expect(canvas.getByText("+29% on 19 Jul")).toBeVisible();
    await expect(canvas.getByText("target form +12 points")).toBeVisible();
  },
});

/** No training load, CTL, or ATL recorded anywhere in the window. */
export const NoRecordedLoad = meta.story({
  ...desktopStory(),
  args: {
    app: null,
    data: mockNoLoadData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(/No training load recorded in this window/),
    ).toBeVisible();
  },
});

export const NoRecordedLoadMobile = meta.story({
  ...mobileStory(),
  args: {
    app: null,
    data: mockNoLoadData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
    mode: "mobile",
  },
});

/** What the host was asked for a past window (#80): `buildBaseArgs` with `newest`. */
const pastBaseArgs = { ...mockBaseArgs, newest: "2026-06-28" };

/** Every call `recordingApp` answered, to prove the other scope keeps `newest`. */
let recordedCalls: Array<Record<string, unknown> | undefined> = [];
const recordingApp = {
  callServerTool: async (...call: Parameters<CallServerTool>) => {
    recordedCalls.push(call[0].arguments);
    return toggleApp!.callServerTool(...call);
  },
  getHostCapabilities: () => undefined,
} as unknown as ReturnType<typeof useApp>["app"];

/**
 * A past window (#80): the server sent no projection and no taper, so the
 * legend has no forward key, and the card shows the past-window note. The
 * other scope is fetched for the same `newest`.
 */
export const PastWindow = meta.story({
  ...desktopStory(),
  args: {
    app: recordingApp,
    data: mockPastFitnessTrendData,
    baseArgs: pastBaseArgs,
    initialRunOnly: false,
  },
  beforeEach: () => {
    recordedCalls = [];
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText(/it has no projection/)).toBeVisible();
    // The subtitle spells out the window's year.
    await expect(
      canvas.getByText(buildTrendSubtitle(mockPastFitnessTrendData)),
    ).toBeVisible();
    await expect(canvas.getByText(/to 28 Jun 2026$/)).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Toggle Rest projection" }),
    ).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: "Toggle Taper plan" }),
    ).toBeNull();
    await expect(canvas.queryByText(/Plan to/)).toBeNull();

    await userEvent.click(canvas.getByRole("radio", { name: "Runs only" }));
    await waitFor(() => expect(recordedCalls).toHaveLength(1));
    await expect(recordedCalls[0]).toEqual({ ...pastBaseArgs, runOnly: true });
  },
});

export const MobilePastWindow = meta.story({
  args: {
    app: null,
    data: mockPastFitnessTrendData,
    baseArgs: pastBaseArgs,
    initialRunOnly: false,
    mode: "mobile",
  },
  ...mobileStory(),
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/it has no projection/)).toBeVisible();
  },
});

export const Dark = meta.story({
  ...desktopStory(),
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  globals: darkGlobals,
});

/** A call with no arguments: the answer, the numbers and the chart on one screen. */
export const Mobile = meta.story({
  ...mobileStory(),
  args: {
    app: null,
    data: mockTypicalData,
    baseArgs: { days: 90, projectDays: 14 },
    initialRunOnly: false,
    mode: "mobile",
  },
  play: async ({ canvas }) => {
    const [form] = canvas.getAllByRole("term");
    await expect(form).toHaveTextContent("Form");
    // The answer and the numbers end in the first 260 px.
    await expect(
      form!.closest("dl")!.getBoundingClientRect().bottom,
    ).toBeLessThan(260);
    await expect(canvas.getByText(/lines have a gap there/)).toBeVisible();
    // No plan toggle on a phone, so the heading names the dashed part.
    await expect(
      canvas.getByRole("heading", { name: "Fitness Fatigue Rest projection" }),
    ).toBeVisible();
    await expect(canvas.queryByRole("button", { name: /^Toggle/ })).toBeNull();
    await expect(canvas.getByText(/Load counts every sport/)).not.toBeVisible();
  },
});

export const MobileDark = meta.story({
  ...mobileStory(),
  globals: { ...mobileStory().globals, ...darkGlobals },
  args: {
    app: null,
    data: mockTypicalData,
    baseArgs: { days: 90, projectDays: 14 },
    initialRunOnly: false,
    mode: "mobile",
  },
});

export const MobileTaper = meta.story({
  ...mobileTaper,
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
    mode: "mobile",
  },
});

/** The data of a server from before the card sentences: its notes, in full. */
export const OldFeedMobile = meta.story({
  ...mobileStory(),
  args: {
    app: null,
    data: mockOldFeedData,
    baseArgs: { ...mockBaseArgs, calendarPlan: true },
    initialRunOnly: false,
    mode: "mobile",
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(/has planned workouts up to 3 Jul/),
    ).toBeVisible();
    await expect(canvas.queryByText("About these numbers")).toBeNull();
  },
});

/** The chart has half of the height, and the list under it scrolls (#625). */
export const Fullscreen = meta.story({
  ...fullscreenStory("portrait", { scrolls: true }),
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
    mode: "mobile",
  },
});

export const FullscreenLandscape = meta.story({
  ...fullscreenStory("landscape", { scrolls: true }),
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
    mode: "mobile",
  },
});

export const FullscreenPanel = meta.story({
  ...fullscreenStory("panel", { scrolls: true }),
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
    mode: "mobile",
  },
});

/**
 * A notice keeps its own height in a tall card (#625), and the chart with the
 * day's values is on the first screen.
 */
export const FullscreenPastWindow = meta.story({
  ...fullscreenStory("portrait", { scrolls: true }),
  args: {
    app: null,
    data: mockPastFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
    mode: "mobile",
  },
  play: async ({ canvas, canvasElement }) => {
    // Two lines at most: not stretched into the chart's share.
    const notice = canvas.getByText(/This window ends on/);
    await expect(notice.getBoundingClientRect().height).toBeLessThan(40);
    await expect(
      canvasElement.querySelector("[data-values]")!.getBoundingClientRect()
        .bottom,
    ).toBeLessThanOrEqual(window.innerHeight);
  },
});

/** The button asks about the marked day; the arrows and a press move it (#623). */
export const AskAboutDayMobile = meta.story({
  args: {
    app: askingApp(),
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
    mode: "mobile",
  },
  ...mobileTaper,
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
        `Ask Claude about ${formatShortDate(mockFitnessTrendData.series[0]!.date)}`,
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
    await expect(asked[0]).toContain(mockFitnessTrendData.series[0]!.date);
    // The note belongs to the day it was sent for.
    await userEvent.click(button("Next day"));
    await expect(canvas.queryByText("Continue in the chat.")).toBeNull();
  },
});

/**
 * The phone card with the plan hidden: a press on its empty space keeps the
 * chosen day. In a desktop frame, because the host's button is not a phone's.
 */
export const AskWithPlanHidden = meta.story({
  ...desktopStory(),
  tags: ["!autodocs"],
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  render: () => (
    <ModelDriven
      tool="set-scope"
      host={null}
      calls={[
        {
          id: "call-hide-plan",
          label: "call set-scope hiding the plan",
          args: { hide: ["plan"] },
        },
      ]}
    >
      {(_, registry) => (
        <App
          app={askingApp()}
          data={mockFitnessTrendData}
          baseArgs={mockBaseArgs}
          initialRunOnly={false}
          mode="mobile"
          viewToolRegistry={registry}
        />
      )}
    </ModelDriven>
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const plan = () =>
      canvas.queryByRole("button", { name: "Toggle Taper plan" });
    await expect(plan()).toBeNull();
    await userEvent.click(
      modelDrivenProbes(canvasElement).button("call-hide-plan"),
    );
    await waitFor(() =>
      expect(plan()).toHaveAttribute("aria-pressed", "false"),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Previous day" }));
    const day = () =>
      canvas.getByRole("button", { name: /^Ask Claude about/ }).ariaLabel;
    const chosen = day();
    const plot = canvasElement
      .querySelector(".recharts-cartesian-grid")!
      .getBoundingClientRect();
    await userEvent.pointer({
      keys: "[MouseLeft]",
      target: canvasElement.querySelector(".recharts-surface")!,
      coords: { clientX: plot.right - 2, clientY: plot.top + 20 },
    });
    await expect(day()).toBe(chosen);
    // The one way back on a phone, where the plan has no toggle until then.
    await userEvent.click(plan()!);
    await waitFor(() => expect(plan()).toBeNull());
  },
});

/** On its side, the day's values stay on screen with the chart. */
export const FullscreenAskLandscape = meta.story({
  ...fullscreenStory("landscape", { scrolls: true }),
  args: {
    app: askingApp(),
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
    mode: "mobile",
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    // A planned day has the most to show.
    await userEvent.click(canvas.getByRole("button", { name: "Next day" }));
    await expect(canvas.getByText(/· taper plan$/)).toBeVisible();
    await expect(
      canvasElement.querySelector("[data-values]")!.getBoundingClientRect()
        .bottom,
    ).toBeLessThanOrEqual(window.innerHeight);
  },
});

/**
 * On a phone a press opens no tooltip over the chart: the row under it shows
 * the day's values, also on a host that takes no messages (#623).
 */
export const DayValuesMobile = AskAboutDayMobile.extend({
  args: { app: null },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { series, taper } = mockFitnessTrendData;
    const values = () =>
      canvasElement.querySelector("[data-values]")!.textContent;
    const press = async (edge: "left" | "right") => {
      const plot = canvasElement
        .querySelector(".recharts-cartesian-grid")!
        .getBoundingClientRect();
      await userEvent.pointer({
        keys: "[MouseLeft]",
        target: canvasElement.querySelector(".recharts-surface")!,
        coords: { clientX: plot[edge], clientY: plot.top + 20 },
      });
    };
    await waitFor(() =>
      expect(
        canvasElement.querySelector(".recharts-cartesian-grid"),
      ).not.toBeNull(),
    );
    await expect(canvas.queryByRole("button", { name: /^Ask/ })).toBeNull();
    // The last recorded day is there before any press.
    await expect(values()).toContain(
      formatShortDate(series.at(-1)!.date, "full"),
    );
    // The stats have that day's fitness, so the row gives its load only.
    await expect(values()).toContain(`Load ${series.at(-1)!.load}`);
    await expect(values()).not.toContain("Fitness");

    // Again until it lands: the chart can still be taking its size.
    await waitFor(async () => {
      await press("left");
      await expect(values()).toContain(
        formatShortDate(series[0]!.date, "full"),
      );
    });
    await expect(values()).toContain(`Fatigue ${series[0]!.atl}`);

    // A day of the plan never reads as recorded.
    await press("right");
    await waitFor(() => expect(values()).toContain("taper plan"));
    await expect(values()).toContain(formatShortDate(taper!.days.at(-1)!.date));
    await expect(values()).toContain(`Fitness ${taper!.days.at(-1)!.ctl}`);
    // The arrows under the chart are the keyboard's way to a day, not the plot.
    await expect(
      canvasElement.querySelector(".recharts-surface[tabindex='0']"),
    ).toBeNull();
    await expect(
      canvasElement.querySelector(".recharts-tooltip-wrapper"),
    ).toBeNull();
  },
});

/** The narrowest card, on a planned day: the values fit under the arrows. */
export const FullscreenDayValuesPanel = meta.story({
  ...fullscreenStory("panel", { scrolls: true }),
  args: {
    app: askingApp(),
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
    mode: "mobile",
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Next day" }));
    await expect(canvas.getByText(/· taper plan$/)).toBeVisible();
    await expect(
      canvasElement.querySelector("[data-values]"),
    ).toHaveTextContent("Load 42.2");
  },
});
