import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import {
  fullscreenStory,
  MobileCardShell,
  ModelDriven,
  mobileStory,
  modelDrivenProbes,
} from "@intervals-mcp/ui";
import { expect, waitFor } from "storybook/test";
import {
  emptyZonesData,
  hrAndPaceData,
  hrOnlyData,
  hrZoneMismatchData,
  hrZoneSet,
  mockZonesData,
  paceOnlyData,
  paceWithHrZoneWarningData,
  paceZoneSet,
} from "./__fixtures__/zones";
import { App } from "./App";
import { buildZonesSubtitle } from "./normalize";
import { type ActivityZonesData } from "./types";

const meta = preview.meta({ component: App });

export const Default = meta.story({
  args: { app: null, data: mockZonesData },
  play: async ({ canvas }) => {
    // The card opens with a title (ljcl/strava-mcp#247), and the subtitle names the set on
    // screen — the pill row only appears when both sets exist.
    await expect(canvas.getByText(mockZonesData.name)).toBeVisible();
    await expect(
      canvas.getByText(buildZonesSubtitle(mockZonesData, hrZoneSet)),
    ).toBeVisible();
  },
});

const barCount = (canvasElement: HTMLElement) =>
  canvasElement.querySelectorAll(".recharts-bar-rectangle").length;

/**
 * Interaction test: switching the zone-set pill swaps the chart from the
 * 5-bucket heart-rate set to the 6-bucket power set — the bar count proves
 * the chart really re-rendered.
 */
export const SwitchToPower = meta.story({
  args: { app: null, data: mockZonesData },
  play: async ({ canvas, canvasElement, userEvent }) => {
    // ResponsiveContainer needs a resize tick before the chart mounts.
    await waitFor(() => expect(barCount(canvasElement)).toBe(5));

    const powerPill = canvas.getByRole("radio", { name: "Power" });
    await userEvent.click(powerPill);

    await expect(powerPill).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(barCount(canvasElement)).toBe(6));
  },
});

/**
 * A run with heart rate and pace zones: the "Pace" pill swaps the 5-bucket
 * heart rate chart for the 7-bucket pace chart, and the footer says the time
 * is grade-adjusted.
 */
export const SwitchToPace = meta.story({
  args: { app: null, data: hrAndPaceData },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await waitFor(() => expect(barCount(canvasElement)).toBe(5));

    const pacePill = canvas.getByRole("radio", { name: "Pace" });
    await userEvent.click(pacePill);

    await expect(pacePill).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(barCount(canvasElement)).toBe(7));
    await expect(
      canvas.getByText(buildZonesSubtitle(hrAndPaceData, paceZoneSet)),
    ).toBeVisible();
    await expect(
      canvas.getByText("Zones: time by grade-adjusted pace (GAP)"),
    ).toBeVisible();
  },
});

/** A run without heart rate shows the Pace chart, not the empty state. */
export const PaceOnly = meta.story({
  args: { app: null, data: paceOnlyData },
  play: async ({ canvas, canvasElement }) => {
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll(".recharts-bar-rectangle").length,
      ).toBe(7),
    );
    await expect(canvas.queryByText(/No zone data/)).toBeNull();
  },
});

export const PaceOnlyMobile = meta.story({
  args: { app: null, data: paceOnlyData, mode: "mobile" },
  ...mobileStory(),
});

export const HeartRateOnly = meta.story({
  args: { app: null, data: hrOnlyData },
});

/**
 * No zone set to chart and no reason from the server. The card says so and
 * claims nothing about sensors, since the app cannot know about them.
 */
export const NoZoneData = meta.story({
  args: { app: null, data: emptyZonesData },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("No zone data to show for this activity."),
    ).toBeVisible();
    await expect(canvas.queryByText(/sensor/i)).toBeNull();
  },
});

/**
 * Heart rate zones dropped because the recorded bounds and zone times
 * disagree. The card gives the server's own reason, the same line the text
 * tools print, not a guess about a missing sensor.
 */
export const HeartRateZonesOmitted = meta.story({
  args: { app: null, data: hrZoneMismatchData },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(hrZoneMismatchData.hrZoneWarning!, { exact: false }),
    ).toBeVisible();
    await expect(canvas.queryByText(/sensor/i)).toBeNull();
  },
});

export const HeartRateZonesOmittedMobile = meta.story({
  args: { app: null, data: hrZoneMismatchData, mode: "mobile" },
  ...mobileStory(),
});

/**
 * Heart rate zones dropped (bounds and zone times disagree) on a run that
 * still has pace zones (#396): the card charts pace and gives the server's
 * reason beside it, the line the text tools print, so it never reads as a
 * run without heart rate.
 */
export const PaceWithHeartRateZonesOmitted = meta.story({
  args: { app: null, data: paceWithHrZoneWarningData },
  play: async ({ canvas, canvasElement }) => {
    await waitFor(() =>
      expect(
        canvasElement.querySelectorAll(".recharts-bar-rectangle").length,
      ).toBe(7),
    );
    await expect(
      canvas.getByText(paceWithHrZoneWarningData.hrZoneWarning!),
    ).toBeVisible();
    await expect(canvas.queryByText(/No zone data/)).toBeNull();
  },
});

export const PaceWithHeartRateZonesOmittedMobile =
  PaceWithHeartRateZonesOmitted.extend({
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

/** The zones card, with a `set-zone-type` button per zone set. */
function ModelDrivenZones({ data }: { data: ActivityZonesData }) {
  return (
    <ModelDriven
      tool="set-zone-type"
      calls={[
        {
          id: "call-pace",
          label: "call set-zone-type with pace",
          args: { type: "pace" },
        },
        {
          id: "call-heartrate",
          label: "call set-zone-type with heart rate",
          args: { type: "heartrate" },
        },
      ]}
    >
      {(app, registry) => (
        <App app={app} data={data} viewToolRegistry={registry} />
      )}
    </ModelDriven>
  );
}

/**
 * The model switches the card to pace and back (#397). The pill follows, the
 * chart redraws, and the context names the set on screen, including one the
 * athlete picked with the pills.
 */
export const ModelDrivenZoneType = meta.story({
  tags: ["!autodocs"],
  args: { app: null, data: hrAndPaceData },
  render: ({ data }) => <ModelDrivenZones data={data} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, summary, isError, button } = modelDrivenProbes(canvasElement);
    const pill = (name: string) => canvas.getByRole("radio", { name });

    await waitFor(() => expect(barCount(canvasElement)).toBe(5));
    await waitFor(
      () => expect(summary()).toContain("On screen: Heart rate zones."),
      { timeout: 3000 },
    );

    await userEvent.click(button("call-pace"));
    await waitFor(() => expect(said()).toBe("Showing Pace zones (GAP)."));
    await expect(isError()).toBe(false);
    await expect(pill("Pace")).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(barCount(canvasElement)).toBe(7));
    await waitFor(
      () => expect(summary()).toContain("On screen: Pace zones (GAP)."),
      { timeout: 3000 },
    );

    // The athlete's own switch reaches the model too.
    await userEvent.click(pill("Heart rate"));
    await waitFor(() => expect(barCount(canvasElement)).toBe(5));
    await waitFor(
      () => expect(summary()).toContain("On screen: Heart rate zones."),
      { timeout: 3000 },
    );
  },
});

/**
 * Heart rate is refused on a card whose heart rate zones the server dropped:
 * the reply gives the server's reason and the set the model can send, and
 * the card stays on pace.
 */
export const ModelDrivenZoneTypeRefused = meta.story({
  tags: ["!autodocs"],
  args: { app: null, data: paceWithHrZoneWarningData },
  render: ({ data }) => <ModelDrivenZones data={data} />,
  play: async ({ canvasElement, userEvent }) => {
    const { said, isError, button } = modelDrivenProbes(canvasElement);
    await waitFor(() => expect(barCount(canvasElement)).toBe(7));

    await userEvent.click(button("call-heartrate"));
    await waitFor(() =>
      expect(said()).toBe(
        `This activity has no heart rate zones. ${paceWithHrZoneWarningData.hrZoneWarning} Available: pace. Nothing was changed.`,
      ),
    );
    await expect(isError()).toBe(true);
    await expect(barCount(canvasElement)).toBe(7);
  },
});

export const Dark = meta.story({
  args: { app: null, data: mockZonesData },
  globals: darkGlobals,
});

export const Mobile = meta.story({
  args: { app: null, data: mockZonesData, mode: "mobile" },
  ...mobileStory(),
});

/** The chart takes the height that the rest of the card leaves (#625). */
export const Fullscreen = meta.story({
  ...fullscreenStory("portrait"),
  args: { app: null, data: mockZonesData, mode: "mobile" },
});

export const FullscreenLandscape = meta.story({
  ...fullscreenStory("landscape"),
  args: { app: null, data: mockZonesData, mode: "mobile" },
});

export const FullscreenPanel = meta.story({
  ...fullscreenStory("panel"),
  args: { app: null, data: mockZonesData, mode: "mobile" },
});
