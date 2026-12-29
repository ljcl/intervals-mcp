import { type SpeedDisplay } from "@intervals-mcp/data";

/**
 * Lap/interval-band data from the server's get-activity-streams-raw tool.
 * One entry per intervals.icu `icu_intervals` entry (WORK/RECOVERY, not a
 * device lap); `type`/`label` are additive and nullable (raw values from
 * intervals.icu, distinct from the already-computed `name`).
 */
export interface Lap {
  name: string;
  startIndex: number;
  endIndex: number;
  distance: number | null;
  elapsedTime: number | null;
  averageSpeed: number | null;
  averageHeartrate: number | null;
  lapIndex: number;
  /** e.g. "WORK", "RECOVERY". `null` when intervals.icu did not set one.
   * Rest/recovery bands are identified by `type === "RECOVERY"`, never by
   * matching the display name or by `distance === 0` (distance is nullable
   * and a real recovery interval can have a nonzero distance). */
  type?: string | null;
  /** Raw intervals.icu label. `null` when intervals.icu did not set one. */
  label?: string | null;
}

/** The activity in numbers, from intervals.icu's own record. */
export interface ActivitySummary {
  /** YYYY-MM-DD, local. */
  date: string;
  distanceM: number | null;
  movingTimeS: number | null;
  averageSpeedMps: number | null;
  averageHr: number | null;
  elevationGainM: number | null;
}

/**
 * Raw data from the server's get-activity-streams-raw tool. Streams are
 * downsampled to at most about 1,000 points; `time`/`distance` are gap-free,
 * every other metric may carry `null` samples, which the chart renders as
 * gaps. The running-dynamics fields are additive.
 */
export interface ActivityStreamData {
  activityId: string;
  activityType: string;
  name: string;
  /** Also there with no streams. An older feed has none. */
  summary?: ActivitySummary;
  streams: {
    time?: number[];
    heartrate?: (number | null)[];
    watts?: (number | null)[];
    velocity_smooth?: (number | null)[];
    altitude?: (number | null)[];
    cadence?: (number | null)[];
    grade_smooth?: (number | null)[];
    distance?: number[];
    /** Ground contact time, ms. */
    stance_time?: (number | null)[];
    /** Vertical oscillation, mm. */
    vertical_oscillation?: (number | null)[];
    /** Vertical ratio, %. */
    vertical_ratio?: (number | null)[];
    /** Step length, mm. */
    step_length?: (number | null)[];
  };
  laps?: Lap[];
  /** Km splits of a run, get-split-analysis's own. Absent for other sports. */
  splits?: ChartSplits;
  /** Set when get-interval-analysis calls the run an interval session. */
  isIntervals?: true;
  /**
   * `true` when intervals.icu recorded no streams for the activity (a manual
   * entry, a deleted recording): the server then sends `streams: { time: [] }`
   * rather than an error, because a retry cannot succeed (#65).
   */
  noStreams?: boolean;
}

/** One row of the Splits view: a km, or a 5 km group. Mirrors the server's
 * `ChartSplitRow` (`apps/server/src/activityChartSplits.ts`). */
export interface ChartSplitRow {
  startM: number;
  endM: number;
  distanceM: number;
  /** True for a last row shorter than the others. */
  partial: boolean;
  movingTimeS: number;
  paceSecPerKm: number | null;
  /** Null when the run has no elevation or GAP data. */
  gapPaceSecPerKm: number | null;
  elevationChangeM: number | null;
  avgHr: number | null;
}

export interface ChartSplits {
  verdict: string | null;
  rows: ChartSplitRow[];
  groups: ChartSplitRow[];
  /** 1-based km of the fastest and the slowest full km. */
  fastest: number | null;
  slowest: number | null;
}

/** The typical reps of one session, as get-interval-analysis reports them. */
interface RepStructure {
  rep_count: number;
  rep_distance_m: number;
  pace_sec_per_km: number | null;
  avg_hr: number | null;
}

export interface SimilarSessions {
  status:
    | "found"
    | "none_found"
    | "not_intervals"
    | "mixed_reps"
    | "unavailable";
  /** Why `sessions` is empty; null when `status` is "found". */
  reason: string | null;
  this_session: RepStructure | null;
  /** Newest first. */
  sessions: (RepStructure & {
    activity_id: string;
    name: string;
    date: string;
    /** Positive = slower than this session. */
    pace_delta_sec_per_km: number | null;
  })[];
}

/** What the Reps view reads from the server's get-activity-reps-data tool. */
export interface RepsData {
  date: string;
  reps: {
    index: number;
    distance_m: number;
    pace_sec_per_km: number | null;
    avg_hr: number | null;
  }[];
  average_pace_sec_per_km: number | null;
  fade: { summary: string } | null;
  /** Present only when the call asked for the search. */
  similar?: SimilarSessions;
}

/** The views a run can have; other activities have the streams alone. */
export const CHART_VIEWS = ["streams", "splits", "reps"] as const;
export type ChartView = (typeof CHART_VIEWS)[number];

/** Running-dynamics metric keys (ground contact time, vertical oscillation,
 * vertical ratio, step length): narrated as averages, not ranges, since a
 * spread across a run is less meaningful than the typical value. */
export type DynamicsMetricKey =
  "stanceTime" | "verticalOscillation" | "verticalRatio" | "stepLength";

/** The chart metric keys */
export type MetricKey =
  | "heartrate"
  | "power"
  | "pace"
  | "altitude"
  | "cadence"
  | "grade"
  | DynamicsMetricKey;

/**
 * Normalized data point for Recharts. Metric fields are `number | null`:
 * `null` is a genuine gap in the recording (Recharts breaks the line there
 * with `connectNulls={false}`); the key is absent entirely (`undefined`) only
 * when the activity never recorded that metric at all.
 */
export interface ChartDataPoint {
  time: number;
  distance?: number;
  heartrate?: number | null;
  power?: number | null;
  pace?: number | null;
  altitude?: number | null;
  cadence?: number | null;
  grade?: number | null;
  /** Ground contact time, ms. */
  stanceTime?: number | null;
  /** Vertical oscillation, mm. */
  verticalOscillation?: number | null;
  /** Vertical ratio, %. */
  verticalRatio?: number | null;
  /** Step length, mm. */
  stepLength?: number | null;
}

/** Display metadata for the activity */
export interface ActivityMeta {
  name: string;
  activityType: string;
  isRunning: boolean;
  isSwimming: boolean;
  /** How this sport's pace/speed is converted, labelled and formatted. */
  speed: SpeedDisplay;
  summary?: ActivitySummary;
}
