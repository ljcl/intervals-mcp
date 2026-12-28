import { type ComponentPropsWithRef, createContext, useContext } from "react";
import styles from "./FillLayout.module.css";
import {
  type HostCtx,
  heightFromHost,
  useViewportHeight,
  useViewportWidth,
  widthFromHost,
} from "./useMobileMode";

/**
 * How a fullscreen card shares its height out. `tall`: one column. `wide`:
 * a short, wide box (a phone on its side), where the parts above the chart
 * share a row.
 */
export type Fill = "tall" | "wide";

/** Below this there is no room to fill, so the card keeps its inline layout. */
const MIN_FILL_HEIGHT_PX = 280;
/** A box lower than this and wider than {@link WIDE_MIN_WIDTH_PX} is `wide`. */
const SHORT_HEIGHT_PX = 500;
const WIDE_MIN_WIDTH_PX = 560;

/**
 * The layout for a box of this size, or null for the inline one. It goes by
 * size, not by the mode alone: Claude reports `fullscreen` for the desktop
 * side panel too, which can be 320 px wide.
 */
export function fillFor(width: number, height: number): Fill | null {
  if (height < MIN_FILL_HEIGHT_PX) return null;
  return height < SHORT_HEIGHT_PX && width >= WIDE_MIN_WIDTH_PX
    ? "wide"
    : "tall";
}

/** The box a card has: what the host says, else the window. */
export function useCardBox(hostCtx: HostCtx): {
  width: number;
  height: number;
} {
  const width = useViewportWidth();
  const height = useViewportHeight();
  return {
    width: widthFromHost(hostCtx.containerDimensions) ?? width,
    height: heightFromHost(hostCtx.containerDimensions) ?? height,
  };
}

export const FillContext = createContext<Fill | null>(null);

/**
 * The card's fill layout, or null while it is inline. Only a chart that sizes
 * itself by an aspect ratio needs it: the rest is CSS.
 */
export function useFill(): Fill | null {
  return useContext(FillContext);
}

const cx = (...names: (string | undefined)[]) =>
  names.filter(Boolean).join(" ");

/**
 * What a card shows above its chart. Inline it adds no box of its own; in a
 * `wide` card its parts share a row.
 */
export function FillTop({ className, ...props }: ComponentPropsWithRef<"div">) {
  return <div {...props} className={cx(styles.top, className)} />;
}

/**
 * The chart's own box. In fullscreen it takes the height the rest leaves, and
 * at least half of a tall card: with more below it than fits, the card scrolls.
 */
export function FillChart({
  className,
  ...props
}: ComponentPropsWithRef<"div">) {
  return (
    <div
      {...props}
      className={cx(styles.chart, className)}
      data-fill-chart=""
    />
  );
}
