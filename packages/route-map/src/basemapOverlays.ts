/**
 * What `BasemapView` draws on the map, as sources and layers. A new style
 * starts empty, so `addRouteOverlays` runs again with each one; between
 * styles, `updateRouteSources` puts new data in the live sources.
 */
import {
  type AddLayerObject,
  type GeoJSONSource,
  type Map as MapLibreMap,
  type SourceSpecification,
} from "maplibre-gl";
import { type SplitMarker, type WaypointMarker } from "./annotations";
import {
  alternativesToGeoJson,
  BASEMAP_COLORS,
  endpointsToGeoJson,
  pointsToGeoJson,
  rangeToGeoJson,
  splitsToGeoJson,
  stretchesToGeoJson,
  trackToGeoJson,
  viasToGeoJson,
  waypointsToGeoJson,
} from "./basemapData";
import { type ColorRun } from "./metrics";
import { type StretchMarker } from "./routeLayers";
import { type Alternative, type RouteVia } from "./types";

/** The map with a style loaded, and adds that cannot blank each other. */
export interface BasemapOverlays {
  map: MapLibreMap;
  addSource: (id: string, spec: SourceSpecification) => void;
  addLayer: (spec: AddLayerObject) => void;
}

/** Plain-track color when no metric is selected (matches the SVG view). */
const FALLBACK_TRACK_COLOR = "#3b82f6";

/** Annotation layer ids. */
export const SPLITS_LAYER = "splits";
const SPLIT_NUMBERS_LAYER = "splits-number";
export const WAYPOINTS_LAYER = "waypoints";
const WAYPOINTS_DOT_LAYER = "waypoints-dot";
const STRETCHES_LAYER = "stretches";
export const VIAS_LAYER = "vias";

/** The layers behind each toggle of the legend. */
export const TOGGLED_LAYERS = {
  splits: [SPLITS_LAYER, SPLIT_NUMBERS_LAYER],
  waypoints: [WAYPOINTS_LAYER, WAYPOINTS_DOT_LAYER, STRETCHES_LAYER],
};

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
  /** Where a dragged point waits for a yes or a no. */
  moved?: { id: string; point: [number, number] } | null;
  /** Null when the shown version cannot be changed here. */
  edit: BasemapEdit | null;
}

export interface OverlayState {
  coordinates: Array<[number, number]>;
  colorRuns: ColorRun[];
  /** The start and the finish are one place. */
  loop: boolean;
  alternatives: Alternative[];
  splitMarkers: SplitMarker[];
  waypointMarkers: WaypointMarker[];
  stretches: StretchMarker[];
  route: BasemapRouteOverlay | null;
  scrubIndex: number | null;
  /** Bigger via points on a phone, where a finger drags them. */
  touch: boolean;
}

/** The data of every source that can change while the map is up. */
const SOURCE_DATA = {
  alternatives: (s: OverlayState) => alternativesToGeoJson(s.alternatives),
  track: (s: OverlayState) =>
    trackToGeoJson(s.coordinates, s.colorRuns, FALLBACK_TRACK_COLOR),
  stretches: (s: OverlayState) =>
    stretchesToGeoJson(s.coordinates, s.stretches),
  splits: (s: OverlayState) => splitsToGeoJson(s.coordinates, s.splitMarkers),
  waypoints: (s: OverlayState) =>
    waypointsToGeoJson(s.coordinates, s.waypointMarkers),
  vias: ({ route }: OverlayState) =>
    viasToGeoJson(
      route?.vias ?? [],
      route?.selectedViaId ?? null,
      route?.moved,
    ),
  endpoints: (s: OverlayState) => endpointsToGeoJson(s.coordinates, s.loop),
  scrub: ({ coordinates, scrubIndex }: OverlayState) =>
    pointsToGeoJson([
      {
        at: scrubIndex != null ? coordinates[scrubIndex] : undefined,
        properties: {},
      },
    ]),
};
type RouteSource = keyof typeof SOURCE_DATA;

/** New data for the live sources; the camera and the tiles stay. */
export function updateRouteSources(
  map: MapLibreMap,
  state: OverlayState,
  ids: RouteSource[],
) {
  for (const id of ids)
    void map.getSource<GeoJSONSource>(id)?.setData(SOURCE_DATA[id](state));
}

const NUMBER_PX = 16;
/** Drawn at twice the size, so that it is sharp on a phone. */
const NUMBER_SCALE = 2;

/**
 * A km number as a picture. A text layer would need the style's glyph files,
 * which another style (and a test without the network) does not have.
 */
function numberImage(text: string): ImageData | null {
  const size = NUMBER_PX * NUMBER_SCALE;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.font = `600 ${10 * NUMBER_SCALE}px system-ui, sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = BASEMAP_COLORS.number;
  context.fillText(text, size / 2, size / 2 + NUMBER_SCALE / 2);
  return context.getImageData(0, 0, size, size);
}

/** Adds the picture of every km number that the marks use. */
export function addNumberImages(map: MapLibreMap, splits: SplitMarker[]) {
  for (const { km } of splits) {
    if (km === undefined || map.hasImage(`km-${km}`)) continue;
    const image = numberImage(String(km));
    if (image) map.addImage(`km-${km}`, image, { pixelRatio: NUMBER_SCALE });
  }
}

const ROUND = { "line-cap": "round", "line-join": "round" } as const;

/** Every overlay, from the bottom to the top. */
export function addRouteOverlays(
  { map, addSource, addLayer }: BasemapOverlays,
  state: OverlayState,
) {
  const { coordinates, route } = state;
  const geojson = (id: RouteSource) =>
    addSource(id, { type: "geojson", data: SOURCE_DATA[id](state) });

  // The options that are not chosen: thin, under the chosen one.
  if (state.alternatives.length > 0) {
    geojson("alternatives");
    addLayer({
      id: "alternatives-casing",
      type: "line",
      source: "alternatives",
      layout: ROUND,
      paint: { "line-color": "#ffffff", "line-width": 5 },
    });
    addLayer({
      id: "alternatives",
      type: "line",
      source: "alternatives",
      layout: ROUND,
      paint: { "line-color": BASEMAP_COLORS.alternative, "line-width": 2 },
    });
  }

  // A stored route: the compared version dashed under everything, and a halo
  // under the part that changed.
  if (route?.compare && route.compare.length > 1) {
    addSource("compare", {
      type: "geojson",
      data: trackToGeoJson(route.compare, [], BASEMAP_COLORS.compare),
    });
    addLayer({
      id: "compare-line",
      type: "line",
      source: "compare",
      layout: ROUND,
      paint: {
        "line-color": BASEMAP_COLORS.compare,
        "line-width": 3,
        "line-opacity": 0.7,
        "line-dasharray": [2, 2],
      },
    });
  }
  if (route?.changed) {
    addSource("changed", {
      type: "geojson",
      data: rangeToGeoJson(
        coordinates,
        route.changed.startIndex,
        route.changed.endIndex,
        BASEMAP_COLORS.changed,
      ),
    });
    addLayer({
      id: "changed-halo",
      type: "line",
      source: "changed",
      layout: ROUND,
      paint: {
        "line-color": BASEMAP_COLORS.changed,
        "line-width": 14,
        "line-opacity": 0.55,
      },
    });
  }

  geojson("track");
  addLayer({
    id: "track-casing",
    type: "line",
    source: "track",
    layout: ROUND,
    paint: { "line-color": "#ffffff", "line-width": 6, "line-opacity": 0.9 },
  });
  addLayer({
    id: "track-line",
    type: "line",
    source: "track",
    layout: ROUND,
    paint: { "line-color": ["get", "color"], "line-width": 3.5 },
  });

  // Stretch pins: a wide, light band in the pin's colour over the line.
  geojson("stretches");
  addLayer({
    id: STRETCHES_LAYER,
    type: "line",
    source: "stretches",
    layout: ROUND,
    paint: {
      "line-color": ["get", "color"],
      "line-width": 10,
      "line-opacity": 0.4,
    },
  });

  geojson("splits");
  addLayer({
    id: SPLITS_LAYER,
    type: "circle",
    source: "splits",
    paint: {
      "circle-radius": ["case", ["has", "image"], 8, 4],
      "circle-color": "#ffffff",
      "circle-stroke-color": BASEMAP_COLORS.split,
      "circle-stroke-width": ["case", ["has", "image"], 1.5, 2],
    },
  });
  addNumberImages(map, state.splitMarkers);
  addLayer({
    id: SPLIT_NUMBERS_LAYER,
    type: "symbol",
    source: "splits",
    filter: ["has", "image"],
    layout: {
      "icon-image": ["get", "image"],
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
  });

  // Waypoints: caller-pinned markers, colored per kind (fuel/climb/…).
  geojson("waypoints");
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

  // Via points: dark circles, a turnaround in amber; the selected one has a
  // wider ring.
  if (route && route.vias.length > 0) {
    const selected = ["==", ["get", "selected"], 1] as [
      "==",
      ["get", string],
      number,
    ];
    geojson("vias");
    addLayer({
      id: VIAS_LAYER,
      type: "circle",
      source: "vias",
      paint: {
        "circle-radius": state.touch ? 10 : 7,
        "circle-color": [
          "match",
          ["get", "kind"],
          "turnaround",
          BASEMAP_COLORS.turnaround,
          BASEMAP_COLORS.via,
        ],
        "circle-stroke-color": [
          "case",
          selected,
          BASEMAP_COLORS.changed,
          "#ffffff",
        ],
        "circle-stroke-width": ["case", selected, 4, 2],
      },
    });
  }

  geojson("endpoints");
  addLayer({
    id: "endpoints",
    type: "circle",
    source: "endpoints",
    paint: {
      "circle-radius": 6,
      "circle-color": ["match", ["get", "kind"], "end", "#7f2c28", "#275b19"],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 2,
    },
  });

  geojson("scrub");
  addLayer({
    id: "scrub",
    type: "circle",
    source: "scrub",
    paint: {
      "circle-radius": 6,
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
}
