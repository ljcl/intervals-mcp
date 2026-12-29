import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handledRateLimit } from "../__fixtures__/errors";
import {
  getWellness,
  type IntervalsActivity,
  type IntervalsWellness,
  listActivities,
} from "../intervalsClient";
import { addDays } from "../utils/localDate";
import { getRunningBreaksTool } from "./getRunningBreaks";

vi.mock("../intervalsClient", async () => ({
  ...(await vi.importActual<typeof import("../intervalsClient")>(
    "../intervalsClient",
  )),
  getWellness: vi.fn(),
  listActivities: vi.fn(),
}));
vi.mock("../config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../config")>()),
  getTimeZone: () => "UTC",
}));

const TODAY = "2026-06-30";

const runs = (oldest: string, days: number, km: number) =>
  Array.from(
    { length: Math.ceil(days / 2) },
    (_, i) =>
      ({
        id: `i${oldest}-${i}`,
        start_date_local: `${addDays(oldest, i * 2)}T07:00:00`,
        type: "Run",
        distance: km * 1000,
        moving_time: km * 360,
      }) as IntervalsActivity,
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  vi.mocked(listActivities).mockReset();
  vi.mocked(getWellness).mockReset().mockResolvedValue([]);
});
afterEach(() => {
  vi.useRealTimers();
});

async function call(args: { days?: number; minDays?: number } = {}) {
  const result = await getRunningBreaksTool.execute(args, "key");
  return {
    text: result.content[0]!.text,
    isError: (result as { isError?: boolean }).isError,
    data: (
      result as {
        structuredContent?: { break_count: number; breaks: unknown[] };
      }
    ).structuredContent,
  };
}

describe("get-running-breaks", () => {
  it("tells the break, the level before, the return and the notes", async () => {
    vi.mocked(listActivities).mockResolvedValue([
      ...runs("2026-01-01", 59, 5),
      ...runs("2026-03-20", 102, 5),
    ]);
    vi.mocked(getWellness).mockResolvedValue([
      { id: "2026-02-27", injury: 3, comments: "calf again" },
    ] as IntervalsWellness[]);
    const { text, data } = await call({ days: 150 });
    expect(data!.break_count).toBe(1);
    expect(text).toContain("2026-03-01 to 2026-03-19: 19 days without a run");
    expect(text).toContain(
      "Before: 17.5 km a week over the 4 weeks to 2026-02-28",
    );
    expect(text).toContain("Other training in the break: none recorded");
    expect(text).toContain("Back to that distance in week 1 after the return.");
    expect(text).toContain("week 1 20 km, week 2 15 km");
    expect(text).toContain("2026-02-27: injury 3 (Poor). calf again");
    // The level before needs runs from well before the period.
    expect(vi.mocked(listActivities).mock.calls[0]![1]).toEqual({
      oldest: "2025-12-07",
      newest: TODAY,
    });
  });

  it("says that a break goes on, and what it cannot read", async () => {
    vi.mocked(listActivities).mockResolvedValue([
      ...runs("2026-01-01", 160, 5),
      {
        id: "s1",
        source: "STRAVA",
        start_date_local: "2026-06-20T07:00:00",
      } as IntervalsActivity,
    ]);
    const { text } = await call();
    expect(text).toContain("to now: ");
    expect(text).toContain("Still in the break: no run since.");
    expect(text).toContain("1 Strava activity in the break could not be read");
    expect(text).toContain("The first run found is on 2026-01-01");
  });

  it("finds the break the athlete is in when it began before the days asked", async () => {
    vi.mocked(listActivities).mockResolvedValue([
      ...runs("2026-04-01", 45, 5),
      {
        id: "y1",
        type: "Yoga",
        start_date_local: "2026-06-02T07:00:00",
        moving_time: 1800,
      } as IntervalsActivity,
      {
        id: "s2",
        source: "STRAVA",
        start_date_local: "2026-05-10T07:00:00",
      } as IntervalsActivity,
    ]);
    const { text, data } = await call({ days: 30 });
    expect(data!.break_count).toBe(1);
    expect(text).toContain("2026-05-16 to now: 45 days without a run");
    expect(text).toContain("load 0 (1 with no load, counted as 0)");
    expect(text).toContain("so a weekly distance can be too low");
    // The notes around a start that lies before the period are read too.
    expect(vi.mocked(getWellness).mock.calls[0]![1]!.oldest).toBe("2026-03-23");
  });

  it("says when there is no break and when there is no run", async () => {
    vi.mocked(listActivities).mockResolvedValue(runs("2026-01-01", 181, 5));
    expect((await call()).text).toMatch(/without a run, .*: 0/);
    vi.mocked(listActivities).mockResolvedValue([]);
    const none = await call();
    expect(none.data).toMatchObject({ break_count: 0, first_run_found: null });
    expect(none.text).toContain("No run was found in these days.");
  });

  it("lists the newest 12 breaks and counts them all", async () => {
    vi.mocked(listActivities).mockResolvedValue(
      Array.from({ length: 16 }, (_, i) =>
        runs(addDays("2026-01-01", i * 8), 1, 5),
      ).flat(),
    );
    const { text, data } = await call({ minDays: 5 });
    expect(data!.break_count).toBe(16);
    expect(data!.breaks).toHaveLength(12);
    expect(text).toContain("The newest 12 of 16 are listed");
  });

  it("passes a rate limit on", async () => {
    vi.mocked(listActivities).mockRejectedValue(
      handledRateLimit("listActivities"),
    );
    const { text, isError } = await call();
    expect(isError).toBe(true);
    expect(text).toMatch(/^❌/);
  });
});
