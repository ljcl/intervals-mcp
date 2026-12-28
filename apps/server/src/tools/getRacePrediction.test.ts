import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handledNotFound } from "../__fixtures__/errors";
import paceCurvesFixture from "../__fixtures__/intervals/pace-curves.json";
import {
  getActivity,
  getActivityStreams,
  getAthletePaceCurves,
  type IntervalsAthletePaceCurves,
} from "../intervalsClient";
import { createRoute, makeRouteId, type StoredSegment } from "../routeStore";
import { getRacePredictionTool } from "./getRacePrediction";

vi.mock("../intervalsClient", async () => {
  const actual =
    await vi.importActual<typeof import("../intervalsClient")>(
      "../intervalsClient",
    );
  return {
    ...actual,
    getActivity: vi.fn(),
    getActivityStreams: vi.fn(),
    getAthletePaceCurves: vi.fn(),
  };
});

const mockedAthleteCurves = vi.mocked(getAthletePaceCurves);

/** Today, so fixture dates can be built relative to a run date. */
const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    .toISOString()
    .split("T")[0]!;

/**
 * A minimal athlete pace-curves response: one point per curve at the given
 * distance/time, both owned by the same activity dated `days` ago. Stands in
 * for what `getAthletePaceCurves(curves: ["all", "90d"])` returns.
 */
function curvesWithPoint(
  distanceMeters: number,
  elapsedSeconds: number,
  options: { days?: number; activityId?: string; name?: string } = {},
): IntervalsAthletePaceCurves {
  const { days = 20, activityId = "i1", name = "Run 1" } = options;
  return {
    list: [
      {
        id: "all",
        distance: [distanceMeters],
        values: [elapsedSeconds],
        activity_id: [activityId],
      },
      {
        id: "90d",
        distance: [distanceMeters],
        values: [elapsedSeconds],
        activity_id: [activityId],
      },
    ],
    activities: {
      [activityId]: {
        id: activityId,
        name,
        start_date_local: `${daysAgo(days)}T08:00:00`,
        race: false,
      },
    },
  } as unknown as IntervalsAthletePaceCurves;
}

const run = (args: Record<string, unknown> = {}) =>
  getRacePredictionTool.execute(
    args as Parameters<typeof getRacePredictionTool.execute>[0],
    "test-token",
  );

type RunResult = Awaited<ReturnType<typeof run>>;
type Structured = NonNullable<RunResult["structuredContent"]>;

/** Narrow past the optional structuredContent so assertions read cleanly. */
function payload(result: RunResult): Structured {
  const structured = result.structuredContent;
  if (!structured) throw new Error("expected structuredContent");
  return structured;
}

function prediction(result: RunResult, distance: string) {
  const found = payload(result).predictions.find(
    (p) => p.distance === distance,
  );
  if (!found) throw new Error(`no prediction for ${distance}`);
  return found;
}

function target(result: RunResult) {
  const found = payload(result).target;
  if (!found) throw new Error("expected a target race");
  return found;
}

describe("getRacePredictionTool.execute", () => {
  beforeEach(() => {
    mockedAthleteCurves.mockReset();
  });

  it("fetches the all and 90d pace curves for Run", async () => {
    mockedAthleteCurves.mockResolvedValueOnce(curvesWithPoint(10000, 2400));

    await run();

    expect(mockedAthleteCurves).toHaveBeenCalledWith("test-token", {
      type: "Run",
      curves: ["all", "90d"],
    });
  });

  it("predicts the four standard distances from one 10K pace-curve point", async () => {
    mockedAthleteCurves.mockResolvedValueOnce(curvesWithPoint(10000, 2400));

    const result = await run();

    const labels = payload(result).predictions.map((p) => p.distance);
    expect(labels).toEqual(["5km", "10km", "half marathon", "marathon"]);

    // The 10K prediction is the source time itself.
    const tenK = prediction(result, "10km");
    expect(tenK.predicted_seconds).toBe(2400);
    expect(tenK.predicted_formatted).toBe("40:00");
    expect(tenK.pace_min_per_km).toBe("4:00");
    expect(tenK.pace_sec_per_km).toBe(240);
    expect(tenK.primary_source.name).toBe("10000 m");

    expect(result.content[0]?.text).toContain("Race prediction");
    expect(result.content[0]?.text).toContain("Equivalent performances");
    // The text table uses the same labels as the structured output.
    expect(result.content[0]?.text).toMatch(/^ {2}half marathon +\d/m);
    expect(result.content[0]?.text).toMatch(/^ {2}10km +40:00/m);
  });

  it("excludes pace-curve points shorter than the Riegel floor from the inputs", async () => {
    mockedAthleteCurves.mockResolvedValueOnce({
      list: [
        {
          id: "all",
          distance: [400, 5000],
          values: [70, 1200],
          activity_id: ["i1", "i2"],
        },
        {
          id: "90d",
          distance: [400, 5000],
          values: [70, 1200],
          activity_id: ["i1", "i2"],
        },
      ],
      activities: {
        i1: { id: "i1", name: "Run 1", start_date_local: "2026-06-01" },
        i2: { id: "i2", name: "Run 2", start_date_local: "2026-06-01" },
      },
    } as unknown as IntervalsAthletePaceCurves);

    const result = await run();

    const sourceNames = payload(result).sources.map((source) => source.name);
    expect(sourceNames).toEqual(["5000 m"]);
  });

  it("reports a helpful message when no usable pace-curve points exist", async () => {
    mockedAthleteCurves.mockResolvedValueOnce({
      list: [
        { id: "all", distance: [], values: [], activity_id: [] },
        { id: "90d", distance: [], values: [], activity_id: [] },
      ],
      activities: {},
    } as unknown as IntervalsAthletePaceCurves);

    const result = await run();

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.predictions).toEqual([]);
    expect(result.structuredContent?.target).toBeNull();
    expect(result.content[0]?.text).toContain("Not enough to predict from");
  });

  it("paces a goal with no efforts, and says nothing judges it (#690)", async () => {
    mockedAthleteCurves.mockResolvedValueOnce({
      list: [],
      activities: {},
    } as unknown as IntervalsAthletePaceCurves);

    const result = await run({ raceDistance: "5km", goalTime: "27:00" });

    const { target, predictions } = payload(result);
    expect(predictions).toEqual([]);
    expect(target).toMatchObject({
      basis: "goal",
      total_formatted: "27:00",
      pace_min_per_km: "5:24",
      goal_vs_predicted_seconds: null,
      course: null,
    });
    expect(target?.splits[0]?.splits.at(-1)?.cumulative_formatted).toBe(
      "27:00",
    );
    expect(target?.goal_assessment).toContain("nothing to judge this goal by");
    const text = result.content[0]?.text;
    expect(text).toContain("Even splits - kilometres");
    expect(text).toContain("nothing to judge this goal by");
    expect(text).not.toMatch(
      /Equivalent performances|Confidence|Inputs|runs used|shown above/,
    );
  });

  it("builds km even and negative-split tables for the requested race, no mile splits", async () => {
    mockedAthleteCurves.mockResolvedValueOnce(curvesWithPoint(10000, 2400));

    const result = await run({ raceDistance: "half marathon" });

    const race = target(result);
    expect(race.distance).toBe("half marathon");
    expect(race.basis).toBe("predicted");
    expect(race.goal_vs_predicted_seconds).toBeNull();

    const strategies = race.splits.map((s) => `${s.unit}:${s.strategy}`);
    expect(strategies).toEqual(["km:even", "km:negative"]);
    expect(race.splits.every((s) => s.unit === "km")).toBe(true);

    // A half is 21.0975 km: 21 full kilometres plus a partial.
    expect(race.splits[0]?.splits).toHaveLength(22);
    expect(result.content[0]?.text).toContain("Even splits - kilometres");
    expect(result.content[0]?.text).toContain("Negative split");
    expect(result.content[0]?.text).not.toContain("mile");
  });

  it("paces the splits to a goal time and grades it against the prediction", async () => {
    mockedAthleteCurves.mockResolvedValueOnce(curvesWithPoint(10000, 2400));

    const result = await run({
      raceDistance: "half marathon",
      goalTime: "1:45:00",
    });

    const race = target(result);
    expect(race.basis).toBe("goal");
    expect(race.total_seconds).toBe(6300);
    expect(race.total_formatted).toBe("1:45:00");
    expect(race.splits[0]?.total_seconds).toBe(6300);
    // 40:00 for 10K predicts ~1:29 for a half, so 1:45 is conservative.
    expect(race.goal_vs_predicted_seconds).toBeGreaterThan(0);
    expect(race.goal_assessment).toContain("conservative");
  });

  it("calls a goal within 2% of the prediction realistic, not conservative", async () => {
    mockedAthleteCurves.mockResolvedValueOnce(curvesWithPoint(10000, 2400));

    // 40:00 for 10K predicts 40:00 for 10K, so 40:20 is 0.8% slower.
    const result = await run({ raceDistance: "10km", goalTime: "40:20" });

    const race = target(result);
    expect(race.goal_vs_predicted_seconds).toBe(20);
    expect(race.goal_assessment).toContain("right on what your efforts");
    expect(race.goal_assessment).not.toContain("conservative");
  });

  it("warns when the goal is far faster than the prediction", async () => {
    mockedAthleteCurves.mockResolvedValueOnce(curvesWithPoint(10000, 2400));

    const result = await run({
      raceDistance: "half marathon",
      goalTime: "1:15:00",
    });

    const race = target(result);
    expect(race.goal_vs_predicted_seconds).toBeLessThan(0);
    expect(race.goal_assessment).toContain("risks blowing up");
  });

  it("rejects an unparseable goal time before fetching pace curves", async () => {
    const result = await run({ raceDistance: "10km", goalTime: "soon" });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Could not read");
    expect(mockedAthleteCurves).not.toHaveBeenCalled();
  });

  it("reads a half marathon goal of 1:45 as hours and says so (#301)", async () => {
    mockedAthleteCurves.mockResolvedValueOnce(curvesWithPoint(10000, 2400));

    const result = await run({
      raceDistance: "half marathon",
      goalTime: "1:45",
    });

    expect(target(result).total_seconds).toBe(6300);
    expect(result.content[0]?.text).toContain("as 1:45:00 (hours:minutes)");
    expect(payload(result).warnings.join()).toContain("hours:minutes");
  });

  it("rejects a 0:00 goal time rather than dropping the target plan", async () => {
    const result = await run({ raceDistance: "10km", goalTime: "0:00" });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('Could not read "0:00"');
  });

  it("adds a non-standard requested race to the prediction table", async () => {
    mockedAthleteCurves.mockResolvedValueOnce(curvesWithPoint(10000, 2400));

    const result = await run({ raceDistance: "15km" });

    const labels = payload(result).predictions.map((p) => p.distance);
    // Inserted in distance order, not appended.
    expect(labels).toEqual([
      "5km",
      "10km",
      "15km",
      "half marathon",
      "marathon",
    ]);
  });

  it("prompts for raceDistance when only predictions were asked for", async () => {
    mockedAthleteCurves.mockResolvedValueOnce(curvesWithPoint(10000, 2400));

    const result = await run();

    expect(result.structuredContent?.target).toBeNull();
    expect(result.content[0]?.text).toContain("Pass raceDistance");
  });

  it("weights the fastest-of-90d point over a stale all-time PR and says which drove it", async () => {
    mockedAthleteCurves.mockResolvedValueOnce({
      list: [
        {
          // A blistering 10K from two years ago.
          id: "all",
          distance: [10000],
          values: [2100],
          activity_id: ["i1"],
        },
        {
          // A slower one from last week.
          id: "90d",
          distance: [10000],
          values: [2500],
          activity_id: ["i2"],
        },
      ],
      activities: {
        i1: { id: "i1", name: "Old PR", start_date_local: daysAgo(730) },
        i2: { id: "i2", name: "Recent run", start_date_local: daysAgo(7) },
      },
    } as unknown as IntervalsAthletePaceCurves);

    const result = await run();

    const tenK = prediction(result, "10km");
    expect(tenK.primary_source.activity_id).toBe("i2");
    // The stale PR still contributes, so the consensus sits between them.
    expect(tenK.predicted_seconds).toBeLessThan(2500);
    expect(tenK.predicted_seconds).toBeGreaterThan(2100);
    expect(tenK.spread?.range_seconds).toBe(400);
  });

  it("grades a marathon predicted only from a 5K as low confidence", async () => {
    mockedAthleteCurves.mockResolvedValueOnce(curvesWithPoint(5000, 1200));

    const result = await run();

    const marathon = prediction(result, "marathon");
    expect(marathon.confidence).toBe("low");
    expect(marathon.confidence_notes.join(" ")).toContain(
      "beyond your longest",
    );
  });

  it("reports the critical-speed model and a per-distance CS prediction alongside Riegel, falling back to all when 90d has no fit", async () => {
    mockedAthleteCurves.mockResolvedValueOnce({
      list: [
        {
          id: "all",
          distance: [10000],
          values: [2400],
          activity_id: ["i1"],
          paceModels: [
            { type: "CS", criticalSpeed: 3.6, dPrime: 120, r2: 0.995 },
          ],
        },
        {
          id: "90d",
          distance: [10000],
          values: [2400],
          activity_id: ["i1"],
        },
      ],
      activities: {
        i1: { id: "i1", name: "Run 1", start_date_local: daysAgo(20) },
      },
    } as unknown as IntervalsAthletePaceCurves);

    const result = await run();

    const model = payload(result).critical_speed_model;
    expect(model).not.toBeNull();
    expect(model?.d_prime_m).toBe(120);
    expect(model?.r2).toBe(0.995);
    expect(model?.source).toBe("all");

    const tenK = prediction(result, "10km");
    // (10000 - 120) / 3.6 = 2744.4...
    expect(tenK.critical_speed?.predicted_seconds).toBe(2744);
    expect(tenK.critical_speed?.within_model_range).toBe(true);

    const marathon = prediction(result, "marathon");
    // (42195 - 120) / 3.6 is well over an hour: outside the model's window.
    expect(marathon.critical_speed?.within_model_range).toBe(false);
    expect(result.content[0]?.text).toContain("critical speed");
    expect(result.content[0]?.text).toContain(
      "outside the model's 3-60 minute validity window",
    );
  });

  it("prefers the 90d curve's critical-speed fit over all's when both are present", async () => {
    mockedAthleteCurves.mockResolvedValueOnce({
      list: [
        {
          id: "all",
          distance: [10000],
          values: [2400],
          activity_id: ["i1"],
          paceModels: [
            { type: "CS", criticalSpeed: 3.6, dPrime: 120, r2: 0.995 },
          ],
        },
        {
          id: "90d",
          distance: [10000],
          values: [2400],
          activity_id: ["i1"],
          paceModels: [
            { type: "CS", criticalSpeed: 3.9, dPrime: 100, r2: 0.99 },
          ],
        },
      ],
      activities: {
        i1: { id: "i1", name: "Run 1", start_date_local: daysAgo(20) },
      },
    } as unknown as IntervalsAthletePaceCurves);

    const result = await run();

    const model = payload(result).critical_speed_model;
    expect(model?.source).toBe("90d");
    expect(model?.d_prime_m).toBe(100);
    expect(result.content[0]?.text).toContain(
      "Critical speed model (intervals.icu, 90d curve)",
    );
  });

  it("leaves critical_speed_model null and per-prediction critical_speed null when no CS fit is present", async () => {
    mockedAthleteCurves.mockResolvedValueOnce(curvesWithPoint(10000, 2400));

    const result = await run();

    expect(payload(result).critical_speed_model).toBeNull();
    const tenK = prediction(result, "10km");
    expect(tenK.critical_speed).toBeNull();
  });

  it("returns an isError result with the prefixed text on a client failure", async () => {
    mockedAthleteCurves.mockRejectedValueOnce(new Error("network down"));

    const result = await run();

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/^❌/);
    expect(result.content[0]?.text).toContain("network down");
  });

  it("does not grade high from one long run, however many points it holds", async () => {
    // 40 grid points, 3 km to 42 km, all from one recent run.
    const distance = Array.from({ length: 40 }, (_, i) => (i + 3) * 1000);
    const curve = (id: string) => ({
      id,
      distance,
      values: distance.map((meters) => Math.round(meters * 0.31)),
      activity_id: distance.map(() => "i1"),
    });
    mockedAthleteCurves.mockResolvedValueOnce({
      list: [curve("all"), curve("90d")],
      activities: {
        i1: { id: "i1", name: "Long run", start_date_local: daysAgo(10) },
      },
    } as unknown as IntervalsAthletePaceCurves);

    const result = await run();

    expect(payload(result).sources).toHaveLength(1);
    for (const p of payload(result).predictions) {
      expect(p.confidence).not.toBe("high");
      expect(p.confidence_notes.join(" ")).toContain("Only one usable effort");
    }
    expect(result.content[0]?.text).toContain("1 run used as inputs");
  });

  it("tags races in the text and counts the runs it does not list", async () => {
    // Six recent runs, then a 1500 m point from two years ago that is in
    // no prediction's heaviest five.
    const runs = [
      { id: "i1", meters: 1500, seconds: 300, days: 700 },
      { id: "i2", meters: 3000, seconds: 690, days: 12 },
      { id: "i3", meters: 5000, seconds: 1200, days: 20, race: true },
      { id: "i4", meters: 8000, seconds: 2000, days: 30 },
      { id: "i5", meters: 10000, seconds: 2550, days: 40 },
      { id: "i6", meters: 15000, seconds: 3950, days: 50 },
      { id: "i7", meters: 21097.5, seconds: 5700, days: 60 },
    ];
    // One grid for both curves, null where no run in the window reached.
    const curve = (id: string, maxDays: number) => ({
      id,
      distance: runs.map((r) => r.meters),
      values: runs.map((r) => (r.days <= maxDays ? r.seconds : null)),
      activity_id: runs.map((r) => (r.days <= maxDays ? r.id : null)),
    });
    mockedAthleteCurves.mockResolvedValueOnce({
      list: [curve("all", Number.POSITIVE_INFINITY), curve("90d", 90)],
      activities: Object.fromEntries(
        runs.map((r) => [
          r.id,
          {
            id: r.id,
            name: `Run ${r.id}`,
            start_date_local: daysAgo(r.days),
            race: r.race ?? false,
          },
        ]),
      ),
    } as unknown as IntervalsAthletePaceCurves);

    const result = await run();
    const text = result.content[0]?.text ?? "";

    expect(payload(result).sources).toHaveLength(7);
    for (const p of payload(result).predictions) {
      expect(p.contributions).toHaveLength(5);
    }
    expect(prediction(result, "5km").primary_source.activity_id).toBe("i3");
    expect(text).toContain("from 5000 m (race) in");
    expect(text).toContain("5000 m (race): 20:00");
    expect(text).not.toContain("Run i1");
    expect(text).toContain("1 more run with smaller weights");
  });

  describe("easy long runs beside a hard 5 km (#578)", () => {
    type Run = {
      id: string;
      meters: number;
      seconds: number;
      days: number;
      load?: number;
    };
    const curvesOf = (runs: Run[]) => {
      const curve = (id: string, maxDays: number) => {
        const inWindow = runs.filter((r) => r.days <= maxDays);
        return {
          id,
          distance: inWindow.map((r) => r.meters),
          values: inWindow.map((r) => r.seconds),
          activity_id: inWindow.map((r) => r.id),
        };
      };
      return {
        list: [curve("all", Number.POSITIVE_INFINITY), curve("90d", 90)],
        activities: Object.fromEntries(
          runs.map((r) => [
            r.id,
            {
              id: r.id,
              name: `Run ${r.id}`,
              start_date_local: `${daysAgo(r.days)}T08:00:00`,
              moving_time: r.seconds,
              training_load: r.load ?? null,
              race: false,
            },
          ]),
        ),
      } as unknown as IntervalsAthletePaceCurves;
    };
    const easy = (load?: number): Run[] =>
      [12, 14, 15, 16, 18, 21].map((km, i) => ({
        id: `e${km}`,
        meters: km * 1000,
        seconds: km * 330,
        days: 12 + i * 7,
        load,
      }));
    const hard: Run = { id: "h5", meters: 5000, seconds: 1200, days: 10 };

    it("judges the goal against the 20:00 and names the runs left out", async () => {
      mockedAthleteCurves.mockResolvedValueOnce(curvesOf([hard, ...easy()]));

      const result = await run({ raceDistance: "5km", goalTime: "20:00" });
      const text = result.content[0]?.text ?? "";

      expect(prediction(result, "5km").predicted_seconds).toBe(1200);
      expect(target(result).goal_assessment).toContain("right on what");
      expect(target(result).goal_vs_predicted_seconds).toBe(0);
      expect(payload(result).sources.map((s) => s.activity_id)).toEqual(["h5"]);

      const warning = payload(result).warnings.join(" ");
      expect(warning).toContain("Left out 6 runs as easy");
      expect(warning).toContain("5000 m in 20:00");
      // Newest first, five named.
      expect(warning).toContain("Run e12 (12 km in 1:06:00");
      expect(warning).toContain("and 1 more");
      expect(warning).not.toContain("Run e21");
      expect(text).toContain(warning);
      expect(text).toContain("1 run used as inputs");
      expect(text).toContain("6 left out as easy");
    });

    it("does not call a goal out of reach when only easy runs back the estimate", async () => {
      mockedAthleteCurves.mockResolvedValueOnce(curvesOf(easy(60)));

      const result = await run({ raceDistance: "5km", goalTime: "20:00" });

      const assessment = target(result).goal_assessment;
      expect(assessment).toContain("slow-side estimate");
      expect(assessment).not.toContain("blowing up");
      expect(prediction(result, "5km").confidence_notes.join(" ")).toContain(
        "slow-side estimate",
      );
    });

    it("names an ignored recording, and predicts from the rest", async () => {
      mockedAthleteCurves.mockResolvedValueOnce(
        curvesOf([
          { id: "gps", meters: 5000, seconds: 750, days: 5 },
          { id: "r10", meters: 10000, seconds: 2500, days: 12 },
          { id: "r21", meters: 21097.5, seconds: 5528, days: 20 },
        ]),
      );

      const result = await run({
        raceDistance: "half marathon",
        goalTime: "1:33:00",
      });

      expect(payload(result).warnings.join(" ")).toContain(
        "Ignored 5000 m in 12:30 from Run gps",
      );
      expect(
        prediction(result, "half marathon").predicted_seconds,
      ).toBeGreaterThan(5400);
    });

    it("still calls a goal far past the best older effort out of reach", async () => {
      mockedAthleteCurves.mockResolvedValue(
        curvesOf([
          { id: "old", meters: 5000, seconds: 1050, days: 730 },
          { id: "new", meters: 5000, seconds: 1200, days: 10 },
        ]),
      );

      const extreme = await run({ raceDistance: "5km", goalTime: "15:00" });
      expect(target(extreme).goal_assessment).toContain("blowing up");
      const near = await run({ raceDistance: "5km", goalTime: "17:40" });
      expect(target(near).goal_assessment).toContain("slow-side estimate");
    });

    it("says nothing about easy runs when none was left out", async () => {
      mockedAthleteCurves.mockResolvedValueOnce(curvesOf([hard]));

      const result = await run();

      expect(payload(result).warnings).toEqual([]);
      expect(result.content[0]?.text).not.toContain("left out as easy");
    });
  });

  describe("on the one-year fixture", () => {
    // The sanitised live account behind #41: 107 pace-curve points from 6
    // runs, which made a 150 KB response that Claude Code refused to show.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-09-26T09:00:00Z"));
      vi.stubEnv("TZ", "UTC");
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    });

    const runFixture = (raceDistance: string) => {
      mockedAthleteCurves.mockResolvedValueOnce(
        structuredClone(
          paceCurvesFixture,
        ) as unknown as IntervalsAthletePaceCurves,
      );
      return run({ raceDistance });
    };

    it("predicts from one point per run and lists at most five contributions", async () => {
      const result = await runFixture("half marathon");

      const sources = payload(result).sources;
      expect(sources).toHaveLength(6);
      expect(new Set(sources.map((s) => s.activity_id)).size).toBe(6);
      for (const p of payload(result).predictions) {
        expect(p.contributions.length).toBeLessThanOrEqual(5);
      }
      expect(result.content[0]?.text).toContain("6 runs used as inputs");
    });

    it("keeps the Half Marathon response under 20 KB and the Marathon one under 40 KB", async () => {
      const size = (result: RunResult) => ({
        structured: JSON.stringify(result.structuredContent).length,
        total:
          JSON.stringify(result.structuredContent).length +
          (result.content[0]?.text.length ?? 0),
      });

      // #41's reproduction case, measured the way the issue measured it.
      expect(size(await runFixture("half marathon")).structured).toBeLessThan(
        20_000,
      );
      // The largest call: two 43-row split tables.
      expect(size(await runFixture("marathon")).total).toBeLessThan(40_000);
    });
  });
});

describe("get-race-prediction with a course (#617)", () => {
  /** 10 km: flat, but for one climb of 60 m from km 4 to 5 and back down. */
  const distance = Array.from({ length: 1001 }, (_, i) => i * 10);
  const altitude = distance.map((d) =>
    d < 4000 || d > 6000 ? 20 : 20 + 0.06 * (d < 5000 ? d - 4000 : 6000 - d),
  );

  const serveActivity = (
    streams: Record<string, (number | null)[]>,
    activity: Record<string, unknown> = {},
  ) => {
    vi.mocked(getActivity).mockResolvedValue({
      id: "i77",
      name: "Hilly loop",
      type: "Run",
      use_elevation_correction: true,
      ...activity,
    } as never);
    vi.mocked(getActivityStreams).mockResolvedValue(
      Object.entries({
        time: distance.map((_, i) => i * 3),
        ...streams,
      }).map(([type, data]) => ({ type, data })) as never,
    );
  };
  const hilly = () => serveActivity({ distance, fixed_altitude: altitude });
  const curves = () =>
    mockedAthleteCurves.mockResolvedValue(curvesWithPoint(10_000, 2700));
  const courseOf = (result: RunResult) => {
    const course = payload(result).target?.course;
    if (!course) throw new Error("expected a course");
    return course;
  };

  beforeEach(curves);
  afterEach(() => vi.resetAllMocks());

  it("follows the hills and ends on the goal", async () => {
    hilly();
    const result = await run({
      raceDistance: "10km",
      goalTime: "45:00",
      course: "i77",
    });
    const course = courseOf(result);
    expect(course).toMatchObject({
      type: "activity",
      id: "i77",
      version: null,
      distance_m: 10_000,
      distance_difference_m: 0,
      climb_m: 60,
      descent_m: 60,
      elevation_source: "corrected",
    });
    expect(course.splits.at(-1)!.cumulative_seconds).toBe(2700);
    expect(course.splits[4]).toMatchObject({ climb_m: 60, descent_m: 0 });
    expect(course.splits[4]!.pace_sec_per_km).toBeGreaterThan(
      course.splits[0]!.pace_sec_per_km + 40,
    );
    expect(course.climbs).toHaveLength(1);
    expect(course.flat_equivalent_seconds! + course.cost_seconds).toBe(2700);
    const text = result.content[0]!.text;
    expect(text).toContain("Your goal here takes the effort of a flat");
    expect(text).toContain("corrected elevation");
    expect(text).toContain("intervals.icu (Strava) grade factor");
    expect(text).toContain("Main climbs");
    // The even and negative tables do not change.
    expect(payload(result).target!.splits.map((s) => s.strategy)).toEqual([
      "even",
      "negative",
    ]);
  });

  it("judges the goal by its flat time, not by the time on the hills", async () => {
    // Up and down 6% all the way: the goal is slower than the prediction,
    // but on this course it takes a faster run.
    serveActivity({
      distance,
      fixed_altitude: distance.map(
        (d) => 20 + 0.06 * (d % 1000 < 500 ? d % 1000 : 1000 - (d % 1000)),
      ),
    });
    const result = await run({
      raceDistance: "10km",
      goalTime: "46:00",
      course: "i77",
    });
    const target = payload(result).target!;
    expect(target.goal_vs_predicted_seconds).toBe(60);
    expect(courseOf(result).flat_equivalent_seconds).toBeLessThan(2700);
    expect(target.goal_assessment).toContain(
      "Your goal on this course takes the effort of a flat 4",
    );
    expect(target.goal_assessment).toContain("faster than the 45:00 predicted");
  });

  it("says that a prediction does not know the course, and its cost", async () => {
    hilly();
    const result = await run({ raceDistance: "10km", course: "i77" });
    const course = courseOf(result);
    expect(course.flat_equivalent_seconds).toBeNull();
    expect(course.cost_seconds).toBeGreaterThan(0);
    expect(result.content[0]!.text).toContain(
      "The prediction does not know the course",
    );
  });

  it("gives the even table on a flat course with no altitude, and warns", async () => {
    serveActivity({ distance });
    const result = await run({ raceDistance: "10km", course: "i77" });
    const course = courseOf(result);
    const even = payload(result).target!.splits[0]!.splits;
    expect(course.splits.map((s) => s.split_seconds)).toEqual(
      even.map((s) => s.split_seconds),
    );
    expect(course.elevation_source).toBeNull();
    expect(course.climbs).toEqual([]);
    expect(payload(result).warnings).toContainEqual(
      expect.stringContaining("has no altitude from km 0 to 10"),
    );
  });

  it("scales a longer course and warns past 5%", async () => {
    const long = distance.map((d) => d * 1.1);
    serveActivity(
      { distance: long, altitude },
      { use_elevation_correction: false },
    );
    const result = await run({ raceDistance: "10km", course: "i77" });
    const course = courseOf(result);
    expect(course.distance_difference_m).toBe(1000);
    expect(course.elevation_source).toBe("barometric");
    expect(course.splits.at(-1)!.cumulative_m).toBe(10_000);
    expect(result.content[0]!.text).toContain("1000 m longer");
    const warnings = payload(result).warnings.join("\n");
    expect(warnings).toContain("10% longer");
    expect(warnings).toContain("Elevation correction is off");
  });

  it("refuses a course of another race distance, before the pace curves", async () => {
    hilly();
    const result = await run({ raceDistance: "marathon", course: "i77" });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toMatch(/^❌ The course is 10 km/);
    expect(mockedAthleteCurves).not.toHaveBeenCalled();
  });

  it("names an activity that is not there or has no streams", async () => {
    vi.mocked(getActivity).mockRejectedValue(handledNotFound("getActivity"));
    const missing = await run({ raceDistance: "10km", course: "i9" });
    expect(missing.isError).toBe(true);
    expect(missing.content[0]!.text).toContain("No activity i9");

    serveActivity({});
    const noDistance = await run({ raceDistance: "10km", course: "i77" });
    expect(noDistance.content[0]!.text).toContain("no distance stream");
    vi.mocked(getActivityStreams).mockResolvedValue([]);
    const noStreams = await run({ raceDistance: "10km", course: "i77" });
    expect(noStreams.content[0]!.text).toContain("no recorded streams");
  });

  it("says that the course is not used when there is nothing to predict from", async () => {
    hilly();
    mockedAthleteCurves.mockResolvedValue({
      list: [],
      activities: {},
    } as never);
    const result = await run({ raceDistance: "10km", course: "i77" });
    expect(payload(result).target).toBeNull();
    expect(payload(result).warnings.at(-1)).toContain("course is not used");
  });

  it("paces a goal on the course with nothing to predict from (#690)", async () => {
    hilly();
    mockedAthleteCurves.mockResolvedValue({
      list: [],
      activities: {},
    } as never);
    const result = await run({
      raceDistance: "10km",
      goalTime: "45:00",
      course: "i77",
    });
    expect(courseOf(result).splits.at(-1)?.cumulative_formatted).toBe("45:00");
    expect(courseOf(result).flat_equivalent_seconds).toBeLessThan(2700);
    expect(payload(result).target?.goal_assessment).toContain(
      "nothing to judge this goal by",
    );
  });

  it("reads the recorded altitude of a course with a false climb (#692)", async () => {
    // Low by 50 m at the start: the total gains stay under the ratio.
    const hill = distance.map(
      (d) =>
        60 + (120 * (d % 2000 < 1000 ? d % 2000 : 2000 - (d % 2000))) / 5000,
    );
    serveActivity({
      distance,
      altitude: hill,
      fixed_altitude: hill.map((v, i) => v - 50 * Math.max(0, 1 - i / 20)),
    });
    const result = await run({ raceDistance: "10km", course: "i77" });
    expect(courseOf(result).elevation_source).toBe("barometric");
    expect(payload(result).warnings.join(" ")).toContain("from km 0.0 to 0.2");
  });

  it("needs raceDistance, and takes an activity or a route id only", () => {
    const ok = (args: unknown) =>
      getRacePredictionTool.inputSchema.safeParse(args).success;
    expect(ok({ course: "i77" })).toBe(false);
    expect(ok({ course: "i77", raceDistance: "10km" })).toBe(true);
    expect(ok({ course: 77, raceDistance: "10km" })).toBe(true);
    expect(ok({ course: makeRouteId("draft"), raceDistance: "10km" })).toBe(
      true,
    );
    expect(ok({ course: makeRouteId("corridor"), raceDistance: "10km" })).toBe(
      false,
    );
  });

  describe("on a stored route", () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), "race-course-"));
      vi.stubEnv("DATA_DIR", dir);
    });
    afterEach(async () => {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    });

    /** 5 km north from `lat`; `base` is where its altitude starts. */
    const leg = (id: string, lat: number, base: number): StoredSegment => ({
      id,
      kind: "generated",
      label: id,
      source: { type: "ors", purpose: "route" },
      track: {
        coordinates: Array.from({ length: 101 }, (_, i) => [
          lat + (i * 50) / 111_195,
          151,
        ]),
        distance: Array.from({ length: 101 }, (_, i) => i * 50),
        altitude: Array.from({ length: 101 }, () => base),
      },
      climb_m: 0,
      climb_source: base > 100 ? "recorded" : "elevation_model",
      path_share: null,
      vias: [],
      flexible: false,
      notes: [],
    });

    it("reads its latest version, and no wall where two sources meet", async () => {
      const route_id = makeRouteId("draft");
      await createRoute({
        route_id,
        name: "Race loop",
        kind: "draft",
        next_id: 3,
        segments: [leg("a", -33, 10), leg("b", -33 + 5000 / 111_195, 140)],
        change: "Stitched",
        warnings: [],
      });
      const course = courseOf(
        await run({ raceDistance: "10km", course: route_id }),
      );
      expect(course).toMatchObject({
        type: "route",
        id: route_id,
        version: 1,
        name: "Race loop",
        climb_m: 0,
        cost_seconds: 0,
        elevation_source: "elevation_model+recorded",
      });
      expect(getActivity).not.toHaveBeenCalled();
    });

    it("says when the route is not there", async () => {
      const result = await run({
        raceDistance: "10km",
        course: makeRouteId("draft"),
      });
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toMatch(/^❌/);
    });
  });
});
