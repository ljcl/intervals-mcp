import { formatKm } from "@intervals-mcp/data";
import { annotationText } from "@intervals-mcp/design-system";
import { useId, useMemo, useState } from "react";
import {
  type SplitMarker,
  WAYPOINT_COLORS,
  type WaypointMarker,
} from "./annotations";
import { type BasemapLayerVisibility } from "./BasemapView";
import { type BasemapRouteOverlay } from "./basemapOverlays";
import { GridVias } from "./GridVias";
import { diamondPath, LAYER_COLORS, type MapDims } from "./mapFrame";
import { type TrackSegment } from "./metrics";
import { type Point, type ProjectedRoute, pointsPath } from "./normalize";
import { canZoomIn, isZoomed, KEYBOARD_ZOOM_FACTOR } from "./panZoom";
import styles from "./RouteMap.module.css";
import { type StretchMarker } from "./routeLayers";
import { type Alternative } from "./types";
import { useGridGestures } from "./useGridGestures";
import { type GridCamera } from "./useMapCamera";
import { type OnScrub } from "./useScrub";

const GRID_ID = "route-map-grid";

interface GridMapProps {
  name: string;
  /** Route length, metres. */
  distance: number;
  /** The narration, as the SVG's description. */
  description: string;
  dims: MapDims;
  projected: ProjectedRoute;
  camera: GridCamera;
  /** The coloured track; empty draws one plain line. */
  segments: TrackSegment[];
  /** The start and the finish are one place. */
  loop: boolean;
  alternatives: Alternative[];
  onPickAlternative?: (id: string) => void;
  splitMarkers: SplitMarker[];
  waypointMarkers: WaypointMarker[];
  stretches: StretchMarker[];
  route: BasemapRouteOverlay | null;
  visibility: BasemapLayerVisibility;
  isMobile: boolean;
  scrubIndex: number | null;
  onScrub: OnScrub;
}

/** The map without tiles: the same layers as `BasemapView`, on a plain grid. */
export function GridMap({
  name,
  distance,
  description,
  dims,
  projected,
  camera,
  segments,
  loop,
  alternatives,
  onPickAlternative,
  splitMarkers,
  waypointMarkers,
  stretches,
  route,
  visibility,
  isMobile,
  scrubIndex,
  onScrub,
}: GridMapProps) {
  const { base, view } = camera;
  /** Screen-constant sizing: marker/stroke sizes shrink with the viewport. */
  const k = view.w / base.w;
  const uid = useId();
  const mapTitleId = `${uid}-map-title`;
  const mapDescId = `${uid}-map-desc`;
  const edit = route?.edit ?? null;

  // State, not a ref: the wheel listener is bound when the SVG mounts.
  const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
  const { dragPoint, zoomByCenter, startViaDrag, handlers } = useGridGestures({
    svgEl,
    projected,
    camera,
    alternatives,
    onPickAlternative,
    edit,
    onScrub,
  });

  const paths = useMemo(() => {
    const line = (coordinates: Array<[number, number]>) =>
      pointsPath(coordinates.map(projected.frame.project));
    const slice = (from: number, to: number) =>
      pointsPath(projected.points.slice(from, to + 1));
    return {
      alternatives: alternatives.map(({ id, coordinates }) => ({
        id,
        path: line(coordinates),
      })),
      compare:
        route?.compare && route.compare.length > 1 ? line(route.compare) : null,
      changed: route?.changed
        ? slice(route.changed.startIndex, route.changed.endIndex)
        : null,
      stretches: stretches.map((stretch) => ({
        ...stretch,
        path: slice(stretch.startIndex, stretch.endIndex),
      })),
    };
  }, [projected, alternatives, route?.compare, route?.changed, stretches]);

  const markerAt = (index: number): Point | null =>
    projected.points[index] ?? null;
  const scrubPoint = scrubIndex != null ? markerAt(scrubIndex) : null;

  const ends = [
    { point: projected.start, fill: "var(--color-text-success)" },
    ...(loop
      ? []
      : [{ point: projected.end, fill: "var(--color-text-danger)" }]),
  ];
  // The frame can have another shape than its box, which the grid still fills.
  const backdrop = {
    x: -base.w * 2,
    y: -base.h * 2,
    width: base.w * 5,
    height: base.h * 5,
  };

  return (
    <>
      <svg
        ref={setSvgEl}
        className={styles.grid}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-labelledby={mapTitleId}
        aria-describedby={mapDescId}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys and +/- move this map
        tabIndex={0}
        aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Plus Minus"
        data-zoomed={isZoomed(view, base) || undefined}
        {...handlers}
        data-adding={edit?.addMode || undefined}
      >
        <title id={mapTitleId}>
          {`Map of ${name}, ${formatKm(distance).replace(" km", "")} kilometres`}
        </title>
        <desc id={mapDescId}>{description}</desc>
        <defs>
          <pattern
            id={GRID_ID}
            width={40}
            height={40}
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M40 0 L0 0 0 40"
              fill="none"
              stroke="var(--color-border-tertiary)"
              strokeWidth={1}
            />
          </pattern>
        </defs>
        <rect {...backdrop} fill={`url(#${GRID_ID})`} />

        {/* The options that are not chosen: thin, under the chosen one. */}
        {paths.alternatives.map(({ id, path }) => (
          <path
            key={id}
            d={path}
            data-layer="alternative"
            fill="none"
            stroke="var(--color-text-secondary)"
            strokeWidth={1.5 * k}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}

        {/* A stored route: the compared version dashed under it, and
            a halo under the part that changed. */}
        {paths.compare && (
          <path
            d={paths.compare}
            data-layer="compare"
            fill="none"
            stroke="var(--color-text-tertiary)"
            strokeWidth={2 * k}
            strokeDasharray={`${6 * k} ${5 * k}`}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {paths.changed && (
          <path
            d={paths.changed}
            data-layer="changed"
            fill="none"
            stroke="var(--chart-overlay-4)"
            strokeOpacity={0.35}
            strokeWidth={dims.stroke * 4 * k}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {(segments.length > 0
          ? segments
          : [{ path: projected.path, color: "var(--chart-pace)" }]
        ).map((run, i) => (
          <path
            // biome-ignore lint/suspicious/noArrayIndexKey: runs are derived, static per render, and an out-and-back track can repeat an identical path string
            key={i}
            d={run.path}
            data-layer={route ? "section" : undefined}
            fill="none"
            stroke={run.color}
            strokeWidth={dims.stroke * k}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}

        {/* Stretch pins: a wide, light band along the line. */}
        {visibility.waypoints &&
          paths.stretches.map((stretch) => (
            <path
              key={`stretch-${stretch.startIndex}-${stretch.title}`}
              d={stretch.path}
              data-layer="stretch"
              fill="none"
              stroke={stretch.color}
              strokeOpacity={0.4}
              strokeWidth={dims.stroke * 3 * k}
              strokeLinejoin="round"
              strokeLinecap="round"
            >
              <title>{stretch.title}</title>
            </path>
          ))}

        {visibility.splits &&
          splitMarkers.map((split) => {
            const p = markerAt(split.index);
            return (
              p && (
                <SplitMark
                  key={`split-${split.index}`}
                  split={split}
                  at={p}
                  k={k}
                  radius={dims.marker}
                />
              )
            );
          })}

        {/* Caller-pinned waypoints as per-kind coloured diamonds. */}
        {visibility.waypoints &&
          waypointMarkers.map((waypoint) => {
            const p = markerAt(waypoint.index);
            if (!p) return null;
            return (
              <path
                key={`waypoint-${waypoint.index}-${waypoint.title}`}
                d={diamondPath(p.x, p.y, dims.marker * 0.9 * k)}
                fill={WAYPOINT_COLORS[waypoint.kind]}
                stroke="var(--color-background-primary)"
                strokeWidth={2 * k}
                strokeLinejoin="round"
              >
                <title>{waypoint.title}</title>
              </path>
            );
          })}

        {ends.map(
          ({ point, fill }) =>
            point && (
              <circle
                key={fill}
                cx={point.x}
                cy={point.y}
                r={dims.marker * k}
                fill={fill}
                stroke="var(--color-background-primary)"
                strokeWidth={2 * k}
              />
            ),
        )}

        {route && (
          <GridVias
            route={route}
            frame={projected.frame}
            dragPoint={dragPoint}
            radius={dims.marker * (isMobile ? 1.1 : 0.95) * k}
            k={k}
            onGrab={startViaDrag}
          />
        )}

        {scrubPoint && (
          <circle
            cx={scrubPoint.x}
            cy={scrubPoint.y}
            r={dims.marker * k}
            data-layer="scrub"
            fill="var(--color-text-primary)"
            stroke="var(--color-background-primary)"
            strokeWidth={2 * k}
          />
        )}
      </svg>

      {/* A phone zooms with two fingers. */}
      {!isMobile && (
        <div
          className={styles.zoomControls}
          role="toolbar"
          aria-label="Zoom map"
        >
          <ZoomButton
            label="Zoom in"
            path="M7 3.5v7 M3.5 7h7"
            inert={!canZoomIn(view, base)}
            onClick={() => zoomByCenter(KEYBOARD_ZOOM_FACTOR)}
          />
          <ZoomButton
            label="Zoom out"
            path="M3.5 7h7"
            inert={!isZoomed(view, base)}
            onClick={() => zoomByCenter(1 / KEYBOARD_ZOOM_FACTOR)}
          />
        </div>
      )}
    </>
  );
}

/** A numbered km mark, or a plain dot at the end of a lap. */
function SplitMark({
  split,
  at,
  k,
  radius,
}: {
  split: SplitMarker;
  at: Point;
  k: number;
  radius: number;
}) {
  const numbered = split.km !== undefined;
  return (
    // Scaled as a whole, so that the number keeps its size on the screen.
    <g transform={`translate(${at.x} ${at.y}) scale(${k})`}>
      <circle
        r={numbered ? 8 : radius * 0.65}
        fill="var(--color-background-primary)"
        stroke={LAYER_COLORS.splits}
        strokeWidth={numbered ? 1.5 : 2}
      >
        <title>{split.label}</title>
      </circle>
      {numbered && (
        <text
          className={styles.markNumber}
          fontSize={annotationText.fontSize}
          textAnchor="middle"
          dy="0.36em"
        >
          {split.km}
        </text>
      )}
    </g>
  );
}

function ZoomButton({
  label,
  path,
  inert,
  onClick,
}: {
  label: string;
  path: string;
  inert: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.mapButton}
      aria-label={label}
      // Not `disabled`, which takes the focus off at the last step.
      aria-disabled={inert || undefined}
      onClick={() => !inert && onClick()}
    >
      <svg
        aria-hidden="true"
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      >
        <path d={path} />
      </svg>
    </button>
  );
}
