import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { expect } from "storybook/test";
import { CardStack } from "./CardStack";
import { mobileStory } from "./MobileCardShell";
import { Note, SourceNote, Takeaway } from "./Note";

function Notes() {
  return (
    <CardStack>
      <Takeaway>Fitness is steady. Form is in the grey zone.</Takeaway>
      <Takeaway level="care">
        The week of 2 Mar has 38% more distance than the 4 weeks before it.
      </Takeaway>
      <Note>One treadmill run has no distance from the watch.</Note>
      <Note tone="care">Two runs have no training load yet.</Note>
      <Note tone="danger">The message did not go to the chat.</Note>
      <SourceNote
        about={[
          "Fitness and fatigue are averages of 42 and 7 days.",
          "Load counts every sport.",
        ]}
      >
        Load from intervals.icu
      </SourceNote>
    </CardStack>
  );
}

const meta = preview.meta({ component: Notes });

/**
 * The takeaway above the numbers, notices below the chart, and what is always
 * true of the numbers folded away.
 */
export const Mobile = meta.story({
  ...mobileStory(),
  play: async ({ canvas, userEvent }) => {
    await expect(
      canvas.getByText("Load counts every sport."),
    ).not.toBeVisible();
    await userEvent.click(canvas.getByText("About these numbers"));
    await expect(canvas.getByText("Load counts every sport.")).toBeVisible();
  },
});

const mobile = mobileStory();
export const MobileDark = meta.story({
  ...mobile,
  globals: { ...mobile.globals, ...darkGlobals },
});
