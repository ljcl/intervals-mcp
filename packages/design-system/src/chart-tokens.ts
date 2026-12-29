/**
 * Shared Recharts props. These are JS, not CSS, because Recharts takes props
 * for font sizes, strokes, margins and axes. A chart spreads them, so that the
 * plots of two cards, or of two panels in one card, look and line up the same.
 */

export type ChartMode = "mobile" | "desktop";

const AXIS_FONT = 12;
/** The smallest text on a card: a name or a value inside the plot. */
const ANNOTATION_FONT = 11;

export function getChartTokens(mode: ChartMode) {
  const isMobile = mode === "mobile";
  return {
    /** Primary series stroke width. */
    strokeWidth: isMobile ? 2.25 : 2,
    /** Lighter secondary-series stroke (e.g. cadence overlay). */
    secondaryStrokeWidth: isMobile ? 1.75 : 1.5,
    /** Scatter/trend dot scaling factor. */
    dotScale: isMobile ? 0.75 : 1,
    /** Legend size prop for the shared Legend component. */
    legendSize: (isMobile ? "touch" : "default") as "default" | "touch",
  };
}

const AXIS_TEXT = "var(--color-text-tertiary)";

const axisTick = {
  fontSize: AXIS_FONT,
  fill: AXIS_TEXT,
};

/** Text drawn inside a plot: the name of a line, a band or a bar's value. */
export const annotationText = {
  fontSize: ANNOTATION_FONT,
  fill: AXIS_TEXT,
} as const;

/**
 * Width of every Y axis. One number, so that the plots of stacked panels
 * start at the same x whatever their labels are ("5:16", "142", "-12").
 */
export const Y_AXIS_WIDTH = 40;

/**
 * Room round the plot. The X axis is inside it and has its own height, so the
 * bottom needs only the descenders. The right side holds half of the last
 * label.
 */
export const CHART_MARGIN = { top: 8, right: 20, bottom: 4, left: 0 } as const;

/** An X axis with labels. A panel above another one passes `hide` as well. */
export const xAxisProps = (mode: ChartMode) =>
  ({
    height: 24,
    tick: axisTick,
    tickLine: false,
    tickMargin: 4,
    axisLine: { stroke: "var(--color-border-secondary)" },
    interval: "preserveStartEnd",
    minTickGap: mode === "mobile" ? 24 : 32,
  }) as const;

/** A Y axis. Its unit goes in the panel's heading, not beside the axis. */
export const yAxisProps = {
  width: Y_AXIS_WIDTH,
  tick: axisTick,
  tickLine: false,
  tickMargin: 2,
  axisLine: false,
} as const;

/** CartesianGrid: horizontal hairlines only. */
export const gridProps = {
  vertical: false,
  stroke: "var(--color-border-tertiary)",
} as const;

/** Tooltip `cursor` of a line chart. Recharts' own is #ccc, also in dark. */
export const lineCursor = {
  stroke: "var(--color-border-primary)",
  strokeWidth: 1,
} as const;

/** Tooltip `cursor` of a bar chart. */
export const barCursor = {
  fill: "var(--color-text-primary)",
  fillOpacity: 0.06,
} as const;

/** `activeDot` of a line: a ring in the card's color keeps it off the line. */
export const activeDot = {
  r: 4,
  strokeWidth: 2,
  stroke: "var(--color-background-primary)",
} as const;

/** Dashes of what has not happened: a plan, a projection, a part week. */
export const PLANNED_DASHARRAY = "5 4";

/** CartesianGrid strokeDasharray shared by every chart. */
export const GRID_DASHARRAY = "3 3";

/**
 * Width (in px) below which we render the mobile layout. Chosen to cover
 * iPhone Pro Max (~430 CSS px), rotated iPads in split view, and narrow
 * desktop side panels where the desktop layout would wrap and collide.
 *
 * The full detection heuristic lives in `packages/ui/src/useMobileMode.ts`.
 */
export const MOBILE_BREAKPOINT_PX = 640;
