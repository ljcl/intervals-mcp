import { describe, expect, it } from "vitest";
import {
  longRunHalves,
  longRunRows,
  longRunsToRead,
  longRunTemperatureSource,
  longRunTrend,
} from "./longRunProgress";
import { aggregateWeeks, type TrainingLoadActivity } from "./trainingLoad";
import { addDays } from "./utils/localDate";

type Run = TrainingLoadActivity & { race?: boolean | null };

/** A Sunday run in week `week` of the block. */
const sunday = (week: number, overrides: Run | Partial<Run> = {}): Run => ({
  id: `w${week}`,
  type: "Run",
  start_date_local: `${addDays("2026-01-04", week * 7)}T07:00:00`,
  distance: 20_000,
  moving_time: 6000,
  gap: 3,
  average_heartrate: 150,
  ...overrides,
});

const rowsOf = (runs: Run[], partialWeekStart: string | null = null) =>
  longRunRows(
    aggregateWeeks(runs, [], runs[runs.length - 1]!.start_date_local),
    runs,
    partialWeekStart,
  );

describe("longRunRows", () => {
  it("takes each week's longest run and skips a week with none", () => {
    const rows = rowsOf([
      sunday(0),
      sunday(0, { id: "short", distance: 8000 }),
      sunday(2, { race: true }),
    ]);
    expect(rows.map((r) => [r.id, r.date, r.km, r.race])).toEqual([
      ["w0", "2026-01-04", 20, false],
      ["w2", "2026-01-18", 20, true],
    ]);
  });
});

describe("a long run cut by walk breaks", () => {
  it("is compared like any steady run", () => {
    // 10 laps of different times that cover the whole 100 minutes.
    const interval_summary = [
      "1x 21m0s 146bpm",
      "1x 50s 138bpm",
      "1x 9m10s 150bpm",
      "1x 1m30s 141bpm",
      "1x 26m0s 152bpm",
      "1x 35s 140bpm",
      "1x 6m25s 151bpm",
      "1x 2m15s 143bpm",
      "1x 19m15s 154bpm",
      "1x 13m0s 156bpm",
    ];
    const rows = rowsOf([sunday(0), sunday(1, { interval_summary })]);
    expect(rows[1]).toMatchObject({ repSession: false });
    expect(longRunTrend(rows)!.later).toMatchObject({
      runs: 1,
      efficiency: { ef: 1.2, runs: 1 },
    });
  });
});

describe("longRunHalves", () => {
  it("names the run that an odd count leaves out, and none for an even one", () => {
    const odd = [
      sunday(0),
      sunday(1, { race: true }),
      sunday(2),
      sunday(3, { race: true }),
      sunday(4),
    ];
    expect(longRunHalves(rowsOf(odd))!.middle?.id).toBe("w2");
    expect(longRunHalves(rowsOf([...odd, sunday(5)]))!.middle).toBeNull();
  });
});

describe("longRunTrend", () => {
  it("leaves the middle run of an odd count out", () => {
    const trend = longRunTrend(
      rowsOf([
        sunday(0, { distance: 16_000 }),
        sunday(1, { distance: 99_000 }),
        sunday(2, { distance: 24_000, average_heartrate: 144 }),
      ]),
    )!;
    expect(trend).toMatchObject({
      earlier: { runs: 1, km: 16, efficiency: { ef: 1.2, runs: 1 } },
      later: { runs: 1, km: 24, efficiency: { ef: 1.25, runs: 1 } },
      changeKm: 8,
      efficiencyChangePct: 4.2,
      driftChangePts: null,
    });
  });

  it("averages drift over the runs that have one", () => {
    const rows = rowsOf([sunday(0), sunday(1), sunday(2), sunday(3)]);
    const trend = longRunTrend(
      rows,
      new Map([
        ["w0", 8],
        ["w1", null],
        ["w2", 4],
        ["w3", 5],
      ]),
    )!;
    expect(trend.earlier).toMatchObject({ driftPct: 8, driftRuns: 1 });
    expect(trend.later).toMatchObject({ driftPct: 4.5, driftRuns: 2 });
    expect(trend.driftChangePts).toBe(-3.5);
  });

  it("gives no weather note with no efficiency or drift to explain", () => {
    const noHr = { average_heartrate: null };
    const trend = longRunTrend(
      rowsOf([
        sunday(0, { ...noHr, average_temp: 8 }),
        sunday(1, { ...noHr, average_temp: 20 }),
      ]),
    )!;
    expect(trend.efficiencyChangePct).toBeNull();
    expect(trend.weather).toEqual({
      changeC: 12,
      notCompared: null,
      note: null,
    });
  });

  it("reads the temperature only of the runs behind the change", () => {
    const rows = rowsOf([
      sunday(0, { average_temp: 17 }),
      sunday(1, { average_temp: 8, average_heartrate: null }),
      sunday(2, { average_temp: 35, average_heartrate: null }),
      sunday(3, { average_temp: 17 }),
    ]);
    const trend = longRunTrend(rows)!;
    expect(trend).toMatchObject({
      earlier: { runs: 2, temperature: { temperatureC: 17, runs: 1 } },
      later: { runs: 2, temperature: { temperatureC: 17, runs: 1 } },
      temperatureBasis: "efficiency",
      weather: { changeC: 0, note: null },
    });
    // With a drift compared, the temperatures are of the runs that have one.
    const withDrift = longRunTrend(
      rows,
      new Map([
        ["w0", null],
        ["w1", 0],
        ["w3", 4],
      ]),
    )!;
    expect(withDrift).toMatchObject({
      temperatureBasis: "drift",
      weather: { changeC: 9, note: expect.stringContaining("9 °C warmer") },
    });
  });

  it("is null with one comparable run", () => {
    expect(
      longRunTrend(rowsOf([sunday(0), sunday(1)], "2026-01-05")),
    ).toBeNull();
  });
});

describe("longRunTemperatureSource", () => {
  it("follows the comparison, else the source most runs have", () => {
    // More runs have a file temperature, but only the weather service covers
    // both halves.
    const compared = rowsOf([
      sunday(0, { average_temp: 10, average_weather_temp: 9 }),
      sunday(1, { average_temp: 10 }),
      sunday(2, { average_weather_temp: 9 }),
      sunday(3, { average_weather_temp: 9 }),
    ]);
    expect(longRunTemperatureSource(compared, longRunTrend(compared))).toBe(
      "intervals.icu",
    );
    const one = rowsOf([sunday(0, { average_temp: 10 })]);
    expect(longRunTemperatureSource(one, null)).toBe("file");
    expect(longRunTemperatureSource(rowsOf([sunday(0)]), null)).toBeNull();
  });
});

describe("longRunsToRead", () => {
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

  it("spreads the reads over a long block", () => {
    const rows = rowsOf(Array.from({ length: 9 }, (_, i) => sunday(i)));
    expect(ids(longRunsToRead(rows, 3))).toEqual(["w0", "w4", "w8"]);
  });

  it("fills up with the newest races, never a rep session", () => {
    const rows = rowsOf([
      sunday(0, { race: true }),
      sunday(1),
      sunday(2, { race: true }),
      sunday(3, { interval_summary: ["6x 5m0s 170bpm"] }),
      sunday(4),
    ]);
    expect(ids(longRunsToRead(rows, 3))).toEqual(["w1", "w2", "w4"]);
    expect(ids(longRunsToRead(rows, 2))).toEqual(["w1", "w4"]);
  });
});
