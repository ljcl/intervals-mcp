import { describe, expect, it } from "vitest";
import { haversineMeters, type LatLng } from "./mapAnchors";
import { type ShoreIndex } from "./osmIndex";
import { eastNorth, moveBy } from "./routeCandidates";
import { trackFromPoints } from "./routeGeometry";
import {
  corridorsFollowed,
  joinLines,
  MAX_WAYPOINTS,
  MIN_SHORE_M,
  nearCorridors,
  SHORE_STEP_M,
  shorePlan,
  shoreRadius,
  shoreWindows,
  windowNear,
  windowWaypoints,
} from "./waterfrontRoute";

const START: LatLng = [-33.89, 151.19];
const at = (east: number, north: number) => moveBy(START, east, north);
const xy = (p: LatLng) => eastNorth(START, p);

/** A straight edge 1 km north of the start, `from` to `to` m east, a point every 100 m. */
function edge(from: number, to: number, north = 1000): LatLng[] {
  const out: LatLng[] = [];
  const step = from < to ? 100 : -100;
  for (let x = from; step > 0 ? x <= to : x >= to; x += step)
    out.push(at(x, north));
  return out;
}

/** A fake index: a path 20 m inland of the edge, except where `blocked` says (private shore). */
function fakeShore(
  edges: LatLng[][],
  blocked: (east: number) => boolean = () => false,
): ShoreIndex {
  return {
    edges,
    snap(p) {
      const [e, n] = xy(p);
      if (blocked(e)) return null;
      return { point: at(e, n - 20), path: true };
    },
  };
}

describe("joinLines", () => {
  it("joins pieces end to end, either way round, and leaves others apart", () => {
    const a = edge(-2000, 0);
    const b = edge(0, 2000).reverse();
    const apart = edge(5000, 6000);
    const lines = joinLines([a, b, apart]);
    expect(lines).toHaveLength(2);
    const joined = lines.find((l) => l.length > 20)!;
    expect(joined).toHaveLength(41);
    expect(xy(joined[0]!)[0]).toBeCloseTo(-2000, 0);
    expect(xy(joined.at(-1)!)[0]).toBeCloseTo(2000, 0);
  });
});

describe("shoreWindows", () => {
  const TARGET = 10_000;

  it("finds the longest runnable stretch whose estimate fits, both ends runnable", () => {
    const shore = fakeShore([edge(-6000, 6000)]);
    const plan = shorePlan(START, shore, shoreRadius(TARGET), []);
    const [best] = shoreWindows(plan, TARGET);
    expect(best).toBeDefined();
    expect(best!.estimate_m).toBeLessThanOrEqual(TARGET);
    // Each end's link back grows as the edge goes on: about 3.8 km of edge fits 10 km.
    expect(best!.shore_m).toBeGreaterThan(3500);
    const samples = plan.lines[best!.line]!;
    expect(samples[best!.from]!.waypoint).not.toBeNull();
    expect(samples[best!.to]!.waypoint).not.toBeNull();
    // Centred on the start: the shortest links to the water.
    const [fromEast] = xy(samples[best!.from]!.waypoint!);
    const [toEast] = xy(samples[best!.to]!.waypoint!);
    expect(Math.abs(fromEast + toEast)).toBeLessThan(400);
  });

  it("counts only runnable edge, and none under the minimum", () => {
    // Private shore everywhere but 600 m: not a waterfront.
    const shore = fakeShore([edge(-6000, 6000)], (e) => e < 0 || e > 600);
    const plan = shorePlan(START, shore, shoreRadius(TARGET), []);
    expect(MIN_SHORE_M).toBeGreaterThan(600);
    expect(shoreWindows(plan, TARGET)).toEqual([]);
  });

  it("lets a lake's window pass its first point, once round at most, one per place", () => {
    // A 400 m square lake 300 m east of the start: 1.6 km round.
    const lake = [
      at(300, -200),
      at(700, -200),
      at(700, 200),
      at(300, 200),
      at(300, -200),
    ];
    const plan = shorePlan(START, fakeShore([lake]), 5000, []);
    const period = plan.periods[0]!;
    expect(period).toBeGreaterThanOrEqual(15);
    expect(plan.lines[0]).toHaveLength(2 * period + 1);
    const windows = shoreWindows(plan, 5000);
    expect(windows).toHaveLength(1);
    expect(windows[0]!.to - windows[0]!.from).toBeLessThanOrEqual(period);
  });

  it("prefers the stretch along a near saved corridor and runs the corridor's line there", () => {
    // Two equal stretches either side; the corridor lies along the west one.
    const shore = fakeShore([edge(-9000, 9000)]);
    const corridorLine = trackFromPoints(edge(-2500, -1500, 990));
    const corridors = [{ name: "Glebe foreshore", track: corridorLine }];
    const plan = shorePlan(START, shore, shoreRadius(10_000), corridors);
    const [best] = shoreWindows(plan, 10_000);
    expect(best!.corridors).toEqual(["Glebe foreshore"]);
    const waypoints = windowWaypoints(plan, START, best!);
    const onCorridor = waypoints.filter((p) => {
      const [e, n] = xy(p);
      return e <= -1500 && e >= -2500 && Math.abs(n - 990) < 1;
    });
    expect(onCorridor.length).toBeGreaterThan(0);
  });
});

describe("windowWaypoints", () => {
  it("starts and ends at the start, keeps to the water and stays under the ORS limit", () => {
    const shore = fakeShore([edge(-20_000, 20_000)]);
    const plan = shorePlan(START, shore, shoreRadius(40_000), []);
    const [best] = shoreWindows(plan, 40_000);
    const waypoints = windowWaypoints(plan, START, best!);
    expect(waypoints[0]).toEqual(START);
    expect(waypoints.at(-1)).toEqual(START);
    expect(waypoints.length).toBeLessThanOrEqual(MAX_WAYPOINTS);
    for (const p of waypoints.slice(1, -1))
      expect(Math.abs(xy(p)[1] - 980)).toBeLessThan(1);
    for (let i = 2; i < waypoints.length - 1; i++)
      expect(haversineMeters(waypoints[i - 1]!, waypoints[i]!)).toBeGreaterThan(
        SHORE_STEP_M / 2,
      );
  });
});

describe("windowNear", () => {
  it("keeps a rescaled loop on the same stretch of water", () => {
    const shore = fakeShore([edge(-9000, 9000)]);
    const plan = shorePlan(START, shore, shoreRadius(12_000), []);
    const [best] = shoreWindows(plan, 10_000);
    const shorter = windowNear(plan, 8000, best!);
    expect(shorter.line).toBe(best!.line);
    expect(shorter.to - shorter.from).toBeLessThan(best!.to - best!.from);
    expect(
      Math.min(shorter.to, best!.to) - Math.max(shorter.from, best!.from),
    ).toBeGreaterThan(0);
  });
});

describe("nearCorridors and corridorsFollowed", () => {
  const near = { name: "Near", track: trackFromPoints(edge(-500, 500, 900)) };
  const far = {
    name: "Far",
    track: trackFromPoints(edge(-500, 500, 9000)),
  };

  it("keeps corridors within a quarter of the distance of the start", () => {
    expect(
      nearCorridors(START, [near, far], 16_000).map((c) => c.name),
    ).toEqual(["Near"]);
    expect(nearCorridors(START, [near, far], 40_000)).toHaveLength(2);
  });

  it("names the corridors a route runs most of", () => {
    const route = trackFromPoints(edge(-1000, 1000, 905));
    expect(corridorsFollowed(route, [near, far])).toEqual(["Near"]);
    expect(corridorsFollowed(route, [])).toEqual([]);
  });
});
