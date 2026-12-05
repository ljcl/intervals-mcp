/**
 * Builds the local OpenStreetMap index (osmIndex.ts) from an .osm.pbf in
 * three passes: the outer ways of park and water multipolygons, the nodes
 * inside the area (crossings among them), then the ways, stored as runs of
 * their in-area points, and named parks' whole outlines (osmIndex.ts
 * `parkReach`). Memory grows with the nodes inside the area (about
 * 16 bytes each), not with the size of the extract.
 */
import { rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  areaKey,
  cellOf,
  cellsIn,
  inArea,
  METERS_PER_DEG_LAT,
  METERS_PER_DEG_LNG_AT_EQUATOR,
  OSM_INDEX_RADIUS_KM,
  OSM_SCHEMA_VERSION,
  type OsmArea,
  STOP_MERGE_M,
  type WayClass,
} from "./osmIndex";
import { readOsmPbf, type Tags } from "./osmPbf";

const SCHEMA = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE ways (id INTEGER PRIMARY KEY, class TEXT NOT NULL, ring INTEGER NOT NULL, points BLOB NOT NULL);
CREATE TABLE way_cells (cell INTEGER NOT NULL, way_id INTEGER NOT NULL);
CREATE INDEX way_cells_cell ON way_cells (cell);
CREATE TABLE stop_nodes (cell INTEGER NOT NULL, stop_id INTEGER NOT NULL, signal INTEGER NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL);
CREATE INDEX stop_nodes_cell ON stop_nodes (cell);
CREATE TABLE parks (id INTEGER PRIMARY KEY, name TEXT NOT NULL, south REAL NOT NULL, west REAL NOT NULL, north REAL NOT NULL, east REAL NOT NULL, lines BLOB NOT NULL);
CREATE TABLE named_ways (id INTEGER PRIMARY KEY, name TEXT NOT NULL, points BLOB NOT NULL);
CREATE TABLE named_way_cells (cell INTEGER NOT NULL, way_id INTEGER NOT NULL);
CREATE INDEX named_way_cells_cell ON named_way_cells (cell);
`;

const PATH_HIGHWAYS = new Set(["footway", "path", "pedestrian", "track"]);
const MAIN_ROADS = new Set([
  "trunk",
  "primary",
  "secondary",
  "trunk_link",
  "primary_link",
  "secondary_link",
]);
const NO_NAME_HIGHWAYS = new Set(["motorway", "motorway_link"]);
const NO_FOOT = new Set(["no", "private"]);

/**
 * The edge class of a park or water feature: a park, the water's edge
 * (coastline, a harbour, lake or river area), or any other waterway, which
 * counts as green but is a line, not an edge to run beside.
 */
export function edgeClass(
  t: Tags,
): "park_edge" | "water_edge" | "green_edge" | null {
  if (t.leisure === "park") return "park_edge";
  if (
    t.natural === "coastline" ||
    t.natural === "water" ||
    t.waterway === "riverbank"
  )
    return "water_edge";
  // Culverts and tunnels are not visible, and drains and ditches are not scenery.
  if (
    t.waterway !== undefined &&
    t.waterway !== "drain" &&
    t.waterway !== "ditch" &&
    t.tunnel !== "culvert" &&
    t.tunnel !== "yes"
  )
    return "green_edge";
  return null;
}

function isPath(t: Tags): boolean {
  if (!t.highway) return false;
  // foot= overrides access=, so a private road open to walkers still counts.
  if (NO_FOOT.has(t.foot ?? t.access ?? "")) return false;
  // Australian tagging: a footway beside a road is the street footpath, not an off-road path.
  if (t.footway === "sidewalk" || t.footway === "crossing") return false;
  if (PATH_HIGHWAYS.has(t.highway)) return true;
  if (t.designation === "shared_path") return true;
  return (
    t.highway === "cycleway" && (t.foot === "designated" || t.foot === "yes")
  );
}

export function wayClass(t: Tags): WayClass | null {
  if (t.highway && MAIN_ROADS.has(t.highway)) return "main_road";
  if (isPath(t)) return "path";
  return edgeClass(t);
}

/** Null when the node is not a crossing; else whether it is signalised. */
function crossingOf(t: Tags): boolean | null {
  if (t.highway !== "crossing" && t.highway !== "traffic_signals") return null;
  return (
    t.highway === "traffic_signals" ||
    t.crossing === "traffic_signals" ||
    t["crossing:signals"] === "yes"
  );
}

interface Crossing {
  lat: number;
  lng: number;
  signal: boolean;
}

/** A stop id per crossing: single-link groups of crossings under STOP_MERGE_M apart. */
export function mergeStops(crossings: Crossing[]): number[] {
  const parent = crossings.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const kx =
    Math.cos(((crossings[0]?.lat ?? 0) * Math.PI) / 180) *
    METERS_PER_DEG_LNG_AT_EQUATOR;
  const xy = crossings.map(
    (c) => [c.lng * kx, c.lat * METERS_PER_DEG_LAT] as const,
  );
  const cell = (v: number) => Math.floor(v / STOP_MERGE_M);
  const grid = new Map<string, number[]>();
  xy.forEach(([x, y], i) => {
    const key = `${cell(x)},${cell(y)}`;
    const list = grid.get(key);
    if (list) list.push(i);
    else grid.set(key, [i]);
  });
  xy.forEach(([x, y], i) => {
    for (let a = cell(x) - 1; a <= cell(x) + 1; a++)
      for (let b = cell(y) - 1; b <= cell(y) + 1; b++)
        for (const j of grid.get(`${a},${b}`) ?? []) {
          const [xj, yj] = xy[j]!;
          if (j > i && Math.hypot(xj - x, yj - y) < STOP_MERGE_M)
            parent[find(j)] = find(i);
        }
  });
  return crossings.map((_, i) => find(i));
}

/** Coordinates of the in-area nodes by id; ids arrive sorted, so a lookup is a binary search. */
class NodeTable {
  private ids = new Float64Array(1 << 20);
  private lats = new Int32Array(1 << 20);
  private lngs = new Int32Array(1 << 20);
  private size = 0;

  add(id: number, lat: number, lng: number): void {
    if (this.size > 0 && id <= this.ids[this.size - 1]!)
      throw new Error(
        "The extract's nodes are not sorted by id; use a Geofabrik or BBBike .osm.pbf",
      );
    if (this.size === this.ids.length) this.grow();
    this.ids[this.size] = id;
    this.lats[this.size] = Math.round(lat * 1e7);
    this.lngs[this.size] = Math.round(lng * 1e7);
    this.size++;
  }

  get(id: number): [number, number] | null {
    let lo = 0;
    let hi = this.size - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const v = this.ids[mid]!;
      if (v === id) return [this.lats[mid]! / 1e7, this.lngs[mid]! / 1e7];
      if (v < id) lo = mid + 1;
      else hi = mid - 1;
    }
    return null;
  }

  private grow(): void {
    const n = this.ids.length * 2;
    const ids = new Float64Array(n);
    const lats = new Int32Array(n);
    const lngs = new Int32Array(n);
    ids.set(this.ids);
    lats.set(this.lats);
    lngs.set(this.lngs);
    this.ids = ids;
    this.lats = lats;
    this.lngs = lngs;
  }
}

/** Runs of consecutive in-area points, flat [lat, lng, ...], each with at least 2 points. */
function inAreaRuns(refs: number[], nodes: NodeTable): number[][] {
  const runs: number[][] = [];
  let run: number[] = [];
  for (const ref of refs) {
    const p = nodes.get(ref);
    if (p) run.push(p[0], p[1]);
    else {
      if (run.length >= 4) runs.push(run);
      run = [];
    }
  }
  if (run.length >= 4) runs.push(run);
  return runs;
}

export interface BuildResult {
  ways: number;
  stops: number;
  data_date: string;
  /** The part of the area the extract covers; the area itself when all of it. */
  coverage: OsmArea;
}

export async function buildOsmIndex(
  pbfPath: string,
  dbPath: string,
  area: OsmArea,
  source: { url: string; etag: string; last_modified: string },
  now: number = Date.now(),
): Promise<BuildResult> {
  rmSync(dbPath, { force: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(SCHEMA);

    // Outer ways of park and water multipolygons, with the relation's edge class.
    const edgeOuter = new Map<
      number,
      NonNullable<ReturnType<typeof edgeClass>>
    >();
    // A named park multipolygon's outer ways, joined into its outline in the way pass.
    const parkRelations = new Map<
      number,
      { name: string; ways: number; lines: number[][] | null }
    >();
    const parkOuter = new Map<number, number[]>();
    await readOsmPbf(pbfPath, {
      relation(r) {
        const edge = edgeClass(r.tags);
        if (r.tags.type !== "multipolygon" || !edge) return;
        const outer = r.members.filter(
          (m) => m.type === "way" && (m.role === "outer" || m.role === ""),
        );
        for (const m of outer) edgeOuter.set(m.ref, edge);
        if (r.tags.leisure !== "park" || !r.tags.name || outer.length === 0)
          return;
        parkRelations.set(r.id, {
          name: r.tags.name,
          ways: outer.length,
          lines: [],
        });
        for (const m of outer)
          parkOuter.set(m.ref, [...(parkOuter.get(m.ref) ?? []), r.id]);
      },
    });

    const nodes = new NodeTable();
    const crossings: Crossing[] = [];
    let replication = null as number | null;
    // Only what the extract covers is measured: confident zeros beyond it would rank first.
    let coverage = area;
    let inAreaNodes = 0;
    await readOsmPbf(pbfPath, {
      header(h) {
        replication = h.replication_timestamp;
        if (h.bbox)
          coverage = {
            south: Math.max(area.south, h.bbox.south),
            west: Math.max(area.west, h.bbox.west),
            north: Math.min(area.north, h.bbox.north),
            east: Math.min(area.east, h.bbox.east),
          };
      },
      node(n) {
        if (!inArea(area, n.lat, n.lon)) return;
        inAreaNodes++;
        if (!inArea(coverage, n.lat, n.lon)) return;
        nodes.add(n.id, n.lat, n.lon);
        const signal = crossingOf(n.tags);
        if (signal !== null) crossings.push({ lat: n.lat, lng: n.lon, signal });
      },
    });

    if (inAreaNodes === 0)
      throw new Error(
        `The extract has no data within ${OSM_INDEX_RADIUS_KM} km of HOME_START`,
      );

    const insertWay = db.prepare(
      "INSERT INTO ways (class, ring, points) VALUES (?, ?, ?)",
    );
    const insertCell = db.prepare(
      "INSERT INTO way_cells (cell, way_id) VALUES (?, ?)",
    );
    const insertNamedWay = db.prepare(
      "INSERT INTO named_ways (name, points) VALUES (?, ?)",
    );
    const insertNamedCell = db.prepare(
      "INSERT INTO named_way_cells (cell, way_id) VALUES (?, ?)",
    );
    let ways = 0;
    const bounds = (run: number[]) => {
      let south = Infinity;
      let west = Infinity;
      let north = -Infinity;
      let east = -Infinity;
      for (let i = 0; i < run.length; i += 2) {
        south = Math.min(south, run[i]!);
        north = Math.max(north, run[i]!);
        west = Math.min(west, run[i + 1]!);
        east = Math.max(east, run[i + 1]!);
      }
      return cellsIn(south, west, north, east);
    };
    const blob = (run: number[]) =>
      new Uint8Array(new Float64Array(run).buffer);
    const store = (cls: WayClass, ring: boolean, run: number[]) => {
      const { lastInsertRowid } = insertWay.run(cls, ring ? 1 : 0, blob(run));
      for (const cell of bounds(run)) insertCell.run(cell, lastInsertRowid);
      ways++;
    };
    const storeNamed = (name: string, run: number[]) => {
      const { lastInsertRowid } = insertNamedWay.run(name, blob(run));
      for (const cell of bounds(run))
        insertNamedCell.run(cell, lastInsertRowid);
    };

    const parks: Array<{ name: string; lines: number[][] }> = [];
    /** Every point of the way, flat [lat, lng, ...]; null when one lies outside the extract. */
    const wholeWay = (refs: number[]): number[] | null => {
      const out: number[] = [];
      for (const ref of refs) {
        const p = nodes.get(ref);
        if (!p) return null;
        out.push(p[0], p[1]);
      }
      return out;
    };

    db.exec("BEGIN");
    await readOsmPbf(pbfPath, {
      way(w) {
        const closed = w.refs.length >= 4 && w.refs[0] === w.refs.at(-1);
        if (w.tags.leisure === "park" && w.tags.name && closed) {
          const line = wholeWay(w.refs);
          if (line) parks.push({ name: w.tags.name, lines: [line] });
        }
        for (const id of parkOuter.get(w.id) ?? []) {
          const park = parkRelations.get(id)!;
          const line = park.lines && wholeWay(w.refs);
          // A park cut by the area or extract edge has no outline to test inside.
          park.lines = line ? [...park.lines!, line] : null;
        }
        if (
          w.tags.highway &&
          w.tags.name &&
          !NO_NAME_HIGHWAYS.has(w.tags.highway) &&
          !NO_FOOT.has(w.tags.foot ?? "")
        )
          for (const run of inAreaRuns(w.refs, nodes))
            storeNamed(w.tags.name, run);
        const cls = wayClass(w.tags);
        const outerEdge = edgeOuter.get(w.id);
        if (!cls && !outerEdge) return;
        const isEdge = (c: WayClass | null | undefined) =>
          c === "park_edge" || c === "water_edge" || c === "green_edge";
        for (const run of inAreaRuns(w.refs, nodes)) {
          // Inside an island (a closed coastline) is land, not water.
          const ring =
            closed &&
            run.length === w.refs.length * 2 &&
            w.tags.natural !== "coastline";
          if (cls) store(cls, isEdge(cls) && ring, run);
          if (outerEdge && outerEdge !== cls) store(outerEdge, ring, run);
        }
      },
    });

    for (const park of parkRelations.values())
      if (park.lines?.length === park.ways)
        parks.push({ name: park.name, lines: park.lines });
    const insertPark = db.prepare(
      "INSERT INTO parks (name, south, west, north, east, lines) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const park of parks) {
      let south = Infinity;
      let west = Infinity;
      let north = -Infinity;
      let east = -Infinity;
      for (const line of park.lines)
        for (let i = 0; i < line.length; i += 2) {
          south = Math.min(south, line[i]!);
          north = Math.max(north, line[i]!);
          west = Math.min(west, line[i + 1]!);
          east = Math.max(east, line[i + 1]!);
        }
      // NaN pairs separate the lines.
      const flat = park.lines.flatMap((line, i) =>
        i === 0 ? line : [Number.NaN, Number.NaN, ...line],
      );
      insertPark.run(
        park.name,
        south,
        west,
        north,
        east,
        new Uint8Array(new Float64Array(flat).buffer),
      );
    }

    const stopIds = mergeStops(crossings);
    const signalStops = new Set(stopIds.filter((_, i) => crossings[i]!.signal));
    const insertStop = db.prepare(
      "INSERT INTO stop_nodes (cell, stop_id, signal, lat, lng) VALUES (?, ?, ?, ?, ?)",
    );
    crossings.forEach((c, i) => {
      const stop = stopIds[i]!;
      insertStop.run(
        cellOf(c.lat, c.lng),
        stop,
        signalStops.has(stop) ? 1 : 0,
        c.lat,
        c.lng,
      );
    });

    const iso = (ms: number) => new Date(ms).toISOString();
    const data_date = iso(
      replication !== null
        ? replication * 1000
        : Date.parse(source.last_modified) || now,
    );
    const insertMeta = db.prepare(
      "INSERT INTO meta (key, value) VALUES (?, ?)",
    );
    for (const [key, value] of Object.entries({
      schema_version: OSM_SCHEMA_VERSION,
      area: areaKey(area),
      coverage: areaKey(coverage),
      source_url: source.url,
      etag: source.etag,
      last_modified: source.last_modified,
      data_date,
      built_at: iso(now),
      checked_at: iso(now),
    }))
      insertMeta.run(key, value);
    db.exec("COMMIT");
    return { ways, stops: new Set(stopIds).size, data_date, coverage };
  } finally {
    db.close();
  }
}
