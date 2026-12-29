import preview from "@intervals-mcp/design-system/preview";
import { desktopStory, mobileStory } from "@intervals-mcp/ui";
import { expect, waitFor } from "storybook/test";
import {
  mockFitnessTrendData,
  mockFreshData,
  mockPastFitnessTrendData,
  mockRestProjectionData,
} from "./__fixtures__/trend";
import { TrendChart } from "./TrendChart";

const meta = preview.meta({
  component: TrendChart,
  parameters: { cardPart: true },
});

const allOn = {
  showCtl: true,
  showAtl: true,
  showTsb: true,
  showPlan: true,
};

export const Default = meta.story({
  ...desktopStory(),
  args: { data: mockFitnessTrendData, ...allOn },
});

export const RestProjection = meta.story({
  ...desktopStory(),
  args: { data: mockRestProjectionData, ...allOn },
});

/** Fitness and form only — the shape most athletes read first. */
export const FatigueHidden = meta.story({
  ...desktopStory(),
  args: { data: mockFitnessTrendData, ...allOn, showAtl: false },
});

/** Recorded history alone, with the forward half switched off. */
export const PlanHidden = meta.story({
  ...desktopStory(),
  args: { data: mockFitnessTrendData, ...allOn, showPlan: false },
});

/** The three kinds of band, each named in the panel that it is about. */
export const Bands = meta.story({
  ...desktopStory(),
  args: { data: mockFreshData, ...allOn },
});

export const Mobile = meta.story({
  ...mobileStory(),
  args: { data: mockFitnessTrendData, ...allOn, mode: "mobile" },
});

const pastDays = mockPastFitnessTrendData.series;

/**
 * A band and a chosen day at the start of the axis are drawn. At this width
 * the first of 90 days gets a place that a rounding error puts before the
 * plot, and Recharts drops what is outside it unless it is told not to.
 */
export const BandFromFirstDay = meta.story({
  ...desktopStory(),
  args: {
    data: {
      ...mockPastFitnessTrendData,
      bands: [
        {
          kind: "deep-fatigue",
          startDate: pastDays[0]!.date,
          endDate: pastDays[20]!.date,
          days: 21,
          reason: "Form was below -30.",
        },
      ],
    },
    ...allOn,
    showPlan: false,
    selectedDate: pastDays[0]!.date,
  },
  render: (args) => (
    <div style={{ width: 428 }}>
      <TrendChart {...args} />
    </div>
  ),
  play: async ({ canvas, canvasElement }) => {
    const count = (mark: string) => canvasElement.querySelectorAll(mark).length;
    await waitFor(() => expect(count("path.recharts-line-curve")).toBe(2));
    await expect(count(".recharts-reference-area-rect")).toBe(1);
    await expect(canvas.getByText("Deep fatigue")).toBeVisible();
    // The chosen day in both panels, and the zero line of form.
    await expect(count(".recharts-reference-line-line")).toBe(3);
  },
});
