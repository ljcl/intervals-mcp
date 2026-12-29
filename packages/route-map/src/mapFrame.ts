/** The grid map's frame per layout, in SVG viewBox units, and its marks. */

import { WAYPOINT_COLORS } from "./annotations";
import { type ViewBox } from "./panZoom";

export type LayerKey = "splits" | "waypoints";

export const LAYER_COLORS: Record<LayerKey, string> = {
  splits: "var(--color-text-info)",
  waypoints: WAYPOINT_COLORS.custom,
};

export const DIMS = {
  desktop: { width: 640, height: 380, padding: 28, stroke: 3, marker: 6 },
  mobile: { width: 340, height: 260, padding: 22, stroke: 3.5, marker: 7 },
} as const;

export type MapDims = (typeof DIMS)["desktop" | "mobile"];

/** Diamond path centred on (cx, cy) — waypoint pins read distinctly from the
 * circular split markers. */
export function diamondPath(cx: number, cy: number, r: number): string {
  return `M${cx} ${cy - r} L${cx + r} ${cy} L${cx} ${cy + r} L${cx - r} ${cy} Z`;
}

/**
 * Screen pixels per viewBox unit. The frame is fitted into its box ("meet"),
 * which in fullscreen has another shape.
 */
export function boxScale(rect: DOMRect, view: ViewBox): number {
  return Math.min(rect.width / view.w, rect.height / view.h);
}

/** The viewBox point under a screen point. */
export function boxPoint(
  clientX: number,
  clientY: number,
  rect: DOMRect,
  view: ViewBox,
): { x: number; y: number } {
  const scale = boxScale(rect, view);
  return {
    x: view.x + view.w / 2 + (clientX - rect.left - rect.width / 2) / scale,
    y: view.y + view.h / 2 + (clientY - rect.top - rect.height / 2) / scale,
  };
}
