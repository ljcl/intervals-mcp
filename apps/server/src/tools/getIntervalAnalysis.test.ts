/**
 * Handler tests for get-interval-analysis: dispatch-level, with
 * intervalsClient mocked. Classification and reconstruction math is covered
 * in intervalAnalysis.test.ts; these pin the fetch wiring (streams +
 * icu_intervals), cadence doubling, degradation paths, and text shape, using
 * the intervals.icu multi-lap fixtures.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  handledNotFound,
  handledRateLimit,
  withCorrectedAltitude,
} from "../__fixtures__";
import activitiesSimilar from "../__fixtures__/intervals/activities-similar.json";
import activityMultilap from "../__fixtures__/intervals/activity-multilap.json";
import activityMultilapIntervals from "../__fixtures__/intervals/activity-multilap-intervals.json";
import activityRepeats from "../__fixtures__/intervals/activity-repeats.json";
import intervalSearchRows from "../__fixtures__/intervals/interval-search.json";
import streamsMultilap from "../__fixtures__/intervals/streams-multilap.json";
import { CallCancelledError } from "../callScope";
import { formatSigned } from "../formatters";
import { SEARCH_LIMIT } from "../intervalSimilarity";
import {
  getActivitiesByIds,
  getActivity,
  getActivityStreams,
  type IntervalsActivity,
  type IntervalsInterval,
  type IntervalsStream,
  listPlannedWorkouts,
  searchActivitiesByIntervals,
} from "../intervalsClient";
import { getIntervalAnalysisTool } from "./getIntervalAnalysis";
import {
  IntervalAnalysisOutputSchema,
  type SimilarSessionsOutput,
} from "./outputs";

vi.mock("../intervalsClient", async () => {
  const actual =
    await vi.importActual<typeof import("../intervalsClient")>(
      "../intervalsClient",
    );
  return {
    ...actual,
    getActivity: vi.fn(),
    getActivityStreams: vi.fn(),
    searchActivitiesByIntervals: vi.fn(),
    getActivitiesByIds: vi.fn(),
    listPlannedWorkouts: vi.fn(),
  };
});

const mockedGetActivity = vi.mocked(getActivity);
const mockedGetActivityStreams = vi.mocked(getActivityStreams);
const mockedSearch = vi.mocked(searchActivitiesByIntervals);
const mockedGetActivitiesByIds = vi.mocked(getActivitiesByIds);
const mockedEvents = vi.mocked(listPlannedWorkouts);

/** The full activity object (type, name, start_date_local) for the multi-lap run. */
const multilapActivity = activityMultilap as unknown as IntervalsActivity;
/** The same run's real icu_intervals (12 WORK, 6 RECOVERY; see intervalAnalysis.test.ts note below). */
const multilapIntervals = (
  activityMultilapIntervals as { icu_intervals: IntervalsInterval[] }
).icu_intervals;
/** Real streams for the run's first ~11 minutes, capped at 600 samples; carries one genuine 74 s auto-pause gap. */
const multilapStreams = streamsMultilap as unknown as IntervalsStream[];

beforeEach(() => {
  mockedGetActivity.mockReset();
  mockedGetActivityStreams.mockReset();
  mockedSearch.mockReset();
  mockedGetActivitiesByIds.mockReset();
  mockedEvents.mockReset();
});

/**
 * Builds 1 Hz streams shaped by the real fixture's WORK/RECOVERY sequence
 * (type, moving_time, average_heartrate), but with synthetic pace: the real
 * per-interval average_speed values are too close together (the run is a
 * continuous ~57 min effort auto-lapped into 18 pieces, not true hard/easy
 * intervals; confirmed by probing computeIntervalAnalysis directly against
 * the unmodified fixture, which finds 0 reps) to ever read as "fast" without
 * an easy baseline to stand out from. A short easy warm-up/cool-down (absent
 * from the fixture, which starts mid-effort) supplies that baseline, exactly
 * as intervalAnalysis.test.ts's own synthetic "repeats session" does. The
 * four RECOVERY intervals lasting >= 10 s (the MIN_REST_SECONDS floor)
 * become genuine stops; the two under 10 s are omitted (they would be
 * ignored as GPS blips anyway). Sized to the intervals, per the brief.
 */
function buildMultilapDerivedStreams(): IntervalsStream[] {
  const time: number[] = [];
  const distance: number[] = [];
  const heartrate: number[] = [];
  const velocity_smooth: number[] = [];
  let t = 0;
  let d = 0;
  const push = (seconds: number, speedMs: number, hr: number) => {
    for (let s = 0; s < seconds; s++) {
      t += 1;
      d += speedMs;
      time.push(t);
      distance.push(d);
      heartrate.push(hr);
      velocity_smooth.push(speedMs);
    }
  };

  push(600, 2.0, 150); // easy warm-up
  push(30, 0, 145); // stop before the reps start
  let workIndex = 0;
  for (const interval of multilapIntervals) {
    const duration = Math.round(interval.moving_time ?? 0);
    if (interval.type === "WORK") {
      const speed = 4.3 - workIndex * 0.015; // gentle fade across reps
      push(duration, speed, interval.average_heartrate ?? 150);
      workIndex++;
    } else if (duration >= 10) {
      push(duration, 0, interval.average_heartrate ?? 150);
    }
  }
  push(30, 0, 150); // stop after the reps end
  push(600, 2.0, 145); // easy cool-down

  return [
    { type: "time", data: time },
    { type: "distance", data: distance },
    { type: "heartrate", data: heartrate },
    { type: "velocity_smooth", data: velocity_smooth },
  ] as unknown as IntervalsStream[];
}

describe("get-interval-analysis", () => {
  it("reconstructs the multi-lap fixture's WORK/RECOVERY structure with fade and pace strings", async () => {
    mockedGetActivity.mockResolvedValue({
      ...multilapActivity,
      icu_intervals: multilapIntervals,
    } as IntervalsActivity);
    mockedGetActivityStreams.mockResolvedValue(buildMultilapDerivedStreams());

    const result = await getIntervalAnalysisTool.execute(
      { id: "i189757183", findSimilar: false },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("Verdict: interval session");
    expect(text).toContain("Fade: rep");
    expect(text).toMatch(/\d+:\d{2} \/km/);
    expect(text).toContain("Rests:");

    const structured = result.structuredContent as {
      is_intervals: boolean;
      source: string;
      confidence: string;
      reps: Array<{ pace_min_per_km: string | null }>;
      rests: Array<{ kind: string; duration_s: number }>;
      fade: { pace_drift_pct: number; summary: string } | null;
    };
    expect(structured.is_intervals).toBe(true);
    expect(structured.source).toBe("streams");
    // The fixture's four >= 10 s RECOVERY intervals (75, 36, 54, 37 s) each
    // become a "recovery"-classified rest: the WORK/RECOVERY consistency
    // the acceptance criterion asks for.
    const recoveryDurations = structured.rests
      .filter((r) => r.kind === "recovery")
      .map((r) => r.duration_s);
    expect(recoveryDurations).toEqual(expect.arrayContaining([75, 36, 54, 37]));
    expect(structured.reps.some((r) => r.pace_min_per_km != null)).toBe(true);
    expect(structured.fade).not.toBeNull();
    expect(structured.fade!.summary).toContain("slower");
    expect(IntervalAnalysisOutputSchema.safeParse(structured).success).toBe(
      true,
    );
  });

  it("finds a rest at a genuine auto-pause gap via the derived moving stream, with meaningful confidence", async () => {
    // The real capped fixture (first ~11 min) carries one genuine 74 s
    // recording gap with velocity_smooth null throughout; the derived
    // moving stream (intervalsStreams.ts) must catch it from the time gap
    // alone.
    mockedGetActivity.mockResolvedValue(multilapActivity);
    mockedGetActivityStreams.mockResolvedValue(multilapStreams);

    const result = await getIntervalAnalysisTool.execute(
      { id: "i189757183", findSimilar: false },
      "test-key",
    );

    expect(result.isError).toBeUndefined();
    const structured = result.structuredContent as {
      confidence: string;
      warnings: string[];
      rests: Array<{ duration_s: number; kind: string }>;
      hr_signal: {
        max_hr: number;
        max_hr_source: string;
        assessment: string;
      } | null;
    };
    expect(structured.rests.some((r) => r.duration_s >= 70)).toBe(true);
    expect(structured.rests.map((r) => r.kind)).toEqual(["other_stop"]);
    // Derived moving found the stop, so this is not the "no moving stream"
    // low-confidence path. With no reps, the unclassified stop leaves the
    // verdict at high; so does the HR signal, now measured against the
    // athlete's 190 bpm max rather than this stretch's own 170 bpm peak
    // (which put 72% of it "near max" and downgraded the verdict, #47).
    expect(structured.confidence).toBe("high");
    expect(structured.hr_signal!.max_hr).toBe(190);
    expect(structured.hr_signal!.max_hr_source).toBe("athlete_max_hr");
    expect(structured.hr_signal!.assessment).not.toContain("hard workout");
    expect(structured.warnings).toEqual([]);
  });

  it("reads the real multi-lap laps, sliver laps and all, as one continuous effort", async () => {
    // The fixture's icu_intervals end with a 26 m / 12 s lap and a 4 s lap
    // with no distance. Those no longer switch the lap path off (#47); the
    // laps are then judged on their own and hold no fast reps.
    mockedGetActivity.mockResolvedValue({
      ...multilapActivity,
      icu_intervals: multilapIntervals,
    } as IntervalsActivity);
    mockedGetActivityStreams.mockResolvedValue(multilapStreams);

    const result = await getIntervalAnalysisTool.execute(
      { id: "i189757183", findSimilar: false },
      "test-key",
    );

    const structured = result.structuredContent as {
      is_intervals: boolean;
      source: string;
      reps: unknown[];
    };
    expect(structured.is_intervals).toBe(false);
    expect(structured.source).toBe("none");
    expect(structured.reps).toEqual([]);
  });

  it("falls back to the run's own peak with a warning when the activity has no max HR", async () => {
    mockedGetActivity.mockResolvedValue({
      ...multilapActivity,
      athlete_max_hr: null,
      icu_hr_zones: null,
    } as IntervalsActivity);
    mockedGetActivityStreams.mockResolvedValue(multilapStreams);

    const result = await getIntervalAnalysisTool.execute(
      { id: "i189757183", findSimilar: false },
      "test-key",
    );

    const structured = result.structuredContent as {
      confidence: string;
      warnings: string[];
      hr_signal: { max_hr_source: string } | null;
    };
    expect(structured.hr_signal!.max_hr_source).toBe("activity_peak");
    expect(structured.confidence).toBe("high");
    expect(structured.warnings.join(" ")).toContain("no athlete max HR");
    expect(result.content[0]?.text).toContain("this run's own peak");
    expect(IntervalAnalysisOutputSchema.safeParse(structured).success).toBe(
      true,
    );
  });

  it("requests the intervals.icu stream types and fetches icu_intervals via getActivity", async () => {
    mockedGetActivity.mockResolvedValue(multilapActivity);
    mockedGetActivityStreams.mockResolvedValue(multilapStreams);

    await getIntervalAnalysisTool.execute(
      { id: "i189757183", findSimilar: false },
      "test-key",
    );

    expect(mockedGetActivity).toHaveBeenCalledWith("test-key", "i189757183");
    const requestedTypes = mockedGetActivityStreams.mock.calls[0]![2];
    for (const type of [
      "time",
      "distance",
      "heartrate",
      "velocity_smooth",
      "cadence",
      "watts",
    ]) {
      expect(requestedTypes).toContain(type);
    }
  });

  it("prefers clean structured intervals.icu laps for a jog-recovery session", async () => {
    const lap = (
      distance: number,
      moving_time: number,
      average_heartrate: number,
      average_cadence: number,
    ): IntervalsInterval => ({
      type: "WORK",
      distance,
      moving_time,
      average_speed: distance / moving_time,
      average_heartrate,
      average_cadence,
    });

    mockedGetActivity.mockResolvedValue({
      ...multilapActivity,
      icu_intervals: [
        lap(2000, 700, 138, 82),
        lap(800, 190, 170, 92),
        lap(400, 190, 148, 84),
        lap(800, 192, 174, 92),
        lap(400, 190, 150, 84),
        lap(800, 191, 176, 92),
        lap(1500, 520, 142, 82),
      ],
    } as IntervalsActivity);
    // Continuous easy movement: the stream path sees nothing on its own.
    const time: number[] = [];
    const heartrate: number[] = [];
    const distance: number[] = [];
    for (let s = 0; s < 2400; s++) {
      time.push(s);
      distance.push(s * 3.0);
      heartrate.push(150);
    }
    mockedGetActivityStreams.mockResolvedValue([
      { type: "time", data: time },
      { type: "distance", data: distance },
      { type: "heartrate", data: heartrate },
    ] as unknown as IntervalsStream[]);

    const result = await getIntervalAnalysisTool.execute(
      { id: "i189757183", findSimilar: false },
      "test-key",
    );

    expect(result.structuredContent?.reasoning).toContain("2 jog recoveries");
    const structured = result.structuredContent as {
      source: string;
      reps: Array<{ avg_cadence: number | null }>;
    };
    expect(structured.source).toBe("laps");
    expect(structured.reps).toHaveLength(3);
    // Run cadence is doubled to spm for display.
    expect(structured.reps[0]!.avg_cadence).toBe(184);
    expect(result.content[0]?.text).toContain("clean structured laps");
  });

  it("paces a swim's reps per 100 m and a ride's in km/h, never per km (#300)", async () => {
    const lap = (distance: number, moving_time: number): IntervalsInterval => ({
      type: "WORK",
      distance,
      moving_time,
      average_speed: distance / moving_time,
      average_heartrate: 140,
    });
    // 3 × 200 m in 3:20 with 100 m easy between, inside a warm-up and cool-down.
    const icu_intervals = [
      lap(400, 480),
      lap(200, 200),
      lap(100, 150),
      lap(200, 200),
      lap(100, 150),
      lap(200, 200),
      lap(200, 240),
    ];
    const time: number[] = [];
    const distance: number[] = [];
    const heartrate: number[] = [];
    for (let s = 0; s < 1600; s++) {
      time.push(s);
      distance.push(s);
      heartrate.push(140);
    }
    mockedGetActivityStreams.mockResolvedValue([
      { type: "time", data: time },
      { type: "distance", data: distance },
      { type: "heartrate", data: heartrate },
    ] as unknown as IntervalsStream[]);

    mockedGetActivity.mockResolvedValue({
      ...multilapActivity,
      type: "Swim",
      icu_intervals,
    } as IntervalsActivity);
    const swim = await getIntervalAnalysisTool.execute(
      { id: "i189757183", findSimilar: false },
      "test-key",
    );
    const swimReps = (
      swim.structuredContent as {
        reps: Array<{
          pace_min_per_km: string | null;
          pace_min_per_100m: string | null;
          speed_kmh: number | null;
        }>;
      }
    ).reps;
    expect(swimReps).toHaveLength(3);
    expect(swimReps[0]).toMatchObject({
      pace_min_per_km: null,
      pace_min_per_100m: "1:40",
      speed_kmh: null,
    });
    const swimText = swim.content[0]?.text ?? "";
    expect(swimText).toContain("200 m in 3:20, 1:40 /100m");
    expect(swimText).not.toContain("/km");

    mockedGetActivity.mockResolvedValue({
      ...multilapActivity,
      type: "Ride",
      icu_intervals: icu_intervals.map((l) => ({
        ...l,
        distance: (l.distance ?? 0) * 10,
        average_speed: (l.average_speed ?? 0) * 10,
      })),
    } as IntervalsActivity);
    const ride = await getIntervalAnalysisTool.execute(
      { id: "i189757183", findSimilar: false },
      "test-key",
    );
    const rideRep = (
      ride.structuredContent as {
        reps: Array<{
          pace_min_per_km: string | null;
          speed_kmh: number | null;
        }>;
      }
    ).reps[0];
    expect(rideRep).toMatchObject({ pace_min_per_km: null, speed_kmh: 36 });
    expect(ride.content[0]?.text).toContain("2000 m in 3:20, 36 km/h");
  });

  it("errors cleanly for an activity with no recorded streams", async () => {
    mockedGetActivity.mockResolvedValue({
      ...multilapActivity,
      name: "Manual Entry",
    } as IntervalsActivity);
    mockedGetActivityStreams.mockResolvedValue([]);

    const result = await getIntervalAnalysisTool.execute(
      { id: "i189757183", findSimilar: false },
      "test-key",
    );

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("Manual Entry");
    expect(text).toContain("No data streams");
  });

  it("reports an exhausted rate limit instead of claiming there are no streams", async () => {
    mockedGetActivity.mockResolvedValue(multilapActivity);
    mockedGetActivityStreams.mockRejectedValue(
      handledRateLimit("getActivityStreams for ID i189757183"),
    );

    const result = await getIntervalAnalysisTool.execute(
      { id: "i189757183", findSimilar: false },
      "test-key",
    );

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("Rate limit");
    expect(text).not.toContain("No data streams");
  });

  it("returns not-found text when the activity does not exist", async () => {
    mockedGetActivity.mockRejectedValue(
      handledNotFound("getActivity for ID i999"),
    );

    const result = await getIntervalAnalysisTool.execute(
      { id: "i999", findSimilar: false },
      "test-key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("not found");
  });
});

describe("get-interval-analysis findSimilar (#84)", () => {
  /** A 5 x 1 km session with walk-jog recoveries and device laps. */
  const repeats = activityRepeats as unknown as IntervalsActivity;
  /** Interval-search rows, newest first: 3 later runs, this one, 8 earlier runs, a swim. */
  const searchRows = intervalSearchRows as unknown as IntervalsActivity[];
  /** The bulk read of the 8 earlier runs, oldest first, as intervals.icu sends them. */
  const bulkRows = activitiesSimilar as unknown as IntervalsActivity[];
  /** The 8 earlier runs in the search rows, newest first. */
  const EARLIER_IDS = [
    "i189757863",
    "i189757872",
    "i189757902",
    "i189758125",
    "i189758159",
    "i189758205",
    "i107333750",
    "i106852109",
  ];
  /** The 5 that have the same reps: 2 show no clean reps, 1 has mixed reps. */
  const MATCH_IDS = [
    "i189757872",
    "i189757902",
    "i189758159",
    "i107333750",
    "i106852109",
  ];

  /** The source session; its streams only need time and distance. */
  function givenSource(activity: IntervalsActivity = repeats) {
    mockedGetActivity.mockResolvedValue(activity);
    mockedGetActivityStreams.mockResolvedValue(multilapStreams);
  }

  async function run(activityId = repeats.id) {
    const result = await getIntervalAnalysisTool.execute(
      { id: activityId, findSimilar: true },
      "test-key",
    );
    const structured = result.structuredContent as
      | { similar: SimilarSessionsOutput }
      | undefined;
    return {
      result,
      text: result.content[0]?.text ?? "",
      similar: structured!.similar,
    };
  }

  it("makes no extra request without findSimilar", async () => {
    givenSource();
    const result = await getIntervalAnalysisTool.execute(
      { id: repeats.id, findSimilar: false },
      "test-key",
    );
    expect(mockedSearch).not.toHaveBeenCalled();
    expect(mockedGetActivitiesByIds).not.toHaveBeenCalled();
    expect(result.structuredContent).not.toHaveProperty("similar");
    expect(result.content[0]?.text).not.toContain("Similar");
  });

  it("finds the earlier sessions with the same reps, newest first", async () => {
    givenSource();
    mockedSearch.mockResolvedValue(searchRows);
    mockedGetActivitiesByIds.mockResolvedValue(bulkRows);

    const { result, text, similar } = await run();

    expect(result.isError).toBeUndefined();
    expect(mockedSearch).toHaveBeenCalledTimes(1);
    expect(mockedSearch).toHaveBeenCalledWith(
      "test-key",
      expect.objectContaining({
        minSecs: 225,
        maxSecs: 309,
        minIntensity: 92,
        maxIntensity: 107,
        minReps: 3,
        maxReps: 7,
        limit: 100,
      }),
    );
    expect(mockedGetActivitiesByIds).toHaveBeenCalledTimes(1);
    expect(mockedGetActivitiesByIds).toHaveBeenCalledWith(
      "test-key",
      EARLIER_IDS,
      { intervals: true },
    );

    expect(similar.status).toBe("found");
    expect(similar.reason).toBeNull();
    expect(similar.candidates).toBe(8);
    expect(similar.checked).toBe(8);
    expect(similar.skipped).toEqual({ no_clean_reps: 2, different_reps: 1 });
    expect(similar.sessions.map((s) => s.activity_id)).toEqual(MATCH_IDS);
    expect(similar.this_session).toMatchObject({
      rep_count: 5,
      rep_time_s: 267,
      rep_distance_m: 1005,
      pace_sec_per_km: 266,
      pace_min_per_km: "4:26",
      avg_hr: 174,
      intensity_pct: 100,
    });
    expect(similar.search).toEqual({
      rep_time_min_s: 225,
      rep_time_max_s: 309,
      intensity_min_pct: 92,
      intensity_max_pct: 107,
      rep_count_min: 3,
      rep_count_max: 7,
    });
    expect(similar.sessions[0]).toMatchObject({
      name: "Run 3",
      date: "2026-04-28T18:00:27",
      type: "Run",
      rep_count: 4,
      rep_distance_m: 1004,
      pace_min_per_km: "4:55",
      avg_hr: 165,
      pace_delta_sec_per_km: 29,
      hr_delta_bpm: -9,
      pace_drift_pct: -5,
    });
    expect(
      IntervalAnalysisOutputSchema.safeParse(result.structuredContent).success,
    ).toBe(true);

    // The main analysis: the cool-down lap is no longer a sixth rep.
    const structured = result.structuredContent as {
      reps: Array<{ intensity_pct: number | null }>;
      reasoning: string;
    };
    expect(structured.reps).toHaveLength(5);
    expect(structured.reps.every((rep) => rep.intensity_pct != null)).toBe(
      true,
    );
    expect(structured.reasoning).toContain(
      "1 slow lap at the edge (warm-up, cool-down or a much slower last rep) not counted in a rep",
    );

    expect(text).toContain(
      "Similar earlier sessions (typical rep: 1005 m in 4:27, 5 reps):",
    );
    expect(text).toContain(
      "  This session 2026-05-14: 5 × 1005 m at 4:26 /km, 174 bpm, even pace",
    );
    expect(text).toContain(
      `  2026-04-28 Run 3 (i189757872): 4 × 1004 m at 4:55 /km (${formatSigned(29)} s/km), 165 bpm (${formatSigned(-9)}), last rep 5% faster`,
    );
    expect(text).toContain(
      `  2025-11-17 Run 8 (i107333750): 3 × 1004 m at 4:33 /km (${formatSigned(7)} s/km), 174 bpm (${formatSigned(0)}), last rep 7.9% faster`,
    );
    expect(text).toContain(
      "  Checked 8 of 8 earlier sessions that intervals.icu found (reps of 225-309 s at 92-107% intensity, 3-7 reps): 5 match, 2 show no clean reps in their laps, 1 has different reps.",
    );
    expect(text).not.toContain("not checked");
    // After the HR signal line and a blank line, before any warning.
    expect(text).toMatch(/\nHR signal: [^\n]+\n\nSimilar earlier sessions \(/);
  });

  it("stops at 5 matches and says how many candidates were not checked", async () => {
    // Copies of the 5 matches, newer than every other candidate but older
    // than the source.
    const copies = MATCH_IDS.map((matchId, i) => ({
      ...bulkRows.find((row) => row.id === matchId)!,
      id: `i900000000${i + 1}`,
      start_date_local: `2026-05-12T${14 - i}:00:00`,
    }));
    givenSource();
    mockedSearch.mockResolvedValue([
      ...searchRows.slice(0, 4),
      ...copies,
      ...searchRows.slice(4),
    ]);
    mockedGetActivitiesByIds.mockResolvedValue([...bulkRows, ...copies]);

    const { text, similar } = await run();

    expect(mockedGetActivitiesByIds.mock.calls[0]![1]).toHaveLength(13);
    expect(similar.candidates).toBe(13);
    expect(similar.checked).toBe(5);
    expect(similar.sessions.map((s) => s.activity_id)).toEqual(
      copies.map((copy) => copy.id),
    );
    expect(text).toMatch(
      /: 5 match, 0 show no clean reps in their laps, 0 have different reps\. 8 candidates were not checked\.$/m,
    );
  });

  it("reads at most 20 candidates, newest first", async () => {
    // 25 earlier runs with no laps: none matches, and only 20 are read.
    const many = Array.from({ length: 25 }, (_, i) => ({
      ...bulkRows[0]!,
      id: `i80000000${String(i).padStart(2, "0")}`,
      start_date_local: `2026-03-${String(28 - i).padStart(2, "0")}T07:00:00`,
      icu_intervals: [],
    }));
    givenSource();
    mockedSearch.mockResolvedValue(many);
    mockedGetActivitiesByIds.mockResolvedValue(many.slice(0, 20));

    const { similar } = await run();

    expect(mockedGetActivitiesByIds.mock.calls[0]![1]).toEqual(
      many.slice(0, 20).map((row) => row.id),
    );
    expect(similar.candidates).toBe(25);
    expect(similar.checked).toBe(20);
    expect(similar.status).toBe("none_found");
    expect(similar.reason).toContain(
      "5 older candidates were not checked, so 25 were found in all.",
    );
  });

  it("says so when a full search page held no earlier session", async () => {
    const later = Array.from({ length: SEARCH_LIMIT }, (_, i) => ({
      ...searchRows[0]!,
      id: `i70000${String(i).padStart(4, "0")}`,
      start_date_local: "2027-01-01T07:00:00",
    }));
    givenSource();
    mockedSearch.mockResolvedValue(later);

    const { similar } = await run();

    expect(similar.status).toBe("none_found");
    expect(similar.reason).toContain("older sessions were not searched");
    expect(similar.reason).not.toContain("found no earlier session");
  });

  it("searches any intensity for a session whose reps come from the streams", async () => {
    // 5 efforts of 240 s at 4 m/s, each followed by a 90 s standing rest, and
    // no laps: the reps come from the streams.
    const time: number[] = [];
    const distance: number[] = [];
    const heartrate: number[] = [];
    const velocity: number[] = [];
    let t = 0;
    let d = 0;
    const tick = (speed: number, hr: number) => {
      time.push(t++);
      distance.push(d);
      heartrate.push(hr);
      velocity.push(speed);
      d += speed;
    };
    for (let s = 0; s < 600; s++) tick(2.5, 130);
    for (let rep = 0; rep < 5; rep++) {
      for (let s = 0; s < 240; s++) tick(4, 172);
      for (let s = 0; s < 90; s++) tick(0, 140);
    }
    mockedGetActivity.mockResolvedValue({ ...repeats, icu_intervals: [] });
    mockedGetActivityStreams.mockResolvedValue([
      { type: "time", data: time },
      { type: "distance", data: distance },
      { type: "heartrate", data: heartrate },
      { type: "velocity_smooth", data: velocity },
    ] as unknown as IntervalsStream[]);
    mockedSearch.mockResolvedValue([]);

    const { similar, result } = await run();

    expect((result.structuredContent as { source: string }).source).toBe(
      "streams",
    );
    expect(mockedSearch).toHaveBeenCalledTimes(1);
    expect(similar.search!.intensity_min_pct).toBeNull();
    expect(mockedSearch.mock.calls[0]![1]).toMatchObject({
      minIntensity: 0,
      maxIntensity: 300,
    });
  });

  it("does not search for a session that is not an interval session", async () => {
    // The real multi-lap run: one continuous effort, no reps.
    mockedGetActivity.mockResolvedValue({
      ...multilapActivity,
      icu_intervals: multilapIntervals,
    } as IntervalsActivity);
    mockedGetActivityStreams.mockResolvedValue(multilapStreams);

    const { text, similar } = await run("i189757183");

    expect(mockedSearch).not.toHaveBeenCalled();
    expect(similar).toMatchObject({
      status: "not_intervals",
      this_session: null,
      search: null,
      candidates: 0,
      sessions: [],
    });
    expect(text).toContain(
      "Similar earlier sessions: none. This activity is not an interval session, so there are no reps to search for.",
    );
  });

  it("does not search when the reps differ in length", async () => {
    // 2 clean reps of 120 s and 240 s: each is 33% from their median.
    const lap = (distance: number, moving_time: number): IntervalsInterval => ({
      distance,
      moving_time,
      average_speed: distance / moving_time,
    });
    givenSource({
      ...repeats,
      icu_intervals: [
        lap(2000, 720),
        lap(504, 120),
        lap(666, 180),
        lap(1008, 240),
        lap(1500, 540),
      ],
    } as IntervalsActivity);

    const { result, similar } = await run();

    expect(
      (result.structuredContent as { is_intervals: boolean }).is_intervals,
    ).toBe(true);
    expect(similar.status).toBe("mixed_reps");
    expect(similar.reason).toContain("The reps differ in length");
    expect(mockedSearch).not.toHaveBeenCalled();
  });

  it("names the band when the search finds nothing", async () => {
    givenSource();
    mockedSearch.mockResolvedValue([]);

    const { text, similar } = await run();

    expect(similar.status).toBe("none_found");
    expect(similar.reason).toBe(
      "intervals.icu found no earlier session of the same sport with 3-7 reps of 225-309 s at 92-107% intensity.",
    );
    expect(similar.this_session).not.toBeNull();
    expect(mockedGetActivitiesByIds).not.toHaveBeenCalled();
    expect(text).toContain(
      "Similar earlier sessions: none. intervals.icu found no earlier session",
    );
  });

  it("searches any intensity when the laps carry none, and prints a session with no HR", async () => {
    const withoutIntensity = (activity: IntervalsActivity) => ({
      ...activity,
      icu_intervals: activity.icu_intervals?.map((interval) => ({
        ...interval,
        intensity: null,
      })),
    });
    givenSource(withoutIntensity(repeats));
    mockedSearch.mockResolvedValue(searchRows);
    mockedGetActivitiesByIds.mockResolvedValue(
      bulkRows.map((row) =>
        row.id === "i189757872"
          ? {
              ...row,
              icu_intervals: row.icu_intervals?.map((interval) => ({
                ...interval,
                average_heartrate: null,
              })),
            }
          : row,
      ),
    );

    const { text, similar } = await run();

    expect(mockedSearch.mock.calls[0]![1]).toMatchObject({
      minIntensity: 0,
      maxIntensity: 300,
    });
    expect(similar.search).toMatchObject({
      intensity_min_pct: null,
      intensity_max_pct: null,
    });
    expect(similar.this_session?.intensity_pct).toBeNull();
    expect(similar.sessions[0]).toMatchObject({
      activity_id: "i189757872",
      avg_hr: null,
      hr_delta_bpm: null,
    });
    expect(text).toContain(
      `  2026-04-28 Run 3 (i189757872): 4 × 1004 m at 4:55 /km (${formatSigned(29)} s/km), no HR, last rep 5% faster`,
    );
    expect(text).toContain("(reps of 225-309 s at any intensity, 3-7 reps)");
  });

  it("leaves intensity out of the reason when the reps carry none", async () => {
    givenSource({
      ...repeats,
      icu_intervals: repeats.icu_intervals?.map((interval) => ({
        ...interval,
        intensity: null,
      })),
    });
    mockedSearch.mockResolvedValue([]);

    const { similar } = await run();

    expect(similar.reason).toBe(
      "intervals.icu found no earlier session of the same sport with 3-7 reps of 225-309 s.",
    );
  });

  it("reads nothing when the search finds only this session and later ones", async () => {
    givenSource();
    mockedSearch.mockResolvedValue(searchRows.slice(0, 4));

    const { similar } = await run();

    expect(similar.status).toBe("none_found");
    expect(similar.candidates).toBe(0);
    expect(mockedGetActivitiesByIds).not.toHaveBeenCalled();
  });

  it("counts candidates whose laps show no clean reps", async () => {
    givenSource();
    mockedSearch.mockResolvedValue(searchRows);
    mockedGetActivitiesByIds.mockResolvedValue(
      bulkRows.map((row) => ({ ...row, icu_intervals: [] })),
    );

    const { similar } = await run();

    expect(similar.status).toBe("none_found");
    expect(similar.skipped).toEqual({ no_clean_reps: 8, different_reps: 0 });
    expect(similar.reason).toBe(
      "None of the 8 earlier sessions that intervals.icu found has the same reps in its laps (8 show no clean reps, 0 have different reps).",
    );
  });

  it("words one checked candidate in the singular", async () => {
    givenSource();
    mockedSearch.mockResolvedValue(
      searchRows.filter((row) => row.id === "i189757863"),
    );
    mockedGetActivitiesByIds.mockResolvedValue(
      bulkRows.filter((row) => row.id === "i189757863"),
    );

    const { similar } = await run();

    expect(similar.reason).toBe(
      "The 1 earlier session that intervals.icu found does not have the same reps in its laps (1 shows no clean reps, 0 have different reps).",
    );
  });

  it("skips a candidate the bulk read no longer returns", async () => {
    givenSource();
    mockedSearch.mockResolvedValue(searchRows);
    mockedGetActivitiesByIds.mockResolvedValue(
      bulkRows.filter((row) => row.id !== "i189757872"),
    );

    const { text, similar } = await run();

    expect(similar.checked).toBe(7);
    expect(similar.sessions.map((s) => s.activity_id)).toEqual(
      MATCH_IDS.slice(1),
    );
    expect(text).toContain("1 candidate was not checked.");
  });

  it("says when no candidate could be read", async () => {
    givenSource();
    mockedSearch.mockResolvedValue(searchRows);
    mockedGetActivitiesByIds.mockResolvedValue([]);

    const { similar } = await run();

    expect(similar.status).toBe("none_found");
    expect(similar.checked).toBe(0);
    expect(similar.reason).toBe(
      "The earlier sessions that intervals.icu found could not be read.",
    );
  });

  it("keeps the analysis when the interval search fails", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    givenSource();
    mockedSearch.mockRejectedValue(
      handledRateLimit("searchActivitiesByIntervals for 225-309 s"),
    );

    const { result, text, similar } = await run();

    expect(result.isError).toBeUndefined();
    expect((result.structuredContent as { reps: unknown[] }).reps).toHaveLength(
      5,
    );
    expect(similar).toMatchObject({
      status: "unavailable",
      reason:
        "The interval search failed: the intervals.icu rate limit was reached.",
      candidates: 0,
      checked: 0,
      sessions: [],
    });
    expect(similar.this_session?.rep_count).toBe(5);
    expect(similar.search?.rep_time_min_s).toBe(225);
    expect(mockedGetActivitiesByIds).not.toHaveBeenCalled();
    expect(text).toContain(
      "Similar earlier sessions: unavailable. The interval search failed: the intervals.icu rate limit was reached.",
    );
    // The operator log keeps the raw message.
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("find sessions like activity i189757858"),
    );
    expect(
      IntervalAnalysisOutputSchema.safeParse(result.structuredContent).success,
    ).toBe(true);
    consoleError.mockRestore();
  });

  it("keeps the analysis when the bulk read fails", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    givenSource();
    mockedSearch.mockResolvedValue(searchRows);
    mockedGetActivitiesByIds.mockRejectedValue(
      handledNotFound("getActivitiesByIds for 8 ids"),
    );

    const { result, similar } = await run();

    expect(result.isError).toBeUndefined();
    expect(similar).toMatchObject({
      status: "unavailable",
      reason:
        "The candidate sessions could not be read: intervals.icu answered HTTP 404.",
      candidates: 8,
      checked: 0,
    });
    consoleError.mockRestore();
  });
});

describe("the planned workout (#586)", () => {
  const run = async (
    paired_event_id: number | null,
    streams = multilapStreams,
  ) => {
    mockedGetActivity.mockResolvedValue({
      ...multilapActivity,
      use_elevation_correction: true,
      paired_event_id,
      icu_intervals: [
        {
          type: "WORK",
          distance: 5000,
          moving_time: 1500,
          average_speed: 3.33,
          average_heartrate: 165,
          gap: 3.4,
        },
      ],
    } as IntervalsActivity);
    mockedGetActivityStreams.mockResolvedValue(streams);
    const result = await getIntervalAnalysisTool.execute(
      { id: "i189757183", findSimilar: false },
      "key",
    );
    return {
      text: result.content[0]!.text,
      planned: result.structuredContent?.planned,
      warnings: result.structuredContent?.warnings,
      isError: result.isError,
    };
  };
  const workout = (id: number, steps: unknown[]) => ({
    id,
    start_date_local: "2026-09-17T00:00:00",
    name: "Tempo 5 km",
    description: "Hold it",
    workout_doc: { steps },
  });

  it("warns that a step's GAP follows a corrected elevation too far from the recorded one (#682)", async () => {
    const step = { distance: 5000, intensity: "active" };
    mockedEvents.mockResolvedValue([workout(1, []), workout(2, [step])]);
    const far = withCorrectedAltitude(multilapStreams, 4);

    expect((await run(2, far)).warnings).toContainEqual(
      expect.stringContaining("too far apart to trust this GAP"),
    );
    // No planned step, so no GAP is printed; then two streams that agree.
    expect((await run(null, far)).warnings?.join()).not.toContain("this GAP");
    const near = withCorrectedAltitude(multilapStreams, 1);
    expect((await run(2, near)).warnings?.join()).not.toContain("this GAP");
  });

  it("sets the paired workout's steps beside the laps", async () => {
    mockedEvents.mockResolvedValue([
      workout(1, []),
      workout(2, [
        {
          distance: 5000,
          intensity: "active",
          pace: { start: 285, end: 295, units: "secs/km" },
        },
      ]),
    ]);
    const { text, planned } = await run(2);
    // The day it was run, a week each way: a moved session keeps its planned day.
    expect(mockedEvents).toHaveBeenCalledWith("key", {
      oldest: "2026-09-12",
      newest: "2026-09-26",
    });
    expect(planned).toMatchObject({ status: "matched", event_id: 2 });
    expect(text).toContain(
      'Against the plan "Tempo 5 km" (planned 2026-09-17): 0 of 1 judged work steps in the target range; 1 slower than the range (work step 1).',
    );
    expect(text).toMatch(
      /1\. \[work 1\] 5 km at 4:45 to 4:55 \/km: 5000 m, 25:00, 5:00 \/km, GAP 4:54 \/km, 165 bpm; 5 s\/km slower than the range/,
    );
  });

  it("sends no calendar read for an unpaired run, and says so", async () => {
    const { text, planned } = await run(null);
    expect(mockedEvents).not.toHaveBeenCalled();
    expect(planned?.status).toBe("not_paired");
    expect(text).toContain("Against the plan: This activity is not paired");
  });

  it("keeps the analysis when the calendar read fails or the event is not there", async () => {
    mockedEvents.mockRejectedValueOnce(handledRateLimit("listPlannedWorkouts"));
    const failed = await run(2);
    expect(failed.isError).toBeUndefined();
    expect(failed.planned).toMatchObject({
      status: "unavailable",
      reason:
        "The planned workout could not be read: the intervals.icu rate limit was reached.",
    });
    expect(failed.text).toContain("Verdict:");

    mockedEvents.mockResolvedValueOnce([workout(1, [])]);
    expect((await run(2)).planned?.reason).toContain("within 7 days");
  });
});

describe("one target pace across a block (#588)", () => {
  // Invented sessions: 2 km warm-up, reps at a pace range, open cool-down.
  const TARGET = [285, 295] as const;
  const plan = (
    id: number,
    day: string,
    reps: number,
    metres: number,
    [start, end]: readonly [number, number] = TARGET,
    extra: object = {},
  ) => ({
    id,
    type: "Run",
    start_date_local: `${day}T00:00:00`,
    name: `${reps} x ${metres}`,
    paired_activity_id: `i${id}`,
    workout_doc: {
      steps: [
        { distance: 2000, intensity: "warmup" },
        {
          reps,
          steps: [
            {
              distance: metres,
              intensity: "interval",
              pace: { start, end, units: "secs/km" },
            },
            { duration: 120, intensity: "recovery" },
          ],
        },
        { until_lap_press: true, intensity: "cooldown" },
      ],
    },
    ...extra,
  });
  const lap = (
    type: string,
    distance: number,
    seconds: number,
    hr: number | null = 140,
  ) => ({
    type,
    distance,
    moving_time: seconds,
    elapsed_time: seconds,
    average_speed: distance / seconds,
    average_heartrate: hr,
  });
  const done = (
    id: number,
    day: string,
    reps: number,
    metres: number,
    secPerKm: number,
    hr: number | null,
    extra: object = {},
  ) =>
    ({
      id: `i${id}`,
      type: "Run",
      name: `${reps} x ${metres}`,
      start_date_local: `${day}T07:00:00`,
      paired_event_id: id,
      average_temp: 18,
      icu_intervals: [
        lap("WORK", 2000, 700),
        ...Array.from({ length: reps }, () => [
          lap("WORK", metres, (metres / 1000) * secPerKm, hr),
          lap("RECOVERY", 320, 120),
        ]).flat(),
        lap("WORK", 1500, 560),
      ],
      ...extra,
    }) as unknown as IntervalsActivity;

  const SOURCE = plan(9, "2026-06-20", 3, 3000);
  const run = async (
    events: object[],
    activities: IntervalsActivity[],
    source: IntervalsActivity = done(9, "2026-06-20", 3, 3000, 286, 171),
    sourceEvent: object = SOURCE,
  ) => {
    mockedGetActivity.mockResolvedValue(source);
    mockedGetActivityStreams.mockResolvedValue(multilapStreams);
    mockedEvents.mockReset();
    mockedEvents.mockResolvedValueOnce([sourceEvent] as never);
    mockedEvents.mockResolvedValueOnce([...events, sourceEvent] as never);
    mockedGetActivitiesByIds.mockResolvedValue(activities);
    const result = await getIntervalAnalysisTool.execute(
      { id: "i9", findSimilar: false, similarBy: "target" },
      "key",
    );
    expect(result.isError).toBeUndefined();
    const structured = IntervalAnalysisOutputSchema.parse(
      result.structuredContent,
    );
    return {
      text: result.content[0]!.text,
      found: structured.same_target!,
      similar: structured.similar,
    };
  };

  it("brings 6 x 1 km, 4 x 2 km and 3 x 3 km together, oldest first", async () => {
    const { found, text, similar } = await run(
      [
        plan(1, "2026-05-10", 6, 1000),
        // The zones were set again: 1% faster than this session's range.
        plan(2, "2026-05-30", 4, 2000, [288, 298]),
        plan(3, "2026-06-05", 5, 800, [255, 265]),
        { ...plan(4, "2026-06-07", 1, 1000), workout_doc: { steps: [] } },
        { ...plan(5, "2026-06-10", 4, 2000), paired_activity_id: null },
      ],
      // Not in date order: the tool sorts them.
      [
        done(2, "2026-05-30", 4, 2000, 290, 172),
        done(1, "2026-05-10", 6, 1000, 294, 172, { average_temp: 10 }),
      ],
    );
    expect(similar).toBeUndefined();
    expect(mockedEvents).toHaveBeenCalledTimes(2);
    expect(mockedEvents).toHaveBeenLastCalledWith("key", {
      oldest: "2026-03-28",
      newest: "2026-06-27",
    });
    expect(mockedGetActivitiesByIds).toHaveBeenCalledExactlyOnceWith(
      "key",
      ["i1", "i2"],
      { intervals: true },
    );
    expect(found.status).toBe("found");
    expect(found.sessions.map((s) => s.structure)).toEqual([
      "6 x 1 km",
      "4 x 2 km",
    ]);
    expect(found.this_session).toEqual({
      activity_id: "i9",
      name: "3 x 3000",
      date: "2026-06-20",
      structure: "3 x 3 km",
      rest: "2 min",
      target_low_sec_per_km: 285,
      target_high_sec_per_km: 295,
      reps_judged: 3,
      reps_planned: 3,
      reps_in_range: 3,
      work_time_s: 2574,
      work_pace_sec_per_km: 286,
      work_pace_min_per_km: "4:46",
      work_gap_sec_per_km: null,
      avg_hr: 171,
      efficiency_factor: 1.227,
      temperature_c: 18,
      indoor: false,
    });
    expect(found.skipped).toEqual({
      different_target: 1,
      no_pace_target: 1,
      reps_not_in_laps: 0,
      not_read: 0,
    });
    expect(found.progress).toBe(
      "Against 2026-05-10: work pace 8 s/km faster, at a similar heart rate (172 then, 171 now); 1.187 m/min per beat then, 1.227 now (+3.4%; higher is better). The reps were longer this time, which alone raises average heart rate. It was 8 °C warmer this time, which alone changes heart rate and pace.",
    );
    expect(text).toContain(
      '2026-05-30 "4 x 2000" (i2): 4 x 2 km, 2 min recovery, target 4:48 to 4:58 /km, 4:50 /km over 38:40 of work, 4 of 4 reps in range, 172 bpm',
    );
    expect(text).toContain(
      "Left out: 1 at a different target pace, 1 with no pace target.",
    );
  });

  it("never gives the pace without m/min per beat", async () => {
    // 1 s/km faster at 3 bpm more is less for each beat, not progress.
    const { found } = await run(
      [plan(1, "2026-05-10", 3, 3000)],
      [done(1, "2026-05-10", 3, 3000, 287, 168)],
    );
    expect(found.progress).toBe(
      "Against 2026-05-10: work pace 1 s/km faster, at a similar heart rate (168 then, 171 now); 1.244 m/min per beat then, 1.227 now (-1.4%; higher is better).",
    );
  });

  it("names hills and a treadmill that change the pace by themselves", async () => {
    const earlier = done(1, "2026-05-10", 3, 3000, 286, 171);
    const withGap = (activity: IntervalsActivity, secPerKm: number) => ({
      ...activity,
      icu_intervals: activity.icu_intervals!.map((l) => ({
        ...l,
        gap: 1000 / secPerKm,
      })),
    });
    const hills = await run(
      [plan(1, "2026-05-10", 3, 3000)],
      [withGap(earlier, 286)],
      withGap(done(9, "2026-06-20", 3, 3000, 295, 171), 280),
    );
    expect(hills.found.progress).toContain(
      "work pace 9 s/km slower, at a similar heart rate",
    );
    expect(hills.found.progress).toContain(
      "The hills differ: grade-adjusted, the work pace was 6 s/km faster.",
    );
    expect(hills.text).toContain("GAP 4:40 /km");
    const treadmill = await run([plan(1, "2026-05-10", 3, 3000)], [earlier], {
      ...done(9, "2026-06-20", 3, 3000, 286, 171),
      trainer: true,
    });
    expect(treadmill.found.progress).toContain(
      "This session was on a treadmill and the other was not",
    );
  });

  it("gives no heart rate when a rep has none, since the pace has that rep", async () => {
    const source = done(9, "2026-06-20", 3, 3000, 286, 171);
    source.icu_intervals![1]!.average_heartrate = null;
    const { found } = await run(
      [plan(1, "2026-05-10", 3, 3000)],
      [done(1, "2026-05-10", 3, 3000, 290, 171)],
      source,
    );
    expect(found.this_session).toMatchObject({
      reps_judged: 3,
      avg_hr: null,
      efficiency_factor: null,
    });
    expect(found.progress).toContain("No change is given");
  });

  it("matches any block at the pace, by the middle of its range", async () => {
    const block = (metres: number, start: number, end: number) => ({
      distance: metres,
      intensity: "active",
      pace: { start, end, units: "secs/km" },
    });
    const withSteps = (id: number, day: string, steps: object[]) => ({
      ...plan(id, day, 1, 1000),
      workout_doc: { steps },
    });
    const { found } = await run(
      [
        // A long run that finishes at this pace.
        withSteps(1, "2026-05-10", [
          block(16_000, 340, 370),
          block(6000, 285, 295),
        ]),
        // Overlaps this range, but its middle is 4% away.
        withSteps(2, "2026-05-12", [block(6000, 293, 309)]),
        // A single pace inside it.
        withSteps(3, "2026-05-14", [block(6000, 291, 291)]),
      ],
      [
        {
          ...done(1, "2026-05-10", 1, 1000, 290, 170),
          icu_intervals: [
            lap("WORK", 16_000, 5680),
            lap("WORK", 6000, 1740, 170),
          ],
        } as unknown as IntervalsActivity,
        {
          ...done(3, "2026-05-14", 1, 1000, 290, 170),
          icu_intervals: [lap("WORK", 6000, 1740, 170)],
        } as unknown as IntervalsActivity,
      ],
    );
    expect(found.sessions).toMatchObject([
      { structure: "6 km", work_pace_sec_per_km: 290, avg_hr: 170 },
      { structure: "6 km" },
    ]);
    expect(found.skipped.different_target).toBe(1);
  });

  it("takes the range with the most work as this session's target", async () => {
    const steps = [
      {
        distance: 1000,
        intensity: "interval",
        pace: { start: 235, end: 245, units: "secs/km" },
      },
      ...SOURCE.workout_doc.steps,
    ];
    const source = done(9, "2026-06-20", 3, 3000, 286, 171);
    const { found } = await run(
      [],
      [],
      {
        ...source,
        icu_intervals: [
          lap("WORK", 1000, 240),
          ...source.icu_intervals!,
        ] as never,
      },
      { ...SOURCE, workout_doc: { steps } },
    );
    expect(found.this_session).toMatchObject({
      structure: "3 x 3 km",
      target_low_sec_per_km: 285,
    });
  });

  it("finds a session brought forward, and orders one day's two by time", async () => {
    const at = (activity: IntervalsActivity, time: string) => ({
      ...activity,
      start_date_local: `${activity.start_date_local.slice(0, 10)}T${time}`,
    });
    const { found } = await run(
      [
        plan(2, "2026-06-18", 4, 2000),
        plan(1, "2026-06-22", 4, 2000),
        plan(4, "2026-06-24", 5, 800, [255, 265]),
      ],
      [
        at(done(2, "2026-06-18", 4, 2000, 286, 171), "17:00:00"),
        at(done(1, "2026-06-18", 4, 2000, 294, 171), "07:00:00"),
      ],
    );
    expect(found.sessions.map((s) => s.activity_id)).toEqual(["i1", "i2"]);
    expect(found.skipped.different_target).toBe(0);
  });

  it("counts every rep of a session with more steps than the plan lists", async () => {
    const { found } = await run(
      [],
      [],
      done(9, "2026-06-20", 40, 400, 290, 171),
      plan(9, "2026-06-20", 40, 400),
    );
    expect(found.this_session).toMatchObject({
      reps_judged: 40,
      reps_planned: 40,
      work_time_s: 4640,
    });
  });

  it("reads the newest 20 matches and counts the rest", async () => {
    const days = Array.from({ length: 21 }, (_, i) => ({
      id: 100 + i,
      day: `2026-05-${String(i + 1).padStart(2, "0")}`,
    }));
    const { found } = await run(
      days.map(({ id, day }) => plan(id, day, 4, 2000)),
      days.slice(1).map(({ id, day }) => done(id, day, 4, 2000, 290, 170)),
    );
    expect(mockedGetActivitiesByIds.mock.calls.at(-1)?.[1]).toEqual(
      days.slice(1).map(({ id }) => `i${id}`),
    );
    expect(found.sessions).toHaveLength(20);
    expect(found.skipped.not_read).toBe(1);
  });

  it("stops when the call is cancelled, and does not report missing sessions", async () => {
    mockedGetActivity.mockResolvedValue(
      done(9, "2026-06-20", 3, 3000, 286, 171),
    );
    mockedGetActivityStreams.mockResolvedValue(multilapStreams);
    mockedEvents.mockReset();
    mockedEvents.mockResolvedValueOnce([SOURCE] as never);
    mockedEvents.mockRejectedValueOnce(new CallCancelledError("events"));
    const result = await getIntervalAnalysisTool.execute(
      { id: "i9", findSimilar: false, similarBy: "target" },
      "key",
    );
    expect(result.isError).toBe(true);
  });

  it("runs the rep search for similarBy reps alone", async () => {
    mockedGetActivity.mockResolvedValue(
      done(9, "2026-06-20", 3, 3000, 286, 171),
    );
    mockedGetActivityStreams.mockResolvedValue(multilapStreams);
    mockedEvents.mockReset();
    mockedEvents.mockResolvedValue([SOURCE] as never);
    mockedSearch.mockResolvedValue([]);
    const result = await getIntervalAnalysisTool.execute(
      { id: "i9", findSimilar: false, similarBy: "reps" },
      "key",
    );
    expect(result.structuredContent).toHaveProperty("similar");
    expect(mockedSearch).toHaveBeenCalledOnce();
    expect(result.structuredContent).not.toHaveProperty("same_target");
  });

  it("states no change from short reps or without heart rate", async () => {
    for (const [reps, metres, hr] of [
      [10, 400, 165],
      [4, 2000, null],
    ] as const) {
      const { found } = await run(
        [plan(1, "2026-05-10", reps, metres)],
        [done(1, "2026-05-10", reps, metres, 290, hr)],
      );
      expect(found.status).toBe("found");
      expect(found.progress).toContain("No change is given");
    }
  });

  it("does not take strides for the target of a tempo", async () => {
    const tempo = {
      ...SOURCE,
      workout_doc: {
        steps: [
          {
            reps: 6,
            steps: [
              {
                duration: 20,
                intensity: "interval",
                pace: { start: 225, end: 255, units: "secs/km" },
              },
              { duration: 60, intensity: "recovery" },
            ],
          },
        ],
      },
    };
    const { found, text } = await run([], [], undefined, tempo);
    expect(found).toMatchObject({ status: "not_comparable", sessions: [] });
    expect(found.reason).toContain("no pace range set");
    expect(text).toContain("Sessions at the same target pace: The planned");
    // No target, so the block is not read.
    expect(mockedEvents).toHaveBeenCalledTimes(1);
  });

  it("gives a reason for an unpaired run, and for laps with no reps", async () => {
    const source = done(9, "2026-06-20", 3, 3000, 286, 171);
    const unpaired = await run([], [], { ...source, paired_event_id: null });
    expect(unpaired.found.reason).toContain("not paired");
    const noLaps = await run([], [], {
      ...source,
      icu_intervals: Array.from({ length: 13 }, () =>
        lap("WORK", 1000, 300),
      ) as never,
    });
    expect(noLaps.found.reason).toContain("do not show the planned reps");
  });

  it("counts sessions it could not use, and says when none is left", async () => {
    const { found, text } = await run(
      [
        plan(1, "2026-05-10", 4, 2000),
        plan(2, "2026-05-20", 4, 2000),
        plan(3, "2026-06-19", 4, 2000),
      ],
      [
        done(1, "2026-05-10", 4, 2000, 290, 170, { icu_intervals: [] }),
        // Planned before this session, but run after it.
        done(3, "2026-06-22", 4, 2000, 290, 170),
      ],
    );
    expect(found).toMatchObject({
      status: "none_found",
      sessions: [],
      progress: null,
      skipped: { reps_not_in_laps: 1, not_read: 1 },
    });
    expect(text).toContain("No earlier session since 2026-03-28");
  });

  it("keeps the analysis when the block cannot be read", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockedGetActivity.mockResolvedValue(
      done(9, "2026-06-20", 3, 3000, 286, 171),
    );
    mockedGetActivityStreams.mockResolvedValue(multilapStreams);
    mockedEvents.mockReset();
    mockedEvents.mockResolvedValueOnce([SOURCE] as never);
    mockedEvents.mockRejectedValueOnce(handledRateLimit("events"));
    const result = await getIntervalAnalysisTool.execute(
      { id: "i9", findSimilar: true, similarBy: "target" },
      "key",
    );
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.same_target).toMatchObject({
      status: "unavailable",
      this_session: { structure: "3 x 3 km" },
    });
    expect(result.structuredContent?.planned).toMatchObject({
      status: "matched",
    });
    errorSpy.mockRestore();
  });
});
