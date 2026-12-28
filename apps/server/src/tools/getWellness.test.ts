import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import wellnessFixture from "../__fixtures__/intervals/wellness.json";
import { getWellness, type IntervalsWellness } from "../intervalsClient";
import { addDays } from "../utils/localDate";
import {
  formatWellnessText,
  getWellnessTool,
  isWellnessSynced,
  lastSyncedDay,
  loadWellness,
  mapWellnessDay,
} from "./getWellness";

vi.mock("../intervalsClient", async () => {
  const actual =
    await vi.importActual<typeof import("../intervalsClient")>(
      "../intervalsClient",
    );
  return { ...actual, getWellness: vi.fn() };
});
vi.mock("../config", async () => {
  const actual = await vi.importActual<typeof import("../config")>("../config");
  return { ...actual, getTimeZone: vi.fn(() => "UTC") };
});

const mockedGetWellness = vi.mocked(getWellness);

const fixture = wellnessFixture as unknown as IntervalsWellness[];
const byId = (id: string): IntervalsWellness => {
  const found = fixture.find((w) => w.id === id);
  if (!found) throw new Error(`fixture missing ${id}`);
  return found;
};

/** The text above the usual-range lines, for a test of the rows alone. */
const rowsText = (text: string | undefined) =>
  text?.split(/\n\n(?:Your|No) usual range/)[0];

describe("mapWellnessDay", () => {
  it("maps the Task 1 fixture (2026-09-10): HRV SDNN set, rMSSD null, sleep hours from secs", () => {
    const day = mapWellnessDay(byId("2026-09-10"));

    expect(day.date).toBe("2026-09-10");
    expect(day.hrv_sdnn_ms).toBe(40.4);
    expect(day.hrv_rmssd_ms).toBeNull();
    expect(day.resting_hr).toBe(54);
    // 26934 s / 3600 = 7.4817, rounds to 7.5 h
    expect(day.sleep_hours).toBe(7.5);
    expect(day.weight_kg).toBe(70);
    // ctl 41.02, atl 30.94 and rampRate -2.65 round to 1 dp, like tsb.
    expect(day.ctl).toBe(41);
    expect(day.atl).toBe(30.9);
    expect(day.ramp_rate).toBe(-2.6);
    expect(day.sleep_score).toBeNull();
    expect(day.readiness).toBeNull();
    expect(day.spo2).toBe(98);
    expect(day.vo2max).toBe(54.34);
    expect(day.steps).toBe(12580);
    expect(day.comments).toBeNull();
  });

  it("computes tsb as ctl minus atl, 1 dp", () => {
    const day = mapWellnessDay({
      id: "2026-01-01",
      ctl: 50,
      atl: 42.34,
    } as IntervalsWellness);

    expect(day.tsb).toBe(7.7);
  });

  it("leaves tsb null when either ctl or atl is missing", () => {
    expect(
      mapWellnessDay({ id: "2026-01-01", ctl: 50 } as IntervalsWellness).tsb,
    ).toBeNull();
    expect(
      mapWellnessDay({ id: "2026-01-01", atl: 40 } as IntervalsWellness).tsb,
    ).toBeNull();
    expect(
      mapWellnessDay({ id: "2026-01-01" } as IntervalsWellness).tsb,
    ).toBeNull();
  });

  it("maps all subjective/misc fields when present", () => {
    const day = mapWellnessDay({
      id: "2026-01-01",
      sleepScore: 82,
      readiness: 75,
      soreness: 3,
      fatigue: 2,
      stress: 1,
      mood: 4,
      motivation: 5,
      injury: 2,
      sleepQuality: 1,
      spO2: 96,
      respiration: 14,
      comments: "Felt good",
    } as IntervalsWellness);

    expect(day.sleep_score).toBe(82);
    expect(day.readiness).toBe(75);
    expect(day.soreness).toBe(3);
    expect(day.fatigue).toBe(2);
    expect(day.stress).toBe(1);
    expect(day.mood).toBe(4);
    expect(day.motivation).toBe(5);
    expect(day.injury).toBe(2);
    expect(day.sleep_quality).toBe(1);
    expect(day.spo2).toBe(96);
    expect(day.respiration).toBe(14);
    expect(day.comments).toBe("Felt good");
  });

  it("leaves sleep_hours null when sleepSecs is absent", () => {
    const day = mapWellnessDay({ id: "2026-01-01" } as IntervalsWellness);
    expect(day.sleep_hours).toBeNull();
  });
});

describe("formatWellnessText", () => {
  it("renders a single compact block for a single day", () => {
    const day = mapWellnessDay(byId("2026-09-10"));
    const text = formatWellnessText({
      oldest: "2026-09-10",
      newest: "2026-09-10",
      count: 1,
      units: {
        hrv: "ms",
        resting_hr: "bpm",
        sleep: "hours",
        weight: "kg",
        spo2: "%",
        respiration: "breaths/min",
      },
      hrv_note: "note",
      days: [day],
    });

    expect(text).toContain("Wellness 2026-09-10");
    expect(text).toContain("HRV SDNN 40.4 ms");
    expect(text).toContain("resting HR 54");
    expect(text).toContain("sleep 7.5 h");
    expect(text.split("\n").length).toBeGreaterThan(1);
  });

  it("labels each 1 to 4 score as the web app does", () => {
    const day = mapWellnessDay({
      id: "2026-09-10",
      soreness: 3,
      mood: 1,
      injury: 2,
      sleepQuality: 4,
      motivation: 5,
    } as IntervalsWellness);
    const text = formatWellnessText({
      oldest: "2026-09-10",
      newest: "2026-09-10",
      count: 1,
      units: {
        hrv: "ms",
        resting_hr: "bpm",
        sleep: "hours",
        weight: "kg",
        spo2: "%",
        respiration: "breaths/min",
      },
      hrv_note: "note",
      days: [day],
    });

    expect(text).toContain(
      "soreness 3 (High), mood 1 (Great), motivation 5, injury 2 (Niggle), sleep quality 4 (Poor)",
    );
  });

  it("reports no-data text for a single day with no record", () => {
    const text = formatWellnessText({
      oldest: "2026-09-10",
      newest: "2026-09-10",
      count: 0,
      units: {
        hrv: "ms",
        resting_hr: "bpm",
        sleep: "hours",
        weight: "kg",
        spo2: "%",
        respiration: "breaths/min",
      },
      hrv_note: "note",
      days: [],
    });
    expect(text).toBe("No wellness data for 2026-09-10.");
  });

  it("renders one line per day, newest first, plus averages for a range", () => {
    const days = [byId("2026-09-10"), byId("2026-09-11"), byId("2026-09-12")]
      .map(mapWellnessDay)
      .sort((a, b) => (a.date < b.date ? 1 : -1));

    const text = formatWellnessText({
      oldest: "2026-09-10",
      newest: "2026-09-12",
      count: 3,
      units: {
        hrv: "ms",
        resting_hr: "bpm",
        sleep: "hours",
        weight: "kg",
        spo2: "%",
        respiration: "breaths/min",
      },
      hrv_note: "note",
      days,
    });

    const lines = text.split("\n");
    expect(lines[0]).toBe("Wellness 2026-09-10 to 2026-09-12: 3 days");
    expect(lines[1]?.startsWith("2026-09-12:")).toBe(true);
    expect(lines[1]).toContain("HRV SDNN");
    expect(lines[2]?.startsWith("2026-09-11:")).toBe(true);
    expect(lines[3]?.startsWith("2026-09-10:")).toBe(true);
    expect(lines.at(-1)).toContain("Averages:");
    expect(lines.at(-1)).toContain("HRV SDNN");
    expect(lines.at(-1)).toContain("resting HR");
    expect(lines.at(-1)).toContain("sleep");
  });
});

describe("formatWellnessText range lines", () => {
  const units = {
    hrv: "ms",
    resting_hr: "bpm",
    sleep: "hours",
    weight: "kg",
    spo2: "%",
    respiration: "breaths/min",
  } as const;

  it("shows each logged score with its label and the comments, cut to 80 characters", () => {
    const day = mapWellnessDay({
      id: "2026-10-29",
      hrvSDNN: 60,
      readiness: 6,
      soreness: 3,
      injury: 2,
      comments: `left calf tight\nafter ${"x".repeat(100)}`,
    } as IntervalsWellness);

    const text = formatWellnessText({
      oldest: "2026-10-28",
      newest: "2026-10-29",
      count: 1,
      units,
      hrv_note: "note",
      days: [day],
    });

    const line = text.split("\n")[1] ?? "";
    expect(line).toContain("readiness 6");
    expect(line).toContain("soreness 3 (High)");
    expect(line).toContain("injury 2");
    expect(line).toContain(
      `comments "left calf tight after ${"x".repeat(58)}..."`,
    );
  });

  it("gives the sleep score on a range line", async () => {
    mockedGetWellness.mockResolvedValue([
      { id: "2026-09-09", sleepSecs: 25_200, sleepScore: 88 },
      { id: "2026-09-10", sleepSecs: 25_200 },
    ] as IntervalsWellness[]);
    const result = await getWellnessTool.execute(
      { oldest: "2026-09-09", newest: "2026-09-10" },
      "test-token",
    );
    const lines = result.content[0]!.text.split("\n");
    expect(lines).toContain("2026-09-09: sleep 7.0h, sleep score 88");
    expect(lines).toContain("2026-09-10: sleep 7.0h");
  });

  it("says how many days it kept and names the call for the rest; averages cover every day", () => {
    const all = [
      { id: "2026-10-03", restingHR: 50 },
      { id: "2026-10-02", restingHR: 52 },
      { id: "2026-10-01", restingHR: 60 },
    ].map((w) => mapWellnessDay(w as IntervalsWellness));

    const text = formatWellnessText(
      {
        oldest: "2026-09-30",
        newest: "2026-10-03",
        count: 3,
        units,
        hrv_note: "note",
        days: all.slice(0, 2),
      },
      all,
    );

    expect(text).toContain(
      "Showing the newest 2 of 3 days, to stay under the response size limit. For the rest, call get-wellness with oldest 2026-09-30 and newest 2026-10-01.",
    );
    expect(text).toContain("resting HR 54.0");
  });
});

describe("getWellnessTool.execute", () => {
  beforeEach(() => {
    mockedGetWellness.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-24T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("defaults to today (in the injected time zone) when nothing is supplied", async () => {
    mockedGetWellness.mockResolvedValueOnce([]);

    const result = await getWellnessTool.execute({}, "key");

    // The 67 days the baseline and last_synced_day read, in one request.
    expect(mockedGetWellness).toHaveBeenCalledExactlyOnceWith(
      "key",
      { oldest: "2026-07-20", newest: "2026-09-24" },
      { fields: expect.arrayContaining(["id", "hrvSDNN", "sleepSecs"]) },
    );
    expect(result.structuredContent?.oldest).toBe("2026-09-24");
    expect(result.structuredContent?.newest).toBe("2026-09-24");
    expect(result.isError).toBeUndefined();
  });

  it("includes hrv_note and units in structuredContent", async () => {
    mockedGetWellness.mockResolvedValueOnce([byId("2026-09-24")]);

    const result = await getWellnessTool.execute({}, "key");

    // The fixture athlete's HRV is SDNN only.
    expect(result.structuredContent?.hrv_note).toBe(
      "HRV is SDNN (hrv_sdnn_ms), not rMSSD (hrv_rmssd_ms is null). Do not compare SDNN values with rMSSD norms.",
    );
    expect(result.structuredContent?.units).toEqual({
      hrv: "ms",
      resting_hr: "bpm",
      sleep: "hours",
      weight: "kg",
      spo2: "%",
      respiration: "breaths/min",
    });
  });

  it("fetches a range when oldest/newest are supplied", async () => {
    mockedGetWellness.mockResolvedValueOnce(fixture);

    const result = await getWellnessTool.execute(
      { oldest: "2026-09-10", newest: "2026-09-24" },
      "key",
    );

    expect(mockedGetWellness).toHaveBeenCalledExactlyOnceWith(
      "key",
      { oldest: "2026-07-20", newest: "2026-09-24" },
      expect.anything(),
    );
    expect(result.structuredContent?.count).toBe(fixture.length);
  });

  it("refuses a date after today, naming get-fitness-trend, without a request", async () => {
    const result = await getWellnessTool.execute({ date: "2026-09-25" }, "key");

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("date 2026-09-25 is after today");
    expect(result.content[0]?.text).toContain("get-fitness-trend");
    expect(mockedGetWellness).not.toHaveBeenCalled();
  });

  it("refuses a newest after today, naming get-fitness-trend, without a request", async () => {
    const result = await getWellnessTool.execute(
      { oldest: "2026-09-20", newest: "2026-09-30" },
      "key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(
      "newest 2026-09-30 is after today",
    );
    expect(result.content[0]?.text).toContain("get-fitness-trend");
    expect(mockedGetWellness).not.toHaveBeenCalled();
  });

  it("rejects date combined with oldest/newest", async () => {
    const result = await getWellnessTool.execute(
      { date: "2026-09-24", oldest: "2026-09-01" },
      "key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("❌");
    expect(mockedGetWellness).not.toHaveBeenCalled();
  });

  it("rejects oldest after newest", async () => {
    const result = await getWellnessTool.execute(
      { oldest: "2026-09-24", newest: "2026-09-01" },
      "key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("after newest");
  });

  it("rejects a range longer than 366 days", async () => {
    const result = await getWellnessTool.execute(
      { oldest: "2025-09-23", newest: "2026-09-24" },
      "key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("max range is 366 days");
    expect(mockedGetWellness).not.toHaveBeenCalled();
  });

  it("accepts a range of exactly 90 calendar days (both endpoints inclusive)", async () => {
    mockedGetWellness.mockResolvedValueOnce([]);

    const result = await getWellnessTool.execute(
      { oldest: "2026-06-27", newest: "2026-09-24" },
      "key",
    );

    expect(result.isError).toBeUndefined();
  });

  it("rejects a non-calendar date (2026-02-30) at the schema level", () => {
    const result = getWellnessTool.inputSchema.safeParse({
      date: "2026-02-30",
    });
    expect(result.success).toBe(false);
  });

  it("accepts 366 calendar days and rejects 367", async () => {
    mockedGetWellness.mockResolvedValueOnce([]);
    const ok = await getWellnessTool.execute(
      { oldest: "2025-09-24", newest: "2026-09-24" },
      "key",
    );
    expect(ok.isError).toBeUndefined();

    const tooLong = await getWellnessTool.execute(
      { oldest: "2025-09-23", newest: "2026-09-24" },
      "key",
    );
    expect(tooLong.isError).toBe(true);
  });

  it("uses date as both oldest and newest for a single-day query", async () => {
    mockedGetWellness.mockResolvedValueOnce([byId("2026-09-24")]);

    const result = await getWellnessTool.execute({ date: "2026-09-24" }, "key");

    // The 67 days the baseline and last_synced_day read, in one request.
    expect(mockedGetWellness).toHaveBeenCalledExactlyOnceWith(
      "key",
      { oldest: "2026-07-20", newest: "2026-09-24" },
      { fields: expect.arrayContaining(["id", "hrvSDNN", "sleepSecs"]) },
    );
    expect(result.structuredContent?.count).toBe(1);
  });

  it("rounds ctl, atl and ramp_rate to 1 dp in structuredContent and the text", async () => {
    // intervals.icu sends these unrounded.
    mockedGetWellness.mockResolvedValueOnce([
      {
        id: "2026-09-23",
        ctl: 41.0412345,
        atl: 30.9587654,
        rampRate: -2.6512345,
      } as IntervalsWellness,
    ]);

    const result = await getWellnessTool.execute({ date: "2026-09-23" }, "key");

    // tsb comes from the unrounded values: 10.08 rounds to 10.1, where the
    // rounded 41.0 - 31.0 would give 10.0.
    expect(result.structuredContent?.days[0]).toMatchObject({
      ctl: 41,
      atl: 31,
      tsb: 10.1,
      ramp_rate: -2.7,
    });
    expect(rowsText(result.content[0]?.text)).toBe(
      "Wellness 2026-09-23\nCTL 41.0, ATL 31.0, TSB 10.1, ramp -2.7",
    );
  });
});

describe("isWellnessSynced and lastSyncedDay", () => {
  const day = (w: Partial<IntervalsWellness> & { id: string }) =>
    mapWellnessDay(w as IntervalsWellness);

  it.each([
    [{ hrv: 50 }, true],
    [{ hrvSDNN: 40 }, true],
    [{ restingHR: 50 }, true],
    [{ sleepSecs: 27000 }, true],
    [{ ctl: 40, atl: 30, steps: 100, weight: 70 }, false],
    [{ soreness: 3, comments: "tired" }, false],
  ])("%o is synced: %s", (fields, synced) => {
    expect(isWellnessSynced(day({ id: "2026-09-24", ...fields }))).toBe(synced);
  });

  it("no record is not synced", () => {
    expect(isWellnessSynced(undefined)).toBe(false);
  });

  it("looks at the 7 days before today and no further", () => {
    const at = (id: string) => [day({ id, restingHR: 50 })];
    expect(lastSyncedDay(at("2026-09-24"), "2026-09-24")).toBeNull();
    expect(lastSyncedDay(at("2026-09-17"), "2026-09-24")?.date).toBe(
      "2026-09-17",
    );
    expect(lastSyncedDay(at("2026-09-16"), "2026-09-24")).toBeNull();
  });
});

describe("getWellnessTool.execute when today has not synced (#590)", () => {
  const TODAY = "2026-09-24";

  beforeEach(() => {
    mockedGetWellness.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function run(
    records: (Partial<IntervalsWellness> & { id: string })[],
    args: { date?: string; oldest?: string; newest?: string } = {},
  ) {
    mockedGetWellness.mockResolvedValueOnce(records as IntervalsWellness[]);
    const result = await getWellnessTool.execute(args, "key");
    expect(mockedGetWellness).toHaveBeenCalledTimes(1);
    return {
      text: result.content[0]?.text ?? "",
      data: result.structuredContent!,
    };
  }

  it("says so and gives the latest synced day by its date", async () => {
    const { text, data } = await run([
      { id: "2026-09-21", restingHR: 52 },
      { id: "2026-09-22", hrvSDNN: 41.23456, restingHR: 51, sleepSecs: 27000 },
      { id: "2026-09-23", ctl: 41, atl: 36 },
      { id: TODAY, ctl: 40, atl: 35 },
    ]);

    expect(rowsText(text)).toBe(
      [
        "Today (2026-09-24) has not synced yet: it has no HRV, resting HR or sleep hours. The latest day with any of them is 2026-09-22; its values are for that date, not today.",
        "Wellness 2026-09-24\nCTL 40.0, ATL 35.0, TSB 5.0",
        "Wellness 2026-09-22\nHRV SDNN 41.2 ms, resting HR 51, sleep 7.5 h",
      ].join("\n\n"),
    );
    expect(text.toLowerCase()).not.toContain("last night");
    expect(data.days.map((d) => d.date)).toEqual([TODAY]);
    expect(data.count).toBe(1);
    expect(data.last_synced_day).toMatchObject({
      date: "2026-09-22",
      hrv_sdnn_ms: 41.2,
    });
    expect(data.hrv_note).toContain("Today has not synced yet");
    expect(data.hrv_note).toContain("Do not compare SDNN");
  });

  it("a day with only a logged score and comment is not synced, and still shows them", async () => {
    const { text, data } = await run([
      { id: "2026-09-23", restingHR: 50 },
      { id: TODAY, soreness: 3, comments: "heavy legs" },
    ]);
    expect(text).toContain("has not synced yet");
    expect(text).toContain("soreness 3 (High)");
    expect(text).toContain("Comments: heavy legs");
    expect(data.last_synced_day?.date).toBe("2026-09-23");
    expect(data.hrv_note).toBe("Today has not synced yet, so it has no HRV.");
  });

  it("says when none of the 7 days before has synced either", async () => {
    const { text, data } = await run([{ id: "2026-09-20", ctl: 40, atl: 35 }]);
    expect(rowsText(text)).toBe(
      "Today (2026-09-24) has not synced yet: it has no HRV, resting HR or sleep hours. None of the 7 days before it has any of them.",
    );
    expect(data.days).toEqual([]);
    expect(data.last_synced_day).toBeNull();
  });

  it("a today with one of the three is synced: no last_synced_day", async () => {
    const { text, data } = await run([
      { id: "2026-09-23", hrvSDNN: 40 },
      { id: TODAY, sleepSecs: 27000 },
    ]);
    expect(rowsText(text)).toBe("Wellness 2026-09-24\nsleep 7.5 h");
    expect(data).not.toHaveProperty("last_synced_day");
  });

  it("a past date with no record keeps its no-data text", async () => {
    const { text, data } = await run([], { date: "2026-09-20" });
    expect(text).toBe("No wellness data for 2026-09-20.");
    expect(data).not.toHaveProperty("baseline");
    expect(data).not.toHaveProperty("last_synced_day");
  });

  it("a range to today keeps its rows alone", async () => {
    const { data } = await run([{ id: TODAY, ctl: 40, atl: 35 }], {
      oldest: "2026-09-20",
      newest: TODAY,
    });
    expect(data).not.toHaveProperty("last_synced_day");
  });
});

describe("loadWellness rounding", () => {
  it("rounds each day to 1 decimal and averages the recorded values", async () => {
    mockedGetWellness.mockReset();
    mockedGetWellness.mockResolvedValueOnce([
      { id: "2026-09-22", hrvSDNN: 40.04, sleepSecs: 27144 },
      { id: "2026-09-23", hrvSDNN: 40.14, sleepSecs: 27504 },
    ] as IntervalsWellness[]);
    const { response, days } = await loadWellness(
      "key",
      "2026-09-22",
      "2026-09-23",
    );
    expect(response.days.map((d) => d.hrv_sdnn_ms)).toEqual([40.1, 40]);
    expect(days.map((d) => d.hrv_sdnn_ms)).toEqual([40.14, 40.04]);
    expect(response.days.map((d) => d.sleep_hours)).toEqual([7.6, 7.5]);
    expect(days.map((d) => d.sleep_hours)).toEqual([7.64, 7.54]);
  });
});

describe("getWellnessTool.execute HRV by measure", () => {
  beforeEach(() => {
    mockedGetWellness.mockReset();
  });

  /** Runs the tool over `records` and returns its text and hrv_note. */
  async function run(
    records: IntervalsWellness[],
    oldest: string,
    newest = oldest,
  ) {
    mockedGetWellness.mockResolvedValueOnce(records);
    const result = await getWellnessTool.execute({ oldest, newest }, "key");
    return {
      text: rowsText(result.content[0]?.text),
      note: result.structuredContent?.hrv_note,
    };
  }

  it("prints an SDNN-only athlete's day and range, with VO2max and steps on the days that have them", async () => {
    const day = await run([byId("2026-09-24")], "2026-09-24");
    expect(day.text).toBe(
      [
        "Wellness 2026-09-24",
        "HRV SDNN 38.1 ms, resting HR 58, sleep 7.1 h, weight 70 kg, steps 12093",
        "CTL 41.4, ATL 34.9, TSB 6.5, ramp -2.1",
        "SpO2 95%",
      ].join("\n"),
    );

    const range = await run(
      [byId("2026-09-23"), byId("2026-09-24")],
      "2026-09-23",
      "2026-09-24",
    );
    expect(range.text).toBe(
      [
        "Wellness 2026-09-23 to 2026-09-24: 2 days",
        "2026-09-24: HRV SDNN 38.1, RHR 58, sleep 7.1h, wt 70kg, steps 12093, CTL/ATL 41.4/34.9, TSB 6.5",
        "2026-09-23: HRV SDNN 47.9, RHR 55, sleep 6.7h, wt 70kg, VO2max 53.2, steps 14415, CTL/ATL 41.4/35.4, TSB 5.9",
        "Averages: HRV SDNN 43.0 ms, resting HR 56.5, sleep 6.9 h, VO2max 53.2, steps 13254",
      ].join("\n"),
    );
  });

  it("labels an rMSSD-only athlete's HRV as rMSSD, with a note that names no device", async () => {
    const day = await run(
      [
        {
          id: "2026-09-24",
          hrv: 48,
          hrvSDNN: null,
          restingHR: 50,
          sleepSecs: 27000,
        } as IntervalsWellness,
      ],
      "2026-09-24",
    );
    expect(day.text).toBe(
      "Wellness 2026-09-24\nHRV rMSSD 48.0 ms, resting HR 50, sleep 7.5 h",
    );

    const range = await run(
      [
        { id: "2026-09-22", hrv: 52.3, hrvSDNN: null, restingHR: 48 },
        { id: "2026-09-23", hrv: 47.1, hrvSDNN: null, restingHR: 50 },
        { id: "2026-09-24", hrv: 44.9, hrvSDNN: null, restingHR: 51 },
      ] as IntervalsWellness[],
      "2026-09-22",
      "2026-09-24",
    );
    expect(range.text).toBe(
      [
        "Wellness 2026-09-22 to 2026-09-24: 3 days",
        "2026-09-24: HRV rMSSD 44.9, RHR 51",
        "2026-09-23: HRV rMSSD 47.1, RHR 50",
        "2026-09-22: HRV rMSSD 52.3, RHR 48",
        "Averages: HRV rMSSD 48.1 ms, resting HR 49.7",
      ].join("\n"),
    );
    expect(range.note).toBe(
      "HRV is rMSSD (hrv_rmssd_ms). SDNN (hrv_sdnn_ms) is null.",
    );
  });

  it("prints both measures on a day that has both, and averages each separately", async () => {
    const day = await run(
      [{ id: "2026-09-24", hrv: 48.2, hrvSDNN: 41.5 } as IntervalsWellness],
      "2026-09-24",
    );
    expect(day.text).toBe(
      "Wellness 2026-09-24\nHRV rMSSD 48.2 ms, HRV SDNN 41.5 ms",
    );

    const range = await run(
      [
        { id: "2026-09-22", hrv: 50, hrvSDNN: 40 },
        { id: "2026-09-23", hrv: 46, hrvSDNN: 44 },
        { id: "2026-09-24", hrv: null, hrvSDNN: 42 },
      ] as IntervalsWellness[],
      "2026-09-22",
      "2026-09-24",
    );
    // Pooled, the five values would average 44.4 ms, which is neither
    // measure's own average.
    expect(range.text).toBe(
      [
        "Wellness 2026-09-22 to 2026-09-24: 3 days",
        "2026-09-24: HRV SDNN 42.0",
        "2026-09-23: HRV rMSSD 46.0, HRV SDNN 44.0",
        "2026-09-22: HRV rMSSD 50.0, HRV SDNN 40.0",
        "Averages: HRV rMSSD 48.0 ms, HRV SDNN 42.0 ms",
      ].join("\n"),
    );
    expect(range.note).toBe(
      "HRV has both rMSSD (hrv_rmssd_ms) and SDNN (hrv_sdnn_ms). They are different measures, so compare each only with its own norms.",
    );
  });

  it("says no HRV was recorded when no day has any", async () => {
    const quiet = await run(
      [{ id: "2026-09-24", restingHR: 50 } as IntervalsWellness],
      "2026-09-24",
    );
    expect(quiet.note).toBe("No HRV recorded.");

    const empty = await run([], "2026-09-24");
    expect(empty.note).toBe("No HRV recorded.");
  });
});

describe("getWellnessTool.execute usual range (#591)", () => {
  const NEWEST = "2026-09-24";

  /** SDNN and resting HR for 67 days, sleep for the last 20 only. */
  const history = Array.from({ length: 67 }, (_, ago) => ({
    id: addDays(NEWEST, -ago),
    hrvSDNN: (ago < 7 ? 35 : 45) + (ago % 2),
    restingHR: 50 + (ago % 3),
    sleepSecs: ago < 20 ? 27000 : null,
  })) as IntervalsWellness[];

  beforeEach(() => {
    mockedGetWellness.mockReset();
    mockedGetWellness.mockResolvedValue(history);
  });

  it("a one-day call returns its row alone, and the usual range from one request", async () => {
    const result = await getWellnessTool.execute({ date: NEWEST }, "key");

    expect(mockedGetWellness).toHaveBeenCalledTimes(1);
    const data = result.structuredContent!;
    expect(data.days.map((d) => d.date)).toEqual([NEWEST]);
    expect(data.count).toBe(1);
    expect(data.baseline).toMatchObject({
      recent_oldest: "2026-09-18",
      recent_newest: NEWEST,
      usual_oldest: "2026-07-20",
      usual_newest: "2026-09-17",
      hrv_sdnn_ms: { avg_7d: 35.4, days_7d: 7, days_60d: 60, status: "below" },
      resting_hr: { status: "within" },
      sleep_hours: { days_7d: 7, days_60d: 13, status: null },
    });
    expect(result.content[0]?.text).toBe(
      [
        "Wellness 2026-09-24",
        "HRV SDNN 35.0 ms, resting HR 50, sleep 7.5 h",
        "",
        "Your usual range is the average of 2026-07-20 to 2026-09-17, plus or minus 1 standard deviation. The 7-day average is 2026-09-18 to 2026-09-24.",
        "HRV SDNN: 7-day average 35.4 ms (7 of 7 days), below your usual range 45.0 to 46.0 ms (60-day average 45.5 ms, 60 of 60 days)",
        "Resting HR: 7-day average 50.9 bpm (7 of 7 days), within your usual range 50.2 to 51.8 bpm (60-day average 51.0 bpm, 60 of 60 days)",
        "Sleep: 7-day average 7.5 h (7 of 7 days); no usual range yet (13 of 60 days have a value, 30 needed)",
      ].join("\n"),
    );
  });

  it("a range keeps its own rows and averages, and ends its baseline on newest", async () => {
    const result = await getWellnessTool.execute(
      { oldest: "2026-09-23", newest: NEWEST },
      "key",
    );
    expect(result.structuredContent?.days).toHaveLength(2);
    expect(result.structuredContent?.baseline?.recent_newest).toBe(NEWEST);
    expect(result.content[0]?.text).toContain("Averages: HRV SDNN 35.5 ms");
  });

  it("a 7-day range gives one sleep average, from the recorded values", async () => {
    // 7.54 h six times and 7.64 h once: 7.55 h, but 7.51 h from rounded days.
    mockedGetWellness.mockResolvedValue(
      Array.from({ length: 7 }, (_, ago) => ({
        id: addDays(NEWEST, -ago),
        sleepSecs: ago === 0 ? 27504 : 27144,
      })) as IntervalsWellness[],
    );
    const result = await getWellnessTool.execute(
      { oldest: "2026-09-18", newest: NEWEST },
      "key",
    );
    const text = result.content[0]?.text;
    expect(text).toContain("Averages: sleep 7.6 h");
    expect(text).toContain("Sleep: 7-day average 7.6 h");
  });

  it("does not widen a range that already covers the 67 days", async () => {
    await getWellnessTool.execute(
      { oldest: "2026-07-01", newest: NEWEST },
      "key",
    );
    expect(mockedGetWellness).toHaveBeenCalledWith(
      "key",
      { oldest: "2026-07-01", newest: NEWEST },
      expect.anything(),
    );
  });

  it("past 90 days it reads the range alone and gives no baseline", async () => {
    const result = await getWellnessTool.execute(
      { oldest: "2026-06-01", newest: NEWEST },
      "key",
    );
    expect(mockedGetWellness).toHaveBeenCalledWith(
      "key",
      { oldest: "2026-06-01", newest: NEWEST },
      expect.anything(),
    );
    expect(result.structuredContent).not.toHaveProperty("baseline");
    expect(result.content[0]?.text).not.toContain("usual range");
  });

  it("says so when no day has any of the three", async () => {
    mockedGetWellness.mockResolvedValue([
      { id: NEWEST, soreness: 2 },
    ] as IntervalsWellness[]);
    const result = await getWellnessTool.execute({ date: NEWEST }, "key");
    expect(result.content[0]?.text).toContain(
      "No usual range: no HRV, resting HR or sleep from 2026-07-20 to 2026-09-24.",
    );
  });

  it("asks for every key the rows are mapped from", async () => {
    await getWellnessTool.execute({ date: NEWEST }, "key");
    const fields = mockedGetWellness.mock.calls[0]?.[2]?.fields ?? [];
    const read = new Set<string>();
    mapWellnessDay(
      new Proxy({} as IntervalsWellness, {
        get: (_target, key) => {
          read.add(String(key));
          return 1;
        },
      }),
    );
    expect([...fields].sort()).toEqual([...read].sort());
  });
});

describe("getWellnessTool.execute weekly averages past 90 days", () => {
  beforeEach(() => {
    mockedGetWellness.mockReset();
  });

  it("keeps daily rows and adds no weekly keys at exactly 90 days", async () => {
    mockedGetWellness.mockResolvedValueOnce([byId("2026-09-24")]);
    const result = await getWellnessTool.execute(
      { oldest: "2026-06-27", newest: "2026-09-24" },
      "key",
    );
    expect(result.structuredContent?.days).toHaveLength(1);
    expect(result.structuredContent).not.toHaveProperty("weeks");
    expect(result.structuredContent).not.toHaveProperty("granularity");
  });

  it("returns Monday-start weekly means with a day count, newest first", async () => {
    // 2026-09-21 is a Monday: Sun 09-20 belongs to the week of 09-14.
    mockedGetWellness.mockResolvedValueOnce([
      { id: "2026-09-20", restingHR: 50, weight: 70, soreness: 1 },
      {
        id: "2026-09-21",
        restingHR: 52,
        weight: 70.4,
        soreness: 2,
        vo2max: 54.34,
        steps: 12580,
      },
      {
        id: "2026-09-23",
        restingHR: 55,
        soreness: 3,
        sleepSecs: 7.5 * 3600,
        steps: 8421,
      },
    ] as IntervalsWellness[]);

    const result = await getWellnessTool.execute(
      { oldest: "2026-01-01", newest: "2026-09-24" },
      "key",
    );

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.granularity).toBe("weekly");
    expect(result.structuredContent?.days).toEqual([]);
    expect(result.structuredContent?.count).toBe(3);
    expect(result.structuredContent?.weeks).toEqual([
      expect.objectContaining({
        week_start: "2026-09-21",
        days: 2,
        resting_hr: 53.5,
        weight_kg: 70.4,
        sleep_hours: 7.5,
        vo2max: 54.3,
        steps: 10500.5,
        soreness: 2.5,
        fatigue: null,
      }),
      expect.objectContaining({
        week_start: "2026-09-14",
        days: 1,
        resting_hr: 50,
        vo2max: null,
        steps: null,
        soreness: 1,
      }),
    ]);
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("weekly averages (Monday start");
    expect(text).toContain(
      "2026-09-21 (2 d): RHR 53.5, sleep 7.5h, wt 70.4kg, VO2max 54.3, steps 10501,",
    );
    expect(text).toContain("2026-09-14 (1 d): RHR 50, wt 70kg, soreness 1");
  });

  it("averages rMSSD and SDNN separately, never together", async () => {
    mockedGetWellness.mockResolvedValueOnce([
      { id: "2026-09-21", hrv: 60, hrvSDNN: 40 },
      { id: "2026-09-22", hrv: 70 },
      { id: "2026-09-23", hrvSDNN: 50 },
    ] as IntervalsWellness[]);

    const result = await getWellnessTool.execute(
      { oldest: "2026-01-01", newest: "2026-09-24" },
      "key",
    );

    expect(result.structuredContent?.weeks?.[0]).toMatchObject({
      hrv_rmssd_ms: 65,
      hrv_sdnn_ms: 45,
    });
    expect(result.structuredContent?.hrv_note).toContain("both rMSSD");
    expect(result.content[0]?.text).toContain("HRV rMSSD 65, HRV SDNN 45");
  });

  it("says so when there is no data", async () => {
    mockedGetWellness.mockResolvedValueOnce([]);
    const result = await getWellnessTool.execute(
      { oldest: "2026-01-01", newest: "2026-09-24" },
      "key",
    );
    expect(result.content[0]?.text).toBe(
      "No wellness data 2026-01-01 to 2026-09-24.",
    );
    expect(result.structuredContent?.weeks).toEqual([]);
  });
});

describe("food and fluid totals", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-09-24T12:00:00Z") });
    mockedGetWellness.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const day = (
    id: string,
    extra: Partial<IntervalsWellness> = {},
  ): IntervalsWellness =>
    ({ id, ctl: 40, atl: 40, restingHR: 50, ...extra }) as IntervalsWellness;
  const eaten = {
    kcalConsumed: 2500,
    carbohydrates: 350.4,
    protein: 120.6,
    hydrationVolume: 2.345,
  };
  const read = async (args: { oldest?: string; date?: string }) => {
    const result = await getWellnessTool.execute(
      args.date ? args : { ...args, newest: "2026-09-24" },
      "key",
    );
    return {
      text: result.content[0]?.text ?? "",
      data: result.structuredContent,
    };
  };

  it("maps each total and gives carbs per kg only with a weight that day", () => {
    expect(mapWellnessDay(day("2026-09-20", eaten))).toMatchObject({
      energy_eaten_kcal: 2500,
      carbohydrates_g: 350,
      protein_g: 121,
      fluid_l: 2.35,
    });
    expect(mapWellnessDay(day("2026-09-20", eaten))).not.toHaveProperty(
      "carbohydrates_g_per_kg",
    );
    expect(
      mapWellnessDay(day("2026-09-20", { ...eaten, weight: 70 }))
        .carbohydrates_g_per_kg,
    ).toBe(5);
  });

  it("shows nothing, never 0, for a day with none", async () => {
    mockedGetWellness.mockResolvedValue([
      day("2026-09-20", { kcalConsumed: null, hydrationVolume: 0 }),
    ]);
    const { text, data } = await read({ date: "2026-09-20" });
    expect(Object.keys(data?.days[0] ?? {})).not.toEqual(
      expect.arrayContaining(["energy_eaten_kcal"]),
    );
    expect(data?.days[0]).not.toHaveProperty("fluid_l");
    expect(data).not.toHaveProperty("intake_note");
    expect(text).not.toMatch(/intake|Food/);
  });

  it("shows a day's totals with the incomplete-log note", async () => {
    mockedGetWellness.mockResolvedValue([
      day("2026-09-20", { ...eaten, weight: 70 }),
    ]);
    const { text } = await read({ date: "2026-09-20" });
    expect(text).toContain(
      "Logged intake: energy 2500 kcal, carbs 350 g (5 g/kg), protein 121 g, fluid 2.35 L",
    );
    expect(text).toContain("can be an incomplete log");
    expect(text).not.toContain("Today's totals");
  });

  it("averages logged days only, with each count, and leaves today out", async () => {
    mockedGetWellness.mockResolvedValue([
      day("2026-09-21", eaten),
      day("2026-09-22", { kcalConsumed: 1500 }),
      day("2026-09-23"),
      day("2026-09-24", { kcalConsumed: 100 }),
    ]);
    const { text, data } = await read({ oldest: "2026-09-21" });
    expect(data?.intake_averages).toEqual({
      energy_eaten_kcal: { avg: 2000, days: 2 },
      carbohydrates_g: { avg: 350, days: 1 },
      protein_g: { avg: 121, days: 1 },
      fluid_l: { avg: 2.35, days: 1 },
    });
    expect(text).toContain("Logged intake averages: energy 2000 kcal (2 d)");
    expect(text).toContain("averages leave today out");
  });

  it("averages the recorded values, not the rounded ones", async () => {
    mockedGetWellness.mockResolvedValue([
      day("2026-09-21", { carbohydrates: 100.5 }),
      day("2026-09-22", { carbohydrates: 101.5 }),
    ]);
    const { data } = await read({ oldest: "2026-09-21" });
    expect(data?.intake_averages?.carbohydrates_g).toEqual({
      avg: 101,
      days: 2,
    });
    expect(data?.days.map((d) => d.carbohydrates_g)).toEqual([102, 101]);
  });

  it("leaves out carbs per kg that round to 0", () => {
    expect(
      mapWellnessDay(day("2026-09-20", { carbohydrates: 3, weight: 70 })),
    ).not.toHaveProperty("carbohydrates_g_per_kg");
  });

  it("puts the averages on weekly rows and leaves an unlogged week without", async () => {
    mockedGetWellness.mockResolvedValue([
      day("2026-09-08"),
      day("2026-09-15", eaten),
      day("2026-09-16", { kcalConsumed: 1500 }),
      day("2026-09-24", eaten),
    ]);
    const { text, data } = await read({ oldest: "2026-01-01" });
    const weeks = data?.weeks ?? [];
    expect(weeks.map((w) => w.intake?.energy_eaten_kcal)).toEqual([
      undefined, // this week has only today
      { avg: 2000, days: 2 },
      undefined,
    ]);
    expect(text).toContain("logged intake: energy 2000 kcal (2 d)");
  });
});
