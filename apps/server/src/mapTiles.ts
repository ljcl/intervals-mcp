/**
 * The basemap under view-route-map's and view-run-heatmap's picture, for a client that does not
 * render MCP Apps: raster tiles from STATIC_MAP_TILE_URL (OpenStreetMap's
 * by default, `getStaticMapTiles()` in `config.ts`), decoded
 * (`pngDecode.ts`) and drawn under the route (`staticMap.ts`).
 *
 * The tiles go through {@link tileApi}, a `FetchClient`, so retries,
 * timeouts and the cache stay in `fetchClient.ts`. OpenStreetMap's tile
 * policy asks for a User-Agent that names the application, caching, few
 * parallel downloads and attribution: every request names this server, a
 * tile is kept a week, at most {@link TILE_CONCURRENCY} download at once,
 * and the tool text names the attribution with the picture. A picture
 * takes at most 12 tiles.
 *
 * A tile that fails (an error, a timeout, a body that is not a PNG this
 * reads) never fails the call: the picture is drawn without a basemap and
 * the text says so. Only a cancelled call stops it.
 */
import { type RunHeatmapData } from "@intervals-mcp/data";
import { CallCancelledError } from "./callScope";
import { getStaticMapTiles } from "./config";
import { FetchClient } from "./fetchClient";
import { decodePng, type RgbImage } from "./pngDecode";
import { type RouteMapData } from "./routeMapData";
import {
  planHeatmap,
  planRouteMap,
  renderHeatmapPng,
  renderRoutePng,
  type StaticMapPlan,
  type TileRef,
  tileKey,
} from "./staticMap";
import { SERVER_VERSION } from "./version";

/**
 * How long a tile is kept: a week, the `stale-while-revalidate` window
 * tile.openstreetmap.org sends (docs/api-notes.md).
 */
const TILE_TTL_MS = 7 * 86_400_000;
/** Tiles downloading at once: few, as OpenStreetMap's tile policy asks. */
export const TILE_CONCURRENCY = 2;

/** Names this server to the tile server, as OpenStreetMap's policy asks. */
export const TILE_USER_AGENT = `intervals-mcp/${SERVER_VERSION} (+https://github.com/ljcl/intervals-mcp)`;

/**
 * The tile client: full URLs (the template can name any host), a 5 s
 * attempt and one retry, so slow tiles hold a call for seconds, not a
 * minute. A tile is about 10-40 KB, so 16 MiB keeps a few hundred.
 */
export const tileApi = new FetchClient("", {
  timeoutMs: 5000,
  maxRetries: 1,
  cache: {
    ttlForPath: () => TILE_TTL_MS,
    maxEntries: 600,
    maxBytes: 16 * 1024 * 1024,
  },
});

/** Whether the picture has a basemap, and if not, why. */
export type BasemapState = "tiles" | "unavailable" | "off";

export interface RoutePicture {
  png: Uint8Array;
  basemap: BasemapState;
  /** The tiles' attribution, which must go with the picture; null without tiles. */
  attribution: string | null;
}

function tileUrl(template: string, tile: TileRef): string {
  return template
    .replaceAll("{z}", String(tile.z))
    .replaceAll("{x}", String(tile.x))
    .replaceAll("{y}", String(tile.y));
}

async function fetchTile(
  template: string,
  tile: TileRef,
): Promise<RgbImage | null> {
  try {
    const { data } = await tileApi.get<Uint8Array>(tileUrl(template, tile), {
      headers: { "User-Agent": TILE_USER_AGENT, Accept: "image/png" },
      responseType: "bytes",
    });
    return decodePng(data);
  } catch (error) {
    if (error instanceof CallCancelledError) throw error;
    return null;
  }
}

/** Every tile in `tiles`, or null as soon as one fails. */
async function loadTiles(
  template: string,
  tiles: TileRef[],
): Promise<Map<string, RgbImage> | null> {
  const images = new Map<string, RgbImage>();
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < tiles.length) {
      const tile = tiles[next++]!;
      const image = await fetchTile(template, tile);
      if (image) images.set(tileKey(tile), image);
      else failed = true;
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(TILE_CONCURRENCY, tiles.length) }, worker),
  );
  return failed ? null : images;
}

/**
 * A map as a PNG on the basemap, or on a grid when the basemap is off or a
 * tile could not be loaded; null when `draw` has nothing to draw.
 */
async function renderPicture(
  planTiles: () => StaticMapPlan | null,
  draw: (tiles: Map<string, RgbImage> | null) => Uint8Array | null,
): Promise<RoutePicture | null> {
  const config = getStaticMapTiles();
  const plan = config ? planTiles() : null;
  if (config && plan) {
    const tiles = await loadTiles(config.urlTemplate, plan.tiles);
    if (tiles) {
      const png = draw(tiles);
      if (png)
        return { png, basemap: "tiles", attribution: config.attribution };
    }
  }
  const png = draw(null);
  if (!png) return null;
  return {
    png,
    basemap: config ? "unavailable" : "off",
    attribution: null,
  };
}

/** The route's picture; null when the track has fewer than two points. */
export function renderRoutePicture(
  data: RouteMapData,
): Promise<RoutePicture | null> {
  return renderPicture(
    () => planRouteMap(data, true),
    (tiles) => renderRoutePng(data, tiles),
  );
}

/** The run heatmap's picture; null when it has no line. */
export function renderHeatmapPicture(
  data: RunHeatmapData,
): Promise<RoutePicture | null> {
  return renderPicture(
    () => planHeatmap(data, true),
    (tiles) => renderHeatmapPng(data, tiles),
  );
}

/** The picture's basemap in the words of the tool text. */
export function basemapText(picture: RoutePicture): string {
  switch (picture.basemap) {
    case "tiles":
      return `on a map, ${picture.attribution}`;
    case "unavailable":
      return "no basemap: the map tiles could not be loaded";
    case "off":
      return "no basemap";
  }
}
