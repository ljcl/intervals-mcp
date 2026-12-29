/**
 * The run heatmap on the MapLibre basemap (`basemapMap.ts`): one layer for
 * every line, coloured and widened by its step on the scale, the saved
 * corridors as an outline on top, and the picked line. A tap or the pointer
 * picks the nearest line; the caller owns the pick and its tooltip.
 */
import {
  HEAT_COLORS,
  HEAT_CORRIDOR_COLORS,
  type HeatBounds,
} from "@intervals-mcp/data";
import { useDocumentTheme } from "@modelcontextprotocol/ext-apps/react";
import {
  type ExpressionSpecification,
  type GeoJSONSource,
  type Map as MapLibreMap,
  type MapMouseEvent,
} from "maplibre-gl";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  type CameraFrame,
  type CameraReport,
  createBasemapCamera,
} from "./basemapCamera";
import {
  type Basemap,
  createBasemap,
  STYLE_URLS,
  useFullscreenGestures,
} from "./basemapMap";
import { type BasemapOverlays } from "./basemapOverlays";
import { type HeatTheme, linesToGeoJson } from "./heatmapLayers";
import mapStyles from "./RouteMap.module.css";
import styles from "./RunHeatmap.module.css";

type Path = Array<[number, number]>;

export interface HeatmapViewProps {
  accessibleLabel: string;
  lines: Array<{ path: Path; runs: number }>;
  corridors: Path[];
  /** The picked line, and the point its tooltip is at. */
  picked: { path: Path; point: [number, number] } | null;
  /** The tooltip of the picked line; the view places it. */
  tip: ReactNode;
  /** A point under the pointer or a tap, with how far off a line it may be; null when the pointer leaves. */
  onPoint: (
    at: { point: [number, number]; reach_m: number; tap: boolean } | null,
  ) => void;
  mode: "mobile" | "desktop";
}

/** Metres per CSS pixel at zoom 0 on the equator, with MapLibre's 512-pixel world. */
const EQUATOR_M_PER_PX = 40_075_016.7 / 512;
/** How far from a line a pointer and a finger still pick it. */
const REACH_PX = { desktop: 10, mobile: 20 };

const STEP: ExpressionSpecification = ["get", "step"];
const width = (thin: number, perStep: number): ExpressionSpecification => [
  "+",
  thin,
  ["*", perStep, STEP],
];
/** Line width by zoom and step. */
const LINE_WIDTH: ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["zoom"],
  9,
  width(1, 0.15),
  13,
  width(2, 0.3),
  16,
  width(4, 0.6),
];

const setLines = (map: MapLibreMap | undefined, id: string, paths: Path[]) =>
  void map
    ?.getSource<GeoJSONSource>(id)
    ?.setData(linesToGeoJson(paths.map((path) => ({ path, runs: 1 }))));

export function HeatmapBasemap({
  accessibleLabel,
  lines,
  corridors,
  picked,
  tip,
  onPoint,
  mode,
  bounds,
  frame,
  onCamera,
  onFail,
}: HeatmapViewProps & {
  /** What the map opens on. */
  bounds: HeatBounds;
  /** An area to move to; a new nonce moves again. */
  frame: CameraFrame | null;
  /** Every camera move, the user's own included. */
  onCamera: (camera: CameraReport) => void;
  onFail: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const theme: HeatTheme = useDocumentTheme();
  const basemapRef = useRef<Basemap | null>(null);
  const cameraRef = useRef<ReturnType<typeof createBasemapCamera> | null>(null);
  const shownTheme = useRef(theme);
  const [loaded, setLoaded] = useState(false);
  const [tipPoint, setTipPoint] = useState<{ x: number; y: number } | null>(
    null,
  );

  // Latest values for handlers bound once at map creation.
  const latest = useRef({
    bounds,
    lines,
    corridors,
    picked,
    theme,
    mode,
    onPoint,
    onCamera,
    onFail,
  });
  latest.current = {
    bounds,
    lines,
    corridors,
    picked,
    theme,
    mode,
    onPoint,
    onCamera,
    onFail,
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const addOverlays = ({ addSource, addLayer }: BasemapOverlays) => {
      const { lines, corridors, theme } = latest.current;
      const round = { "line-cap": "round", "line-join": "round" } as const;
      addSource("heat", { type: "geojson", data: linesToGeoJson(lines) });
      addLayer({
        id: "heat",
        type: "line",
        source: "heat",
        // The most runs on top where lines cross.
        layout: { ...round, "line-sort-key": STEP },
        paint: {
          "line-color": [
            "match",
            STEP,
            ...HEAT_COLORS[theme].slice(0, -1).flatMap((c, i) => [i, c]),
            HEAT_COLORS[theme].at(-1)!,
          ] as unknown as ExpressionSpecification,
          "line-width": LINE_WIDTH,
        },
      });
      addSource("corridors", {
        type: "geojson",
        data: linesToGeoJson(corridors.map((path) => ({ path, runs: 1 }))),
      });
      // Two thin lines beside the corridor, so the colour between them shows.
      addLayer({
        id: "corridors",
        type: "line",
        source: "corridors",
        layout: { "line-join": "round" },
        paint: {
          "line-color": HEAT_CORRIDOR_COLORS[theme],
          "line-width": 2,
          "line-gap-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            9,
            3,
            13,
            6,
            16,
            11,
          ],
        },
      });
      addSource("picked", { type: "geojson", data: linesToGeoJson([]) });
      addLayer({
        id: "picked",
        type: "line",
        source: "picked",
        layout: round,
        paint: {
          "line-color": theme === "dark" ? "#ffffff" : "#14141a",
          "line-width": 3,
        },
      });
      setLoaded(true);
    };

    const basemap = createBasemap({
      container,
      styleUrl: STYLE_URLS[latest.current.theme],
      bounds: latest.current.bounds,
      foldCredit: latest.current.mode === "mobile",
      onCreate: (map) => {
        cameraRef.current = createBasemapCamera(
          map,
          (camera) => latest.current.onCamera(camera),
          latest.current.bounds,
        );
      },
      addOverlays,
      onFail: () => latest.current.onFail(),
    });
    basemapRef.current = basemap;
    const { map } = basemap;

    const point = (e: MapMouseEvent, tap: boolean) => {
      if (!basemap.isLoaded()) return;
      const { lat, lng } = e.lngLat;
      const metersPerPixel =
        (EQUATOR_M_PER_PX * Math.cos((lat * Math.PI) / 180)) /
        2 ** map.getZoom();
      latest.current.onPoint({
        point: [lat, lng],
        reach_m: REACH_PX[latest.current.mode] * metersPerPixel,
        tap,
      });
    };
    map.on("mousemove", (e) => point(e, false));
    map.on("click", (e) => point(e, true));
    map.on("mouseout", () => latest.current.onPoint(null));
    // Keep the tooltip at the picked point while the camera moves.
    map.on("move", () => {
      const at = latest.current.picked?.point;
      if (at) setTipPoint(map.project([at[1], at[0]]));
    });

    return () => {
      basemapRef.current = null;
      cameraRef.current = null;
      basemap.remove();
    };
    // The map is created once per mount; new data remounts it.
  }, []);

  useFullscreenGestures(basemapRef);

  useEffect(() => {
    if (theme === shownTheme.current) return;
    shownTheme.current = theme;
    setLoaded(false);
    basemapRef.current?.restyle(STYLE_URLS[theme]);
  }, [theme]);

  // After the map-creation effect, so the camera exists on mount.
  useEffect(() => {
    if (frame) cameraRef.current?.frame(frame);
  }, [frame]);

  useEffect(() => {
    basemapRef.current?.map
      .getCanvas()
      .setAttribute("aria-label", accessibleLabel);
  }, [accessibleLabel]);

  useEffect(() => {
    if (loaded) setLines(basemapRef.current?.map, "corridors", corridors);
  }, [corridors, loaded]);

  useEffect(() => {
    const map = basemapRef.current?.map;
    if (!loaded || !map) return;
    setLines(map, "picked", picked ? [picked.path] : []);
    map.getCanvas().style.cursor = picked ? "pointer" : "";
    setTipPoint(
      picked ? map.project([picked.point[1], picked.point[0]]) : null,
    );
  }, [picked, loaded]);

  const containerWidth = containerRef.current?.clientWidth ?? 0;
  return (
    <>
      <div ref={containerRef} className={mapStyles.basemap} />
      {tip && tipPoint && (
        <div
          className={styles.tipAt}
          data-flip={
            (containerWidth > 0 && tipPoint.x > containerWidth / 2) || undefined
          }
          style={{ left: tipPoint.x, top: tipPoint.y }}
        >
          {tip}
        </div>
      )}
    </>
  );
}
