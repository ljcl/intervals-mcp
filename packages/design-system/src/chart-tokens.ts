/**
 * Shared Recharts numeric tokens. These are JS, not CSS, because Recharts
 * takes numeric props for font sizes, stroke widths, margins, etc.
 *
 * Per-chart layout values (marginLeft, marginRight, marginTop, marginBottom)
 * intentionally stay local to each chart view. They express layout intent
 * that differs between a hero chart (activity-chart pulls in with negative
 * margins) and dense analysis charts (cadence-trends uses positive margins).
 */

export type ChartMode = "mobile" | "desktop";

export function getChartTokens(mode: ChartMode) {
  const isMobile = mode === "mobile";
  return {
    /** Recharts axis tick font size. */
    axisFont: isMobile ? 14 : 13,
    /** Primary series stroke width. */
    strokeWidth: isMobile ? 2.25 : 2,
    /** Lighter secondary-series stroke (e.g. cadence overlay). */
    secondaryStrokeWidth: isMobile ? 1.75 : 1.5,
    /** Scatter/trend dot scaling factor. */
    dotScale: isMobile ? 0.75 : 1,
    /** Bar chart error-bar whisker width. */
    errorBarWidth: isMobile ? 6 : 8,
    /** Label font size for bar chart values. */
    labelFontSize: isMobile ? 9 : 10,
    /** Legend size prop for the shared Legend component. */
    legendSize: (isMobile ? "touch" : "default") as "default" | "touch",
    /**
     * ResponsiveContainer aspect ratio — taller on narrow screens, where a
     * wide chart collapses to an unreadable band. Layout comes from `mode`
     * via these tokens; per-chart margins stay local to each chart.
     */
    chartAspect: isMobile ? 0.95 : 1.8,
  };
}

const AXIS_TEXT = "var(--color-text-tertiary)";

/** Recharts `tick` of an axis. */
export const axisTick = (mode: ChartMode) => ({
  fontSize: getChartTokens(mode).axisFont,
  fill: AXIS_TEXT,
});

/** Recharts `label` of a Y axis: its unit, turned beside it; none on mobile. */
export function yAxisTitle(
  mode: ChartMode,
  value: string,
  side: "left" | "right" = "left",
) {
  if (mode === "mobile") return undefined;
  return {
    value,
    angle: side === "left" ? -90 : 90,
    position: side === "left" ? "insideLeft" : "insideRight",
    style: { fontSize: 11, fill: AXIS_TEXT },
  } as const;
}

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
