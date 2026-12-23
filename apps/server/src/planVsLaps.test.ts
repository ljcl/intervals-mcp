import { describe, expect, it } from "vitest";
import { type IntervalsActivity, type IntervalsEvent } from "./intervalsClient";
import { comparePlanWithLaps, MAX_PLAN_STEPS } from "./planVsLaps";

// Invented sessions, in the shapes a watch records them.
type Lap = [distance: number, seconds: number, type?: string, hr?: number];

const pace = (start: number, end = start) => ({
  pace: { start, end, units: "secs/km" },
});
const warmup = { distance: 2000, intensity: "warmup" };
const cooldown = { until_lap_press: true, intensity: "cooldown" };
const rep = (extra: object = {}) => ({
  distance: 1000,
  intensity: "interval",
  ...pace(240, 250),
  ...extra,
});
const jog = { duration: 90, intensity: "recovery" };
const W = "WORK";
const R = "RECOVERY";

const event = (steps: unknown[], description: string | null = null) =>
  ({
    id: 7,
    start_date_local: "2026-03-03T00:00:00",
    name: "Reps",
    description,
    workout_doc: { steps },
  }) as IntervalsEvent;

const activity = (laps: Lap[], extra: Partial<IntervalsActivity> = {}) =>
  ({
    id: "i1",
    type: "Run",
    start_date_local: "2026-03-03T07:00:00",
    lthr: 170,
    icu_intervals: laps.map(([distance, seconds, type, hr]) => ({
      distance,
      moving_time: seconds,
      elapsed_time: seconds,
      average_speed: distance / seconds,
      average_heartrate: hr ?? 150,
      type: type ?? W,
    })),
    ...extra,
  }) as unknown as IntervalsActivity;

/** Lap indexes in step order. */
const lapsOf = (r: ReturnType<typeof comparePlanWithLaps>) =>
  r.steps.map((s) => s.lap_index);

const sixReps = [warmup, { reps: 6, steps: [rep(), jog] }, cooldown];
const repLaps = (times: number[]): Lap[] =>
  times.flatMap((s): Lap[] => [
    [1000, s, W],
    [260, 90, R],
  ]);

describe("comparePlanWithLaps", () => {
  it("reports each rep against its range, and how many were in it", () => {
    const result = comparePlanWithLaps(
      event(sixReps),
      activity([
        [2010, 700],
        ...repLaps([236, 240, 245, 250, 254, 246]),
        [900, 330],
      ]),
    );
    expect(result.status).toBe("matched");
    expect(result.match_basis).toBe("index");
    expect(result.steps).toHaveLength(14);
    const work = result.steps.filter((s) => s.work_step !== null);
    expect(work.map((s) => [s.result, s.outside_sec_per_km])).toEqual([
      ["faster", 4],
      ["in_range", 0],
      ["in_range", 0],
      ["in_range", 0],
      ["slower", 4],
      ["in_range", 0],
    ]);
    expect(result).toMatchObject({
      work_steps: 6,
      work_steps_judged: 6,
      work_steps_in_range: 4,
      description: null,
    });
    expect(result.verdict).toBe(
      "4 of 6 judged work steps in the target range; 1 faster than the range (work step 1); 1 slower than the range (work step 5)",
    );
  });

  it("does not shift later steps when one lap swallowed a rep and its rest", () => {
    const laps: Lap[] = [
      [2010, 700],
      ...repLaps([245, 245]),
      [1260, 335, W],
      ...repLaps([245, 245, 245]),
      [900, 330],
    ];
    const result = comparePlanWithLaps(event(sixReps), activity(laps));
    expect(result.match_basis).toBe("goal_order");
    expect(lapsOf(result)).toEqual([
      1, 2, 3, 4, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13,
    ]);
    // The jog is in that pace, so it is not the rep's.
    expect(result.steps[5]).toMatchObject({
      result: "not_judged",
      pace_min_per_km: null,
      goal: null,
    });
    expect(result).toMatchObject({
      work_steps_judged: 5,
      work_steps_in_range: 5,
    });
    expect(result.verdict).toContain(
      "in a lap with other steps, so not judged: work step 3",
    );
  });

  it("keeps a stride cut to 3 s in its place, and judges no stride on pace", () => {
    const stride = { duration: 20, intensity: "interval", ...pace(225, 255) };
    const rest = { duration: 60, intensity: "recovery" };
    const pair: Lap[] = [
      [90, 20, W],
      [180, 60, R],
    ];
    const result = comparePlanWithLaps(
      event([
        { distance: 4000, intensity: "active" },
        { reps: 5, steps: [stride, rest] },
        cooldown,
      ]),
      activity([
        [4010, 1370],
        ...pair,
        [10, 3, W],
        ...pair,
        ...pair,
        ...pair,
        [1900, 640],
        [0, 1, R],
      ]),
    );
    expect(lapsOf(result)).toEqual([1, 2, 3, 4, null, 5, 6, 7, 8, 9, 10, 11]);
    expect(result.steps[3]?.goal).toBe("short");
    expect(result.steps[1]?.reason).toContain("too short to judge a pace");
    expect(result.work_steps_judged).toBe(0);
    expect(result.verdict).toContain("cut short: work step 3");
  });

  it("tells reps from rests of the same length by their labels", () => {
    const on = { duration: 180, intensity: "interval", ...pace(240, 250) };
    const off = { duration: 180, intensity: "recovery" };
    const result = comparePlanWithLaps(
      event([{ reps: 3, steps: [on, off] }]),
      // The first rep has no lap of its own.
      activity([
        [500, 180, R],
        [735, 180, W],
        [500, 180, R],
        [735, 180, W],
        [500, 180, R],
      ]),
    );
    expect(lapsOf(result)).toEqual([null, 1, 2, 3, 4, 5]);
  });

  it("names the steps of a session that stopped early", () => {
    const result = comparePlanWithLaps(
      event(sixReps),
      activity([[2010, 700], ...repLaps([245, 245, 245, 245])]),
    );
    expect(result.verdict).toContain("4 of 4 judged work steps");
    expect(result.verdict).toContain("no lap found for: work step 5, 6");
  });

  it("matches nothing when the laps do not follow the steps", () => {
    const result = comparePlanWithLaps(
      event(sixReps, "Six by one"),
      activity([
        [5000, 1500],
        [5000, 1500],
      ]),
    );
    expect(result).toMatchObject({
      status: "not_matched",
      steps: [],
      verdict: null,
      description: "Six by one",
    });
    expect(result.reason).toContain("do not follow");
  });

  it("keeps the numbers of later reps when one lap holds two reps", () => {
    const result = comparePlanWithLaps(
      event(sixReps),
      activity([
        [2010, 700],
        ...repLaps([245]),
        [2260, 580, W],
        [260, 90, R],
        ...repLaps([245, 245, 265]),
        [900, 330],
      ]),
    );
    expect(result.verdict).toBe(
      "3 of 4 judged work steps in the target range; 1 slower than the range (work step 6); in a lap with other steps, so not judged: work step 2, 3",
    );
  });

  it("adds up a step that ran over several laps", () => {
    const stride = { duration: 20, intensity: "interval" };
    const rest = { duration: 60, intensity: "recovery" };
    const result = comparePlanWithLaps(
      event([
        { distance: 8000, intensity: "active", ...pace(330, 350) },
        { reps: 6, steps: [stride, rest] },
      ]),
      activity([
        [1000, 390],
        ...Array.from({ length: 7 }, (): Lap => [1000, 335]),
        ...Array.from({ length: 6 }, (): Lap[] => [
          [90, 20, W],
          [170, 60, R],
        ]).flat(),
      ]),
    );
    expect(result.steps[0]).toMatchObject({
      lap_index: 1,
      last_lap_index: 8,
      distance_m: 8000,
      pace_min_per_km: "5:42",
      result: "in_range",
      goal: "met",
    });
    // A stray press inside a rep.
    const split = comparePlanWithLaps(
      event(sixReps),
      activity([
        [2010, 700],
        ...repLaps([245, 245]),
        [400, 98],
        [600, 147],
        [260, 90, R],
        ...repLaps([245, 245, 245]),
        [900, 330],
      ]),
    );
    expect(split.work_steps_in_range).toBe(6);
  });

  it("does not take 1 km auto-laps for 1 km reps", () => {
    const laps = [350, 350, 245, 272, 272, 268, 249, 353, 360].map(
      (s): Lap => [1000, s],
    );
    for (const recovery of [
      { until_lap_press: true, intensity: "recovery" },
      jog,
    ]) {
      const result = comparePlanWithLaps(
        event([
          { distance: 1000, intensity: "warmup" },
          { reps: 5, steps: [rep(), recovery] },
          cooldown,
        ]),
        activity([...laps, [300, 108]]),
      );
      expect(result.status).toBe("not_matched");
      expect(result.reason).toContain("auto-laps");
    }
  });

  it("does not guess where a step ended beside a lap no step took", () => {
    const result = comparePlanWithLaps(
      event(sixReps),
      activity([
        [2010, 700],
        [700, 172],
        [900, 400],
        [260, 90, R],
        ...repLaps([245, 245, 245, 245, 245]),
        [900, 330],
      ]),
    );
    expect(result.steps[1]).toMatchObject({ result: "not_judged", goal: null });
    expect(result.verdict).not.toContain("cut short");
    expect(result.work_steps_in_range).toBe(5);
  });

  it("does not give the cool-down's lap to a rep that was not run", () => {
    const km = { distance: 1000, intensity: "cooldown" };
    const result = comparePlanWithLaps(
      event([warmup, { reps: 5, steps: [rep(), jog] }, km]),
      activity([[2000, 700], ...repLaps([245, 245, 245, 245]), [1000, 350]]),
    );
    expect(result.verdict).toBe(
      "4 of 4 judged work steps in the target range; no lap found for: work step 5",
    );
    expect(result.steps.at(-1)?.lap_index).toBe(10);
  });

  it("does not add the cool-down to a tempo that was cut short", () => {
    const result = comparePlanWithLaps(
      event([
        warmup,
        { distance: 5000, intensity: "active", ...pace(270, 280) },
        cooldown,
      ]),
      activity([
        [2000, 700],
        [3500, 962],
        [1500, 540],
      ]),
    );
    expect(result.match_basis).toBe("index");
    expect(result.steps[1]).toMatchObject({
      lap_index: 2,
      last_lap_index: null,
      result: "in_range",
      goal: "short",
    });
  });

  it("judges 1 km steps with a lap each, whatever the open cool-down was", () => {
    const steps = [330, 320, 310, 300].map((low) => ({
      distance: 1000,
      intensity: "active",
      ...pace(low, low + 10),
    }));
    const result = comparePlanWithLaps(
      event([warmup, ...steps, cooldown]),
      activity([
        [2000, 700],
        [1000, 335],
        [1000, 325],
        [1000, 315],
        [1000, 305],
        [1500, 560],
      ]),
    );
    expect(result).toMatchObject({
      match_basis: "index",
      work_steps_in_range: 4,
    });
  });

  it("does not judge a long rep whose lap also holds its short rest", () => {
    const result = comparePlanWithLaps(
      event([
        warmup,
        {
          reps: 3,
          steps: [
            { distance: 3000, intensity: "interval", ...pace(260, 270) },
            { duration: 60, intensity: "recovery" },
          ],
        },
        cooldown,
      ]),
      activity([
        [2000, 700],
        [3000, 795, W],
        [150, 60, R],
        [3150, 855, W],
        [3000, 795, W],
        [150, 60, R],
        [1500, 540],
      ]),
    );
    expect(result.verdict).toBe(
      "2 of 2 judged work steps in the target range; in a lap with other steps, so not judged: work step 2",
    );
  });

  it("does not move reps onto the jogs when every lap has the same label", () => {
    const result = comparePlanWithLaps(
      event([
        warmup,
        {
          reps: 4,
          steps: [
            { duration: 60, intensity: "interval", ...pace(240, 250) },
            { duration: 60, intensity: "recovery" },
          ],
        },
        cooldown,
      ]),
      activity([
        [2000, 700],
        [170, 40],
        [150, 60],
        ...[1, 2, 3].flatMap((): Lap[] => [
          [245, 60],
          [150, 60],
        ]),
        [1500, 560],
      ]),
    );
    expect(result.verdict).toBe(
      "3 of 3 judged work steps in the target range; cut short: work step 1",
    );
  });

  describe("a progression of equal blocks", () => {
    const block = (low: number) => ({
      duration: 600,
      intensity: "active",
      ...pace(low, low + 10),
    });
    const plan = event([
      { until_lap_press: true, intensity: "warmup" },
      block(330),
      block(310),
      block(290),
      cooldown,
    ]);

    it("judges none when one has no lap, since it could be any of them", () => {
      const result = comparePlanWithLaps(
        plan,
        // The warm-up's lap holds the first block too.
        activity([
          [3600, 1300],
          [1905, 600],
          [2034, 600],
          [1055, 372],
        ]),
      );
      expect(result.work_steps_judged).toBe(0);
    });

    it("judges those that were run when it ended early", () => {
      const result = comparePlanWithLaps(
        plan,
        activity([
          [2500, 880],
          [1791, 600],
          [1905, 600],
        ]),
      );
      expect(result).toMatchObject({
        work_steps_judged: 2,
        work_steps_in_range: 2,
      });
    });
  });

  it("does not judge a lap far longer than its step", () => {
    const result = comparePlanWithLaps(
      event([warmup, rep(), cooldown]),
      activity([
        [2000, 700],
        [1400, 390],
        [900, 330],
      ]),
    );
    expect(result.steps[1]).toMatchObject({
      result: "not_judged",
      goal: "long",
      reason: "what was run is much longer than this step",
    });
  });

  describe("a one-step workout", () => {
    const tempo = (distance: number, low: number, high: number) =>
      event([{ distance, intensity: "active", ...pace(low, high) }]);

    it("uses the lap that ran it, not the warm-up and cool-down around it", () => {
      const result = comparePlanWithLaps(
        tempo(5000, 240, 250),
        activity(
          [
            [2000, 720],
            [5000, 1225],
            [2000, 720],
          ],
          { distance: 9000, moving_time: 2665 },
        ),
      );
      expect(result.steps[0]).toMatchObject({
        lap_index: 2,
        result: "in_range",
      });
    });

    it("adds the laps that only split it", () => {
      const result = comparePlanWithLaps(
        tempo(10_000, 330, 370),
        activity([
          [6000, 2100],
          [4400, 1540],
        ]),
      );
      expect(result.steps[0]).toMatchObject({
        lap_index: 1,
        last_lap_index: 2,
        result: "in_range",
      });
    });

    it("uses the whole run on auto-laps, but not one much longer than the step", () => {
      const run = (km: number) =>
        comparePlanWithLaps(
          tempo(5000, 330, 370),
          activity(
            Array.from({ length: km }, (): Lap => [1000, 350]),
            { distance: km * 1000, moving_time: km * 350 },
          ),
        );
      expect(run(6)).toMatchObject({ match_basis: "whole_run" });
      expect(run(6).steps[0]).toMatchObject({
        result: "in_range",
        goal: "long",
      });
      expect(run(9).steps[0]).toMatchObject({
        result: "not_judged",
        reason: "what was run is much longer than this step",
      });
    });
  });

  it("judges both targets of a step, and says when one was not", () => {
    const step = {
      distance: 1000,
      intensity: "active",
      ...pace(290, 310),
      hr: { start: 70, end: 80, units: "%lthr" },
    };
    const on = (seconds: number, hr: number, distance = 1000) =>
      comparePlanWithLaps(
        event([{ ...step, distance }]),
        activity([[distance, seconds, W, hr]]),
      );
    // 70 to 80% of 170 is 119 to 136 bpm.
    expect(on(300, 180).steps[0]).toMatchObject({
      result: "higher",
      outside_sec_per_km: 0,
      outside_bpm: 44,
    });
    expect(on(300, 180).work_steps_in_range).toBe(0);
    expect(on(320, 180).steps[0]).toMatchObject({
      result: "slower",
      outside_sec_per_km: 10,
      outside_bpm: 44,
    });
    expect(on(300, 130).steps[0]?.result).toBe("in_range");
    expect(on(150, 180, 500).steps[0]).toMatchObject({
      result: "in_range",
      outside_bpm: null,
      reason: "under 3 min is too short to judge heart rate",
    });
  });

  it("keeps the description when no target can be compared", () => {
    const result = comparePlanWithLaps(
      event(
        [
          {
            distance: 1000,
            intensity: "active",
            pace: { start: 95, end: 100, units: "%pace" },
          },
        ],
        "Hold 4:50",
      ),
      activity([[1000, 290]]),
    );
    expect(result.description).toBe("Hold 4:50");
  });

  it("gives the description and no number when no target is set", () => {
    const result = comparePlanWithLaps(
      event([{ distance: 5000, intensity: "active" }], "Easy, 5:40 to 6:10"),
      activity([[5010, 1800]]),
    );
    expect(result.steps[0]).toMatchObject({
      result: "not_judged",
      outside_sec_per_km: null,
      reason: "no target is set",
    });
    expect(result.description).toBe("Easy, 5:40 to 6:10");
    expect(result.verdict).toContain("no work step could be judged");
  });

  it("reads a heart rate target through the LTHR, and never guesses one", () => {
    const step = (units: string) => ({
      duration: 1200,
      intensity: "active",
      hr: { start: 80, end: 90, units },
    });
    const run = activity([[3600, 1200, W, 160]]);
    // 80 to 90% of 170 is 136 to 153 bpm.
    expect(
      comparePlanWithLaps(event([step("%lthr")]), run).steps[0],
    ).toMatchObject({ result: "higher", outside_bpm: 7 });
    for (const [target, on] of [
      [step("%hr"), run],
      [step("hr_zone"), run],
      [step("%lthr"), { ...run, lthr: null }],
    ] as const)
      expect(
        comparePlanWithLaps(event([target]), on).steps[0]?.reason,
      ).toContain("could not be read as bpm");
  });

  it("handles open ranges, a single value and a pace per mile", () => {
    const on = (target: object, seconds: number) =>
      comparePlanWithLaps(
        event([{ distance: 1000, intensity: "active", ...target }]),
        activity([[1000, seconds]]),
      ).steps[0]?.result;
    const open = { pace: { start: 0, end: 300, units: "secs/km" } };
    expect(on(open, 200)).toBe("in_range");
    expect(on(open, 301)).toBe("slower");
    expect(on(pace(300), 296)).toBe("in_range");
    expect(on(pace(300), 294)).toBe("faster");
    const mile = { pace: { start: 480, end: 490, units: "secs/mi" } };
    expect(on(mile, 300)).toBe("in_range");
    expect(on(mile, 320)).toBe("slower");
    expect(on({ pace: { start: 95, end: 100, units: "%pace" } }, 300)).toBe(
      "not_judged",
    );
  });

  it("says when the workout has no steps", () => {
    expect(comparePlanWithLaps(event([]), activity([])).status).toBe(
      "no_steps",
    );
  });

  it("lists a long workout up to the cap and counts the rest", () => {
    const result = comparePlanWithLaps(
      event([{ reps: 40, steps: [rep(), jog] }]),
      activity(repLaps(Array(40).fill(245))),
    );
    expect(result.steps).toHaveLength(MAX_PLAN_STEPS);
    expect(result.steps_left_out).toBe(20);
    expect(result.work_steps_in_range).toBe(40);
  });
});
