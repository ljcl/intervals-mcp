import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  handledNotFound,
  handledRateLimit,
  type SyntheticLeg,
  syntheticStreams,
  withCorrectedAltitude,
  withGaVelocity,
} from "../__fixtures__";
import {
  buildFitFile,
  FIT_TYPES,
  fitFieldDescription,
} from "../__fixtures__/fitFile";
import activitiesFixture from "../__fixtures__/intervals/activities.json";
import { speedEfficiencyFactor } from "../aerobicAnalysis";
import {
  getActivity,
  getActivityFile,
  getActivityStreams,
  type IntervalsActivity,
  type IntervalsStream,
  listActivities,
} from "../intervalsClient";
import {
  cumulativeDistances,
  type LatLng,
  type RouteTrack,
} from "../mapAnchors";
import { loadRunStarts, type RunStart } from "../startClusters";
import { openTrackIndex } from "../trackStore";
import { buildComparison, compareActivitiesTool } from "./compareActivities";
import { manageCorridorsTool } from "./manageCorridors";
import { CompareActivitiesOutputSchema } from "./outputs";

vi.mock("../intervalsClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../intervalsClient")>();
  return {
    ...actual,
    getActivity: vi.fn(),
    getActivityStreams: vi.fn(),
    getActivityFile: vi.fn(),
    listActivities: vi.fn(),
  };
});
vi.mock("../startClusters", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../startClusters")>()),
  loadRunStarts: vi.fn(),
}));

const mockedGetActivity = vi.mocked(getActivity);
const mockedGetActivityStreams = vi.mocked(getActivityStreams);
const mockedGetActivityFile = vi.mocked(getActivityFile);

/** A HealthFit-style FIT file: session humidity and temperature. */
function weatherFile(temperature: number, humidity: number): Uint8Array {
  return buildFitFile([
    fitFieldDescription(0, 3, "SESSION WEATHER HUMIDITY", FIT_TYPES.uint16),
    {
      global: 18,
      fields: [{ num: 57, type: FIT_TYPES.sint8, value: temperature }],
      devFields: [
        { num: 3, devIndex: 0, type: FIT_TYPES.uint16, value: humidity * 100 },
      ],
    },
  ]);
}

/** `km` 1 km legs at 5:00/km, with the heart rate `hr(k)` on km k (1-based). */
function kmLegs(km: number, hr: (k: number) => number): SyntheticLeg[] {
  return Array.from({ length: km }, (_, i) => ({
    metres: 1000,
    speed: 1000 / 300,
    hr: hr(i + 1),
  }));
}

/**
 * Build a minimal intervals.icu activity from a partial. Only the fields the
 * comparison reads matter; we cast through unknown so tests stay terse
 * rather than constructing every required schema field.
 */
function fakeActivity(
  overrides: Partial<IntervalsActivity>,
): IntervalsActivity {
  return {
    id: "i100",
    name: "Morning Run",
    type: "Run",
    start_date_local: "2026-06-01T07:00:00",
    distance: 10000,
    moving_time: 3200,
    average_heartrate: 150,
    max_heartrate: 172,
    average_cadence: 84,
    total_elevation_gain: 80,
    icu_training_load: 60,
    ...overrides,
  } as unknown as IntervalsActivity;
}

/** A committed activity row, e.g. the two 1,500 m pool swims. */
function byId(id: string): IntervalsActivity {
  const found = (activitiesFixture as unknown as IntervalsActivity[]).find(
    (a) => a.id === id,
  );
  if (!found) throw new Error(`fixture missing ${id}`);
  return found;
}

const faster = fakeActivity({
  id: "i200",
  name: "Race Day",
  start_date_local: "2026-06-15T07:00:00",
  moving_time: 3000, // 5:00 min/km over 10000m
  average_heartrate: 160,
  average_cadence: 87,
  total_elevation_gain: 78,
  icu_training_load: 70,
});

describe("buildComparison", () => {
  it("computes activity2 - activity1 differences with interpretations", () => {
    const result = buildComparison(fakeActivity({}), faster);

    expect(result.activity_1.name).toBe("Morning Run");
    expect(result.activity_2.name).toBe("Race Day");
    expect(result.differences.pace_delta_sec_per_km).toBeLessThan(-5);
    expect(result.differences.pace_delta_interpretation).toBe("faster");
    expect(result.differences.pace_delta_min_per_km).toMatch(/^-\d+:\d{2}$/);
    expect(result.differences.avg_hr).toBe(10);
    expect(result.differences.cadence_spm).toBe(6);
    expect(result.differences.elevation_gain_m).toBe(-2);
    expect(result.warnings).toBeUndefined();
  });

  it("formats the per-side pace as m:ss, moving_time as h:mm:ss/m:ss, and moving_time_s as raw seconds", () => {
    const result = buildComparison(fakeActivity({}), faster);

    expect(result.activity_1.pace_min_per_km).toBe("5:20");
    expect(result.activity_1.moving_time).toBe("53:20");
    expect(result.activity_1.moving_time_s).toBe(3200);
    expect(result.activity_2.pace_min_per_km).toBe("5:00");
  });

  it("computes the efficiency analysis when pace and HR exist on both sides", () => {
    const result = buildComparison(fakeActivity({}), faster);

    // 6.7% faster at 6.7% higher HR: both runs cover 1.25 m/min per beat,
    // so the second run was harder, not more efficient.
    expect(result.efficiency?.activity_1).toBe(1.25);
    expect(result.efficiency?.activity_2).toBe(1.25);
    expect(result.efficiency?.change_percent).toBeCloseTo(0, 5);
    expect(result.efficiency?.interpretation).toBe("unchanged");
  });

  it("skips pace, HR, and efficiency when the data is missing", () => {
    const bare = fakeActivity({
      distance: null,
      moving_time: null,
      average_heartrate: null,
      average_cadence: null,
    });
    const result = buildComparison(bare, faster);

    expect(result.activity_1.pace_min_per_km).toBeNull();
    expect(result.differences.pace_delta_sec_per_km).toBeNull();
    expect(result.differences.pace_delta_min_per_km).toBeNull();
    expect(result.differences.pace_delta_interpretation).toBeNull();
    expect(result.differences.avg_hr).toBeNull();
    expect(result.differences.cadence_spm).toBeNull();
    expect(result.efficiency).toBeNull();
  });

  it("carries load, decoupling_pct, efficiency_factor, and running dynamics when present", () => {
    const withDynamics = fakeActivity({
      decoupling: 4.2,
      icu_efficiency_factor: 1.35,
      average_stance_time: 230,
      average_vertical_oscillation: 100,
      average_vertical_ratio: 8.5,
      average_step_length: 1200,
      average_stride: 1.2,
    });
    const result = buildComparison(withDynamics, faster);

    expect(result.activity_1.load).toBe(60);
    expect(result.activity_1.decoupling_pct).toBe(4.2);
    expect(result.activity_1.efficiency_factor).toBe(1.35);
    expect(result.activity_1.running_dynamics).toEqual({
      stance_time_ms: 230,
      vertical_oscillation_mm: 100,
      vertical_ratio_pct: 8.5,
      step_length_mm: 1200,
      stride_m: 1.2,
    });
    // faster has no running-dynamics fields set.
    expect(result.activity_2.running_dynamics).toBeNull();
  });

  it("warns when an activity is not a run", () => {
    const ride = fakeActivity({ name: "Commute", type: "Ride" });
    const result = buildComparison(ride, faster);

    expect(result.warnings).toHaveLength(1);
    expect(result.warnings?.[0]).toContain("Commute");
  });

  it("matches the compare-activities structured output schema", () => {
    const result = buildComparison(fakeActivity({}), faster);
    expect(CompareActivitiesOutputSchema.safeParse(result).success).toBe(true);
    expect(result.units).toMatchObject({
      swim_pace: "min/100m",
      speed: "km/h",
    });
  });

  it("gives each swim side a pace per 100 m, with no pace difference or efficiency", () => {
    const swim1 = byId("i189757185");
    const swim2 = byId("i189757197");
    const result = buildComparison(swim1, swim2);

    // 1,500 m in 1,489 s and in 1,420 s.
    expect(result.activity_1.pace_min_per_100m).toBe("1:39");
    expect(result.activity_2.pace_min_per_100m).toBe("1:35");
    expect(result.activity_1.pace_min_per_km).toBeNull();
    expect(result.activity_1.speed_kmh).toBeNull();
    expect(result.differences.pace_delta_sec_per_km).toBeNull();
    expect(result.efficiency).toBeNull();
    expect(result.warnings).toHaveLength(2);
    expect(CompareActivitiesOutputSchema.safeParse(result).success).toBe(true);
  });

  it("gives a ride side km/h and a run side neither speed field", () => {
    const ride = fakeActivity({
      name: "Commute",
      type: "Ride",
      distance: 20000,
      moving_time: 2400,
    });
    const result = buildComparison(fakeActivity({}), ride);

    expect(result.activity_2.speed_kmh).toBe(30);
    expect(result.activity_2.pace_min_per_100m).toBeNull();
    expect(result.activity_1.speed_kmh).toBeNull();
    expect(result.activity_1.pace_min_per_100m).toBeNull();
  });
});

describe("buildComparison efficiency factor", () => {
  /** A 10 km run at `secPerKm` pace and `hr` average heart rate. */
  const run = (
    secPerKm: number,
    hr: number,
    over: Partial<IntervalsActivity> = {},
  ) =>
    fakeActivity({
      distance: 10000,
      moving_time: secPerKm * 10,
      average_heartrate: hr,
      ...over,
    });

  it("calls the same speed per beat unchanged, however pace and heart rate split it", () => {
    // #42's worked example: 5:00/km at 150 and 6:00/km at 125 both cover
    // 1.333 m/min per beat (750 beats per km). Pace divided by heart rate
    // called this "+44%, declined".
    const result = buildComparison(run(300, 150), run(360, 125));

    expect(result.efficiency?.activity_1).toBe(1.333);
    expect(result.efficiency?.activity_2).toBe(1.333);
    expect(result.efficiency?.change_percent).toBeCloseTo(0, 5);
    expect(result.efficiency?.interpretation).toBe("unchanged");
  });

  it("calls a faster pace at the same heart rate improved, as a positive change", () => {
    const result = buildComparison(run(330, 150), run(300, 150));

    expect(result.efficiency).toMatchObject({
      activity_1: 1.212,
      activity_2: 1.333,
      change_percent: 10,
      interpretation: "improved",
    });
  });

  it("calls the same pace at a higher heart rate declined", () => {
    const result = buildComparison(run(300, 150), run(300, 165));

    expect(result.efficiency?.change_percent).toBe(-9.1);
    expect(result.efficiency?.interpretation).toBe("declined");
  });

  it("uses get-aerobic-analysis's efficiency factor, not a copy of it", () => {
    const result = buildComparison(run(300, 150), run(330, 140));

    expect(result.efficiency?.activity_2).toBeCloseTo(
      speedEfficiencyFactor(10000 / 3300, 140),
      3,
    );
  });

  it("uses grade-adjusted speed when both runs have it, and says so", () => {
    // The hilly run is 30 s/km slower on the clock, but the same 5:00/km
    // grade-adjusted, at the same heart rate: the same fitness.
    const flat = run(300, 150, { gap: 10 / 3 });
    const hilly = run(330, 150, { gap: 10 / 3 });

    const result = buildComparison(flat, hilly);

    expect(result.efficiency?.change_percent).toBeCloseTo(0, 5);
    expect(result.efficiency?.interpretation).toBe("unchanged");
    expect(result.efficiency?.note).toContain(
      "grade-adjusted pace (intervals.icu gap) on both runs",
    );
  });

  it("uses moving speed on both sides when one run has no gap, and says so", () => {
    const flat = run(300, 150);
    const hilly = run(330, 150, { gap: 10 / 3 });

    const result = buildComparison(flat, hilly);

    // One basis for both sides: the hills now count against the hilly run.
    expect(result.efficiency?.change_percent).toBe(-9.1);
    expect(result.efficiency?.interpretation).toBe("declined");
    expect(result.efficiency?.note).toContain("from moving pace");
  });

  it("omits efficiency rather than dividing by a zero heart rate", () => {
    const result = buildComparison(run(300, 0), run(300, 150));

    expect(result.efficiency).toBeNull();
  });
});

describe("compare-activities execute", () => {
  beforeEach(() => {
    mockedGetActivity.mockReset();
    mockedGetActivityStreams.mockReset();
    // No streams by default: the per-km table says why it is missing.
    mockedGetActivityStreams.mockResolvedValue([]);
    mockedGetActivityFile.mockReset();
  });

  it("pairs the km and calls a gap that is there from km 1 a constant offset", async () => {
    mockedGetActivity.mockResolvedValueOnce(fakeActivity({}));
    mockedGetActivity.mockResolvedValueOnce(faster);
    mockedGetActivityStreams.mockImplementation(async (_key, id) =>
      syntheticStreams(kmLegs(6, () => (id === "i100" ? 150 : 159))),
    );

    const result = await compareActivitiesTool.execute(
      { activityId1: "i100", activityId2: "i200" },
      "test-token",
    );

    const structured = CompareActivitiesOutputSchema.parse(
      result.structuredContent,
    );
    const km = structured.km_comparison;
    expect(km?.basis).toBe("gap");
    expect(km?.rows).toHaveLength(6);
    expect(km?.rows[0]).toMatchObject({
      km: 1,
      pace_1_min_per_km: "5:00",
      pace_2_min_per_km: "5:00",
      pace_delta_sec_per_km: 0,
      hr_1: 150,
      hr_2: 159,
      hr_delta_bpm: 9,
      efficiency_delta_pct: -5.7,
    });
    expect(km?.verdict).toBe("constant offset");
    expect(km?.hr_gap_first_km_bpm).toBe(9);
    expect(km?.hr_gap_last_km_bpm).toBe(9);
    const text = result.content[0]?.text ?? "";
    expect(text).toContain(
      "Per km at the same distance (activity 2 minus activity 1; efficiency on grade-adjusted pace):",
    );
    expect(text).toContain(
      "  1.   pace 5:00 vs 5:00 (0 s), HR 150 vs 159 (+9), efficiency -5.7%",
    );
    expect(text).toMatch(/^Verdict: Constant offset: /m);
  });

  it("calls a gap that grows over the run growing drift, naming the run that lost efficiency", async () => {
    mockedGetActivity.mockResolvedValueOnce(fakeActivity({}));
    mockedGetActivity.mockResolvedValueOnce(faster);
    mockedGetActivityStreams.mockImplementation(async (_key, id) =>
      syntheticStreams(kmLegs(8, (k) => (id === "i100" ? 150 : 150 + 2 * k))),
    );

    const result = await compareActivitiesTool.execute(
      { activityId1: "i100", activityId2: "i200" },
      "test-token",
    );

    const km = CompareActivitiesOutputSchema.parse(
      result.structuredContent,
    ).km_comparison;
    expect(km?.verdict).toBe("growing drift");
    // The fit starts at km 2, km 1 being warm-up.
    expect(km?.hr_gap_first_km_bpm).toBe(4);
    expect(km?.hr_gap_last_km_bpm).toBe(16);
    expect(km?.interpretation).toContain(
      "Activity 2 lost efficiency as the run went on",
    );
  });

  it("starts the per-km fit after the larger icu_warmup_time of the two runs", async () => {
    mockedGetActivity.mockResolvedValueOnce(fakeActivity({}));
    mockedGetActivity.mockResolvedValueOnce({
      ...faster,
      icu_warmup_time: 600,
    });
    mockedGetActivityStreams.mockImplementation(async (_key, id) =>
      syntheticStreams(kmLegs(8, () => (id === "i100" ? 150 : 159))),
    );

    const result = await compareActivitiesTool.execute(
      { activityId1: "i100", activityId2: "i200" },
      "test-token",
    );

    expect(result.content[0]?.text).toContain(
      "from km 3, the warm-up km 1 to 2",
    );
  });

  it("says why there is no per-km table when a run has no streams", async () => {
    mockedGetActivity.mockResolvedValueOnce(fakeActivity({}));
    mockedGetActivity.mockResolvedValueOnce(faster);

    const result = await compareActivitiesTool.execute(
      { activityId1: "i100", activityId2: "i200" },
      "test-token",
    );

    const structured = CompareActivitiesOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.km_comparison).toBeNull();
    expect(structured.km_comparison_note).toBe("activity 1 has no streams");
    expect(result.content[0]?.text).toContain(
      "No per-km table: activity 1 has no streams.",
    );
  });

  it("reads no streams when either side is not a run, and names that side", async () => {
    mockedGetActivity.mockResolvedValueOnce(fakeActivity({}));
    mockedGetActivity.mockResolvedValueOnce(
      fakeActivity({ id: "i200", type: "Ride" }),
    );

    const result = await compareActivitiesTool.execute(
      { activityId1: "i100", activityId2: "i200" },
      "test-token",
    );

    expect(mockedGetActivityStreams).not.toHaveBeenCalled();
    expect(
      CompareActivitiesOutputSchema.parse(result.structuredContent)
        .km_comparison_note,
    ).toBe("activity 2 is not a run");
  });

  it("fails on a rate limit from a stream read rather than reading it as no streams", async () => {
    mockedGetActivity.mockResolvedValueOnce(fakeActivity({}));
    mockedGetActivity.mockResolvedValueOnce(faster);
    mockedGetActivityStreams.mockRejectedValue(
      handledRateLimit("getActivityStreams"),
    );

    const result = await compareActivitiesTool.execute(
      { activityId1: "i100", activityId2: "i200" },
      "test-token",
    );

    expect(result.isError).toBe(true);
  });

  it("reports each run's weather, the difference, and a note when the dew point differs by more than 5 °C", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      fakeActivity({ file_type: "fit", average_temp: 12 }),
    );
    mockedGetActivity.mockResolvedValueOnce({
      ...faster,
      file_type: "fit",
      average_temp: 26,
    });
    mockedGetActivityFile.mockImplementation(async (_key, id) =>
      id === "i100" ? weatherFile(12, 60) : weatherFile(26, 75),
    );

    const result = await compareActivitiesTool.execute(
      { activityId1: "i100", activityId2: "i200" },
      "test-token",
    );

    const structured = CompareActivitiesOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.activity_1?.weather).toMatchObject({
      temperature_c: 12,
      humidity_pct: 60,
      dew_point_c: 4.5,
    });
    expect(structured.activity_2?.weather).toMatchObject({
      temperature_c: 26,
      humidity_pct: 75,
      dew_point_c: 21.2,
    });
    expect(structured.differences?.weather).toEqual({
      temperature_c: 14,
      humidity_pct: 15,
      dew_point_c: 16.7,
    });
    expect(structured.weather_note).toMatch(
      /^The dew point differs by \+16\.7 °C/,
    );
    const text = result.content[0]?.text ?? "";
    expect(text).toContain(
      "  Weather: 12 °C, humidity 60%, dew point 4.5 °C (activity file)",
    );
    expect(text).toContain(
      "  Weather: 12 to 26 °C (+14.0), dew point 4.5 to 21.2 °C (+16.7), humidity 60 to 75% (+15)",
    );
    expect(text).toMatch(/^Weather note: The dew point differs by \+16\.7 °C/m);
  });

  it("gives both headwind shares when they differ a lot, with the dew points close (#595)", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      fakeActivity({ average_wind_speed: 5, headwind_percent: 20 }),
    );
    mockedGetActivity.mockResolvedValueOnce({
      ...faster,
      average_wind_speed: 4,
      headwind_percent: 45,
    });

    const result = await compareActivitiesTool.execute(
      { activityId1: "i100", activityId2: "i200" },
      "test-token",
    );

    const structured = CompareActivitiesOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.activity_1?.weather?.wind_speed_kmh).toBe(18);
    expect(structured.weather_note).toBe(
      "The headwind share differs: 20% of activity 1 (modelled wind 18 km/h) and 45% of activity 2 (14.4 km/h). No pace is corrected for wind.",
    );
    expect(result.content[0]?.text).toContain(
      `Weather note: ${structured.weather_note}`,
    );
  });

  it("gives no weather note when the dew points are within 5 °C", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      fakeActivity({ file_type: "fit", average_temp: 18 }),
    );
    mockedGetActivity.mockResolvedValueOnce({
      ...faster,
      file_type: "fit",
      average_temp: 20,
    });
    mockedGetActivityFile.mockImplementation(async (_key, id) =>
      id === "i100" ? weatherFile(18, 70) : weatherFile(20, 70),
    );

    const result = await compareActivitiesTool.execute(
      { activityId1: "i100", activityId2: "i200" },
      "test-token",
    );

    expect(
      CompareActivitiesOutputSchema.parse(result.structuredContent)
        .weather_note,
    ).toBeNull();
    expect(result.content[0]?.text).not.toContain("Weather note");
  });

  it("fetches both activities and returns text plus structured output", async () => {
    mockedGetActivity.mockResolvedValueOnce(fakeActivity({}));
    mockedGetActivity.mockResolvedValueOnce(faster);

    const result = await compareActivitiesTool.execute(
      {
        activityId1: "i100",
        activityId2: "i200",
      },
      "test-token",
    );

    expect(result.isError).toBeUndefined();
    // The compare app's URL (`?intervals=true`), so a chat using both reads
    // each activity once.
    expect(mockedGetActivity).toHaveBeenCalledWith("test-token", "i100");
    expect(mockedGetActivity).toHaveBeenCalledWith("test-token", "i200");
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("Activity 1: Morning Run");
    expect(text).toContain("Activity 2: Race Day");
    expect(text).toContain("faster");
    const structured = result.structuredContent as {
      differences: { avg_hr: number };
      efficiency: { activity_1: number; interpretation: string };
    };
    expect(structured.differences.avg_hr).toBe(10);
    // The app's tile reads the same efficiency object the text prints.
    expect(text).toContain(
      `Activity 1: ${structured.efficiency.activity_1} m/min per beat`,
    );
    expect(text).toContain(`(${structured.efficiency.interpretation})`);
  });

  it("prints a swim side's pace per 100 m and a ride side's speed", async () => {
    mockedGetActivity.mockResolvedValueOnce(byId("i189757185"));
    mockedGetActivity.mockResolvedValueOnce(
      fakeActivity({
        name: "Commute",
        type: "Ride",
        distance: 20000,
        moving_time: 2400,
      }),
    );

    const result = await compareActivitiesTool.execute(
      { activityId1: "i189757185", activityId2: "i100" },
      "test-token",
    );

    const lines = (result.content[0]?.text ?? "").split("\n");
    expect(lines).toContain("  Pace: 1:39 /100m");
    expect(lines).toContain("  Speed: 30 km/h");
    expect(lines.some((l) => l.endsWith(" /km"))).toBe(false);
  });

  it("leaves max HR out of the HR line when the activity recorded none", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      fakeActivity({ max_heartrate: null }),
    );
    mockedGetActivity.mockResolvedValueOnce(faster);

    const result = await compareActivitiesTool.execute(
      {
        activityId1: "i100",
        activityId2: "i200",
      },
      "test-token",
    );

    const lines = (result.content[0]?.text ?? "").split("\n");
    expect(lines.filter((l) => l.startsWith("  HR:"))).toEqual([
      "  HR: 150 avg",
      "  HR: 160 avg, 172 max",
    ]);
    expect(lines.join("\n")).not.toMatch(/null|undefined/);
  });

  it("maps a 404 to a not-found message", async () => {
    mockedGetActivity.mockRejectedValue(handledNotFound("getActivity"));

    const result = await compareActivitiesTool.execute(
      {
        activityId1: "i100",
        activityId2: "i200",
      },
      "test-token",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toBe(
      "❌ One or both activities not found. Please verify the activity IDs.",
    );
  });

  it("renders the rate-limit window on a RateLimitError", async () => {
    mockedGetActivity.mockRejectedValue(handledRateLimit("getActivity"));

    const result = await compareActivitiesTool.execute(
      {
        activityId1: "i100",
        activityId2: "i200",
      },
      "test-token",
    );

    expect(result.isError).toBe(true);
    const text = result.content[0]?.text ?? "";
    expect(text.startsWith("❌")).toBe(true);
    expect(text).toContain("Retry-After: 60s");
    expect(text).toContain(
      "Rate limit reached; wait a few minutes and retry. Retry-After: 60s.",
    );
  });

  it("reports other failures with details", async () => {
    mockedGetActivity.mockRejectedValue(new Error("Bad Gateway"));

    const result = await compareActivitiesTool.execute(
      {
        activityId1: "i100",
        activityId2: "i200",
      },
      "test-token",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toBe(
      "❌ Failed to compare activities i100 and i200: Bad Gateway",
    );
  });
});

/** A straight 11-point track from San Francisco, `dLat`/`dLng` degrees long. */
function line(dLat: number, dLng: number): RouteTrack {
  const coordinates = Array.from(
    { length: 11 },
    (_, k): LatLng => [37.79 + (dLat * k) / 10, -122.39 + (dLng * k) / 10],
  );
  return {
    coordinates,
    distance: cumulativeDistances(coordinates),
    altitude: coordinates.map(() => null),
  };
}

describe("compare-activities sameRoute", () => {
  const north = line(0.02, 0);
  const east = line(0, 0.02);
  // Newest first, as loadRunStarts lists them: i301 ran after i300.
  const history: [string, string, RouteTrack][] = [
    ["i301", "2026-06-21", north],
    ["i300", "2026-06-20", north],
    ["i299", "2026-06-18", east],
    ["i250", "2026-06-10", north],
    ["i200", "2026-06-01", north],
  ];
  const rows = history.map(([id, date]) =>
    fakeActivity({
      id,
      name: `Loop ${id}`,
      start_date_local: `${date}T07:00:00`,
      gap: 3.4,
      average_temp: 18,
    }),
  );
  const runStarts = (ids: string[]): RunStart[] =>
    history
      .filter(([id]) => ids.includes(id))
      .map(([id, date, track]) => ({
        id,
        date,
        name: `Loop ${id}`,
        distance_m: 2224,
        climb_m: null,
        track,
      }));

  beforeEach(() => {
    mockedGetActivity.mockReset();
    mockedGetActivity.mockImplementation(
      async (_key, id) => rows.find((row) => row.id === id)!,
    );
    mockedGetActivityStreams.mockReset();
    mockedGetActivityStreams.mockResolvedValue([]);
    mockedGetActivityFile.mockReset();
    vi.mocked(listActivities).mockReset().mockResolvedValue(rows);
  });

  it("lists the earlier runs on the route newest first and compares this run with the newest", async () => {
    vi.mocked(loadRunStarts).mockResolvedValue({
      runs: runStarts(["i301", "i300", "i299", "i250", "i200"]),
      skipped: 0,
    });

    const result = await compareActivitiesTool.execute(
      { activityId1: "i300", sameRoute: true },
      "test-token",
    );

    expect(result.isError).toBeUndefined();
    // Read up to the run's own date, so "earlier" is relative to it.
    expect(vi.mocked(loadRunStarts).mock.calls[0]?.[1]).toBe("2026-06-20");
    const structured = CompareActivitiesOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.same_route?.runs.map((r) => r.id)).toEqual([
      "i250",
      "i200",
    ]);
    expect(structured.same_route?.compared_with).toBe("i250");
    expect(structured.same_route?.runs[0]).toMatchObject({
      date: "2026-06-10",
      pace_min_per_km: "5:20",
      gap_min_per_km: "4:54",
      average_hr: 150,
      efficiency: round3(speedEfficiencyFactor(3.4, 150)),
      efficiency_basis: "gap",
      temperature_c: 18,
    });
    // The listed efficiency is the comparison's, on the same basis.
    expect(structured.efficiency?.activity_1).toBe(
      structured.same_route?.runs[0]?.efficiency,
    );
    expect(structured.activity_1?.id).toBe("i250");
    expect(structured.activity_2?.id).toBe("i300");
    const text = result.content[0]?.text ?? "";
    expect(text).toContain(
      "  2026-06-10 Loop i250 [i250]: 10 km, 5:20 /km, GAP 4:54 /km, HR 150, efficiency 1.36, 18 °C",
    );
    expect(text).toContain("Compared with the newest, i250, as activity 1");
    expect(text).toContain("Activity 1: Loop i250 [i250]");
    expect(text).toContain("Activity 2: Loop i300 [i300]");
  });

  it("finds a matching run older than 180 days in the track history, and says the history is filling", async () => {
    const old = fakeActivity({
      id: "i100",
      name: "Loop i100",
      start_date_local: "2025-03-01T07:00:00",
    });
    vi.mocked(listActivities).mockResolvedValue([...rows, old]);
    mockedGetActivity.mockImplementation(
      async (_key, id) => [...rows, old].find((row) => row.id === id)!,
    );
    const self = runStarts(["i300"]);
    vi.mocked(loadRunStarts).mockResolvedValue({
      runs: [
        ...self,
        { ...self[0]!, id: "i100", date: "2025-03-01", name: "Loop i100" },
      ],
      skipped: 0,
      history: { recent: self, from: "2025-01-10", waiting: 12 },
    });

    const result = await compareActivitiesTool.execute(
      { activityId1: "i300", sameRoute: true },
      "test-token",
    );

    expect(vi.mocked(loadRunStarts).mock.calls.at(-1)?.[3]).toBe("all");
    expect(vi.mocked(listActivities).mock.calls[0]?.[1]).toEqual({
      oldest: "2025-03-01",
      newest: "2026-06-20",
    });
    const { same_route } = CompareActivitiesOutputSchema.parse(
      result.structuredContent,
    );
    expect(same_route).toMatchObject({
      compared_with: "i100",
      total: 1,
      history: { scope: "all", from: "2025-01-10", waiting: 12 },
    });
    expect(result.content[0]?.text).toContain(
      "still being filled: for now it goes back to 2025-01-10, and 12 older runs are not in it yet. Counts, ranks, bests and trends can change until it is done: ask again later.",
    );
  });

  it("lists the newest 40 matches and counts the rest", async () => {
    const [self] = runStarts(["i300"]);
    const many = Array.from({ length: 45 }, (_, i) => ({
      ...self!,
      id: `i${200 - i}`,
      date: "2026-06-01",
    }));
    vi.mocked(listActivities).mockResolvedValue(
      many.map(({ id }) => fakeActivity({ id })),
    );
    mockedGetActivity.mockImplementation(async (_key, id) =>
      fakeActivity({ id, start_date_local: "2026-06-20T07:00:00" }),
    );
    vi.mocked(loadRunStarts).mockResolvedValue({
      runs: [self!, ...many],
      skipped: 0,
      history: { recent: [self!], from: "2024-01-01", waiting: 0 },
    });

    const result = await compareActivitiesTool.execute(
      { activityId1: "i300", sameRoute: true },
      "test-token",
    );

    const { same_route } = CompareActivitiesOutputSchema.parse(
      result.structuredContent,
    );
    expect(same_route?.runs).toHaveLength(40);
    expect(same_route?.total).toBe(45);
    expect(same_route?.history_note).toBeNull();
    expect(result.content[0]?.text).toContain("  5 older runs not listed");
  });

  it("names the history it searched when nothing matches", async () => {
    vi.mocked(loadRunStarts).mockResolvedValue({
      runs: runStarts(["i300", "i299"]),
      skipped: 0,
      history: { recent: [], from: "2024-01-01", waiting: 0 },
    });
    const result = await compareActivitiesTool.execute(
      { activityId1: "i300", sameRoute: true },
      "test-token",
    );
    expect(result.content[0]?.text).toBe(
      "Same route as i300: no earlier run on the same route among 1 GPS runs since 2024-01-01.",
    );
  });

  it("counts only the runs since the date the history is whole from", async () => {
    vi.mocked(loadRunStarts).mockResolvedValue({
      runs: [
        ...runStarts(["i300", "i299"]),
        { ...runStarts(["i299"])[0]!, id: "i90", date: "2023-05-01" },
      ],
      skipped: 0,
      history: { recent: [], from: "2024-01-01", waiting: 3 },
    });
    const result = await compareActivitiesTool.execute(
      { activityId1: "i300", sameRoute: true },
      "test-token",
    );
    expect(result.content[0]?.text).toContain(
      "among 1 GPS runs since 2024-01-01.",
    );
  });

  it("says it searched the recent runs only when the track directory cannot be used", async () => {
    const dir = await mkdtemp(join(tmpdir(), "compare-tracks-"));
    try {
      await writeFile(join(dir, "file"), "");
      vi.stubEnv("DATA_DIR", join(dir, "file"));
      vi.stubEnv("TRACK_INDEX", "on");
      vi.stubEnv("INTERVALS_API_KEY", "k");
      await expect(openTrackIndex()).rejects.toThrow();
      const actual =
        await vi.importActual<typeof import("../startClusters")>(
          "../startClusters",
        );
      vi.mocked(loadRunStarts).mockImplementation(actual.loadRunStarts);
      mockedGetActivityStreams.mockResolvedValue([
        { type: "time", data: [0, 600] },
        { type: "latlng", data: [37.79, 37.81], data2: [-122.39, -122.39] },
        { type: "distance", data: [0, 2224] },
      ] as IntervalsStream[]);
      vi.mocked(listActivities).mockResolvedValue([rows[1]!]);

      const result = await compareActivitiesTool.execute(
        { activityId1: "i300", sameRoute: true },
        "test-token",
      );

      const { same_route } = CompareActivitiesOutputSchema.parse(
        result.structuredContent,
      );
      expect(same_route?.history.scope).toBe("recent");
      expect(same_route?.history_note).toBeNull();
      expect(result.content[0]?.text).toBe(
        "Same route as i300: no earlier run on the same route among 0 GPS runs in the 180 days before 2026-06-20.",
      );
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("says plainly when no earlier run is on the route, without an error", async () => {
    vi.mocked(loadRunStarts).mockResolvedValue({
      runs: runStarts(["i300", "i299"]),
      skipped: 0,
    });

    const result = await compareActivitiesTool.execute(
      { activityId1: "i300", sameRoute: true },
      "test-token",
    );

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toBe(
      "Same route as i300: no earlier run on the same route among 1 GPS runs in the 180 days before 2026-06-20.",
    );
    const structured = CompareActivitiesOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.same_route).toMatchObject({
      runs: [],
      compared_with: null,
    });
    expect(structured.activity_1).toBeUndefined();
    expect(mockedGetActivity).toHaveBeenCalledTimes(1);
  });

  it("names the saved corridors a run without a match covered", async () => {
    const dir = await mkdtemp(join(tmpdir(), "compare-corridors-"));
    vi.stubEnv("DATA_DIR", dir);
    try {
      mockedGetActivityStreams.mockResolvedValue([
        { type: "time", data: [0, 300, 600] },
        {
          type: "latlng",
          data: [37.79, 37.8, 37.81],
          data2: [-122.39, -122.39, -122.39],
        },
        { type: "distance", data: [0, 1112, 2224] },
      ] as IntervalsStream[]);
      const added = await manageCorridorsTool.execute(
        {
          action: "add",
          name: "North road",
          activity: { id: "i300", from_km: 0.5, to_km: 1.5 },
        },
        "test-token",
      );
      expect("isError" in added).toBe(false);
      const hinted = async (id: string) => {
        vi.mocked(loadRunStarts).mockResolvedValue({
          runs: runStarts([id]),
          skipped: 0,
        });
        const result = await compareActivitiesTool.execute(
          { activityId1: id, sameRoute: true },
          "test-token",
        );
        return result.content[0]?.text;
      };
      expect(await hinted("i300")).toBe(
        "Same route as i300: no earlier run on the same route among 0 GPS runs in the 180 days before 2026-06-20, but it covered the saved corridor North road: get-corridor-efforts with this id compares it there.",
      );
      expect(await hinted("i299")).not.toContain("corridor");
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("says so when the run has no GPS track to match", async () => {
    vi.mocked(loadRunStarts).mockResolvedValue({
      runs: runStarts(["i299", "i250"]),
      skipped: 1,
    });

    const result = await compareActivitiesTool.execute(
      { activityId1: "i300", sameRoute: true },
      "test-token",
    );

    expect(result.isError).toBeUndefined();
    expect(result.content[0]?.text).toBe(
      "Same route as i300: i300 is not an outdoor run with a GPS track, so there is no route to match.",
    );
  });

  it("refuses sameRoute with activityId2, and neither", () => {
    const parse = (args: object) =>
      compareActivitiesTool.inputSchema.safeParse(args);
    expect(
      parse({ activityId1: "i1", activityId2: "i2", sameRoute: true }).error
        ?.issues[0]?.message,
    ).toMatch(/not both/);
    expect(parse({ activityId1: "i1" }).error?.issues[0]?.message).toMatch(
      /Send activityId2, or sameRoute: true/,
    );
    expect(parse({ activityId1: "i1", sameRoute: true }).success).toBe(true);
    expect(parse({ activityId1: "i1", activityId2: "i2" }).success).toBe(true);
  });
});

const round3 = (value: number) => Math.round(value * 1000) / 1000;

describe("compare-activities elevation and GAP sources (#509, #513)", () => {
  beforeEach(() => {
    mockedGetActivity.mockReset();
    mockedGetActivityStreams.mockReset();
    mockedGetActivityStreams.mockResolvedValue([]);
    mockedGetActivityFile.mockReset();
  });

  it("names the source of each side's elevation gain, with no note when they agree", () => {
    const result = buildComparison(
      fakeActivity({ use_elevation_correction: true }),
      { ...faster, use_elevation_correction: true } as IntervalsActivity,
    );
    expect(result.activity_1.elevation_source).toBe("corrected");
    expect(result.activity_2.elevation_source).toBe("corrected");
    expect(result.elevation_note).toBeNull();
  });

  it("says so when one gain is corrected and the other barometric", () => {
    const result = buildComparison(
      fakeActivity({ use_elevation_correction: true }),
      faster,
    );
    expect(result.activity_2.elevation_source).toBe("barometric");
    expect(result.elevation_note).toBe(
      "Activity 1's elevation gain is from corrected elevation and activity 2's from the recorded (barometric) altitude, so the two are not like for like.",
    );
  });

  it("reports no elevation gain, not 0 m, for an activity without elevation data", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      fakeActivity({ total_elevation_gain: null, trainer: true }),
    );
    mockedGetActivity.mockResolvedValueOnce(faster);

    const result = await compareActivitiesTool.execute(
      { activityId1: "i100", activityId2: "i200" },
      "test-token",
    );

    const structured = CompareActivitiesOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.activity_1?.elevation_gain_m).toBeNull();
    expect(structured.activity_1?.elevation_source).toBeNull();
    expect(structured.differences?.elevation_gain_m).toBeNull();
    expect(structured.elevation_note).toBeNull();
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("  Elevation: no elevation data");
    expect(text).toContain("  Elevation: 78 m (barometric)");
    // No difference line for elevation: only the two per-side lines.
    expect(text.match(/Elevation:/g)).toHaveLength(2);
  });

  it("names what each side's splits read, and notes a mixed pair", async () => {
    mockedGetActivity.mockResolvedValueOnce(
      fakeActivity({ use_elevation_correction: true, gap_model: "STRAVA_RUN" }),
    );
    mockedGetActivity.mockResolvedValueOnce(faster);
    mockedGetActivityStreams.mockImplementation(async (_key, id) => {
      const streams = syntheticStreams(kmLegs(6, () => 150));
      return id === "i100"
        ? withGaVelocity(withCorrectedAltitude(streams), 3.4)
        : streams;
    });

    const result = await compareActivitiesTool.execute(
      { activityId1: "i100", activityId2: "i200" },
      "test-token",
    );

    const km = CompareActivitiesOutputSchema.parse(
      result.structuredContent,
    ).km_comparison;
    expect(km).toMatchObject({
      basis: "gap",
      elevation_source_1: "corrected",
      elevation_source_2: "barometric",
      gap_model_1: "strava",
      gap_model_2: "minetti",
    });
    expect(km?.basis_note).toContain(
      "Activity 1's per-km elevation is from corrected elevation and activity 2's from the recorded (barometric) altitude",
    );
    expect(km?.basis_note).toContain(
      "Activity 1's grade-adjusted pace uses the Strava model and activity 2's the Minetti model",
    );
    expect(result.content[0]?.text).toContain(`Per-km note: ${km?.basis_note}`);
  });

  it("says that the table and intervals.icu's own numbers read two elevations (#682)", async () => {
    const corrected = { use_elevation_correction: true };
    mockedGetActivity.mockResolvedValueOnce(fakeActivity(corrected));
    mockedGetActivity.mockResolvedValueOnce({ ...faster, ...corrected });
    mockedGetActivityStreams.mockImplementation(async (_key, id) => {
      const streams = syntheticStreams(kmLegs(6, () => 150)).map((s) =>
        s.type === "altitude"
          ? {
              ...s,
              data: s.data.map(
                (_, i) => 10 + 8 * Math.abs(((i / 100) % 2) - 1),
              ),
            }
          : s,
      );
      return withCorrectedAltitude(streams, id === "i100" ? 4 : 1);
    });

    const result = await compareActivitiesTool.execute(
      { activityId1: "i100", activityId2: "i200" },
      "test-token",
    );

    const note = CompareActivitiesOutputSchema.parse(result.structuredContent)
      .km_comparison?.basis_note;
    expect(note).toMatch(
      /Activity 1's per-km table uses the recorded altitude \(\d+ m of climb\).*from the corrected elevation \(\d+ m\), so trust the table over them/,
    );
    expect(note).not.toContain("Activity 2's per-km table");
  });

  it("has no per-km note when both sides read the same source and model", async () => {
    mockedGetActivity.mockResolvedValueOnce(fakeActivity({}));
    mockedGetActivity.mockResolvedValueOnce(faster);
    mockedGetActivityStreams.mockImplementation(async () =>
      syntheticStreams(kmLegs(6, () => 150)),
    );

    const result = await compareActivitiesTool.execute(
      { activityId1: "i100", activityId2: "i200" },
      "test-token",
    );

    const km = CompareActivitiesOutputSchema.parse(
      result.structuredContent,
    ).km_comparison;
    expect(km).toMatchObject({
      elevation_source_1: "barometric",
      elevation_source_2: "barometric",
      gap_model_1: "minetti",
      gap_model_2: "minetti",
      basis_note: null,
    });
    expect(result.content[0]?.text).not.toContain("Per-km note:");
  });
});
