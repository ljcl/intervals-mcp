import { describe, expect, it } from "vitest";
import {
  expandWorkoutSteps,
  hasStepText,
  readWorkoutSteps,
  stepTargets,
  workoutStepLine,
} from "./workoutSteps";

const lines = (...steps: unknown[]) =>
  readWorkoutSteps({ steps }).map(workoutStepLine);
const pace = (start: number, end: number) => ({ start, end, units: "secs/km" });

describe("workout step lines", () => {
  it("keeps a repeat on one line with its count, and the faster pace first", () => {
    expect(
      lines(
        { duration: 600, intensity: "warmup" },
        {
          reps: 6,
          steps: [
            { distance: 1000, intensity: "interval", pace: pace(280, 270) },
            { duration: 120, intensity: "recovery" },
          ],
        },
        { duration: 600, intensity: "cooldown" },
      ),
    ).toEqual([
      "10 min warm-up",
      "6 x (1 km at 4:30 to 4:40 /km, 2 min recovery)",
      "10 min cool-down",
    ]);
  });

  it("keeps nested repeats on one line, each with its count", () => {
    expect(
      lines({
        reps: 3,
        steps: [
          {
            reps: 4,
            steps: [{ distance: 400 }, { duration: 45, intensity: "rest" }],
          },
          { duration: 180 },
        ],
      }),
    ).toEqual(["3 x (4 x (400 m, 45 s rest), 3 min)"]);
    expect(lines({ reps: 5, steps: [{ duration: 20 }] })).toEqual(["5 x 20 s"]);
  });

  it("words each target by its unit, and shows an unknown unit as it came", () => {
    expect(
      lines(
        { duration: 60, pace: { value: 300, units: "secs/km" } },
        { duration: 60, hr: { start: 80, end: 85, units: "%lthr" } },
        { duration: 60, hr: { start: 140, end: 150, units: "bpm" } },
        { duration: 60, hr: { value: 2, units: "hr_zone" } },
        { duration: 60, pace: { start: 95, end: 100, units: "%pace" } },
        { duration: 60, power: { start: 200, end: 220, units: "w" } },
        { duration: 60, pace: { start: 3, end: 4, units: "furlongs" } },
        { duration: 60, pace: { start: 3, end: 4 } },
      ),
    ).toEqual([
      "1 min at 5:00 /km",
      "1 min at 80 to 85% of LTHR",
      "1 min at 140 to 150 bpm",
      "1 min in HR zone 2",
      "1 min at 95 to 100% of threshold pace",
      "1 min at 200 to 220 W",
      "1 min at pace 3 to 4 furlongs",
      "1 min at pace 3 to 4",
    ]);
  });

  it("keeps an open side open instead of naming the limit as the target", () => {
    const hr = (range: object) => ({ duration: 60, hr: range });
    expect(
      lines(
        hr({ start: 0, end: 75, units: "%lthr" }),
        hr({ end: 145, units: "bpm" }),
        hr({ start: 120, units: "bpm" }),
        { duration: 60, pace: { start: 300, end: 0, units: "secs/km" } },
        { duration: 60, pace: { start: 300, units: "secs/km" } },
      ),
    ).toEqual([
      "1 min up to 75% of LTHR",
      "1 min up to 145 bpm",
      "1 min at least 120 bpm",
      "1 min at 5:00 /km or faster",
      "1 min at 5:00 /km or slower",
    ]);
  });

  it("cuts one very long repeat", () => {
    const steps = Array.from({ length: 200 }, () => ({ duration: 60 }));
    const [line] = lines({ reps: 2, steps });
    expect(line?.length).toBeLessThan(420);
    expect(line).toMatch(/\.\.\. \(cut\)$/);
  });

  it("formats lengths, the lap button and step text", () => {
    expect(
      lines(
        { distance: 21_097.5 },
        { duration: 150 },
        { duration: 4200 },
        { duration: 3605 },
        { distance: 800, duration: 240 },
        { until_lap_press: true, warmup: true },
        { duration: 600, until_lap_press: true },
        { duration: 60, text: "  Easy\n jog " },
        { duration: 60, text: "x".repeat(100) },
      ),
    ).toEqual([
      "21.1 km",
      "2:30 min",
      "1 h 10 min",
      "1 h 5 s",
      "800 m",
      "until lap press warm-up",
      "10 min (or until lap press)",
      '1 min "Easy jog"',
      `1 min "${"x".repeat(80)}..."`,
    ]);
  });
});

describe("readWorkoutSteps", () => {
  it.each([
    undefined,
    null,
    "text",
    [],
    {},
    { steps: null },
    { steps: [null, 3, {}, { steps: [] }, { distance: "far", pace: "fast" }] },
  ])("reads no step from %j", (doc) => {
    expect(readWorkoutSteps(doc)).toEqual([]);
  });

  it("keeps the steps of a block with no usable count", () => {
    expect(lines({ reps: null, steps: [{ duration: 60 }] })).toEqual(["1 min"]);
  });

  it("stops at a depth no real workout has", () => {
    let step: unknown = { duration: 60 };
    for (let i = 0; i < 50; i += 1) step = { reps: 2, steps: [step] };
    expect(readWorkoutSteps({ steps: [step] })).toEqual([]);
  });

  it("judges targets on the main steps, at any depth", () => {
    const targets = (...steps: unknown[]) =>
      stepTargets(readWorkoutSteps({ steps }));
    const warmup = { duration: 600, intensity: "warmup", pace: pace(330, 350) };
    const rep = { distance: 400, pace: pace(240, 250) };
    const rest = { duration: 60, intensity: "recovery" };
    expect(targets(warmup, { reps: 2, steps: [rep, rest] })).toBe("all");
    expect(targets(warmup, { reps: 2, steps: [{ distance: 400 }] })).toBe(
      "none",
    );
    expect(targets(rep, { distance: 5000 })).toBe("some");
    expect(targets()).toBe("none");
  });

  it("finds step text at any depth", () => {
    const text = (step: object) =>
      hasStepText(readWorkoutSteps({ steps: [{ reps: 2, steps: [step] }] }));
    expect(text({ duration: 60, text: "at 4:30 /km" })).toBe(true);
    expect(text({ duration: 60 })).toBe(false);
  });
});

describe("expandWorkoutSteps", () => {
  it("writes repeats out in order, nested ones too, and stops at a cap", () => {
    const step = (distance: number) => ({ distance });
    const lengths = (steps: unknown[]) =>
      expandWorkoutSteps(readWorkoutSteps({ steps })).map((s) => s.distance_m);
    expect(
      lengths([
        step(1),
        { reps: 2, steps: [step(2), { reps: 2, steps: [step(3)] }] },
        step(4),
      ]),
    ).toEqual([1, 2, 3, 3, 2, 3, 3, 4]);
    expect(lengths([{ reps: 1e9, steps: [step(1)] }])).toHaveLength(500);
  });
});
