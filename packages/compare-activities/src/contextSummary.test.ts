import { describe, expect, it } from "vitest";
import { buildCompareContextSummary } from "./contextSummary";
import { type CompareData } from "./types";

const compare: CompareData = {
  units: {
    distance: "km",
    pace: "min/km",
    time: "s",
    hr: "bpm",
    elevation: "m",
    cadence: "spm",
  },
  activity_1: {
    id: "1",
    name: "Morning Run",
    date: "2026-06-01",
    type: "Run",
    distance_km: 10,
    moving_time: "50:00",
    moving_time_s: 3000,
    pace_min_per_km: "5:00",
    pace_min_per_100m: null,
    speed_kmh: null,
    gap_min_per_km: "4:58",
    average_hr: 150,
    max_hr: 175,
    cadence_spm: 170,
    elevation_gain_m: 80,
    load: 55,
    decoupling_pct: null,
    efficiency_factor: null,
    running_dynamics: null,
  },
  activity_2: {
    id: "2",
    name: "Race Day",
    date: "2026-06-15",
    type: "Run",
    distance_km: 10,
    moving_time: "48:00",
    moving_time_s: 2880,
    pace_min_per_km: "4:48",
    pace_min_per_100m: null,
    speed_kmh: null,
    gap_min_per_km: "4:46",
    average_hr: 158,
    max_hr: 182,
    cadence_spm: 174,
    elevation_gain_m: 78,
    load: 63,
    decoupling_pct: null,
    efficiency_factor: null,
    running_dynamics: null,
  },
  differences: {
    distance_km: 0,
    pace_delta_sec_per_km: -12,
    pace_delta_min_per_km: "-0:12",
    pace_delta_interpretation: "faster",
    avg_hr: 8,
    cadence_spm: 4,
    elevation_gain_m: -2,
  },
  efficiency: null,
  weather_note: null,
};

describe("buildCompareContextSummary", () => {
  it("names both activities, the overlay state, and the headline deltas", () => {
    const text = buildCompareContextSummary({
      compare,
      view: "overlay",
      metric: "heartrate",
      axis: "distance",
    });
    expect(text).toContain('"Morning Run" (2026-06-01)');
    expect(text).toContain('"Race Day" (2026-06-15)');
    expect(text).toContain("Overlay: heart rate vs distance.");
    expect(text).toContain("pace -12 s/km (faster)");
    expect(text).toContain("avg HR +8 bpm");
  });

  it("uses the provided pace label for mixed pairs", () => {
    const text = buildCompareContextSummary({
      compare,
      view: "overlay",
      metric: "pace",
      axis: "time",
      paceLabel: "speed",
    });
    expect(text).toContain("Overlay: speed vs time.");
  });

  it("carries the weather note so an HR rise is not read as lost fitness", () => {
    const note =
      "The dew point differs by +9.4 °C (activity 2 minus activity 1).";
    const text = buildCompareContextSummary({
      compare: { ...compare, weather_note: note },
      view: "overlay",
      metric: "heartrate",
      axis: "time",
    });
    expect(text).toContain(note);
    expect(
      buildCompareContextSummary({
        compare,
        view: "overlay",
        metric: "heartrate",
        axis: "time",
      }),
    ).not.toContain("dew point");
  });

  it("says that the km are on screen, with the server's verdict", () => {
    const interpretation = "Constant offset: the gap is there from km 2.";
    const text = buildCompareContextSummary({
      compare: {
        ...compare,
        km_comparison: {
          rows: [],
          verdict: "constant offset",
          interpretation,
          basis_note: null,
        },
      },
      view: "km",
      metric: "pace",
      axis: "distance",
    });
    expect(text).toContain("View: the difference in each km.");
    expect(text).toContain(interpretation);
    expect(text).not.toContain("Overlay:");
  });

  it("returns null before data arrives", () => {
    expect(
      buildCompareContextSummary({
        compare: null,
        view: "overlay",
        metric: "pace",
        axis: "distance",
      }),
    ).toBeNull();
    expect(
      buildCompareContextSummary({
        compare,
        view: "overlay",
        metric: null,
        axis: "distance",
      }),
    ).toBeNull();
  });
});
