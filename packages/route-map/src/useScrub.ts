import { useState } from "react";

/**
 * How a point of the route was chosen: under a mouse (`hover`), dragged to or
 * by an arrow key (`hold`), or with a tap (`tap`).
 */
export type ScrubBy = "hover" | "hold" | "tap";

export type OnScrub = (index: number | null, by?: ScrubBy) => void;

/** A second tap this near, as a share of the points, lets the point go. */
const SAME_POINT = 0.01;

/**
 * The one chosen point of the map, the profile and the readout. A mouse shows
 * a point while it is over the card; a tap or a key keeps it.
 */
export function useScrub(
  pointCount: number,
  /** What the points are of: another route lets the point go. */
  subject: string,
): {
  index: number | null;
  scrub: OnScrub;
} {
  const [hovered, setHovered] = useState<number | null>(null);
  const [held, setHeld] = useState<number | null>(null);

  const [of, setOf] = useState(subject);
  if (of !== subject) {
    setOf(subject);
    setHovered(null);
    setHeld(null);
  }

  const scrub: OnScrub = (index, by = "hover") => {
    if (by === "hover") {
      setHovered(index);
      return;
    }
    // A tap also sends the mouse events of a hover, which must not stay.
    setHovered(null);
    setHeld((before) =>
      by === "tap" &&
      index !== null &&
      before !== null &&
      Math.abs(index - before) <= pointCount * SAME_POINT
        ? null
        : index,
    );
  };

  return { index: hovered ?? held, scrub };
}
