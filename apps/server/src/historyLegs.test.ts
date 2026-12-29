import { describe, expect, it } from "vitest";
import {
  type LegOption,
  legOptions,
  legSection,
  loopsJoined,
  outAndBacksAlong,
  passes,
  planStitches,
  sameLine,
  stitchAnchors,
  stitchedCandidate,
} from "./historyLegs";
import {
  cumulativeDistances,
  haversineMeters,
  type LatLng,
  type RouteTrack,
} from "./mapAnchors";
import { passesInOrder } from "./routeCandidates";
import { nearestOnTrack, reverseTrack, trackLength } from "./routeGeometry";
import { type RunStart } from "./startClusters";

/** Start, about 1 km north of it, about 1 km east of that, and 2 km north. */
const S: LatLng = [-33.88, 151.18];
const A: LatLng = [-33.871, 151.18];
const B: LatLng = [-33.871, 151.1908];
const FAR: LatLng = [-33.862, 151.18];

/** A point `m` metres east of `p`. */
const east = (p: LatLng, m: number): LatLng => [
  p[0],
  p[1] + m / (111_320 * Math.cos((p[0] * Math.PI) / 180)),
];

/** A track along the points in straight lines, a sample about every 10 m. */
function line(points: LatLng[]): RouteTrack {
  const coordinates: LatLng[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const steps = Math.max(1, Math.ceil(haversineMeters(a, b) / 10));
    for (let k = 1; k <= steps; k++)
      coordinates.push([
        a[0] + ((b[0] - a[0]) * k) / steps,
        a[1] + ((b[1] - a[1]) * k) / steps,
      ]);
  }
  const distance = cumulativeDistances(coordinates);
  return { coordinates, distance, altitude: distance.map(() => 10) };
}

function run(id: string, points: LatLng[], date = "2026-10-01"): RunStart {
  const track = line(points);
  return {
    id,
    date,
    name: `Run ${id}`,
    distance_m: trackLength(track),
    climb_m: 0,
    track,
  };
}

describe("passes", () => {
  it("finds every visit within 100 m, at the nearest spot of each", () => {
    const outAndBack = line([S, A, S]);
    const atS = passes(outAndBack, S);
    expect(atS).toHaveLength(2);
    expect(atS[0]).toBeCloseTo(0, 0);
    expect(atS[1]).toBeCloseTo(trackLength(outAndBack), 0);
    const atA = passes(outAndBack, A);
    expect(atA).toHaveLength(1);
    expect(Math.abs(atA[0]! - trackLength(outAndBack) / 2)).toBeLessThan(5);
    expect(passes(outAndBack, B)).toEqual([]);
  });

  it("counts a park via passed at its edge, at the spot nearest its point", () => {
    // The park's point is 300 m east of a run that follows its western edge.
    const point = east(A, 300);
    const park = {
      point,
      reaches: (p: LatLng) =>
        p[1] >= east(A, -100)[1] && p[1] <= east(A, 400)[1],
    };
    const track = line([S, A, FAR]);
    expect(passes(track, point)).toEqual([]);
    const at = passes(track, park);
    expect(at).toHaveLength(1);
    expect(Math.abs(at[0]! - trackLength(line([S, A])))).toBeLessThan(5);
    expect(passesInOrder(track, [park, FAR])).toBe(true);
    expect(legSection(run("r1", [S, A, FAR]), S, park)).not.toBeNull();
  });
});

describe("legSection", () => {
  it("cuts the shortest section between the two points, either way along the run", () => {
    const forward = legSection(run("r1", [S, A, B]), S, A)!;
    expect(trackLength(forward.track)).toBeCloseTo(haversineMeters(S, A), -1);
    const backward = legSection(run("r2", [B, A, S]), S, A)!;
    expect(haversineMeters(backward.track.coordinates[0]!, S)).toBeLessThan(1);
    expect(haversineMeters(backward.track.coordinates.at(-1)!, A)).toBeLessThan(
      1,
    );
    expect(backward.run).toEqual({
      id: "r2",
      name: "Run r2",
      date: "2026-10-01",
    });
  });

  it("reports where on the run it cut, from above to when run backwards", () => {
    const forward = legSection(run("r1", [S, A, B]), S, A)!;
    expect(forward.from_m).toBeLessThan(forward.to_m);
    expect(forward.track.distance[0]).toBe(0);
    const backward = legSection(run("r2", [B, A, S]), S, A)!;
    expect(backward.from_m).toBeGreaterThan(backward.to_m);
    expect(backward.track.distance[0]).toBe(0);
    expect(legOptions([run("r2", [B, A, S])], S, A)[0]).toMatchObject({
      from_m: backward.from_m,
      to_m: backward.to_m,
    });
  });

  it("is null when the run misses a point or reaches it only by a detour", () => {
    expect(legSection(run("r1", [S, A]), S, B)).toBeNull();
    // About 6 km around for a 1 km leg: over 2 x 1 km + 500 m.
    const detour = run("r2", [S, east(S, 1500), east(FAR, 1500), FAR, A]);
    expect(legSection(detour, S, A)).toBeNull();
  });

  it("prefers the run's own direction over a shorter reversed pass", () => {
    // Passes A at 0 and 2000 m, FAR at 3000 m: the 1 km from the second pass.
    const section = legSection(run("r1", [A, S, A, FAR]), A, FAR)!;
    expect(trackLength(section.track)).toBeCloseTo(haversineMeters(A, FAR), -1);
    // Up street 1 to FAR and back down street 2: A to S runs down street 2, not up.
    const loop = run("r2", [S, A, FAR, east(FAR, 300), east(S, 300), S]);
    const down = legSection(loop, FAR, S)!;
    expect(down.track.coordinates[0]).toEqual(FAR);
    expect(nearestOnTrack(down.track, east(A, 300)).offset_m).toBeLessThan(30);
  });

  it("handles two anchors closer together than the pass radius", () => {
    const close = east(A, 50);
    const section = legSection(run("r1", [S, A, close, B]), A, close);
    expect(section).not.toBeNull();
    expect(trackLength(section!.track)).toBeLessThan(100);
  });
});

describe("sameLine", () => {
  it("treats two recordings of one street as one line, a street 60 m over as another", () => {
    const one = line([S, A]);
    expect(sameLine(one, line([east(S, 10), east(A, 10)]))).toBe(true);
    expect(sameLine(one, line([east(S, 60), east(A, 60)]))).toBe(false);
    expect(sameLine(one, line([S, FAR]))).toBe(false);
  });

  it("tells a street run there and back from the street run once", () => {
    // Every point of each lies on the other; only the length, 2 km against 1 km, differs.
    expect(sameLine(line([S, A]), line([S, A, S]))).toBe(false);
  });
});

describe("legOptions", () => {
  it("groups runs on one line, heaviest first, the newest run's section representing it", () => {
    const runs = [
      run("new", [S, A, FAR], "2026-10-20"),
      run("mid", [east(S, 10), east(A, 10)], "2026-10-10"),
      run("other", [S, east(S, 400), east(A, 400), A], "2026-10-05"),
      run("old", [S, A], "2026-09-01"),
    ];
    const options = legOptions(runs, S, A);
    expect(options.map((o) => o.runs.map((r) => r.id))).toEqual([
      ["new", "mid", "old"],
      ["other"],
    ]);
    expect(options[0]!.track.coordinates[0]).toEqual(S);
  });

  it("keeps the three heaviest lines, shortest first among equals", () => {
    // The longest line, found last, has two runs; the others have one each.
    const runs = [0, 150, 300, 450, 450].map((d) =>
      run(`d${d}`, [S, east(S, d), east(A, d), A]),
    );
    expect(legOptions(runs, S, A).map((o) => o.runs[0]!.id)).toEqual([
      "d450",
      "d0",
      "d150",
    ]);
  });
});

describe("planStitches", () => {
  it("orders the anchors for each shape", () => {
    expect(stitchAnchors(S, [A, B], "loop", null)).toEqual([S, A, B, S]);
    expect(stitchAnchors(S, [A, B], "out-and-back", null)).toEqual([S, A, B]);
    expect(stitchAnchors(S, [A], "point-to-point", B)).toEqual([S, A, B]);
  });

  it("routes only the uncovered legs, through the anchors between", () => {
    const anchors = stitchAnchors(S, [A, B], "loop", null);
    const options = [legOptions([run("r1", [S, A])], S, A), [], []];
    const plans = planStitches(options, anchors, 3500, "loop");
    expect(plans).toHaveLength(1);
    expect(plans[0]!.pieces.map((p) => p.kind)).toEqual(["section", "fill"]);
    const fill = plans[0]!.pieces[1]!;
    if (fill.kind !== "fill") throw new Error("expected a fill");
    expect(haversineMeters(fill.waypoints[0]!, A)).toBeLessThan(1);
    expect(fill.waypoints.slice(1)).toEqual([B, S]);
  });

  it("makes nothing when no leg is covered", () => {
    expect(planStitches([[], []], [S, A, S], 2000, "loop")).toEqual([]);
  });

  it("joins sections that meet within 30 m and fills a wider gap", () => {
    const anchors = [S, A, B, S];
    const options = [
      legOptions([run("r1", [S, A])], S, A),
      legOptions([run("r2", [east(A, 20), B])], A, B),
      legOptions([run("r3", [east(B, 60), S])], B, S),
    ];
    const [plan] = planStitches(options, anchors, 3500, "loop");
    expect(plan!.pieces.map((p) => p.kind)).toEqual([
      "section",
      "section",
      "fill",
      "section",
    ]);
  });

  it("keeps the two combinations closest to the distance, an out-and-back counted twice", () => {
    const options = legOptions(
      [
        run("direct", [S, A]),
        run("wide", [S, east(S, 150), east(A, 150), A]),
        run("wider", [S, east(S, 450), east(A, 450), A]),
      ],
      S,
      A,
    );
    // Way out 1.0, 1.3 or 1.9 km: there and back 2.0, 2.6 or 3.8 km.
    const plans = planStitches([options], [S, A], 2600, "out-and-back");
    expect(plans.map((p) => Math.round(p.estimate_m / 100) / 10)).toEqual([
      2.6, 2.0,
    ]);
  });
});

describe("no retracing", () => {
  it("one via: the way back takes the run's other street", () => {
    const loop = run("r1", [S, A, east(A, 500), east(S, 500), S]);
    const anchors = stitchAnchors(S, [A], "loop", null);
    const options = [legOptions([loop], S, A), legOptions([loop], A, S)];
    const plans = planStitches(options, anchors, 3000, "loop");
    expect(plans).toHaveLength(1);
    const [out, back] = plans[0]!.pieces.map((p) => {
      if (p.kind !== "section") throw new Error("expected a section");
      return p.option.track;
    });
    expect(sameLine(reverseTrack(out!), back!)).toBe(false);
    expect(
      Math.abs(plans[0]!.estimate_m - trackLength(loop.track)),
    ).toBeLessThan(150);
  });

  it("two vias: the last leg takes the east street", () => {
    const loop = run("r1", [S, FAR, east(FAR, 300), east(S, 300), S]);
    const anchors = stitchAnchors(S, [A, FAR], "loop", null);
    const options = [
      legOptions([loop], S, A),
      legOptions([loop], A, FAR),
      legOptions([loop], FAR, S),
    ];
    const [plan] = planStitches(options, anchors, 4600, "loop");
    const last = plan!.pieces.at(-1)!;
    if (last.kind !== "section") throw new Error("expected a section");
    expect(
      nearestOnTrack(last.option.track, east(A, 300)).offset_m,
    ).toBeLessThan(30);
  });

  it("gives no plan when history only retraces one street", () => {
    const outAndBack = run("r1", [S, A, S]);
    const options = [
      legOptions([outAndBack], S, A),
      legOptions([outAndBack], A, S),
    ];
    expect(planStitches(options, [S, A, S], 2000, "loop")).toEqual([]);
  });
});

describe("fills at the ends", () => {
  it("fills from the start anchor to a first section that starts over 30 m away", () => {
    const options = [legOptions([run("r1", [east(S, 60), A])], S, A), []];
    const [plan] = planStitches(options, [S, A, S], 3000, "loop");
    const [first, section] = plan!.pieces;
    expect(plan!.pieces.map((p) => p.kind)).toEqual([
      "fill",
      "section",
      "fill",
    ]);
    if (first?.kind !== "fill" || section?.kind !== "section")
      throw new Error("unexpected pieces");
    expect(first.waypoints[0]).toEqual(S);
    expect(first.waypoints.at(-1)).toEqual(section.option.track.coordinates[0]);
  });

  it("adds no end fill to an out-and-back whose section stops 40 m short of the via", () => {
    const options = [legOptions([run("r1", [S, east(A, 40)])], S, A)];
    const [plan] = planStitches(options, [S, A], 2000, "out-and-back");
    expect(plan!.pieces.map((p) => p.kind)).toEqual(["section"]);
  });
});

describe("stitchedCandidate", () => {
  it("joins sections and fills in order, with the share from runs and the runs named", () => {
    const anchors = [S, A, B, S];
    const options = [
      legOptions([run("r1", [S, A])], S, A),
      [],
      legOptions([run("r3", [B, S], "2026-10-02")], B, S),
    ];
    const [plan] = planStitches(options, anchors, 3500, "loop");
    expect(plan!.pieces.map((p) => p.kind)).toEqual([
      "section",
      "fill",
      "section",
    ]);
    const c = stitchedCandidate(plan!, [line([A, B])], "loop")!;
    expect(c).toMatchObject({
      kind: "stitched",
      name: "From your runs",
      activity_id: null,
      date: null,
      path_share: null,
      shape: "loop",
    });
    expect(passesInOrder(c.track, [A, B])).toBe(true);
    expect(c.history_share!).toBeGreaterThan(0.65);
    expect(c.history_share!).toBeLessThan(0.75);
    expect(c.summary).toBe(
      "From 2 past runs: Run r1 2026-10-01, Run r3 2026-10-02; 1.0 km routed by OpenRouteService",
    );
    expect(stitchedCandidate(plan!, [null], "loop")).toBeNull();
    expect(stitchedCandidate(plan!, [], "loop")).toBeNull();
  });

  it("counts climb per piece, not across the seam between two sections", () => {
    const [first] = legOptions([run("r1", [S, A])], S, A);
    const [second] = legOptions([run("r2", [A, B])], A, B);
    first!.track.altitude = first!.track.distance.map(() => 10);
    second!.track.altitude = second!.track.distance.map(() => 30);
    const [plan] = planStitches(
      [[first!], [second!]],
      [S, A, B],
      2000,
      "point-to-point",
    );
    expect(plan!.pieces.map((p) => p.kind)).toEqual(["section", "section"]);
    expect(stitchedCandidate(plan!, [], "point-to-point")!.climb_m).toBe(0);
  });

  it("runs an out-and-back's way out there and back", () => {
    const [plan] = planStitches(
      [legOptions([run("r1", [S, A])], S, A)],
      [S, A],
      2000,
      "out-and-back",
    );
    const c = stitchedCandidate(plan!, [], "out-and-back")!;
    expect(c.distance_m).toBeCloseTo(2 * haversineMeters(S, A), -1);
    expect(c.track.coordinates.at(-1)).toEqual(S);
    expect(c.history_share).toBeCloseTo(1, 2);
    expect(c.summary).toBe("From 1 past run: Run r1 2026-10-01");
  });

  it("names a corridor section and counts its km as from your runs", () => {
    const corridor = {
      track: line([A, B]),
      runs: [],
      from_m: 0,
      to_m: 0,
      corridor: {
        route_id: "cabcdefghij",
        name: "Glebe foreshore",
        version: 1,
        reversed: false,
      },
    };
    const [plan] = planStitches(
      [
        legOptions([run("r1", [S, A])], S, A),
        [corridor],
        legOptions([run("r3", [B, S], "2026-10-02")], B, S),
      ],
      [S, A, B, S],
      3500,
      "loop",
    );
    const c = stitchedCandidate(plan!, [], "loop")!;
    expect(c.summary).toBe(
      "From 2 past runs: Run r1 2026-10-01, Run r3 2026-10-02; corridor: Glebe foreshore",
    );
    expect(c.history_share).toBeCloseTo(1, 2);
    // A corridor alone: no past run to name.
    const [alone] = planStitches([[corridor]], [A, B], 1000, "point-to-point");
    expect(stitchedCandidate(alone!, [], "point-to-point")!.summary).toBe(
      "From your corridors; corridor: Glebe foreshore",
    );
  });

  it("lists a section per run, corridor and fill, each from 0 m; none for an out-and-back", () => {
    const corridor: LegOption = {
      track: line([A, B]),
      runs: [],
      from_m: 0,
      to_m: 0,
      corridor: {
        route_id: "cabcdefghij",
        name: "Foreshore",
        version: 2,
        reversed: true,
      },
    };
    const [plan] = planStitches(
      [
        legOptions([run("r1", [B, A, S])], S, A),
        [corridor],
        legOptions([run("r3", [B, S])], B, S),
      ],
      [S, A, B, S],
      3500,
      "loop",
    );
    const c = stitchedCandidate(plan!, [], "loop")!;
    expect(c.sections!.map((s) => s.kind)).toEqual(["run", "corridor", "run"]);
    expect(c.sections![0]).toMatchObject({ run: { id: "r1", name: "Run r1" } });
    expect(c.sections![1]).toMatchObject({
      route_id: "cabcdefghij",
      version: 2,
      reversed: true,
      name: "Foreshore",
    });
    for (const s of c.sections!) expect(s.track.distance[0]).toBe(0);
    const fillPlan = planStitches(
      [
        legOptions([run("r1", [S, A])], S, A),
        [],
        legOptions([run("r3", [B, S])], B, S),
      ],
      [S, A, B, S],
      3500,
      "loop",
    )[0]!;
    const withFill = stitchedCandidate(fillPlan, [line([A, B])], "loop")!;
    expect(withFill.sections!.map((s) => s.kind)).toEqual([
      "run",
      "fill",
      "run",
    ]);
    expect(withFill.sections![1]!.track.distance[0]).toBe(0);
    const [out] = planStitches(
      [legOptions([run("r1", [S, A])], S, A)],
      [S, A],
      2000,
      "out-and-back",
    );
    expect(
      stitchedCandidate(out!, [], "out-and-back")!.sections,
    ).toBeUndefined();
  });

  it("needs no fill between two corridors that share an end", () => {
    const corridor = (name: string, points: LatLng[]) => ({
      track: line(points),
      runs: [],
      from_m: 0,
      to_m: 0,
      corridor: { route_id: `c-${name}`, name, version: 1, reversed: false },
    });
    const [plan] = planStitches(
      [[corridor("First", [S, A])], [], [corridor("Second", [A, B])]],
      [S, A, A, B],
      2000,
      "point-to-point",
    );
    expect(plan!.pieces.map((p) => p.kind)).toEqual(["section", "section"]);
    expect(stitchedCandidate(plan!, [], "point-to-point")!.summary).toBe(
      "From your corridors; corridors: First, Second",
    );
  });

  it("doubles the routed km of an out-and-back in the summary", () => {
    const options = [legOptions([run("r1", [S, A])], S, A), []];
    const [plan] = planStitches(options, [S, A, B], 4000, "out-and-back");
    const c = stitchedCandidate(plan!, [line([A, B])], "out-and-back")!;
    expect(c.summary).toBe(
      "From 1 past run: Run r1 2026-10-01; 2.0 km routed by OpenRouteService",
    );
  });
});

describe("outAndBacksAlong", () => {
  // About 1 km north, 1 km east, 1 km south and back west: a 4 km loop.
  const loop = run("loop", [S, A, B, east(S, 1000), S]);

  it("turns each way round a loop at half the target and comes back", () => {
    const routes = outAndBacksAlong([loop], 2000);
    expect(routes).toHaveLength(2);
    for (const r of routes) {
      expect(r).toMatchObject({
        kind: "stitched",
        shape: "out-and-back",
        history_share: 1,
      });
      expect(Math.abs(r.distance_m - 2000)).toBeLessThan(5);
      expect(haversineMeters(r.track.coordinates.at(-1)!, S)).toBeLessThan(1);
    }
    // One goes north first, the other east.
    expect(haversineMeters(routes[0]!.track.coordinates[50]!, A)).toBeLessThan(
      haversineMeters(routes[1]!.track.coordinates[50]!, A),
    );
    expect(routes[1]!.summary).toContain("the other way");
  });

  it("runs a one-way run only from its start and skips a run too short", () => {
    const oneWay = run("out", [S, FAR]);
    const short = run("short", [S, east(S, 300), S]);
    const routes = outAndBacksAlong([oneWay, short], 3000);
    expect(routes.map((r) => r.summary)).toEqual([
      'Out and back on your run "Run out" 2026-10-01, turning at 1.5 km',
    ]);
  });

  it("uses the whole of a run exactly half the target long", () => {
    const oneWay = run("out", [S, FAR]);
    const [route] = outAndBacksAlong([oneWay], 2 * oneWay.distance_m);
    expect(route?.distance_m).toBe(Math.round(2 * oneWay.distance_m));
  });
});

describe("loopsJoined", () => {
  // Two 4 km loops from S, one north-east and one south-west: no line shared.
  const north = run("n", [S, A, B, east(S, 1000), S]);
  const south: LatLng = [-33.889, 151.18];
  const southWest = run("sw", [
    S,
    south,
    east(south, -1000),
    east(S, -1000),
    S,
  ]);

  it("joins two loops that share no line, as two run sections", () => {
    const [two] = loopsJoined([north, southWest], 8000, 400);
    expect(two).toMatchObject({
      kind: "stitched",
      name: "Two past loops",
      shape: "loop",
      summary: 'Your loops "Run n" 2026-10-01, then "Run sw" 2026-10-01',
    });
    expect(Math.abs(two!.distance_m - 8000)).toBeLessThan(400);
    expect(two!.history_share).toBeCloseTo(1, 2);
    expect(two!.sections?.map((x) => x.kind)).toEqual(["run", "run"]);
  });

  it("adds up the climb of both loops", () => {
    const climbing = (r: RunStart, m: number): RunStart => ({
      ...r,
      track: {
        ...r.track,
        altitude: r.track.altitude.map((_, i) => (i < 10 ? 10 : 10 + m)),
      },
    });
    const [two] = loopsJoined(
      [climbing(north, 30), climbing(southWest, 20)],
      8000,
      400,
    );
    expect(two?.climb_m).toBe(50);
  });

  it("does not pair a loop with one running the same line", () => {
    // 3 km: S north to A, as the north loop goes, then back another way.
    const alike = run("alike", [S, A, east(A, 500), east(S, 500), S]);
    const routes = loopsJoined([north, alike], 7000, 400);
    expect(routes.some((r) => r.name === "Two past loops")).toBe(false);
  });

  it("adds an out-and-back along another run for the rest", () => {
    const out = run("o", [S, [-33.907, 151.18]]);
    const [route] = loopsJoined([north, out], 6000, 300);
    expect(route).toMatchObject({ name: "Past loop and out-and-back" });
    expect(route!.summary).toBe(
      'Your loop "Run n" 2026-10-01, then out and back on your run "Run o" 2026-10-01, turning at 1.0 km',
    );
    expect(Math.abs(route!.distance_m - 6000)).toBeLessThan(50);
  });
});
