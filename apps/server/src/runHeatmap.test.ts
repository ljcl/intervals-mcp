import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HEAT_COLORS, unpackHeatLine } from "@intervals-mcp/data";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Metres, pathStreams, pointAt } from "./__fixtures__/pathRun";
import {
  getActivityStreams,
  type IntervalsActivity,
  listActivities,
} from "./intervalsClient";
import { IntervalsStreamsUnavailableError } from "./intervalsStreams";
import { cumulativeDistances, type LatLng } from "./mapAnchors";
import { tileApi } from "./mapTiles";
import { placeNear } from "./osmIndex";
import { decodePng } from "./pngDecode";
import {
  buildHeat,
  fitLines,
  focusArea,
  heatmapLines,
  loadRunHeatmap,
} from "./runHeatmap";
import { dispatchToolCall } from "./server";
import { type RunStart } from "./startClusters";
import { manageCorridorsTool } from "./tools/manageCorridors";
import { RunHeatmapOutputSchema } from "./tools/outputs";
import { storedTrack, writeTrack, writeTrackIndex } from "./trackStore";

vi.mock("./intervalsClient", async (o) => ({
  ...(await o<typeof import("./intervalsClient")>()),
  getActivity: vi.fn(async (_key: string, id: string) => row(id)),
  getActivityStreams: vi.fn(),
  listActivities: vi.fn(),
}));
vi.mock("./osmIndex", async (o) => ({
  ...(await o<typeof import("./osmIndex")>()),
  routeOsmStats: vi.fn(() => null),
  placeNear: vi.fn(() => null),
}));

/** A made-up track through points, 10 m apart, `noise` metres off it. */
function run(date: string, path: Metres[], noise = 0): RunStart {
  let seed = [...date].reduce((sum, c) => sum * 31 + c.charCodeAt(0), 7) >>> 0;
  const wobble = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 2 ** 32 - 0.5) * 2 * noise;
  };
  const coordinates: LatLng[] = [];
  path.slice(1).forEach((to, i) => {
    const from = path[i]!;
    const n = Math.round(Math.hypot(to[0] - from[0], to[1] - from[1]) / 10);
    for (let k = i === 0 ? 0 : 1; k <= n; k++)
      coordinates.push(
        pointAt([
          from[0] + ((to[0] - from[0]) * k) / n + wobble(),
          from[1] + ((to[1] - from[1]) * k) / n + wobble(),
        ]),
      );
  });
  const distance = cumulativeDistances(coordinates);
  return {
    id: `i${date}`,
    date,
    name: `Run ${date}`,
    distance_m: distance.at(-1)!,
    climb_m: null,
    track: { coordinates, distance, altitude: coordinates.map(() => null) },
  };
}

const EAST: Metres[] = [
  [0, 0],
  [2000, 0],
];
const BLOCK: Metres[] = [
  [0, 0],
  [300, 0],
  [300, 300],
  [0, 300],
  [0, 0],
];

describe("buildHeat", () => {
  it("counts a run that laps one path once there", async () => {
    const laps = [...BLOCK, ...BLOCK.slice(1), ...BLOCK.slice(1)];
    const { pieces, distinct_m } = await buildHeat([run("2026-11-01", laps)]);
    expect(pieces.every((p) => p.runs.length === 1)).toBe(true);
    // One block of 1,200 m, three times round.
    expect(distinct_m).toBeGreaterThan(1150);
    expect(distinct_m).toBeLessThan(1260);
  });

  it("counts an out-and-back once and the same line run the other way as the same line", async () => {
    const back = [...EAST, [0, 0] as Metres];
    const west = [...EAST].reverse();
    const { pieces, distinct_m } = await buildHeat([
      run("2026-11-02", back),
      run("2026-11-01", west),
    ]);
    expect(distinct_m).toBeLessThan(2060);
    const [main] = pieces.sort((a, b) => b.runs.length - a.runs.length);
    expect(main!.runs).toEqual([0, 1]);
  });

  it("keeps one line and the true counts under GPS noise", async () => {
    const runs = Array.from({ length: 30 }, (_, i) =>
      run(
        `2026-10-${String(30 - i).padStart(2, "0")}`,
        // A third of them turn off half way.
        i % 3 === 0
          ? [
              [0, 0],
              [1000, 0],
              [1000, 900],
            ]
          : EAST,
        4,
      ),
    );
    const { pieces, distinct_m } = await buildHeat(runs);
    expect(distinct_m).toBeGreaterThan(2800);
    expect(distinct_m).toBeLessThan(3100);
    const long = pieces
      .filter((p) => p.track.coordinates.length > 40)
      .map((p) => p.runs.length)
      .sort((a, b) => a - b);
    expect(long).toEqual([10, 20, 30]);
  });

  it("does not count a crossing street as the same line", async () => {
    const { pieces } = await buildHeat([
      run("2026-11-02", EAST),
      run("2026-11-01", [
        [1000, -500],
        [1000, 500],
      ]),
    ]);
    expect(pieces.every((p) => p.runs.length === 1)).toBe(true);
  });

  it("maps runs a continent apart without mixing them up", async () => {
    const away = run("2026-11-01", EAST);
    away.track.coordinates = away.track.coordinates.map(([lat, lng]) => [
      lat + 20,
      lng + 90,
    ]);
    const { pieces, distinct_m } = await buildHeat([
      run("2026-11-02", EAST),
      away,
      { ...away, id: "again" },
    ]);
    expect(pieces.map((p) => p.runs)).toEqual([[0], [1, 2]]);
    expect(Math.round(distinct_m / 100)).toBe(40);
  });
});

describe("buildHeat far from the newest run", () => {
  // Starts either side of 100 km from the newest run, on one straight street.
  it.each([
    { order: [99_800, 99_800, 100_300, 100_300] },
    { order: [100_300, 100_300, 99_800, 99_800] },
  ])("counts one street once, in the order $order", async ({ order }) => {
    const { pieces, distinct_m } = await buildHeat([
      run("2026-11-09", EAST),
      ...order.map((east, i) =>
        run(`2026-11-0${8 - i}`, [
          [east, 0],
          [east + 2000, 0],
        ]),
      ),
    ]);
    // 2 km for the newest run and 2.5 km of the street.
    expect(distinct_m).toBeGreaterThan(4400);
    expect(distinct_m).toBeLessThan(4600);
    expect(Math.max(...pieces.map((p) => p.runs.length))).toBe(4);
  });
});

describe("focusArea", () => {
  it("opens on the busiest area, not on the whole map", async () => {
    const home = Array.from({ length: 5 }, (_, i) =>
      run(`2026-10-0${5 - i}`, BLOCK),
    );
    const far = run("2026-11-01", [
      [30_000, 0],
      [35_000, 0],
    ]);
    const { pieces } = await buildHeat([far, ...home]);
    const [[west, south], [east, north]] = focusArea(pieces)!;
    const [a, b] = [pointAt([-30, -30]), pointAt([330, 330])];
    expect(south).toBeGreaterThan(a[0]);
    expect(west).toBeGreaterThan(a[1]);
    expect(north).toBeLessThan(b[0]);
    expect(east).toBeLessThan(b[1]);
    expect(focusArea([])).toBeNull();
  });
});

describe("fitLines", () => {
  const empty = {
    source: "heatmap" as const,
    oldest: "2026-01-01",
    newest: "2026-11-01",
    runs: 3,
    from: null,
    no_gps: 0,
    not_drawn: 0,
    total_m: 0,
    distinct_m: 0,
    min_runs: 1,
    latest: [],
    lines: [],
    focus: null,
    bounds: null,
    places: [],
    corridors: [],
    warnings: [],
  };
  const winding: Metres[] = Array.from({ length: 60 }, (_, i) => [
    i * 50,
    (i % 2) * 7,
  ]);

  it("simplifies more, then drops the least-run lines and says so", async () => {
    const runs = [
      run("2026-11-03", winding),
      run(
        "2026-11-02",
        EAST.map(([x]) => [x, 500]),
      ),
      run(
        "2026-11-01",
        EAST.map(([x]) => [x, 500]),
      ),
    ];
    const { pieces } = await buildHeat(runs);
    const whole = fitLines(empty, pieces, runs);
    expect(whole).toMatchObject({ min_runs: 1, warnings: [] });
    const size = JSON.stringify(whole).length;

    const coarse = fitLines(empty, pieces, runs, size - 1);
    expect(coarse).toMatchObject({ min_runs: 1, warnings: [] });
    expect(coarse.lines).toHaveLength(whole.lines.length);

    const cut = fitLines(
      empty,
      pieces,
      runs,
      JSON.stringify(coarse).length - 1,
    );
    expect(cut.min_runs).toBe(2);
    expect(cut.lines.map((l) => unpackHeatLine(l).runs)).toEqual([2]);
    expect(cut.warnings[0]).toMatch(/run only once are left off the map/);

    const none = fitLines(empty, pieces, runs, 10);
    expect(none.lines).toEqual([]);
    expect(none.warnings[0]).toMatch(/fewer than 3 times/);
  });

  it("puts a synthetic year far under the cap", async () => {
    // 200 runs of 8 to 16 km around a 150 m street grid, 3 m of noise.
    let seed = 11;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const runs = Array.from({ length: 200 }, (_, i) => {
      const path: Metres[] = [[0, 0]];
      let heading = Math.floor(random() * 4);
      for (let k = 0; k < 50 + random() * 50; k++) {
        if (random() < 0.3) heading += random() < 0.5 ? 1 : 3;
        const [x, y] = path.at(-1)!;
        const [dx, dy] = [
          [1, 0],
          [0, 1],
          [-1, 0],
          [0, -1],
        ][heading % 4]!;
        path.push([x + dx! * 150, y + dy! * 150]);
      }
      const day = new Date(Date.UTC(2026, 10, 1) - i * 86_400_000);
      return run(day.toISOString().slice(0, 10), path, 3);
    });
    const { pieces } = await buildHeat(runs);
    const data = fitLines(empty, pieces, runs);
    expect(data.lines.length).toBeGreaterThan(1000);
    expect(data.min_runs).toBe(1);
    expect(JSON.stringify(data).length).toBeLessThan(250_000);
  }, 30_000);
});

/** Each run: id, date, path; type or trainer when not an outdoor run. Newest first. */
const RUNS: Record<
  string,
  [string, Metres[] | null, Partial<IntervalsActivity>?]
> = {
  i6: ["2026-10-30", null, { trainer: true }],
  i5: ["2026-10-20", EAST],
  i4: ["2026-10-10", EAST, { type: "TrailRun" }],
  // Listed as an outdoor run, with no streams.
  i3: ["2026-10-05", null],
  i2: ["2026-09-01", [...EAST, [0, 0]]],
  i1: ["2026-08-01", BLOCK, { type: "Ride" }],
  i0: ["2025-03-01", EAST],
};
function row(id: string) {
  const [date, , more] = RUNS[id]!;
  return {
    id,
    type: "Run",
    name: `Run ${id}`,
    start_date_local: `${date}T07:00:00`,
    distance: 2000,
    analyzed: "a",
    ...more,
  } as unknown as IntervalsActivity;
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "run-heatmap-"));
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("TRACK_INDEX", "off");
  vi.stubEnv("STATIC_MAP_TILE_URL", "off");
  vi.stubEnv("INTERVALS_API_KEY", "k");
  vi.stubEnv("TZ", "Etc/GMT");
  vi.useFakeTimers({ now: new Date("2026-11-03T00:00:00Z"), toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(placeNear).mockReset().mockReturnValue(null);
  vi.mocked(getActivityStreams)
    .mockReset()
    .mockImplementation(async (_key, id) => {
      const path = RUNS[id]?.[1] ?? EAST;
      if (RUNS[id] && !RUNS[id][1])
        throw new IntervalsStreamsUnavailableError(id);
      return pathStreams(path);
    });
  listed(Object.keys(RUNS).map(row));
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

function listed(rows: IntervalsActivity[]) {
  vi.mocked(listActivities)
    .mockReset()
    .mockImplementation(async (_key, { oldest, newest }) =>
      rows.filter((r) => {
        const date = r.start_date_local.slice(0, 10);
        return date >= oldest && date <= newest;
      }),
    );
}

const YEAR = { oldest: "2025-11-04", newest: "2026-11-03" };

/** 45 runs on one line, a day apart, newest first. */
const many = () =>
  Array.from({ length: 45 }, (_, i) => ({
    ...row("i5"),
    id: `m${i}`,
    start_date_local: `${new Date(Date.UTC(2026, 9, 31) - i * 86_400_000).toISOString().slice(0, 10)}T07:00:00`,
  }));

async function index(rows: IntervalsActivity[], unread: string[] = []) {
  vi.stubEnv("TRACK_INDEX", "on");
  const source = { analyzed: "a", corrected: false };
  for (const { id } of rows) {
    if (unread.includes(id)) continue;
    const s = pathStreams(EAST);
    const col = (type: string) => s.find((c) => c.type === type)!;
    const lat = col("latlng").data as number[];
    const lng = (col("latlng") as { data2: number[] }).data2;
    const time = col("time").data as number[];
    await writeTrack(
      id,
      storedTrack({} as never, {
        time,
        moving: time.map(() => true),
        distance: col("distance").data as number[],
        latlng: lat.map((v, i): LatLng => [v, lng[i]!]),
      })!,
      source,
    );
  }
  await writeTrackIndex({
    listed: true,
    runs: new Map(
      rows.map((r) => [
        r.id,
        {
          id: r.id,
          start: r.start_date_local,
          name: r.name ?? "",
          distance_m: 2000,
          climb_m: null,
          gap_model: null,
          temperature_c: null,
          ...source,
          read: unread.includes(r.id) ? null : { ...source, track: true },
        },
      ]),
    ),
  });
}

describe("loadRunHeatmap", () => {
  it("maps the runs of the range, and counts the ones without GPS", async () => {
    vi.mocked(placeNear).mockReturnValue("Quay Street");
    const loaded = await loadRunHeatmap("k", YEAR);
    // i5, i4 and i2 on one line; the treadmill run and the one with no streams are out.
    expect(loaded.structured).toMatchObject({
      runs: 3,
      from: "2026-09-01",
      no_gps: 2,
      not_drawn: 0,
      total_km: 6,
      distinct_km: 2,
      places: [{ name: "Quay Street", runs: 3, latest: "2026-10-20" }],
      warnings: [],
    });
    const lines = loaded.data.lines.map(unpackHeatLine);
    const busiest = lines.at(-1)!;
    expect(busiest.runs).toBe(3);
    expect(loaded.data.latest[busiest.latest]).toEqual({
      date: "2026-10-20",
      name: "Run i5",
    });
    expect(heatmapLines(loaded).join("\n")).toContain(
      "2 runs without an outdoor GPS track are left out.",
    );
  });

  it("rounds the places to about 100 m", async () => {
    // Neither the latitude nor the longitude of the middle is round.
    vi.mocked(getActivityStreams).mockResolvedValue(
      pathStreams([
        [37, 41],
        [2037, 641],
      ]),
    );
    const { data, structured } = await loadRunHeatmap("k", YEAR);
    expect(structured.places).toHaveLength(1);
    expect(data.places).toEqual(structured.places);
    for (const { lat, lng } of structured.places) {
      expect(lat).toBe(Number(lat.toFixed(3)));
      expect(lng).toBe(Number(lng.toFixed(3)));
    }
  });

  it("keeps to one run type", async () => {
    const { structured } = await loadRunHeatmap("k", {
      ...YEAR,
      activityType: "TrailRun",
    });
    expect(structured).toMatchObject({
      activity_type: "TrailRun",
      runs: 1,
      no_gps: 0,
      places: [],
    });
  });

  it("says the map is not the whole range, and how to get it, without the index", async () => {
    listed(many());
    const { data, structured } = await loadRunHeatmap("k", YEAR);
    expect(structured).toMatchObject({ runs: 40, not_drawn: 5 });
    expect(data.warnings).toEqual([
      expect.stringMatching(/not the whole range.*5 older.*TRACK_INDEX=on/),
    ]);
    expect(data.warnings[0]).not.toContain("Ask again");
    expect(getActivityStreams).toHaveBeenCalledTimes(40);
  });

  it("maps every run from the index, with no stream read", async () => {
    listed(many());
    await index(many());
    const { structured } = await loadRunHeatmap("k", YEAR);
    expect(structured).toMatchObject({ runs: 45, not_drawn: 0, warnings: [] });
    expect(getActivityStreams).not.toHaveBeenCalled();
  });

  it("says what is missing while the index fills or cannot be used", async () => {
    listed(many());
    await index(many(), ["m42", "m44"]);
    expect((await loadRunHeatmap("k", YEAR)).structured).toMatchObject({
      runs: 43,
      not_drawn: 2,
      warnings: [
        expect.stringMatching(/2 older .* still filling .* Ask again later/),
      ],
    });
    await rm(join(dir, "tracks"), { recursive: true });
    expect((await loadRunHeatmap("k", YEAR)).structured).toMatchObject({
      runs: 40,
      not_drawn: 5,
      warnings: [expect.stringMatching(/still filling .* Ask again later/)],
    });
  });

  it("puts saved corridors on the map with their runs", async () => {
    await manageCorridorsTool.execute(
      {
        action: "add",
        name: "River path",
        activity: { id: "i5", from_km: 0.5, to_km: 1.5 },
      },
      "k",
    );
    const loaded = await loadRunHeatmap("k", YEAR);
    expect(loaded.structured.corridors).toMatchObject([
      { name: "River path", runs: 3 },
    ]);
    expect(loaded.data.corridors[0]!.path.length).toBeGreaterThan(1);
    expect(heatmapLines(loaded).join("\n")).toMatch(
      /River path \(c\w+\): 3 runs follow 80% or more of it/,
    );
  });

  it("gives an empty map for a range with no run", async () => {
    const loaded = await loadRunHeatmap("k", {
      oldest: "2026-01-01",
      newest: "2026-01-31",
    });
    expect(loaded.data).toMatchObject({ runs: 0, lines: [], focus: null });
    expect(heatmapLines(loaded)).toEqual([
      "No run with an outdoor GPS track from 2026-01-01 to 2026-01-31.",
    ]);
  });
});

describe("view-run-heatmap", () => {
  const view = (args: Record<string, unknown>, rendersApps = true) =>
    dispatchToolCall("view-run-heatmap", args, { client: { rendersApps } });

  it("gives the model the numbers for the last 12 months, and no track", async () => {
    const result = await view({});
    const out = RunHeatmapOutputSchema.strict().parse(result.structuredContent);
    expect(out).toMatchObject({ oldest: "2025-11-04", newest: "2026-11-03" });
    expect(result.content[0]!.text).toContain("3 runs on the map");
    expect(result.attachments).toBeUndefined();
    // Places are rounded points; nothing in the result is a line.
    const model = JSON.stringify([result.content, result.structuredContent]);
    expect(model).not.toMatch(/"(lines|path|focus|bounds|coordinates)"/);
    expect(model.match(/-?\d+\.\d{4,}/g)).toBeNull();
  });

  it("attaches a picture for a client without MCP Apps", async () => {
    const tiles = vi.spyOn(tileApi, "get");
    const result = await view({}, false);
    expect(result.content[0]!.text).toContain("A picture of the most-run area");
    const [image] = result.attachments as Array<{ data: string }>;
    const { pixels } = decodePng(Buffer.from(image!.data, "base64"))!;
    const wanted = Number.parseInt(HEAT_COLORS.light[2].slice(1), 16);
    let seen = false;
    for (let i = 0; i < pixels.length && !seen; i += 3)
      seen =
        (pixels[i]! << 16) + (pixels[i + 1]! << 8) + pixels[i + 2]! === wanted;
    expect(seen).toBe(true);
    expect(tiles).not.toHaveBeenCalled();
    const empty = await view(
      { oldest: "2026-01-01", newest: "2026-01-02" },
      false,
    );
    expect(empty.attachments).toBeUndefined();
  });

  it("sends the app the lines", async () => {
    const result = await dispatchToolCall("get-run-heatmap-data", {});
    const data = JSON.parse(result.content[0]!.text) as { lines: number[][] };
    expect(data.lines.length).toBeGreaterThan(0);
  });

  it("refuses a range it cannot read", async () => {
    for (const args of [
      { newest: "2027-01-01" },
      { oldest: "2026-10-02", newest: "2026-10-01" },
      { oldest: "2010-01-01" },
    ]) {
      const result = await view(args);
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toMatch(/^❌/);
      expect(
        (await dispatchToolCall("get-run-heatmap-data", args)).isError,
      ).toBe(true);
    }
  });
});
