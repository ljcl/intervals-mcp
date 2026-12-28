import { type MouseEvent } from "react";

/**
 * The row under a press on a line chart, whose first and last rows are at the
 * plot's edges, or null for a press on nothing. Measured here: for a press
 * outside the plot, Recharts reports the row of the press before it.
 */
export function pressedPoint<T>(
  event: MouseEvent<Element>,
  rows: readonly T[],
): T | null {
  const plot = event.currentTarget
    .querySelector(".recharts-cartesian-grid")
    ?.getBoundingClientRect();
  if (!plot?.width) return null;
  const across = (event.clientX - plot.left) / plot.width;
  const index = Math.round(across * (rows.length - 1));
  return rows[Math.min(Math.max(index, 0), rows.length - 1)] ?? null;
}
