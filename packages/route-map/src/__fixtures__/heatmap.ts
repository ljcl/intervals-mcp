/**
 * Made-up run heatmaps: a bent street grid with invented counts and names.
 * No line here was ever run.
 */
import { packHeatLine, type RunHeatmapData } from "@intervals-mcp/data";

const CENTER: [number, number] = [37.755, -122.44];
const DEG = 1 / 111_195;
const DEG_LNG = DEG / Math.cos((CENTER[0] * Math.PI) / 180);

/** Repeatable noise from 0 to 1. */
const noise = (n: number) => {
  const v = Math.sin(n * 12.9898) * 43_758.5453;
  return v - Math.floor(v);
};

/** Metres east and north of the middle, bent so the streets are not straight. */
function at(x: number, y: number): [number, number] {
  const east = x + 160 * Math.sin(y / 1400);
  const north = y + 200 * Math.sin(x / 1700);
  return [CENTER[0] + north * DEG, CENTER[1] + east * DEG_LNG];
}

const LATEST = [
  { date: "2026-12-20", name: "Sunday long run" },
  { date: "2026-12-17", name: "Easy hour" },
  { date: "2026-11-28", name: "Hills by the reservoir" },
  { date: "2026-08-09", name: "New streets" },
];

/** The invented loop most runs take, as street crossings. */
const RIVER = (i: number, j: number) => j === 1 && i >= -4 && i < 7;
const PARK = (i: number, j: number) =>
  Math.max(Math.abs(i + 2), Math.abs(j + 3)) === 2;

interface GridOptions {
  /** Streets on each side of the middle. */
  half: number;
  /** Metres between them. */
  spacing: number;
  /** How many of the outer streets were never run, 0 to 1. */
  gaps: number;
  /** Points a line has between two crossings. */
  points: number;
}

function streetGrid({ half, spacing, gaps, points }: GridOptions) {
  const lines: Array<{ packed: number[]; runs: number }> = [];
  const street = (i: number, j: number, east: boolean) => {
    const seed = (i + 97) * 311 + (j + 53) * 17 + (east ? 5 : 0);
    const away = Math.hypot(i, j) / half;
    let runs = 1 + Math.floor(noise(seed + 1) * 5 * (1 - away));
    if (east && RIVER(i, j)) runs = 44 - Math.abs(i) * 2;
    else if (PARK(i, j) && PARK(i + (east ? 1 : 0), j + (east ? 0 : 1)))
      runs = 18 + Math.floor(noise(seed + 2) * 6);
    else if (!east && i === 0 && j < 6 && j > -2) runs = 29;
    // A way out of town is only run now and then.
    else if (noise(seed) < away * gaps) return;
    const path = Array.from({ length: points }, (_, k) => {
      const t = (k / (points - 1)) * spacing;
      // The ends meet the next street; the points between are a few metres off.
      const off =
        k === 0 || k === points - 1 ? 0 : (noise(seed + k) - 0.5) * 16;
      return at(i * spacing + (east ? t : off), j * spacing + (east ? off : t));
    });
    const latest = Math.min(
      LATEST.length - 1,
      runs > 20 ? 0 : runs > 5 ? 1 : runs > 2 ? 2 : 3,
    );
    lines.push({ runs, packed: packHeatLine({ runs, latest, path }) });
  };
  for (let i = -half; i <= half; i++)
    for (let j = -half; j <= half; j++) {
      if (i < half) street(i, j, true);
      if (j < half) street(i, j, false);
    }
  return lines.sort((a, b) => a.runs - b.runs).map((l) => l.packed);
}

const box = (metres: number): RunHeatmapData["focus"] => {
  const [south, west] = [
    CENTER[0] - metres * DEG,
    CENTER[1] - metres * DEG_LNG,
  ];
  return [
    [west, south],
    [2 * CENTER[1] - west, 2 * CENTER[0] - south],
  ];
};

const SPACING = 400;
const place = (name: string | null, i: number, j: number, runs: number) => {
  const [lat, lng] = at(i * SPACING, j * SPACING);
  return {
    name,
    lat: Math.round(lat * 1e3) / 1e3,
    lng: Math.round(lng * 1e3) / 1e3,
    runs,
    latest: "2026-12-20",
  };
};

export const yearHeatmap: RunHeatmapData = {
  source: "heatmap",
  oldest: "2025-12-25",
  newest: "2026-12-24",
  runs: 187,
  from: "2025-12-27",
  no_gps: 9,
  not_drawn: 0,
  total_m: 2_104_300,
  distinct_m: 412_600,
  min_runs: 1,
  latest: LATEST,
  lines: streetGrid({ half: 14, spacing: SPACING, gaps: 0.75, points: 5 }),
  focus: box(2700),
  bounds: box(5800),
  places: [
    place("Mill River Path", 0.5, 1, 44),
    place("Reservoir Street", 0, 4.5, 29),
    place(null, -2, -5, 21),
  ],
  corridors: [
    {
      name: "River path",
      runs: 36,
      path: Array.from({ length: 23 }, (_, k) =>
        at((-4 + k / 2) * SPACING, SPACING),
      ),
    },
  ],
  warnings: [],
};

/** As dense as the probe's synthetic year: about 2,500 lines and 10,000 points in the opening area and round it (docs/api-notes.md). */
export const denseHeatmap: RunHeatmapData = {
  ...yearHeatmap,
  lines: streetGrid({ half: 19, spacing: 210, gaps: 0.2, points: 4 }),
  focus: box(2700),
  bounds: box(4200),
  corridors: [],
  places: [],
};

/** The same streets, further out: 238 KB of JSON, just under the server's cap. */
export const cappedHeatmap: RunHeatmapData = {
  ...denseHeatmap,
  lines: streetGrid({ half: 29, spacing: 210, gaps: 0.2, points: 4 }),
  bounds: box(6300),
};

const PARTIAL_RUNS = 40;
export const partialHeatmap: RunHeatmapData = {
  ...yearHeatmap,
  runs: PARTIAL_RUNS,
  latest: LATEST.map((run) =>
    run.date < "2026-10-08" ? { ...run, date: "2026-10-09" } : run,
  ),
  // No line has more runs than the map.
  lines: yearHeatmap.lines.map(([runs, ...rest]) => [
    Math.min(runs!, PARTIAL_RUNS),
    ...rest,
  ]),
  from: "2026-10-08",
  not_drawn: 147,
  total_m: 451_000,
  distinct_m: 96_200,
  corridors: [],
  places: [],
  warnings: [
    "This is not the whole range: 147 older outdoor runs in this range are not on the map. The server reads only the newest 40 runs without a track history, so the map starts at 2026-10-08. Set TRACK_INDEX=on on the server to keep the track of every outdoor run and map them all.",
  ],
};

export const emptyHeatmap: RunHeatmapData = {
  ...yearHeatmap,
  runs: 0,
  from: null,
  no_gps: 3,
  total_m: 0,
  distinct_m: 0,
  latest: [],
  lines: [],
  focus: null,
  bounds: null,
  places: [],
  corridors: [],
};
