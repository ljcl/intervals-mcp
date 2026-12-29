import { beforeEach, describe, expect, it, vi } from "vitest";
import { handledRateLimit } from "../__fixtures__";
import {
  getWellness,
  type IntervalsActivity,
  type IntervalsWellness,
  listActivities,
} from "../intervalsClient";
import { addDays } from "../utils/localDate";
import { compareTrainingBlocksTool } from "./compareTrainingBlocks";
import { CompareTrainingBlocksOutputSchema } from "./outputs";

vi.mock("../intervalsClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../intervalsClient")>()),
  getWellness: vi.fn(),
  listActivities: vi.fn(),
}));
vi.mock("../config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../config")>()),
  getTimeZone: vi.fn(() => "UTC"),
}));

const TODAY = "2026-06-24";
const LIMITS = [130, 145, 155, 165, 190];

const run = (
  date: string,
  km: number,
  overrides: Partial<IntervalsActivity> = {},
) =>
  ({
    id: `i${date}`,
    name: "Morning run",
    type: "Run",
    start_date_local: `${date}T07:00:00`,
    distance: km * 1000,
    moving_time: km * 360,
    total_elevation_gain: 10,
    icu_training_load: km * 5,
    gap: 2.8,
    average_heartrate: 150,
    average_temp: 10,
    icu_hr_zones: LIMITS,
    icu_hr_zone_times: [km * 180, km * 90, km * 90, 0, 0],
    ...overrides,
  }) as IntervalsActivity;

let history: IntervalsActivity[];

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(`${TODAY}T12:00:00Z`) });
  history = [];
  vi.mocked(listActivities)
    .mockReset()
    .mockImplementation(async (_key, { oldest, newest }) =>
      history.filter((a) => {
        const day = a.start_date_local.slice(0, 10);
        return day >= oldest && day <= newest;
      }),
    );
  vi.mocked(getWellness)
    .mockReset()
    .mockImplementation(async (_key, { oldest, newest }) => {
      const rows: IntervalsWellness[] = [];
      for (let d = oldest; d <= newest; d = addDays(d, 1)) {
        const ctl = d < "2026-01-01" ? 40 : 50;
        rows.push({ id: d, ctl, atl: 45 } as IntervalsWellness);
      }
      return rows;
    });
  return () => vi.useRealTimers();
});

type Args = Parameters<typeof compareTrainingBlocksTool.execute>[0];
async function call(args: Args) {
  const result = await compareTrainingBlocksTool.execute(args, "key");
  return {
    text: result.content[0]!.text,
    isError: "isError" in result && result.isError,
    data:
      "structuredContent" in result
        ? CompareTrainingBlocksOutputSchema.strict().parse(
            result.structuredContent,
          )
        : null,
  };
}

describe("compare-training-blocks", () => {
  it("compares two finished blocks and draws no verdict", async () => {
    history = [
      run("2025-10-01", 10),
      run("2025-10-12", 21.1, { race: true, name: "Half marathon" }),
      run("2026-06-10", 15),
      run("2026-06-20", 25),
    ];
    const { text, data } = await call({
      earlierEnd: "2025-10-12",
      laterEnd: "2026-06-21",
      days: 14,
    });

    expect(data).toMatchObject({
      days_compared: 14,
      finished: true,
      warnings: [],
      earlier: { distance_km: 31.1, long_run_avg_km: 10 },
      later: { distance_km: 40, long_run_avg_km: 15, ctl_end: { ctl: 50 } },
      change: { distance_km: 8.9, long_run_avg_km: 5, ctl_end: 10 },
    });
    expect(data!.weekly.map((w) => w.weeks_to_end)).toEqual([2, 1]);
    expect(text).toContain(
      "Distance: 31.1 km (15.6 km/week), then 40 km (20 km/week) (+8.9 km, +28.6%)",
    );
    expect(text).toContain(
      "2025-10-12 (earlier block) Half marathon: 21.1 km in",
    );
    expect(text).toContain("Last week: 21.1 km in 1 run");
    expect(text).toContain("Fitness (CTL) at the end: 40 on 2025-10-12");
    expect(text).not.toMatch(/fitter|stronger|better than/);
    // The day before each block is read for the CTL it started from.
    expect(vi.mocked(getWellness).mock.calls.map((c) => c[1].oldest)).toEqual([
      "2025-09-28",
      "2026-06-07",
    ]);
  });

  it("sets a build that is not over against the same days of the last one", async () => {
    history = [
      run("2025-09-20", 12),
      run("2025-10-11", 30), // Past the cut: not compared.
      run("2026-06-12", 14),
    ];
    const { text, data } = await call({
      earlierEnd: "2025-10-12",
      laterEnd: "2026-07-05",
      days: 28,
    });

    expect(data).toMatchObject({
      finished: false,
      days_compared: 17,
      earlier: { distance_km: 12, read_through: "2025-10-01" },
      later: { distance_km: 14, read_through: TODAY },
    });
    expect(data!.weekly.map((w) => w.days)).toEqual([7, 7, 3]);
    expect(text).toContain("4 weeks each, the first 17 days of both");
    expect(text).toContain(
      "both blocks are read for their first 17 days of 28",
    );
    expect(text).toContain(`Today (${TODAY}) counts`);
    expect(text).toContain("Week 2 to go (3 of 7 days)");
    expect(text).toContain("at the last day compared");
  });

  it("ends the later block today, 12 weeks long, by default", async () => {
    history = [run(TODAY, 5)];
    const { data, text } = await call({ earlierEnd: "2025-10-12" });
    expect(text).toContain("laterEnd was not given");
    expect(data).toMatchObject({ weeks: 12, later: { end: TODAY } });
  });

  it("names the weather and a change of HR zone limits", async () => {
    history = [
      run("2025-10-10", 10),
      run("2026-06-20", 10, {
        average_temp: 22,
        icu_hr_zones: [132, 147, 157, 167, 190],
      }),
    ];
    const { text, data } = await call({
      earlierEnd: "2025-10-12",
      laterEnd: "2026-06-21",
      days: 7,
    });
    expect(data!.efficiency_temperature).toMatchObject({
      change_c: 12,
      not_compared: null,
    });
    expect(text).toContain("The later block was 12 °C warmer");
    expect(text).toContain(
      "earlier block: 145 and 155; later block: 147 and 157",
    );
  });

  it("says why temperatures are not compared", async () => {
    history = [
      run("2025-10-10", 10, { average_temp: null }),
      run("2026-06-20", 10),
    ];
    const { text } = await call({
      earlierEnd: "2025-10-12",
      laterEnd: "2026-06-21",
      days: 7,
    });
    expect(text).toContain("no run in the earlier block has one");
  });

  it("warns about a block with no runs or no activity", async () => {
    history = [run("2026-06-20", 10, { type: "Ride" })];
    vi.mocked(getWellness).mockResolvedValue([]);
    const { text, data } = await call({
      earlierEnd: "2025-10-12",
      laterEnd: "2026-06-21",
      days: 14,
    });
    expect(text).toContain("Earlier block: no activity with data from");
    expect(text).toContain(
      "Later block: no activity with data in its first 1 week,",
    );
    expect(text).toContain("Later block: no run from 2026-06-08");
    expect(text).toContain("Average pace: unknown, then unknown");
    expect(data!.later).toMatchObject({ ctl_end: null, intensity: null });
  });

  it("names Strava stubs and a CTL that is not from the same day", async () => {
    history = [
      run("2025-10-10", 10, { source: "STRAVA" }),
      run("2026-06-20", 10),
    ];
    vi.mocked(getWellness).mockImplementation(async (_key, { oldest }) => [
      {
        id: addDays(oldest, oldest < "2026" ? 0 : 9),
        ctl: 40,
        atl: 40,
      } as IntervalsWellness,
    ]);
    const { text, data } = await call({
      earlierEnd: "2025-10-12",
      laterEnd: "2026-06-21",
      days: 14,
    });
    expect(text).toContain(
      "Earlier block: 1 activity synced from Strava is not",
    );
    expect(text).toContain("CTL) at the start and the end is not compared");
    expect(data!.change).toMatchObject({ ctl_start: null, ctl_end: null });
  });

  it("rounds days up to whole weeks", async () => {
    const { data } = await call({
      earlierEnd: "2025-10-12",
      laterEnd: "2026-06-21",
      days: 15,
    });
    expect(data).toMatchObject({ weeks: 3, days_compared: 21 });
  });

  it("lists the newest 10 races of a block and counts them all", async () => {
    history = Array.from({ length: 12 }, (_, i) =>
      run(addDays("2026-06-01", i), 5, { race: true }),
    );
    const { text, data } = await call({
      earlierEnd: "2025-10-12",
      laterEnd: "2026-06-21",
      days: 28,
    });
    expect(data!.later.race_count).toBe(12);
    expect(data!.later.races).toHaveLength(10);
    expect(data!.later.races[0]!.date).toBe("2026-06-03");
    expect(text).toContain("the newest 10 of its 12 races are listed");
  });

  it("refuses blocks it cannot line up before any read", async () => {
    const { text, isError } = await call({
      earlierEnd: "2026-06-10",
      laterEnd: "2026-06-21",
      days: 28,
    });
    expect(isError).toBe(true);
    expect(text).toMatch(/^❌ The blocks overlap/);
    expect(listActivities).not.toHaveBeenCalled();
    expect(getWellness).not.toHaveBeenCalled();
  });

  it("passes a rate limit through the shared error text", async () => {
    vi.mocked(listActivities).mockRejectedValue(
      handledRateLimit("listActivities"),
    );
    const { text, isError } = await call({ earlierEnd: "2025-10-12" });
    expect(isError).toBe(true);
    expect(text).toMatch(/^❌/);
  });
});
