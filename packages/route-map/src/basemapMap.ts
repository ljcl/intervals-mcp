/**
 * The MapLibre map under every basemap view (`BasemapView`, `HeatmapBasemap`):
 * the bundled worker, the style per host theme, the fall back to the grid when
 * the style does not load, and a style swap that keeps the camera. What is
 * drawn on it belongs to the caller.
 */
import { useFill } from "@intervals-mcp/ui";
import * as maplibregl from "maplibre-gl";
import workerCode from "maplibre-gl/dist/maplibre-gl-worker.mjs?bundled-raw";
import { type RefObject, useEffect } from "react";
import { BASEMAP_PADDING } from "./basemapCamera";
import { type BasemapOverlays } from "./basemapOverlays";
import "maplibre-gl/dist/maplibre-gl.css";
import "./maplibre-theme.css";

// MapLibre runs all source processing in a Web Worker, and by default (v6)
// spawns it from `new URL("./maplibre-gl-worker.mjs", import.meta.url)` — a
// sibling ES module importing a shared chunk. Inside the single HTML file
// vite-plugin-singlefile produces there are no sibling files, and a worker
// re-bundled naively by the app build historically lost its GeoJSON code path
// (geojson-vt ended up referenced from a scope the worker cannot see), so
// vector tiles still rendered but every GeoJSON overlay — the track, markers
// — threw in the worker and silently vanished. v5's answer was
// its pre-built self-contained CSP worker; v6 dropped that build, so the
// `?bundled-raw` import (the `bundledRawWorker` plugin in
// @intervals-mcp/vite-config) flattens the worker's import graph into one
// self-contained script in a dedicated build, which we hand over as a Blob
// URL exactly as before. The blob's origin matches the document's, so
// MapLibre spawns it directly as a module worker.
maplibregl.setWorkerUrl(
  URL.createObjectURL(
    new Blob([workerCode], { type: "application/javascript" }),
  ),
);

/** OpenFreeMap style per host theme; both stay on the origin `ROUTE_MAP_CSP`
 * allows (their tiles, sprites and glyphs too). */
export const STYLE_URLS = {
  light: "https://tiles.openfreemap.org/styles/liberty",
  dark: "https://tiles.openfreemap.org/styles/dark",
} as const;
/** If the style hasn't loaded by then, treat tiles as unavailable. */
const LOAD_TIMEOUT_MS = 12000;

export interface BasemapOptions {
  container: HTMLElement;
  styleUrl: string;
  /** What the map opens on, [[west, south], [east, north]]. */
  bounds: [[number, number], [number, number]];
  /** Folds the credit to its button once the map is there: open, it covers a
   * fifth of a phone's map. A tap opens it again. */
  foldCredit: boolean;
  /** Runs before any other listener is on the map, so its load listener is first. */
  onCreate?: (map: maplibregl.Map) => void;
  /** Runs on each loaded style: a new one starts empty. */
  addOverlays: (overlays: BasemapOverlays) => void;
  /** The style did not load. */
  onFail: () => void;
}

export interface Basemap {
  map: maplibregl.Map;
  isLoaded: () => boolean;
  /** Swaps the style in place, keeping the camera. */
  restyle: (url: string) => void;
  remove: () => void;
}

export function createBasemap({
  container,
  styleUrl,
  bounds,
  foldCredit,
  onCreate,
  addOverlays,
  onFail,
}: BasemapOptions): Basemap {
  const map = new maplibregl.Map({
    container,
    style: styleUrl,
    bounds,
    fitBoundsOptions: { padding: BASEMAP_PADDING },
    // Two-finger pan on touch, ctrl/cmd+wheel zoom on desktop: the map sits
    // inside a scrollable conversation and must not trap the scroll.
    cooperativeGestures: true,
    attributionControl: { compact: true },
  });
  onCreate?.(map);

  let loaded = false;
  let failTimer: ReturnType<typeof setTimeout> | undefined;
  const watchStyleLoad = () => {
    clearTimeout(failTimer);
    failTimer = setTimeout(() => {
      if (!loaded) onFail();
    }, LOAD_TIMEOUT_MS);
  };
  watchStyleLoad();

  map.on("error", (e) => {
    // An error before the style itself loads means no usable basemap
    // (blocked origin, offline, bad style) — fall back. Once the style is
    // in, individual tile/sprite errors are cosmetic and must not nuke the
    // map back to the grid.
    if (!loaded && !map.isStyleLoaded()) {
      clearTimeout(failTimer);
      onFail();
    } else {
      console.warn("route-map basemap: maplibre error", e.error);
    }
  });

  // Guard every add individually: maplibre's addSource throws
  // synchronously (e.g. on a duplicate id), and an unguarded throw here
  // aborted the whole handler — one bad call blanked every layer while
  // the basemap kept rendering. Failures are logged with their id so a
  // report from the host console pins the root cause.
  const overlays: BasemapOverlays = {
    map,
    addSource: (id, spec) => {
      try {
        map.addSource(id, spec);
      } catch (error) {
        console.error(`route-map basemap: addSource "${id}" failed`, error);
      }
    },
    addLayer: (spec) => {
      try {
        map.addLayer(spec);
      } catch (error) {
        console.error(`route-map basemap: addLayer "${spec.id}" failed`, error);
      }
    },
  };
  const ready = () => {
    loaded = true;
    clearTimeout(failTimer);
    addOverlays(overlays);
    // MapLibre folds it itself, but only at the first pan.
    if (foldCredit)
      container
        .querySelector(".maplibregl-ctrl-attrib")
        ?.classList.remove("maplibregl-compact-show");
  };
  map.on("load", ready);

  return {
    map,
    isLoaded: () => loaded,
    // Delegated hover listeners survive a style swap (MapLibre skips layers
    // that are missing meanwhile); the overlays themselves must be re-added.
    // Until the new style loads, an error falls back to the grid as at mount.
    restyle: (url) => {
      const overlaysLive = loaded;
      loaded = false;
      watchStyleLoad();
      map.setStyle(url, { diff: false });
      // Before the first load, `load` itself adds them to the new style.
      if (overlaysLive) map.once("style.load", ready);
    },
    remove: () => {
      clearTimeout(failTimer);
      loaded = false;
      map.remove();
    },
  };
}

/**
 * One finger pans the map in fullscreen, where the card owns the screen.
 * Inline the chat must keep scrolling, so there a pan takes two. Call it after
 * the effect that creates the map.
 */
export function useFullscreenGestures(basemap: RefObject<Basemap | null>) {
  const fills = useFill() !== null;
  useEffect(() => {
    if (!fills) return;
    basemap.current?.map.cooperativeGestures.disable();
    return () => basemap.current?.map.cooperativeGestures.enable();
  }, [fills, basemap]);
}
