import { describe, expect, it } from "vitest";
import {
  corridorHint,
  corridorKey,
  corridorPasses,
  coveringRuns,
  directionCombos,
  followsCorridor,
  foundStretches,
  knownStretches,
  linesOverlap,
  MAX_THROUGH,
  matchCorridor,
  runsThrough,
} from "./corridors";
import {
  cumulativeDistances,
  type LatLng,
  type RouteTrack,
} from "./mapAnchors";
import { concatTracks, reverseTrack } from "./routeGeometry";
import { lineFollowers } from "./routeScore";
import { type RunStart } from "./startClusters";

const LAT = -33.87;
const LNG = 151.18;
/** Degrees of longitude per metre at LAT. */
const DLNG = 1 / (111_320 * Math.cos((LAT * Math.PI) / 180));
const DLAT = 1 / 110_540;

/** A line east from (LAT + north_m, LNG + from_m), every 5 m. */
function line(from_m: number, to_m: number, north_m = 0): RouteTrack {
  const coordinates: LatLng[] = [];
  for (let m = from_m; m <= to_m; m += 5)
    coordinates.push([LAT + north_m * DLAT, LNG + m * DLNG]);
  return {
    coordinates,
    distance: cumulativeDistances(coordinates),
    altitude: coordinates.map(() => null),
  };
}

function run(
  id: string,
  track: RouteTrack,
  date = `2026-10-${id.padStart(2, "0")}`,
): RunStart {
  return {
    id,
    date,
    name: `Run ${id}`,
    distance_m: track.distance.at(-1)!,
    climb_m: null,
    track,
  };
}

describe("corridor names", () => {
  const corridors = [{ name: "Glebe Foreshore" }, { name: "Bay Run" }];
  it("matches the same words in any case and spacing", () => {
    expect(corridorKey("glebe  Foreshore")).toBe(
      corridorKey("Glebe Foreshore"),
    );
    expect(matchCorridor("glebe foreshore", corridors)?.name).toBe(
      "Glebe Foreshore",
    );
  });
  it("needs every word", () => {
    expect(matchCorridor("Glebe", corridors)).toBeNull();
    expect(corridorHint("Glebe", corridors)?.name).toBe("Glebe Foreshore");
    expect(corridorHint("Glebe Point", corridors)).toBeNull();
  });
  it("never matches lat,lng", () => {
    expect(
      matchCorridor("-33.87,151.18", [{ name: "-33.87,151.18" }]),
    ).toBeNull();
  });
});

describe("knownStretches", () => {
  const known = (n: number) => Array<boolean>(n).fill(true);
  const unknown = (n: number) => Array<boolean>(n).fill(false);
  it("bridges a gap of 3 samples and splits at 4", () => {
    expect(
      knownStretches([...known(120), ...unknown(3), ...known(120)]),
    ).toEqual([[0, 2420]]);
    expect(
      knownStretches([...known(120), ...unknown(4), ...known(120)]),
    ).toEqual([
      [0, 1190],
      [1240, 2430],
    ]);
  });
  it("drops a stretch under 1 km", () => {
    expect(knownStretches([...known(90), ...unknown(10)])).toEqual([]);
  });
});

describe("foundStretches", () => {
  const near: LatLng = [LAT, LNG];
  const three = [
    run("3", line(0, 2000, 3)),
    run("2", line(0, 2000, -3)),
    run("1", line(0, 2000)),
  ];
  it("finds a line run 3 times, once, from the newest run", () => {
    const found = foundStretches(three, [], near);
    expect(found).toHaveLength(1);
    expect(found[0]!.activity_id).toBe("3");
    expect(found[0]!.length_m).toBeGreaterThan(1900);
    expect(found[0]!.runs).toBe(3);
  });
  it("needs 3 runs", () => {
    expect(foundStretches(three.slice(0, 2), [], near)).toEqual([]);
  });
  it("drops a stretch on a saved corridor, either way", () => {
    expect(foundStretches(three, [reverseTrack(line(0, 2000))], near)).toEqual(
      [],
    );
  });
  it("cuts a stretch where it runs a saved corridor", () => {
    const long = ["3", "2", "1"].map((id) => run(id, line(0, 4000)));
    const found = foundStretches(long, [line(1500, 2000)], near);
    expect(found.map((f) => [f.from_km, f.to_km])).toEqual([
      [2.01, 3.99],
      [0, 1.47],
    ]);
  });
  it("puts the line run most often first, then the longest", () => {
    const runs = [
      ...["7", "6", "5"].map((id) => run(id, line(0, 3000, 500))),
      ...["4", "3", "2", "1"].map((id) => run(id, line(0, 1500))),
    ];
    expect(
      foundStretches(runs, [], near).map((f) => [f.runs, f.length_m]),
    ).toEqual([
      [4, 1490],
      [3, 2990],
    ]);
  });
  it("drops a closed loop", () => {
    // East 600 m, then back west 60 m north of it: its ends 60 m apart.
    const loop = concatTracks([line(0, 600), reverseTrack(line(0, 600, 60))]);
    const runs = ["3", "2", "1"].map((id) => run(id, loop));
    expect(foundStretches(runs, [], near)).toEqual([]);
  });
  it("drops stretches far from near", () => {
    expect(foundStretches(three, [], [LAT + 0.1, LNG])).toEqual([]);
  });
});

describe("coveringRuns", () => {
  it("counts a reversed run, not a line 30 m away", () => {
    const corridor = line(0, 1000);
    const followers = lineFollowers([
      reverseTrack(line(0, 1000, 2)),
      line(0, 1000, 30),
      line(0, 1000),
    ]);
    expect(coveringRuns(corridor, followers).sort()).toEqual([0, 2]);
  });
});

describe("directionCombos", () => {
  // A corridor east from 1 km to 2 km; point-to-point runs between 0 and 3 km.
  const corridor = { track: line(1000, 2000), one_way: false };
  const west: LatLng = [LAT, LNG];
  const east: LatLng = [LAT, LNG + 3000 * DLNG];
  it("enters at the nearer end first", () => {
    // Stored: 1,000 + 1,000 m of joins; reversed: 2,000 + 2,000 m.
    expect(directionCombos(west, [corridor], east)[0]).toEqual([false]);
    expect(directionCombos(east, [corridor], west)[0]).toEqual([true]);
  });
  it("keeps a one-way corridor stored, as the only combination", () => {
    expect(
      directionCombos(east, [{ ...corridor, one_way: true }], west),
    ).toEqual([[false]]);
  });
  it("returns both ways of a two-way corridor, stored first on a tie", () => {
    // A loop with one corridor: both ways add the same two joins.
    expect(directionCombos(west, [corridor], west)).toEqual([[false], [true]]);
  });
  it("leaves points alone", () => {
    expect(directionCombos(west, [east, corridor], west)[0]).toEqual([
      false,
      true,
    ]);
  });
  it("caps at max", () => {
    expect(directionCombos(west, [corridor], east, 1)).toEqual([[false]]);
  });
  it("returns the cheapest 4 of 3 corridors, by cost", () => {
    // Reversing a corridor adds twice its length: 600, 1,000 or 1,400 m, and the first two together 1,600 m.
    const items = [
      { track: line(1000, 1300), one_way: false },
      { track: line(2000, 2500), one_way: false },
      { track: line(3000, 3700), one_way: false },
    ];
    expect(directionCombos(west, items, [LAT, LNG + 4000 * DLNG])).toEqual([
      [false, false, false],
      [true, false, false],
      [false, true, false],
      [false, false, true],
    ]);
  });
});

describe("followsCorridor", () => {
  const corridor = line(500, 1500);
  const leg = {
    track: corridor,
    entry: corridor.coordinates[0]!,
    exit: corridor.coordinates.at(-1)!,
  };
  it("is true along the corridor", () => {
    expect(followsCorridor(line(0, 2000, 4), leg)).toBe(true);
  });
  it("is false when the run leaves it midway", () => {
    const off = line(0, 1000);
    const detour: LatLng[] = [
      ...off.coordinates,
      ...line(1000, 1500, 200).coordinates,
      [LAT, LNG + 1500 * DLNG],
    ];
    const track = {
      coordinates: detour,
      distance: cumulativeDistances(detour),
      altitude: detour.map(() => null),
    };
    expect(followsCorridor(track, leg)).toBe(false);
  });
});

describe("corridorPasses", () => {
  const corridor = line(500, 1500);
  const track = (...legs: RouteTrack[]) => {
    const coordinates = legs.flatMap((l) => l.coordinates);
    return {
      coordinates,
      distance: cumulativeDistances(coordinates),
      altitude: coordinates.map(() => null),
    };
  };
  const back = (from_m: number, to_m: number) =>
    reverseTrack(line(from_m, to_m));
  const found = (t: RouteTrack, l = corridor) =>
    corridorPasses(t, l).map((p) => [
      Math.round(p.from_m / 10) * 10,
      Math.round(p.to_m / 10) * 10,
      p.reversed,
    ]);

  it("gives every lap and both ways of a there-and-back, in order", () => {
    // Turns 40 m past the end, still within reach of it.
    expect(
      found(track(line(0, 1540), back(300, 1535), line(305, 2000))),
    ).toEqual([
      [500, 1500, false],
      [1580, 2580, true],
      [2980, 3980, false],
    ]);
  });

  it("gives one pass each way when the turn is at the end itself", () => {
    expect(found(track(line(0, 1500), back(0, 1495)))).toEqual([
      [500, 1500, false],
      [1500, 2500, true],
    ]);
  });

  it("skips a run that covers part of it, or leaves it for a side trip", () => {
    expect(found(line(0, 1200))).toEqual([]);
    expect(found(line(700, 2000))).toEqual([]);
    const north = (from_m: number, to_m: number, step: number): RouteTrack => {
      const coordinates: LatLng[] = [];
      for (let m = from_m; m !== to_m; m += step)
        coordinates.push([LAT + m * DLAT, LNG + 1000 * DLNG]);
      return { coordinates, distance: [], altitude: [] };
    };
    // 45 m up a side street and back: within sameLine's 10% of length, past its 30 m.
    const side = (reach: number) =>
      track(
        line(0, 1000),
        north(5, reach, 5),
        north(reach, 0, -5),
        line(1005, 2000),
      );
    expect(found(side(50))).toHaveLength(1);
    expect(
      found(track(line(0, 1000), line(1000, 1090, 45), line(1095, 2000))),
    ).toEqual([]);
  });

  it("measures how far inside a pass starts and stops", () => {
    const [pass] = corridorPasses(line(560, 1470), corridor);
    expect(pass?.late_m).toBeCloseTo(60, 0);
    expect(pass?.short_m).toBeCloseTo(30, 0);
  });

  it("tells the laps of a loop from the same loop run backwards", () => {
    const loop = (laps: number, sign: 1 | -1): RouteTrack => {
      const coordinates: LatLng[] = [];
      for (let i = 0; i <= 80 * laps; i++) {
        const a = (sign * i * 2 * Math.PI) / 80;
        coordinates.push([
          LAT + 100 * Math.sin(a) * DLAT,
          LNG + 100 * Math.cos(a) * DLNG,
        ]);
      }
      return track({ coordinates, distance: [], altitude: [] });
    };
    const lap = loop(1, 1);
    expect(corridorPasses(loop(3, 1), lap).map((p) => p.reversed)).toEqual([
      false,
      false,
      false,
    ]);
    expect(corridorPasses(loop(2, -1), lap).map((p) => p.reversed)).toEqual([
      true,
      true,
    ]);
  });

  it("counts a line that is the same both ways once", () => {
    const outAndBack = track(line(500, 1000), back(500, 995));
    expect(found(track(line(0, 1000), back(0, 995)), outAndBack)).toEqual([
      [500, 1500, false],
    ]);
  });
});

describe("runsThrough", () => {
  const at = (m: number): LatLng => [LAT, LNG + m * DLNG];
  const track = line(0, 2000);
  const runs = [
    run("1", track),
    run("3", track),
    run("2", reverseTrack(track)),
  ];

  it("gives the first pass of one place, newest first", () => {
    const out = runsThrough(runs, [at(500)]);
    expect(out.map((r) => r.activity_id)).toEqual(["3", "2", "1"]);
    expect(out[0]).toMatchObject({ from_km: 0.5, to_km: null });
    expect(out[1]!.from_km).toBeCloseTo(1.5, 1);
  });

  it("gives the part between two places, from_km above to_km the other way", () => {
    const out = runsThrough(runs, [at(500), at(1500)]);
    expect(out[0]).toMatchObject({
      activity_id: "3",
      from_km: 0.5,
      to_km: 1.5,
    });
    const back = out.find((r) => r.activity_id === "2")!;
    expect(back.from_km).toBeGreaterThan(back.to_km!);
  });

  it("skips runs that miss a place and stops at MAX_THROUGH", () => {
    expect(runsThrough(runs, [at(500), [LAT + 0.5, LNG]])).toEqual([]);
    const many = Array.from({ length: 15 }, (_, i) =>
      run(String(i + 1), track),
    );
    expect(runsThrough(many, [at(500)])).toHaveLength(MAX_THROUGH);
  });
});

describe("linesOverlap", () => {
  it("counts a short line inside a long one, either way round", () => {
    const stretch = line(0, 3000);
    const corridor = line(1000, 1900);
    expect(linesOverlap(stretch, corridor)).toBe(true);
    expect(linesOverlap(corridor, stretch)).toBe(true);
  });
  it("ignores a small share and a parallel line", () => {
    expect(linesOverlap(line(0, 3000), line(2700, 6000))).toBe(false);
    expect(linesOverlap(line(0, 3000), line(0, 3000, 200))).toBe(false);
  });
});
