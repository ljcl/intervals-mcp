import { useViewTool, type ViewToolRegistry } from "@intervals-mcp/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type CameraFrame, type CameraReport } from "./basemapCamera";
import { boundsContain, frameBoundsForRange, trackBounds } from "./basemapData";
import { type MapDims } from "./mapFrame";
import { type ProjectedRoute } from "./normalize";
import { isZoomed, type ViewBox, zoomLevel } from "./panZoom";
import {
  describeView,
  frameForIndexRange,
  gridViewForRange,
  type IndexRange,
  visibleRoute,
} from "./viewport";
import { resolveViewportRequest } from "./viewportRequest";

type LatLng = [number, number];

interface MapCameraOptions {
  name: string;
  distanceKm: number;
  coordinates: LatLng[];
  /** Everything the whole view must hold, when that is more than the route. */
  fit?: LatLng[];
  /** Cumulative metres, aligned with `coordinates`. */
  distance: number[] | undefined;
  projected: ProjectedRoute | null;
  dims: MapDims;
  basemapEnabled: boolean;
  viewToolRegistry: ViewToolRegistry | null;
}

/** The part of the camera that the grid moves: its viewBox. */
export interface GridCamera {
  base: ViewBox;
  view: ViewBox;
  /** Moves without a word: a pointer gesture. */
  setView: (next: ViewBox | ((view: ViewBox) => ViewBox)) => void;
  /** Moves and announces the new view. */
  applyView: (next: ViewBox) => void;
}

export type MapCamera = ReturnType<typeof useMapCamera>;

/** Farther out than this the route is small enough to want the way back. */
const FAR_OUT = 0.7;

/**
 * What the map shows, on whichever view draws it. The basemap is the default
 * and owns a MapLibre camera; a failed style load (blocked origin, offline
 * host) falls back to the SVG grid, whose camera is a viewBox. `set-viewport`,
 * the "Whole route" button and a section row move the one that is showing.
 */
export function useMapCamera({
  name,
  distanceKm,
  coordinates,
  fit = coordinates,
  distance,
  projected,
  dims,
  basemapEnabled,
  viewToolRegistry,
}: MapCameraOptions) {
  const [basemapFailed, setBasemapFailed] = useState(false);
  const showBasemap = basemapEnabled && !basemapFailed && projected !== null;

  const base = useMemo<ViewBox>(
    () => ({ x: 0, y: 0, w: dims.width, h: dims.height }),
    [dims.width, dims.height],
  );
  const [view, setView] = useState<ViewBox>(base);
  useEffect(() => setView(base), [base]);

  // What a view shows, in the one wording (`describeView`) the live region
  // and the model context share: the whole route exactly when every point is
  // in view, otherwise the stretches in view by km.
  const describeVisible = (
    isVisible: (index: number) => boolean,
    zoomFactor: number,
  ) => {
    const visible = visibleRoute(coordinates.length, isVisible, distance);
    return { text: describeView(visible, zoomFactor), whole: visible.whole };
  };
  const describeGrid = (v: ViewBox) =>
    describeVisible(
      (i) => {
        const p = projected?.points[i];
        return (
          p !== undefined &&
          p.x >= v.x &&
          p.x <= v.x + v.w &&
          p.y >= v.y &&
          p.y <= v.y + v.h
        );
      },
      zoomLevel(v, base),
    );
  const describeCamera = ({ zoomFactor, bounds }: CameraReport) =>
    describeVisible((i) => boundsContain(bounds, coordinates[i]!), zoomFactor);

  // Polite screen-reader narration of view changes (the SVG's <desc> is
  // static; this announces the button / keyboard zoom actions and the
  // basemap's camera moves as they happen).
  const [viewMessage, setViewMessage] = useState("");
  const applyView = (next: ViewBox) => {
    setView(next);
    setViewMessage(describeGrid(next).text);
  };

  /** The section that the map was last moved to, until it moves elsewhere. */
  const [section, setSection] = useState<number | null>(null);

  // The basemap owns its camera: this hands it a frame to fit, and every move
  // (the model's or the user's own pan, zoom or resize) reports the bounds in
  // view back here.
  const [frame, setFrame] = useState<CameraFrame | undefined>();
  const frameNonce = useRef(0);
  // The stretch the last frame asked for (null: the whole route) until the
  // camera reports. Reports start on load, which applies a held frame, so
  // one still here when the basemap fails never applied.
  const [unapplied, setUnapplied] = useState<{
    range: IndexRange | null;
  } | null>(null);
  const frameBasemap = (
    bounds: CameraFrame["bounds"],
    range: IndexRange | null,
  ) => {
    frameNonce.current += 1;
    setFrame({ bounds, nonce: frameNonce.current });
    setUnapplied({ range });
  };
  /** The basemap camera's last report. */
  const [report, setReport] = useState<CameraReport | null>(null);
  const handleCamera = (next: CameraReport) => {
    setReport(next);
    setViewMessage(describeCamera(next).text);
    setUnapplied(null);
    if (next.byHand) setSection(null);
  };

  // The fallback grid starts from the whole route, so a camera the basemap
  // reported must not outlive it. A frame it never got to apply (sent before
  // a failed load, #144) is framed and announced on the grid instead.
  const [cameraView, setCameraView] = useState(showBasemap);
  if (cameraView !== showBasemap) {
    setCameraView(showBasemap);
    setReport(null);
    setFrame(undefined);
    setUnapplied(null);
    const pending =
      !showBasemap && projected && unapplied
        ? gridViewForRange(projected.points, unapplied.range, base)
        : null;
    if (pending) applyView(pending);
    else setViewMessage("");
  }

  const showWhole = () => {
    setSection(null);
    const whole = showBasemap ? trackBounds(fit) : null;
    if (whole) frameBasemap(whole, null);
    else applyView(base);
  };
  /** Frames a stretch; false when it has no geometry. */
  const showRange = (range: IndexRange, ofSection: number | null = null) => {
    if (!projected) return false;
    if (showBasemap) {
      const bounds = frameBoundsForRange(coordinates, range);
      if (!bounds) return false;
      frameBasemap(bounds, range);
    } else {
      const next = frameForIndexRange(projected.points, range, base);
      if (!next) return false;
      applyView(next);
    }
    setSection(ofSection);
    return true;
  };

  /**
   * `set-viewport`: the model frames a stretch of the course by distance, so
   * "show me the climb at 14 km" moves the map instead of describing it. The
   * tool is declared before `connect()`, long before this component exists,
   * and installed here. The reply is the same on both views.
   */
  useViewTool(viewToolRegistry, "set-viewport", (args) => {
    const request = resolveViewportRequest(args, distance, distanceKm);
    if (request.kind === "error") return { text: request.text, isError: true };

    if (request.kind === "reset") {
      showWhole();
      return { text: `Showing the whole route (${distanceKm.toFixed(1)} km).` };
    }
    if (!projected) {
      return {
        text: "This track has no GPS geometry to frame.",
        isError: true,
      };
    }
    if (!showRange(request.range)) {
      return { text: "That stretch has no geometry to frame.", isError: true };
    }
    return {
      text: `Framed ${request.fromKm.toFixed(1)}–${request.toKm.toFixed(1)} km of ${name}.`,
    };
  });

  const seen = showBasemap
    ? report && describeCamera(report)
    : describeGrid(view);
  const away = showBasemap
    ? report !== null && (!seen?.whole || report.zoomFactor < FAR_OUT)
    : isZoomed(view, base);

  // Another line on the same map (a suggested route that is chosen): the
  // whole of it is in view, or the camera goes back to everything.
  const line = useRef(coordinates);
  useEffect(() => {
    if (line.current === coordinates) return;
    line.current = coordinates;
    const partial = unapplied
      ? unapplied.range !== null
      : seen !== null && !seen.whole;
    if (partial) showWhole();
    else if (seen && viewMessage) setViewMessage(seen.text);
  });

  // What the grid itself does is a move by hand.
  const setViewByHand = useCallback<GridCamera["setView"]>((next) => {
    setSection(null);
    setView(next);
  }, []);
  const grid: GridCamera = {
    base,
    view,
    setView: setViewByHand,
    applyView: (next) => {
      setSection(null);
      applyView(next);
    },
  };
  return {
    showBasemap,
    fit,
    failBasemap: () => setBasemapFailed(true),
    grid,
    frame,
    handleCamera,
    viewMessage,
    /** What the view shows, when that is not the whole route. */
    partialView: seen && !seen.whole ? seen.text : null,
    /** The map was moved, so there is a way back to offer. */
    away,
    section,
    showWhole,
    showRange,
  };
}
