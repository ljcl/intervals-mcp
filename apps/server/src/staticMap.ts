/**
 * A static PNG of a route-map payload, for a client that did not report MCP
 * Apps support (view-route-map attaches it): the line in its section
 * colours, km dots, via points, pins, start and finish, and a compared
 * version in grey under the changed part. No text, so it needs no fonts;
 * the tool's text names the colours. With basemap tiles (`mapTiles.ts`
 * fetches them; {@link planRouteMap} says which), the route is drawn on
 * the map, faded so the line stands out; without them, on a plain grid.
 * The run heatmap's picture is made the same way ({@link renderHeatmapPng}).
 * Pure: pixels in, PNG bytes out (node:zlib for the deflate).
 */
import { deflateSync } from "node:zlib";
import {
  HEAT_COLORS,
  HEAT_CORRIDOR_COLORS,
  heatStep,
  type RunHeatmapData,
  unpackHeatLine,
} from "@intervals-mcp/data";
import { paeth, type RgbImage } from "./pngDecode";
import { type RouteMapData } from "./routeMapData";

export const STATIC_MAP_WIDTH = 640;
export const STATIC_MAP_HEIGHT = 480;
const MARGIN = 28;
/** Pixels a side of one basemap tile. */
export const TILE_SIZE = 256;
/** The closest tile zoom used: a short track is not drawn closer than this. */
export const MAX_TILE_ZOOM = 18;
/** The closest scale without tiles, so a near-zero track stays finite. */
const MAX_PLAIN_ZOOM = 22;
/** How far basemap pixels move toward white, so the route stands out. */
const BASEMAP_FADE = 0.3;

type Rgb = readonly [number, number, number];

const GRID: Rgb = [232, 236, 240];
const COMPARE: Rgb = [160, 166, 175];
const HALO: Rgb = [255, 214, 120];
const INK: Rgb = [33, 37, 41];
const START: Rgb = [34, 160, 80];
const FINISH: Rgb = [214, 48, 49];
const WHITE: Rgb = [255, 255, 255];
const PIN: Rgb = [142, 68, 173];
/** Section colours, in order; they repeat. */
const SECTIONS: Rgb[] = [
  [37, 99, 235],
  [234, 88, 12],
  [13, 148, 136],
  [219, 39, 119],
  [101, 163, 13],
  [124, 58, 237],
];

/** The section colours by name, in the order sections use them. */
export const SECTION_COLOUR_NAMES = [
  "blue",
  "orange",
  "teal",
  "pink",
  "green",
  "violet",
];

class Canvas {
  readonly pixels: Uint8Array;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.pixels = new Uint8Array(width * height * 3).fill(255);
  }

  disc(x: number, y: number, radius: number, colour: Rgb) {
    const r2 = radius * radius;
    for (let py = Math.floor(y - radius); py <= Math.ceil(y + radius); py++) {
      for (let px = Math.floor(x - radius); px <= Math.ceil(x + radius); px++) {
        if ((px - x) ** 2 + (py - y) ** 2 <= r2) this.set(px, py, colour);
      }
    }
  }

  line(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    width: number,
    colour: Rgb,
  ) {
    const half = width / 2;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - half));
    const maxX = Math.min(this.width - 1, Math.ceil(Math.max(x0, x1) + half));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - half));
    const maxY = Math.min(this.height - 1, Math.ceil(Math.max(y0, y1) + half));
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const t =
          len2 > 0
            ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2))
            : 0;
        const ex = px - (x0 + t * dx);
        const ey = py - (y0 + t * dy);
        if (ex * ex + ey * ey <= half * half) this.set(px, py, colour);
      }
    }
  }

  /** Draws `image` (scaled to {@link TILE_SIZE}) with its top left at x, y, faded. */
  tile(image: RgbImage, x0: number, y0: number) {
    for (let ty = 0; ty < TILE_SIZE; ty++) {
      const y = y0 + ty;
      if (y < 0 || y >= this.height) continue;
      const sy = Math.floor((ty * image.height) / TILE_SIZE);
      for (let tx = 0; tx < TILE_SIZE; tx++) {
        const x = x0 + tx;
        if (x < 0 || x >= this.width) continue;
        const sx = Math.floor((tx * image.width) / TILE_SIZE);
        const from = (sy * image.width + sx) * 3;
        const to = (y * this.width + x) * 3;
        for (let c = 0; c < 3; c++) {
          const value = image.pixels[from + c]!;
          this.pixels[to + c] = Math.round(
            value + (255 - value) * BASEMAP_FADE,
          );
        }
      }
    }
  }

  private set(x: number, y: number, colour: Rgb) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const at = (y * this.width + x) * 3;
    this.pixels[at] = colour[0];
    this.pixels[at + 1] = colour[1];
    this.pixels[at + 2] = colour[2];
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * An 8-bit RGB PNG of the canvas. Each row takes the filter (none, sub, up
 * or Paeth) with the smallest sum of bytes, the usual heuristic, which keeps
 * a map picture small.
 */
function encodePng(canvas: Canvas): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, canvas.width);
  view.setUint32(4, canvas.height);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const stride = canvas.width * 3;
  const rows = new Uint8Array((stride + 1) * canvas.height);
  const candidate = new Uint8Array(stride);
  for (let y = 0; y < canvas.height; y++) {
    const row = canvas.pixels.subarray(y * stride, (y + 1) * stride);
    const prev =
      y > 0 ? canvas.pixels.subarray((y - 1) * stride, y * stride) : null;
    let bestCost = Infinity;
    const out = y * (stride + 1);
    for (const type of [0, 1, 2, 4]) {
      let cost = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= 3 ? row[i - 3]! : 0;
        const b = prev ? prev[i]! : 0;
        const c = prev && i >= 3 ? prev[i - 3]! : 0;
        const predict =
          type === 0 ? 0 : type === 1 ? a : type === 2 ? b : paeth(a, b, c);
        const value = (row[i]! - predict) & 0xff;
        candidate[i] = value;
        cost += value < 128 ? value : 256 - value;
      }
      if (cost < bestCost) {
        bestCost = cost;
        rows[out] = type;
        rows.set(candidate, out + 1);
      }
    }
  }
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", new Uint8Array(deflateSync(rows, { level: 9 }))),
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** One basemap tile: zoom, column (wrapped onto the world) and row. */
export interface TileRef {
  z: number;
  x: number;
  y: number;
}

/** A tile's key in the map {@link renderRoutePng} reads. */
export const tileKey = (tile: TileRef) => `${tile.z}/${tile.x}/${tile.y}`;

/** Where the picture sits on the Web Mercator world, and the tiles under it. */
export interface StaticMapPlan {
  /** The zoom: whole with tiles, any value without. */
  zoom: number;
  /** World pixel (at {@link zoom}) of the picture's top-left corner. */
  left: number;
  top: number;
  /** Tiles that cover the picture, empty without tiles. */
  tiles: Array<TileRef & { left: number; top: number }>;
}

/** World pixels of a point at scale 1 (the world is 1 pixel wide). */
function mercator([lat, lng]: [number, number]): [number, number] {
  const sin = Math.min(
    Math.max(Math.sin((lat * Math.PI) / 180), -0.9999),
    0.9999,
  );
  return [
    (lng + 180) / 360,
    0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI),
  ];
}

/**
 * Fits the track (and a compared version) into the picture; null when the
 * track has fewer than two points.
 */
export function planRouteMap(
  data: RouteMapData,
  withTiles: boolean,
): StaticMapPlan | null {
  if (data.coordinates.length < 2) return null;
  return planPoints(
    [...data.coordinates, ...(data.route?.compare?.coordinates ?? [])],
    withTiles,
  );
}

/** Fits the heatmap's opening area into the picture; null without a line. */
export function planHeatmap(
  data: RunHeatmapData,
  withTiles: boolean,
): StaticMapPlan | null {
  if (!data.focus) return null;
  const [[west, south], [east, north]] = data.focus;
  return planPoints(
    [
      [south, west],
      [north, east],
    ],
    withTiles,
  );
}

/**
 * Fits points into the picture in Web Mercator, the projection of map tiles:
 * with tiles, at the closest whole zoom they fit (up to
 * {@link MAX_TILE_ZOOM}), so tiles are drawn at their own size; without, at
 * the exact scale that fills the picture.
 */
function planPoints(
  points: Array<[number, number]>,
  withTiles: boolean,
): StaticMapPlan {
  const all = points.map(mercator);
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const fit = Math.min(
    (STATIC_MAP_WIDTH - 2 * MARGIN) / Math.max(maxX - minX, 1e-12),
    (STATIC_MAP_HEIGHT - 2 * MARGIN) / Math.max(maxY - minY, 1e-12),
  );
  const exact = Math.log2(fit / TILE_SIZE);
  const zoom = withTiles
    ? Math.min(Math.max(Math.floor(exact), 0), MAX_TILE_ZOOM)
    : Math.min(exact, MAX_PLAIN_ZOOM);
  const world = TILE_SIZE * 2 ** zoom;
  const left = ((minX + maxX) / 2) * world - STATIC_MAP_WIDTH / 2;
  const top = ((minY + maxY) / 2) * world - STATIC_MAP_HEIGHT / 2;
  const tiles: StaticMapPlan["tiles"] = [];
  if (withTiles) {
    const count = 2 ** zoom;
    for (
      let ty = Math.floor(top / TILE_SIZE);
      ty <= Math.floor((top + STATIC_MAP_HEIGHT - 1) / TILE_SIZE);
      ty++
    ) {
      if (ty < 0 || ty >= count) continue;
      for (
        let tx = Math.floor(left / TILE_SIZE);
        tx <= Math.floor((left + STATIC_MAP_WIDTH - 1) / TILE_SIZE);
        tx++
      ) {
        tiles.push({
          z: zoom,
          x: ((tx % count) + count) % count,
          y: ty,
          left: tx * TILE_SIZE - left,
          top: ty * TILE_SIZE - top,
        });
      }
    }
  }
  return { zoom, left, top, tiles };
}

type Tiles = ReadonlyMap<string, RgbImage>;
type Path = Array<[number, number]>;

/** The picture with its tiles, or its grid without them, and the map's points on it. */
function startPicture(plan: StaticMapPlan, tiles: Tiles | null) {
  const world = TILE_SIZE * 2 ** plan.zoom;
  const project = (point: [number, number]): [number, number] => {
    const [x, y] = mercator(point);
    return [x * world - plan.left, y * world - plan.top];
  };
  const canvas = new Canvas(STATIC_MAP_WIDTH, STATIC_MAP_HEIGHT);
  if (tiles) {
    for (const tile of plan.tiles) {
      const image = tiles.get(tileKey(tile));
      if (image)
        canvas.tile(image, Math.round(tile.left), Math.round(tile.top));
    }
  } else {
    for (let x = 0; x < STATIC_MAP_WIDTH; x += 64)
      canvas.line(x, 0, x, STATIC_MAP_HEIGHT, 1, GRID);
    for (let y = 0; y < STATIC_MAP_HEIGHT; y += 64)
      canvas.line(0, y, STATIC_MAP_WIDTH, y, 1, GRID);
  }
  const polyline = (
    path: Path,
    from: number,
    to: number,
    width: number,
    colour: Rgb,
  ) => {
    for (
      let i = Math.max(1, from + 1);
      i <= Math.min(to, path.length - 1);
      i++
    ) {
      const [x0, y0] = path[i - 1]!;
      const [x1, y1] = path[i]!;
      canvas.line(x0, y0, x1, y1, width, colour);
    }
  };
  return { canvas, project, polyline };
}

const rgb = (hex: string): Rgb => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

/**
 * The run heatmap's opening area as a PNG: every line in its step's colour,
 * the busiest on top, and the saved corridors as an outline beside them. Null
 * without a line.
 */
export function renderHeatmapPng(
  data: RunHeatmapData,
  tiles: Tiles | null = null,
): Uint8Array | null {
  const plan = planHeatmap(data, tiles !== null);
  if (!plan) return null;
  const { canvas, project, polyline } = startPicture(plan, tiles);
  for (const { path } of data.corridors) {
    const xy = path.map(project);
    polyline(xy, 0, xy.length, 10, rgb(HEAT_CORRIDOR_COLORS.light));
    polyline(xy, 0, xy.length, 7, WHITE);
  }
  for (const packed of data.lines) {
    const { runs, path } = unpackHeatLine(packed);
    const step = heatStep(runs);
    const xy = path.map(project);
    polyline(xy, 0, xy.length, 2 + step / 3, rgb(HEAT_COLORS.light[step]!));
  }
  return encodePng(canvas);
}

/**
 * The route as a PNG, or null when it has fewer than two points. With
 * `tiles` (every tile {@link planRouteMap} named for tiles, by
 * {@link tileKey}), on the map; without, on a grid.
 */
export function renderRoutePng(
  data: RouteMapData,
  tiles: Tiles | null = null,
): Uint8Array | null {
  const plan = planRouteMap(data, tiles !== null);
  if (!plan) return null;
  const { canvas, project, polyline } = startPicture(plan, tiles);
  const xy = data.coordinates.map(project);

  const compare = data.route?.compare;
  if (compare) {
    const path = compare.coordinates.map(project);
    if (tiles) polyline(path, 0, path.length, 6, WHITE);
    polyline(path, 0, path.length, 3, COMPARE);
    if (compare.change.changed)
      polyline(xy, compare.startIndex, compare.endIndex, 11, HALO);
  }
  // A white casing keeps the line readable over roads of the same colour.
  if (tiles) polyline(xy, 0, xy.length, 7, WHITE);
  const sections = data.route?.segments ?? [];
  if (sections.length > 0) {
    sections.forEach((section, i) => {
      polyline(
        xy,
        section.startIndex,
        section.endIndex,
        4,
        SECTIONS[i % SECTIONS.length]!,
      );
    });
  } else {
    polyline(xy, 0, xy.length, 4, SECTIONS[0]!);
  }
  for (const marker of data.route?.kmMarkers ?? []) {
    const [x, y] = xy[marker.index]!;
    canvas.disc(x, y, 3, INK);
  }
  for (const waypoint of data.annotations?.waypoints ?? []) {
    if (waypoint.endIndex !== undefined)
      polyline(xy, waypoint.index, waypoint.endIndex, 2, PIN);
    const [x, y] = xy[waypoint.index]!;
    canvas.disc(x, y, 6, PIN);
    canvas.disc(x, y, 3, WHITE);
  }
  for (const via of data.route?.vias ?? []) {
    const [x, y] = project(via.point);
    canvas.disc(x, y, 6, INK);
    canvas.disc(x, y, 3, WHITE);
  }
  const [sx, sy] = xy[0]!;
  const [fx, fy] = xy.at(-1)!;
  canvas.disc(fx, fy, 7, FINISH);
  canvas.disc(sx, sy, 7, START);
  canvas.disc(sx, sy, 3, WHITE);
  return encodePng(canvas);
}
