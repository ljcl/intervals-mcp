import preview, { darkGlobals } from "@intervals-mcp/design-system/preview";
import { CardHeader } from "./CardHeader";
import { mobileStory } from "./MobileCardShell";

const meta = preview.meta({
  component: CardHeader,
});

export const Default = meta.story({
  args: { title: "Morning Run", subtitle: "Run · 10.2 km · 52:31" },
});

export const TitleOnly = meta.story({
  args: { title: "Morning Run" },
});

/** A long name wraps clear of the fullscreen button in the corner. */
export const LongTitle = meta.story({
  args: {
    title: "Saturday long run with the club, out past the old lighthouse",
    subtitle: "Trail run · 14 Feb 2026",
  },
  ...mobileStory(),
});

export const Dark = meta.story({
  globals: darkGlobals,
  args: { title: "Morning Run", subtitle: "Run · 10.2 km · 52:31" },
});
