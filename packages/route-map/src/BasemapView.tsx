/**
 * MapLibre basemap renderer: OpenFreeMap's Liberty style (its dark style in a
 * dark host theme) behind the track, the default view when tiles are
 * reachable (the offline SVG grid is the silent fallback). Owns its own camera — MapLibre's native zoom/pan with
 * cooperative gestures so the conversation keeps scrolling — which the caller
 * can also frame (`set-viewport`) and which reports every move back, so the
 * caller describes the camera the user actually sees. Renders the full
 * feature set as map layers: the metric-colored track (GeoJSON line features
 * per color run), lap/km split dots, and the scrub marker + value tooltip
 * shared with the elevation strip through the scrub index.
 */

import { useDocumentTheme } from "@modelcontextprotocol/ext-apps/react";
import * as maplibregl from "maplibre-gl";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type SplitMarker, type WaypointMarker } from "./annotations";
import {
  type CameraFrame,
  type CameraReport,
  createBasemapCamera,
} from "./basemapCamera";
import {
  BASEMAP_COLORS,
  nearestLatLngIndex,
  type PointFeatureCollection,
  rangeToGeoJson,
  splitsToGeoJson,
  stretchesToGeoJson,
  trackBounds,
  trackToGeoJson,
  viasToGeoJson,
  waypointsToGeoJson,
} from "./basemapData";
import {
  type Basemap,
  type BasemapOverlays,
  createBasemap,
  STYLE_URLS,
} from "./basemapMap";
import { type ColorRun } from "./metrics";
import styles from "./RouteMap.module.css";
import { type StretchMarker } from "./routeLayers";
import { type RouteVia } from "./types";

/** Plain-track color when no metric is selected (matches the SVG view). */
const FALLBACK_TRACK_COLOR = "#3b82f6";

/** Annotation layer ids, in render order. */
const SPLITS_LAYER = "splits";
const WAYPOINTS_LAYER = "waypoints";
const WAYPOINTS_DOT_LAYER = "waypoints-dot";
const STRETCHES_LAYER = "stretches";
const VIAS_LAYER = "vias";

export interface BasemapLayerVisibility {
  splits: boolean;
  waypoints: boolean;
}

/** Map gestures that change a stored route. */
export interface BasemapEdit {
  /** A tap or click on the map adds a point there (not a scrub). */
  addMode: boolean;
  onPick: (lat: number, lng: number) => void;
  onSelectVia: (id: string) => void;
  /** A via point was dragged and let go here. */
  onMoveVia: (id: string, lat: number, lng: number) => void;
}

/** What a stored route adds to the map. */
export interface BasemapRouteOverlay {
  /** The compared version's line, drawn dashed under the route. */
  compare: Array<[number, number]> | null;
  /** The part that changed from the compared version, as track indices. */
  changed: { startIndex: number; endIndex: number } | null;
  vias: RouteVia[];
  selectedViaId: string | null;
  /** Null when the shown version cannot be changed here. */
  edit: BasemapEdit | null;
}

interface BasemapViewProps {
  /** Accessible name for the map canvas (MapLibre's default is just "Map"). */
  accessibleLabel: string;
  coordinates: Array<[number, number]>;
  colorRuns: ColorRun[];
  /** Resolved annotation markers (already index-anchored). */
  splitMarkers: SplitMarker[];
  waypointMarkers: WaypointMarker[];
  /** Stretch pins, highlighted along the line with the waypoints. */
  stretches?: StretchMarker[];
  /** A stored route's compare line, changed part, vias and edit gestures. */
  route?: BasemapRouteOverlay | null;
  /** Footer legend toggles, applied as layer visibility. */
  visibility: BasemapLayerVisibility;
  mode: "mobile" | "desktop";
  scrubIndex: number | null;
  /** Scrub from map hover/tap; null clears. */
  onScrub: (index: number | null) => void;
  /** Value tooltip content for the current scrub index, rendered at the
   * scrubbed point; the caller owns the content, this view owns position. */
  scrubTip?: ReactNode;
  /** Tiles failed to load — the caller falls back to the offline grid. */
  onFail: () => void;
  /** Bounds to fit the camera to; a new nonce moves it again. */
  frame?: CameraFrame;
  /** Every camera move, the user's own included: the bounds in view and the
   * zoom relative to the whole-route fit. */
  onCamera?: (camera: CameraReport) => void;
}

function scrubPointGeoJson(
  coordinates: Array<[number, number]>,
  index: number | null,
): PointFeatureCollection {
  const pair = index != null ? coordinates[index] : undefined;
  return {
    type: "FeatureCollection",
    features: pair
      ? [
          {
            type: "Feature",
            properties: {},
            geometry: { type: "Point", coordinates: [pair[1], pair[0]] },
          },
        ]
      : [],
  };
}

export function BasemapView({
  accessibleLabel,
  coordinates,
  colorRuns,
  splitMarkers,
  waypointMarkers,
  stretches = [],
  route = null,
  visibility,
  mode,
  scrubIndex,
  onScrub,
  scrubTip,
  onFail,
  frame,
  onCamera,
}: BasemapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  // useHostStyles puts the host theme on the document; this follows it.
  const styleUrl = STYLE_URLS[useDocumentTheme()];
  const styleUrlRef = useRef(styleUrl);
  const basemapRef = useRef<Basemap | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const cameraRef = useRef<ReturnType<typeof createBasemapCamera> | null>(null);
  const [loaded, setLoaded] = useState(false);
  // Tooltip anchor in container pixels, recomputed on scrub and camera moves.
  const [tipPoint, setTipPoint] = useState<{ x: number; y: number } | null>(
    null,
  );

  const track = useMemo(
    () => trackToGeoJson(coordinates, colorRuns, FALLBACK_TRACK_COLOR),
    [coordinates, colorRuns],
  );

  // Latest values for handlers bound once at map creation.
  const onScrubRef = useRef(onScrub);
  onScrubRef.current = onScrub;
  const onFailRef = useRef(onFail);
  onFailRef.current = onFail;
  const onCameraRef = useRef(onCamera);
  onCameraRef.current = onCamera;
  const coordinatesRef = useRef(coordinates);
  coordinatesRef.current = coordinates;
  const trackRef = useRef(track);
  trackRef.current = track;
  const scrubIndexRef = useRef(scrubIndex);
  scrubIndexRef.current = scrubIndex;
  const annotationsRef = useRef({ splitMarkers, waypointMarkers, stretches });
  annotationsRef.current = { splitMarkers, waypointMarkers, stretches };
  const routeRef = useRef(route);
  routeRef.current = route;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const bounds = trackBounds(coordinatesRef.current);
    if (!bounds) return;

    const popup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
    });

    // A new style starts empty, so the overlays go on again with each one.
    const addOverlays = ({ map, addSource, addLayer }: BasemapOverlays) => {
      const coords = coordinatesRef.current;
      const { splitMarkers, waypointMarkers, stretches } =
        annotationsRef.current;
      const overlay = routeRef.current;

      // A stored route: the compared version dashed under everything, and
      // a halo under the part that changed.
      if (overlay?.compare && overlay.compare.length > 1) {
        addSource("compare", {
          type: "geojson",
          data: trackToGeoJson(overlay.compare, [], BASEMAP_COLORS.compare),
        });
        addLayer({
          id: "compare-line",
          type: "line",
          source: "compare",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": BASEMAP_COLORS.compare,
            "line-width": 3,
            "line-opacity": 0.7,
            "line-dasharray": [2, 2],
          },
        });
      }
      if (overlay?.changed) {
        addSource("changed", {
          type: "geojson",
          data: rangeToGeoJson(
            coords,
            overlay.changed.startIndex,
            overlay.changed.endIndex,
            BASEMAP_COLORS.changed,
          ),
        });
        addLayer({
          id: "changed-halo",
          type: "line",
          source: "changed",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": BASEMAP_COLORS.changed,
            "line-width": 14,
            "line-opacity": 0.55,
          },
        });
      }

      addSource("track", { type: "geojson", data: trackRef.current });
      addLayer({
        id: "track-casing",
        type: "line",
        source: "track",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#ffffff",
          "line-width": 6,
          "line-opacity": 0.9,
        },
      });
      addLayer({
        id: "track-line",
        type: "line",
        source: "track",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 3.5 },
      });

      // Stretch pins: a wide, light band in the pin's colour over the line.
      addSource("stretches", {
        type: "geojson",
        data: stretchesToGeoJson(coords, stretches),
      });
      addLayer({
        id: STRETCHES_LAYER,
        type: "line",
        source: "stretches",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ["get", "color"],
          "line-width": 10,
          "line-opacity": 0.4,
        },
      });

      addSource("splits", {
        type: "geojson",
        data: splitsToGeoJson(coords, splitMarkers),
      });
      addLayer({
        id: SPLITS_LAYER,
        type: "circle",
        source: "splits",
        paint: {
          "circle-radius": 4,
          "circle-color": "#ffffff",
          "circle-stroke-color": BASEMAP_COLORS.split,
          "circle-stroke-width": 2,
        },
      });

      // Waypoints: caller-pinned markers, colored per kind (fuel/climb/…).
      addSource("waypoints", {
        type: "geojson",
        data: waypointsToGeoJson(coords, waypointMarkers),
      });
      addLayer({
        id: WAYPOINTS_LAYER,
        type: "circle",
        source: "waypoints",
        paint: {
          "circle-radius": 6,
          "circle-color": ["get", "color"],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
        },
      });
      addLayer({
        id: WAYPOINTS_DOT_LAYER,
        type: "circle",
        source: "waypoints",
        paint: { "circle-radius": 2, "circle-color": "#ffffff" },
      });

      // Via points: dark circles, a turnaround in amber; the selected one
      // has a wider ring.
      if (overlay && overlay.vias.length > 0) {
        addSource("vias", {
          type: "geojson",
          data: viasToGeoJson(overlay.vias, overlay.selectedViaId),
        });
        addLayer({
          id: VIAS_LAYER,
          type: "circle",
          source: "vias",
          paint: {
            // Bigger on a phone, where a finger drags it.
            "circle-radius": modeRef.current === "mobile" ? 10 : 7,
            "circle-color": [
              "match",
              ["get", "kind"],
              "turnaround",
              BASEMAP_COLORS.turnaround,
              BASEMAP_COLORS.via,
            ],
            "circle-stroke-color": [
              "case",
              ["==", ["get", "selected"], 1],
              BASEMAP_COLORS.changed,
              "#ffffff",
            ],
            "circle-stroke-width": [
              "case",
              ["==", ["get", "selected"], 1],
              4,
              2,
            ],
          },
        });
      }

      const endpoints: PointFeatureCollection = {
        type: "FeatureCollection",
        features: [
          { kind: "start", pair: coords[0] },
          { kind: "end", pair: coords[coords.length - 1] },
        ].flatMap(({ kind, pair }) =>
          pair
            ? [
                {
                  type: "Feature" as const,
                  properties: { kind },
                  geometry: {
                    type: "Point" as const,
                    coordinates: [pair[1], pair[0]] as [number, number],
                  },
                },
              ]
            : [],
        ),
      };
      addSource("endpoints", { type: "geojson", data: endpoints });
      addLayer({
        id: "endpoints",
        type: "circle",
        source: "endpoints",
        paint: {
          "circle-radius": 6,
          "circle-color": [
            "match",
            ["get", "kind"],
            "start",
            "#275b19",
            "#7f2c28",
          ],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
        },
      });

      addSource("scrub", {
        type: "geojson",
        data: scrubPointGeoJson(coords, scrubIndexRef.current),
      });
      addLayer({
        id: "scrub",
        type: "circle",
        source: "scrub",
        paint: {
          "circle-radius": 5,
          "circle-color": "#14141a",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
        },
      });

      // One summary line for bug reports: which overlay layers are live.
      const missing = [
        "track-line",
        "track-casing",
        "endpoints",
        "scrub",
        SPLITS_LAYER,
        WAYPOINTS_LAYER,
      ].filter((id) => !map.getLayer(id));
      if (missing.length > 0) {
        console.error(
          `route-map basemap: ${missing.length} overlay layer(s) missing after load: ${missing.join(", ")}`,
        );
      }

      setLoaded(true);
    };

    const basemap = createBasemap({
      container,
      styleUrl: styleUrlRef.current,
      bounds,
      onCreate: (created) => {
        cameraRef.current = createBasemapCamera(created, (camera) =>
          onCameraRef.current?.(camera),
        );
      },
      addOverlays,
      onFail: () => onFailRef.current(),
    });
    const { map } = basemap;
    mapRef.current = map;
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

    const scrubAt = (lngLat: maplibregl.LngLat) => {
      if (!basemap.isLoaded()) return;
      onScrubRef.current(
        nearestLatLngIndex(coordinatesRef.current, lngLat.lat, lngLat.lng),
      );
    };
    /** The via point under a map point, when the route can be changed. */
    const viaAt = (point: maplibregl.PointLike): string | null => {
      if (!routeRef.current?.edit || !map.getLayer(VIAS_LAYER)) return null;
      const id = map.queryRenderedFeatures(point, { layers: [VIAS_LAYER] })[0]
        ?.properties?.id;
      return typeof id === "string" ? id : null;
    };

    // Dragging a via point: the map does not pan while the point moves, the
    // point follows the pointer, and letting go asks to move it there.
    let drag: { id: string; at: maplibregl.LngLat | null } | null = null;
    const viaSource = () =>
      map.getSource<maplibregl.GeoJSONSource>("vias") ?? null;
    const onDragMove = (
      e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent,
    ) => {
      const overlay = routeRef.current;
      if (!drag || !overlay) return;
      drag.at = e.lngLat;
      void viaSource()?.setData(
        viasToGeoJson(overlay.vias, overlay.selectedViaId, {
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
      if (done?.at) {
        routeRef.current?.edit?.onMoveVia(done.id, done.at.lat, done.at.lng);
      }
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
      if (!drag) scrubAt(e.lngLat);
    });
    // Touch drags pan the map; a tap is the touch scrub gesture. While the
    // route is being changed, a tap on a via point selects it, and in add
    // mode a tap anywhere else adds a point there.
    map.on("click", (e) => {
      const edit = routeRef.current?.edit;
      if (edit) {
        const id = viaAt(e.point);
        if (id) {
          edit.onSelectVia(id);
          return;
        }
        if (edit.addMode) {
          edit.onPick(e.lngLat.lat, e.lngLat.lng);
          return;
        }
      }
      scrubAt(e.lngLat);
    });
    map.on("mouseout", () => onScrubRef.current(null));

    // Keep the tooltip glued to the scrubbed point while the camera moves.
    const repositionTip = () => {
      const index = scrubIndexRef.current;
      const pair = index != null ? coordinatesRef.current[index] : undefined;
      setTipPoint(pair ? map.project([pair[1], pair[0]]) : null);
    };
    map.on("move", repositionTip);

    return () => {
      mapRef.current = null;
      cameraRef.current = null;
      basemapRef.current = null;
      popup.remove();
      basemap.remove();
    };
    // The map is created once per mount; data changes remount via key.
  }, []);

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
    mapRef.current?.getCanvas().setAttribute("aria-label", accessibleLabel);
  }, [accessibleLabel]);

  // Keep the track + scrub sources in sync without recreating the map.
  useEffect(() => {
    if (!loaded) return;
    const source = mapRef.current?.getSource<maplibregl.GeoJSONSource>("track");
    void source?.setData(track);
  }, [track, loaded]);

  useEffect(() => {
    if (!loaded) return;
    const map = mapRef.current;
    if (!map) return;
    void map
      .getSource<maplibregl.GeoJSONSource>("scrub")
      ?.setData(scrubPointGeoJson(coordinates, scrubIndex));
    const pair = scrubIndex != null ? coordinates[scrubIndex] : undefined;
    setTipPoint(pair ? map.project([pair[1], pair[0]]) : null);
  }, [scrubIndex, coordinates, loaded]);

  // Via points follow the selection (and drop a drag preview once the
  // route reloads).
  const vias = route?.vias;
  const selectedViaId = route?.selectedViaId ?? null;
  useEffect(() => {
    if (!loaded || !vias) return;
    void mapRef.current
      ?.getSource<maplibregl.GeoJSONSource>("vias")
      ?.setData(viasToGeoJson(vias, selectedViaId));
  }, [vias, selectedViaId, loaded]);

  // Footer legend toggles map onto layer visibility.
  useEffect(() => {
    if (!loaded) return;
    const map = mapRef.current;
    if (!map) return;
    const apply = (layerIds: string[], visible: boolean) => {
      for (const id of layerIds) {
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
        }
      }
    };
    apply([SPLITS_LAYER], visibility.splits);
    apply(
      [WAYPOINTS_LAYER, WAYPOINTS_DOT_LAYER, STRETCHES_LAYER],
      visibility.waypoints,
    );
  }, [visibility, loaded]);

  const containerWidth = containerRef.current?.clientWidth ?? 0;

  return (
    <div className={styles.basemapWrap}>
      <div
        ref={containerRef}
        className={styles.basemap}
        data-compact={mode === "mobile" || undefined}
        data-adding={route?.edit?.addMode || undefined}
      />
      {scrubTip && tipPoint && (
        <div
          className={styles.scrubTip}
          data-flip={
            (containerWidth > 0 && tipPoint.x > containerWidth * 0.55) ||
            undefined
          }
          style={{ left: tipPoint.x, top: tipPoint.y }}
        >
          {scrubTip}
        </div>
      )}
    </div>
  );
}
