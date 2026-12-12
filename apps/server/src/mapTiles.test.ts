import { deflateSync } from "node:zlib";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";
import { CallCancelledError } from "./callScope";
import {
  basemapText,
  renderRoutePicture,
  TILE_USER_AGENT,
  tileApi,
} from "./mapTiles";
import { decodePng } from "./pngDecode";
import { type RouteMapData } from "./routeMapData";
import { planRouteMap, TILE_SIZE } from "./staticMap";

const TRACK: RouteMapData = {
  source: "activity",
  id: "i1",
  name: "Run",
  activityType: "Run",
  distance: 1000,
  elevationGain: 0,
  coordinates: [
    [-33.86, 151.17],
    [-33.86, 151.18],
    [-33.85, 151.18],
  ],
  start: [-33.86, 151.17],
  end: [-33.85, 151.18],
};

/** A 256-pixel RGB PNG of one colour; no CRCs, which the decoder skips. */
function tilePng(rgb: [number, number, number]): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, TILE_SIZE);
  view.setUint32(4, TILE_SIZE);
  header[8] = 8;
  header[9] = 2;
  const rows = new Uint8Array((TILE_SIZE * 3 + 1) * TILE_SIZE);
  for (let y = 0; y < TILE_SIZE; y++)
    for (let x = 0; x < TILE_SIZE; x++)
      rows.set(rgb, y * (TILE_SIZE * 3 + 1) + 1 + x * 3);
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    return out;
  };
  return Uint8Array.from([
    137,
    80,
    78,
    71,
    13,
    10,
    26,
    10,
    ...chunk("IHDR", header),
    ...chunk("IDAT", new Uint8Array(deflateSync(rows))),
    ...chunk("IEND", new Uint8Array()),
  ]);
}

const TEMPLATE = "https://tiles.example.com/{z}/{x}/{y}.png";
let fetchSpy: MockInstance<typeof fetch>;

beforeEach(() => {
  vi.stubEnv("STATIC_MAP_TILE_URL", TEMPLATE);
  tileApi.clearResponseCache();
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
    async () =>
      new Response(tilePng([100, 200, 0]), {
        headers: { "Content-Type": "image/png" },
      }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** The colour of the picture's top-left pixel. */
function corner(png: Uint8Array): number[] {
  return [...decodePng(png)!.pixels.subarray(0, 3)];
}

describe("renderRoutePicture", () => {
  it("draws the route on the tiles the plan names, naming the server", async () => {
    const picture = (await renderRoutePicture(TRACK))!;
    expect(picture.basemap).toBe("tiles");
    expect(picture.attribution).toBe("© OpenStreetMap contributors");
    // The tile's colour, faded 30 % toward white.
    expect(corner(picture.png)).toEqual([147, 217, 77]);
    const plan = planRouteMap(TRACK, true)!;
    expect(fetchSpy).toHaveBeenCalledTimes(plan.tiles.length);
    const urls = fetchSpy.mock.calls.map((call) => String(call[0]));
    for (const tile of plan.tiles)
      expect(urls).toContain(
        `https://tiles.example.com/${tile.z}/${tile.x}/${tile.y}.png`,
      );
    const init = fetchSpy.mock.calls[0]![1] as RequestInit;
    expect(new Headers(init.headers).get("user-agent")).toBe(TILE_USER_AGENT);
    expect(TILE_USER_AGENT).toMatch(/^intervals-mcp\/\S+ \(\+https:\/\//);
    expect(basemapText(picture)).toBe("on a map, © OpenStreetMap contributors");
  });

  it("keeps tiles, so the same map again fetches nothing", async () => {
    await renderRoutePicture(TRACK);
    const calls = fetchSpy.mock.calls.length;
    await renderRoutePicture(TRACK);
    expect(fetchSpy.mock.calls.length).toBe(calls);
  });

  it("uses STATIC_MAP_ATTRIBUTION", async () => {
    vi.stubEnv("STATIC_MAP_ATTRIBUTION", "© Example tiles");
    const picture = (await renderRoutePicture(TRACK))!;
    expect(basemapText(picture)).toBe("on a map, © Example tiles");
  });

  it("draws the grid when a tile fails, and says so", async () => {
    let n = 0;
    fetchSpy.mockImplementation(async () =>
      n++ === 1
        ? new Response("busy", { status: 404 })
        : new Response(tilePng([100, 200, 0])),
    );
    const picture = (await renderRoutePicture(TRACK))!;
    expect(picture.basemap).toBe("unavailable");
    expect(picture.attribution).toBeNull();
    expect(corner(picture.png)).toEqual([232, 236, 240]);
    expect(basemapText(picture)).toBe(
      "no basemap: the map tiles could not be loaded",
    );
  });

  it("draws the grid when a tile is not a PNG it reads", async () => {
    fetchSpy.mockImplementation(async () => new Response("<html></html>"));
    expect((await renderRoutePicture(TRACK))!.basemap).toBe("unavailable");
  });

  it("fetches nothing when the basemap is off", async () => {
    vi.stubEnv("STATIC_MAP_TILE_URL", "none");
    const picture = (await renderRoutePicture(TRACK))!;
    expect(picture.basemap).toBe("off");
    expect(basemapText(picture)).toBe("no basemap");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("draws nothing for fewer than two points", async () => {
    expect(
      await renderRoutePicture({
        ...TRACK,
        coordinates: [[-33.86, 151.17]],
      }),
    ).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("stops when the call is cancelled", async () => {
    vi.spyOn(tileApi, "get").mockRejectedValue(
      new CallCancelledError("Request to a tile"),
    );
    await expect(renderRoutePicture(TRACK)).rejects.toBeInstanceOf(
      CallCancelledError,
    );
  });
});
