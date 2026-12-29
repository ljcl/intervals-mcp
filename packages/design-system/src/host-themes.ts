/**
 * Simulated host CSS variable overrides for Storybook.
 *
 * In production, `useHostStyles()` injects these from the MCP host at runtime.
 * These presets let us preview how our UI looks in different hosts.
 *
 * A host's own typeface is not in this repository. Inter stands in for it, and
 * the preview ships it: with the font of the machine, a card is higher on one
 * computer than on another, and the layout checks measure the computer.
 */

export interface HostThemePreset {
  name: string;
  description: string;
  light: Record<string, string>;
  dark: Record<string, string>;
}

/** Claude's typography, radii and shadows, the same in light and dark. */
const CLAUDE_SHARED: Record<string, string> = {
  "--font-sans": "'Anthropic Sans', 'Inter Variable', system-ui, sans-serif",
  "--font-mono": "ui-monospace, monospace",
  "--font-weight-normal": "400",
  "--font-weight-medium": "500",
  "--font-weight-semibold": "600",
  "--font-text-xs-size": "12px",
  "--font-text-sm-size": "14px",
  "--font-text-md-size": "16px",
  "--font-text-lg-size": "20px",
  "--font-text-xs-line-height": "1.4",
  "--font-text-sm-line-height": "1.4",
  "--font-text-md-line-height": "1.4",
  "--font-text-lg-line-height": "1.25",
  "--font-heading-sm-size": "14px",
  "--font-heading-md-size": "16px",
  "--font-heading-md-line-height": "1.4",
  "--border-radius-xs": "4px",
  "--border-radius-sm": "6px",
  "--border-radius-md": "8px",
  "--border-radius-lg": "10px",
  "--border-radius-full": "9999px",
  "--border-width-regular": "0.5px",
  "--shadow-sm":
    "0 1px 3px 0 rgba(0, 0, 0, 0.1), 0 1px 2px -1px rgba(0, 0, 0, 0.1)",
  "--shadow-md":
    "0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1)",
};

/**
 * The values Claude publishes for the variables this repo reads:
 * https://claude.com/docs/connectors/building/mcp-apps/design-guidelines#style-variables
 * (read 2026-12-29). Every story renders with this theme unless it names
 * another, so a story shows the card that ships.
 */
export const claudeTheme: HostThemePreset = {
  name: "Claude",
  description: "Claude's published style variables",
  light: {
    ...CLAUDE_SHARED,
    "--color-background-primary": "#ffffff",
    "--color-background-secondary": "#f5f4ed",
    "--color-background-tertiary": "#faf9f5",
    "--color-background-inverse": "#141413",
    "--color-background-warning": "#f6eedf",
    "--color-background-danger": "#f7ecec",
    "--color-text-primary": "#141413",
    "--color-text-secondary": "#3d3d3a",
    "--color-text-tertiary": "#73726c",
    "--color-text-inverse": "#ffffff",
    "--color-text-info": "#3266ad",
    "--color-text-danger": "#7f2c28",
    "--color-text-success": "#265b19",
    "--color-text-warning": "#5a4815",
    "--color-border-primary": "rgba(31, 30, 29, 0.4)",
    "--color-border-secondary": "rgba(31, 30, 29, 0.3)",
    "--color-border-tertiary": "rgba(31, 30, 29, 0.15)",
    "--color-ring-primary": "rgba(20, 20, 19, 0.7)",
  },
  dark: {
    ...CLAUDE_SHARED,
    "--color-background-primary": "#30302e",
    "--color-background-secondary": "#262624",
    "--color-background-tertiary": "#141413",
    "--color-background-inverse": "#faf9f5",
    "--color-background-warning": "#483a0f",
    "--color-background-danger": "#602a28",
    "--color-text-primary": "#faf9f5",
    "--color-text-secondary": "#c2c0b6",
    "--color-text-tertiary": "#9c9a92",
    "--color-text-inverse": "#141413",
    "--color-text-info": "#80aadd",
    "--color-text-danger": "#ee8884",
    "--color-text-success": "#7ab948",
    "--color-text-warning": "#d1a041",
    "--color-border-primary": "rgba(222, 220, 209, 0.4)",
    "--color-border-secondary": "rgba(222, 220, 209, 0.3)",
    "--color-border-tertiary": "rgba(222, 220, 209, 0.15)",
    "--color-ring-primary": "rgba(250, 249, 245, 0.7)",
  },
};

/** ChatGPT uses a cooler palette with rounded corners */
export const chatgptTheme: HostThemePreset = {
  name: "ChatGPT",
  description: "OpenAI ChatGPT (cool white)",
  light: {
    "--color-background-primary": "#ffffff",
    "--color-background-secondary": "#f7f7f8",
    "--color-background-tertiary": "#ececf1",
    "--color-text-primary": "#0d0d0d",
    "--color-text-secondary": "#353740",
    "--color-text-tertiary": "#6e6e80",
    "--color-border-primary": "rgba(0, 0, 0, 0.15)",
    "--color-border-secondary": "rgba(0, 0, 0, 0.1)",
    "--color-border-tertiary": "rgba(0, 0, 0, 0.06)",
    "--border-radius-md": "16px",
    "--border-radius-sm": "8px",
    "--font-sans":
      "'Söhne', 'Inter Variable', system-ui, -apple-system, sans-serif",
    "--shadow-sm": "0 1px 2px rgba(0, 0, 0, 0.05)",
    "--shadow-md": "0 2px 8px rgba(0, 0, 0, 0.08)",
  },
  dark: {
    "--color-background-primary": "#212121",
    "--color-background-secondary": "#2f2f2f",
    "--color-background-tertiary": "#171717",
    "--color-text-primary": "#ececec",
    "--color-text-secondary": "#c5c5c5",
    "--color-text-tertiary": "#8e8ea0",
    "--color-border-primary": "rgba(255, 255, 255, 0.15)",
    "--color-border-secondary": "rgba(255, 255, 255, 0.1)",
    "--color-border-tertiary": "rgba(255, 255, 255, 0.06)",
    "--border-radius-md": "16px",
    "--border-radius-sm": "8px",
    "--font-sans":
      "'Söhne', 'Inter Variable', system-ui, -apple-system, sans-serif",
    "--shadow-sm": "0 1px 2px rgba(0, 0, 0, 0.3)",
    "--shadow-md": "0 2px 8px rgba(0, 0, 0, 0.4)",
  },
};

export const HOST_THEMES: Record<string, HostThemePreset | null> = {
  none: null,
  claude: claudeTheme,
  chatgpt: chatgptTheme,
};
