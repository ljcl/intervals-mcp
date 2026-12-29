import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ActivityDetailOutputSchema,
  ActivityListOutputSchema,
  AthleteStatsOutputSchema,
  AthleteZonesOutputSchema,
  BestEffortsOutputSchema,
  CompareActivitiesOutputSchema,
  RunningSummaryOutputSchema,
  TrainingLoadOutputSchema,
} from "./outputs";

describe("schemas align with the real tool rawObjects", () => {
  it("AthleteStatsOutputSchema matches the athlete-stats object", () => {
    const runs = {
      runs: 2,
      distance_km: 14.07,
      moving_time_s: 4277,
      moving_time: "1:11:17",
      elevation_gain_m: 156,
      load: 93,
      load_missing: 0,
      average_pace_min_per_km: "5:04",
      calories: 1030,
      calories_missing: 0,
      longest_run: { id: "i1", date: "2026-09-24", distance_km: 8.03 },
    };
    const empty = {
      total: {
        count: 0,
        moving_time_s: 0,
        load: 0,
        load_missing: 0,
        calories: 0,
        calories_missing: 0,
      },
      by_type: {},
    };
    const response = {
      this_week: runs,
      last_4_weeks: runs,
      this_month: runs,
      ytd: runs,
      last_year_to_date: runs,
      all_sports: {
        this_week: {
          total: {
            count: 3,
            moving_time_s: 7627,
            load: 111,
            load_missing: 0,
            calories: 1030,
            calories_missing: 1,
          },
          by_type: {
            Run: {
              count: 2,
              moving_time_s: 4277,
              distance_km: 14.07,
              load: 93,
              calories: 1030,
            },
            WeightTraining: {
              count: 1,
              moving_time_s: 3350,
              distance_km: null,
              load: 18,
              calories: null,
            },
          },
        },
        last_4_weeks: empty,
        this_month: empty,
        ytd: empty,
        last_year_to_date: { total: empty.total },
      },
      units: { distance: "km", pace: "min/km", time: "s", elevation: "m" },
    };
    expect(AthleteStatsOutputSchema.safeParse(response).success).toBe(true);

    const badDistance = structuredClone(response);
    badDistance.all_sports.this_week.by_type.WeightTraining = {
      ...response.all_sports.this_week.by_type.WeightTraining,
      distance_km: "n/a" as unknown as null,
    };
    expect(AthleteStatsOutputSchema.safeParse(badDistance).success).toBe(false);
  });

  it("TrainingLoadOutputSchema matches the training-load result object", () => {
    const result = {
      period: {
        days: 28,
        start_date: "2026-05-09",
        end_date: "2026-06-06",
        ends_today: true,
      },
      run_only: false,
      source: "intervals.icu",
      current: { date: "2026-06-06", ctl: 42.1, atl: 38.4, tsb: 3.7 },
      activity_types_included: ["Run", "WeightTraining"],
      totals: {
        runs: 8,
        distance_km: 64.2,
        time_s: 21960,
        time_hours: 6.1,
        elevation_m: 420,
        load: 540,
        hr_zone_s: [1200, 1800, 900, 600, 300],
        intensity: { easy_pct: 50, moderate_pct: 15, hard_pct: 35 },
        hr_zone_runs_left_out: 1,
      },
      averages: {
        runs_per_week: 2,
        distance_km_per_week: 16.05,
        time_hours_per_week: 1.53,
      },
      trend: "stable",
      steady_runs: {
        judged: 4,
        above_easy: 1,
        limit_pct: 50,
        left_out: {
          races: 1,
          rep_sessions: 2,
          no_zone_times: 0,
          other_zone_count: 0,
          heart_rate_ignored: 0,
        },
        temperature_source: null,
        runs: [
          {
            id: "i1",
            date: "2026-06-20",
            name: "Easy 10 km",
            distance_km: 10,
            above_easy_pct: 62.5,
            avg_hr: 158,
            pace_min_per_km: "5:40",
            temperature_c: null,
          },
        ],
      },
      efficiency_trend: {
        earlier: {
          ef: 1.2,
          runs: 3,
          from_week: "2026-04-13",
          to_week: "2026-04-27",
          temperature_c: 11,
          temperature_source: "file",
          temperature_runs: 3,
        },
        later: {
          ef: 1.25,
          runs: 2,
          from_week: "2026-05-04",
          to_week: "2026-05-11",
          temperature_c: null,
          temperature_source: null,
          temperature_runs: 0,
        },
        change_pct: 4.2,
        temperature_change_c: null,
        temperature_not_compared:
          "The temperatures cannot be compared: no run in the later half has one.",
        weather_note: null,
      },
      long_run_trend: {
        earlier: {
          runs: 1,
          from_date: "2026-04-19",
          to_date: "2026-04-19",
          distance_km: 18,
          efficiency: 1.2,
          efficiency_runs: 1,
          drift_pct: 6.1,
          drift_runs: 1,
          temperature_c: 11,
          temperature_source: "file",
          temperature_runs: 1,
        },
        later: {
          runs: 1,
          from_date: "2026-05-03",
          to_date: "2026-05-03",
          distance_km: 22,
          efficiency: null,
          efficiency_runs: 0,
          drift_pct: null,
          drift_runs: 0,
          temperature_c: null,
          temperature_source: null,
          temperature_runs: 0,
        },
        distance_change_km: 4,
        efficiency_change_pct: null,
        drift_change_pts: null,
        temperature_basis: "all",
        temperature_change_c: null,
        temperature_not_compared:
          "The temperatures cannot be compared: no run in the later half has one.",
        weather_note: null,
      },
      long_run_temperature_source: "file",
      weekly_breakdown: [
        {
          week_starting: "2026-05-11",
          runs: 3,
          distance_km: 24.1,
          time_s: 7920,
          time_hours: 2.2,
          time_formatted: "2h 12m",
          elevation_m: 150,
          load: 210,
          load_by_type: { Run: 180, WeightTraining: 30 },
          hr_zone_s: [1200, 1800, 900, 600, 300],
          intensity: { easy_pct: 50, moderate_pct: 15, hard_pct: 35 },
          long_run_km: 12.4,
          long_run_id: "123",
          long_run_pct: 51.5,
          long_run: {
            date: "2026-05-11",
            pace_min_per_km: "5:30",
            gap_min_per_km: "5:24",
            avg_hr: 148,
            efficiency: 1.25,
            temperature_c: null,
            race: false,
            rep_session: false,
            drift_pct: null,
            drift_note: "the activity has no streams",
          },
          efficiency: 1.25,
          efficiency_runs: 1,
          activities: [
            {
              id: "123",
              name: "Morning Run",
              date: "2026-05-11",
              distance_km: 8.03,
            },
          ],
        },
      ],
      warnings: [
        "Week of 2026-05-11: Volume spike: 54 km is 1.8 times the 30 km average of the previous 4 weeks",
      ],
      units: {
        load: "intervals.icu training load",
        distance: "km",
        time: "s",
        time_hours: "h",
        elevation: "m",
        efficiency: "m/min per beat",
      },
    };
    expect(TrainingLoadOutputSchema.safeParse(result).success).toBe(true);
  });

  it("RunningSummaryOutputSchema matches the running-summary object", () => {
    const summary = {
      id: "i123456",
      name: "Tempo Run",
      type: "Run",
      date: "2026-05-11",
      start_local: "2026-05-11T06:00:00",
      source: "OAUTH_CLIENT",
      is_strava_stub: false,
      indoor: false,
      device: "Watch7,5",
      distance_km: 10,
      moving_time_s: 3000,
      moving_time: "50:00",
      moving_time_source: "intervals.icu",
      elapsed_time_s: 3100,
      pace_min_per_km: "5:00",
      pace_min_per_100m: null,
      speed_kmh: null,
      gap_min_per_km: "4:55",
      gap_source: "intervals.icu",
      average_hr: 150,
      max_hr: 172,
      average_cadence_spm: 176,
      elevation_gain_m: 120,
      pool_length_m: null,
      lengths: null,
      swolf: null,
      distance_per_stroke_m: null,
      load: {
        training_load: 60,
        hr_load: 60,
        pace_load: null,
        trimp: 100,
        intensity: 90,
      },
      calories: 576,
      decoupling_pct: 2.1,
      decoupling_source: "intervals.icu",
      efficiency_factor: 1.5,
      efficiency_factor_source: "computed",
      aerobic_basis: "gap",
      aerobic_note: null,
      elevation_source: "corrected",
      elevation_note: null,
      gap_model: "strava",
      gap_note: null,
      rpe: 5,
      feel: 4,
      race: true,
      tags: ["club"],
      achievements: [],
      hr_recovery: null,
      hr_zones: [{ zone: 1, min_bpm: 0, max_bpm: 142, seconds: 60 }],
      pace_zone_seconds: null,
      running_dynamics: {
        stance_time_ms: 233,
        vertical_oscillation_mm: 90,
        vertical_ratio_pct: 7.2,
        step_length_mm: 1200,
        stride_m: 1.2,
      },
      intervals: null,
      gear_id: "g1",
      gear_name: "Pegasus",
      weather: {
        temperature_c: 18,
        temperature_source: "file",
        feels_like_c: null,
        humidity_pct: 87,
        dew_point_c: 15.8,
        wind_speed_kmh: null,
        wind_gust_kmh: null,
        wind_from_deg: null,
        wind_from: null,
        headwind_pct: null,
        tailwind_pct: null,
        max_rain_mm_per_h: null,
      },
      description: "Tempo run",
      units: {
        distance: "km",
        pace: "min/km",
        swim_pace: "min/100m",
        speed: "km/h",
        time: "s",
        hr: "bpm",
        elevation: "m",
        cadence: "spm",
        temp: "C",
      },
      cadence_assessment: "good",
      hr_zone_summary: {
        source: "activity",
        total_seconds: 60,
        zones: [
          { zone: 1, min_bpm: 0, max_bpm: 142, seconds: 60, percent: 100 },
        ],
      },
      hr_zone_note: null,
      dynamics_assessment: {
        vertical_oscillation: "good - under the 100 mm target",
        ground_contact_time: "good - within the 200-260 ms target range",
      },
      laps: [
        {
          lap_index: 1,
          type: "WORK",
          label: null,
          distance_km: 1,
          moving_time_s: 300,
          moving_time: "5:00",
          moving_time_source: "lap",
          moving_time_basis: "lap",
          elapsed_time_s: 300,
          pace_min_per_km: "5:00",
          gap_min_per_km: "4:55",
          gap_source: "intervals.icu",
          pace_min_per_100m: null,
          speed_kmh: null,
          average_hr: 150,
          max_hr: 160,
          average_cadence: 176,
          average_watts: null,
          elevation_gain_m: 10,
          average_gradient_pct: 1.2,
        },
      ],
    };
    expect(RunningSummaryOutputSchema.safeParse(summary).success).toBe(true);
  });

  it("ActivityDetailOutputSchema accepts a pool swim with achievements and HR recovery", () => {
    const detail = {
      id: "i123457",
      name: "Swim 1",
      type: "Swim",
      date: "2026-05-12",
      start_local: "2026-05-12T06:00:00",
      source: "OAUTH_CLIENT",
      is_strava_stub: false,
      indoor: false,
      device: null,
      distance_km: 1.5,
      moving_time_s: 1489,
      moving_time: "24:49",
      moving_time_source: "intervals.icu",
      elapsed_time_s: 1870,
      pace_min_per_km: null,
      pace_min_per_100m: "1:39",
      speed_kmh: null,
      gap_min_per_km: null,
      gap_source: "intervals.icu",
      average_hr: 149,
      max_hr: 165,
      average_cadence_spm: null,
      elevation_gain_m: null,
      pool_length_m: 50,
      lengths: 30,
      swolf: 33.8,
      distance_per_stroke_m: 2.78,
      load: {
        training_load: 31,
        hr_load: 31,
        pace_load: 73,
        trimp: 48.9,
        intensity: 82.7,
      },
      calories: 338,
      decoupling_pct: null,
      efficiency_factor: null,
      rpe: 6,
      feel: null,
      race: true,
      tags: ["club"],
      achievements: [
        {
          type: "LTHR_UP",
          message: "98% of 20m at 176 bpm",
          value: 172,
          duration_s: 1200,
          distance_m: null,
          watts: null,
          pace_mps: null,
        },
      ],
      hr_recovery: {
        drop_bpm: 13,
        start_bpm: 153,
        end_bpm: 140,
        window_s: 60,
        start_time_s: 1458,
      },
      hr_zones: [],
      pace_zone_seconds: null,
      running_dynamics: null,
      intervals: null,
      interval_count: null,
      gear_id: null,
      gear_name: null,
      weather: null,
      description: null,
      units: {
        distance: "km",
        pace: "min/km",
        swim_pace: "min/100m",
        speed: "km/h",
        time: "s",
        hr: "bpm",
        elevation: "m",
        cadence: "spm",
        temp: "C",
      },
    };
    expect(ActivityDetailOutputSchema.safeParse(detail).success).toBe(true);
  });

  it("ActivityListOutputSchema accepts an entry with achievement types", () => {
    const response = {
      oldest: "2026-05-01",
      newest: "2026-05-28",
      search: null,
      sort: "newest",
      history_note: null,
      strava_unchecked: 0,
      count: 1,
      matched: 1,
      truncated: false,
      units: {
        distance: "km",
        pace: "min/km",
        swim_pace: "min/100m",
        speed: "km/h",
        time: "s",
        hr: "bpm",
      },
      activities: [
        {
          id: "i123458",
          date: "2026-05-03",
          start_local: "2026-05-03T07:00:00",
          type: "Run",
          name: "Run 1",
          distance_km: 10,
          moving_time_s: 3000,
          moving_time: "50:00",
          pace_min_per_km: "5:00",
          pace_min_per_100m: null,
          speed_kmh: null,
          average_hr: 160,
          load: 80,
          calories: null,
          gear_id: null,
          source: "OAUTH_CLIENT",
          is_strava_stub: false,
          indoor: false,
          tags: [],
          race: false,
          achievement_types: ["LTHR_UP"],
          interval_summary: ["10x 4m57s 175bpm"],
        },
      ],
    };
    expect(ActivityListOutputSchema.safeParse(response).success).toBe(true);
  });

  it("CompareActivitiesOutputSchema matches the compare-activities object", () => {
    const side = {
      id: "111",
      name: "Run A",
      date: "2026-05-01",
      type: "Run",
      distance_km: 10,
      moving_time: "50:00",
      moving_time_s: 3000,
      moving_time_source: "intervals.icu",
      pace_min_per_km: "5:00",
      pace_min_per_100m: null,
      speed_kmh: null,
      gap_min_per_km: "4:58",
      gap_source: "intervals.icu",
      average_hr: 150,
      max_hr: 172,
      cadence_spm: 176,
      elevation_gain_m: 100,
      elevation_source: "corrected",
      load: 60,
      decoupling_pct: 3.5,
      efficiency_factor: 1.3,
      running_dynamics: {
        stance_time_ms: 230,
        vertical_oscillation_mm: 100,
        vertical_ratio_pct: 8.5,
        step_length_mm: 1200,
        stride_m: 1.2,
      },
      weather: {
        temperature_c: 16,
        temperature_source: "file",
        feels_like_c: null,
        humidity_pct: null,
        dew_point_c: null,
        wind_speed_kmh: null,
        wind_gust_kmh: null,
        wind_from_deg: null,
        wind_from: null,
        headwind_pct: null,
        tailwind_pct: null,
        max_rain_mm_per_h: null,
      },
    };
    const result = {
      units: {
        distance: "km",
        pace: "min/km",
        swim_pace: "min/100m",
        speed: "km/h",
        time: "s",
        hr: "bpm",
        elevation: "m",
        cadence: "spm",
      },
      activity_1: side,
      activity_2: { ...side, id: "222", name: "Run B" },
      differences: {
        distance_km: 0,
        pace_delta_sec_per_km: -10,
        pace_delta_min_per_km: "-0:10",
        pace_delta_interpretation: "faster",
        avg_hr: -2,
        cadence_spm: 1,
        elevation_gain_m: 5,
        weather: { temperature_c: 2, humidity_pct: null, dew_point_c: null },
      },
      weather_note: null,
      elevation_note: null,
      km_comparison: {
        basis: "gap",
        rows: [
          {
            km: 1,
            pace_1_min_per_km: "5:00",
            pace_2_min_per_km: "4:50",
            pace_delta_sec_per_km: -10,
            hr_1: 150,
            hr_2: 148,
            hr_delta_bpm: -2,
            efficiency_1: 1.333,
            efficiency_2: 1.401,
            efficiency_delta_pct: 5.1,
          },
        ],
        verdict: null,
        efficiency_gap_first_km_pct: null,
        efficiency_gap_last_km_pct: null,
        hr_gap_first_km_bpm: null,
        hr_gap_last_km_bpm: null,
        interpretation:
          "No verdict: fewer than 3 full km have heart rate in both runs.",
        elevation_source_1: "corrected",
        elevation_source_2: "barometric",
        gap_model_1: "strava",
        gap_model_2: "minetti",
        basis_note: null,
      },
      km_comparison_note: null,
      efficiency: {
        activity_1: 1.333,
        activity_2: 1.358,
        change_percent: 1.9,
        interpretation: "unchanged",
        note: "Efficiency factor in metres per minute per heartbeat. Higher is better.",
      },
      warnings: ["Activity 1 (Run A) is not a running activity (Ride)"],
    };
    expect(CompareActivitiesOutputSchema.safeParse(result).success).toBe(true);
  });

  it("BestEffortsOutputSchema matches the best-efforts response in both modes", () => {
    const entry = {
      rank: 1,
      time_seconds: 1080,
      time_formatted: "18:00",
      pace_min_per_km: "3:36",
      distance_m: 5000,
      date: "2026-05-01",
      activity_id: "i123",
      activity_name: "5K Race",
      race: true,
      start_km: null,
      end_km: null,
      stopped_seconds: null,
    };
    const windowResponse = {
      mode: "window",
      window: { id: "1y", oldest: "2025-09-25", newest: "2026-09-25" },
      activity: null,
      top_n: 1,
      grade_adjusted: false,
      units: { time: "s", pace: "min/km" },
      note: "Each time is the elapsed time across the fastest stretch.",
      best_efforts: { "5km": [entry] },
      missing: [],
      warnings: [],
    };
    expect(BestEffortsOutputSchema.safeParse(windowResponse).success).toBe(
      true,
    );

    const activityResponse = {
      ...windowResponse,
      mode: "activity",
      window: null,
      activity: {
        id: "i123",
        name: "5K Race",
        date: "2026-05-01",
        type: "Run",
        covered_km: 5.12,
      },
      best_efforts: {
        "5km": [{ ...entry, start_km: 0.06, end_km: 5.06, stopped_seconds: 0 }],
        "10km": [],
      },
      missing: ["10km"],
    };
    expect(BestEffortsOutputSchema.safeParse(activityResponse).success).toBe(
      true,
    );

    // Every entry carries start_km: null over a window, never absent.
    expect(
      BestEffortsOutputSchema.safeParse({
        ...windowResponse,
        best_efforts: { "5km": [{ ...entry, start_km: undefined }] },
      }).success,
    ).toBe(false);
  });
});

describe("output schemas convert to JSON schema", () => {
  const schemas = {
    ActivityDetailOutputSchema,
    ActivityListOutputSchema,
    AthleteStatsOutputSchema,
    TrainingLoadOutputSchema,
    RunningSummaryOutputSchema,
    CompareActivitiesOutputSchema,
    BestEffortsOutputSchema,
    AthleteZonesOutputSchema,
  };
  for (const [name, schema] of Object.entries(schemas)) {
    it(`converts ${name}`, () => {
      expect(() => z.toJSONSchema(schema)).not.toThrow();
    });
  }

  it("inlines AthleteZonesOutputSchema's reused parts (no $ref)", () => {
    // ThresholdCheckSchema and HrBestSchema appear more than once.
    const json = JSON.stringify(z.toJSONSchema(AthleteZonesOutputSchema));
    expect(json).not.toContain("$ref");
    expect(json).not.toContain("$defs");
  });
});
