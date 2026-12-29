import "@fontsource-variable/inter";
import addonA11y from "@storybook/addon-a11y";
import addonDocs from "@storybook/addon-docs";
import { definePreview } from "@storybook/react-vite";
import { checkCohesion } from "./cohesion-checks";
import { HOST_THEMES, type HostThemePreset } from "./host-themes";
import { checkFill, checkMobileLayout } from "./mobile-checks";
// The reset too, as every app has it: without it a story shows default heading
// margins and line heights that no athlete sees.
import "./reset.css";

/**
 * Globals for a dark-theme story variant. The preview decorator below derives
 * `data-theme="dark"` from the backgrounds global, so a Dark story needs only
 * `globals: darkGlobals` (spread it when combining with other globals) — never
 * a per-story `data-theme` decorator.
 */
export const darkGlobals = {
  backgrounds: { value: "dark" },
} as const;

/**
 * The day on which every story runs. Cadence trends reads the clock: it
 * compares the two halves of its window, and this day has runs of its
 * fixtures in both.
 */
const STORY_NOW = Date.parse("2026-03-03T09:00:00Z");

/**
 * Starts the clock of a window at `STORY_NOW`, so that a story looks the same
 * on each day. It covers `Date` only and it runs on, because timers and waits
 * use the time that passes. The returned function gives the real clock back.
 */
export function startStoryClock(
  target: { Date: DateConstructor } = globalThis,
): () => void {
  const RealDate = target.Date;
  const started = RealDate.now();
  const now = () => STORY_NOW + RealDate.now() - started;
  target.Date = new Proxy(RealDate, {
    construct: (real, args, newTarget) =>
      Reflect.construct(real, args.length ? args : [now()], newTarget),
    apply: () => new RealDate(now()).toString(),
    get: (real, key) => (key === "now" ? now : Reflect.get(real, key)),
  });
  return () => {
    target.Date = RealDate;
  };
}

/** Collect every CSS variable key used across all theme presets */
const ALL_HOST_KEYS = new Set(
  Object.values(HOST_THEMES)
    .filter((t): t is HostThemePreset => t !== null)
    .flatMap((t) => [...Object.keys(t.light), ...Object.keys(t.dark)]),
);

export default definePreview({
  addons: [addonA11y(), addonDocs()],
  // Beside the same tag in apps/storybook/.storybook/preview.tsx, which only
  // the index reads. A Docs page takes a story's tags from here, and shows the
  // stories that opted out when no story has this one.
  tags: ["autodocs"],
  parameters: {
    // Per-story axe checks: the addon panel reports violations in dev, and
    // the vitest story tests run the same checks in CI. Gated at "error"
    // repo-wide, so a violation fails the build wherever it appears and a new
    // package inherits the gate rather than opting into it. Do not add a
    // per-file `a11y` parameter to route a violation around this.
    a11y: { test: "error" },
    viewport: {
      options: {
        iphone16pro: {
          name: "iPhone 16 Pro",
          styles: { width: "402px", height: "874px" },
          type: "mobile",
        },
        claudeIosCard: {
          name: "Claude iOS Card",
          styles: { width: "360px", height: "780px" },
          type: "mobile",
        },
        claudeWebCard: {
          name: "Claude web card",
          styles: { width: "760px", height: "900px" },
          type: "desktop",
        },
        fullscreenPortrait: {
          name: "Fullscreen, portrait",
          styles: { width: "390px", height: "844px" },
          type: "mobile",
        },
        fullscreenLandscape: {
          name: "Fullscreen, landscape",
          styles: { width: "844px", height: "390px" },
          type: "mobile",
        },
        fullscreenPanel: {
          name: "Fullscreen, side panel",
          styles: { width: "320px", height: "720px" },
          type: "desktop",
        },
      },
    },
  },
  globalTypes: {
    hostTheme: {
      description: "Simulate MCP host CSS variable overrides",
      toolbar: {
        title: "Host Theme",
        icon: "paintbrush",
        items: [
          { value: "claude", title: "Claude (default)" },
          { value: "chatgpt", title: "ChatGPT" },
          { value: "none", title: "No host theme" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: {
    backgrounds: { value: "light" },
    hostTheme: "claude",
  },
  // Before the first story, so that no check measures a fallback font.
  beforeAll: async () => {
    await document.fonts.load("14px 'Inter Variable'");
  },
  beforeEach: () => startStoryClock(),
  afterEach: async ({ canvasElement, globals, parameters, title }) => {
    const viewport = String(globals.viewport?.value);
    if (viewport === "claudeIosCard" || viewport.startsWith("fullscreen")) {
      await checkMobileLayout(canvasElement);
    }
    if (viewport.startsWith("fullscreen")) {
      checkFill(canvasElement, parameters.fillScrolls === true);
    }
    checkCohesion(canvasElement, {
      phone: viewport === "claudeIosCard",
      tall: parameters.tallCard,
      // The stories of packages/ui show the parts that a card is made of.
      part: parameters.cardPart === true || title.startsWith("UI/"),
    });
  },
  decorators: [
    (StoryFn, context) => {
      const isDark = context.globals?.backgrounds?.value === "dark";
      const dataTheme = isDark ? "dark" : "light";
      const hostKey = (context.globals?.hostTheme as string) ?? "claude";
      const theme = HOST_THEMES[hostKey] ?? null;
      const vars = theme ? (isDark ? theme.dark : theme.light) : {};

      // Apply host variables to :root (mirrors what useHostStyles does in production)
      // This lets the Storybook canvas body pick up --color-background-primary
      const root = document.documentElement;
      // ...and the theme too, which ext-apps' useDocumentTheme reads there.
      root.setAttribute("data-theme", dataTheme);
      // Clear previous theme variables first
      for (const key of ALL_HOST_KEYS) {
        root.style.removeProperty(key);
      }
      // Set current theme variables
      for (const [key, value] of Object.entries(vars)) {
        root.style.setProperty(key, value);
      }
      // Set canvas background to host background when a theme is active
      // Use cssText with !important to override the backgrounds addon
      if (theme) {
        document.body.style.cssText =
          "background: var(--color-background-primary) !important;";
      } else {
        document.body.style.cssText = "";
      }

      return (
        // The wrapper paints the app's own surface color so the theme
        // simulation is self-contained: the backgrounds addon doesn't reach
        // the vitest browser-mode test root, and without a painted surface
        // axe would measure dark-mode text against a white canvas.
        <div
          data-theme={dataTheme}
          style={{ background: "var(--color-background-primary)" }}
        >
          <StoryFn />
        </div>
      );
    },
  ],
});
