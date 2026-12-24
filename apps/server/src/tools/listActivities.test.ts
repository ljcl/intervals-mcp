import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handledNotFound, handledRateLimit } from "../__fixtures__";
import activitiesFixture from "../__fixtures__/intervals/activities.json";
import activityHilly from "../__fixtures__/intervals/activity-hilly.json";
import {
  type IntervalsActivity,
  listActivities,
  searchActivities,
} from "../intervalsClient";
import { addDays } from "../utils/localDate";
import { RESPONSE_BUDGET_CHARS, responseSize } from "./_responseBudget";
import {
  formatActivityListText,
  listActivitiesTool,
  mapActivitySummary,
  repeatedIntervals,
  textExcerpt,
} from "./listActivities";

vi.mock("../intervalsClient", async () => {
  const actual =
    await vi.importActual<typeof import("../intervalsClient")>(
      "../intervalsClient",
    );
  return { ...actual, listActivities: vi.fn(), searchActivities: vi.fn() };
});
vi.mock("../config", async () => {
  const actual = await vi.importActual<typeof import("../config")>("../config");
  return { ...actual, getTimeZone: vi.fn(() => "UTC") };
});

const mockedListActivities = vi.mocked(listActivities);
const mockedSearch = vi.mocked(searchActivities);

/** The units every list response carries. */
const LIST_UNITS = {
  distance: "km",
  pace: "min/km",
  swim_pace: "min/100m",
  speed: "km/h",
  time: "s",
  hr: "bpm",
} as const;

const fixture = activitiesFixture as unknown as IntervalsActivity[];
const byId = (id: string): IntervalsActivity => {
  const found = fixture.find((a) => a.id === id);
  if (!found) throw new Error(`fixture missing ${id}`);
  return found;
};

describe("mapActivitySummary", () => {
  it("maps a run with pace computed from distance / moving_time", () => {
    const entry = mapActivitySummary(byId("i189807578"));

    expect(entry.id).toBe("i189807578");
    expect(entry.date).toBe("2026-09-24");
    expect(entry.start_local).toBe("2026-09-24T16:25:25");
    expect(entry.type).toBe("Run");
    expect(entry.name).toBe("Run 1");
    expect(entry.distance_km).toBe(8.03);
    expect(entry.moving_time_s).toBe(2372);
    expect(entry.moving_time).toBe("39:32");
    expect(entry.pace_min_per_km).toBe("4:55");
    expect(entry.average_hr).toBe(171);
    expect(entry.load).toBe(56);
    expect(entry.gear_id).toBe("71459");
    expect(entry.source).toBe("OAUTH_CLIENT");
    expect(entry.is_strava_stub).toBe(false);
    expect(entry.achievement_types).toEqual([]);
    // A run has pace_min_per_km, so neither sportSpeed field.
    expect(entry.pace_min_per_100m).toBeNull();
    expect(entry.speed_kmh).toBeNull();
  });

  it("carries interval_summary, empty when intervals.icu gives null", () => {
    expect(mapActivitySummary(byId("i189757183")).interval_summary).toEqual([
      "1x 5m11s 139bpm",
      "10x 4m57s 175bpm",
      "1x 12s 179bpm",
    ]);
    expect(
      mapActivitySummary({
        ...byId("i189807578"),
        interval_summary: null,
      } as IntervalsActivity).interval_summary,
    ).toEqual([]);
  });

  it("lists each achievement type the activity set, once", () => {
    // Synthetic entries in intervals.icu's shape (docs/api-notes.md).
    const entry = mapActivitySummary({
      ...byId("i189807578"),
      icu_achievements: [
        { type: "BEST_PACE", message: "5km in 25:00" },
        { type: "LTHR_UP", value: 172 },
        { type: "BEST_PACE", message: "10km in 52:00" },
      ],
    } as IntervalsActivity);

    expect(entry.achievement_types).toEqual(["BEST_PACE", "LTHR_UP"]);
  });

  it("leaves distance and pace null for a non-distance activity", () => {
    const entry = mapActivitySummary(byId("i189757177"));

    expect(entry.type).toBe("WeightTraining");
    expect(entry.distance_km).toBeNull();
    expect(entry.pace_min_per_km).toBeNull();
    expect(entry.pace_min_per_100m).toBeNull();
    expect(entry.speed_kmh).toBeNull();
    expect(entry.moving_time_s).toBe(3350);
    expect(entry.gear_id).toBeNull();
  });

  it("reports a swim's pace per 100 m, not per km", () => {
    const entry = mapActivitySummary(byId("i189757185"));

    expect(entry.type).toBe("Swim");
    expect(entry.distance_km).toBe(1.5);
    expect(entry.pace_min_per_km).toBeNull();
    // 1,500 m in 1,489 s.
    expect(entry.pace_min_per_100m).toBe("1:39");
    expect(entry.speed_kmh).toBeNull();
  });

  it("reports km/h for a ride", () => {
    const entry = mapActivitySummary({
      ...byId("i189757177"),
      type: "Ride",
      distance: 20000,
      moving_time: 2400,
    } as IntervalsActivity);

    expect(entry.pace_min_per_km).toBeNull();
    expect(entry.pace_min_per_100m).toBeNull();
    expect(entry.speed_kmh).toBe(30);
  });

  it("passes tags and race through", () => {
    const entry = mapActivitySummary({
      ...byId("i189807578"),
      tags: ["a"],
      race: true,
    } as IntervalsActivity);

    expect(entry.tags).toEqual(["a"]);
    expect(entry.race).toBe(true);
  });

  it("defaults tags to [] and race to false", () => {
    const entry = mapActivitySummary({
      ...byId("i189807578"),
      tags: null,
      race: null,
    } as IntervalsActivity);

    expect(entry.tags).toEqual([]);
    expect(entry.race).toBe(false);
  });

  it("flags an activity sourced from Strava as a stub", () => {
    const stub = {
      ...byId("i189757177"),
      id: "i999",
      source: "STRAVA",
    } as IntervalsActivity;

    expect(mapActivitySummary(stub).is_strava_stub).toBe(true);
  });
});

describe("repeatedIntervals", () => {
  it("keeps groups of 2 or more reps and skips counts that do not parse", () => {
    expect(
      repeatedIntervals([
        "1x 5m11s 139bpm",
        "10x 4m57s 175bpm",
        "2x 300m 150bpm",
        "x 4m 170bpm",
        "0x 1m 150bpm",
        "",
        "warm-up",
      ]),
    ).toEqual(["10x 4m57s 175bpm", "2x 300m 150bpm"]);
  });
});

describe("formatActivityListText", () => {
  it("renders a header, one line per activity, and a stub note", () => {
    const run = mapActivitySummary(byId("i189807578"));
    const stub = {
      ...mapActivitySummary(byId("i189757177")),
      is_strava_stub: true,
    };

    const text = formatActivityListText({
      oldest: "2026-08-28",
      newest: "2026-09-24",
      count: 2,
      matched: 2,
      truncated: false,
      search: null,
      sort: "newest",
      history_note: null,
      strava_unchecked: 0,
      units: LIST_UNITS,
      activities: [run, stub],
    });

    const lines = text.split("\n");
    expect(lines[0]).toBe(
      "Activities 2026-08-28 to 2026-09-24: showing 2 of 2",
    );
    expect(lines[1]).toBe(
      "2026-09-24 Run Run 1, 8.03 km, 39:32, 4:55 /km, HR 171, load 56, 576 kcal [i189807578]",
    );
    expect(lines.at(-1)).toBe(
      "stub: details unavailable through the API; use the HealthFit copy.",
    );
  });

  it("prints a swim's pace per 100 m and a ride's km/h", () => {
    const swim = mapActivitySummary(byId("i189757185"));
    const ride = mapActivitySummary({
      ...byId("i189757177"),
      type: "Ride",
      distance: 20000,
      moving_time: 2400,
    } as IntervalsActivity);

    const lines = formatActivityListText({
      oldest: "2026-08-28",
      newest: "2026-09-24",
      count: 2,
      matched: 2,
      truncated: false,
      search: null,
      sort: "newest",
      history_note: null,
      strava_unchecked: 0,
      units: LIST_UNITS,
      activities: [swim, ride],
    }).split("\n");

    expect(lines[1]).toContain("1.50 km, 24:49, 1:39 /100m, HR 149");
    expect(lines[1]).not.toContain("/km");
    expect(lines[2]).toContain("20.00 km, 40:00, 30 km/h");
  });

  it("does not name 1 km auto-laps as reps", () => {
    // Every lap of these runs is 1 km, with no recoveries (#581).
    const activities = [
      byId("i189757180"),
      byId("i189757183"),
      activityHilly as unknown as IntervalsActivity,
    ].map(mapActivitySummary);
    expect(activities.map((a) => a.interval_summary[0])).toEqual([
      "5x 4m51s 164bpm",
      "1x 5m11s 139bpm",
      "42x 5m26s 167bpm",
    ]);

    const text = formatActivityListText({
      oldest: "2026-08-28",
      newest: "2026-09-24",
      count: 3,
      matched: 3,
      truncated: false,
      search: null,
      sort: "newest",
      history_note: null,
      strava_unchecked: 0,
      units: LIST_UNITS,
      activities,
    });
    expect(text).not.toContain("reps:");
  });

  it("names the achievement types after the load, a threshold with its sport", () => {
    const run = mapActivitySummary(byId("i189807578"));
    const response = {
      oldest: "2026-08-28",
      newest: "2026-09-24",
      count: 1,
      matched: 1,
      truncated: false,
      search: null,
      sort: "newest",
      history_note: null,
      strava_unchecked: 0,
      units: LIST_UNITS,
    } as const;

    const one = formatActivityListText({
      ...response,
      activities: [{ ...run, achievement_types: ["LTHR_UP"] }],
    });
    expect(one.split("\n")[1]).toBe(
      "2026-09-24 Run Run 1, 8.03 km, 39:32, 4:55 /km, HR 171, load 56, 576 kcal, achievement: Run LTHR up [i189807578]",
    );

    const two = formatActivityListText({
      ...response,
      activities: [{ ...run, achievement_types: ["BEST_PACE", "LTHR_UP"] }],
    });
    expect(two).toContain(
      ", load 56, 576 kcal, achievements: Best pace, Run LTHR up [",
    );
  });

  it("names interval groups of 2 or more reps after the calories", () => {
    // Invented: 10 x 1 km with a warm-up, jogs and a cool-down.
    const session = {
      ...byId("i189757183"),
      distance: 17600,
      moving_time: 5184,
      interval_summary: [
        "1x 11m30s 135bpm",
        "10x 4m0s 172bpm",
        "1x 11m30s 142bpm",
      ],
    };
    const lines = formatActivityListText({
      oldest: "2026-08-28",
      newest: "2026-09-24",
      count: 2,
      matched: 2,
      truncated: false,
      search: null,
      sort: "newest",
      history_note: null,
      strava_unchecked: 0,
      units: LIST_UNITS,
      activities: [
        mapActivitySummary(session),
        mapActivitySummary(byId("i189807578")),
      ],
    }).split("\n");

    expect(lines[1]).toMatch(/ kcal, reps: 10x 4m0s 172bpm \[i189757183\]$/);
    expect(lines[2]).not.toContain("reps");
  });

  it("marks truncation in the header and omits the stub note when none apply", () => {
    const run = mapActivitySummary(byId("i189807578"));

    const text = formatActivityListText({
      oldest: "2026-08-28",
      newest: "2026-09-24",
      count: 1,
      matched: 5,
      truncated: true,
      search: null,
      sort: "newest",
      history_note: null,
      strava_unchecked: 0,
      units: LIST_UNITS,
      activities: [run],
    });

    expect(text.split("\n")[0]).toBe(
      "Activities 2026-08-28 to 2026-09-24: showing 1 of 5, truncated",
    );
    // The list is newest first, so what was cut is older: name the call
    // that fetches it rather than leave the reader at a dead end.
    expect(text).toContain(
      "For the 4 older matches, call again with oldest: 2026-08-28, newest: 2026-09-24.",
    );
    expect(text).not.toContain("stub:");
  });

  it("renders a valid header with no activity lines when empty", () => {
    const text = formatActivityListText({
      oldest: "2026-08-28",
      newest: "2026-09-24",
      count: 0,
      matched: 0,
      truncated: false,
      search: null,
      sort: "newest",
      history_note: null,
      strava_unchecked: 0,
      units: LIST_UNITS,
      activities: [],
    });

    expect(text).toBe("Activities 2026-08-28 to 2026-09-24: showing 0 of 0");
  });
});

describe("listActivitiesTool.execute", () => {
  beforeEach(() => {
    mockedListActivities.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-24T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("defaults newest to today and oldest to 27 days earlier", async () => {
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await listActivitiesTool.execute({ limit: 30 }, "key");

    expect(mockedListActivities).toHaveBeenCalledWith(
      "key",
      { oldest: "2026-08-28", newest: "2026-09-24" },
      expect.any(Function),
    );
    expect(result.structuredContent?.oldest).toBe("2026-08-28");
    expect(result.structuredContent?.newest).toBe("2026-09-24");
    expect(result.structuredContent?.count).toBe(0);
    expect(result.isError).toBeUndefined();
  });

  it("filters by type, case-insensitively", async () => {
    mockedListActivities.mockResolvedValueOnce(fixture);

    const result = await listActivitiesTool.execute(
      { type: "weighttraining", limit: 30 },
      "key",
    );

    const activities = result.structuredContent?.activities ?? [];
    expect(activities.length).toBeGreaterThan(0);
    expect(
      activities.every((a: { type: string }) => a.type === "WeightTraining"),
    ).toBe(true);
    expect(result.structuredContent?.matched).toBe(activities.length);
  });

  it("filters by nameContains, case-insensitively", async () => {
    mockedListActivities.mockResolvedValueOnce(fixture);

    const result = await listActivitiesTool.execute(
      { nameContains: "PILATES", limit: 30 },
      "key",
    );

    const activities = result.structuredContent?.activities ?? [];
    expect(activities.length).toBe(2);
    expect(
      activities.every((a: { name: string }) => a.name.includes("Pilates")),
    ).toBe(true);
  });

  it("truncates to limit and reports matched vs count", async () => {
    mockedListActivities.mockResolvedValueOnce(fixture);

    const result = await listActivitiesTool.execute({ limit: 3 }, "key");

    expect(result.structuredContent?.count).toBe(3);
    expect(result.structuredContent?.matched).toBe(fixture.length);
    expect(result.structuredContent?.truncated).toBe(true);
  });

  it("returns fewer than limit, truncated, when limit would overrun the response budget", async () => {
    // A year of daily activities at limit 200 made a 72 KB response (#40).
    // Every row a structured session, the most interval text a row carries.
    const year = Array.from({ length: 366 }, (_, i) => ({
      ...fixture[i % fixture.length]!,
      id: `i${300_000_000 + i}`,
      start_date_local: `${addDays("2026-09-28", -i)}T07:00:00`,
      interval_summary: [
        "1x 15m2s 141bpm",
        "4x 3m1s 168bpm",
        "4x 2m0s 172bpm",
        "4x 1m0s 176bpm",
        "4x 30s 179bpm",
        "8x 1m30s 152bpm",
        "1x 10m12s 138bpm",
      ],
    }));
    mockedListActivities.mockResolvedValueOnce(year);

    const result = await listActivitiesTool.execute(
      { oldest: "2025-09-28", newest: "2026-09-28", limit: 200 },
      "key",
    );

    const text = result.content[0]!.text;
    const structured = result.structuredContent!;
    expect(responseSize(text, structured)).toBeLessThanOrEqual(
      RESPONSE_BUDGET_CHARS,
    );
    expect(structured.count).toBeLessThan(200);
    expect(structured.count).toBeGreaterThan(30);
    expect(structured.activities).toHaveLength(structured.count);
    expect(structured.matched).toBe(366);
    expect(structured.truncated).toBe(true);
    expect(text).toContain("response size limit");
    const oldestShown = structured.activities.at(-1)!.date;
    expect(text).toContain(
      `call again with oldest: 2025-09-28, newest: ${oldestShown}`,
    );
  });

  it("does not truncate when matched equals or is under limit", async () => {
    mockedListActivities.mockResolvedValueOnce(fixture);

    const result = await listActivitiesTool.execute({ limit: 200 }, "key");

    expect(result.structuredContent?.count).toBe(fixture.length);
    expect(result.structuredContent?.matched).toBe(fixture.length);
    expect(result.structuredContent?.truncated).toBe(false);
  });

  it("returns a valid empty payload when nothing matches", async () => {
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await listActivitiesTool.execute({ limit: 30 }, "key");

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({
      oldest: "2026-08-28",
      newest: "2026-09-24",
      count: 0,
      matched: 0,
      truncated: false,
      search: null,
      sort: "newest",
      history_note: null,
      strava_unchecked: 0,
      units: LIST_UNITS,
      activities: [],
    });
  });

  it("rejects oldest after newest", async () => {
    const result = await listActivitiesTool.execute(
      { oldest: "2026-09-24", newest: "2026-09-01", limit: 30 },
      "key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("oldest");
    expect(result.content[0]?.text).toContain("after newest");
    expect(mockedListActivities).not.toHaveBeenCalled();
  });

  it("rejects a range over 366 days", async () => {
    const result = await listActivitiesTool.execute(
      { oldest: "2024-01-01", newest: "2026-09-24", limit: 30 },
      "key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("366 days");
    expect(mockedListActivities).not.toHaveBeenCalled();
  });

  it("accepts a range of exactly 366 calendar days (both endpoints inclusive)", async () => {
    mockedListActivities.mockResolvedValueOnce([]);

    const result = await listActivitiesTool.execute(
      { oldest: "2025-09-24", newest: "2026-09-24", limit: 30 },
      "key",
    );

    expect(result.isError).toBeUndefined();
  });

  it("rejects a non-calendar date (2026-02-30) at the schema level", () => {
    const result = listActivitiesTool.inputSchema.safeParse({
      oldest: "2026-02-30",
      limit: 30,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a range one day past 366 calendar days", async () => {
    // daysBetween alone (a difference, not a count) would read this as 366
    // and wrongly accept it; the calendar-inclusive count is 367.
    const result = await listActivitiesTool.execute(
      { oldest: "2025-09-23", newest: "2026-09-24", limit: 30 },
      "key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("366 days");
    expect(mockedListActivities).not.toHaveBeenCalled();
  });

  it("returns a friendly error for a 404", async () => {
    mockedListActivities.mockRejectedValueOnce(
      handledNotFound("listActivities"),
    );

    const result = await listActivitiesTool.execute({ limit: 30 }, "key");

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("❌");
  });

  it("renders the rate-limit window on a RateLimitError", async () => {
    mockedListActivities.mockRejectedValueOnce(
      handledRateLimit("listActivities"),
    );

    const result = await listActivitiesTool.execute({ limit: 30 }, "key");

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Retry-After: 60s");
  });

  it('treats type "runs" as Run, TrailRun and VirtualRun', async () => {
    const mixed = ["Run", "TrailRun", "VirtualRun", "Swim", "Ride"].map(
      (type, i) => ({
        ...fixture[0]!,
        id: `i${900 + i}`,
        type,
        start_date_local: `2026-09-2${i}T07:00:00`,
      }),
    );
    mockedListActivities.mockResolvedValueOnce(mixed);

    const result = await listActivitiesTool.execute(
      { type: "runs", limit: 30 },
      "key",
    );

    expect(
      result.structuredContent?.activities.map((a) => a.type).sort(),
    ).toEqual(["Run", "TrailRun", "VirtualRun"]);
  });

  it("accepts a comma-separated type list", async () => {
    const mixed = ["Run", "Hike", "Ride"].map((type, i) => ({
      ...fixture[0]!,
      id: `i${950 + i}`,
      type,
      start_date_local: `2026-09-2${i}T07:00:00`,
    }));
    mockedListActivities.mockResolvedValueOnce(mixed);

    const result = await listActivitiesTool.execute(
      { type: "run, hike", limit: 30 },
      "key",
    );

    expect(
      result.structuredContent?.activities.map((a) => a.type).sort(),
    ).toEqual(["Hike", "Run"]);
  });
});

describe("listActivitiesTool.execute search", () => {
  const twoYearsAgo = {
    ...fixture[0]!,
    id: "i700",
    name: "Club 10K",
    type: "Run",
    start_date_local: "2024-09-26T07:00:00",
    race: true,
    tags: ["club"],
  } as IntervalsActivity;
  const lastWeek = {
    ...fixture[0]!,
    id: "i701",
    name: "Club 10K recce",
    type: "Ride",
    start_date_local: "2026-09-28T07:00:00",
    race: null,
    tags: null,
  } as IntervalsActivity;

  beforeEach(() => {
    mockedListActivities.mockReset();
    mockedSearch.mockReset();
  });

  it("searches all history and reports tags and race", async () => {
    mockedSearch.mockResolvedValueOnce([lastWeek, twoYearsAgo]);

    const result = await listActivitiesTool.execute(
      { search: "club 10k", limit: 30 },
      "key",
    );

    expect(mockedSearch).toHaveBeenCalledWith("key", "club 10k", 200);
    expect(mockedListActivities).not.toHaveBeenCalled();
    const s = result.structuredContent!;
    expect(s.search).toBe("club 10k");
    expect(s.activities.map((a) => a.id)).toEqual(["i701", "i700"]);
    expect(s.activities[1]).toMatchObject({ race: true, tags: ["club"] });
    expect(s.activities[0]).toMatchObject({ race: false, tags: [] });
    expect(s.oldest).toBe("2024-09-26");
    expect(s.newest).toBe("2026-09-28");
    expect(result.content[0]!.text.split("\n")[0]).toBe(
      'Activities matching "club 10k" (all history): showing 2 of 2',
    );
  });

  it("post-filters a search by type and window", async () => {
    mockedSearch.mockResolvedValueOnce([lastWeek, twoYearsAgo]);

    const result = await listActivitiesTool.execute(
      {
        search: "club",
        type: "runs",
        oldest: "2024-01-01",
        newest: "2025-01-01",
        limit: 30,
      },
      "key",
    );

    expect(result.structuredContent!.activities.map((a) => a.id)).toEqual([
      "i700",
    ]);
    expect(result.structuredContent!.oldest).toBe("2024-01-01");
    expect(result.structuredContent!.newest).toBe("2025-01-01");
  });

  it("ignores the 366-day range cap for a search", async () => {
    mockedSearch.mockResolvedValueOnce([twoYearsAgo]);

    const result = await listActivitiesTool.execute(
      { search: "club", oldest: "2020-01-01", newest: "2026-10-05", limit: 30 },
      "key",
    );

    expect(result.isError).toBeUndefined();
  });

  it("says nameContains is ignored with a search", async () => {
    mockedSearch.mockResolvedValueOnce([twoYearsAgo]);

    const result = await listActivitiesTool.execute(
      { search: "club", nameContains: "10k", limit: 30 },
      "key",
    );

    expect(result.content[0]!.text).toContain(
      "nameContains is ignored with search",
    );
  });

  it("returns a valid empty payload when a search matches nothing", async () => {
    mockedSearch.mockResolvedValueOnce([]);

    const result = await listActivitiesTool.execute(
      { search: "nope", limit: 30 },
      "key",
    );

    expect(result.structuredContent).toMatchObject({
      count: 0,
      matched: 0,
      search: "nope",
    });
  });

  it("keeps oldest in a truncated search's paging hint only when given", async () => {
    const many = Array.from({ length: 5 }, (_, n) => ({
      ...twoYearsAgo,
      id: `i80${n}`,
      start_date_local: `2026-09-2${5 - n}T07:00:00`,
    })) as IntervalsActivity[];

    mockedSearch.mockResolvedValueOnce(many);
    const without = await listActivitiesTool.execute(
      { search: "club", limit: 2 },
      "key",
    );
    expect(without.content[0]!.text).toContain(
      'For the 3 older matches, call again with search: "club", newest: 2026-09-24.',
    );

    mockedSearch.mockResolvedValueOnce(many);
    const withOldest = await listActivitiesTool.execute(
      { search: "club", oldest: "2026-01-01", limit: 2 },
      "key",
    );
    expect(withOldest.content[0]!.text).toContain(
      'For the 3 older matches, call again with search: "club", oldest: 2026-01-01, newest: 2026-09-24.',
    );
  });

  it("labels the window in the header when only newest is given", async () => {
    mockedSearch.mockResolvedValueOnce([lastWeek, twoYearsAgo]);

    const result = await listActivitiesTool.execute(
      { search: "club", newest: "2025-01-01", limit: 30 },
      "key",
    );

    expect(result.content[0]!.text.split("\n")[0]).toBe(
      'Activities matching "club" (2024-09-26 to 2025-01-01): showing 1 of 1',
    );
  });

  it("notes the 200-match cap when the search returns 200", async () => {
    mockedSearch.mockResolvedValueOnce(
      Array.from({ length: 200 }, (_, n) => ({
        ...twoYearsAgo,
        id: `i9${n}`,
      })) as IntervalsActivity[],
    );

    const result = await listActivitiesTool.execute(
      { search: "club", limit: 5 },
      "key",
    );

    expect(result.content[0]!.text).toContain(
      "search returns at most 200 matches, the most recent first; narrow the query, or call without search, with textContains and allHistory: true, to reach older ones.",
    );
  });

  it("does not send a capped #tag search to textContains, which reads no tags", async () => {
    mockedSearch.mockResolvedValueOnce(
      Array.from({ length: 200 }, (_, n) => ({
        ...twoYearsAgo,
        id: `i9${n}`,
      })) as IntervalsActivity[],
    );

    const result = await listActivitiesTool.execute(
      { search: "#club", limit: 5 },
      "key",
    );

    expect(result.content[0]!.text).toContain(
      "search returns at most 200 matches, the most recent first; narrow the query to reach older ones.",
    );
    expect(result.content[0]!.text).not.toContain("textContains");
  });

  it("says either text input gives an excerpt, not both together", () => {
    expect(listActivitiesTool.description).toContain(
      "With either, a match\nin the description comes with an excerpt.",
    );
  });

  it("rejects a reversed search window before calling the client", async () => {
    const result = await listActivitiesTool.execute(
      { search: "club", oldest: "2026-09-24", newest: "2026-09-01", limit: 30 },
      "key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("after newest");
    expect(mockedSearch).not.toHaveBeenCalled();
  });

  it("translates a search failure into an error text", async () => {
    mockedSearch.mockRejectedValueOnce(handledRateLimit("searchActivities"));

    const result = await listActivitiesTool.execute(
      { search: "club", limit: 30 },
      "key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]!.text.startsWith("❌")).toBe(true);
  });

  it("quotes a search query containing a double quote", async () => {
    const many = Array.from({ length: 3 }, (_, n) => ({
      ...twoYearsAgo,
      id: `i70${n}`,
      start_date_local: `2026-09-2${5 - n}T07:00:00`,
    })) as IntervalsActivity[];
    mockedSearch.mockResolvedValueOnce(many);

    const result = await listActivitiesTool.execute(
      { search: 'the "big" one', limit: 1 },
      "key",
    );

    const text = result.content[0]!.text;
    expect(text.split("\n")[0]).toBe(
      'Activities matching "the \\"big\\" one" (all history): showing 1 of 3, truncated',
    );
    expect(text).toContain('search: "the \\"big\\" one", newest: 2026-09-25.');
  });

  it("carries the type filter into the paging hint on a search", async () => {
    const many = Array.from({ length: 3 }, (_, n) => ({
      ...twoYearsAgo,
      id: `i71${n}`,
      start_date_local: `2026-09-2${5 - n}T07:00:00`,
    })) as IntervalsActivity[];
    mockedSearch.mockResolvedValueOnce(many);

    const result = await listActivitiesTool.execute(
      { search: "club", type: "runs", limit: 1 },
      "key",
    );

    expect(result.content[0]!.text).toContain(
      'call again with search: "club", type: "runs", newest: 2026-09-25.',
    );
  });
});

describe("listActivitiesTool.execute paging hint with type", () => {
  beforeEach(() => {
    mockedListActivities.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-24T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("carries the type filter into a list paging hint", async () => {
    const runs = Array.from({ length: 3 }, (_, n) => ({
      ...fixture[0]!,
      id: `i72${n}`,
      type: "Run",
      start_date_local: `2026-09-2${4 - n}T07:00:00`,
    })) as IntervalsActivity[];
    mockedListActivities.mockResolvedValueOnce(runs);

    const result = await listActivitiesTool.execute(
      { type: "runs", limit: 1 },
      "key",
    );

    expect(result.content[0]!.text).toContain(
      'call again with type: "runs", oldest: 2026-08-28, newest: 2026-09-24.',
    );
  });

  it("carries nameContains into a list paging hint", async () => {
    const runs = Array.from({ length: 3 }, (_, n) => ({
      ...fixture[0]!,
      id: `i73${n}`,
      name: "Saturday parkrun",
      start_date_local: `2026-09-2${4 - n}T07:00:00`,
    })) as IntervalsActivity[];
    mockedListActivities.mockResolvedValueOnce(runs);

    const result = await listActivitiesTool.execute(
      { nameContains: "parkrun", limit: 1 },
      "key",
    );

    expect(result.content[0]!.text).toContain(
      'call again with nameContains: "parkrun", oldest: 2026-08-28, newest: 2026-09-24.',
    );
  });
});

describe("list-activities textContains", () => {
  const runs = [
    {
      ...fixture[0]!,
      id: "i901",
      name: "Easy run",
      description: "Felt fine.\n\nLeft KNEE   sore near the end, eased off.",
      start_date_local: "2026-09-23T07:00:00",
    },
    {
      ...fixture[0]!,
      id: "i902",
      name: "Knee check jog",
      description: null,
      start_date_local: "2026-09-22T07:00:00",
    },
    {
      ...fixture[0]!,
      id: "i903",
      name: "Tempo",
      description: "Legs good.",
      start_date_local: "2026-09-21T07:00:00",
    },
  ] as IntervalsActivity[];

  beforeEach(() => {
    mockedListActivities.mockReset();
    mockedSearch.mockReset();
  });

  it("matches the name or the description, and gives an excerpt for a description match", async () => {
    mockedListActivities.mockResolvedValueOnce(runs);

    const result = await listActivitiesTool.execute(
      { textContains: "knee sore", limit: 30 },
      "key",
    );
    const sc = result.structuredContent as {
      matched: number;
      activities: { id: string; description_excerpt?: string }[];
    };
    expect(sc.activities.map((a) => a.id)).toEqual(["i901"]);
    expect(sc.activities[0]?.description_excerpt).toBe(
      "Felt fine. Left KNEE sore near the end, eased off.",
    );
    expect(result.content[0]!.text).toContain(
      '  description: "Felt fine. Left KNEE sore near the end, eased off."',
    );

    mockedListActivities.mockResolvedValueOnce(runs);
    const both = await listActivitiesTool.execute(
      { textContains: "KNEE", limit: 30 },
      "key",
    );
    const bothSc = both.structuredContent as {
      activities: { id: string; description_excerpt?: string }[];
    };
    expect(bothSc.activities.map((a) => a.id)).toEqual(["i901", "i902"]);
    // A name match needs no excerpt.
    expect(bothSc.activities[1]?.description_excerpt).toBeUndefined();
  });

  it("carries textContains into a list paging hint", async () => {
    mockedListActivities.mockResolvedValueOnce(runs);

    const result = await listActivitiesTool.execute(
      {
        textContains: "knee",
        oldest: "2026-08-28",
        newest: "2026-09-24",
        limit: 1,
      },
      "key",
    );

    expect(result.content[0]!.text).toContain(
      'call again with textContains: "knee", oldest: 2026-08-28, newest: 2026-09-23.',
    );
  });

  it("says textContains is ignored with a search", async () => {
    mockedSearch.mockResolvedValueOnce([]);

    const result = await listActivitiesTool.execute(
      { search: "club", textContains: "knee", limit: 30 },
      "key",
    );

    expect(result.content[0]!.text).toContain(
      "textContains is ignored with search, which already matches names and descriptions; put the text in search.",
    );
    expect(mockedListActivities).not.toHaveBeenCalled();
  });
});

describe("list-activities search in descriptions", () => {
  const found = (id: string, name: string, description: string | null) =>
    ({
      ...fixture[0]!,
      id,
      name,
      description,
      start_date_local: "2026-09-23T07:00:00",
    }) as IntervalsActivity;
  const search = async (query: string, rows: IntervalsActivity[]) => {
    mockedSearch.mockReset().mockResolvedValueOnce(rows);
    const result = await listActivitiesTool.execute(
      { search: query, limit: 30 },
      "key",
    );
    return {
      text: result.content[0]!.text,
      excerpts: result.structuredContent!.activities.map((a) => [
        a.id,
        a.description_excerpt,
      ]),
    };
  };

  it("shows why a row matched when its name does not have the text", async () => {
    const { text, excerpts } = await search("Half", [
      found("i911", "Easy long run", "Felt good, even second half."),
      found("i912", "Half marathon", "Even first half."),
      // The match rule is intervals.icu's: a row it returns is never dropped.
      found("i913", "Easy run", null),
    ]);
    expect(excerpts).toEqual([
      ["i911", "Felt good, even second half."],
      ["i912", undefined],
      ["i913", undefined],
    ]);
    expect(text).toContain('  description: "Felt good, even second half."');
  });

  it("gives no excerpt for a tag search", async () => {
    const { excerpts } = await search("#club", [
      found("i914", "Easy run", "With the #club group."),
    ]);
    expect(excerpts).toEqual([["i914", undefined]]);
  });
});

describe("textExcerpt", () => {
  it("cuts long text around the match with ellipses", () => {
    const text = `${"a".repeat(100)} knee ${"b".repeat(100)}`;
    const excerpt = textExcerpt(text, "knee");
    expect(excerpt).toBe(`...${"a".repeat(59)} knee ${"b".repeat(59)}...`);
  });

  it("returns null when the text does not hold the needle", () => {
    expect(textExcerpt("calf tight", "knee")).toBeNull();
  });
});

describe("list-activities filters", () => {
  const make = (
    id: string,
    date: string,
    extra: Partial<IntervalsActivity>,
  ): IntervalsActivity => ({
    ...fixture[0]!,
    id,
    name: "Club run",
    type: "Run",
    start_date_local: `${date}T07:00:00`,
    trainer: null,
    race: false,
    gear: null,
    ...extra,
  });

  // Newest first, as the client returns them.
  const rows = [
    make("i1", "2026-09-20", { distance: 10_000, gear: { id: "111" } }),
    make("i2", "2026-09-19", { distance: 26_000, gear: { id: "222" } }),
    make("i3", "2026-09-18", { distance: 21_100, race: true }),
    make("i4", "2026-09-17", { distance: 8_000, trainer: true, race: null }),
    make("i5", "2026-09-16", { distance: null, type: "WeightTraining" }),
    make("i6", "2026-09-15", { distance: 0, gear: { id: "222" } }),
    make("i7", "2026-09-14", {
      distance: 26_000,
      race: true,
      gear: { id: "222" },
    }),
    // Listed as 25.00 km, so a 25 km bound takes it either way.
    make("i8", "2026-09-13", { distance: 24_996 }),
  ];

  type Input = Parameters<typeof listActivitiesTool.execute>[0];
  const run = (input: Input) => listActivitiesTool.execute(input, "key");
  const ids = (result: Awaited<ReturnType<typeof run>>) =>
    result.structuredContent?.activities.map((a) => a.id);

  /** Serves `all`, filtered to each requested window, as intervals.icu does. */
  const serve = (all: IntervalsActivity[]) =>
    mockedListActivities.mockImplementation(async (_key, range) =>
      all.filter((a) => {
        const date = a.start_date_local.slice(0, 10);
        return date >= range.oldest && date <= range.newest;
      }),
    );

  beforeEach(() => {
    mockedListActivities.mockReset();
    mockedSearch.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-24T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const cases: [string, Input, string[]][] = [
    ["minDistanceKm", { minDistanceKm: 25 }, ["i2", "i7", "i8"]],
    ["minDistanceKm 0", { minDistanceKm: 0 }, "i1 i2 i3 i4 i7 i8".split(" ")],
    ["maxDistanceKm", { maxDistanceKm: 10 }, ["i1", "i4"]],
    ["a distance band", { minDistanceKm: 20, maxDistanceKm: 25 }, ["i3", "i8"]],
    ["race: true", { race: true }, ["i3", "i7"]],
    ["race: false", { race: false }, "i1 i2 i4 i5 i6 i8".split(" ")],
    ["gearId", { gearId: "222" }, ["i2", "i6", "i7"]],
    ["indoor: true", { indoor: true }, ["i4"]],
    ["indoor: false", { indoor: false }, "i1 i2 i3 i5 i6 i7 i8".split(" ")],
    [
      "all together",
      {
        type: "runs",
        minDistanceKm: 25,
        maxDistanceKm: 30,
        race: true,
        gearId: "222",
        indoor: false,
      },
      ["i7"],
    ],
  ];

  it.each(cases)("filters a window by %s", async (_name, input, expected) => {
    serve(rows);
    const result = await run(input);
    expect(ids(result)).toEqual(expected);
    expect(result.structuredContent?.matched).toBe(expected.length);
  });

  it.each(cases)("filters a search by %s", async (_name, input, expected) => {
    mockedSearch.mockResolvedValueOnce(rows);
    const result = await run({ search: "club", ...input });
    expect(ids(result)).toEqual(expected);
    expect(mockedListActivities).not.toHaveBeenCalled();
  });

  it("combines a filter with nameContains and textContains", async () => {
    serve([
      ...rows,
      make("i9", "2026-09-12", {
        name: "Sunday long",
        description: "Knee fine",
        distance: 30_000,
      }),
    ]);
    const result = await run({
      minDistanceKm: 25,
      nameContains: "sunday",
      textContains: "knee",
    });
    expect(ids(result)).toEqual(["i9"]);
  });

  it("sorts longest first, ties newest first, and no distance last", async () => {
    serve(rows);
    const result = await run({ sort: "longest" });
    expect(ids(result)).toEqual("i2 i7 i8 i3 i1 i4 i5 i6".split(" "));
    expect(result.structuredContent?.sort).toBe("longest");
    expect(result.content[0]!.text.split("\n")[0]).toBe(
      "Activities 2026-08-28 to 2026-09-24, longest first: showing 8 of 8",
    );
  });

  it("repeats every filter in the next-page hint", async () => {
    serve(rows);
    const filters = {
      type: "runs",
      minDistanceKm: 5,
      maxDistanceKm: 30,
      race: false,
      indoor: false,
    };
    const listed = await run({ ...filters, nameContains: "club", limit: 1 });
    expect(listed.structuredContent?.matched).toBe(3);
    expect(listed.content[0]!.text).toContain(
      'For the 2 older matches, call again with type: "runs", nameContains: "club", minDistanceKm: 5, maxDistanceKm: 30, race: false, indoor: false, oldest: 2026-08-28, newest: 2026-09-20.',
    );

    mockedSearch.mockResolvedValueOnce(rows);
    const searched = await run({ search: "club", gearId: "222", limit: 1 });
    expect(searched.content[0]!.text).toContain(
      'For the 2 older matches, call again with search: "club", gearId: "222", newest: 2026-09-19.',
    );
  });

  it("never names a date in the longest-first hint", async () => {
    serve(rows);
    const result = await run({ type: "runs", sort: "longest", limit: 2 });
    const hint = result.content[0]!.text.split("\n").at(-1);
    expect(hint).toBe(
      'The 5 matches not shown are no longer than these. To see them, raise limit (up to 200) or narrow the filters (a lower maxDistanceKm reaches the shorter ones), over the same dates, with type: "runs", sort: "longest".',
    );
    expect(result.structuredContent?.matched).toBe(7);
  });

  it("offers no maxDistanceKm when only activities with no distance are left", async () => {
    serve(rows.filter((a) => !a.distance));
    const result = await run({ sort: "longest", limit: 1 });
    expect(result.content[0]!.text).toContain(
      'raise limit (up to 200) or narrow the filters, over the same dates, with sort: "longest".',
    );
  });

  it("does not offer a higher limit when the response size cut the page", async () => {
    const many = Array.from({ length: 300 }, (_, i) =>
      make(`i${1000 + i}`, addDays("2026-09-24", -i), {
        distance: 5_000 + i * 10,
      }),
    );
    serve(many);
    const result = await run({
      oldest: "2025-10-01",
      sort: "longest",
      limit: 199,
    });
    const s = result.structuredContent!;
    expect(s.count).toBeLessThan(199);
    expect(s.matched).toBe(300);
    expect(responseSize(result.content[0]!.text, s)).toBeLessThanOrEqual(
      RESPONSE_BUDGET_CHARS,
    );
    expect(result.content[0]!.text).toContain(
      "To see them, narrow the filters",
    );
    expect(result.content[0]!.text).not.toContain("raise limit");
  });

  it("says which filters were applied when nothing matched", async () => {
    serve(rows);
    const result = await run({ type: "runs", minDistanceKm: 50, race: true });
    expect(result.content[0]!.text).toBe(
      'Activities 2026-08-28 to 2026-09-24: showing 0 of 0\nNo activity matched type: "runs", minDistanceKm: 50, race: true.\nOnly activities marked as a race in intervals.icu count, and a race may not be marked. Look for it by name with search and no race filter, or mark it in intervals.icu.',
    );
  });

  it("says that a race may not be marked only when race: true finds none", async () => {
    serve(rows);
    for (const input of [
      { race: true },
      { race: false },
      { race: false, minDistanceKm: 500 },
      { minDistanceKm: 500 },
    ]) {
      const result = await run(input);
      expect(result.content[0]!.text).not.toContain("may not be marked");
    }
  });

  it("counts the Strava stubs a filter cannot judge instead of guessing", async () => {
    // A stub carries little more than its id, date and source.
    const stub = {
      id: "99",
      start_date_local: "2026-09-21T07:00:00",
      source: "STRAVA",
    } as IntervalsActivity;
    serve([stub, ...rows]);
    const inputs: [Input, string[]][] = [
      [{ type: "runs", minDistanceKm: 25 }, ["i2", "i7", "i8"]],
      [{ race: false, indoor: false }, "i1 i2 i5 i6 i8".split(" ")],
      [{ gearId: "111" }, ["i1"]],
      [
        { nameContains: "club", textContains: "club", maxDistanceKm: 8 },
        ["i4"],
      ],
      [{ textContains: "tempo" }, []],
    ];
    for (const [input, expected] of inputs) {
      const result = await run(input);
      expect(ids(result)).toEqual(expected);
      expect(result.structuredContent?.strava_unchecked).toBe(1);
      expect(result.content[0]!.text).toContain(
        "1 activity synced from Strava could not be checked against the filters and is not listed",
      );
    }

    // With no filter the stub is listed, and a known miss is not counted.
    const all = await run({});
    expect(ids(all)).toContain("99");
    expect(all.structuredContent?.strava_unchecked).toBe(0);
    serve([
      { ...stub, type: "Ride" },
      { ...stub, id: "98", type: "Ride" },
    ]);
    const runs = await run({ type: "runs", minDistanceKm: 25 });
    expect(runs.structuredContent?.strava_unchecked).toBe(0);
    const long = await run({ minDistanceKm: 25 });
    expect(long.content[0]!.text).toContain("2 activities synced from Strava");
  });

  it("rejects a reversed distance band", async () => {
    const result = await run({ minDistanceKm: 20, maxDistanceKm: 10 });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain(
      "minDistanceKm (20) is more than maxDistanceKm (10)",
    );
    expect(mockedListActivities).not.toHaveBeenCalled();
  });

  describe("allHistory", () => {
    const old = make("i50", "2024-05-01", { distance: 32_000 });

    it("finds runs older than 366 days and reports each window", async () => {
      serve([...rows, old]);
      const progress = vi.fn();
      const result = await listActivitiesTool.execute(
        { allHistory: true, minDistanceKm: 25.5 },
        "key",
        progress,
      );

      expect(ids(result)).toEqual(["i2", "i7", "i50"]);
      const windows = mockedListActivities.mock.calls.map(([, r]) => r);
      // An empty window, the 2024 run, then two empty windows to stop.
      expect(windows).toHaveLength(5);
      expect(windows[0]).toEqual({
        oldest: "2025-09-24",
        newest: "2026-09-24",
      });
      expect(progress.mock.calls.map(([m]) => m)).toEqual(
        windows.map((w) => `Listing activities ${w.oldest} to ${w.newest}`),
      );
      const s = result.structuredContent!;
      expect(s.oldest).toBe(windows.at(-1)!.oldest);
      expect(s.history_note).toBe(
        `Stopped at ${s.oldest} after two years in a row with no activity; the earliest found is 2024-05-01. For anything older, call again with newest ${addDays(s.oldest, -1)}.`,
      );
      expect(result.content[0]!.text).toContain(s.history_note);
      expect(result.content[0]!.text.split("\n")[0]).toBe(
        `Activities ${s.oldest} to 2026-09-24: showing 3 of 3`,
      );
    });

    it("reaches activity older than a gap of two windows with the named call", async () => {
      serve([...rows, make("i60", "2022-08-20", { distance: 30_000 })]);
      const first = await run({ allHistory: true, minDistanceKm: 25.5 });
      expect(ids(first)).toEqual(["i2", "i7"]);
      const note = first.structuredContent!.history_note!;
      expect(note).toContain("the earliest found is 2026-09-13");

      const newest = /newest (\S+)\.$/.exec(note)?.[1];
      const older = await run({
        allHistory: true,
        minDistanceKm: 25.5,
        newest,
      });
      expect(ids(older)).toEqual(["i60"]);
    });

    it("keeps allHistory and the filters in the next-page hint", async () => {
      serve([...rows, old]);
      const newest = await run({
        allHistory: true,
        minDistanceKm: 25.5,
        limit: 1,
      });
      expect(newest.content[0]!.text).toContain(
        "For the 2 older matches, call again with minDistanceKm: 25.5, allHistory: true, newest: 2026-09-19.",
      );

      const longest = await run({
        allHistory: true,
        minDistanceKm: 25.5,
        sort: "longest",
        limit: 1,
      });
      expect(ids(longest)).toEqual(["i50"]);
      expect(longest.content[0]!.text).toContain(
        'with minDistanceKm: 25.5, allHistory: true, sort: "longest".',
      );
    });

    it("stops at the 20-year cap and names the call for the rest", async () => {
      mockedListActivities.mockImplementation(async (_key, range) => [
        make(`i${range.newest}`, range.newest, { distance: 5_000 }),
      ]);
      const result = await run({ allHistory: true });
      expect(mockedListActivities).toHaveBeenCalledTimes(20);
      const { oldest, history_note } = result.structuredContent!;
      expect(history_note).toBe(
        `Stopped at the 20-year cap, so days before ${oldest} were not read. For them, call again with newest ${addDays(oldest, -1)}.`,
      );
    });

    it("says so when there is no activity at all", async () => {
      serve([]);
      const result = await run({ allHistory: true });
      expect(mockedListActivities).toHaveBeenCalledTimes(2);
      expect(result.structuredContent?.history_note).toBe(
        "No activities from 2024-09-23 to 2026-09-24.",
      );
    });

    it("refuses oldest, and a newest after today", async () => {
      const both = await run({ allHistory: true, oldest: "2020-01-01" });
      expect(both.isError).toBe(true);
      expect(both.content[0]!.text).toContain(
        "allHistory cannot be combined with oldest",
      );

      const future = await run({ allHistory: true, newest: "2030-01-01" });
      expect(future.isError).toBe(true);
      expect(future.content[0]!.text).toContain("is after today (2026-09-24)");
      expect(mockedListActivities).not.toHaveBeenCalled();
    });

    it("leaves a search as it is", async () => {
      mockedSearch.mockResolvedValueOnce(rows);
      const result = await run({
        search: "club",
        allHistory: true,
        minDistanceKm: 25.5,
      });
      expect(ids(result)).toEqual(["i2", "i7"]);
      expect(result.structuredContent?.history_note).toBeNull();
      expect(mockedListActivities).not.toHaveBeenCalled();
    });

    it("translates a failure part way through", async () => {
      mockedListActivities
        .mockResolvedValueOnce(rows)
        .mockRejectedValueOnce(handledRateLimit("listActivities"));
      const result = await run({ allHistory: true });
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toContain("all history");
    });
  });
});
