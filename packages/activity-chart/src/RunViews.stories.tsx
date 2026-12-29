import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import {
  desktopStory,
  type KeyedFetchState,
  type ModelContextApp,
  mobileStory,
  ViewToolRegistry,
  type ViewToolResult,
} from "@intervals-mcp/ui";
import { type ComponentProps, useState } from "react";
import { expect, fn, waitFor } from "storybook/test";
import {
  fiveReps,
  fiveRepsWithSimilar,
  hillyTen,
  intervalRun,
  marathon,
  mixedReps,
  noneFound,
  searchFailed,
  sevenReps,
  treadmill,
  twelveReps,
} from "./__fixtures__/run-views";
import { ActivityChart, type RepsFeed } from "./ActivityChart";
import { extractMeta, toChartData, toLapData } from "./normalize";
import { type ActivityStreamData, type RepsData } from "./types";

const meta = preview.meta({ component: ActivityChart });

const argsOf = (run: ActivityStreamData) => ({
  data: toChartData(run),
  meta: extractMeta(run),
  laps: toLapData(run),
  splits: run.splits,
});

const state = (
  data: RepsData | null,
  rest: Partial<KeyedFetchState<RepsData>> = {},
): KeyedFetchState<RepsData> => ({
  data,
  loading: false,
  error: null,
  progress: null,
  ...rest,
});

const feedOf = (
  reps: RepsFeed["reps"],
  similar: RepsFeed["similar"],
): RepsFeed => ({ reps, similar, retryReps: fn(), retrySimilar: fn() });

const mobile = mobileStory();
const desktop = desktopStory();
const dark = {
  ...desktop,
  globals: { ...desktop.globals, ...darkGlobals },
};

export const Splits = meta.story({
  ...desktop,
  args: { ...argsOf(hillyTen), initialView: "splits" },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await expect(canvas.getAllByRole("listitem")).toHaveLength(10);
    // A tap shows that km on the streams chart.
    await userEvent.click(canvas.getByRole("button", { name: /^Km 5,/ }));
    const streams = canvas.getByRole("radio", { name: "Streams" });
    await expect(streams).toBeChecked();
    // The pressed row is gone, so the focus moves to the view it opened.
    await expect(streams).toHaveFocus();

    // It is named, with the server's own numbers for it.
    const row = canvas.getByTestId("chart-window");
    await expect(row).toHaveTextContent(/^Km 5 · 22:\d\d–2\d:\d\d$/);
    await expect(canvas.getByText("avg 5:58 /km")).toBeVisible();
    await expect(canvas.getByText("avg 159 bpm")).toBeVisible();
    const ticks = () =>
      [
        ...canvasElement.querySelectorAll(".recharts-xAxis-tick-labels text"),
      ].map((tick) => tick.textContent);
    await waitFor(() => expect(ticks()[0]).toBe("23:00"));

    // The way back gives the full axis.
    await userEvent.click(canvas.getByRole("button", { name: "Show all" }));
    await expect(row).toHaveTextContent("Whole run");
    await waitFor(() => expect(ticks()).toContain("00:00"));
    await waitFor(() => expect(ticks()).toContain("50:00"));
  },
});

export const SplitsDark = meta.story({
  ...dark,
  args: { ...argsOf(hillyTen), initialView: "splits" },
});

export const SplitsMobile = meta.story({
  ...mobile,
  args: { ...argsOf(hillyTen), initialView: "splits", mode: "mobile" },
  play: async ({ canvas }) => {
    // The bars of km 6 and km 9 look the same, and the pale one is the last.
    const row = (name: RegExp) => canvas.getByRole("button", { name });
    await expect(row(/^Km 9,/)).toHaveTextContent(/^9fastest/);
    await expect(row(/^Km 5,/)).toHaveTextContent(/^5slowest/);
  },
});

/** 43 km opens in 5 km groups, and each km is one press away. */
export const MarathonSplits = meta.story({
  ...desktop,
  args: { ...argsOf(marathon), initialView: "splits" },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getAllByRole("listitem")).toHaveLength(9);
    await userEvent.click(
      canvas.getByRole("button", { name: "Show all 43 km" }),
    );
    await expect(canvas.getAllByRole("listitem")).toHaveLength(43);
    await expect(
      canvas.getByRole("button", { name: "Show 5 km groups" }),
    ).toHaveFocus();
  },
});

export const MarathonSplitsMobile = meta.story({
  ...mobile,
  args: { ...argsOf(marathon), initialView: "splits", mode: "mobile" },
});

/** No altitude and no heart rate: no columns for them, never a 0. */
export const TreadmillSplitsMobile = meta.story({
  ...mobile,
  args: { ...argsOf(treadmill), initialView: "splits", mode: "mobile" },
  play: async ({ canvas }) => {
    await expect(canvas.getAllByRole("listitem")).toHaveLength(6);
    await expect(canvas.queryByText("Rise")).toBeNull();
    await expect(canvas.queryByText("grade-adjusted")).toBeNull();
    await expect(canvas.queryByText("bpm")).toBeNull();
  },
});

export const Reps = meta.story({
  ...desktop,
  args: {
    ...argsOf(intervalRun),
    initialView: "reps",
    repsFeed: feedOf(state(fiveReps), state(fiveRepsWithSimilar)),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /^24 Mar 2026/ }));
    await expect(
      canvas.getByText(/8 s\/km slower than this session/),
    ).toBeVisible();
  },
});

export const RepsDark = meta.story({
  ...dark,
  args: {
    ...argsOf(intervalRun),
    initialView: "reps",
    repsFeed: feedOf(state(fiveReps), state(fiveRepsWithSimilar)),
  },
});

export const RepsMobile = meta.story({
  ...mobile,
  args: {
    ...argsOf(intervalRun),
    initialView: "reps",
    mode: "mobile",
    repsFeed: feedOf(state(fiveReps), state(fiveRepsWithSimilar)),
  },
});

/** Two short reps at the end: the comparison covers the five long ones. */
export const RepsOfTwoLengthsMobile = meta.story({
  ...mobile,
  args: {
    ...argsOf(intervalRun),
    initialView: "reps",
    mode: "mobile",
    repsFeed: feedOf(state(sevenReps), state(fiveRepsWithSimilar)),
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(/Compares only the 5 × 1000 m reps/),
    ).toBeVisible();
  },
});

/** 12 reps, with the search still running below them. */
export const TwelveRepsMobile = meta.story({
  ...mobile,
  args: {
    ...argsOf(intervalRun),
    initialView: "reps",
    mode: "mobile",
    repsFeed: feedOf(
      state(twelveReps),
      state(null, {
        loading: true,
        progress: "Searching intervals.icu for sessions with the same reps",
      }),
    ),
  },
  play: async ({ canvas }) => {
    await expect(canvas.getAllByRole("listitem")).toHaveLength(12);
  },
});

const expectReason = async (
  canvas: { getByText: (text: string) => HTMLElement },
  data: RepsData,
) => expect(canvas.getByText(data.similar!.reason!)).toBeVisible();

export const RepsNoneFound = meta.story({
  ...desktop,
  args: {
    ...argsOf(intervalRun),
    initialView: "reps",
    repsFeed: feedOf(state(fiveReps), state(noneFound)),
  },
  play: async ({ canvas }) => {
    await expectReason(canvas, noneFound);
    await expect(canvas.getAllByRole("listitem")).toHaveLength(5);
  },
});

export const RepsMixed = meta.story({
  ...desktop,
  args: {
    ...argsOf(intervalRun),
    initialView: "reps",
    repsFeed: feedOf(state(fiveReps), state(mixedReps)),
  },
  play: async ({ canvas }) => {
    await expectReason(canvas, mixedReps);
    await expect(canvas.getAllByRole("listitem")).toHaveLength(5);
  },
});

export const RepsSearchUnavailable = meta.story({
  ...desktop,
  args: {
    ...argsOf(intervalRun),
    initialView: "reps",
    repsFeed: feedOf(state(fiveReps), state(searchFailed)),
  },
  play: async ({ canvas }) => {
    await expectReason(canvas, searchFailed);
    await expect(canvas.getAllByRole("listitem")).toHaveLength(5);
  },
});

/** The search call itself failed: the bars stay, with a retry below them. */
export const RepsSearchError = meta.story({
  ...desktop,
  args: {
    ...argsOf(intervalRun),
    initialView: "reps",
    repsFeed: feedOf(state(fiveReps), state(null, { error: "Timed out" })),
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getAllByRole("listitem")).toHaveLength(5);
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.repsFeed!.retrySimilar).toHaveBeenCalled();
  },
});

/** The split verdict is no answer to how the reps went. */
const expectNoSplitVerdict = (canvas: {
  queryByText: (text: string) => HTMLElement | null;
}) => expect(canvas.queryByText(intervalRun.splits!.verdict!)).toBeNull();

export const RepsLoading = meta.story({
  ...desktop,
  args: {
    ...argsOf(intervalRun),
    initialView: "reps",
    repsFeed: feedOf(state(null, { loading: true }), undefined),
  },
  play: async ({ canvas, userEvent }) => {
    await expectNoSplitVerdict(canvas);
    await userEvent.click(canvas.getByRole("radio", { name: "Splits" }));
    await expect(canvas.getByText(intervalRun.splits!.verdict!)).toBeVisible();
  },
});

export const RepsError = meta.story({
  ...desktop,
  args: {
    ...argsOf(intervalRun),
    initialView: "reps",
    repsFeed: feedOf(state(null, { error: "Timed out" }), undefined),
  },
  play: async ({ args, canvas, userEvent }) => {
    await expectNoSplitVerdict(canvas);
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.repsFeed!.retryReps).toHaveBeenCalled();
  },
});

/** A steady run has no reps, and a ride has the streams alone. */
export const RideHasNoViews = meta.story({
  ...desktop,
  args: {
    ...argsOf({ ...hillyTen, activityType: "Ride", splits: undefined }),
    initialView: "splits",
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("radio", { name: "Splits" })).toBeNull();
    await expect(canvas.queryByRole("radio", { name: "Reps" })).toBeNull();
  },
});

/** The model drives the views and hears why one is refused. */
function ModelDriven(props: ComponentProps<typeof ActivityChart>) {
  const [registry] = useState(() => new ViewToolRegistry());
  const [result, setResult] = useState<ViewToolResult | null>(null);
  const [context, setContext] = useState("");
  const [app] = useState<ModelContextApp>(() => ({
    getHostCapabilities: () => ({ updateModelContext: {} }),
    updateModelContext: async ({ content }) => {
      setContext(content[0]?.text ?? "");
    },
  }));
  const call = (tool: string, args: Record<string, unknown>) =>
    void registry.invoke(tool, args).then(setResult);
  return (
    <>
      <ActivityChart {...props} app={app} viewToolRegistry={registry} />
      <button
        type="button"
        onClick={() => call("show-chart-view", { view: "splits" })}
      >
        call splits
      </button>
      <button
        type="button"
        onClick={() => call("show-chart-view", { view: "reps" })}
      >
        call reps
      </button>
      <button
        type="button"
        onClick={() => call("set-brush-window", { fromKm: 2, toKm: 3 })}
      >
        call zoom
      </button>
      <output data-testid="said">{result?.text}</output>
      <output data-testid="context">{context}</output>
    </>
  );
}

export const ModelSwitchesViews = meta.story({
  ...desktop,
  args: argsOf(hillyTen),
  render: (args) => <ModelDriven {...args} />,
  play: async ({ canvas, userEvent }) => {
    const press = (name: string) =>
      userEvent.click(canvas.getByRole("button", { name }));
    await press("call splits");
    await expect(canvas.getByRole("radio", { name: "Splits" })).toBeChecked();
    await waitFor(
      () =>
        expect(canvas.getByTestId("context")).toHaveTextContent(
          "one bar per km",
        ),
      { timeout: 3000 },
    );
    await press("call reps");
    await expect(canvas.getByTestId("said")).toHaveTextContent(
      "not an interval session",
    );
    await press("call zoom");
    await expect(canvas.getByRole("radio", { name: "Streams" })).toBeChecked();
  },
});
