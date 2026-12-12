import { describe, expect, it } from "vitest";
import { decodePng, type RgbImage } from "./pngDecode";
import { type RouteMapData } from "./routeMapData";
import {
  MAX_TILE_ZOOM,
  planRouteMap,
  renderRoutePng,
  STATIC_MAP_HEIGHT,
  STATIC_MAP_WIDTH,
  TILE_SIZE,
  tileKey,
} from "./staticMap";

function data(
  coordinates: Array<[number, number]>,
  extra: Partial<RouteMapData> = {},
): RouteMapData {
  return {
    source: "activity",
    id: "i1",
    name: "Run",
    activityType: "Run",
    distance: 1000,
    elevationGain: 0,
    coordinates,
    start: coordinates[0] ?? null,
    end: coordinates.at(-1) ?? null,
    ...extra,
  };
}

/** The PNG's chunk types in order. */
function chunkTypes(png: Uint8Array): string[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const types: string[] = [];
  for (let at = 8; at < png.length; ) {
    const length = view.getUint32(at);
    types.push(String.fromCharCode(...png.subarray(at + 4, at + 8)));
    at += 12 + length;
  }
  return types;
}

/** The PNG's size and the distinct colours in it, as "r,g,b". */
function decode(png: Uint8Array) {
  const image = decodePng(png)!;
  const colours = new Set<string>();
  for (let i = 0; i < image.pixels.length; i += 3)
    colours.add(
      `${image.pixels[i]},${image.pixels[i + 1]},${image.pixels[i + 2]}`,
    );
  return { ...image, colours };
}

/** The colour at x, y. */
function at(png: Uint8Array, x: number, y: number): string {
  const image = decodePng(png)!;
  const i = (y * image.width + x) * 3;
  return `${image.pixels[i]},${image.pixels[i + 1]},${image.pixels[i + 2]}`;
}

const TRACK: Array<[number, number]> = [
  [-33.86, 151.17],
  [-33.86, 151.18],
  [-33.85, 151.18],
];

describe("renderRoutePng", () => {
  it("draws an RGB PNG of the track on a grid", () => {
    const png = renderRoutePng(data(TRACK))!;
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(chunkTypes(png)).toEqual(["IHDR", "IDAT", "IEND"]);
    const { width, height, colours } = decode(png);
    expect(width).toBe(STATIC_MAP_WIDTH);
    expect(height).toBe(STATIC_MAP_HEIGHT);
    // Background, grid, the line, start and finish.
    for (const colour of [
      "255,255,255",
      "232,236,240",
      "37,99,235",
      "34,160,80",
      "214,48,49",
    ])
      expect(colours).toContain(colour);
    expect(png.length).toBeLessThan(40_000);
  });

  it("draws sections, km dots, vias, pins and a compared version", () => {
    const coordinates: Array<[number, number]> = [
      [-33.86, 151.17],
      [-33.86, 151.175],
      [-33.86, 151.18],
      [-33.855, 151.18],
    ];
    const png = renderRoutePng(
      data(coordinates, {
        source: "route",
        annotations: {
          waypoints: [
            {
              km: 0.2,
              end_km: 0.6,
              label: "Climb",
              kind: "climb",
              index: 1,
              endIndex: 2,
            },
          ],
        },
        route: {
          route_id: "rabcdefghij",
          version: 2,
          latest_version: 2,
          versions: [],
          editable: true,
          segments: [
            {
              index: 1,
              kind: "activity",
              label: "A",
              from_km: 0,
              to_km: 0.5,
              startIndex: 0,
              endIndex: 1,
              climb_m: 0,
              path_share: null,
              notes: [],
            },
            {
              index: 2,
              kind: "generated",
              label: "B",
              from_km: 0.5,
              to_km: 1.5,
              startIndex: 1,
              endIndex: 3,
              climb_m: 0,
              path_share: 0.5,
              notes: [],
            },
          ],
          vias: [
            {
              id: "v1",
              km: 1,
              label: "Via",
              kind: "via",
              index: 2,
              point: [-33.86, 151.18],
            },
          ],
          kmMarkers: [{ km: 1, index: 2 }],
          warnings: [],
          compare: {
            version: 1,
            coordinates: [
              [-33.86, 151.17],
              [-33.865, 151.18],
            ],
            change: {
              from_version: 1,
              to_version: 2,
              distance_change_m: 100,
              changed: true,
              from_km: 0.5,
              to_km: 1.5,
              old_from_km: 0.5,
              old_to_km: 1.2,
            },
            startIndex: 1,
            endIndex: 3,
          },
        },
      }),
    )!;
    const { colours } = decode(png);
    // Two sections, the compared version, the changed part, km dots and
    // vias, a pin.
    for (const colour of [
      "37,99,235",
      "234,88,12",
      "160,166,175",
      "255,214,120",
      "33,37,41",
      "142,68,173",
    ])
      expect(colours).toContain(colour);
  });

  it("draws nothing for fewer than two points", () => {
    expect(renderRoutePng(data([[-33.86, 151.17]]))).toBeNull();
    expect(planRouteMap(data([[-33.86, 151.17]]), true)).toBeNull();
  });
});

describe("planRouteMap", () => {
  it("picks the closest whole zoom that fits, and the tiles under the picture", () => {
    const plan = planRouteMap(data(TRACK), true)!;
    // About 1 km by 1.1 km fits 424 pixels high at zoom 15, not 16.
    expect(plan.zoom).toBe(15);
    expect(plan.tiles.length).toBeGreaterThanOrEqual(6);
    expect(plan.tiles.length).toBeLessThanOrEqual(12);
    for (const tile of plan.tiles) {
      expect(tile.z).toBe(15);
      // Each tile overlaps the picture.
      expect(tile.left).toBeGreaterThan(-TILE_SIZE);
      expect(tile.left).toBeLessThan(STATIC_MAP_WIDTH);
      expect(tile.top).toBeGreaterThan(-TILE_SIZE);
      expect(tile.top).toBeLessThan(STATIC_MAP_HEIGHT);
    }
    // Every picture pixel is under a tile.
    const covered = (x: number, y: number) =>
      plan.tiles.some(
        (t) =>
          x >= t.left &&
          x < t.left + TILE_SIZE &&
          y >= t.top &&
          y < t.top + TILE_SIZE,
      );
    for (const [x, y] of [
      [0, 0],
      [STATIC_MAP_WIDTH - 1, 0],
      [0, STATIC_MAP_HEIGHT - 1],
      [STATIC_MAP_WIDTH - 1, STATIC_MAP_HEIGHT - 1],
    ])
      expect(covered(x!, y!)).toBe(true);
  });

  it("uses the exact scale without tiles, and caps a tiny track's zoom with them", () => {
    expect(Number.isInteger(planRouteMap(data(TRACK), false)!.zoom)).toBe(
      false,
    );
    const tiny = data([
      [-33.86, 151.17],
      [-33.86, 151.17001],
    ]);
    expect(planRouteMap(tiny, true)!.zoom).toBe(MAX_TILE_ZOOM);
  });

  it("wraps tile columns across the antimeridian", () => {
    const plan = planRouteMap(
      data([
        [-17.0, 179.9],
        [-17.0, -179.9],
      ]),
      true,
    )!;
    const count = 2 ** plan.zoom;
    expect(plan.tiles.every((t) => t.x >= 0 && t.x < count)).toBe(true);
  });
});

describe("renderRoutePng with tiles", () => {
  /** A tile of one colour. */
  const solid = (rgb: [number, number, number]): RgbImage => {
    const pixels = new Uint8Array(TILE_SIZE * TILE_SIZE * 3);
    for (let i = 0; i < pixels.length; i += 3) pixels.set(rgb, i);
    return { width: TILE_SIZE, height: TILE_SIZE, pixels };
  };

  it("draws the tiles, faded, under the route with a white casing", () => {
    const plan = planRouteMap(data(TRACK), true)!;
    const tiles = new Map(
      plan.tiles.map((t) => [tileKey(t), solid([100, 200, 0])] as const),
    );
    const png = renderRoutePng(data(TRACK), tiles)!;
    // 100,200,0 moved 30 % toward white; no grid.
    expect(at(png, 2, 2)).toBe("147,217,77");
    const { colours } = decode(png);
    expect(colours).not.toContain("232,236,240");
    expect(colours).toContain("255,255,255");
    expect(colours).toContain("37,99,235");
  });

  it("scales a tile that is not 256 pixels", () => {
    const plan = planRouteMap(data(TRACK), true)!;
    const big: RgbImage = {
      width: 512,
      height: 512,
      pixels: new Uint8Array(512 * 512 * 3).fill(0),
    };
    const tiles = new Map(plan.tiles.map((t) => [tileKey(t), big] as const));
    expect(at(renderRoutePng(data(TRACK), tiles)!, 2, 2)).toBe("77,77,77");
  });
});
