import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import {
  desktopStory,
  fullscreenStory,
  ModelDriven,
  mobileStory,
  modelDrivenProbes,
} from "@intervals-mcp/ui";
import { type Canvas, type StoryContext } from "storybook/internal/csf";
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

type Playing = Pick<StoryContext, "canvas" | "userEvent">;

const rows = (canvas: Canvas) =>
  canvas.getAllByRole("listitem").map((row) => row.textContent);

const showsFirstView = async ({ canvas }: Playing) => {
  await expect(canvas.getByText(hrAndPaceData.name)).toBeVisible();
  // The subtitle names the set: a card with one set has no pills.
  await expect(
    canvas.getByText(buildZonesSubtitle(hrAndPaceData, hrZoneSet)),
  ).toBeVisible();
  for (const [name, share] of [
    ["Easy", "60%"],
    ["Moderate", "23%"],
    ["Hard", "18%"],
  ] as const) {
    const term = canvas
      .getAllByRole("term")
      .find((el) => el.textContent === name)!;
    await expect(term).toBeVisible();
    await expect(term.nextElementSibling).toHaveTextContent(share);
  }
  await expect(
    canvas.getByRole("list", {
      name: "Time in heart rate zones for Rolling Tempo Run. Most in Z2, 45%.",
    }),
  ).toBeVisible();
  await expect(canvas.getByText("121-145 bpm")).toBeVisible();
  await expect(rows(canvas)).toEqual([
    "Z1up to 120 bpm10:0015%",
    "Z2121-145 bpm30:0045%",
    "Z3146-160 bpm15:0023%",
    "Z4161-175 bpm08:2013%",
    "Z5176-197 bpm03:205%",
  ]);
};

/**
 * A run with heart rate and pace zones, as the server sends it: how easy or
 * hard it was, then the range, time and share of each zone, with no tap.
 */
export const Default = meta.story({
  args: { app: null, data: hrAndPaceData },
  play: showsFirstView,
  ...desktopStory(),
});

/** The first view on a phone: no tap for a range or the moderate share. */
export const Mobile = meta.story({
  args: { app: null, data: hrAndPaceData },
  play: showsFirstView,
  ...mobileStory(),
});

export const MobileDark = meta.story({
  args: { app: null, data: hrAndPaceData },
  play: showsFirstView,
  ...mobileStory(),
  globals: { ...mobileStory().globals, ...darkGlobals },
});

const switchesToPace = async ({ canvas, userEvent }: Playing) => {
  await expect(rows(canvas)).toHaveLength(5);

  const pacePill = canvas.getByRole("radio", { name: "Pace" });
  await userEvent.click(pacePill);

  await expect(pacePill).toHaveAttribute("aria-checked", "true");
  await expect(rows(canvas)).toHaveLength(7);
  await expect(
    canvas.getByText(buildZonesSubtitle(hrAndPaceData, paceZoneSet)),
  ).toBeVisible();
  await expect(
    canvas.getByText("Zones: time by grade-adjusted pace (GAP)"),
  ).toBeVisible();
};

/** The "Pace" pill swaps the five heart rate rows for the seven pace rows. */
export const SwitchToPace = meta.story({
  args: { app: null, data: hrAndPaceData },
  play: switchesToPace,
  ...desktopStory(),
});

export const SwitchToPaceMobile = meta.story({
  args: { app: null, data: hrAndPaceData },
  play: switchesToPace,
  ...mobileStory(),
});

/** An older feed with power zones, estimated without a sensor. */
export const OldFeedWithPower = meta.story({
  args: { app: null, data: mockZonesData },
  ...mobileStory(),
  play: async ({ canvas, userEvent }) => {
    await expect(rows(canvas)).toHaveLength(5);

    const powerPill = canvas.getByRole("radio", { name: "Power" });
    await userEvent.click(powerPill);

    await expect(powerPill).toHaveAttribute("aria-checked", "true");
    await expect(rows(canvas)).toHaveLength(6);
    await expect(
      canvas.getByText("Estimated zones (no power sensor)"),
    ).toBeVisible();
  },
});

const showsPaceOnly = async ({ canvas }: Playing) => {
  await expect(rows(canvas)).toHaveLength(7);
  await expect(canvas.queryByText(/No zone data/)).toBeNull();
  await expect(canvas.queryByRole("radio")).toBeNull();
};

/** A run without heart rate shows its pace zones, not the empty state. */
export const PaceOnly = meta.story({
  args: { app: null, data: paceOnlyData },
  play: showsPaceOnly,
  ...desktopStory(),
});

export const PaceOnlyMobile = meta.story({
  args: { app: null, data: paceOnlyData },
  play: showsPaceOnly,
  ...mobileStory(),
});

export const HeartRateOnly = meta.story({
  args: { app: null, data: hrOnlyData },
  ...desktopStory(),
});

/**
 * No zone set to show and no reason from the server. The card says so and
 * claims nothing about sensors, since the app cannot know about them.
 */
export const NoZoneData = meta.story({
  args: { app: null, data: emptyZonesData },
  ...desktopStory(),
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
  ...desktopStory(),
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(hrZoneMismatchData.hrZoneWarning!, { exact: false }),
    ).toBeVisible();
    await expect(canvas.queryByText(/sensor/i)).toBeNull();
  },
});

export const HeartRateZonesOmittedMobile = meta.story({
  args: { app: null, data: hrZoneMismatchData },
  ...mobileStory(),
});

const saysWhyNoHeartRate = async ({ canvas }: Playing) => {
  await expect(rows(canvas)).toHaveLength(7);
  await expect(
    canvas.getByText(paceWithHrZoneWarningData.hrZoneWarning!),
  ).toBeVisible();
  await expect(canvas.queryByText(/No zone data/)).toBeNull();
};

/**
 * Heart rate zones dropped (bounds and zone times disagree) on a run that
 * still has pace zones (#396): the card shows pace and gives the server's
 * reason beside it, the line the text tools print, so it never reads as a
 * run without heart rate.
 */
export const PaceWithHeartRateZonesOmitted = meta.story({
  args: { app: null, data: paceWithHrZoneWarningData },
  play: saysWhyNoHeartRate,
  ...desktopStory(),
});

export const PaceWithHeartRateZonesOmittedMobile = meta.story({
  args: { app: null, data: paceWithHrZoneWarningData },
  play: saysWhyNoHeartRate,
  ...mobileStory(),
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
 * rows change, and the context names the set on screen, including one the
 * athlete picked with the pills.
 */
export const ModelDrivenZoneType = meta.story({
  tags: ["!autodocs"],
  args: { app: null, data: hrAndPaceData },
  ...desktopStory(),
  render: ({ data }) => <ModelDrivenZones data={data} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, summary, isError, button } = modelDrivenProbes(canvasElement);
    const pill = (name: string) => canvas.getByRole("radio", { name });

    await waitFor(() => expect(rows(canvas).length).toBe(5));
    await waitFor(
      () => expect(summary()).toContain("On screen: Heart rate zones."),
      { timeout: 3000 },
    );

    await userEvent.click(button("call-pace"));
    await waitFor(() => expect(said()).toBe("Showing Pace zones (GAP)."));
    await expect(isError()).toBe(false);
    await expect(pill("Pace")).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(rows(canvas).length).toBe(7));
    await waitFor(
      () => expect(summary()).toContain("On screen: Pace zones (GAP)."),
      { timeout: 3000 },
    );

    // The athlete's own switch reaches the model too.
    await userEvent.click(pill("Heart rate"));
    await waitFor(() => expect(rows(canvas).length).toBe(5));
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
  ...desktopStory(),
  render: ({ data }) => <ModelDrivenZones data={data} />,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const { said, isError, button } = modelDrivenProbes(canvasElement);
    await waitFor(() => expect(rows(canvas).length).toBe(7));

    await userEvent.click(button("call-heartrate"));
    await waitFor(() =>
      expect(said()).toBe(
        `This activity has no heart rate zones. ${paceWithHrZoneWarningData.hrZoneWarning} Available: pace. Nothing was changed.`,
      ),
    );
    await expect(isError()).toBe(true);
    await expect(rows(canvas).length).toBe(7);
  },
});

export const Dark = meta.story({
  args: { app: null, data: hrAndPaceData },
  ...desktopStory(),
  globals: { ...desktopStory().globals, ...darkGlobals },
});

/** The seven pace zones, the longest list, in each fullscreen size (#625). */
export const Fullscreen = meta.story({
  ...fullscreenStory("portrait"),
  args: { app: null, data: paceWithHrZoneWarningData },
});

export const FullscreenLandscape = meta.story({
  ...fullscreenStory("landscape", { scrolls: true }),
  args: { app: null, data: paceWithHrZoneWarningData },
});

/** Claude's side panel at its narrowest: every range is on one line. */
export const FullscreenPanel = meta.story({
  ...fullscreenStory("panel"),
  args: { app: null, data: paceWithHrZoneWarningData },
  play: async ({ canvas }) => {
    const range = canvas.getByText("slower than 6:01 /km");
    const lineHeight = Number.parseFloat(getComputedStyle(range).lineHeight);
    const text = document.createRange();
    text.selectNodeContents(range.firstChild!);
    await expect(text.getBoundingClientRect().height).toBeLessThan(
      lineHeight * 1.5,
    );
  },
});

/** Ten seconds in Z4: the bar above the rows does not call that 0% either. */
export const TinyHardShare = meta.story({
  ...desktopStory(),
  args: {
    app: null,
    data: {
      ...hrOnlyData,
      zoneSets: [
        {
          ...hrZoneSet,
          totalSeconds: 3600,
          buckets: hrZoneSet.buckets.map((bucket, i) => ({
            ...bucket,
            seconds: [1800, 1750, 40, 10, 0][i]!,
            pct: [50, 48.6, 1.1, 0.3, 0][i]!,
          })),
        },
      ],
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("Hard").closest("dt")!.nextElementSibling,
    ).toHaveTextContent("<1%");
    await expect(rows(canvas)[3]).toMatch(/<1%$/);
  },
});
