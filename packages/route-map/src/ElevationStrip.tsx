import { formatKm } from "@intervals-mcp/data";
import { VisuallyHidden } from "@intervals-mcp/ui";
import {
  type KeyboardEvent,
  type PointerEvent,
  useId,
  useMemo,
  useRef,
} from "react";
import { buildElevationStripDescription } from "./a11yDescription";
import { WAYPOINT_COLORS, type WaypointMarker } from "./annotations";
import styles from "./ElevationStrip.module.css";
import { buildElevationProfile, nearestXIndex } from "./elevationProfile";
import { type OnScrub, type ScrubBy } from "./useScrub";

/** The profile's viewBox; CSS stretches it to its box. */
const PROFILE = { width: 1000, height: 100, padTop: 8 };
/** A climb of a few metres must not look like a mountain. */
const MIN_SPAN_M = 30;
/** Share of the route that an arrow key and a page key move by. */
const KEY_STEP = 0.01;
const PAGE_STEP = 0.1;
/** Travel, in pixels, that makes a press a drag. */
const DRAG_PX = 4;

interface ElevationStripProps {
  name: string;
  altitude: ReadonlyArray<number | null>;
  /** Cumulative metres, aligned with `altitude`. */
  distance: number[] | undefined;
  routeM: number;
  waypointMarkers: WaypointMarker[];
  scrubIndex: number | null;
  /** The chosen point in words. */
  readout: string | null;
  onScrub: OnScrub;
}

const pct = (share: number) => `${share * 100}%`;

/**
 * The elevation profile under the map, as a slider along the route: a tap or a
 * key keeps a point, and the map and the readout show the same one.
 */
export function ElevationStrip({
  name,
  altitude,
  distance,
  routeM,
  waypointMarkers,
  scrubIndex,
  readout,
  onScrub,
}: ElevationStripProps) {
  const descId = useId();
  const press = useRef<{ x: number; dragged: boolean } | null>(null);
  const profile = useMemo(
    () =>
      buildElevationProfile(altitude, distance, {
        ...PROFILE,
        minSpanM: MIN_SPAN_M,
      }),
    [altitude, distance],
  );
  if (!profile) return null;
  const { xs, ys } = profile;
  const last = xs.length - 1;

  const scrubAt = (e: PointerEvent<HTMLElement>, by: ScrubBy) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const x = ((e.clientX - box.left) / box.width) * PROFILE.width;
    onScrub(nearestXIndex(xs, x), by);
  };
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const from = press.current;
    if (!from) {
      if (e.pointerType !== "touch") scrubAt(e, "hover");
      return;
    }
    if (!from.dragged && Math.abs(e.clientX - from.x) < DRAG_PX) return;
    from.dragged = true;
    scrubAt(e, "hold");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const moves: Record<string, number> = {
      ArrowLeft: -KEY_STEP,
      ArrowDown: -KEY_STEP,
      ArrowRight: KEY_STEP,
      ArrowUp: KEY_STEP,
      PageDown: -PAGE_STEP,
      PageUp: PAGE_STEP,
      Home: -1,
      End: 1,
    };
    if (e.key === "Escape") {
      onScrub(null, "hold");
      return;
    }
    const move = moves[e.key];
    if (move === undefined) return;
    e.preventDefault();
    const from = scrubIndex ?? 0;
    const to = nearestXIndex(xs, xs[from]! + move * PROFILE.width);
    // Where samples are far apart, a step still reaches the next one.
    onScrub(
      to === from ? Math.min(last, Math.max(0, from + Math.sign(move))) : to,
      "hold",
    );
  };

  const at = (index: number) => ({
    left: pct(xs[index]! / PROFILE.width),
    top: ys[index] == null ? undefined : pct(ys[index] / PROFILE.height),
  });

  return (
    <div className={styles.strip}>
      <div
        className={styles.plot}
        role="slider"
        tabIndex={0}
        aria-label={`Elevation profile of ${name}`}
        aria-describedby={descId}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={scrubIndex ?? 0}
        aria-valuetext={readout ?? "No point chosen"}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          press.current = { x: e.clientX, dragged: false };
        }}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => {
          if (press.current && !press.current.dragged) scrubAt(e, "tap");
          press.current = null;
        }}
        // The browser took the gesture to scroll the page.
        onPointerCancel={() => {
          press.current = null;
        }}
        onPointerLeave={() => {
          press.current = null;
          onScrub(null);
        }}
      >
        <svg
          viewBox={`0 0 ${PROFILE.width} ${PROFILE.height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d={profile.areaPath}
            fill="var(--chart-altitude)"
            fillOpacity={0.25}
          />
          <path
            d={profile.linePath}
            fill="none"
            stroke="var(--chart-altitude)"
            strokeWidth={1.5}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {waypointMarkers.map(
          (waypoint) =>
            ys[waypoint.index] != null && (
              <span
                key={`${waypoint.index}-${waypoint.title}`}
                className={styles.waypoint}
                title={waypoint.title}
                style={{
                  ...at(waypoint.index),
                  background: WAYPOINT_COLORS[waypoint.kind],
                }}
              />
            ),
        )}
        {scrubIndex != null && xs[scrubIndex] != null && (
          <>
            <span
              className={styles.cursor}
              style={{ left: at(scrubIndex).left }}
            />
            {/* A gap in the altitude has no height to put a dot at. */}
            {ys[scrubIndex] != null && (
              <span className={styles.dot} style={at(scrubIndex)} />
            )}
          </>
        )}
      </div>
      <VisuallyHidden>
        <span id={descId}>
          {buildElevationStripDescription(altitude, routeM / 1000)}
        </span>
      </VisuallyHidden>
      <div className={styles.scale} aria-hidden="true">
        <span>0 km</span>
        <span>
          Elevation {Math.round(profile.min)} to {Math.round(profile.max)} m
        </span>
        <span>{formatKm(routeM, 1)}</span>
      </div>
    </div>
  );
}
