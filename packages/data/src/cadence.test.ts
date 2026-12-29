import { describe, expect, it } from "vitest";
import {
  cadencePaceRegression,
  cadencePaceZoneText,
  cadenceSlopeText,
  computeZoneStats,
  linearRegression,
} from "./cadence";

const run = (averagePace: number | null, averageCadence: number) => ({
  averagePace,
  averageCadence,
});

describe("computeZoneStats", () => {
  it("buckets runs by pace zone with mean/min/max per zone", () => {
    const stats = computeZoneStats([
      run(3.8, 185), // Threshold (<4)
      run(4.2, 180), // Tempo (4–4.5)
      run(4.4, 176), // Tempo
      run(6.0, 165), // Easy (slower than 5.5)
      run(6.0, 0), // dropout, excluded
    ]);

    const byLabel = new Map(stats.map((s) => [s.zone.label, s]));
    expect(byLabel.get("Threshold")?.count).toBe(1);
    expect(byLabel.get("Tempo")?.mean).toBe(178);
    expect(byLabel.get("Tempo")?.min).toBe(176);
    expect(byLabel.get("Tempo")?.max).toBe(180);
    expect(byLabel.get("Easy")?.count).toBe(1);
    expect(byLabel.get("Moderate")?.count).toBe(0);
  });

  it("excludes a run with no recorded pace instead of coercing null into a zone", () => {
    const stats = computeZoneStats([run(4.2, 180), run(null, 175)]);

    const byLabel = new Map(stats.map((s) => [s.zone.label, s]));
    expect(byLabel.get("Tempo")?.count).toBe(1);
    expect(stats.reduce((sum, s) => sum + s.count, 0)).toBe(1);
  });
});

describe("computeZoneStats with the athlete's zones", () => {
  const zones = [
    { label: "Zone 1", minPace: 6, maxPace: null },
    { label: "Zone 2", minPace: 5, maxPace: 6 },
    { label: "Zone 3", minPace: null, maxPace: 5 },
  ];

  it("gives one stat per zone, in the zones' order", () => {
    const stats = computeZoneStats([run(7, 160), run(5.5, 170)], zones);
    expect(stats.map((s) => [s.zone.label, s.count])).toEqual([
      ["Zone 1", 1],
      ["Zone 2", 1],
      ["Zone 3", 0],
    ]);
  });

  it("counts a pace on a limit in the zone whose fast limit it is", () => {
    const stats = computeZoneStats([run(5, 175), run(6, 165)], zones);
    expect(stats.map((s) => s.count)).toEqual([1, 1, 0]);
    expect(stats[1]?.mean).toBe(175);
  });

  it("puts any pace in an open zone, however fast or slow", () => {
    const stats = computeZoneStats([run(2.5, 190), run(25, 150)], zones);
    expect(stats.map((s) => s.count)).toEqual([1, 0, 1]);
  });
});

describe("linearRegression", () => {
  it("fits a perfect line exactly", () => {
    const fit = linearRegression([
      { x: 1, y: 3 },
      { x: 2, y: 5 },
      { x: 3, y: 7 },
    ]);

    expect(fit?.slope).toBeCloseTo(2);
    expect(fit?.intercept).toBeCloseTo(1);
  });

  it("returns null for degenerate inputs", () => {
    expect(linearRegression([{ x: 1, y: 1 }])).toBeNull();
    // All x equal → zero denominator.
    expect(
      linearRegression([
        { x: 2, y: 1 },
        { x: 2, y: 9 },
      ]),
    ).toBeNull();
  });
});

describe("cadencePaceRegression", () => {
  it("fits cadence against pace over the runs that have both", () => {
    const fit = cadencePaceRegression([
      run(4, 180),
      run(5, 170),
      run(6, 160),
      run(null, 150),
      run(5.5, 0),
    ]);
    expect(fit?.slope).toBeCloseTo(-10);
    expect(fit?.runs).toBe(3);
  });

  it("is null with fewer than two such runs", () => {
    expect(cadencePaceRegression([run(5, 170), run(null, 165)])).toBeNull();
  });
});

describe("cadencePaceZoneText", () => {
  it("writes the slow limit first, and an open end in words", () => {
    const zone = (minPace: number | null, maxPace: number | null) =>
      cadencePaceZoneText({ label: "Z", minPace, maxPace });
    expect(zone(5.1333, 5.5167)).toBe("5:31-5:08 /km");
    expect(zone(null, 4.3333)).toBe("faster than 4:20 /km");
    expect(zone(6.2333, null)).toBe("slower than 6:14 /km");
    expect(zone(null, null)).toBe("any pace");
  });
});

describe("cadenceSlopeText", () => {
  it("turns the slope to what a faster pace does", () => {
    expect(cadenceSlopeText(-4.24)).toBe(
      "cadence rises 4.2 spm for each 1:00 /km faster",
    );
    expect(cadenceSlopeText(2)).toBe(
      "cadence falls 2 spm for each 1:00 /km faster",
    );
    expect(cadenceSlopeText(0.9)).toBe("cadence hardly changes with pace");
  });
});
