import { formatShortDate } from "@intervals-mcp/data";
import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import {
  fullscreenStory,
  MobileCardShell,
  ViewToolRegistry,
  type ViewToolResult,
} from "@intervals-mcp/ui";
import { type useApp } from "@modelcontextprotocol/ext-apps/react";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import {
  mockBaseArgs,
  mockCalendarProjectionData,
  mockEmptyCalendarData,
  mockFitnessTrendData,
  mockNoLoadData,
  mockPastFitnessTrendData,
  mockPlannedLoadsData,
  mockPlanThenLoadsData,
  mockPlanThenRestData,
  mockRestProjectionData,
  mockRunOnlyFitnessTrendData,
} from "./__fixtures__/trend";
import { App } from "./App";
import { buildTrendSubtitle } from "./normalize";
import { type FitnessTrendData } from "./types";

const meta = preview.meta({ component: App });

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
 * to land on form +12 on race day — the dashed continuation and the plan list
 * are two views of one server-side solve.
 */
export const WholeBody = meta.story({
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  play: async ({ canvas }) => {
    // The card opens with a title (ljcl/strava-mcp#247): scrolled back in a transcript, a
    // bare chart cannot say which window it belongs to.
    await expect(canvas.getByText("Fitness trend")).toBeVisible();
    await expect(
      canvas.getByText(buildTrendSubtitle(mockFitnessTrendData)),
    ).toBeVisible();
    // The plan reads in words as well as curves.
    await expect(canvas.getByText(/Plan to/)).toBeVisible();
    await expect(canvas.getByText("Week 1")).toBeVisible();
    // Scope toggle: whole body is active, and it says where the numbers came from.
    await expect(
      canvas.getByRole("radio", { name: "Whole body" }),
    ).toHaveAttribute("aria-checked", "true");
    await expect(canvas.getByText(/From intervals.icu/)).toBeVisible();
  },
});

/**
 * `runOnly: true` from the start (the tool call's own default): the toggle
 * opens on "Runs only", and the computed-locally disclaimer is visible.
 */
export const RunsOnly = meta.story({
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

/**
 * The other scope fails to load (#55). The card shows the error and a retry
 * instead of an endless skeleton, and the retry calls the tool again.
 */
export const SwitchingFails = meta.story({
  args: {
    app: flakyApp,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  beforeEach: () => {
    flakyCalls = 0;
  },
  play: async ({ canvas, userEvent }) => {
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
});

export const SwitchingFailsMobile = SwitchingFails.extend({
  args: { mode: "mobile" },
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
 * The other scope is slow to load. The skeleton shows the server's latest
 * progress line, so the wait says what is happening.
 */
export const SwitchingSlow = meta.story({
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

interface ToolCall {
  id: string;
  label: string;
  args: Record<string, unknown>;
}

/**
 * The card driven the way a host drives it: a `set-scope` button per call, the
 * latest reply, and the context summary the model is told. `host` answers the
 * data fetches, so each story picks how the other scope loads.
 */
function ModelDrivenFitness({
  host,
  data,
  calls,
}: {
  host: ReturnType<typeof useApp>["app"];
  data: FitnessTrendData;
  calls: ToolCall[];
}) {
  // Stable across renders: a registry rebuilt each render would have the
  // handler installed on an instance the buttons no longer hold.
  const [registry] = useState(() => new ViewToolRegistry());
  const [reply, setReply] = useState<ViewToolResult | null>(null);
  const [summary, setSummary] = useState("");
  const [app] = useState(
    () =>
      ({
        callServerTool: (...call: Parameters<CallServerTool>) =>
          host!.callServerTool(...call),
        getHostCapabilities: () => ({ updateModelContext: {} }),
        updateModelContext: async ({
          content,
        }: {
          content: Array<{ type: string; text?: string }>;
        }) => {
          setSummary(content.map((c) => c.text ?? "").join(""));
        },
      }) as unknown as ReturnType<typeof useApp>["app"],
  );
  return (
    <>
      <App
        app={app}
        data={data}
        baseArgs={mockBaseArgs}
        initialRunOnly={false}
        viewToolRegistry={registry}
      />
      {calls.map(({ id, label, args }) => (
        <button
          key={id}
          type="button"
          data-testid={id}
          onClick={() => void registry.invoke("set-scope", args).then(setReply)}
        >
          {label}
        </button>
      ))}
      <p data-testid="tool-said" data-error={reply?.isError || undefined}>
        {reply?.text}
      </p>
      <p data-testid="context-summary">{summary}</p>
    </>
  );
}

/** The helpers every model-driven story reads the page through. */
function modelDrivenProbes(canvasElement: HTMLElement) {
  const text = (testId: string) =>
    canvasElement.querySelector(`[data-testid='${testId}']`)?.textContent;
  return {
    said: () => text("tool-said"),
    summary: () => text("context-summary"),
    isError: () =>
      canvasElement
        .querySelector("[data-testid='tool-said']")
        ?.hasAttribute("data-error"),
    button: (testId: string) =>
      canvasElement.querySelector<HTMLButtonElement>(
        `[data-testid='${testId}']`,
      )!,
    curveCount: () =>
      canvasElement.querySelectorAll("path.recharts-line-curve").length,
  };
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
 * athlete would see (the scope pill, the legend, the drawn lines, the plan
 * list) and what the model is told (the reply and the context summary). The
 * scope switch goes through the same keyed fetch as the pill, answered by
 * `toggleApp`.
 */
export const ModelDrivenScope = meta.story({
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
    const { said, summary, isError, button, curveCount } =
      modelDrivenProbes(canvasElement);
    const pill = (name: string) => canvas.getByRole("radio", { name });
    const fatigue = () =>
      canvas.getByRole("button", { name: "Toggle Fatigue" });

    await expect(pill("Whole body")).toHaveAttribute("aria-checked", "true");
    await expect(fatigue()).toHaveAttribute("aria-pressed", "true");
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
    await expect(
      canvas.getByRole("button", { name: "Toggle Form" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(pill("Runs only")).toHaveAttribute("aria-checked", "true");

    // Back to whole body with fatigue shown: the mount data is held, so the
    // chart is on screen and the reply may say it is showing.
    await userEvent.click(button("call-whole-body-with-fatigue"));
    await waitFor(() =>
      expect(said()).toBe("Showing whole body. Nothing hidden."),
    );
    await expect(pill("Whole body")).toHaveAttribute("aria-checked", "true");
    await expect(fatigue()).toHaveAttribute("aria-pressed", "true");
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
 * A window with no recorded load draws nothing, though the legend still
 * renders, so the model is told that instead of "showing". Only the scope the
 * call lands on matters: switching away from the empty chart is accepted.
 */
export const ModelDrivenScopeEmpty = meta.story({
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
    // The handover line names the calendar plan, not rest.
    await waitFor(() =>
      expect(canvas.getByText("calendar plan")).toBeInTheDocument(),
    );
    await expect(canvas.queryByText("rest")).toBeNull();
  },
});

/** The calendar plan ends on day 5 of 14: the later days are marked as rest (#579). */
export const CalendarPlanEndsEarly = meta.story({
  args: {
    app: null,
    data: mockPlanThenRestData,
    baseArgs: { ...mockBaseArgs, calendarPlan: true },
    initialRunOnly: false,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: "Toggle Calendar plan, then rest" }),
    ).toBeVisible();
    await expect(
      canvas.getByText(/has planned workouts up to 2026-07-03/),
    ).toBeVisible();
    await expect(canvas.getByText("Fresh if resting")).toBeVisible();
    await waitFor(() =>
      expect(canvas.getByText("calendar plan")).toBeInTheDocument(),
    );
    await expect(canvas.getByText("rest")).toBeInTheDocument();
  },
});

export const CalendarPlanEndsEarlyMobile = CalendarPlanEndsEarly.extend({
  args: { mode: "mobile" },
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

/** The calendar plan ends on day 5; the athlete's own loads carry on (#618). */
export const CalendarPlanThenPlannedLoads = meta.story({
  args: {
    app: null,
    data: mockPlanThenLoadsData,
    baseArgs: { ...mockBaseArgs, calendarPlan: true },
    initialRunOnly: false,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", {
        name: "Toggle Calendar plan, then planned loads",
      }),
    ).toBeVisible();
    await expect(canvas.getByText("Fresh on (est.)")).toBeVisible();
    await waitFor(() =>
      expect(canvas.getByText("calendar plan")).toBeInTheDocument(),
    );
    await expect(canvas.getByText("planned loads")).toBeInTheDocument();
    await expect(canvas.queryByText("rest")).toBeNull();
  },
});

export const CalendarPlanThenPlannedLoadsMobile =
  CalendarPlanThenPlannedLoads.extend({
    args: { mode: "mobile" },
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

/** The athlete's own loads only, with no calendar plan. */
export const PlannedLoadsProjection = meta.story({
  args: {
    app: null,
    data: mockPlannedLoadsData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: "Toggle Planned loads projection" }),
    ).toBeVisible();
    await waitFor(() =>
      expect(canvas.getByText("planned loads")).toBeInTheDocument(),
    );
  },
});

/** An empty calendar: the whole projection is rest, and the note says why. */
export const CalendarWithNoPlan = meta.story({
  args: {
    app: null,
    data: mockEmptyCalendarData,
    baseArgs: { ...mockBaseArgs, calendarPlan: true },
    initialRunOnly: false,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: "Toggle Rest projection" }),
    ).toBeVisible();
    await expect(canvas.getByText(/has no planned workouts/)).toBeVisible();
    await waitFor(() => expect(canvas.getByText("rest")).toBeInTheDocument());
    await expect(canvas.queryByText("calendar plan")).toBeNull();
  },
});

/**
 * Interaction test: hiding Form drops the TSB line and its right-hand axis,
 * leaving the fitness area and fatigue line. Recharts removes a hidden Line's
 * path from the SVG, so the curve count proves it really left the chart.
 */
export const LegendToggleHidesForm = meta.story({
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const curveCount = () =>
      canvasElement.querySelectorAll("path.recharts-line-curve").length;
    const areaCount = () =>
      canvasElement.querySelectorAll("path.recharts-area-area").length;
    // ResponsiveContainer needs a resize tick before the chart mounts. Five
    // lines: fatigue, form, and the three dashed continuations — fitness is
    // an Area when recorded but a Line when planned.
    await waitFor(() => expect(curveCount()).toBe(5));

    const formToggle = canvas.getByRole("button", { name: "Toggle Form" });
    await expect(formToggle).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(formToggle);

    await expect(formToggle).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(curveCount()).toBe(3));
    await expect(areaCount()).toBeGreaterThan(0);
  },
});

/**
 * Hiding the plan takes the dashed curves and the week list with it — the
 * list is the plan's numbers, so leaving it behind would contradict the chart.
 */
export const PlanHidden = meta.story({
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
 * Fatigue and ramp bands overlap in this window, so each kind gets its own
 * legend toggle; hiding one leaves the other shaded.
 */
export const BandKindsToggleIndependently = meta.story({
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const shadeCount = () =>
      canvasElement.querySelectorAll(".recharts-reference-area").length;
    await waitFor(() =>
      expect(shadeCount()).toBe(mockFitnessTrendData.bands.length),
    );

    const fatigue = canvas.getByRole("button", {
      name: /Toggle Deep fatigue/,
    });
    await userEvent.click(fatigue);

    const rampBands = mockFitnessTrendData.bands.filter(
      (band) => band.kind === "steep-ramp",
    ).length;
    await waitFor(() => expect(shadeCount()).toBe(rampBands));
    await expect(
      canvas.getByRole("button", { name: /Toggle Steep ramp/ }),
    ).toHaveAttribute("aria-pressed", "true");
  },
});

/** No training load, CTL, or ATL recorded anywhere in the window. */
export const NoRecordedLoad = meta.story({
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
    await expect(canvas.getByText(/It is a past block/)).toBeVisible();
    // The subtitle spells out the window's year.
    await expect(
      canvas.getByText(buildTrendSubtitle(mockPastFitnessTrendData)),
    ).toBeVisible();
    await expect(canvas.getByText(/– 28 Jun 2026$/)).toBeVisible();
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
    await expect(canvas.getByText(/It is a past block/)).toBeVisible();
  },
});

export const Dark = meta.story({
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
  },
  globals: darkGlobals,
});

export const Mobile = meta.story({
  args: {
    app: null,
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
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
 * The warning line keeps its own height in a tall card (#625). With it, the
 * day's values go a little past the card, which scrolls; the legend does not.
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
  play: async ({ canvas }) => {
    // Three lines at most: not stretched into the chart's share.
    const warning = canvas.getByText(/This window ends on/);
    await expect(warning.getBoundingClientRect().height).toBeLessThan(60);
    // Only the day's values may need a scroll, never the legend.
    const legend = canvas.getByRole("button", { name: "Toggle Form" });
    await expect(legend.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      window.innerHeight,
    );
  },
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
  args: {
    app: askingApp(),
    data: mockFitnessTrendData,
    baseArgs: mockBaseArgs,
    initialRunOnly: false,
    mode: "mobile",
  },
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

/** With the plan hidden, a press on its empty space keeps the chosen day. */
export const AskWithPlanHiddenMobile = AskAboutDayMobile.extend({
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Toggle Taper plan" }),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Previous day" }));
    const day = () =>
      canvas.getByRole("button", { name: /^Ask Claude about/ }).textContent;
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
  },
});

/** On its side, the day's values and the legend both stay on screen. */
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
    await expect(canvas.getByText("Planned")).toBeVisible();
    const legend = canvas.getByRole("button", { name: "Toggle Form" });
    const values = canvasElement.querySelector("[data-values]")!;
    for (const part of [values, legend]) {
      await expect(part.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        window.innerHeight,
      );
    }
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
    await expect(values()).toContain(`${series.at(-1)!.ctl}  Fitness`);

    // Again until it lands: the chart can still be taking its size.
    await waitFor(async () => {
      await press("left");
      await expect(values()).toContain(
        formatShortDate(series[0]!.date, "full"),
      );
    });
    await expect(values()).toContain(`${series[0]!.atl}  Fatigue`);

    // A day of the plan never reads as recorded.
    await press("right");
    await waitFor(() => expect(values()).toContain("Planned"));
    await expect(values()).toContain(
      formatShortDate(taper!.days.at(-1)!.date, "full"),
    );
    await expect(values()).toContain(`${taper!.days.at(-1)!.ctl}  Fitness`);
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
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Next day" }));
    await expect(canvas.getByText("Planned")).toBeVisible();
    await expect(canvas.getByText(/Planned load/)).toBeVisible();
  },
});
