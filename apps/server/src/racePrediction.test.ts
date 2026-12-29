import { describe, expect, it } from "vitest";
import paceCurvesFixture from "./__fixtures__/intervals/pace-curves.json";
import { type IntervalsAthletePaceCurves } from "./intervalsClient";
import {
  buildSplits,
  CS_MODEL_MAX_SECONDS,
  CS_MODEL_MIN_SECONDS,
  criticalSpeedModel,
  criticalSpeedPredict,
  dropImpossibleEfforts,
  extrapolationWeight,
  formatRaceTime,
  gradeConfidence,
  isWithinCriticalSpeedValidity,
  leaveOutEasyRuns,
  MIN_SOURCE_DISTANCE_M,
  NEGATIVE_SPLIT_PCT,
  paceCurveSourceEfforts,
  parseGoalTime,
  parseGoalTimeForDistance,
  predictRace,
  RACE_DISTANCES,
  RACE_WEIGHT,
  recencyWeight,
  riegelPredict,
  type SourceEffort,
  STANDARD_TARGETS,
  selectSourceEfforts,
} from "./racePrediction";
import { addDays } from "./utils/localDate";

const REFERENCE = "2026-07-28";

const effort = (over: Partial<SourceEffort> = {}): SourceEffort => ({
  name: "10K",
  distanceMeters: 10000,
  elapsedSeconds: 2400, // 40:00
  date: "2026-07-01",
  activityId: "1",
  activityName: "Morning Run",
  ...over,
});

describe("riegelPredict", () => {
  it("returns the source time at the source distance", () => {
    expect(riegelPredict(1200, 5000, 5000)).toBeCloseTo(1200, 6);
  });

  it("applies T2 = T1 * (D2/D1)^1.06", () => {
    // A 20:00 5K predicts 10K at 1200 * 2^1.06 = 2502.6s ≈ 41:43.
    expect(riegelPredict(1200, 5000, 10000)).toBeCloseTo(1200 * 2 ** 1.06, 6);
  });

  it("predicts a faster pace at a shorter distance", () => {
    // Halving the distance takes *less* than half the time: the shorter race
    // is run at a quicker pace, which is the whole point of the exponent.
    const half = riegelPredict(2400, 10000, 5000)!;
    expect(half).toBeLessThan(1200);
    expect(half).toBeGreaterThan(1000);
    // And the round trip back out again recovers the original time.
    expect(riegelPredict(half, 5000, 10000)).toBeCloseTo(2400, 6);
  });

  it("returns null for degenerate inputs", () => {
    expect(riegelPredict(0, 5000, 10000)).toBeNull();
    expect(riegelPredict(1200, 0, 10000)).toBeNull();
    expect(riegelPredict(1200, 5000, 0)).toBeNull();
    expect(riegelPredict(Number.NaN, 5000, 10000)).toBeNull();
  });
});

describe("recencyWeight", () => {
  it("halves every half-life", () => {
    expect(recencyWeight(0)).toBeCloseTo(1, 6);
    expect(recencyWeight(90)).toBeCloseTo(0.5, 6);
    expect(recencyWeight(180)).toBeCloseTo(0.25, 6);
  });

  it("floors so an ancient effort still counts for something", () => {
    expect(recencyWeight(100_000)).toBeGreaterThan(0);
  });
});

describe("extrapolationWeight", () => {
  it("is 1 at the same distance and symmetric in log space", () => {
    expect(extrapolationWeight(10000, 10000)).toBeCloseTo(1, 6);
    expect(extrapolationWeight(5000, 10000)).toBeCloseTo(
      extrapolationWeight(10000, 5000),
      6,
    );
  });

  it("falls off as the extrapolation widens", () => {
    const near = extrapolationWeight(10000, 21097.5);
    const far = extrapolationWeight(5000, 42195);
    expect(near).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(0);
  });
});

describe("selectSourceEfforts", () => {
  it("drops efforts shorter than the Riegel floor", () => {
    const selected = selectSourceEfforts(
      [
        effort({ name: "400m", distanceMeters: 400, elapsedSeconds: 70 }),
        effort({ name: "1K", distanceMeters: 1000, elapsedSeconds: 200 }),
        effort({ name: "1 mile", distanceMeters: 1609, elapsedSeconds: 330 }),
      ],
      REFERENCE,
    );

    expect(selected.map((s) => s.name)).toEqual(["1 mile"]);
    expect(MIN_SOURCE_DISTANCE_M).toBe(1500);
  });

  it("keeps only the fastest effort per distance", () => {
    const selected = selectSourceEfforts(
      [
        effort({ elapsedSeconds: 2400, activityId: "fast" }),
        effort({ elapsedSeconds: 2600, activityId: "slow" }),
      ],
      REFERENCE,
    );

    expect(selected).toHaveLength(1);
    expect(selected[0]?.activityId).toBe("fast");
  });

  it("adds a recent effort when the outright best is stale", () => {
    const selected = selectSourceEfforts(
      [
        effort({
          elapsedSeconds: 2300,
          date: "2025-01-01",
          activityId: "old-pr",
        }),
        effort({
          elapsedSeconds: 2500,
          date: "2026-07-10",
          activityId: "recent",
        }),
      ],
      REFERENCE,
    );

    expect(selected.map((s) => s.activityId).sort()).toEqual([
      "old-pr",
      "recent",
    ]);
  });

  it("does not add a second candidate when the best is already recent", () => {
    const selected = selectSourceEfforts(
      [
        effort({ elapsedSeconds: 2300, date: "2026-07-20", activityId: "pr" }),
        effort({
          elapsedSeconds: 2500,
          date: "2026-07-10",
          activityId: "slower",
        }),
      ],
      REFERENCE,
    );

    expect(selected.map((s) => s.activityId)).toEqual(["pr"]);
  });

  it("buckets near-identical distances together and sorts by distance", () => {
    const selected = selectSourceEfforts(
      [
        effort({
          distanceMeters: 21097.5,
          elapsedSeconds: 5400,
          name: "Half",
          activityId: "half",
        }),
        effort({
          distanceMeters: 5000,
          elapsedSeconds: 1200,
          name: "5K",
          activityId: "5k-fast",
        }),
        effort({
          distanceMeters: 5000.4,
          elapsedSeconds: 1300,
          name: "5K",
          activityId: "5k-slow",
        }),
      ],
      REFERENCE,
    );

    expect(selected.map((s) => s.distanceMeters)).toEqual([5000, 21097.5]);
  });

  it("keeps one effort per run, its best by Riegel's formula, and how far the run went", () => {
    // A pace curve holds a long run's best time at every distance it
    // covered: 40 points from one 42 km run that held 5:10/km to 27 km,
    // then faded to 6:40/km.
    const longRun = Array.from({ length: 40 }, (_, i) => {
      const km = i + 3;
      const seconds = km <= 27 ? km * 310 : 27 * 310 + (km - 27) * 400;
      return effort({
        name: `${km * 1000} m`,
        distanceMeters: km * 1000,
        elapsedSeconds: seconds,
        activityId: "long-run",
      });
    });

    const selected = selectSourceEfforts(longRun, REFERENCE);

    expect(selected).toHaveLength(1);
    // Even pacing makes the longest point the strongest, until the fade.
    expect(selected[0]?.distanceMeters).toBe(27000);
    expect(selected[0]?.longestMeters).toBe(42000);
  });

  it("keeps a race flag on the effort it selects", () => {
    const selected = selectSourceEfforts(
      [effort({ activityId: "race", race: true })],
      REFERENCE,
    );

    expect(selected[0]?.race).toBe(true);
  });
});

describe("predictRace", () => {
  it("returns null when nothing can be extrapolated", () => {
    expect(predictRace([], 21097.5, "half marathon", REFERENCE)).toBeNull();
  });

  it("predicts from a single source and reports it as primary", () => {
    const prediction = predictRace(
      [effort({ elapsedSeconds: 2400 })],
      21097.5,
      "half marathon",
      REFERENCE,
    )!;

    expect(prediction.label).toBe("half marathon");
    expect(prediction.predictedSeconds).toBe(
      Math.round(riegelPredict(2400, 10000, 21097.5)!),
    );
    expect(prediction.primary.source.activityId).toBe("1");
    expect(prediction.spread).toBeNull();
    expect(prediction.contributions).toHaveLength(1);
  });

  it("weights the nearer distance above the far extrapolation", () => {
    const prediction = predictRace(
      [
        effort({ name: "5K", distanceMeters: 5000, elapsedSeconds: 1200 }),
        effort({ name: "10K", distanceMeters: 10000, elapsedSeconds: 2400 }),
      ],
      21097.5,
      "half marathon",
      REFERENCE,
    )!;

    // Same date, so extrapolation distance is the only differentiator.
    expect(prediction.primary.source.name).toBe("10K");
    expect(prediction.contributions[0]!.weight).toBeGreaterThan(
      prediction.contributions[1]!.weight,
    );
  });

  it("weights a recent effort above an equally-distant stale one", () => {
    const prediction = predictRace(
      [
        effort({ date: "2024-01-01", activityId: "stale" }),
        effort({
          distanceMeters: 10001,
          date: "2026-07-20",
          activityId: "fresh",
        }),
      ],
      21097.5,
      "half marathon",
      REFERENCE,
    )!;

    expect(prediction.primary.source.activityId).toBe("fresh");
  });

  it("lands the consensus between the individual estimates", () => {
    const prediction = predictRace(
      [
        effort({ name: "5K", distanceMeters: 5000, elapsedSeconds: 1140 }),
        effort({ name: "10K", distanceMeters: 10000, elapsedSeconds: 2500 }),
      ],
      21097.5,
      "half marathon",
      REFERENCE,
    )!;

    expect(prediction.predictedSeconds).toBeGreaterThanOrEqual(
      prediction.spread!.fastestSeconds,
    );
    expect(prediction.predictedSeconds).toBeLessThanOrEqual(
      prediction.spread!.slowestSeconds,
    );
    expect(prediction.spread!.rangeSeconds).toBe(
      prediction.spread!.slowestSeconds - prediction.spread!.fastestSeconds,
    );
  });

  it("derives km pace from the consensus time", () => {
    const prediction = predictRace(
      [effort({ elapsedSeconds: 2400 })],
      10000,
      "10km",
      REFERENCE,
    )!;

    expect(prediction.predictedSeconds).toBe(2400);
    expect(prediction.paceSecPerKm).toBe(240);
  });

  it("weights a race RACE_WEIGHT times an otherwise identical training run", () => {
    const prediction = predictRace(
      [
        effort({ activityId: "training" }),
        effort({ activityId: "race", race: true }),
      ],
      21097.5,
      "half marathon",
      REFERENCE,
    )!;

    const [race, training] = prediction.contributions;
    expect(race?.source.activityId).toBe("race");
    expect(race?.raceWeight).toBe(RACE_WEIGHT);
    expect(training?.raceWeight).toBe(1);
    expect(race!.weight).toBeCloseTo(training!.weight * RACE_WEIGHT, 2);
  });

  it("lets a recent 10K race outweigh a long training run's segments", () => {
    // What the pace curve holds for these two runs: the race owns every
    // point up to 10 km, the slower long run every point from 11 to 30 km,
    // 21 km included.
    const points = (
      activityId: string,
      fromKm: number,
      toKm: number,
      secPerKm: number,
      over: Partial<SourceEffort>,
    ) =>
      Array.from({ length: toKm - fromKm + 1 }, (_, i) =>
        effort({
          name: `${(fromKm + i) * 1000} m`,
          distanceMeters: (fromKm + i) * 1000,
          elapsedSeconds: (fromKm + i) * secPerKm,
          activityId,
          ...over,
        }),
      );
    const efforts = [
      ...points("race-10k", 2, 10, 250, { date: "2026-07-14", race: true }),
      ...points("long-run", 11, 30, 330, { date: "2026-07-21" }),
    ];

    const prediction = predictRace(
      selectSourceEfforts(efforts, REFERENCE),
      21097.5,
      "half marathon",
      REFERENCE,
    )!;

    // Counted point by point, as 2.0.0 did, the long run's 21 km split led
    // and its 20 points outvoted the race. As one run, it does not.
    expect(prediction.contributions).toHaveLength(2);
    expect(prediction.primary.source.activityId).toBe("race-10k");
  });
});

describe("leaving out easy runs (#578)", () => {
  /** A run `days` before REFERENCE, at an even pace or in a set time. */
  const runOf = (
    activityId: string,
    km: number,
    seconds: number,
    days: number,
    over: Partial<SourceEffort> = {},
  ) =>
    effort({
      name: `${km * 1000} m`,
      distanceMeters: km * 1000,
      elapsedSeconds: seconds,
      date: addDays(REFERENCE, -days),
      activityId,
      activityName: activityId,
      ...over,
    });

  const predict = (
    efforts: SourceEffort[],
    label: keyof typeof RACE_DISTANCES,
  ) => {
    const pool = leaveOutEasyRuns(
      selectSourceEfforts(efforts, REFERENCE),
      REFERENCE,
    );
    const prediction = predictRace(
      pool.used,
      RACE_DISTANCES[label],
      label,
      REFERENCE,
      { ...pool, efforts },
    )!;
    return { ...pool, prediction };
  };

  const ids = (efforts: SourceEffort[]) => efforts.map((e) => e.activityId);

  const HARD_5K = runOf("hard-5k", 5, 1200, 10);
  const EASY = [12, 14, 15, 16, 18, 21].map((km, i) =>
    runOf(`easy-${km}`, km, km * 330, 12 + i * 7),
  );

  it("predicts a 5 km no slower than last week's 20:00 beside six easy runs", () => {
    const { used, leftOut, prediction } = predict([HARD_5K, ...EASY], "5km");

    expect(ids(used)).toEqual(["hard-5k"]);
    expect(leftOut).toHaveLength(6);
    expect(prediction.predictedSeconds).toBe(1200);
  });

  it("grades a distance only easy runs covered low, and says how far they went", () => {
    const { prediction } = predict([HARD_5K, ...EASY], "half marathon");
    const notes = prediction.confidenceNotes.join(" ");

    expect(prediction.confidence).toBe("low");
    expect(notes).toContain(
      "beyond your longest effort counted as hard (5 km)",
    );
    expect(notes).toContain("longest run (21 km) was left out as easy");
    expect(notes).not.toContain("longest recorded effort");
  });

  it("says so when the only hard effort is far longer than the race", () => {
    const { prediction } = predict(
      [
        runOf("hard-half", 21.0975, 5400, 10),
        runOf("easy-5k", 5, 1500, 5),
        runOf("easy-6k", 6, 1850, 8),
      ],
      "5km",
    );

    expect(prediction.confidence).not.toBe("high");
    expect(prediction.confidenceNotes.join(" ")).toContain(
      "No hard effort near this distance",
    );
  });

  it.each([
    ["a half as strong as the 5 km", 21.0975, 5580],
    ["a half by an athlete who fades", 21.0975, 6240],
    ["a marathon by an athlete who fades", 42.195, 13800],
    ["a slightly slower 10 km", 10, 2650],
  ])("keeps %s", (_, km, seconds) => {
    const { leftOut } = predict(
      [HARD_5K, runOf("long", km, seconds, 20)],
      "half marathon",
    );
    expect(leftOut).toEqual([]);
  });

  it("uses an easy training load to settle a long run that pace alone cannot", () => {
    // 30 km at 5:05 /km: a poor maximal effort, or a brisk easy run.
    const long = (loadPerHour?: number) =>
      predict(
        [HARD_5K, runOf("long", 30, 9150, 20, { loadPerHour })],
        "marathon",
      ).leftOut;

    expect(long()).toEqual([]);
    expect(long(90)).toEqual([]);
    expect(ids(long(58))).toEqual(["long"]);
  });

  it("does not drop a run at a near distance on its load alone", () => {
    const { leftOut } = predict(
      [HARD_5K, runOf("10k", 10, 2600, 20, { loadPerHour: 50 })],
      "10km",
    );
    expect(leftOut).toEqual([]);
  });

  it("never leaves out a race, however slow", () => {
    const { leftOut } = predict(
      [HARD_5K, runOf("pacing", 21.0975, 7600, 20, { race: true })],
      "half marathon",
    );
    expect(leftOut).toEqual([]);
  });

  it("does not judge recent runs against a PR from two years ago", () => {
    const { used, leftOut, slowSideNote } = predict(
      [runOf("old-pr", 5, 1050, 730), HARD_5K, runOf("10k", 10, 2520, 20)],
      "10km",
    );

    expect(leftOut).toEqual([]);
    expect(ids(used)).toContain("hard-5k");
    expect(slowSideNote).toMatch(/slow-side estimate/);
    expect(slowSideNote).toContain(addDays(REFERENCE, -730));
  });

  it("judges against the newest 90 days of running after a layoff", () => {
    const { leftOut } = predict(
      [
        runOf("hard-5k", 5, 1200, 130),
        runOf("easy-long", 18, 18 * 330, 120),
        runOf("older", 10, 2400, 700),
      ],
      "10km",
    );
    expect(ids(leftOut)).toEqual(["easy-long"]);
  });

  it("calls it a layoff only when the newest run is more than 90 days old", () => {
    // 10 km at 6:00 /km after a 5 km at 4:00 /km: easy beside it.
    const judge = (newestDays: number) =>
      predict(
        [runOf("newest", 10, 3600, newestDays), runOf("best", 5, 1200, 150)],
        "10km",
      );

    const recent = judge(90);
    expect(recent.leftOut).toEqual([]);
    expect(recent.slowSideNote).toContain(
      `slower than your best from ${addDays(REFERENCE, -150)}`,
    );
    const laidOff = judge(91);
    expect(ids(laidOff.leftOut)).toEqual(["newest"]);
    expect(laidOff.slowSideNote).toBeNull();
  });

  it("still predicts when every recent run has an easy load, on the slow side", () => {
    const easy = EASY.map((run) => ({ ...run, loadPerHour: 55 }));
    const { prediction, slowSideNote } = predict(easy, "10km");

    expect(prediction.predictedSeconds).toBeGreaterThan(0);
    expect(slowSideNote).toMatch(/slow-side estimate/);
    expect(prediction.confidence).not.toBe("high");
    expect(prediction.confidenceNotes).toContain(slowSideNote);

    // An unknown load, or one race, is not evidence that all was easy.
    expect(predict(EASY, "10km").slowSideNote).toBeNull();
    expect(
      predict([{ ...easy[0]!, race: true }, ...easy.slice(1)], "10km")
        .slowSideNote,
    ).toBeNull();
  });

  it("reads no load as unknown, and needs an easy load on the best run", () => {
    const easy = EASY.map((run) => ({ ...run, loadPerHour: 55 }));
    const last = easy.length - 1;
    // One unknown among easy runs that are no slower does not cancel the note.
    expect(
      predict(
        easy.map((run, i) =>
          i === 0 ? { ...run, loadPerHour: undefined } : run,
        ),
        "10km",
      ).slowSideNote,
    ).toMatch(/slow-side/);
    // The best run (the longest, at an even pace) is the one that must be easy.
    expect(
      predict(
        easy.map((run, i) =>
          i === last ? { ...run, loadPerHour: undefined } : run,
        ),
        "10km",
      ).slowSideNote,
    ).toBeNull();
  });

  it("does not read a hard 5 km inside a long easy run as easy", () => {
    const inside = { ...HARD_5K, loadPerHour: 58, activitySeconds: 5400 };
    const { slowSideNote } = predict([inside, ...EASY], "5km");
    expect(slowSideNote).toBeNull();
  });

  it("leaves out a slower runner's long runs when their load is easy", () => {
    // 30:00 for 5 km, easy runs at 7:00 /km: all within 10% by Riegel.
    const { used, prediction } = predict(
      [
        runOf("hard-5k", 5, 1800, 10, { loadPerHour: 105 }),
        ...[14, 16, 18, 21].map((km) =>
          runOf(`easy-${km}`, km, km * 420, 20, { loadPerHour: 58 }),
        ),
      ],
      "10km",
    );
    expect(ids(used)).toEqual(["hard-5k"]);
    expect(prediction.predictedSeconds).toBe(3753);
  });

  it("does not take a high load as proof of a hard run", () => {
    // With a low threshold setting, easy long runs score 85 an hour.
    const easy = EASY.map((run) => ({ ...run, loadPerHour: 85 }));
    expect(predict([HARD_5K, ...easy], "5km").leftOut).toHaveLength(6);
  });

  it("drops a whole activity faster than world-record level, of any age", () => {
    const real = runOf("10k", 10, 2500, 12);
    for (const days of [5, 400]) {
      const { efforts, impossible } = dropImpossibleEfforts([
        runOf("bad-gps", 5, 750, days),
        runOf("bad-gps", 10, 2000, days, { race: true }),
        real,
      ]);
      expect(ids(impossible)).toEqual(["bad-gps"]);
      expect(impossible[0]?.distanceMeters).toBe(5000);
      expect(efforts).toEqual([real]);
    }
  });

  it("keeps a real 5 km that is far better than every easy run", () => {
    // 17:00 beside easy runs at 5:30 /km is over 1.5 times better.
    const runs = [
      runOf("hard-5k", 5, 1020, 7),
      runOf("easy-10", 10, 3300, 10),
      runOf("easy-16", 16, 5360, 14),
    ];
    const { efforts, impossible } = dropImpossibleEfforts(runs);
    expect(impossible).toEqual([]);
    expect(predict(efforts, "5km").prediction.predictedSeconds).toBe(1020);
  });

  it("gives no older best when the older run was easy too", () => {
    const easy = { loadPerHour: 55 };
    const { slowSideNote, olderBest } = predict(
      [
        runOf("new", 10, 3600, 10, easy),
        runOf("newer", 8, 2896, 20, easy),
        runOf("old", 12, 4464, 120, easy),
      ],
      "10km",
    );
    expect(slowSideNote).toMatch(/slow-side/);
    expect(olderBest).toBeNull();
  });

  it("returns empty lists for no sources", () => {
    expect(leaveOutEasyRuns([], REFERENCE)).toEqual({
      used: [],
      leftOut: [],
      reference: null,
      slowSideNote: null,
      olderBest: null,
    });
  });

  describe("the floor", () => {
    it("never predicts slower than a time run at the distance in 90 days", () => {
      // The 10 km race is 6% off the 5 km, and leads by its weight.
      const { prediction } = predict(
        [HARD_5K, runOf("race-10k", 10, 2650, 20, { race: true })],
        "5km",
      );

      expect(prediction.predictedSeconds).toBe(1200);
      expect(prediction.paceSecPerKm).toBe(240);
      expect(prediction.primary.source.activityId).toBe("hard-5k");
      expect(prediction.confidenceNotes.join(" ")).toContain(
        `You ran this distance in 20:00 on ${HARD_5K.date}`,
      );
    });

    it("reads the time before each run is cut to one point", () => {
      // One race holds both points. Its 10 km is the better one, so the
      // 5 km split survives only in the raw efforts.
      const { used, prediction } = predict(
        [
          runOf("race", 5, 1230, 10, { race: true }),
          runOf("race", 10, 2480, 10, { race: true }),
          runOf("slow-half", 21.0975, 6900, 5, { race: true }),
        ],
        "5km",
      );

      expect(used.map((s) => s.distanceMeters)).toEqual([10000, 21097.5]);
      expect(prediction.predictedSeconds).toBe(1230);
      expect(prediction.primary.source.distanceMeters).toBe(5000);
      const spread = prediction.spread!;
      expect(spread.fastestSeconds).toBeLessThanOrEqual(1230);
      expect(spread.slowestSeconds).toBeGreaterThanOrEqual(1230);
      // The note and the spread field state the same percentage.
      expect(prediction.confidenceNotes.join(" ")).toContain(
        `disagree by ${Math.round((spread.rangeSeconds / 1230) * 100)}%`,
      );
    });

    it("ignores a time older than 90 days", () => {
      const { prediction } = predict(
        [
          runOf("old", 5, 1100, 91),
          runOf("race-10k", 10, 2650, 20, { race: true }),
        ],
        "5km",
      );
      expect(prediction.predictedSeconds).toBeGreaterThan(1100);
    });

    it("does not slow a prediction that is already faster", () => {
      const { prediction } = predict(
        [runOf("5k", 5, 1300, 10), runOf("10k", 10, 2500, 10)],
        "5km",
      );
      expect(prediction.predictedSeconds).toBeLessThan(1300);
      expect(prediction.confidenceNotes.join(" ")).not.toContain("You ran");
    });
  });
});

describe("gradeConfidence", () => {
  const contribution = (over: Record<string, unknown> = {}) => ({
    source: effort(),
    predictedSeconds: 5400,
    ageDays: 10,
    recencyWeight: 0.9,
    extrapolationWeight: 0.5,
    raceWeight: 1,
    weight: 0.45,
    ...over,
  });

  it("is low with no contributions at all", () => {
    expect(gradeConfidence([], 21097.5, 5400).confidence).toBe("low");
  });

  it("is medium on a single source even when everything else is ideal", () => {
    const graded = gradeConfidence([contribution()], 10000, 5400);
    expect(graded.confidence).toBe("medium");
    expect(graded.notes.join(" ")).toContain("Only one usable effort");
  });

  it("is high when several recent, nearby, agreeing efforts back it", () => {
    const graded = gradeConfidence(
      [
        contribution(),
        contribution({
          predictedSeconds: 5450,
          source: effort({ activityId: "2" }),
        }),
      ],
      10000,
      5400,
    );
    expect(graded.confidence).toBe("high");
  });

  it("drops to low when extrapolating far past the longest effort", () => {
    const graded = gradeConfidence(
      [contribution(), contribution({ predictedSeconds: 5400 })],
      42195,
      5400,
    );
    expect(graded.confidence).toBe("low");
    expect(graded.notes.join(" ")).toContain("beyond your longest");
  });

  it("drops to low on a very stale driving effort", () => {
    const graded = gradeConfidence(
      [
        contribution({ ageDays: 400 }),
        contribution({ predictedSeconds: 5410 }),
      ],
      10000,
      5400,
    );
    expect(graded.confidence).toBe("low");
    expect(graded.notes.join(" ")).toContain("400 days old");
  });

  it("drops to low when the sources wildly disagree", () => {
    const graded = gradeConfidence(
      [
        contribution({ predictedSeconds: 4500 }),
        contribution({
          predictedSeconds: 6500,
          source: effort({ activityId: "2" }),
        }),
      ],
      10000,
      5400,
    );
    expect(graded.confidence).toBe("low");
    expect(graded.notes.join(" ")).toContain("disagree");
  });

  it("counts sources by run, so 40 points from one run cannot grade high", () => {
    // Recent, at the target distance, and in close agreement: every rule
    // but the single-source one would pass.
    const oneRun = Array.from({ length: 40 }, (_, i) =>
      contribution({
        predictedSeconds: 5400 + i,
        source: effort({ distanceMeters: 8000 + i * 100 }),
      }),
    );

    const graded = gradeConfidence(oneRun, 10000, 5420);

    expect(graded.confidence).toBe("medium");
    expect(graded.notes.join(" ")).toContain("Only one usable effort");
    expect(graded.notes.join(" ")).not.toContain("agree");
  });

  it("measures a stretch against how far the run went, not the point chosen for it", () => {
    const segment = (longestMeters?: number) =>
      contribution({
        source: effort({ distanceMeters: 27000, longestMeters }),
      });
    const other = contribution({ source: effort({ activityId: "2" }) });

    const coveredTheDistance = gradeConfidence(
      [segment(42195), other],
      42195,
      5400,
    );
    const didNot = gradeConfidence([segment(), other], 42195, 5400);

    expect(coveredTheDistance.notes.join(" ")).not.toContain("beyond");
    expect(didNot.notes.join(" ")).toContain("beyond your longest");
  });

  it("never promotes back up after a demotion", () => {
    const graded = gradeConfidence(
      [contribution({ ageDays: 400 })],
      42195,
      5400,
    );
    expect(graded.confidence).toBe("low");
  });
});

describe("buildSplits", () => {
  it("splits an even 10K into ten equal kilometres", () => {
    const plan = buildSplits(2400, 10000, "km");

    expect(plan.splits).toHaveLength(10);
    expect(plan.splits.every((s) => Math.round(s.splitSeconds) === 240)).toBe(
      true,
    );
    expect(plan.splits.at(-1)?.cumulativeSeconds).toBeCloseTo(2400, 6);
    expect(plan.splits.at(-1)?.cumulativeMeters).toBe(10000);
  });

  it("ends a marathon with the 195 m partial split", () => {
    const plan = buildSplits(10800, RACE_DISTANCES.marathon, "km");

    expect(plan.splits).toHaveLength(43);
    const last = plan.splits.at(-1)!;
    expect(last.segmentMeters).toBeCloseTo(195, 1);
    expect(last.splitSeconds).toBeLessThan(plan.splits[0]!.splitSeconds);
    // The partial's pace is stated per full km so it stays comparable.
    // 3:00:00 for 42.195 km is 4:16 /km.
    expect(last.paceSecPerUnit).toBe(256);
    expect(last.cumulativeSeconds).toBeCloseTo(10800, 0);
  });

  it("preserves the total under a negative split", () => {
    const even = buildSplits(5400, 21097.5, "km");
    const negative = buildSplits(5400, 21097.5, "km", NEGATIVE_SPLIT_PCT);

    expect(negative.splits.at(-1)!.cumulativeSeconds).toBeCloseTo(
      even.splits.at(-1)!.cumulativeSeconds,
      3,
    );
  });

  it("runs the first half slower and the second half faster", () => {
    const plan = buildSplits(5400, 21097.5, "km", NEGATIVE_SPLIT_PCT);
    const first = plan.splits[0]!;
    const last = plan.splits.at(-2)!; // -1 is the 97.5 m partial

    expect(first.paceSecPerUnit).toBeGreaterThan(last.paceSecPerUnit);
  });

  it("keeps the straddling split correct rather than snapping it to a half", () => {
    // Half marathon halfway is 10548.75 m, inside km 11.
    const plan = buildSplits(5400, 21097.5, "km", NEGATIVE_SPLIT_PCT);
    const straddling = plan.splits[10]!;
    const before = plan.splits[9]!;
    const after = plan.splits[11]!;

    // The straddling km is a blend: slower than the fast half, faster than
    // the slow half.
    expect(straddling.paceSecPerUnit).toBeLessThan(before.paceSecPerUnit);
    expect(straddling.paceSecPerUnit).toBeGreaterThan(after.paceSecPerUnit);
  });

  it("returns an empty table for degenerate inputs", () => {
    expect(buildSplits(0, 10000, "km").splits).toEqual([]);
    expect(buildSplits(2400, 0, "km").splits).toEqual([]);
  });
});

describe("parseGoalTimeForDistance", () => {
  const read = (input: string, km: number) =>
    parseGoalTimeForDistance(input, km * 1000);

  it("reads a two-part time faster than world-record pace as H:MM (#301)", () => {
    expect(read("1:45", 21.0975)).toEqual({ seconds: 6300, readAsHmm: true });
    expect(read("3:30", 42.195)).toEqual({ seconds: 12600, readAsHmm: true });
  });

  it("keeps M:SS when the pace is plausible", () => {
    expect(read("17:30", 5)).toEqual({ seconds: 1050, readAsHmm: false });
    expect(read("45:30", 10)).toEqual({ seconds: 2730, readAsHmm: false });
    expect(read("75:30", 21.0975)).toEqual({ seconds: 4530, readAsHmm: false });
  });

  it("leaves three-part, shorthand and unreadable goals to parseGoalTime", () => {
    expect(read("1:45:00", 21.0975)).toEqual({
      seconds: 6300,
      readAsHmm: false,
    });
    expect(read("1h45m", 21.0975)).toEqual({ seconds: 6300, readAsHmm: false });
    expect(read("0:00", 10)).toBeNull();
    expect(read("soon", 10)).toBeNull();
  });

  it("does not reinterpret without a distance", () => {
    expect(parseGoalTimeForDistance("1:45", 0)).toEqual({
      seconds: 105,
      readAsHmm: false,
    });
  });
});

describe("parseGoalTime", () => {
  it("parses H:MM:SS and MM:SS", () => {
    expect(parseGoalTime("1:45:00")).toBe(6300);
    expect(parseGoalTime("45:30")).toBe(2730);
    expect(parseGoalTime("  20:00 ")).toBe(1200);
    // MM:SS past an hour, as the tool's own error message invites (#226).
    expect(parseGoalTime("75:30")).toBe(4530);
    expect(parseGoalTime("90:00")).toBe(5400);
    expect(parseGoalTime("210:00")).toBe(12600);
  });

  it("parses the h/m/s shorthand", () => {
    expect(parseGoalTime("1h45m")).toBe(6300);
    expect(parseGoalTime("90m")).toBe(5400);
    expect(parseGoalTime("3h")).toBe(10800);
    expect(parseGoalTime("2h30m15s")).toBe(9015);
  });

  it("parses a bare number of seconds", () => {
    expect(parseGoalTime("5400")).toBe(5400);
  });

  it("rejects nonsense and out-of-range components", () => {
    expect(parseGoalTime("")).toBeNull();
    expect(parseGoalTime("soon")).toBeNull();
    expect(parseGoalTime("1:75:00")).toBeNull();
    expect(parseGoalTime("45:75")).toBeNull();
    expect(parseGoalTime("1:075:00")).toBeNull();
    expect(parseGoalTime("0")).toBeNull();
  });

  it("rejects a zero time in every form, as it does a bare 0", () => {
    expect(parseGoalTime("0:00")).toBeNull();
    expect(parseGoalTime("00:00:00")).toBeNull();
    expect(parseGoalTime("0h")).toBeNull();
  });
});

describe("formatters", () => {
  it("formats race times with padded components", () => {
    expect(formatRaceTime(2400)).toBe("40:00");
    expect(formatRaceTime(6300)).toBe("1:45:00");
    expect(formatRaceTime(3661)).toBe("1:01:01");
    expect(formatRaceTime(-5)).toBe("0:00");
  });
});

describe("paceCurveSourceEfforts", () => {
  const curves = (
    over: Partial<IntervalsAthletePaceCurves> = {},
  ): IntervalsAthletePaceCurves =>
    ({
      list: [
        {
          id: "all",
          distance: [1000, 5000, 10000],
          values: [200, 1100, 2400],
          activity_id: ["i1", "i2", "i3"],
        },
        {
          id: "90d",
          distance: [1000, 5000, 10000],
          values: [205, 1150, null],
          activity_id: ["i4", "i5", null],
        },
      ],
      activities: {
        i1: { id: "i1", name: "1K race", start_date_local: "2024-01-01" },
        i2: { id: "i2", name: "5K race", start_date_local: "2024-02-01" },
        i3: { id: "i3", name: "10K race", start_date_local: "2024-03-01" },
        i4: { id: "i4", name: "Recent 1K", start_date_local: "2026-06-01" },
        i5: { id: "i5", name: "Recent 5K", start_date_local: "2026-06-15" },
      },
      ...over,
    }) as unknown as IntervalsAthletePaceCurves;

  // Mirrors how a caller finds each curve once and threads it to both
  // paceCurveSourceEfforts and criticalSpeedModel.
  const effortsFor = (c: IntervalsAthletePaceCurves) =>
    paceCurveSourceEfforts(
      c.activities,
      c.list.find((item) => item.id === "all"),
      c.list.find((item) => item.id === "90d"),
    );

  it("maps both curves' points to source efforts, dropping points under the Riegel floor", () => {
    const efforts = effortsFor(curves());

    // 1000 m is under MIN_SOURCE_DISTANCE_M (1500) on both curves.
    expect(
      efforts.every((e) => e.distanceMeters >= MIN_SOURCE_DISTANCE_M),
    ).toBe(true);
    expect(efforts.map((e) => e.activityId).sort()).toEqual(
      ["i2", "i3", "i5"].sort(),
    );
  });

  it("skips a curve point with no value or no owning activity", () => {
    const efforts = effortsFor(curves());
    // The 90d curve's 10K point is null (no run reached 10K in 90 days),
    // so only the all-time 10K (i3) shows up, not a second phantom one.
    const tenK = efforts.filter((e) => e.distanceMeters === 10000);
    expect(tenK).toHaveLength(1);
    expect(tenK[0]?.activityId).toBe("i3");
  });

  it("labels each point by its distance, not a Strava-style name", () => {
    const efforts = effortsFor(curves());
    const fiveK = efforts.find((e) => e.activityId === "i2");
    expect(fiveK?.name).toBe("5000 m");
  });

  // An effort with no date read as 0 days old: a dateless 2400 s 10K
  // outranked a 2700 s one from last week as the "recent" fastest (#225).
  it("skips a point whose activity is missing from the map or has no date", () => {
    const base = curves();
    const efforts = effortsFor({
      ...base,
      list: [
        {
          ...base.list[0]!,
          distance: [5000, 10000, 10000],
          values: [1100, 2400, 2450],
          activity_id: ["i2", "gone", "i6"],
        },
        {
          ...base.list[1]!,
          distance: [10000],
          values: [2700],
          activity_id: ["i7"],
        },
      ],
      activities: {
        ...base.activities,
        i6: { id: "i6", name: "No date" },
        i7: { id: "i7", name: "Last week", start_date_local: "2026-07-21" },
      },
    } as unknown as IntervalsAthletePaceCurves);

    expect(efforts.map((e) => e.activityId)).toEqual(["i2", "i7"]);
    const sources = selectSourceEfforts(efforts, "2026-07-28");
    expect(sources.find((s) => s.distanceMeters === 10000)?.activityId).toBe(
      "i7",
    );
  });

  it("returns nothing for a missing all/90d curve", () => {
    const efforts = paceCurveSourceEfforts({}, undefined, undefined);
    expect(efforts).toEqual([]);
  });

  it("carries each activity's race flag, false when it is not set", () => {
    const base = curves();
    const efforts = effortsFor({
      ...base,
      activities: {
        ...base.activities,
        i2: { ...base.activities.i2!, race: true },
      },
    });

    expect(efforts.find((e) => e.activityId === "i2")?.race).toBe(true);
    expect(efforts.find((e) => e.activityId === "i3")?.race).toBe(false);
  });
});

/**
 * Regression pins against 2.0.0, which counted every pace-curve point as its
 * own effort. One point per run must not move a prediction far when the runs
 * behind the curve are independent efforts.
 */
describe("RACE_DISTANCES", () => {
  it("uses one lowercase label set with explicit units", () => {
    expect(Object.keys(RACE_DISTANCES)).toEqual([
      "5km",
      "10km",
      "15km",
      "10 mile",
      "half marathon",
      "marathon",
      "50km",
    ]);
    expect(STANDARD_TARGETS).toEqual([
      "5km",
      "10km",
      "half marathon",
      "marathon",
    ]);
  });
});

describe("predictions against 2.0.0", () => {
  const LIVE_CHECK_DATE = "2026-09-26";

  const predictAll = (curves: IntervalsAthletePaceCurves) => {
    const sources = selectSourceEfforts(
      paceCurveSourceEfforts(
        curves.activities,
        curves.list.find((c) => c.id === "all"),
        curves.list.find((c) => c.id === "90d"),
      ),
      LIVE_CHECK_DATE,
    );
    return Object.fromEntries(
      STANDARD_TARGETS.map((label) => [
        label,
        predictRace(sources, RACE_DISTANCES[label], label, LIVE_CHECK_DATE)!,
      ]),
    );
  };

  const expectWithin = (
    predictions: ReturnType<typeof predictAll>,
    before: Record<string, number>,
    tolerance: number,
  ) => {
    for (const [label, seconds] of Object.entries(before)) {
      const after = predictions[label]!.predictedSeconds;
      expect(Math.abs(after - seconds) / seconds).toBeLessThan(tolerance);
    }
  };

  it("stays within 2% on the one-year fixture, now from 6 runs instead of 107 points", () => {
    const curves = paceCurvesFixture as unknown as IntervalsAthletePaceCurves;
    const predictions = predictAll(curves);

    expect(predictions.marathon!.contributions).toHaveLength(6);
    expectWithin(
      predictions,
      { "5km": 1379, "10km": 2903, "half marathon": 6481, marathon: 13557 },
      0.02,
    );
  });

  it("stays within 3% on an account of independent races", () => {
    // Four even-paced races on the fixture's distance grid: each curve point
    // belongs to the fastest race that covered it, as intervals.icu builds it.
    const races = [
      { id: "i5k", km: 5.02, secPerKm: 240, daysAgo: 30 },
      { id: "i10k", km: 10.03, secPerKm: 250, daysAgo: 60 },
      { id: "ihalf", km: 21.15, secPerKm: 5520 / 21.0975, daysAgo: 100 },
      { id: "imar", km: 42.3, secPerKm: 12000 / 42.195, daysAgo: 160 },
    ];
    const grid = paceCurvesFixture.list[0]!.distance;
    const curve = (id: string, pool: typeof races) => {
      const owners = grid.map((meters) =>
        pool
          .filter((race) => race.km * 1000 >= meters)
          .sort((a, b) => a.secPerKm - b.secPerKm)
          .at(0),
      );
      return {
        id,
        distance: grid,
        values: owners.map((race, i) =>
          race ? Math.round((grid[i]! / 1000) * race.secPerKm) : null,
        ),
        activity_id: owners.map((race) => race?.id ?? null),
      };
    };
    const curves = {
      list: [
        curve("all", races),
        curve(
          "90d",
          races.filter((race) => race.daysAgo <= 90),
        ),
      ],
      activities: Object.fromEntries(
        races.map((race) => [
          race.id,
          {
            id: race.id,
            name: race.id,
            start_date_local: `${addDays(LIVE_CHECK_DATE, -race.daysAgo)}T08:00:00`,
            race: true,
          },
        ]),
      ),
    } as unknown as IntervalsAthletePaceCurves;

    expectWithin(
      predictAll(curves),
      { "5km": 1236, "10km": 2575, "half marathon": 5713, marathon: 11982 },
      0.03,
    );
  });
});

describe("criticalSpeedModel", () => {
  const listItem = (paceModels: unknown) =>
    ({ paceModels }) as unknown as IntervalsAthletePaceCurves["list"][number];

  it("reads the type: CS model's fields", () => {
    const model = criticalSpeedModel(
      listItem([{ type: "CS", criticalSpeed: 3.6, dPrime: 120, r2: 0.999 }]),
    );
    expect(model).toEqual({
      criticalSpeedMetersPerSec: 3.6,
      dPrimeMeters: 120,
      r2: 0.999,
    });
  });

  it("ignores a non-CS model in the same list", () => {
    const model = criticalSpeedModel(
      listItem([{ type: "OTHER", criticalSpeed: 3.6, dPrime: 120, r2: 0.9 }]),
    );
    expect(model).toBeNull();
  });

  it("returns null for a missing or degenerate model", () => {
    expect(criticalSpeedModel(undefined)).toBeNull();
    expect(criticalSpeedModel(listItem(null))).toBeNull();
    expect(
      criticalSpeedModel(
        listItem([{ type: "CS", criticalSpeed: 0, dPrime: 120, r2: 0.9 }]),
      ),
    ).toBeNull();
  });
});

describe("criticalSpeedPredict", () => {
  const model = { criticalSpeedMetersPerSec: 4, dPrimeMeters: 100, r2: 0.99 };

  it("computes time = (distance - dPrime) / criticalSpeed", () => {
    expect(criticalSpeedPredict(model, 5100)).toBeCloseTo(1250, 6);
  });

  it("returns null when the target does not exceed dPrime", () => {
    expect(criticalSpeedPredict(model, 100)).toBeNull();
    expect(criticalSpeedPredict(model, 50)).toBeNull();
  });
});

describe("isWithinCriticalSpeedValidity", () => {
  it("is true inside the stated 3-60 minute window", () => {
    expect(isWithinCriticalSpeedValidity(CS_MODEL_MIN_SECONDS)).toBe(true);
    expect(isWithinCriticalSpeedValidity(CS_MODEL_MAX_SECONDS)).toBe(true);
    expect(isWithinCriticalSpeedValidity(600)).toBe(true);
  });

  it("is false outside the window, e.g. a marathon-length prediction", () => {
    expect(isWithinCriticalSpeedValidity(CS_MODEL_MIN_SECONDS - 1)).toBe(false);
    expect(isWithinCriticalSpeedValidity(CS_MODEL_MAX_SECONDS + 1)).toBe(false);
    expect(isWithinCriticalSpeedValidity(3 * 3600)).toBe(false);
  });
});
