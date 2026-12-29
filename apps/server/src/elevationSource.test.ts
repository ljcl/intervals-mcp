import { describe, expect, it } from "vitest";
import {
  activityGainSource,
  climbGainSensitivity,
  correctedGapWarning,
  decouplingSensitivity,
  ELEVATION_SENSITIVITY,
  elevationChoice,
  elevationGainLines,
  elevationLines,
  elevationSourcePhrase,
  gapDeltaSensitivity,
  mixedElevationNote,
  recordedGainFor,
  resolveBothElevations,
  resolveElevation,
  streamGainM,
} from "./elevationSource";

const altitude = [10, 11, 12];
const fixed = [20, 22, 24];

describe("resolveElevation", () => {
  it("uses the corrected stream when correction is on and the stream exists", () => {
    const result = resolveElevation(
      { use_elevation_correction: true },
      { altitude, fixed_altitude: fixed },
    );
    expect(result).toEqual({
      altitude: fixed,
      source: "corrected",
      note: null,
      apart: null,
    });
  });

  it("uses the recorded stream, with no note, when the caller asks for it", () => {
    const result = resolveElevation(
      { use_elevation_correction: true },
      { altitude, fixed_altitude: fixed },
      "barometric",
    );
    expect(result).toEqual({
      altitude,
      source: "barometric",
      note: null,
      apart: null,
    });
  });

  it("falls back with a note when correction is off, even with a corrected stream", () => {
    const result = resolveElevation(
      { use_elevation_correction: false },
      { altitude, fixed_altitude: fixed },
    );
    expect(result.altitude).toBe(altitude);
    expect(result.source).toBe("barometric");
    expect(result.note).toContain("correction is off");
  });

  it("treats a missing correction flag as off", () => {
    const result = resolveElevation({}, { altitude, fixed_altitude: fixed });
    expect(result.source).toBe("barometric");
    expect(result.note).toContain("correction is off");
  });

  it.each([
    ["missing", undefined],
    ["all null", [null, null, null]],
  ])("falls back with a note when the corrected stream is %s", (_, stream) => {
    const result = resolveElevation(
      { use_elevation_correction: true },
      { altitude, fixed_altitude: stream },
    );
    expect(result.altitude).toBe(altitude);
    expect(result.source).toBe("barometric");
    expect(result.note).toContain("no corrected altitude stream");
  });

  it("reports no source and no note without any altitude", () => {
    expect(resolveElevation({ use_elevation_correction: false }, {})).toEqual({
      altitude: undefined,
      source: null,
      note: null,
      apart: null,
    });
  });
});

/** Up and down `heightM` every km, on 1 m samples. */
const hills = (heightM: number, km = 6) =>
  Array.from({ length: km * 1000 + 1 }, (_, m) => {
    const at = m % 1000;
    return 20 + (heightM * (at < 500 ? at : 1000 - at)) / 500;
  });

describe("resolveElevation on auto (#682)", () => {
  const on = { use_elevation_correction: true };
  const { autoGainRatio, autoGainMinM } = ELEVATION_SENSITIVITY;

  it("reads the recorded altitude, with both gains, when the corrected one climbs far more", () => {
    const streams = { altitude: hills(5), fixed_altitude: hills(20) };
    const result = resolveElevation(on, streams);
    expect(result.altitude).toBe(streams.altitude);
    expect(result.source).toBe("barometric");
    expect(result.apart).toEqual({ corrected: 120, recorded: 30 });
    expect(result.note).toBe(
      "The corrected elevation climbs 120 m and the recorded altitude 30 m, too far apart to trust the correction, so this uses the recorded altitude stream.",
    );
  });

  it("does the same when the recorded altitude climbs far more", () => {
    const streams = { altitude: hills(20), fixed_altitude: hills(5) };
    expect(resolveElevation(on, streams).source).toBe("barometric");
  });

  it("keeps the corrected stream when a caller names it", () => {
    const streams = { altitude: hills(5), fixed_altitude: hills(20) };
    expect(resolveElevation(on, streams, "corrected")).toEqual({
      altitude: streams.fixed_altitude,
      source: "corrected",
      note: null,
      apart: null,
    });
  });

  it("needs both the ratio and the metres", () => {
    // 6 climbs of 20 m each are 120 m.
    const atRatio = { altitude: hills(20), fixed_altitude: hills(30) };
    expect(streamGainM(atRatio.fixed_altitude)).toBe(120 * autoGainRatio);
    expect(resolveElevation(on, atRatio).source).toBe("corrected");
    const past = { altitude: hills(20), fixed_altitude: hills(31) };
    expect(resolveElevation(on, past).source).toBe("barometric");
    // One climb: 4 m against autoGainMinM more, then a metre less.
    const few = (extra: number) => ({
      altitude: hills(4, 1),
      fixed_altitude: hills(4 + extra, 1),
    });
    expect(resolveElevation(on, few(autoGainMinM)).source).toBe("barometric");
    expect(resolveElevation(on, few(autoGainMinM - 1)).source).toBe(
      "corrected",
    );
  });

  it.each([
    ["frozen", hills(0)],
    [
      "stuck on one value from a tenth on",
      hills(5).map((v, i, all) => (i < 600 ? v : all[600]!)),
    ],
    ["missing for over a tenth", hills(5).map((v, i) => (i < 700 ? null : v))],
    ["absent", undefined],
  ])("keeps the corrected stream when the recorded one is %s", (_, stream) => {
    const streams = { altitude: stream, fixed_altitude: hills(20) };
    expect(resolveElevation(on, streams).source).toBe("corrected");
  });

  describe("one false climb that the gains hide (#692)", () => {
    const { autoStepMinM, autoStepWindowM } = ELEVATION_SENSITIVITY;
    const base = hills(20);
    const distance = base.map((_, m) => m);
    /** `base` too low by `metres` at the start, right again from `overM` on. */
    const lowStart = (metres: number, overM: number) =>
      base.map((v, m) => v - metres * Math.max(0, 1 - m / overM));
    const source = (streams: Parameters<typeof resolveElevation>[1]) =>
      resolveElevation(on, { distance, altitude: base, ...streams }).source;

    it("reads the recorded altitude and names the stretch", () => {
      const result = resolveElevation(on, {
        distance,
        altitude: base,
        fixed_altitude: lowStart(40, 200),
      });
      expect(result.source).toBe("barometric");
      expect(result.apart).toMatchObject({ corrected: 160, recorded: 120 });
      expect(result.note).toBe(
        "The corrected elevation changes by +48 m from km 0.0 to 0.2 and the recorded altitude by +8 m, too far apart to trust the correction, so this uses the recorded altitude stream.",
      );
    });

    it("starts at the limit", () => {
      expect(source({ fixed_altitude: lowStart(autoStepMinM, 200) })).toBe(
        "barometric",
      );
      expect(source({ fixed_altitude: lowStart(autoStepMinM - 1, 200) })).toBe(
        "corrected",
      );
    });

    it("sees a false drop too", () => {
      expect(source({ fixed_altitude: lowStart(-60, 200) })).toBe("barometric");
    });

    it("ignores slow drift of the recorded altitude", () => {
      const drift = base.map((v, m) => v + (50 * m) / base.length);
      expect(source({ altitude: drift, fixed_altitude: base })).toBe(
        "corrected",
      );
      expect(autoStepWindowM).toBeLessThan(base.length / 10);
    });

    it("reads the recorded altitude on a bridge, where the corrected one is level", () => {
      expect(
        source({ altitude: lowStart(-40, 200), fixed_altitude: base }),
      ).toBe("barometric");
    });

    it.each([
      ["one wrong sample", base, base.map((v, m) => (m === 3300 ? v + 35 : v))],
      [
        "a short stuck stretch",
        hills(80),
        hills(80).map((v, m, all) => (m > 2000 && m < 2400 ? all[2000]! : v)),
      ],
    ])(
      "keeps the corrected stream over %s of the sensor",
      (_, fixed_altitude, altitude) => {
        expect(source({ altitude, fixed_altitude })).toBe("corrected");
      },
    );

    it("skips missing samples, and needs a distance", () => {
      const fixed_altitude = lowStart(40, 200);
      const gaps = base.map((v, m) => (m % 50 === 1 ? null : v));
      expect(source({ altitude: gaps, fixed_altitude })).toBe("barometric");
      expect(source({ distance: undefined, fixed_altitude })).toBe("corrected");
    });

    it("keeps the corrected stream when a caller names it", () => {
      const streams = {
        distance,
        altitude: base,
        fixed_altitude: lowStart(40, 200),
      };
      expect(resolveElevation(on, streams, "corrected").source).toBe(
        "corrected",
      );
      expect(correctedGapWarning(on, streams)).toContain(
        "That changes by +48 m from km 0.0 to 0.2",
      );
    });
  });

  it("warns about intervals.icu's own GAP on the same runs only", () => {
    const apart = { altitude: hills(5), fixed_altitude: hills(20) };
    expect(correctedGapWarning(on, apart)).toContain(
      "climbs 120 m and the recorded altitude 30 m, too far apart to trust this GAP",
    );
    expect(
      correctedGapWarning(on, { ...apart, altitude: hills(20) }),
    ).toBeNull();
    expect(correctedGapWarning({}, apart)).toBeNull();
    expect(correctedGapWarning(on, { altitude: hills(5) })).toBeNull();
  });

  it("maps the tools' input to a choice", () => {
    expect(elevationChoice(undefined)).toBe("auto");
    expect(elevationChoice("both")).toBe("auto");
    expect(elevationChoice("corrected")).toBe("corrected");
    expect(elevationChoice("barometric")).toBe("barometric");
  });
});

describe("recordedGainFor", () => {
  const corrected = { fixed_altitude: fixed };
  const activity = {
    use_elevation_correction: true,
    total_elevation_gain: 120,
  };

  it("keeps the activity's total for a corrected-elevation request", () => {
    expect(recordedGainFor(activity, corrected, "corrected")).toBe(120);
  });

  it("drops the total, which follows corrected elevation, for a recorded-altitude request", () => {
    expect(recordedGainFor(activity, corrected, "barometric")).toBeNull();
  });

  it("keeps the total when the activity has correction off", () => {
    expect(
      recordedGainFor(
        { ...activity, use_elevation_correction: false },
        corrected,
        "barometric",
      ),
    ).toBe(120);
  });

  it("keeps the total when there is no corrected stream for it to follow", () => {
    expect(recordedGainFor(activity, {}, "barometric")).toBe(120);
  });

  it("is null without a total", () => {
    expect(
      recordedGainFor(
        { use_elevation_correction: false },
        corrected,
        "corrected",
      ),
    ).toBeNull();
  });
});

describe("elevationLines", () => {
  it("names the source and appends the note", () => {
    expect(elevationLines({ source: "corrected", note: null })).toEqual([
      "Elevation source: corrected (intervals.icu elevation correction)",
    ]);
    expect(elevationLines({ source: "barometric", note: "Why." })).toEqual([
      "Elevation source: barometric (recorded altitude). Why.",
    ]);
  });

  it("is empty without a source", () => {
    expect(elevationLines({ source: null, note: null })).toEqual([]);
  });
});

describe("activityGainSource (#509)", () => {
  it("names the source of the activity's own total", () => {
    expect(
      activityGainSource({
        use_elevation_correction: true,
        total_elevation_gain: 120,
      }),
    ).toBe("corrected");
    expect(
      activityGainSource({
        use_elevation_correction: false,
        total_elevation_gain: 120,
      }),
    ).toBe("barometric");
    expect(activityGainSource({ total_elevation_gain: 0 })).toBe("barometric");
  });

  it("is null when the activity has no total", () => {
    expect(
      activityGainSource({
        use_elevation_correction: true,
        total_elevation_gain: null,
      }),
    ).toBeNull();
    expect(activityGainSource({})).toBeNull();
  });
});

describe("mixedElevationNote (#509)", () => {
  it("is null when the sources agree or one is missing", () => {
    expect(mixedElevationNote("corrected", "corrected", "gain")).toBeNull();
    expect(mixedElevationNote("barometric", null, "gain")).toBeNull();
    expect(mixedElevationNote(null, null, "gain")).toBeNull();
  });

  it("names each side's source when they differ", () => {
    expect(
      mixedElevationNote("corrected", "barometric", "elevation gain"),
    ).toBe(
      "Activity 1's elevation gain is from corrected elevation and activity 2's from the recorded (barometric) altitude, so the two are not like for like.",
    );
    expect(elevationSourcePhrase("barometric")).toBe(
      "the recorded (barometric) altitude",
    );
  });
});

describe("resolveBothElevations", () => {
  it("resolves each source when the activity has both", () => {
    const both = resolveBothElevations(
      { use_elevation_correction: true },
      { altitude, fixed_altitude: fixed },
    );
    expect(both.corrected?.altitude).toBe(fixed);
    expect(both.barometric?.altitude).toBe(altitude);
    expect(both.note).toBeNull();
  });

  it("has no corrected source, with a note, when correction is off", () => {
    const both = resolveBothElevations(
      { use_elevation_correction: false },
      { altitude, fixed_altitude: fixed },
    );
    expect(both.corrected).toBeNull();
    expect(both.barometric?.source).toBe("barometric");
    expect(both.note).toBe(
      "The corrected elevation stream is not available (elevation correction is off for this activity in intervals.icu), so this shows the barometric result only.",
    );
  });

  it("names the missing stream when correction is on", () => {
    const both = resolveBothElevations(
      { use_elevation_correction: true },
      { altitude, fixed_altitude: [null, null] },
    );
    expect(both.corrected).toBeNull();
    expect(both.note).toContain(
      "the activity has no corrected altitude stream",
    );
  });

  it("says there is nothing to compare with no altitude at all", () => {
    const both = resolveBothElevations(
      { use_elevation_correction: true },
      { altitude: undefined, fixed_altitude: undefined },
    );
    expect(both.corrected).toBeNull();
    expect(both.barometric).toBeNull();
    expect(both.note).toContain("no elevation source to compare");
  });
});

describe("streamGainM", () => {
  it("sums the ascent past the hysteresis, skipping missing samples", () => {
    expect(streamGainM([10, null, 20, 15, 30])).toBe(25);
  });

  it("is null without a sample", () => {
    expect(streamGainM(undefined)).toBeNull();
    expect(streamGainM([null, null])).toBeNull();
  });
});

describe("elevationGainLines", () => {
  it("names each source's gain", () => {
    expect(
      elevationGainLines({
        corrected: { elevation_gain_m: 78 },
        barometric: { elevation_gain_m: 79 },
      })[0],
    ).toBe(
      "Gain: corrected +78 m, barometric +79 m (summed from each altitude stream)",
    );
  });

  it("marks a missing source n/a", () => {
    expect(
      elevationGainLines({
        corrected: null,
        barometric: { elevation_gain_m: 61 },
      })[0],
    ).toContain("corrected n/a, barometric +61 m");
  });
});

describe("sensitivity checks", () => {
  const { decouplingPts, gapDeltaPts, climbGainPct, climbGainMinM } =
    ELEVATION_SENSITIVITY;

  it("warns on decoupling only past the threshold", () => {
    expect(decouplingSensitivity(0, decouplingPts).warning).toBeNull();
    const wide = decouplingSensitivity(-8.2, 1.7);
    expect(wide.difference).toBe(9.9);
    expect(wide.warning).toBe(
      `Decoupling differs by 9.9 points between elevation sources (-8.2% corrected, +1.7% barometric), more than ${decouplingPts}. Do not trust the GAP-based result for this run.`,
    );
  });

  it("warns on the grade-adjusted change only past the threshold", () => {
    expect(gapDeltaSensitivity(1, 1 + gapDeltaPts)?.warning).toBeNull();
    expect(gapDeltaSensitivity(-0.7, 4.4)?.warning).toContain(
      "Do not trust the grade-adjusted verdict",
    );
    expect(gapDeltaSensitivity(null, 4.4)).toBeNull();
  });

  it("warns on climb gain past the percent and the metres floor", () => {
    expect(climbGainSensitivity(19.5, 7.4).warning).toContain(
      "Climb gain differs by 62%",
    );
    // Past the percent, but only a few metres apart.
    expect(climbGainSensitivity(4, 4 + climbGainMinM - 1).warning).toBeNull();
    // Past the floor, but within the percent.
    expect(
      climbGainSensitivity(100, 100 * (1 - climbGainPct / 100)).warning,
    ).toBeNull();
    expect(climbGainSensitivity(0, 0)).toEqual({
      difference: 0,
      warning: null,
    });
  });
});
