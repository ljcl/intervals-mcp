/**
 * MapLibre basemap renderer: OpenFreeMap's Liberty style (its dark style in a
 * dark host theme) behind the track, the default view when tiles are
 * reachable (the offline SVG grid is the silent fallback). Owns its own camera,
 * which the caller can also frame (`set-viewport`, "Whole route") and which
 * reports every move back, so the caller describes the camera the user
 * actually sees. What is drawn is in `basemapOverlays.ts`; new data goes into
 * the live sources, so a change of route keeps the map and its tiles.
 */

import { useDocumentTheme } from "@modelcontextprotocol/ext-apps/react";
import * as maplibregl from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import {
  type CameraFrame,
  type CameraReport,
  createBasemapCamera,
} from "./basemapCamera";
import {
  nearestLatLngIndex,
  tappedLine,
  trackBounds,
  viasToGeoJson,
} from "./basemapData";
import {
  type Basemap,
  createBasemap,
  STYLE_URLS,
  useFullscreenGestures,
} from "./basemapMap";
import {
  addNumberImages,
  addRouteOverlays,
  type OverlayState,
  SPLITS_LAYER,
  TOGGLED_LAYERS,
  updateRouteSources,
  VIAS_LAYER,
  WAYPOINTS_LAYER,
} from "./basemapOverlays";
import styles from "./RouteMap.module.css";
import { type OnScrub } from "./useScrub";

export type { BasemapEdit, BasemapRouteOverlay } from "./basemapOverlays";

export interface BasemapLayerVisibility {
  splits: boolean;
  waypoints: boolean;
}

/** How far from a line a pointer and a finger still pick it. */
const REACH_PX = { desktop: 8, mobile: 18 };

interface BasemapViewProps
  extends Pick<
      OverlayState,
      | "coordinates"
      | "colorRuns"
      | "splitMarkers"
      | "waypointMarkers"
      | "scrubIndex"
    >,
    Partial<
      Pick<OverlayState, "loop" | "alternatives" | "stretches" | "route">
    > {
  /** Accessible name for the map canvas (MapLibre's default is just "Map"). */
  accessibleLabel: string;
  /** What the map opens on, when that is more than the route. */
  fit?: Array<[number, number]>;
  /** A tap on one of the `alternatives`. */
  onPickAlternative?: (id: string) => void;
  /** Footer legend toggles, applied as layer visibility. */
  visibility: BasemapLayerVisibility;
  mode: "mobile" | "desktop";
  /** Scrub from map hover/tap; null clears. */
  onScrub: OnScrub;
  /** Tiles failed to load — the caller falls back to the offline grid. */
  onFail: () => void;
  /** Bounds to fit the camera to; a new nonce moves it again. */
  frame?: CameraFrame;
  /** Every camera move, the user's own included: the bounds in view and the
   * zoom relative to the whole-route fit. */
  onCamera?: (camera: CameraReport) => void;
}

const NONE: never[] = [];

export function BasemapView({
  accessibleLabel,
  coordinates,
  colorRuns,
  loop = false,
  fit = coordinates,
  alternatives = NONE,
  onPickAlternative,
  splitMarkers,
  waypointMarkers,
  stretches = NONE,
  route = null,
  visibility,
  mode,
  scrubIndex,
  onScrub,
  onFail,
  frame,
  onCamera,
}: BasemapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  // useHostStyles puts the host theme on the document; this follows it.
  const styleUrl = STYLE_URLS[useDocumentTheme()];
  const styleUrlRef = useRef(styleUrl);
  const basemapRef = useRef<Basemap | null>(null);
  const cameraRef = useRef<ReturnType<typeof createBasemapCamera> | null>(null);
  const [loaded, setLoaded] = useState(false);

  const overlays: OverlayState = {
    coordinates,
    colorRuns,
    loop,
    alternatives,
    splitMarkers,
    waypointMarkers,
    stretches,
    route,
    scrubIndex,
    touch: mode === "mobile",
  };
  // Latest values for handlers bound once at map creation.
  const latest = useRef({
    overlays,
    fit,
    mode,
    onScrub,
    onFail,
    onCamera,
    onPickAlternative,
  });
  latest.current = {
    overlays,
    fit,
    mode,
    onScrub,
    onFail,
    onCamera,
    onPickAlternative,
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const bounds = trackBounds(latest.current.fit);
    if (!bounds) return;

    const popup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
    });

    const basemap = createBasemap({
      container,
      styleUrl: styleUrlRef.current,
      bounds,
      foldCredit: latest.current.mode === "mobile",
      onCreate: (created) => {
        cameraRef.current = createBasemapCamera(
          created,
          (camera) => latest.current.onCamera?.(camera),
          bounds,
        );
      },
      addOverlays: (target) => {
        addRouteOverlays(target, latest.current.overlays);
        setLoaded(true);
      },
      onFail: () => latest.current.onFail(),
    });
    const { map } = basemap;
    basemapRef.current = basemap;

    map.on("load", () => {
      // Hover popups for the point markers ("Lap 2"). Bound only to layers
      // that actually got added: delegated listeners on a missing layer make
      // maplibre error on every pointer move.
      for (const layerId of [SPLITS_LAYER, WAYPOINTS_LAYER, VIAS_LAYER]) {
        if (!map.getLayer(layerId)) continue;
        map.on("mousemove", layerId, (e) => {
          const title = e.features?.[0]?.properties?.title;
          if (typeof title !== "string" || title.length === 0) return;
          map.getCanvas().style.cursor = "pointer";
          popup.setLngLat(e.lngLat).setText(title).addTo(map);
        });
        map.on("mouseleave", layerId, () => {
          map.getCanvas().style.cursor = "";
          popup.remove();
        });
      }
    });

    const nearest = (lngLat: maplibregl.LngLat) =>
      nearestLatLngIndex(
        latest.current.overlays.coordinates,
        lngLat.lat,
        lngLat.lng,
      );
    const editOf = () => latest.current.overlays.route?.edit;
    /** The via point under a map point, when the route can be changed. */
    const viaAt = (point: maplibregl.PointLike): string | null => {
      if (!editOf() || !map.getLayer(VIAS_LAYER)) return null;
      const id = map.queryRenderedFeatures(point, { layers: [VIAS_LAYER] })[0]
        ?.properties?.id;
      return typeof id === "string" ? id : null;
    };
    /** The suggested route that a tap means, when it is not the chosen one. */
    const alternativeAt = (point: maplibregl.Point): string | null => {
      const { overlays, mode } = latest.current;
      if (overlays.alternatives.length === 0) return null;
      const toScreen = (line: Array<[number, number]>) =>
        line.map(([lat, lng]) => map.project([lng, lat]));
      return tappedLine(
        point,
        toScreen(overlays.coordinates),
        overlays.alternatives.map(({ id, coordinates }) => ({
          id,
          points: toScreen(coordinates),
        })),
        REACH_PX[mode],
      );
    };

    // Dragging a via point: the map does not pan while the point moves, the
    // point follows the pointer, and letting go asks to move it there.
    let drag: { id: string; at: maplibregl.LngLat | null } | null = null;
    const onDragMove = (
      e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent,
    ) => {
      const { route } = latest.current.overlays;
      if (!drag || !route) return;
      drag.at = e.lngLat;
      void map.getSource<maplibregl.GeoJSONSource>("vias")?.setData(
        viasToGeoJson(route.vias, route.selectedViaId, {
          id: drag.id,
          point: [e.lngLat.lat, e.lngLat.lng],
        }),
      );
    };
    const onDragEnd = () => {
      map.off("mousemove", onDragMove);
      map.off("touchmove", onDragMove);
      const done = drag;
      drag = null;
      map.getCanvas().style.cursor = "";
      if (done?.at) editOf()?.onMoveVia(done.id, done.at.lat, done.at.lng);
    };
    const onDragStart = (
      e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent,
    ) => {
      if ("points" in e && e.points.length !== 1) return;
      const id = viaAt(e.point);
      if (!id) return;
      // Keeps the map from panning under the point.
      e.preventDefault();
      drag = { id, at: null };
      map.getCanvas().style.cursor = "grabbing";
      map.on("mousemove", onDragMove);
      map.on("touchmove", onDragMove);
      map.once("mouseup", onDragEnd);
      map.once("touchend", onDragEnd);
    };
    map.on("mousedown", onDragStart);
    map.on("touchstart", onDragStart);

    map.on("mousemove", (e) => {
      if (!drag && basemap.isLoaded())
        latest.current.onScrub(nearest(e.lngLat));
    });
    // Touch drags pan the map; a tap is the touch scrub gesture. While the
    // route is being changed, a tap on a via point selects it, and in add
    // mode a tap anywhere else adds a point there.
    map.on("click", (e) => {
      if (!basemap.isLoaded()) return;
      const edit = editOf();
      const via = edit && viaAt(e.point);
      if (via) {
        edit.onSelectVia(via);
        return;
      }
      if (edit?.addMode) {
        edit.onPick(e.lngLat.lat, e.lngLat.lng);
        return;
      }
      const other = alternativeAt(e.point);
      if (other) latest.current.onPickAlternative?.(other);
      else latest.current.onScrub(nearest(e.lngLat), "tap");
    });
    map.on("mouseout", () => latest.current.onScrub(null));

    return () => {
      cameraRef.current = null;
      basemapRef.current = null;
      popup.remove();
      basemap.remove();
    };
    // The map is created once per mount.
  }, []);

  useFullscreenGestures(basemapRef);

  // Host theme changes swap the style on the live map, camera untouched.
  useEffect(() => {
    if (styleUrl === styleUrlRef.current) return;
    styleUrlRef.current = styleUrl;
    setLoaded(false);
    basemapRef.current?.restyle(styleUrl);
  }, [styleUrl]);

  // Declared after the map-creation effect so the camera exists on mount; a
  // frame that arrives before the style loads is held until it does.
  useEffect(() => {
    if (frame) cameraRef.current?.frame(frame);
  }, [frame]);

  // MapLibre exposes the canvas as a region labelled just "Map"; give it the
  // route's name instead (the visually-hidden narration sits alongside).
  useEffect(() => {
    basemapRef.current?.map
      .getCanvas()
      .setAttribute("aria-label", accessibleLabel);
  }, [accessibleLabel]);

  // Keep the sources in sync without recreating the map.
  useEffect(() => {
    const map = basemapRef.current?.map;
    if (!loaded || !map) return;
    addNumberImages(map, splitMarkers);
    updateRouteSources(
      map,
      {
        ...latest.current.overlays,
        coordinates,
        colorRuns,
        alternatives,
        stretches,
        splitMarkers,
        waypointMarkers,
      },
      [
        "alternatives",
        "track",
        "stretches",
        "splits",
        "waypoints",
        "endpoints",
      ],
    );
  }, [
    coordinates,
    colorRuns,
    alternatives,
    stretches,
    splitMarkers,
    waypointMarkers,
    loaded,
  ]);

  useEffect(() => {
    const map = basemapRef.current?.map;
    if (loaded && map)
      updateRouteSources(
        map,
        { ...latest.current.overlays, coordinates, scrubIndex },
        ["scrub"],
      );
  }, [scrubIndex, coordinates, loaded]);

  // Via points follow the selection, and go back when a move is refused.
  useEffect(() => {
    const map = basemapRef.current?.map;
    if (loaded && map)
      updateRouteSources(map, { ...latest.current.overlays, route }, ["vias"]);
  }, [route, loaded]);

  // Footer legend toggles map onto layer visibility.
  const { splits, waypoints } = visibility;
  useEffect(() => {
    const map = basemapRef.current?.map;
    if (!loaded || !map) return;
    const show = (ids: readonly string[], shown: boolean) => {
      for (const id of ids)
        if (map.getLayer(id))
          map.setLayoutProperty(id, "visibility", shown ? "visible" : "none");
    };
    show(TOGGLED_LAYERS.splits, splits);
    show(TOGGLED_LAYERS.waypoints, waypoints);
  }, [splits, waypoints, loaded]);

  return (
    <div
      ref={containerRef}
      className={styles.basemap}
      data-adding={route?.edit?.addMode || undefined}
    />
  );
}
