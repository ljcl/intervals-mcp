import preview from "@intervals-mcp/design-system/preview";
import { desktopStory, mobileStory } from "@intervals-mcp/ui";
import {
  mockFitnessTrendData,
  mockFreshData,
  mockRestProjectionData,
} from "./__fixtures__/trend";
import { TrendChart } from "./TrendChart";

const meta = preview.meta({ component: TrendChart });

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
