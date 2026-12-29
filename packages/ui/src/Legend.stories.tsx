import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { expect } from "storybook/test";
import { Legend, LegendItem } from "./Legend";
import { mobileStory } from "./MobileCardShell";

const meta = preview.meta({
  component: Legend,
});

export const Default = meta.story({
  render: () => (
    <Legend>
      <LegendItem color="var(--chart-heartrate)" label="Heart Rate" />
      <LegendItem color="var(--chart-power)" label="Power" />
      <LegendItem color="var(--chart-pace)" label="Pace" hidden />
      <LegendItem color="var(--chart-altitude)" label="Altitude" />
    </Legend>
  ),
});

export const Dark = meta.story({
  globals: darkGlobals,
  render: () => (
    <Legend>
      <LegendItem color="var(--chart-heartrate)" label="Heart Rate" />
      <LegendItem color="var(--chart-power)" label="Power" />
      <LegendItem color="var(--chart-pace)" label="Pace" hidden />
      <LegendItem color="var(--chart-altitude)" label="Altitude" />
    </Legend>
  ),
});

export const Faded = meta.story({
  render: () => (
    <Legend>
      <LegendItem color="var(--chart-heartrate)" label="Heart Rate" />
      <LegendItem color="var(--chart-power)" label="Power" faded />
      <LegendItem color="var(--chart-pace)" label="Pace" faded />
      <LegendItem color="var(--chart-altitude)" label="Altitude" />
    </Legend>
  ),
});

export const Touch = meta.story({
  render: () => (
    <Legend size="touch">
      <LegendItem color="var(--chart-heartrate)" label="Heart Rate" />
      <LegendItem color="var(--chart-power)" label="Power" />
      <LegendItem color="var(--chart-pace)" label="Pace" hidden />
      <LegendItem color="var(--chart-altitude)" label="Altitude" />
    </Legend>
  ),
});

export const Mobile = meta.story({
  render: () => (
    <Legend size="touch">
      <LegendItem color="var(--chart-heartrate)" label="Heart Rate" />
      <LegendItem color="var(--chart-power)" label="Power" />
      <LegendItem color="var(--chart-pace)" label="Pace" faded />
      <LegendItem color="var(--chart-altitude)" label="Altitude" hidden />
    </Legend>
  ),
  ...mobileStory(),
});

/**
 * A key that is always drawn beside toggles: "Show" stands before the
 * toggles, so that they do not read as more keys. A legend with keys only does
 * not have the word.
 */
export const KeysAndToggles = meta.story({
  render: () => (
    <>
      <Legend>
        <LegendItem color="var(--chart-altitude)" label="Km marks" />
        <LegendItem static color="var(--chart-pace)" label="Start" />
      </Legend>
      <Legend>
        <LegendItem static color="var(--chart-trend)" label="7-day average" />
      </Legend>
    </>
  ),
  play: async ({ canvas }) => {
    const [mixed, keysOnly] = canvas.getAllByRole("group");
    await expect(mixed).toHaveTextContent(/^StartShowKm marks$/);
    await expect(keysOnly).toHaveTextContent(/^7-day average$/);
  },
});
