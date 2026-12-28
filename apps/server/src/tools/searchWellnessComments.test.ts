import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handledRateLimit } from "../__fixtures__/errors";
import {
  getWellness,
  type IntervalsActivity,
  type IntervalsWellness,
  listActivities,
} from "../intervalsClient";
import { addDays } from "../utils/localDate";
import {
  formatWellnessCommentSearchText,
  matchWellnessComments,
  readWellnessComments,
  searchWellnessCommentsTool,
  type WellnessCommentSearchResponse,
} from "./searchWellnessComments";

vi.mock("../intervalsClient", async () => {
  const actual =
    await vi.importActual<typeof import("../intervalsClient")>(
      "../intervalsClient",
    );
  return { ...actual, getWellness: vi.fn(), listActivities: vi.fn() };
});
vi.mock("../config", async () => {
  const actual = await vi.importActual<typeof import("../config")>("../config");
  return { ...actual, getTimeZone: vi.fn(() => "UTC") };
});

const mockedGetWellness = vi.mocked(getWellness);

const TODAY = "2026-09-24";

function day(
  id: string,
  extra: Partial<IntervalsWellness> = {},
): IntervalsWellness {
  return { id, ctl: 40, ...extra } as IntervalsWellness;
}

/** Serves `rows`, filtered to each requested window, as intervals.icu does. */
function serve(rows: IntervalsWellness[]) {
  mockedGetWellness.mockImplementation(async (_key, range) =>
    rows.filter((w) => w.id >= range.oldest && w.id <= range.newest),
  );
}

describe("matchWellnessComments", () => {
  it("matches case-insensitively, folds whitespace and sorts newest first", () => {
    const matches = matchWellnessComments(
      [
        day("2026-09-01", { comments: "Left KNEE sore" }),
        day("2026-09-03", { comments: "fine" }),
        day("2026-09-05", {
          comments: "sore\n  knee after hills",
          injury: 2,
          soreness: 3,
        }),
        day("2026-09-06"),
      ],
      "Sore Knee",
    );
    expect(matches.map((m) => m.date)).toEqual(["2026-09-05"]);
    expect(matches[0]).toMatchObject({
      comments: "sore\n  knee after hills",
      injury: 2,
      soreness: 3,
      fatigue: null,
      sleep_quality: null,
    });

    const knee = matchWellnessComments(
      [
        day("2026-09-01", { comments: "Left KNEE sore" }),
        day("2026-09-05", { comments: "kneecap" }),
      ],
      "knee",
    );
    expect(knee.map((m) => m.date)).toEqual(["2026-09-05", "2026-09-01"]);
  });

  it("maps sleepQuality to sleep_quality", () => {
    const [m] = matchWellnessComments(
      [day("2026-09-01", { comments: "cold", sleepQuality: 4 })],
      "cold",
    );
    expect(m?.sleep_quality).toBe(4);
  });
});

describe("readWellnessComments", () => {
  beforeEach(() => {
    mockedGetWellness.mockReset();
  });

  it("reads a range in 366-day windows, newest first, with a small field list", async () => {
    serve([]);
    const { oldestRead, reason } = await readWellnessComments(
      "key",
      "2026-09-24",
      "2024-01-01",
    );
    const ranges = mockedGetWellness.mock.calls.map(([, r]) => r);
    expect(ranges).toEqual([
      { oldest: "2025-09-24", newest: "2026-09-24" },
      { oldest: "2024-09-23", newest: "2025-09-23" },
      { oldest: "2024-01-01", newest: "2024-09-22" },
    ]);
    expect(mockedGetWellness.mock.calls[0]?.[2]?.fields).toEqual(
      expect.arrayContaining([
        "id",
        "ctl",
        "comments",
        "injury",
        "sleepQuality",
      ]),
    );
    expect(oldestRead).toBe("2024-01-01");
    expect(reason).toBe("range");
  });

  it("stops all history after two empty windows in a row", async () => {
    // Records in the first and third windows; the second is a gap year.
    serve([day("2026-01-01"), day("2024-06-01")]);
    const { rows, oldestRead, reason } = await readWellnessComments(
      "key",
      "2026-09-24",
      null,
    );
    expect(mockedGetWellness).toHaveBeenCalledTimes(5);
    expect(rows.map((r) => r.id)).toEqual(["2026-01-01", "2024-06-01"]);
    expect(reason).toBe("no-records");
    expect(oldestRead).toBe("2021-09-21");
  });

  it("stops all history at 20 windows", async () => {
    mockedGetWellness.mockImplementation(async (_key, range) => [
      day(range.newest),
    ]);
    const { reason, oldestRead } = await readWellnessComments(
      "key",
      "2026-09-24",
      null,
    );
    expect(mockedGetWellness).toHaveBeenCalledTimes(20);
    expect(reason).toBe("cap");
    expect(oldestRead).toBe(addDays("2026-09-24", -(366 * 20 - 1)));
  });
});

describe("formatWellnessCommentSearchText", () => {
  const base: WellnessCommentSearchResponse = {
    query: "knee",
    oldest: "2025-09-24",
    newest: "2026-09-24",
    all_history: false,
    earliest_record: "2025-09-24",
    days_read: 366,
    days_with_comments: 40,
    match_count: 0,
    count: 0,
    truncated: false,
    search_note: null,
    matches: [],
  };

  it("says when nothing matched", () => {
    expect(formatWellnessCommentSearchText(base, 50)).toBe(
      'No wellness comments matching "knee", 2025-09-24 to 2026-09-24 (40 days with comments, 366 days read).',
    );
  });

  it("names the call for the older matches when limit cut the list", () => {
    const text = formatWellnessCommentSearchText(
      {
        ...base,
        match_count: 3,
        count: 1,
        truncated: true,
        matches: [
          {
            date: "2026-09-20",
            comments: "knee niggle",
            soreness: 3,
            fatigue: null,
            stress: null,
            mood: null,
            motivation: null,
            injury: 2,
            sleep_quality: null,
          },
        ],
      },
      1,
    );
    expect(text).toContain("3 matches (40 days with comments, 366 days read)");
    expect(text).toContain("2026-09-20: soreness 3 (High), injury 2 (Niggle)");
    expect(text).toContain("  Comment: knee niggle");
    expect(text).toContain(
      'Showing the newest 1 of 3 matches (limit 1). For the older matches, call search-wellness-comments with query "knee", oldest 2025-09-24 and newest 2026-09-19.',
    );
  });
});

describe("searchWellnessCommentsTool.execute", () => {
  beforeEach(() => {
    mockedGetWellness.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("defaults to the 366 days ending today and returns full comments with scores", async () => {
    const long = `Right knee sore on the stairs. ${"x".repeat(500)}`;
    serve([
      day("2026-09-20", { comments: long, injury: 2, soreness: 3, fatigue: 2 }),
      day("2026-08-01", { comments: "tired" }),
      day("2026-03-01", { comments: "knee better" }),
      day("2025-01-01", { comments: "knee, out of range" }),
    ]);

    const result = await searchWellnessCommentsTool.execute(
      { query: "KNEE" },
      "key",
    );

    expect(result.isError).toBeUndefined();
    expect(mockedGetWellness).toHaveBeenCalledTimes(1);
    expect(mockedGetWellness.mock.calls[0]?.[1]).toEqual({
      oldest: "2025-09-24",
      newest: TODAY,
    });
    const sc = result.structuredContent as WellnessCommentSearchResponse;
    expect(sc).toMatchObject({
      oldest: "2025-09-24",
      newest: TODAY,
      days_read: 3,
      days_with_comments: 3,
      match_count: 2,
      count: 2,
      truncated: false,
      search_note: null,
    });
    expect(sc.matches[0]).toMatchObject({
      date: "2026-09-20",
      comments: long,
      injury: 2,
      soreness: 3,
      fatigue: 2,
    });
    const text = result.content[0]?.text ?? "";
    expect(text).toContain(long);
    expect(text).toContain("injury 2 (Niggle)");
  });

  it("applies limit and reports the full match count", async () => {
    serve(
      ["2026-09-01", "2026-09-02", "2026-09-03"].map((d) =>
        day(d, { comments: "calf" }),
      ),
    );
    const result = await searchWellnessCommentsTool.execute(
      { query: "calf", limit: 2 },
      "key",
    );
    const sc = result.structuredContent as WellnessCommentSearchResponse;
    expect(sc.match_count).toBe(3);
    expect(sc.count).toBe(2);
    expect(sc.truncated).toBe(true);
    expect(sc.matches.map((m) => m.date)).toEqual(["2026-09-03", "2026-09-02"]);
    expect(result.content[0]?.text).toContain("(limit 2)");
  });

  it("searches all history and says where the records start", async () => {
    serve([
      day("2026-09-01", { comments: "knee" }),
      day("2025-05-05", { comments: "first knee note" }),
    ]);
    const result = await searchWellnessCommentsTool.execute(
      { query: "knee", allHistory: true },
      "key",
    );
    const sc = result.structuredContent as WellnessCommentSearchResponse;
    expect(sc.all_history).toBe(true);
    expect(sc.match_count).toBe(2);
    expect(sc.earliest_record).toBe("2025-05-05");
    expect(sc.search_note).toBe(
      `Stopped at ${sc.oldest} after two years in a row with no wellness record; the earliest found is 2025-05-05. For anything older, call again with newest ${addDays(sc.oldest, -1)}.`,
    );
  });

  it("accepts a range longer than 366 days", async () => {
    serve([day("2020-02-02", { comments: "knee" })]);
    const result = await searchWellnessCommentsTool.execute(
      { query: "knee", oldest: "2020-01-01" },
      "key",
    );
    const sc = result.structuredContent as WellnessCommentSearchResponse;
    expect(sc.match_count).toBe(1);
    expect(sc.oldest).toBe("2020-01-01");
  });

  it("refuses allHistory with oldest, a newest after today, and a range past 20 years", async () => {
    const both = await searchWellnessCommentsTool.execute(
      { query: "knee", allHistory: true, oldest: "2020-01-01" },
      "key",
    );
    expect(both.isError).toBe(true);
    expect(both.content[0]?.text).toMatch(/^❌ allHistory cannot be combined/);

    const future = await searchWellnessCommentsTool.execute(
      { query: "knee", newest: "2026-09-25" },
      "key",
    );
    expect(future.isError).toBe(true);
    expect(future.content[0]?.text).toContain("is after today");

    const tooLong = await searchWellnessCommentsTool.execute(
      { query: "knee", oldest: "2000-01-01" },
      "key",
    );
    expect(tooLong.isError).toBe(true);
    expect(tooLong.content[0]?.text).toContain("the max range is 7320 days");
    expect(mockedGetWellness).not.toHaveBeenCalled();
  });

  it("translates an API failure through toolErrorText", async () => {
    mockedGetWellness.mockRejectedValueOnce(
      handledRateLimit("getWellness for 2025-09-24 to 2026-09-24"),
    );
    const result = await searchWellnessCommentsTool.execute(
      { query: "knee" },
      "key",
    );
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(/^❌/);
  });
});

describe("searchWellnessCommentsTool.execute with episodes", () => {
  const mockedListActivities = vi.mocked(listActivities);
  const run = (id: string, date: string, extra: object = {}) =>
    ({
      id,
      type: "Run",
      name: "Easy",
      start_date_local: `${date}T07:00:00`,
      distance: 10_000,
      ...extra,
    }) as IntervalsActivity;
  const search = (args: object = {}) =>
    searchWellnessCommentsTool.execute(
      { query: "Knee", episodes: true, ...args },
      "key",
    );

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(`${TODAY}T12:00:00Z`) });
    mockedGetWellness.mockReset();
    mockedListActivities.mockReset().mockResolvedValue([]);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads no activities without it", async () => {
    serve([day("2026-09-01", { comments: "knee" })]);
    const result = await search({ episodes: false });
    expect(mockedListActivities).not.toHaveBeenCalled();
    expect(result.structuredContent).not.toHaveProperty("episodes");
  });

  it("joins comments and run descriptions, but not activity names", async () => {
    serve([day("2026-09-10", { comments: "knee sore", injury: 2 })]);
    mockedListActivities.mockResolvedValue([
      run("i1", "2026-09-12", { description: "Knee fine again" }),
      run("i2", "2026-09-15", { name: "Knee drive drills" }),
      run("i3", "2026-09-16", { type: "Ride", description: "knee" }),
      // Before the range: only training for the window before a start.
      run("i4", "2025-09-20", { description: "knee" }),
    ]);
    const result = await search();
    expect(mockedListActivities).toHaveBeenCalledTimes(1);
    expect(mockedListActivities.mock.calls[0]?.[1]).toEqual({
      oldest: addDays("2025-09-24", -42),
      newest: TODAY,
    });
    const data = result.structuredContent;
    expect(data).toMatchObject({ match_count: 1, count: 0, matches: [] });
    expect(data?.episodes?.episodes[0]?.mentions).toEqual([
      expect.objectContaining({ activity_id: "i1", text: "Knee fine again" }),
      expect.objectContaining({ date: "2026-09-10", injury: 2 }),
    ]);
    expect(result.content[0]?.text).toContain(
      "(1 days with comments, 1 days read)",
    );
  });

  it("takes the day's scores for a run description", async () => {
    serve([day("2026-09-12", { injury: 3 })]);
    mockedListActivities.mockResolvedValue([
      run("i1", "2026-09-12", { description: "knee sore" }),
    ]);
    const [e] = (await search()).structuredContent?.episodes?.episodes ?? [];
    expect(e?.worst_injury).toBe(3);
  });

  it("says that Strava descriptions were not read, also with no mention", async () => {
    serve([]);
    mockedListActivities.mockResolvedValue([
      run("i1", "2026-09-12", { source: "STRAVA" }),
    ]);
    expect((await search()).content[0]?.text).toContain(
      "Activities synced from Strava that could not be read: 1.",
    );
  });

  it("keeps the words around the match in a long comment", async () => {
    const pad = "Easy day with nothing to note. ".repeat(40);
    serve([day("2026-09-10", { comments: `${pad}Knee has gone. ${pad}` })]);
    const text = (await search()).structuredContent?.episodes?.episodes[0]
      ?.mentions[0]?.text;
    expect(text).toContain("Knee has gone.");
    expect(text?.length).toBeLessThan(620);
  });

  it("says so when nothing mentions it", async () => {
    serve([day("2026-09-10", { comments: "fine" })]);
    const result = await search();
    expect(result.structuredContent?.episodes?.episode_count).toBe(0);
    expect(result.content[0]?.text).toContain(
      'No mention of "Knee" in wellness comments and run descriptions',
    );
  });
});
