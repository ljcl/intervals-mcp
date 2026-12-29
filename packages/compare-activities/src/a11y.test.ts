import { describe, expect, it } from "vitest";
import {
  buildCompareA11yDescription,
  buildCompareA11yTitle,
  describeKmRow,
} from "./a11y";
import { runSides } from "./runSides";
import { type AlignedPoint, type KmRow } from "./types";

const data: AlignedPoint[] = [
  { x: 0, aHeartrate: 120, bHeartrate: 130, aPace: 5.5, bPace: 5.2 },
  { x: 500, aHeartrate: 150, bHeartrate: 165, aPace: 5.0, bPace: 4.8 },
  { x: 1000, aHeartrate: 160, bHeartrate: 172, aPace: 5.25, bPace: 5.0 },
];

describe("buildCompareA11yTitle", () => {
  it("names both activities", () => {
    expect(buildCompareA11yTitle("Steady", "Race")).toBe(
      'Comparison chart of "Steady" and "Race"',
    );
  });
});

describe("buildCompareA11yDescription", () => {
  const base = {
    nameA: "Steady",
    nameB: "Race",
    category: "run" as const,
    cadenceUnit: "spm" as const,
    data,
    hidden: { a: false, b: false },
  };

  it("describes the metric, distance extent, and both ranges", () => {
    const text = buildCompareA11yDescription({
      ...base,
      metric: "heartrate",
      axis: "distance",
    });
    expect(text).toContain("Overlay of heart rate over 1.0 km, by distance.");
    expect(text).toContain('"Steady" ranges from 120 to 160 bpm.');
    expect(text).toContain('"Race" ranges from 130 to 172 bpm.');
  });

  it("narrates the time axis and formatted pace", () => {
    const text = buildCompareA11yDescription({
      ...base,
      metric: "pace",
      axis: "time",
    });
    expect(text).toContain("Overlay of pace over 16:40, by time.");
    expect(text).toContain('"Steady" ranges from 5:00 to 5:30 min/km.');
  });

  it("narrates swim pace per 100 m", () => {
    const text = buildCompareA11yDescription({
      ...base,
      category: "swim",
      cadenceUnit: "/min" as const,
      data: [
        { x: 0, aPace: 1.5, bPace: 1.75 },
        { x: 100, aPace: 1.75, bPace: 2 },
      ],
      metric: "pace",
      axis: "time",
    });
    expect(text).toContain("Overlay of pace over 01:40, by time.");
    expect(text).toContain('"Steady" ranges from 1:30 to 1:45 per 100 m.');
  });

  it("calls pace speed in km/h for mixed pairs", () => {
    const text = buildCompareA11yDescription({
      ...base,
      category: "other",
      cadenceUnit: "/min" as const,
      metric: "pace",
      axis: "time",
    });
    expect(text).toContain("Overlay of speed");
    expect(text).toContain("km/h");
  });

  it("narrates cadence in the pair's unit", () => {
    const cadence: AlignedPoint[] = [
      { x: 0, aCadence: 20, bCadence: 22 },
      { x: 100, aCadence: 24, bCadence: 26 },
    ];
    const swims = buildCompareA11yDescription({
      ...base,
      category: "swim",
      cadenceUnit: "strokes/min",
      data: cadence,
      metric: "cadence",
      axis: "time",
    });
    expect(swims).toContain('"Steady" ranges from 20 to 24 strokes/min.');
    expect(swims).not.toContain("rpm");
  });

  it("notes a hidden line instead of its range", () => {
    const text = buildCompareA11yDescription({
      ...base,
      metric: "heartrate",
      axis: "distance",
      hidden: { a: true, b: false },
    });
    expect(text).toContain('"Steady" is hidden.');
    expect(text).toContain('"Race" ranges from 130 to 172 bpm.');
  });

  it("degrades to the metric alone on empty data", () => {
    const text = buildCompareA11yDescription({
      ...base,
      data: [],
      metric: "heartrate",
      axis: "distance",
    });
    expect(text).toBe("Overlay of heart rate.");
  });
});

describe("describeKmRow", () => {
  const sides = runSides(
    { name: "A", type: "Run" },
    { name: "B", type: "Run" },
    2026,
  );
  const row: KmRow = {
    km: 3,
    pace_1_min_per_km: "5:32",
    pace_2_min_per_km: "5:14",
    pace_delta_sec_per_km: -18,
    hr_1: 161,
    hr_2: 170,
    hr_delta_bpm: 9,
    efficiency_delta_pct: 0.2,
  };

  it("says which run was faster and whose heart rate was higher", () => {
    expect(describeKmRow(row, sides)).toBe(
      "Km 3: run 2 is 18 seconds per km faster, 5:14 against 5:32. Heart rate 9 bpm higher, 170 against 161.",
    );
    expect(
      describeKmRow(
        { ...row, pace_delta_sec_per_km: 7, hr_delta_bpm: -4 },
        sides,
      ),
    ).toMatch(/7 seconds per km slower.*4 bpm lower/);
  });

  it("says that a level km is level, and that a value is missing", () => {
    expect(
      describeKmRow(
        { ...row, pace_delta_sec_per_km: 0, hr_delta_bpm: 0 },
        sides,
      ),
    ).toMatch(/run 2 is at the same pace.*Heart rate the same/);
    expect(
      describeKmRow(
        {
          ...row,
          pace_2_min_per_km: null,
          pace_delta_sec_per_km: null,
          hr_1: null,
          hr_delta_bpm: null,
        },
        sides,
      ),
    ).toBe("Km 3: no pace in both. No heart rate in both.");
  });
});
