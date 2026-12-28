import { describe, expect, it } from "vitest";
import { type IntervalsActivity } from "./intervalsClient";
import {
  type BlockPair,
  buildBlock,
  compareBlocks,
  resolveBlocks,
} from "./trainingBlocks";

const TODAY = "2026-06-24"; // A Wednesday.

const pair = (
  earlierEnd: string,
  laterEnd: string,
  weeks: number,
): BlockPair => {
  const resolved = resolveBlocks({ earlierEnd, laterEnd, weeks, today: TODAY });
  if ("error" in resolved) throw new Error(resolved.error);
  return resolved;
};
const errorOf = (earlierEnd: string, laterEnd: string, weeks: number) => {
  const resolved = resolveBlocks({ earlierEnd, laterEnd, weeks, today: TODAY });
  return "error" in resolved ? resolved.error : null;
};

let nextId = 0;
const run = (
  date: string,
  km: number,
  overrides: Partial<IntervalsActivity> = {},
): IntervalsActivity =>
  ({
    id: `i${++nextId}`,
    name: "Run",
    type: "Run",
    start_date_local: `${date}T07:00:00`,
    distance: km * 1000,
    moving_time: km * 360,
    total_elevation_gain: 10,
    icu_training_load: km * 5,
    ...overrides,
  }) as IntervalsActivity;

describe("resolveBlocks", () => {
  it("counts whole weeks back from each last day, on any weekday", () => {
    // A Saturday race against a Sunday race.
    expect(pair("2025-10-11", "2026-06-21", 2)).toEqual({
      earlier: { start: "2025-09-28", end: "2025-10-11", readTo: "2025-10-11" },
      later: { start: "2026-06-08", end: "2026-06-21", readTo: "2026-06-21" },
      weeks: 2,
      days: 14,
      finished: true,
      readsToday: false,
    });
  });

  it("cuts both blocks to the same day while the later one is not over", () => {
    const blocks = pair("2025-10-12", "2026-07-05", 4);
    expect(blocks.finished).toBe(false);
    expect(blocks.readsToday).toBe(true);
    expect(blocks.later).toMatchObject({ start: "2026-06-08", readTo: TODAY });
    expect(blocks.days).toBe(17);
    expect(blocks.earlier).toMatchObject({
      start: "2025-09-15",
      end: "2025-10-12",
      readTo: "2025-10-01",
    });
  });

  it("is finished, with today in it, when the later block ends today", () => {
    expect(pair("2025-10-12", TODAY, 1)).toMatchObject({
      finished: true,
      readsToday: true,
      days: 7,
    });
  });

  it("allows blocks that touch and refuses ones that share a day", () => {
    expect(errorOf("2026-06-07", "2026-06-21", 2)).toBeNull();
    expect(errorOf("2026-06-08", "2026-06-21", 2)).toContain(
      "Use days 7 or fewer,",
    );
    expect(errorOf("2026-06-18", "2026-06-21", 2)).toContain(
      "Use other dates.",
    );
  });

  it("refuses swapped ends and a later block that has not started", () => {
    expect(errorOf("2026-06-21", "2025-06-21", 2)).toContain("must be before");
    expect(errorOf("2025-06-21", "2026-07-26", 2)).toContain(
      "has not started: 2 weeks to 2026-07-26 start on 2026-07-13",
    );
    // Both rules together leave no length that works, so none is suggested.
    expect(errorOf("2026-06-23", "2026-07-17", 12)).toContain(
      "Use other dates.",
    );
    // An earlier block that is itself ahead cannot get past these checks.
    expect(errorOf("2026-07-01", "2026-07-26", 2)).not.toBeNull();
  });
});

describe("buildBlock", () => {
  // Saturday 2026-05-30 to Friday 2026-06-12.
  const span = pair("2025-06-12", "2026-06-12", 2).later;

  it("puts a run in the block's own week, not in a Monday week", () => {
    const block = buildBlock(
      [run("2026-05-30", 10), run("2026-06-05", 12), run("2026-06-06", 20)],
      [],
      span,
    );
    expect(block.weeks).toEqual([
      { start: "2026-05-30", runs: 2, km: 22, longRunKm: 12, load: 110 },
      { start: "2026-06-06", runs: 1, km: 20, longRunKm: 20, load: 100 },
    ]);
    expect(block).toMatchObject({ kmPerWeek: 21, runsPerWeek: 1.5 });
  });

  it("keeps other days out, and counts other sports only in the whole-body load", () => {
    const block = buildBlock(
      [
        run("2026-05-29", 50),
        run("2026-06-13", 50),
        run("2026-06-01", 10),
        run("2026-06-02", 40, { type: "Ride" }),
      ],
      [],
      span,
    );
    expect(block.totals).toMatchObject({ runs: 1, distance_km: 10, load: 50 });
    expect(block.load).toBe(250);
    expect(block.weeks[1]).toMatchObject({ runs: 0, km: 0, longRunKm: null });
  });

  it("leaves races and a cut week out of the average long run only", () => {
    const cut = { ...span, end: "2026-06-19", readTo: "2026-06-14" };
    const block = buildBlock(
      [
        run("2026-06-01", 16),
        run("2026-06-07", 42.2, { race: true }),
        run("2026-06-13", 5),
      ],
      [],
      cut,
    );
    expect(block.weeks).toHaveLength(3);
    expect(block).toMatchObject({ longRunKm: 16, longRuns: 1 });
    expect(block.races).toHaveLength(1);
    expect(block.totals.longest_run?.distance_km).toBe(42.2);
  });

  it("leaves the last week out of the average long run, so an unmarked race is not in it", () => {
    const race = run("2026-06-12", 42.2);
    // Race-pace blocks inside a long run do not make it less long.
    const long = run("2026-06-01", 30, {
      interval_summary: ["3x 24m0s 155bpm"],
    });
    const block = buildBlock([long, race], [], span);
    expect(block.repSessions).toBe(1);
    expect(block).toMatchObject({ longRunKm: 30, longRuns: 1 });
  });

  it("counts Strava stubs and keeps them out of the numbers", () => {
    const block = buildBlock(
      [
        run("2026-06-01", 10, { source: "STRAVA" }),
        run("2026-06-20", 10, { source: "STRAVA" }),
        run("2026-06-10", 8),
      ],
      [],
      span,
    );
    expect(block).toMatchObject({ stravaStubs: 1, totals: { runs: 1 } });
  });

  it("counts empty first weeks and keeps their rows", () => {
    const block = buildBlock([run("2026-06-10", 8)], [], span);
    expect(block.emptyFirstWeeks).toBe(1);
    expect(block.weeks).toHaveLength(2);
    expect(buildBlock([], [], span)).toMatchObject({
      emptyFirstWeeks: 2,
      longRunKm: null,
      fitness: null,
      zones: null,
    });
  });

  it("reads CTL from the day before the block to its last day", () => {
    const block = buildBlock(
      [],
      [
        { date: "2026-05-29", ctl: 40 },
        { date: "2026-06-11", ctl: 45 },
        { date: "2026-06-13", ctl: 99 },
      ],
      span,
    );
    expect(block.fitness).toEqual({
      start: { date: "2026-05-29", ctl: 40 },
      end: { date: "2026-06-11", ctl: 45 },
    });
  });
});

describe("compareBlocks", () => {
  const { earlier, later } = pair("2025-06-12", "2026-06-12", 2);
  const zones = (limits: number[], times: number[]) => ({
    icu_hr_zones: limits,
    icu_hr_zone_times: times,
  });
  const LIMITS = [130, 145, 155, 165, 190];

  it("gives later minus earlier, with each percentage on the earlier block", () => {
    const { change } = compareBlocks(
      buildBlock(
        [run("2025-06-10", 20)],
        [{ date: "2025-06-01", ctl: 30 }],
        earlier,
      ),
      buildBlock(
        [run("2026-06-10", 30)],
        [{ date: "2026-06-01", ctl: 42.5 }],
        later,
      ),
    );
    expect(change).toMatchObject({
      runs: 0,
      km: 10,
      kmPct: 50,
      load: 50,
      loadPct: 50,
      runLoadPct: 50,
      longRunKm: null,
      ctlEnd: 12.5,
    });
  });

  it("leaves unknown differences null instead of 0", () => {
    const { change, temperature } = compareBlocks(
      buildBlock([], [], earlier),
      buildBlock([run("2026-06-10", 30)], [], later),
    );
    expect(change).toMatchObject({
      km: 30,
      kmPct: null,
      longRunKm: null,
      easyPts: null,
      efficiencyPct: null,
      ctlEnd: null,
    });
    expect(temperature.notCompared).toContain("either block");
  });

  it("sets CTL against CTL only on the same day of each block", () => {
    const change = (laterDate: string) =>
      compareBlocks(
        buildBlock([], [{ date: "2025-06-12", ctl: 50 }], earlier),
        buildBlock([], [{ date: laterDate, ctl: 55 }], later),
      ).change;
    expect(change("2026-06-11").ctlEnd).toBe(5);
    expect(change("2026-06-08").ctlEnd).toBeNull();
  });

  it("compares efficiency and the temperature of the same runs", () => {
    const steady = { gap: 3, average_heartrate: 150, average_temp: 10 };
    const { change, temperature } = compareBlocks(
      buildBlock([run("2025-06-10", 10, steady)], [], earlier),
      buildBlock(
        [run("2026-06-10", 10, { ...steady, gap: 3.3, average_temp: 20 })],
        [],
        later,
      ),
    );
    expect(change.efficiencyPct).toBe(10);
    expect(temperature.changeC).toBe(10);
    expect(temperature.note).toContain("The later block was 10 °C warmer");
  });

  it("flags HR zone limits that changed between or inside the blocks", () => {
    const block = (span: typeof later, ...limits: number[][]) =>
      buildBlock(
        limits.map((l) =>
          run(span.readTo, 5, zones(l, [600, 600, 300, 300, 0])),
        ),
        [],
        span,
      );
    const changed = [132, 147, 157, 167, 190];
    const same = compareBlocks(block(earlier, LIMITS), block(later, LIMITS));
    expect(same.splitLimitsDiffer).toBe(false);
    expect(same.change.easyPts).toBe(0);
    // Only max HR moved: easy, moderate and hard keep their limits.
    expect(
      compareBlocks(
        block(earlier, LIMITS),
        block(later, [130, 145, 155, 165, 195]),
      ).splitLimitsDiffer,
    ).toBe(false);
    expect(
      compareBlocks(block(earlier, LIMITS), block(later, changed))
        .splitLimitsDiffer,
    ).toBe(true);
    expect(
      compareBlocks(block(earlier, LIMITS), block(later, LIMITS, changed))
        .splitLimitsDiffer,
    ).toBe(true);
  });
});
