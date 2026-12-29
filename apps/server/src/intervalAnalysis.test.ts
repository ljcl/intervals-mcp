import { describe, expect, it } from "vitest";
import activityRepeats from "./__fixtures__/intervals/activity-repeats.json";
import {
  classifyRest,
  computeFade,
  computeHrSignal,
  computeIntervalAnalysis,
  detectRests,
  HR_HIGH_INTENSITY_SHARE,
  IntervalAnalysisError,
  type IntervalLap,
  type IntervalStreams,
  lapsShowHardEffort,
  lapsShowRepSession,
  REST_LONG_STOP_MIN_SECONDS,
  REST_RECOVERY_MAX_SECONDS,
  REST_URBAN_MAX_SECONDS,
  repsFromLaps,
  selectCleanWorkLaps,
  unsteadyRunKind,
  type WorkRep,
} from "./intervalAnalysis";
import { type IntervalsInterval } from "./intervalsClient";

/** Build 1 Hz streams from legs of constant speed/HR; speed 0 = stopped. */
interface Leg {
  seconds: number;
  speedMs: number;
  hr?: number;
  cadence?: number;
  watts?: number;
  moving?: boolean;
}

function buildStreams(legs: Leg[]): IntervalStreams {
  const time: number[] = [0];
  const distance: number[] = [0];
  const hr: number[] = [legs[0]?.hr ?? 0];
  const velocity: number[] = [legs[0]?.speedMs ?? 0];
  const cadence: number[] = [legs[0]?.cadence ?? 0];
  const watts: number[] = [legs[0]?.watts ?? 0];
  const moving: boolean[] = [legs[0]?.moving ?? legs[0]!.speedMs > 0.3];
  for (const leg of legs) {
    for (let s = 0; s < leg.seconds; s++) {
      time.push(time[time.length - 1]! + 1);
      distance.push(distance[distance.length - 1]! + leg.speedMs);
      hr.push(leg.hr ?? 0);
      velocity.push(leg.speedMs);
      cadence.push(leg.cadence ?? 0);
      watts.push(leg.watts ?? 0);
      moving.push(leg.moving ?? leg.speedMs > 0.3);
    }
  }
  return {
    time,
    distance,
    heartrate: hr,
    velocity_smooth: velocity,
    cadence,
    watts,
    moving,
  };
}

const easy = (seconds: number, extra: Partial<Leg> = {}): Leg => ({
  seconds,
  speedMs: 2.8,
  hr: 140,
  cadence: 84,
  ...extra,
});
const work = (seconds: number, extra: Partial<Leg> = {}): Leg => ({
  seconds,
  speedMs: 4.2,
  hr: 172,
  cadence: 92,
  ...extra,
});
const stop = (seconds: number, extra: Partial<Leg> = {}): Leg => ({
  seconds,
  speedMs: 0,
  hr: 120,
  moving: false,
  ...extra,
});

describe("detectRests", () => {
  it("finds stopped spans and ignores brief blips", () => {
    const streams = buildStreams([
      easy(300),
      stop(5),
      easy(100),
      stop(45),
      easy(300),
    ]);
    const rests = detectRests(streams);
    expect(rests).toHaveLength(1);
    expect(rests[0]!.durationS).toBeGreaterThanOrEqual(44);
    expect(rests[0]!.durationS).toBeLessThanOrEqual(46);
  });

  it("returns nothing without a moving stream", () => {
    const streams = buildStreams([easy(300)]);
    streams.moving = undefined;
    expect(detectRests(streams)).toEqual([]);
  });
});

describe("classifyRest", () => {
  it("matches the documented heuristic table", () => {
    expect(classifyRest(30, false).kind).toBe("traffic_light");
    // Indoors the kind stays, and the words name no traffic light (#517).
    expect(classifyRest(30, false, true)).toEqual({
      kind: "traffic_light",
      reason: "30 s stop with no fast effort before it: short stop, excluded",
    });
    expect(classifyRest(200, false, true).reason).toContain(
      "neither recovery nor short-stop patterns",
    );
    expect(classifyRest(30, true).kind).toBe("recovery");
    expect(classifyRest(90, true).kind).toBe("recovery");
    expect(classifyRest(REST_RECOVERY_MAX_SECONDS, true).kind).toBe("recovery");
    expect(classifyRest(200, true).kind).toBe("other_stop");
    expect(classifyRest(120, false).kind).toBe("other_stop");
    expect(classifyRest(REST_LONG_STOP_MIN_SECONDS + 60, false).kind).toBe(
      "long_stop",
    );
    expect(classifyRest(REST_LONG_STOP_MIN_SECONDS + 60, true).kind).toBe(
      "long_stop",
    );
    expect(classifyRest(REST_URBAN_MAX_SECONDS - 1, false).kind).toBe(
      "traffic_light",
    );
  });
});

describe("computeIntervalAnalysis — stream path", () => {
  it("classifies an urban long run with a café stop as not intervals", () => {
    const analysis = computeIntervalAnalysis(
      buildStreams([
        easy(600),
        stop(25),
        easy(500),
        stop(40),
        easy(700),
        stop(400), // café
        easy(600),
        stop(30),
        easy(500),
      ]),
    );
    expect(analysis.isIntervals).toBe(false);
    expect(analysis.reps).toHaveLength(0);
    const kinds = analysis.rests.map((r) => r.kind);
    expect(kinds.filter((k) => k === "traffic_light")).toHaveLength(3);
    expect(kinds.filter((k) => k === "long_stop")).toHaveLength(1);
    expect(kinds).not.toContain("recovery");
    expect(analysis.reasoning).toContain("4 rests detected");
    expect(analysis.reasoning).toContain("3 traffic lights");
  });

  it("reconstructs a genuine repeats session with per-rep metrics", () => {
    // WU, stop, 4 x (190 s hard / 90 s standing recovery), CD.
    const analysis = computeIntervalAnalysis(
      buildStreams([
        easy(600),
        stop(30),
        work(190),
        stop(90),
        work(190),
        stop(90),
        work(190),
        stop(90),
        work(190, { speedMs: 4.0, hr: 178 }), // fading final rep
        stop(90),
        easy(400),
      ]),
    );
    expect(analysis.isIntervals).toBe(true);
    expect(analysis.source).toBe("streams");
    expect(analysis.reps).toHaveLength(4);
    const rep1 = analysis.reps[0]!;
    expect(rep1.paceSecPerKm).toBe(Math.round(1000 / 4.2));
    expect(rep1.avgHr).toBe(172);
    expect(rep1.distanceM).toBeGreaterThan(700);
    // Rest after the warm-up is a traffic light, the rest are recoveries.
    const kinds = analysis.rests.map((r) => r.kind);
    expect(kinds[0]).toBe("traffic_light");
    expect(kinds.filter((k) => k === "recovery")).toHaveLength(4);
    // Fade: last rep slower at higher HR.
    expect(analysis.fade).not.toBeNull();
    expect(analysis.fade!.paceDriftPct).toBeGreaterThan(3);
    expect(analysis.fade!.hrDriftBpm).toBe(6);
    expect(analysis.fade!.summary).toContain("rep 4 was");
    expect(analysis.fade!.summary).toContain("slower");
    expect(analysis.fade!.summary).toContain("higher HR");
    // Streams carry no intervals.icu intensity.
    expect(analysis.reps.every((rep) => rep.intensityPct === null)).toBe(true);
  });

  // Moving time took the 10 s average weight cap, so a 1200 m rep sampled
  // every 15 s read 200 s (2:47/km) instead of 300 s (4:10/km) (#222).
  it("reports the true rep pace and power when samples are 15 s apart", () => {
    const dense = buildStreams([
      easy(600),
      stop(30),
      work(300, { speedMs: 4, watts: 260 }),
      stop(90),
      work(300, { speedMs: 4, watts: 260 }),
      stop(90),
      work(300, { speedMs: 4, watts: 260 }),
      stop(90),
      easy(400),
    ]);
    const keep = <T>(values: T[] | undefined) =>
      values?.filter((_, i) => i % 15 === 0);
    const analysis = computeIntervalAnalysis({
      time: keep(dense.time)!,
      distance: keep(dense.distance)!,
      heartrate: keep(dense.heartrate),
      velocity_smooth: keep(dense.velocity_smooth),
      cadence: keep(dense.cadence),
      watts: keep(dense.watts),
      moving: keep(dense.moving),
    });
    expect(analysis.reps).toHaveLength(3);
    for (const rep of analysis.reps) {
      expect(Math.abs(rep.paceSecPerKm! - 250)).toBeLessThan(10);
      expect(Math.abs(rep.movingTimeS - 300)).toBeLessThanOrEqual(15);
      // Coverage compares capped weights, so full coverage stays full.
      expect(rep.avgWatts).toBeCloseTo(260, 0);
    }
  });

  it("reports per-rep power and excludes zero-watt dropouts (ljcl/strava-mcp#213)", () => {
    const streams = buildStreams([
      easy(600),
      stop(30),
      work(190, { watts: 260 }),
      stop(90),
      work(190, { watts: 260 }),
      stop(90),
      work(190, { watts: 260 }),
      stop(90),
      easy(400),
    ]);
    // Drop out every 5th sample to 0 (~20% dropout, coverage stays >70%).
    for (let i = 0; i < streams.watts!.length; i += 5) streams.watts![i] = 0;
    const analysis = computeIntervalAnalysis(streams);
    expect(analysis.reps.length).toBeGreaterThanOrEqual(3);
    // Surviving samples are all 260 W; the dropouts must not drag the average.
    for (const rep of analysis.reps) {
      expect(rep.avgWatts).toBeCloseTo(260, 0);
    }
  });

  it("omits per-rep power when a rep sits in a power gap (ljcl/strava-mcp#213)", () => {
    const analysis = computeIntervalAnalysis(
      buildStreams([
        easy(600),
        stop(30),
        work(190, { watts: 260 }),
        stop(90),
        work(190, { watts: 0 }), // full power dropout on this rep
        stop(90),
        work(190, { watts: 260 }),
        stop(90),
        easy(400),
      ]),
    );
    expect(analysis.reps).toHaveLength(3);
    expect(analysis.reps[0]!.avgWatts).toBeCloseTo(260, 0);
    expect(analysis.reps[1]!.avgWatts).toBeNull();
    expect(analysis.reps[2]!.avgWatts).toBeCloseTo(260, 0);
  });

  it("merges easy running across a traffic light instead of splitting", () => {
    const analysis = computeIntervalAnalysis(
      buildStreams([easy(600), stop(30), easy(600)]),
    );
    expect(analysis.isIntervals).toBe(false);
    expect(analysis.rests[0]!.kind).toBe("traffic_light");
    expect(analysis.reps).toHaveLength(0);
  });

  it("does not flag a continuous run with no rests as intervals", () => {
    const analysis = computeIntervalAnalysis(buildStreams([easy(3600)]));
    expect(analysis.isIntervals).toBe(false);
    expect(analysis.rests).toHaveLength(0);
  });

  it("calls an easy steady run an easy continuous effort (#47)", () => {
    const analysis = computeIntervalAnalysis(
      buildStreams([easy(900, { hr: 146 }), easy(900, { hr: 150 })]),
      [],
      { athleteMaxHr: 190 },
    );
    expect(analysis.isIntervals).toBe(false);
    expect(analysis.hrSignal!.assessment).toContain(
      "consistent with an easy continuous effort",
    );
    expect(analysis.confidence).toBe("high");
    expect(analysis.reasoning).not.toContain("tempo/race");
    expect(analysis.warnings).toEqual([]);
  });

  it("warns and draws no tempo conclusion when only the run's own peak is known", () => {
    const analysis = computeIntervalAnalysis(
      buildStreams([easy(900, { hr: 146 }), easy(900, { hr: 150 })]),
    );
    expect(analysis.hrSignal!.maxHrSource).toBe("activity_peak");
    expect(analysis.confidence).toBe("high");
    expect(analysis.reasoning).not.toContain("tempo/race");
    expect(analysis.warnings.join(" ")).toContain("no athlete max HR");
  });

  describe("standing start (#47)", () => {
    // 10 min easy, a 40 s traffic light, 3 x (4 min fast + 90 s standing
    // recovery), 10 min easy.
    const session = [
      easy(600),
      stop(40),
      work(240),
      stop(90),
      work(240),
      stop(90),
      work(240),
      stop(90),
      easy(600),
    ];

    it("reads the session without a standing start", () => {
      const analysis = computeIntervalAnalysis(buildStreams(session));
      expect(analysis.rests.map((r) => r.kind)).toEqual([
        "traffic_light",
        "recovery",
        "recovery",
        "recovery",
      ]);
      expect(analysis.reps).toHaveLength(3);
      expect(analysis.confidence).toBe("high");
    });

    it("reads the same session with a 15 s standing start the same way", () => {
      const analysis = computeIntervalAnalysis(
        buildStreams([stop(15), ...session]),
      );
      // Pairing rests with segments by array position judged each rest by
      // the segment after it: the start became a traffic light, the 40 s
      // light a recovery, and the last recovery an unclassified stop.
      expect(analysis.rests.map((r) => r.kind)).toEqual([
        "traffic_light",
        "recovery",
        "recovery",
        "recovery",
      ]);
      expect(analysis.rests[0]!.durationS).toBe(40);
      expect(analysis.isIntervals).toBe(true);
      expect(analysis.reps).toHaveLength(3);
      expect(analysis.confidence).toBe("high");
      expect(analysis.reasoning).toContain("15 s standing start ignored");
    });

    it("keeps a long standing start from lowering confidence", () => {
      const analysis = computeIntervalAnalysis(
        buildStreams([stop(120), ...session]),
      );
      expect(analysis.rests.map((r) => r.kind)).not.toContain("other_stop");
      expect(analysis.confidence).toBe("high");
    });
  });

  it("downgrades confidence when unclassified stops exist", () => {
    const analysis = computeIntervalAnalysis(
      buildStreams([
        easy(600),
        stop(120), // 2 min stop after easy running: fits nothing
        easy(300),
        stop(30),
        work(190),
        stop(90),
        work(190),
        stop(90),
        easy(300),
      ]),
    );
    expect(analysis.rests[0]!.kind).toBe("other_stop");
    expect(analysis.confidence).toBe("medium");
  });
});

describe("computeIntervalAnalysis — lap path", () => {
  function lap(
    lapIndex: number,
    distanceM: number,
    movingTimeS: number,
    extra: Partial<IntervalLap> = {},
  ): IntervalLap {
    return {
      lapIndex,
      distanceM,
      movingTimeS,
      avgSpeedMs: distanceM / movingTimeS,
      avgHr: null,
      avgCadence: null,
      avgWatts: null,
      ...extra,
    };
  }

  const structuredLaps = [
    lap(1, 2000, 720, { avgHr: 138 }), // warm-up
    lap(2, 800, 190, { avgHr: 170 }),
    lap(3, 400, 240, { avgHr: 145 }), // jog recovery (still moving!)
    lap(4, 800, 191, { avgHr: 173 }),
    lap(5, 400, 240, { avgHr: 147 }),
    lap(6, 800, 193, { avgHr: 176 }),
    lap(7, 1500, 540, { avgHr: 140 }), // cool-down
  ];

  it("prefers clean structured laps over streams (jog recoveries)", () => {
    // Continuous movement — the stream path sees no rests at all.
    const analysis = computeIntervalAnalysis(
      buildStreams([easy(2400)]),
      structuredLaps,
    );
    expect(analysis.source).toBe("laps");
    expect(analysis.isIntervals).toBe(true);
    expect(analysis.reps).toHaveLength(3);
    expect(analysis.reps[0]!.avgHr).toBe(170);
    expect(analysis.reps[0]!.startKm).toBe(2);
    expect(analysis.fade!.hrDriftBpm).toBe(6);
    expect(analysis.confidence).toBe("high");
    expect(analysis.reasoning).toContain("clean structured laps");
  });

  describe("recoveries and stops (#582)", () => {
    const sixByOneKm = (jogSeconds: number) => [
      lap(1, 2000, 720),
      ...Array.from({ length: 6 }, (_, i) => [
        lap(2 + 2 * i, 1000, 240),
        // The last recovery runs into the cool-down.
        ...(i < 5 ? [lap(3 + 2 * i, 400, jogSeconds)] : []),
      ]).flat(),
      lap(13, 1500, 540),
    ];
    const analyse = (jogSeconds: number, running = true) =>
      computeIntervalAnalysis(
        buildStreams([easy(600), stop(30), easy(1800)]),
        sixByOneKm(jogSeconds),
        {},
        { running },
      ).reasoning;

    it("counts jog recoveries from the laps, apart from the stops", () => {
      const reasoning = analyse(160);
      expect(reasoning).toContain("5 jog recoveries");
      expect(reasoning).toContain(
        "1 stop in the whole activity, which can be inside a recovery (1 traffic lights, 0 after a fast effort",
      );
      expect(reasoning).not.toContain("interval recoveries");
    });

    it("does not call a walk, or another sport's recovery, a jog", () => {
      expect(analyse(300)).toContain("5 easy recoveries");
      expect(analyse(160, false)).toContain("5 easy recoveries");
    });

    it("counts one recovery for several slow laps in a row", () => {
      const laps = [
        lap(1, 2000, 720),
        lap(2, 1000, 240),
        lap(3, 200, 80),
        lap(4, 200, 80),
        lap(5, 1000, 240),
        lap(6, 1500, 540),
      ];
      expect(
        computeIntervalAnalysis(
          buildStreams([easy(2400)]),
          laps,
          {},
          { running: true },
        ).reasoning,
      ).toContain("1 jog recovery between");
    });
  });

  it.each([
    [40, "little"],
    [200, "moderate"],
  ])(
    "words %d s near max HR as support once the reps are confirmed (#582)",
    (hardSeconds, word) => {
      const streams = buildStreams([
        easy(2400 - hardSeconds),
        easy(hardSeconds, { hr: 180 }),
      ]);
      const athlete = { athleteMaxHr: 190 };
      const confirmed = computeIntervalAnalysis(
        streams,
        structuredLaps,
        athlete,
      );
      expect(confirmed.isIntervals).toBe(true);
      expect(confirmed.hrSignal?.assessment).toMatch(
        new RegExp(`^${word} time near max HR: fits reps`),
      );
      const steady = computeIntervalAnalysis(streams, [], athlete);
      expect(steady.isIntervals).toBe(false);
      expect(steady.hrSignal?.assessment).toMatch(/ambiguous|easy continuous/);
    },
  );

  it("falls back to streams when lap speeds are corrupted", () => {
    const corrupted = [
      lap(1, 2000, 720),
      lap(2, 800, 190), // 4.21 m/s
      lap(3, 400, 240),
      lap(4, 800, 240), // 3.33 m/s — same rep distance, wildly off pace
      lap(5, 400, 240),
      lap(6, 1500, 540),
    ];
    const analysis = computeIntervalAnalysis(
      buildStreams([
        easy(600),
        stop(30),
        work(190),
        stop(90),
        work(190),
        stop(90),
        easy(300),
      ]),
      corrupted,
    );
    expect(analysis.source).toBe("streams");
    expect(analysis.reps).toHaveLength(2);
  });

  it("selectCleanWorkLaps rejects too few laps", () => {
    expect(selectCleanWorkLaps(structuredLaps.slice(0, 2))).toBeNull();
  });

  it("ignores a trailing sliver lap instead of dropping the lap set (#47)", () => {
    // Apple Watch often ends with a 0 m, few-second lap: no speed at all.
    const withSliver = [...structuredLaps, lap(8, 0, 4, { avgSpeedMs: null })];
    const analysis = computeIntervalAnalysis(
      buildStreams([easy(2400)]),
      withSliver,
    );
    expect(analysis.source).toBe("laps");
    expect(analysis.isIntervals).toBe(true);
    expect(analysis.reps).toHaveLength(3);
    expect(analysis.reasoning).toContain("1 sliver lap ignored");
  });

  it("ignores a short sliver lap mid-session too", () => {
    const laps = [
      ...structuredLaps.slice(0, 3),
      lap(31, 20, 6), // 20 m / 6 s split between recovery and rep
      ...structuredLaps.slice(3),
    ];
    const selection = selectCleanWorkLaps(laps);
    expect(selection).not.toBeNull();
    expect(selection!.blocks).toHaveLength(3);
    expect(selection!.slivers).toBe(1);
  });

  describe("short laps with a structured-workout label", () => {
    // 6 × 12 s strides: 60 m at 5 m/s, then 60 s of 2 m/s walk-jog.
    const strideLaps = (workType: string | null, restType: string | null) => [
      lap(1, 2000, 720, { type: workType ? "WARMUP" : null }),
      ...Array.from({ length: 6 }, (_, i) => [
        lap(2 + i * 2, 60, 12, { type: workType }),
        lap(3 + i * 2, 120, 60, { type: restType }),
      ]).flat(),
      lap(14, 1500, 540, { type: workType ? "COOLDOWN" : null }),
    ];

    it("keeps a WORK lap under 15 s as a rep, not a sliver", () => {
      const selection = selectCleanWorkLaps(strideLaps("WORK", "RECOVERY"));
      expect(selection).not.toBeNull();
      expect(selection!.slivers).toBe(0);
      expect(selection!.blocks).toHaveLength(6);
      expect(selection!.labels).toBe("agree");
    });

    it("keeps a WORK lap under 50 m too", () => {
      const laps = strideLaps("WORK", "RECOVERY").map((l) =>
        l.type === "WORK" ? { ...l, distanceM: 40, avgSpeedMs: 40 / 12 } : l,
      );
      const selection = selectCleanWorkLaps(laps);
      expect(selection).not.toBeNull();
      expect(selection!.slivers).toBe(0);
      expect(selection!.blocks).toHaveLength(6);
    });

    it("still ignores a WORK lap with no speed", () => {
      const laps = [
        ...strideLaps("WORK", "RECOVERY"),
        lap(15, 0, 4, { avgSpeedMs: null, type: "WORK" }),
      ];
      expect(selectCleanWorkLaps(laps)!.slivers).toBe(1);
    });

    it("keeps a labelled RECOVERY lap under 15 s", () => {
      // 50 m in 14 s: a short jog between strides, labelled by the workout.
      const laps = strideLaps("WORK", "RECOVERY").map((l) =>
        l.type === "RECOVERY"
          ? { ...l, distanceM: 50, movingTimeS: 14, avgSpeedMs: 50 / 14 }
          : l,
      );
      const selection = selectCleanWorkLaps(laps);
      expect(selection).not.toBeNull();
      expect(selection!.slivers).toBe(0);
      expect(selection!.blocks).toHaveLength(6);
    });

    it("ignores the same laps under 15 s when they carry no label", () => {
      const selection = selectCleanWorkLaps(strideLaps(null, null));
      // Every 12 s stride is a sliver; only the jogs and the easy laps stay.
      expect(selection?.slivers).toBe(6);
      expect(selection!.blocks).not.toHaveLength(6);
    });
  });

  it("merges consecutive fast laps into one rep", () => {
    // Rep 1 is split into 1,000 m + 600 m by the device.
    const laps = [
      lap(1, 2000, 720),
      lap(2, 1000, 238, { avgHr: 168 }),
      lap(3, 600, 143, { avgHr: 174 }),
      lap(4, 400, 240),
      lap(5, 1600, 382, { avgHr: 172 }),
      lap(6, 400, 240),
      lap(7, 1600, 384, { avgHr: 175 }),
      lap(8, 400, 240),
      lap(9, 1500, 540),
    ];
    const analysis = computeIntervalAnalysis(buildStreams([easy(2400)]), laps);
    expect(analysis.source).toBe("laps");
    expect(analysis.reps).toHaveLength(3);
    const rep1 = analysis.reps[0]!;
    expect(rep1.distanceM).toBe(1600);
    expect(rep1.movingTimeS).toBe(381);
    expect(rep1.paceSecPerKm).toBe(Math.round(381 / 1.6));
    // Time-weighted: (168 x 238 + 174 x 143) / 381.
    expect(rep1.avgHr).toBe(170);
    expect(rep1.startKm).toBe(2);
  });

  it("needs slower laps between fast ones: one fast block is not intervals", () => {
    const laps = [
      lap(1, 2000, 720),
      lap(2, 800, 190),
      lap(3, 800, 191),
      lap(4, 800, 192),
      lap(5, 1500, 540),
    ];
    expect(selectCleanWorkLaps(laps)).toBeNull();
  });

  describe("auto-laps (#47)", () => {
    const EASY_KM_S = 357; // 2.8 m/s
    const DOWNHILL_KM_S = 320; // 3.125 m/s, 1.12x
    /** 10.4 km in 1 km auto-laps; the given kms are downhill. */
    const autoLapRun = (downhill: number[]) => [
      ...Array.from({ length: 10 }, (_, i) =>
        lap(i + 1, 1000, downhill.includes(i + 1) ? DOWNHILL_KM_S : EASY_KM_S),
      ),
      lap(11, 400, 143),
    ];

    it("does not call two consecutive downhill kms intervals", () => {
      const analysis = computeIntervalAnalysis(
        buildStreams([easy(3700)]),
        autoLapRun([3, 4]),
      );
      expect(analysis.isIntervals).toBe(false);
      expect(analysis.source).toBe("none");
      expect(analysis.fade).toBeNull();
    });

    it("does not call two separate downhill kms intervals", () => {
      const analysis = computeIntervalAnalysis(
        buildStreams([easy(3700)]),
        autoLapRun([3, 7]),
      );
      expect(analysis.isIntervals).toBe(false);
      expect(analysis.reps).toHaveLength(0);
    });

    it("still reads 1 km reps with 1 km floats when they are clearly faster", () => {
      // 4 x (1 km at 3:50 + 1 km float at 5:00): no labels needed.
      const laps = [
        lap(1, 1000, 360),
        ...Array.from({ length: 8 }, (_, i) =>
          lap(i + 2, 1000, i % 2 === 0 ? 230 : 300),
        ),
        lap(10, 1000, 360),
        lap(11, 300, 110),
      ];
      const analysis = computeIntervalAnalysis(
        buildStreams([easy(3000)]),
        laps,
      );
      expect(analysis.source).toBe("laps");
      expect(analysis.reps).toHaveLength(4);
      expect(analysis.reasoning).toContain("auto-laps");
    });

    it("accepts two fast auto-laps when WORK/RECOVERY labels match them", () => {
      const labelled = autoLapRun([3, 7]).map((l) => ({
        ...l,
        type: l.lapIndex === 3 || l.lapIndex === 7 ? "WORK" : "RECOVERY",
      }));
      const analysis = computeIntervalAnalysis(
        buildStreams([easy(3700)]),
        labelled,
      );
      expect(analysis.source).toBe("laps");
      expect(analysis.reps).toHaveLength(2);
      expect(analysis.reasoning).toContain("WORK/RECOVERY labels agree");
    });
  });

  it("detects an under-and-over session from laps", () => {
    // Continuous: 2 km warm-up, 5 x (2 min over + 3 min under), cool-down.
    // The unders are still quick, so the stream path sees nothing.
    const laps = [
      lap(1, 2000, 720, { type: "RECOVERY" }),
      ...Array.from(
        { length: 10 },
        (_, i) =>
          i % 2 === 0
            ? lap(i + 2, 504, 120, { avgHr: 172 + i, type: "WORK" }) // 4.2 m/s
            : lap(i + 2, 666, 180, { avgHr: 165 + i, type: "RECOVERY" }), // 3.7 m/s
      ),
      lap(12, 1500, 540, { type: "RECOVERY" }),
      lap(13, 0, 3, { avgSpeedMs: null }),
    ];
    const analysis = computeIntervalAnalysis(buildStreams([easy(4200)]), laps);
    expect(analysis.source).toBe("laps");
    expect(analysis.isIntervals).toBe(true);
    expect(analysis.reps).toHaveLength(5);
    expect(analysis.confidence).toBe("high");
    expect(analysis.reasoning).toContain("WORK/RECOVERY labels agree");
    expect(analysis.fade!.hrDriftBpm).toBe(8);
  });

  it("lowers confidence when the WORK/RECOVERY labels do not match the fast laps", () => {
    const laps = structuredLaps.map((l) => ({
      ...l,
      type: l.lapIndex === 4 ? "RECOVERY" : "WORK",
    }));
    const analysis = computeIntervalAnalysis(buildStreams([easy(2400)]), laps);
    expect(analysis.source).toBe("laps");
    expect(analysis.confidence).toBe("medium");
    expect(analysis.reasoning).toContain("labels do not match");
  });

  it("gives a lap rep the time-weighted intervals.icu intensity of its laps", () => {
    const laps = [
      lap(1, 2000, 720, { intensity: 80 }),
      lap(2, 840, 200, { intensity: 90 }),
      lap(3, 420, 100, { intensity: 96 }),
      lap(4, 400, 240, { intensity: 85 }),
      lap(5, 1260, 300, { intensity: 94 }),
      lap(6, 400, 240, { intensity: 86 }),
      lap(7, 1500, 540, { intensity: 82 }),
    ];
    const analysis = computeIntervalAnalysis(buildStreams([easy(2400)]), laps);
    expect(analysis.source).toBe("laps");
    // (90 x 200 + 96 x 100) / 300.
    expect(analysis.reps.map((rep) => rep.intensityPct)).toEqual([92, 94]);
  });

  it("repsFromLaps gives the lap path's reps, or null without clean laps", () => {
    const analysis = computeIntervalAnalysis(
      buildStreams([easy(2400)]),
      structuredLaps,
    );
    expect(repsFromLaps(structuredLaps)).toEqual(analysis.reps);
    expect(repsFromLaps(structuredLaps.slice(0, 2))).toBeNull();
  });

  describe("a steady run cut by walk breaks", () => {
    // Invented: uneven stretches near 6:00 /km, short slow laps between.
    const broken: [number, number][] = [
      [2400, 864],
      [60, 55],
      [900, 322],
      [55, 50],
      [120, 100],
      [3000, 1086],
      [52, 40],
      [600, 215],
      [90, 80],
      [1800, 650],
      [150, 110],
      [60, 45],
      [450, 163],
      [200, 130],
      [2700, 967],
    ];
    const lapsOf = (type: (i: number) => string) =>
      broken.map(([d, s], i) => lap(i + 1, d, s, { type: type(i) }));
    const allWork = lapsOf(() => "WORK");

    it("does not take its uneven stretches for reps", () => {
      expect(repsFromLaps(allWork)).toBeNull();
      const analysis = computeIntervalAnalysis(
        buildStreams([easy(4800)]),
        allWork,
      );
      expect(analysis.isIntervals).toBe(false);
      expect(analysis.reps).toEqual([]);
    });

    it("believes WORK/RECOVERY labels that match the laps", () => {
      const labelled = lapsOf((i) =>
        broken[i]![0] >= 450 ? "WORK" : "RECOVERY",
      );
      expect(repsFromLaps(labelled)).toHaveLength(7);
    });

    it("still reads stretches of similar length as reps", () => {
      const even = broken.map(([d, s], i) =>
        d >= 450
          ? lap(i + 1, 1500, 540, { type: "WORK" })
          : lap(i + 1, d, s, { type: "WORK" }),
      );
      expect(repsFromLaps(even)).toHaveLength(7);
    });

    it.each([
      ["with a warm-up and a cool-down", 600],
      ["with only a short jog at each end", 45],
    ])("still reads a pyramid with jogs as reps, %s", (_, edgeS) => {
      const rows = [1, 2, 3, 4, 5, 4, 3, 2, 1].flatMap((m) => [
        [m * 250, m * 60] as const,
        [100, 45] as const,
      ]);
      const edge = [edgeS * 2.5, edgeS] as const;
      const laps = [edge, ...rows.slice(0, -1), edge].map(([d, s], i) =>
        lap(i + 1, d, s, { type: "WORK" }),
      );
      expect(repsFromLaps(laps)).toHaveLength(9);
    });

    /** All-WORK reps [distance m, time s] with a walk around each. */
    const withWalks = (reps: [number, number][], walkS: number) => {
      const walk: [number, number] = [walkS * 1.5, walkS];
      return [walk, ...reps.flatMap((rep) => [rep, walk])].map(([d, s], i) =>
        lap(i + 1, d, s, { type: "WORK" }),
      );
    };
    const minutes = (...mins: number[]) =>
      mins.map((m): [number, number] => [m * 250, m * 60]);
    const repeat = (n: number, rep: [number, number]) =>
      Array.from({ length: n }, () => rep);

    it.each<[string, [number, number][], number]>([
      [
        "5 x 1 km and 4 x 200 m",
        [...repeat(5, [1000, 240]), ...repeat(4, [200, 45])],
        30,
      ],
      [
        "3 x 10 min and 4 x 30 s",
        [...minutes(10, 10, 10), ...repeat(4, [130, 30])],
        60,
      ],
      ["20 min and 4 x 1 min", minutes(20, 1, 1, 1, 1), 60],
      ["a pyramid", minutes(1, 2, 3, 4, 5, 4, 3, 2, 1), 30],
      ["four blocks of different lengths", minutes(15, 10, 5, 3), 60],
    ])("still reads %s with short walks as reps", (_, reps, walkS) => {
      const laps = withWalks(reps, walkS);
      expect(repsFromLaps(laps)).toHaveLength(reps.length);
    });
  });

  describe("warm-up and cool-down laps at the edge (#84)", () => {
    /** Laps from [distance m, moving time s] pairs, in order. */
    const sequence = (...specs: Array<[number, number]>) =>
      specs.map(([distance, time], i) => lap(i + 1, distance, time));
    const WALK: [number, number] = [150, 120];
    /** `count` x (rep, walk); the last rep can take `lastTime` instead. */
    const repeats = (
      count: number,
      rep: [number, number],
      lastTime?: number,
    ): Array<[number, number]> =>
      Array.from({ length: count }, (_, i) => [
        [rep[0], i === count - 1 && lastTime ? lastTime : rep[1]],
        WALK,
      ]).flat() as Array<[number, number]>;

    it("drops a cool-down lap that crosses the fast threshold when recoveries are walks", () => {
      // The walks make the median lap slow, so a steady cool-down at 2.9 m/s
      // is "fast" too. It was a sixth block, and the consistency check then
      // rejected the whole lap set. 690 s, not 710 s: at 710 s the lap is
      // only just over the fast threshold.
      const laps = sequence(
        [2000, 800],
        WALK,
        ...repeats(5, [1600, 410]),
        [2000, 690],
        [130, 50],
      );
      const selection = selectCleanWorkLaps(laps);
      expect(selection!.blocks.map((block) => block.length)).toEqual([
        1, 1, 1, 1, 1,
      ]);
      expect(selection!.edgeLapsDropped).toBe(1);

      const analysis = computeIntervalAnalysis(
        buildStreams([easy(3600)]),
        laps,
      );
      expect(analysis.source).toBe("laps");
      expect(analysis.reps).toHaveLength(5);
      expect(analysis.reasoning).toContain(
        "1 slow lap at the edge (warm-up, cool-down or a much slower last rep) not counted in a rep",
      );
    });

    it("drops a warm-up lap the same way", () => {
      const laps = sequence(
        [300, 150],
        [2000, 690],
        WALK,
        ...repeats(5, [1600, 410]),
        [2000, 800],
        [130, 50],
      );
      const selection = selectCleanWorkLaps(laps);
      expect(selection!.blocks).toHaveLength(5);
      expect(selection!.edgeLapsDropped).toBe(1);
      expect(selection!.blocks[0]![0]!.distanceM).toBe(1600);
    });

    it("keeps rep 1 when the warm-up lap runs straight into it", () => {
      // The warm-up and rep 1 are consecutive fast laps, so they make one
      // block. Without the rule rep 1 was 3,600 m with the warm-up in it.
      const laps = sequence(
        [300, 150],
        [2000, 690],
        ...repeats(5, [1600, 410]),
        [2000, 800],
        [130, 50],
      );
      const selection = selectCleanWorkLaps(laps);
      expect(selection!.blocks.map((block) => block.length)).toEqual([
        1, 1, 1, 1, 1,
      ]);
      expect(selection!.edgeLapsDropped).toBe(1);
      const analysis = computeIntervalAnalysis(
        buildStreams([easy(3600)]),
        laps,
      );
      expect(analysis.reps[0]!.distanceM).toBe(1600);
    });

    it("keeps a fading last rep within 80% of the other reps' speed", () => {
      // The last rep runs at 0.875 of the others' speed.
      const laps = sequence(
        [2000, 800],
        WALK,
        ...repeats(6, [1600, 400], 457),
        [2000, 800],
      );
      const selection = selectCleanWorkLaps(laps);
      expect(selection!.blocks).toHaveLength(6);
      expect(selection!.edgeLapsDropped).toBe(0);
    });

    it("keeps a last rep at 0.83 of the others' speed", () => {
      // 480 s is 0.83 of the others' speed. A deliberate harder or easier
      // block (a tempo, a finisher) lands here too, so it stays a rep.
      const laps = sequence(
        [2000, 800],
        WALK,
        ...repeats(6, [1600, 400], 480),
        [2000, 800],
      );
      const selection = selectCleanWorkLaps(laps);
      expect(selection!.blocks).toHaveLength(6);
      expect(selection!.edgeLapsDropped).toBe(0);
    });

    it("drops a last rep that is more than 20% slower, like a cool-down lap", () => {
      // The rule cannot tell this rep from a cool-down lap. At 0.77 of the
      // others' speed it is dropped: 5 reps with even pace, not 6 reps with
      // a 30% fade, and the reasoning names the dropped lap.
      const laps = sequence(
        [2000, 800],
        WALK,
        ...repeats(6, [1600, 400], 520),
        [2000, 800],
      );
      const analysis = computeIntervalAnalysis(
        buildStreams([easy(3600)]),
        laps,
      );
      expect(analysis.reps).toHaveLength(5);
      expect(analysis.fade!.paceDriftPct).toBe(0);
      expect(analysis.reasoning).toContain(
        "1 slow lap at the edge (warm-up, cool-down or a much slower last rep) not counted in a rep",
      );
    });

    it("keeps a tempo block before 4 x 400 m as a rep", () => {
      // 2 km at 4:00/km is 0.83 of the 400 m reps' speed.
      const laps = sequence(
        [2000, 800],
        WALK,
        [2000, 480],
        [150, 90],
        ...repeats(4, [400, 80]),
        [2000, 800],
      );
      const selection = selectCleanWorkLaps(laps);
      expect(selection).not.toBeNull();
      expect(selection!.edgeLapsDropped).toBe(0);
      expect(selection!.blocks[0]![0]!.distanceM).toBe(2000);
    });

    it("keeps a 1600 m finisher after 4 x 400 m as a rep", () => {
      const laps = sequence(
        [2000, 800],
        WALK,
        ...repeats(4, [400, 80]),
        [1600, 380],
        [2000, 800],
      );
      const selection = selectCleanWorkLaps(laps);
      expect(selection).not.toBeNull();
      expect(selection!.edgeLapsDropped).toBe(0);
      expect(selection!.blocks.at(-1)![0]!.distanceM).toBe(1600);
    });

    it("needs 3 blocks before it trims", () => {
      // Two blocks, the last one a rep and a slower lap straight after it.
      // With 2 blocks the lap is kept: the other block is the only evidence
      // of the rep speed.
      const laps = sequence(
        [2000, 800],
        WALK,
        [1600, 400],
        WALK,
        WALK,
        WALK,
        [1600, 400],
        [1600, 520],
        [130, 50],
      );
      const selection = selectCleanWorkLaps(laps);
      expect(selection!.blocks.map((block) => block.length)).toEqual([1, 2]);
      expect(selection!.edgeLapsDropped).toBe(0);
    });

    it("reads a real 5 x 1 km session as 5 reps, not 6", () => {
      // Walk-jog recoveries; the cool-down crossed the fast threshold.
      const laps = (
        activityRepeats as { icu_intervals: IntervalsInterval[] }
      ).icu_intervals.map(
        (interval, i): IntervalLap => ({
          lapIndex: i + 1,
          distanceM: interval.distance ?? 0,
          movingTimeS: interval.moving_time ?? 0,
          avgSpeedMs: interval.average_speed ?? null,
          avgHr: interval.average_heartrate ?? null,
          avgCadence: interval.average_cadence ?? null,
          avgWatts: interval.average_watts ?? null,
          type: interval.type ?? null,
          intensity: interval.intensity ?? null,
        }),
      );
      const selection = selectCleanWorkLaps(laps);
      expect(selection!.blocks).toHaveLength(5);
      expect(selection!.edgeLapsDropped).toBe(1);
      expect(selection!.labels).toBe("agree");
    });
  });
});

describe("computeFade", () => {
  const rep = (index: number, pace: number, hr: number | null): WorkRep => ({
    index,
    startKm: index,
    distanceM: 800,
    movingTimeS: 190,
    paceSecPerKm: pace,
    avgHr: hr,
    avgCadence: null,
    avgWatts: null,
    intensityPct: null,
  });

  it("needs at least two reps", () => {
    expect(computeFade([rep(1, 240, 170)])).toBeNull();
  });

  it("handles missing HR gracefully", () => {
    const fade = computeFade([rep(1, 240, null), rep(2, 250, null)]);
    expect(fade!.paceDriftPct).toBeCloseTo(4.2, 1);
    expect(fade!.hrDriftBpm).toBeNull();
    expect(fade!.summary).toContain("slower");
  });

  it("reports negative drift as faster", () => {
    const fade = computeFade([rep(1, 250, 170), rep(2, 240, 165)]);
    expect(fade!.paceDriftPct).toBeLessThan(0);
    expect(fade!.summary).toContain("faster");
    expect(fade!.summary).toContain("lower HR");
  });

  it("leaves out the pace phrase when the drift rounds to 0%", () => {
    const fade = computeFade([rep(1, 240, 170), rep(2, 240.04, 174)]);
    expect(fade!.paceDriftPct).toBe(0);
    expect(fade!.summary).toBe("rep 2 was at 4 bpm higher HR than rep 1");

    const same = computeFade([rep(1, 240, 170), rep(2, 240, 170)]);
    expect(same!.summary).toBe("no measurable drift between rep 1 and rep 2");
  });
});

describe("computeHrSignal", () => {
  const athlete = { athleteMaxHr: 190, hrZones: [142, 154, 163, 171, 190] };

  it("reads sustained near-max time as a hard workout", () => {
    const signal = computeHrSignal(
      buildStreams([easy(600, { hr: 140 }), work(600, { hr: 180 })]),
      athlete,
    );
    expect(signal).not.toBeNull();
    expect(signal!.maxHr).toBe(190);
    expect(signal!.maxHrSource).toBe("athlete_max_hr");
    expect(signal!.highIntensityShare).toBeGreaterThan(0.4);
    expect(signal!.assessment).toContain("hard workout");
  });

  it("reads a share exactly at the limit as a hard workout", () => {
    // 15 of 100 moving seconds at or above 88% of 190 bpm (167.2).
    const signal = computeHrSignal(
      buildStreams([easy(85, { hr: 140 }), work(15, { hr: 180 })]),
      athlete,
    );
    expect(signal!.highIntensityShare).toBe(HR_HIGH_INTENSITY_SHARE);
    expect(signal!.assessment).toContain("hard workout");
  });

  it("words a share that rounds up to the limit as the share it reports", () => {
    // 539 of 3600 s is 14.97%, reported as 15%. The verdict's own check reads
    // the reported share, so the two must not disagree.
    const { hrSignal, reasoning } = computeIntervalAnalysis(
      buildStreams([easy(3061, { hr: 140 }), easy(539, { hr: 180 })]),
      [],
      athlete,
    );
    expect(hrSignal!.highIntensityShare).toBe(HR_HIGH_INTENSITY_SHARE);
    expect(reasoning).toContain("HR distribution suggests hard work");
    expect(hrSignal!.assessment).toContain("hard workout");
  });

  it("reads flat easy HR as continuous effort", () => {
    // Max is a brief spike; almost no time near it.
    const signal = computeHrSignal(
      buildStreams([
        easy(1200, { hr: 138 }),
        work(10, { hr: 165 }),
        easy(1200, { hr: 140 }),
      ]),
      athlete,
    );
    expect(signal!.assessment).toContain("easy continuous");
  });

  it("measures an easy run against the athlete's max HR, not the run's own peak (#47)", () => {
    // Zone 2 all the way (142-154 bpm). Against its own 150 bpm peak the
    // 88% line is 132 bpm and the whole run read as "near max".
    const streams = buildStreams([
      easy(900, { hr: 146 }),
      easy(900, { hr: 150 }),
    ]);
    const signal = computeHrSignal(streams, athlete);
    expect(signal!.maxHr).toBe(190);
    expect(signal!.highIntensityShare).toBe(0);
    expect(signal!.assessment).toContain(
      "consistent with an easy continuous effort",
    );
  });

  it("falls back to the top HR zone bound when athlete_max_hr is missing", () => {
    const signal = computeHrSignal(buildStreams([easy(600, { hr: 146 })]), {
      athleteMaxHr: null,
      hrZones: [142, 154, 163, 171, 188],
    });
    expect(signal!.maxHr).toBe(188);
    expect(signal!.maxHrSource).toBe("hr_zones");
  });

  it("makes no call when only the run's own peak is known", () => {
    const signal = computeHrSignal(buildStreams([easy(600, { hr: 146 })]));
    expect(signal!.maxHr).toBe(146);
    expect(signal!.maxHrSource).toBe("activity_peak");
    expect(signal!.highIntensityShare).toBe(1);
    expect(signal!.assessment).toContain("cannot tell");
    expect(signal!.assessment).not.toContain("hard workout");
  });

  it("returns null without HR", () => {
    const streams = buildStreams([easy(600)]);
    streams.heartrate = undefined;
    expect(computeHrSignal(streams)).toBeNull();
  });
});

describe("error handling", () => {
  it("throws on missing time stream", () => {
    expect(() => computeIntervalAnalysis({ time: [0], distance: [0] })).toThrow(
      IntervalAnalysisError,
    );
  });

  it("throws its own error when the distance stream has no real sample", () => {
    const streams = buildStreams([easy(600)]);
    streams.distance = streams.distance.map(() => null);
    expect(() => computeIntervalAnalysis(streams)).toThrow(
      IntervalAnalysisError,
    );
  });

  it("warns and reports low confidence without a moving stream or laps", () => {
    const streams = buildStreams([easy(600), work(190), easy(300)]);
    streams.moving = undefined;
    const analysis = computeIntervalAnalysis(streams);
    expect(analysis.warnings.join(" ")).toContain("No moving stream");
    expect(analysis.confidence).toBe("low");
    expect(analysis.isIntervals).toBe(false);
  });

  it("interpolates null distance samples instead of throwing or coercing to 0", () => {
    const streams = buildStreams([
      easy(600),
      stop(30),
      work(190),
      stop(90),
      work(190),
      stop(90),
      easy(300),
    ]);
    // A short mid-run dropout in the distance stream (not the leading/
    // trailing samples, which normalizeHillStreams' underlying
    // interpolateNulls holds flat rather than lerping).
    streams.distance[500] = null;
    streams.distance[501] = null;
    const analysis = computeIntervalAnalysis(streams);
    expect(analysis.reps).toHaveLength(2);
    // The interpolated distance keeps monotonic progress through the gap;
    // a rep spanning it does not read as 0 m or negative.
    for (const rep of analysis.reps) {
      expect(rep.distanceM).toBeGreaterThan(0);
    }
  });
});

describe("lapsShowRepSession (#582)", () => {
  type Row = [distance: number, seconds: number, gapSeconds?: number];
  const shows = (rows: Row[], type = "Run", labels?: string[]) =>
    lapsShowRepSession({
      type,
      icu_intervals: rows.map(([distance, moving_time, gap], i) => ({
        distance,
        moving_time,
        average_speed: distance / moving_time,
        gap: gap === undefined ? null : distance / gap,
        type: labels?.[i] ?? null,
      })),
    });
  const times = <T>(n: number, ...items: T[]) =>
    Array.from({ length: n }, () => items).flat();
  const session: Row[] = [
    [2000, 720],
    ...times<Row>(6, [1000, 240], [400, 160]),
    [1500, 540],
  ];

  it("sees a rep session on a run, and not on another sport", () => {
    expect(shows(session)).toBe(true);
    expect(shows(session, "Ride")).toBe(false);
  });

  it("sees short reps, and not strides after a steady run", () => {
    expect(
      shows([
        [2000, 720],
        ...times<Row>(8, [200, 40], [200, 100]),
        [1500, 540],
      ]),
    ).toBe(true);
    expect(
      shows([
        [7000, 2310],
        ...times<Row>(6, [100, 20], [100, 60]),
        [1000, 340],
      ]),
    ).toBe(false);
  });

  it("does not take a steady run cut by walk breaks for reps", () => {
    const rows: Row[] = [
      [2400, 864],
      [60, 55],
      [900, 322],
      [30, 28],
      [3000, 1086],
      [120, 100],
      [600, 215],
      [90, 80],
      [1800, 650],
    ];
    // 5 stretches and 6 slow laps, so the median lap is a slow one.
    const laps: Row[] = [...rows, [150, 110], [60, 45]];
    expect(shows(laps, "Run", times(11, "WORK"))).toBe(false);
  });

  it("does not take downhill kilometres for reps", () => {
    const rolling = [330, 300, 350, 300, 350, 300, 345, 330, 335];
    expect(shows(rolling.map((s): Row => [1000, s, 325]))).toBe(false);
    // Nothing to test the grade with: not called a session.
    expect(shows(rolling.map((s): Row => [1000, s]))).toBe(false);
    // 2 km laps are split by distance too.
    expect(
      shows(
        [660, 660, 600, 660, 602, 660, 660].map((s): Row => [2000, s, 655]),
      ),
    ).toBe(false);
  });

  it("keeps equal-length reps that hold on grade-adjusted speed, or by label", () => {
    const flat = [340, 240, 340, 240, 340, 240, 340];
    expect(shows(flat.map((s): Row => [1000, s, s]))).toBe(true);
    expect(
      shows(
        flat.map((s): Row => [1000, s]),
        "Run",
        flat.map((s) => (s === 240 ? "WORK" : "RECOVERY")),
      ),
    ).toBe(true);
  });
});

describe("lapsShowHardEffort and unsteadyRunKind (#662)", () => {
  type Row = [
    label: "WORK" | "RECOVERY" | null,
    distance: number,
    seconds: number,
    gap?: number,
  ];
  const run = (rows: Row[], type = "Run") => ({
    type,
    icu_intervals: rows.map(([label, distance, moving_time, gap]) => ({
      type: label,
      distance,
      moving_time,
      average_speed: distance / moving_time,
      gap: gap ?? null,
    })),
  });
  /** A 5 km time trial after a warm-up and four 20 s strides. */
  const timeTrial = (strides: number[]): Row[] => [
    ["WORK", 1584, 566],
    ...strides.flatMap((metres): Row[] => [
      ["WORK", metres, 20],
      ["RECOVERY", 105, 60],
    ]),
    ["RECOVERY", 425, 163],
    ["WORK", 4992, 1331],
    ["WORK", 1656, 613],
  ];

  it.each([
    ["even", [90, 90, 90, 90]],
    ["at the effort's pace", [75, 75, 75, 75]],
    ["uneven", [67, 87, 94, 90]],
    ["very fast", [120, 125, 130, 120]],
  ])("notes a time trial whose strides are %s", (_, strides) => {
    expect(unsteadyRunKind(run(timeTrial(strides)))).toBe("hard_effort");
    expect(unsteadyRunKind(run(timeTrial(strides), "Ride"))).toBeNull();
  });

  it("tests a time trial that the rep test alone takes for a session", () => {
    expect(lapsShowRepSession(run(timeTrial([75, 75, 75, 75])))).toBe(true);
  });

  it("keeps the rep note on long reps, also when one is the fastest by far", () => {
    const rows: Row[] = [
      ["WORK", 2500, 900],
      ["WORK", 2000, 520],
      ["RECOVERY", 300, 150],
      ["WORK", 2000, 480],
      ["RECOVERY", 1500, 560],
    ];
    expect(lapsShowHardEffort(run(rows))).toBe(true);
    expect(unsteadyRunKind(run(rows))).toBe("rep_session");
  });

  it("keeps the rep note on a rep session", () => {
    const rep: Row[] = [
      ["WORK", 1000, 240],
      ["RECOVERY", 400, 160],
    ];
    const rows: Row[] = [
      ["WORK", 2000, 720],
      ...[1, 2, 3, 4].flatMap(() => rep),
      ["WORK", 1500, 540],
    ];
    expect(unsteadyRunKind(run(rows))).toBe("rep_session");
  });

  it("does not note an easy run with strides or hill sprints", () => {
    const strides = [100, 100, 100, 100, 100, 100].flatMap((m): Row[] => [
      ["WORK", m, 20],
      ["RECOVERY", 100, 60],
    ]);
    // Straight home, with an easy cool-down, and with a much slower one.
    for (const after of [[], [["WORK", 1000, 340]], [["WORK", 1500, 600]]]) {
      const rows = [["WORK", 7000, 2310], ...strides, ...after] as Row[];
      expect(unsteadyRunKind(run(rows))).toBeNull();
    }
  });

  it("does not note an easy run with a walk at the end or in the middle", () => {
    expect(
      unsteadyRunKind(
        run([
          ["WORK", 6000, 2000],
          ["RECOVERY", 110, 70],
        ]),
      ),
    ).toBeNull();
    expect(
      unsteadyRunKind(
        run([
          ["WORK", 3000, 1000],
          ["RECOVERY", 300, 240],
          ["WORK", 3000, 990],
        ]),
      ),
    ).toBeNull();
  });

  it("does not note a short fast lap", () => {
    expect(
      unsteadyRunKind(
        run([
          ["WORK", 9000, 3000],
          ["RECOVERY", 100, 60],
          ["WORK", 800, 200],
          ["WORK", 1000, 340],
        ]),
      ),
    ).toBeNull();
  });

  it("needs both labels, and an effort faster on grade-adjusted speed too", () => {
    const rows = (gap: (number | undefined)[]): Row[] => [
      ["WORK", 2500, 900, gap[0]],
      ["RECOVERY", 100, 60, gap[1]],
      ["WORK", 5000, 1400, gap[2]],
      ["WORK", 2000, 720, gap[3]],
    ];
    const none = [undefined, undefined, undefined, undefined];
    expect(lapsShowHardEffort(run(rows(none)))).toBe(true);
    expect(lapsShowHardEffort(run(rows([2.8, 1.7, 3.6, 2.8])))).toBe(true);
    // Uphill out, downhill back: one effort on the grade-adjusted speed.
    expect(lapsShowHardEffort(run(rows([3.2, 1.7, 3.2, 3.2])))).toBe(false);
    const unlabelled = rows(none).map(([, ...rest]): Row => [null, ...rest]);
    expect(lapsShowHardEffort(run(unlabelled))).toBe(false);
  });

  it("does not take a downhill km on equal laps for an effort", () => {
    const km = (s: number, label: "WORK" | "RECOVERY" = "WORK"): Row => [
      label,
      1000,
      s,
    ];
    expect(
      lapsShowHardEffort(
        run([km(340), km(345, "RECOVERY"), km(280), km(340), km(342)]),
      ),
    ).toBe(false);
  });
});
