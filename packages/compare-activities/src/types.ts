import { type CardTakeaway } from "@intervals-mcp/data";

/**
 * Raw data from the server's get-activity-streams-raw tool (cross-app reuse;
 * the compare overlay ignores the lap payload that tool also returns).
 */
export interface ActivityStreamData {
  activityId: string;
  activityType: string;
  name: string;
  streams: {
    time?: number[];
    heartrate?: (number | null)[];
    watts?: (number | null)[];
    velocity_smooth?: (number | null)[];
    altitude?: (number | null)[];
    cadence?: (number | null)[];
    grade_smooth?: (number | null)[];
    distance?: number[];
  };
  /**
   * `true` when the activity recorded no streams (`streams: { time: [] }`):
   * the server sends that as data, not an error. The overlay then has nothing
   * shared to draw and says so, while the table of totals still loads (#65).
   */
  noStreams?: boolean;
  /** Absent from an older server. Only the date is read here. */
  summary?: { date: string };
}

/** Running dynamics averages, present only for step-cadence types with device support. */
export interface CompareRunningDynamics {
  stance_time_ms: number | null;
  vertical_oscillation_mm: number | null;
  vertical_ratio_pct: number | null;
  step_length_mm: number | null;
  stride_m: number | null;
}

/** One side of the get-compare-activities-data payload. */
export interface CompareSide {
  id: string;
  name: string;
  date: string;
  type: string;
  distance_km: number;
  /** `h:mm:ss` (or `m:ss` under an hour). */
  moving_time: string;
  /** Moving time in seconds. */
  moving_time_s: number;
  pace_min_per_km: string | null;
  /** `m:ss` per 100 m: swims only. */
  pace_min_per_100m: string | null;
  /** Every type that is neither a run nor a swim. */
  speed_kmh: number | null;
  gap_min_per_km: string | null;
  average_hr: number | null;
  max_hr: number | null;
  cadence_spm: number | null;
  /** Null when the activity has no elevation data (an indoor run). */
  elevation_gain_m: number | null;
  /** icu_training_load. */
  load: number | null;
  decoupling_pct: number | null;
  efficiency_factor: number | null;
  running_dynamics: CompareRunningDynamics | null;
}

/** One km of both runs, activity 2 minus activity 1 in the deltas. */
export interface KmRow {
  km: number;
  pace_1_min_per_km: string | null;
  pace_2_min_per_km: string | null;
  /** Negative: activity 2 ran this km faster. */
  pace_delta_sec_per_km: number | null;
  hr_1: number | null;
  hr_2: number | null;
  hr_delta_bpm: number | null;
  efficiency_delta_pct: number | null;
}

/** The full km both runs covered, paired at the same distance. */
export interface KmComparison {
  rows: KmRow[];
  /** Null when too few km have heart rate in both runs. */
  verdict: "constant offset" | "growing drift" | null;
  /** The verdict with its numbers, or why there is none. */
  interpretation: string;
  /** Why the efficiency for each km is not like for like. */
  basis_note: string | null;
}

/** Aggregate comparison from the server's get-compare-activities-data tool. */
export interface CompareData {
  units: {
    distance: "km";
    pace: "min/km";
    time: "s";
    hr: "bpm";
    elevation: "m";
    cadence: "spm";
  };
  activity_1: CompareSide;
  activity_2: CompareSide;
  differences: {
    distance_km: number;
    pace_delta_sec_per_km: number | null;
    pace_delta_min_per_km: string | null;
    pace_delta_interpretation: string | null;
    avg_hr: number | null;
    cadence_spm: number | null;
    /** Null when either activity has no elevation data. */
    elevation_gain_m: number | null;
  };
  efficiency: {
    activity_1: number;
    activity_2: number;
    change_percent: number;
    interpretation: string;
    note: string;
  } | null;
  /**
   * Why an HR difference may be the weather, when the dew point or temperature
   * differs enough, and both headwind shares when they differ enough. Either
   * can be there alone.
   */
  weather_note: string | null;
  /** Why the two climbs are not like for like. */
  elevation_note?: string | null;
  km_comparison?: KmComparison | null;
  /** Why there is no `km_comparison`: "activity 2 has no streams". */
  km_comparison_note?: string | null;
  warnings?: string[];
  /** The verdict in one short sentence. Without it the card shows `interpretation`. */
  takeaway?: CardTakeaway;
}

/** Metrics the overlay can plot (must be present in both activities). */
export type MetricKey = "pace" | "heartrate" | "power" | "cadence" | "altitude";

/** What the card draws under its table. */
export type ViewKey = "km" | "overlay";

/** Shared x-axis the two activities are aligned on. */
export type AxisKey = "distance" | "time";

/** One resampled point on the shared axis; `a` = activity 1, `b` = activity 2. */
export interface AlignedPoint {
  x: number;
  aPace?: number;
  bPace?: number;
  aHeartrate?: number;
  bHeartrate?: number;
  aPower?: number;
  bPower?: number;
  aCadence?: number;
  bCadence?: number;
  aAltitude?: number;
  bAltitude?: number;
}
