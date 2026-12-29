import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { desktopStory, mobileStory } from "./MobileCardShell";
import { StatStrip } from "./StatStrip";

const meta = preview.meta({
  component: StatStrip,
  args: {
    stats: [
      {
        label: "Form",
        value: "-12",
        note: "building fitness",
        lead: true,
      },
      { label: "Fitness", value: "58", delta: { text: "+3 in 7 days" } },
      {
        label: "Fatigue",
        value: "70",
        delta: { text: "+11 in 7 days", tone: "care" },
      },
      {
        label: "Efficiency",
        value: "1.42",
        delta: { text: "+2%", tone: "good" },
      },
    ],
  },
});

export const Desktop = meta.story({ ...desktopStory() });

/** The columns are equal, and the values share a baseline when a label wraps. */
export const Mobile = meta.story({ ...mobileStory() });

const mobile = mobileStory();
export const MobileDark = meta.story({
  ...mobile,
  globals: { ...mobile.globals, ...darkGlobals },
});

/** Four stats fold to two rows under 300 px, as in a narrow side panel. */
export const Narrow = meta.story({
  render: ({ stats }) => (
    <div style={{ width: 280 }}>
      <StatStrip stats={stats} />
    </div>
  ),
});
