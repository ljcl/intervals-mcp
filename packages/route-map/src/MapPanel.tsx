import { FillChart, VisuallyHidden } from "@intervals-mcp/ui";
import { type ReactNode, useMemo } from "react";
import { endsMeet } from "./a11yDescription";
import { BasemapView } from "./BasemapView";
import { type BasemapRouteOverlay } from "./basemapOverlays";
import { ElevationStrip } from "./ElevationStrip";
import { GridMap } from "./GridMap";
import { DIMS } from "./mapFrame";
import { buildTrackSegments, type ColorRun } from "./metrics";
import { type ProjectedRoute, pointsPath } from "./normalize";
import { Readout } from "./Readout";
import styles from "./RouteMap.module.css";
import { readingAt, readingText } from "./reading";
import { type SectionRun } from "./routeLayers";
import { type Alternative, type RouteMapData } from "./types";
import { type MapCamera } from "./useMapCamera";
import { type RouteDrawing } from "./useRouteDrawing";
import { type OnScrub, useScrub } from "./useScrub";

const NO_RUNS: ColorRun[] = [];
const NO_ALTERNATIVES: Alternative[] = [];
const ignore: OnScrub = () => {};

interface MapPanelProps {
  data: RouteMapData;
  isMobile: boolean;
  projected: ProjectedRoute;
  camera: MapCamera;
  drawing: RouteDrawing;
  /** One narration for both views: a canvas has no accessible content. */
  description: string;
  /** A stored route's sections, which then colour the line. */
  sections?: SectionRun[];
  /** A suggested route is one plain line: its colour says that it is chosen. */
  plain?: boolean;
  alternatives?: Alternative[];
  onPickAlternative?: (id: string) => void;
  route?: BasemapRouteOverlay | null;
  /** Another key is another map; the same key keeps the map and its tiles. */
  mapKey: string;
  /** A question about the map, asked in the place of the readout. */
  prompt?: ReactNode;
}

/**
 * The map on the basemap or the grid, the values at the chosen point, and the
 * elevation profile: one point is chosen on all three.
 */
export function MapPanel({
  data,
  isMobile,
  projected,
  camera,
  drawing,
  description,
  sections,
  plain = false,
  alternatives = NO_ALTERNATIVES,
  onPickAlternative,
  route = null,
  mapKey,
  prompt,
}: MapPanelProps) {
  const { series, active, visible } = drawing;
  const { points } = projected;
  const segments = useMemo(() => {
    if (sections)
      return sections
        .filter((section) => section.endIndex > section.startIndex)
        .map((section) => ({
          path: pointsPath(
            points.slice(section.startIndex, section.endIndex + 1),
          ),
          color: section.color.css,
        }));
    return active && !plain ? buildTrackSegments(points, active) : [];
  }, [sections, points, active, plain]);

  const { index, scrub } = useScrub(points.length, data.id);
  // Without a stream a point has no value to show.
  const onScrub = series.length > 0 ? scrub : ignore;
  const reading =
    index !== null ? readingAt(index, data.streams, series) : null;

  const altitude = data.streams?.altitude;
  const shared = {
    loop: endsMeet(data.coordinates),
    alternatives,
    onPickAlternative,
    splitMarkers: drawing.splitMarkers,
    waypointMarkers: drawing.waypointMarkers,
    stretches: drawing.stretches,
    route,
    visibility: visible,
    scrubIndex: index,
    onScrub,
  };

  return (
    <>
      <FillChart
        className={styles.map}
        // The grid and the canvas both take the focus on a tap.
        onKeyDown={(e) => {
          if (e.key === "Escape") onScrub(null, "hold");
        }}
      >
        {camera.showBasemap ? (
          <>
            <VisuallyHidden>{description}</VisuallyHidden>
            <BasemapView
              key={mapKey}
              {...shared}
              accessibleLabel={`Map of ${data.name}`}
              coordinates={data.coordinates}
              fit={camera.fit}
              colorRuns={plain ? NO_RUNS : drawing.colorRuns}
              mode={isMobile ? "mobile" : "desktop"}
              onFail={camera.failBasemap}
              frame={camera.frame}
              onCamera={camera.handleCamera}
            />
          </>
        ) : (
          <GridMap
            {...shared}
            name={data.name}
            distance={data.distance}
            description={description}
            dims={isMobile ? DIMS.mobile : DIMS.desktop}
            projected={projected}
            camera={camera.grid}
            segments={segments}
            isMobile={isMobile}
          />
        )}
        {camera.away && (
          <button
            type="button"
            className={styles.mapButton}
            data-whole=""
            onClick={camera.showWhole}
          >
            Whole route
          </button>
        )}
        {/* Polite narration of view changes for screen-reader users. */}
        <p className={styles.live} aria-live="polite">
          {camera.viewMessage}
        </p>
      </FillChart>
      {prompt ||
        (series.length > 0 && (
          <Readout reading={reading} values={series.length} touch={isMobile} />
        ))}
      {altitude && altitude.length === data.coordinates.length && (
        <ElevationStrip
          name={data.name}
          altitude={altitude}
          distance={data.streams?.distance}
          routeM={data.distance}
          waypointMarkers={visible.waypoints ? drawing.waypointMarkers : []}
          scrubIndex={index}
          readout={reading && readingText(reading)}
          onScrub={onScrub}
        />
      )}
    </>
  );
}
