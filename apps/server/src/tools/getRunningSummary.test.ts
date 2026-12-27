import { beforeEach, describe, expect, it, vi } from "vitest";
import { handledNotFound, handledRateLimit } from "../__fixtures__";
import {
  buildFitFile,
  FIT_TYPES,
  fitFieldDescription,
} from "../__fixtures__/fitFile";
import activityFixture from "../__fixtures__/intervals/activity.json";
import activityIntervalsFixture from "../__fixtures__/intervals/activity-intervals.json";
import activityMultilap from "../__fixtures__/intervals/activity-multilap.json";
import multilapIntervals from "../__fixtures__/intervals/activity-multilap-intervals.json";
import sportSettingsRunFixture from "../__fixtures__/intervals/sport-settings-run.json";
import streamsFixture from "../__fixtures__/intervals/streams.json";
import {
  getActivity,
  getActivityFile,
  getActivityStreams,
  getSportSettings,
  type IntervalsActivity,
  type IntervalsGear,
  type IntervalsInterval,
  type IntervalsSportSettings,
  type IntervalsStream,
  listGear,
  listPlannedWorkouts,
} from "../intervalsClient";
import {
  formatRunningSummaryText,
  getRunningSummaryTool,
  mapRunningSummary,
} from "./getRunningSummary";
import { RunningSummaryOutputSchema } from "./outputs";

vi.mock("../intervalsClient", async () => {
  const actual =
    await vi.importActual<typeof import("../intervalsClient")>(
      "../intervalsClient",
    );
  return {
    ...actual,
    getActivity: vi.fn(),
    getActivityFile: vi.fn(),
    getActivityStreams: vi.fn(),
    getSportSettings: vi.fn(),
    listGear: vi.fn(),
    listPlannedWorkouts: vi.fn(),
  };
});

const mockedGetActivity = vi.mocked(getActivity);
const mockedGetActivityStreams = vi.mocked(getActivityStreams);
const mockedGetActivityFile = vi.mocked(getActivityFile);

/** A FIT file with HealthFit's session humidity (69%) and temperature. */
const HEALTHFIT_FILE = buildFitFile([
  fitFieldDescription(0, 3, "SESSION WEATHER HUMIDITY", FIT_TYPES.uint16),
  {
    global: 18,
    fields: [{ num: 57, type: FIT_TYPES.sint8, value: 22 }],
    devFields: [{ num: 3, devIndex: 0, type: FIT_TYPES.uint16, value: 6900 }],
  },
]);
const mockedGetSportSettings = vi.mocked(getSportSettings);
const mockedListGear = vi.mocked(listGear);
const mockedEvents = vi.mocked(listPlannedWorkouts);

/** Synthetic gear list: the run fixture's gear id, owned by its athlete "i0". */
const GEAR: IntervalsGear[] = [
  { id: "71459", name: "Trainer A", type: "Shoes", athlete_id: "i0" },
];

// The 10 minute fixture streams cannot lose both a warm-up and a cool-down.
const runActivity = {
  ...activityFixture,
  icu_cooldown_time: 0,
} as unknown as IntervalsActivity;
const sportSettingsRun =
  sportSettingsRunFixture as unknown as IntervalsSportSettings;

/** The run fixture with its intervals merged in, as `getActivity(..., {intervals: true})` returns it. */
const runActivityWithIntervals: IntervalsActivity = {
  ...runActivity,
  icu_intervals: activityIntervalsFixture.icu_intervals,
};

/** The run with a synthetic LTHR_UP and HR recovery, in intervals.icu's shapes. */
const runWithAchievement: IntervalsActivity = {
  ...runActivityWithIntervals,
  icu_achievements: [
    {
      id: "lthr",
      type: "LTHR_UP",
      message: "1h at 172 bpm",
      value: 172,
      secs: null,
      point: { start_index: 3038, end_index: 6638, secs: 3600, value: 172 },
    },
  ],
  icu_hrr: {
    start_index: 1200,
    end_index: 1260,
    start_time: 1200,
    end_time: 1260,
    start_bpm: 170,
    end_bpm: 140,
    average_watts: null,
    hrr: 30,
  },
};

const multilapActivityWithIntervals: IntervalsActivity = {
  ...(activityMultilap as unknown as IntervalsActivity),
  icu_intervals:
    multilapIntervals.icu_intervals as unknown as IntervalsInterval[],
};

const rideActivity: IntervalsActivity = {
  id: "i555",
  name: "Crit Practice",
  type: "Ride",
  start_date_local: "2026-09-20T09:00:00",
  icu_intervals: [],
} as unknown as IntervalsActivity;

describe("mapRunningSummary", () => {
  it("maps the base run fixture: get-activity fields plus assessments and laps", () => {
    const summary = mapRunningSummary(
      runActivityWithIntervals,
      sportSettingsRun,
    );

    // get-activity's own fields carry through unchanged.
    expect(summary.id).toBe("i189807578");
    expect(summary.type).toBe("Run");
    expect(summary.pace_min_per_km).toBe("4:55");
    expect(summary.average_cadence_spm).toBe(166);
    expect(summary.hr_zones).toHaveLength(5);

    // Run-specific additions.
    expect(summary.cadence_assessment).toBe(
      "166 spm on average; cadence rises with pace, so this is not a grade",
    );
    expect(summary.dynamics_assessment).toEqual({
      // average_vertical_oscillation 108.36414 -> 108mm, at/above the 100mm target.
      vertical_oscillation: "high - at or above the 100 mm target",
      // average_stance_time 233.21266 -> 233ms, within 200-260ms.
      ground_contact_time: "good - within the 200-260 ms target range",
    });
    expect(summary.hr_zone_summary).toEqual({
      source: "activity",
      total_seconds: 2374,
      zones: [
        { zone: 1, min_bpm: 0, max_bpm: 142, seconds: 103, percent: 4.3 },
        { zone: 2, min_bpm: 142, max_bpm: 154, seconds: 146, percent: 6.1 },
        { zone: 3, min_bpm: 154, max_bpm: 163, seconds: 330, percent: 13.9 },
        { zone: 4, min_bpm: 163, max_bpm: 171, seconds: 1684, percent: 70.9 },
        { zone: 5, min_bpm: 171, max_bpm: 190, seconds: 111, percent: 4.7 },
      ],
    });
    expect(summary.hr_zone_note).toBeNull();
    expect(summary.laps).toHaveLength(2);
    expect(summary.laps[0]?.lap_index).toBe(1);
    // A run's laps carry pace per km, never per 100 m.
    expect(summary.laps[0]?.pace_min_per_100m).toBeNull();

    // No power block anywhere in the output.
    expect(summary).not.toHaveProperty("power");
    // `intervals` is dropped: `laps` carries the same icu_intervals
    // breakdown, and shipping both would duplicate it.
    expect(summary).not.toHaveProperty("intervals");
  });

  it("falls back to sport settings bounds when the activity has no icu_hr_zones", () => {
    const activity: IntervalsActivity = {
      ...runActivityWithIntervals,
      icu_hr_zones: null,
    };

    const summary = mapRunningSummary(activity, sportSettingsRun);

    expect(summary.hr_zone_summary?.source).toBe("sport_settings");
    expect(summary.hr_zone_summary?.zones.map((z) => z.max_bpm)).toEqual([
      142, 154, 163, 171, 190,
    ]);
  });

  it("omits the zone summary with a note when bounds and zone-time counts differ", () => {
    const activity: IntervalsActivity = {
      ...runActivityWithIntervals,
      icu_hr_zones: [150, 165, 180, 197],
    };

    const summary = mapRunningSummary(activity, sportSettingsRun);

    expect(summary.hr_zone_summary).toBeNull();
    expect(summary.hr_zone_note).toContain("do not match");
  });

  it("omits the zone summary with a note when no bounds are available at all", () => {
    const activity: IntervalsActivity = {
      ...runActivityWithIntervals,
      icu_hr_zones: null,
    };

    const summary = mapRunningSummary(activity, null);

    expect(summary.hr_zone_summary).toBeNull();
    expect(summary.hr_zone_note).toBe(
      "HR zone bounds are unavailable; recorded zone times could not be labelled.",
    );
  });

  it("maps the multi-lap fixture with all 18 intervals as laps", () => {
    const summary = mapRunningSummary(
      multilapActivityWithIntervals,
      sportSettingsRun,
    );

    expect(summary.laps).toHaveLength(18);
    expect(summary.cadence_assessment).toBe(
      "168 spm on average; cadence rises with pace, so this is not a grade",
    );
    expect(summary.dynamics_assessment).toEqual({
      vertical_oscillation: "high - at or above the 100 mm target",
      ground_contact_time: "good - within the 200-260 ms target range",
    });
    expect(summary.hr_zone_summary?.zones.map((z) => z.percent)).toEqual([
      4.4, 6.5, 11.2, 43.4, 34.4,
    ]);
  });

  it("leaves dynamics_assessment null when the activity has no running dynamics", () => {
    const activity: IntervalsActivity = {
      ...runActivityWithIntervals,
      average_stance_time: null,
    };

    const summary = mapRunningSummary(activity, sportSettingsRun);

    expect(summary.running_dynamics).toBeNull();
    expect(summary.dynamics_assessment).toBeNull();
  });
});

describe("formatRunningSummaryText", () => {
  it("includes the assessment and HR zone lines, and caps laps at 20 with a remainder note", () => {
    const summary = mapRunningSummary(
      multilapActivityWithIntervals,
      sportSettingsRun,
    );
    // Pad laps past the 20-line cap without needing a bigger fixture.
    const padded = {
      ...summary,
      laps: [...summary.laps, ...summary.laps],
    };

    const text = formatRunningSummaryText(padded);

    expect(text).toContain("Cadence assessment: 168 spm on average");
    expect(text).toContain("Dynamics assessment: VO high");
    expect(text).toContain("HR zones: Z1 up to 142");
    expect(text).toContain(
      "Laps (lap moving times are intervals.icu's own per lap and can differ from the activity's):",
    );
    expect(text).toContain(
      "(16 more: get-activity-laps with fromLap 21 lists the rest)",
    );
    expect(text).not.toContain("🏃");
    expect(text).not.toContain("Strava");
  });

  it("prints the achievements after the metrics and the HR recovery after the load", () => {
    const lines = formatRunningSummaryText(
      mapRunningSummary(runWithAchievement, sportSettingsRun),
    ).split("\n");

    expect(lines[2]).toBe(
      "Achievements: Run LTHR up: 172 bpm estimated (1h at 172 bpm)",
    );
    expect(lines[3]).toMatch(/^Load: /);
    expect(lines[4]).toBe(
      "HR recovery: 170 to 140 bpm in 60 s (drop 30 bpm), from 20:00",
    );
  });

  it("prints feel with intervals.icu's scale, so 1 does not read as the worst", () => {
    const summary = mapRunningSummary(
      { ...runActivityWithIntervals, feel: 1 },
      sportSettingsRun,
    );
    const loadLine = formatRunningSummaryText(summary)
      .split("\n")
      .find((l) => l.startsWith("Load:"));

    expect(loadLine).toMatch(/, feel 1 \(1 strongest to 5 weakest\)$/);
  });

  it("says a training load is missing on the load line (#580)", () => {
    const text = formatRunningSummaryText(
      mapRunningSummary(
        {
          ...runActivityWithIntervals,
          icu_training_load: null,
          pace_load: 71,
        },
        sportSettingsRun,
      ),
    );

    expect(text).toMatch(/^Load: training load missing, .*pace load 71/m);
  });

  it("renders an open-ended top zone bound as N+ rather than N-null", () => {
    const summary = mapRunningSummary(
      multilapActivityWithIntervals,
      sportSettingsRun,
    );
    const withOpenTopZone = {
      ...summary,
      hr_zone_summary: summary.hr_zone_summary && {
        ...summary.hr_zone_summary,
        zones: summary.hr_zone_summary.zones.map((z, i, zones) =>
          i === zones.length - 1 ? { ...z, max_bpm: null } : z,
        ),
      },
    };

    const text = formatRunningSummaryText(withOpenTopZone);

    expect(text).toMatch(/Z5 \d+\+/);
    expect(text).not.toContain("null");
  });
});

describe("getRunningSummaryTool.execute", () => {
  beforeEach(() => {
    mockedGetActivity.mockReset();
    mockedGetSportSettings.mockReset();
    mockedListGear.mockReset();
    mockedEvents.mockReset();
    mockedListGear.mockResolvedValue(GEAR);
    mockedGetActivityStreams.mockReset();
    mockedGetActivityStreams.mockResolvedValue(
      streamsFixture as unknown as IntervalsStream[],
    );
    mockedGetActivityFile.mockReset();
    mockedGetActivityFile.mockResolvedValue(HEALTHFIT_FILE);
  });

  describe("the planned workout (#587)", () => {
    const run = async (extra: Partial<IntervalsActivity>) => {
      mockedGetActivity.mockResolvedValueOnce({
        ...runActivityWithIntervals,
        start_date_local: "2026-03-05T07:00:00",
        ...extra,
      });
      mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);
      const result = await getRunningSummaryTool.execute({ id: "i1" }, "key");
      expect(result.isError).toBeUndefined();
      const text = result.content[0]!.text;
      return {
        text,
        line: text.split("\n").filter((l) => l.startsWith("Planned:")),
        planned: RunningSummaryOutputSchema.parse(result.structuredContent)
          .planned,
      };
    };
    const workout = (extra: object = {}) => ({
      id: 7,
      start_date_local: "2026-03-05T00:00:00",
      type: "Run",
      name: "Easy 10 km",
      description: "Keep it easy, 5:40 to 6:10.",
      distance: 10_000,
      moving_time: 3600,
      icu_training_load: 50,
      workout_doc: { steps: [{ distance: 10_000, intensity: "active" }] },
      ...extra,
    });

    it("gives the plan on one line, with the load ratio named as load", async () => {
      mockedEvents.mockResolvedValue([workout({ id: 6 }), workout()]);
      const { line, planned } = await run({
        paired_event_id: 7,
        compliance: 119.6,
        icu_training_load: 60,
      });
      expect(mockedEvents).toHaveBeenCalledExactlyOnceWith("key", {
        oldest: "2026-02-26",
        newest: "2026-03-12",
      });
      expect(line).toEqual([
        'Planned: "Easy 10 km", 10 km, 1:00:00, load 50, actual load was 120% of planned (load only, not pace). Steps: 10 km. No main step has a set target; any target is in the text. Plan description: "Keep it easy, 5:40 to 6:10."',
      ]);
      expect(planned).toMatchObject({
        status: "found",
        reason: null,
        workout: {
          event_id: 7,
          planned_distance_km: 10,
          target_source: "text",
          load_vs_planned_pct: 120,
          warning: null,
        },
      });
    });

    it("names the planned day of a moved run, and a distance that disagrees with the name", async () => {
      mockedEvents.mockResolvedValue([
        workout({
          start_date_local: "2026-03-03T00:00:00",
          distance: 6000,
          workout_doc: {
            steps: [
              {
                distance: 6000,
                intensity: "active",
                pace: { start: 340, end: 370, units: "secs/km" },
              },
            ],
          },
        }),
      ]);
      const { line, planned } = await run({
        paired_event_id: 7,
        icu_training_load: null,
        compliance: 0,
      });
      expect(line[0]).toContain('"Easy 10 km" (planned for 2026-03-03), 6 km');
      expect(line[0]).toContain("The name says 10 km");
      // Every main step has a target, so the description adds nothing; with no
      // load on the run, a ratio of 0 would be false.
      expect(planned?.workout).toMatchObject({
        description: null,
        load_vs_planned_pct: null,
      });
      expect(line[0]).not.toContain("of planned");
    });

    it("gives no load ratio when the workout has no planned load", async () => {
      mockedEvents.mockResolvedValue([workout({ icu_training_load: null })]);
      const { line, planned } = await run({
        paired_event_id: 7,
        icu_training_load: 60,
        compliance: 0,
      });
      expect(planned?.workout?.load_vs_planned_pct).toBeNull();
      expect(line[0]).not.toContain("actual load");
    });

    it("sends no calendar read for a run with no paired workout", async () => {
      const { line, planned } = await run({ paired_event_id: null });
      expect(mockedEvents).not.toHaveBeenCalled();
      expect(line).toEqual(["Planned: not linked to a planned workout"]);
      expect(planned).toMatchObject({ status: "not_paired", workout: null });
    });

    it("keeps the summary when the calendar read fails", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      mockedEvents.mockRejectedValue(handledRateLimit("listPlannedWorkouts"));
      const { line, text, planned } = await run({ paired_event_id: 7 });
      expect(planned?.status).toBe("unavailable");
      expect(line[0]).toContain("rate limit was reached");
      expect(text).toContain("HR zones:");
      errorSpy.mockRestore();
    });
  });

  it("reports the temperature, and the humidity and dew point from the FIT file", async () => {
    mockedGetActivity.mockResolvedValueOnce(runActivityWithIntervals);
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    expect(mockedGetActivityFile).toHaveBeenCalledWith("key", "i189807578");
    const structured = RunningSummaryOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.weather).toEqual({
      temperature_c: 22,
      temperature_source: "file",
      feels_like_c: null,
      humidity_pct: 69,
      dew_point_c: 16.1,
      wind_speed_kmh: null,
      wind_gust_kmh: null,
      wind_from_deg: null,
      wind_from: null,
      headwind_pct: null,
      tailwind_pct: null,
      max_rain_mm_per_h: null,
    });
    expect(result.content[0]?.text).toContain(
      "Weather: 22 °C, humidity 69%, dew point 16.1 °C (activity file)",
    );
  });

  it("adds intervals.icu's wind and rain to the weather line (#595)", async () => {
    mockedGetActivity.mockResolvedValueOnce({
      ...runActivityWithIntervals,
      average_wind_speed: 5,
      average_wind_gust: 10,
      prevailing_wind_deg: 180,
      headwind_percent: 40,
      tailwind_percent: 35,
      max_rain: 1.2,
    });
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    expect(
      RunningSummaryOutputSchema.parse(result.structuredContent).weather,
    ).toMatchObject({ wind_speed_kmh: 18, max_rain_mm_per_h: 1.2 });
    expect(result.content[0]?.text).toContain(
      "(activity file); modelled wind 18 km/h from the S, gusts 36 km/h, headwind 40%, tailwind 35%, crosswind 25%, rain up to 1.2 mm/h",
    );
  });

  it("keeps the file's temperature, with no humidity, when the file read fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockedGetActivity.mockResolvedValueOnce(runActivityWithIntervals);
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);
    mockedGetActivityFile.mockRejectedValueOnce(handledNotFound("file"));

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    expect(result.isError).toBeUndefined();
    const structured = RunningSummaryOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.weather).toMatchObject({
      temperature_c: 22,
      humidity_pct: null,
      dew_point_c: null,
    });
    errorSpy.mockRestore();
  });

  it("reads no file for an activity that was not a FIT upload", async () => {
    mockedGetActivity.mockResolvedValueOnce({
      ...runActivityWithIntervals,
      file_type: null,
      average_temp: null,
    });
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    expect(mockedGetActivityFile).not.toHaveBeenCalled();
    expect(result.structuredContent?.weather).toBeNull();
    expect(result.content[0]?.text).not.toContain("Weather:");
  });

  describe("decoupling on a rep session (#582)", () => {
    const interval = (distance: number, moving_time: number) =>
      ({
        distance,
        moving_time,
        average_speed: distance / moving_time,
      }) as unknown as IntervalsInterval;
    const easy = interval(2000, 720);
    const jog = interval(400, 160);
    const rep = interval(1000, 240);
    const summaryOf = async (
      icu_intervals: IntervalsInterval[],
      extra: Partial<IntervalsActivity> = {},
    ) => {
      mockedGetActivity.mockResolvedValueOnce({
        ...runActivityWithIntervals,
        ...extra,
        icu_intervals,
      });
      mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);
      const result = await getRunningSummaryTool.execute(
        { id: "i189807578" },
        "key",
      );
      return {
        text: result.content[0]?.text ?? "",
        data: result.structuredContent,
      };
    };
    const session = [easy, rep, jog, rep, jog, rep, easy];

    it("keeps the number, drops the band word and says why", async () => {
      const { text, data } = await summaryOf(session);
      expect(data?.decoupling_pct).toEqual(expect.any(Number));
      expect(data?.aerobic_note).toContain("This is a rep session");
      expect(text).toMatch(/decoupling [+-]?\d+(\.\d)?%, EF/);
      expect(text).toContain("This is a rep session");
    });

    it("does the same for a time trial, with its own note (#662)", async () => {
      const work = (distance: number, moving_time: number) => ({
        ...interval(distance, moving_time),
        type: "WORK",
      });
      const { text, data } = await summaryOf([
        work(1600, 570),
        { ...interval(420, 160), type: "RECOVERY" },
        work(5000, 1330),
        work(1650, 610),
      ]);
      expect(data?.aerobic_note).toContain("This run holds one hard effort");
      expect(data?.aerobic_note).not.toContain("rep session");
      expect(text).toMatch(/decoupling [+-]?\d+(\.\d)?%, EF/);
    });

    it("says it beside intervals.icu's own number too", async () => {
      const { text } = await summaryOf(session, {
        decoupling: 6.4,
        icu_efficiency_factor: 1.4,
      });
      expect(text).toMatch(/^Aerobic: This is a rep session/m);
    });

    it("says it next to why the efficiency factor is missing", () => {
      const summary = mapRunningSummary(
        {
          ...runActivityWithIntervals,
          icu_intervals: session,
          decoupling: 6.4,
        },
        sportSettingsRun,
        null,
        { result: null, note: "not computed: the activity has no streams" },
      );
      expect(summary.aerobic_note).toMatch(
        /^not computed: the activity has no streams\. This is a rep session/,
      );
    });

    it("keeps the band on a steady run with 1 km auto-laps", async () => {
      const { text, data } = await summaryOf(
        [300, 296, 304, 299, 301, 270].map((s) => interval(1000, s)),
      );
      expect(text).toMatch(/decoupling [+-]?\d+(\.\d)?% \(\w+\)/);
      expect(data?.aerobic_note ?? "").not.toContain("rep session");
    });
  });

  it("computes decoupling and efficiency factor from the streams when intervals.icu has none, marked computed", async () => {
    mockedGetActivity.mockResolvedValueOnce(runActivityWithIntervals);
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    const structured = RunningSummaryOutputSchema.parse(
      result.structuredContent,
    );
    expect(mockedGetActivityStreams).toHaveBeenCalledTimes(1);
    expect(structured.decoupling_source).toBe("computed");
    expect(structured.efficiency_factor_source).toBe("computed");
    expect(structured.decoupling_pct).toEqual(expect.any(Number));
    // Metres per minute per beat: a 5 min/km run at about 160 bpm is ~1.2.
    expect(structured.efficiency_factor).toBeGreaterThan(0.8);
    expect(structured.efficiency_factor).toBeLessThan(2);
    const text = result.content[0]?.text ?? "";
    expect(text).toMatch(
      /^Aerobic \(computed from the streams, (grade-adjusted|raw pace, no elevation data)[^;]*; intervals\.icu has none\): decoupling [+-]?\d+(\.\d)?% \(\w+\), EF \d\.\d+ m\/min per beat\./m,
    );
    // Not on the load line, which is intervals.icu's.
    const loadLine = text.split("\n").find((line) => line.startsWith("Load:"));
    expect(loadLine).not.toContain("decoupling");
  });

  it("names the elevation source and GAP model of the values it computed (#509)", async () => {
    mockedGetActivity.mockResolvedValueOnce(runActivityWithIntervals);
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    const structured = RunningSummaryOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.aerobic_basis).toBe("gap");
    // The fixture's streams have no GAP speed and no corrected altitude.
    expect(structured.gap_model).toBe("minetti");
    expect(structured.elevation_source).toBe("barometric");
    const text = result.content[0]?.text ?? "";
    expect(text).toContain(
      "grade-adjusted, Minetti GAP model, the recorded (barometric) altitude; intervals.icu has none",
    );
  });

  it("names no source when the values are intervals.icu's own (#509)", async () => {
    mockedGetActivity.mockResolvedValueOnce({
      ...runActivityWithIntervals,
      decoupling: 3.1,
      icu_efficiency_factor: 1.4,
    } as IntervalsActivity);
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    const structured = RunningSummaryOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.elevation_source).toBeNull();
    expect(structured.elevation_note).toBeNull();
    expect(structured.gap_model).toBeNull();
    expect(structured.gap_note).toBeNull();
  });

  it("keeps intervals.icu's own decoupling and efficiency factor and reads no streams when it has both", async () => {
    mockedGetActivity.mockResolvedValueOnce({
      ...runActivityWithIntervals,
      decoupling: 2.34,
      icu_efficiency_factor: 1.456,
    });
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    const structured = RunningSummaryOutputSchema.parse(
      result.structuredContent,
    );
    expect(mockedGetActivityStreams).not.toHaveBeenCalled();
    expect(structured.decoupling_pct).toBe(2.3);
    expect(structured.decoupling_source).toBe("intervals.icu");
    expect(structured.efficiency_factor_source).toBe("intervals.icu");
    expect(structured.aerobic_basis).toBeNull();
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("decoupling 2.3%, EF 1.46");
    expect(text).not.toContain("Aerobic");
  });

  it("says why a missing decoupling was not computed when the activity has no streams", async () => {
    mockedGetActivity.mockResolvedValueOnce(runActivityWithIntervals);
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);
    mockedGetActivityStreams.mockResolvedValueOnce([]);

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    expect(result.isError).toBeUndefined();
    const structured = RunningSummaryOutputSchema.parse(
      result.structuredContent,
    );
    expect(structured.decoupling_pct).toBeNull();
    expect(structured.decoupling_source).toBeNull();
    expect(structured.aerobic_note).toBe(
      "not computed: the activity has no streams",
    );
    expect(result.content[0]?.text).toContain(
      "Aerobic: not computed: the activity has no streams",
    );
  });

  it("fails on a rate limit from the stream read rather than reading it as no streams", async () => {
    mockedGetActivity.mockResolvedValueOnce(runActivityWithIntervals);
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);
    mockedGetActivityStreams.mockRejectedValueOnce(
      handledRateLimit("getActivityStreams"),
    );

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    expect(result.isError).toBe(true);
  });

  it("names the gear and reports achievements and HR recovery", async () => {
    mockedGetActivity.mockResolvedValueOnce(runWithAchievement);
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    expect(mockedListGear).toHaveBeenCalledWith("key");
    expect(result.structuredContent?.gear_name).toBe("Trainer A");
    expect(result.content[0]?.text).toContain("Gear: Trainer A [71459]");
    expect(result.structuredContent?.achievements).toHaveLength(1);
    expect(result.structuredContent?.hr_recovery?.drop_bpm).toBe(30);
    expect(
      RunningSummaryOutputSchema.safeParse(result.structuredContent).success,
    ).toBe(true);
  });

  it("keeps the gear id alone when the gear read fails", async () => {
    mockedGetActivity.mockResolvedValueOnce(runActivityWithIntervals);
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);
    mockedListGear.mockRejectedValueOnce(handledRateLimit("listGear"));

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.gear_name).toBeNull();
    expect(result.content[0]?.text).toContain("Gear: 71459");
  });

  it("fetches the activity with intervals and Run sport settings, returning structured content", async () => {
    mockedGetActivity.mockResolvedValueOnce(runActivityWithIntervals);
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    expect(mockedGetActivity).toHaveBeenCalledWith("key", "i189807578");
    expect(mockedGetSportSettings).toHaveBeenCalledWith("key", "Run");
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.id).toBe("i189807578");
    expect(result.structuredContent?.laps).toHaveLength(2);
    expect(result.structuredContent?.cadence_assessment).toBe(
      "166 spm on average; cadence rises with pace, so this is not a grade",
    );
  });

  it("rejects a non-run activity, naming the type and pointing to get-activity", async () => {
    mockedGetActivity.mockResolvedValueOnce(rideActivity);
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);

    const result = await getRunningSummaryTool.execute({ id: "i555" }, "key");

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Ride");
    expect(result.content[0]?.text).toContain("get-activity");
    // Rejected before the gear read.
    expect(mockedListGear).not.toHaveBeenCalled();
  });

  it("degrades to a null hr_zone_summary when sport settings fail, without failing the call", async () => {
    const activity: IntervalsActivity = {
      ...runActivityWithIntervals,
      icu_hr_zones: null,
    };
    mockedGetActivity.mockResolvedValueOnce(activity);
    mockedGetSportSettings.mockRejectedValueOnce(
      handledNotFound("getSportSettings"),
    );

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.hr_zone_summary).toBeNull();
  });

  it("fails with the notFound text on a genuine 404", async () => {
    mockedGetActivity.mockRejectedValueOnce(
      handledNotFound("getActivity for ID i0"),
    );
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);

    const result = await getRunningSummaryTool.execute({ id: "i0" }, "key");

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("❌");
    expect(result.content[0]?.text).toContain("i0 was not found");
  });

  it("renders the rate-limit window on a RateLimitError", async () => {
    mockedGetActivity.mockRejectedValueOnce(
      handledRateLimit("getActivity for ID i189807578"),
    );
    mockedGetSportSettings.mockResolvedValueOnce(sportSettingsRun);

    const result = await getRunningSummaryTool.execute(
      { id: "i189807578" },
      "key",
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Rate limit");
  });
});
