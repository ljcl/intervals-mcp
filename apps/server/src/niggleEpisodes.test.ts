import { describe, expect, it } from "vitest";
import { type IntervalsActivity } from "./intervalsClient";
import {
  buildNiggleEpisodes,
  formatNiggleEpisodes,
  limitMentions,
  type NiggleMention,
} from "./niggleEpisodes";
import { addDays } from "./utils/localDate";

const RANGE = { oldest: "2026-01-01", newest: "2026-09-24" };

const mention = (
  date: string,
  extra: Partial<NiggleMention> = {},
): NiggleMention => ({
  date,
  source: "wellness_comment",
  text: "calf tight",
  activity_id: null,
  injury: null,
  soreness: null,
  ...extra,
});

const activity = (
  date: string,
  extra: Partial<IntervalsActivity> = {},
): IntervalsActivity =>
  ({
    id: `i${date}`,
    type: "Run",
    start_date_local: `${date}T07:00:00`,
    distance: 10_000,
    moving_time: 3000,
    total_elevation_gain: 50,
    ...extra,
  }) as IntervalsActivity;

const build = (
  mentions: NiggleMention[],
  activities: IntervalsActivity[] = [],
) => buildNiggleEpisodes(mentions, activities, RANGE);

describe("episodes", () => {
  it("ends one after 14 days with no mention, not 13", () => {
    const start = "2026-05-01";
    // 13 days between, then 14.
    expect(
      build([mention(start), mention(addDays(start, 14))]).episode_count,
    ).toBe(1);
    expect(
      build([mention(start), mention(addDays(start, 15))]).episode_count,
    ).toBe(2);
  });

  it("gives the first, last and worst, and counts a day once", () => {
    const r = build([
      mention("2026-05-01", { injury: 2 }),
      mention("2026-05-03", { injury: 3 }),
      mention("2026-05-03", { source: "run_description", activity_id: "i9" }),
      mention("2026-05-08", { injury: 1, text: "calf fine now" }),
    ]);
    expect(r.episodes).toHaveLength(1);
    expect(r.episodes[0]).toMatchObject({
      first_mention: "2026-05-01",
      last_mention: "2026-05-08",
      days_mentioned: 3,
      worst_injury: 3,
      may_start_earlier: false,
    });
    const text = formatNiggleEpisodes(r, RANGE.newest);
    expect(text).toContain("2026-05-08 (wellness, injury 1): calf fine now");
    expect(text).toContain("2026-05-03 (run i9): calf tight");
    expect(text).toContain("One episode shows no pattern.");
    expect(text).toContain("not a cause");
  });

  it("gives no worst injury when no mention has a score", () => {
    const r = build([mention("2026-05-01")]);
    expect(r.episodes[0]?.worst_injury).toBeNull();
    expect(formatNiggleEpisodes(r, RANGE.newest)).toContain(
      "no injury score logged",
    );
  });

  it("keeps the newest 5 and says how many it left out", () => {
    const r = build(
      Array.from({ length: 7 }, (_, i) =>
        mention(addDays("2026-02-01", i * 20)),
      ),
    );
    expect(r).toMatchObject({ episode_count: 7, episodes_left_out: 2 });
    expect(r.episodes.map((e) => e.first_mention)).toEqual(
      [6, 5, 4, 3, 2].map((i) => addDays("2026-02-01", i * 20)),
    );
    expect(formatNiggleEpisodes(r, RANGE.newest)).toContain(
      "2 older episodes are left out",
    );
    expect(formatNiggleEpisodes(r, RANGE.newest)).not.toContain("no pattern");
  });

  it("flags a start too near the first day searched", () => {
    expect(build([mention("2026-01-10")]).episodes[0]?.may_start_earlier).toBe(
      true,
    );
    expect(build([mention("2026-01-15")]).episodes[0]?.may_start_earlier).toBe(
      false,
    );
  });

  it("is empty with no mention", () => {
    const r = build([], [activity("2026-05-01")]);
    expect(r).toMatchObject({ episode_count: 0, since_last_mention: null });
  });
});

describe("training before a start", () => {
  const start = "2026-05-29";

  it("sums the 14 days before and averages the 4 weeks before those", () => {
    const r = build(
      [mention(start)],
      [
        activity(start, { distance: 99_000 }), // the start day itself: out
        activity("2026-05-28", { distance: 20_000 }),
        activity("2026-05-15"), // first day of the 14
        activity("2026-05-16", {
          type: "WeightTraining",
          distance: null,
        }),
        activity("2026-05-17", {
          interval_summary: ["1x 15m0s 130bpm", "6x 2m0s 175bpm"],
        }),
        activity("2026-05-14", { distance: 6_000 }), // last day of the 4 weeks
        activity("2026-04-17", { distance: 12_000 }), // first day of them
        activity("2026-04-16", { distance: 88_000 }), // out
      ],
    );
    expect(r.episodes[0]?.before).toEqual({
      oldest: "2026-05-15",
      newest: "2026-05-28",
      run_km: 40,
      run_days: 3,
      longest_run_km: 20,
      climb_m: 150,
      rep_sessions: 1,
      strength_sessions: 1,
      gear_first_used: [],
    });
    expect(r.episodes[0]?.earlier_average).toEqual({
      oldest: "2026-04-17",
      newest: "2026-05-14",
      run_km: 9,
      run_days: 1,
      longest_run_km: 9,
      climb_m: 50,
      rep_sessions: 0,
      strength_sessions: 0,
    });
  });

  it("names gear with no earlier use in the activities read", () => {
    const gear = (id: string) => ({ gear: { id } });
    const r = build(
      [mention(start)],
      [
        activity("2026-05-20", gear("new")),
        activity("2026-05-21", gear("old")),
        activity("2026-02-01", gear("old")),
        activity("2026-06-10", gear("later")),
      ],
    );
    expect(r.episodes[0]?.before.gear_first_used).toEqual(["new"]);
    expect(formatNiggleEpisodes(r, RANGE.newest)).toContain(
      "(activities read from 2025-11-20): new",
    );
  });

  it("counts days and km since the last mention, and Strava stubs apart", () => {
    const r = build(
      [mention("2026-09-14")],
      [
        activity("2026-09-14"),
        activity("2026-09-20"),
        activity("2026-09-22", { type: "Ride" }),
        activity("2026-09-21", { source: "STRAVA" }),
      ],
    );
    expect(r.since_last_mention).toEqual({ days: 10, run_km: 10 });
    expect(r.strava_unchecked).toBe(1);
    expect(formatNiggleEpisodes(r, RANGE.newest)).toContain(
      "does not show that it has healed",
    );
    expect(formatNiggleEpisodes(r, "2026-09-24")).toContain(
      "From the last mention to 2026-09-24: 10 days",
    );
  });
});

describe("limitMentions", () => {
  const r = build(
    Array.from({ length: 6 }, (_, i) => mention(addDays("2026-05-01", i))),
  );

  it("keeps the newest and the first", () => {
    const [e] = limitMentions(r, 3).episodes;
    expect(e?.mentions.map((m) => m.date)).toEqual([
      "2026-05-06",
      "2026-05-05",
      "2026-05-01",
    ]);
    expect(e?.mentions_left_out).toBe(3);
    expect(formatNiggleEpisodes(limitMentions(r, 1), RANGE.newest)).toContain(
      "4 more mentions",
    );
  });

  it("changes nothing when they fit", () => {
    expect(limitMentions(r, 6)).toEqual(r);
  });

  it("leaves out the second oldest when there is one too many", () => {
    const [e] = limitMentions(r, 5).episodes;
    expect(e?.mentions.map((m) => m.date)).toEqual([
      "2026-05-06",
      "2026-05-05",
      "2026-05-04",
      "2026-05-03",
      "2026-05-01",
    ]);
    expect(e?.mentions_left_out).toBe(1);
  });
});
