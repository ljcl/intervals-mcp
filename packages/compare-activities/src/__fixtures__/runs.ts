import {
  type ActivityStreamData,
  type CompareData,
  type KmRow,
} from "../types";

interface SynthRunOptions {
  activityId: string;
  name: string;
  /** Total duration in seconds (15 s sampling). */
  seconds: number;
  /** Base speed in m/s. */
  mps: number;
  hrBase: number;
  /** Strides/min as Strava reports it (half of steps/min). */
  cadenceBase: number;
  wattsBase: number;
  activityType?: string;
  /** Extra heart rate at the end, building up from the start, in bpm. */
  hrDrift?: number;
  /** Speed lost at the end, building up from the start, in m/s. */
  fade?: number;
}

/**
 * Deterministic synthetic run (sine-modulated around the bases) so stories
 * stay stable across runs.
 */
function synthRun(options: SynthRunOptions): ActivityStreamData {
  const {
    activityId,
    name,
    seconds,
    mps,
    hrBase,
    cadenceBase,
    wattsBase,
    activityType = "Run",
    hrDrift = 0,
    fade = 0,
  } = options;
  const samples = Math.floor(seconds / 15) + 1;
  const time: number[] = [];
  const velocity: number[] = [];
  const heartrate: number[] = [];
  const cadence: number[] = [];
  const watts: number[] = [];
  const altitude: number[] = [];
  const distance: number[] = [];

  let metres = 0;
  for (let i = 0; i < samples; i += 1) {
    const t = i * 15;
    const warmup = Math.min(1, t / 300);
    const done = t / seconds;
    const surge = 0.2 * Math.sin(t / 180) + 0.08 * Math.sin(t / 47);
    const v = Math.max(0.8, mps * (0.9 + 0.1 * warmup) + surge - fade * done);
    time.push(t);
    velocity.push(Math.round(v * 1000) / 1000);
    heartrate.push(
      Math.round(
        hrBase - 18 * (1 - warmup) + 6 * Math.sin(t / 400) + hrDrift * done,
      ),
    );
    cadence.push(Math.round(cadenceBase + 2 * Math.sin(t / 500)));
    watts.push(Math.round(wattsBase * (0.92 + 0.08 * warmup) + 20 * surge));
    altitude.push(Math.round((22 + 9 * Math.sin(t / 320)) * 10) / 10);
    distance.push(Math.round(metres));
    metres += v * 15;
  }

  return {
    activityId,
    activityType,
    name,
    streams: {
      time,
      velocity_smooth: velocity,
      heartrate,
      cadence,
      watts,
      altitude,
      distance,
    },
  };
}

/**
 * Punches `null` runs into two of a stream's samples, standing in for a
 * real sensor dropout (GPS loss, HR strap disconnect). Used by
 * `gappyPair` to verify align.ts and the overlay draw gaps rather than
 * fabricated values.
 */
function withGap<K extends keyof ActivityStreamData["streams"]>(
  data: ActivityStreamData,
  key: K,
  fromIndex: number,
  toIndex: number,
): ActivityStreamData {
  const source = data.streams[key];
  if (!source) return data;
  const values = [...source] as Array<number | null>;
  for (let i = fromIndex; i <= toIndex; i += 1) values[i] = null;
  return {
    ...data,
    streams: { ...data.streams, [key]: values },
  };
}

export const baselineRun = synthRun({
  activityId: "101",
  name: "Bay Run • Steady",
  seconds: 3150,
  mps: 3.17,
  hrBase: 156,
  cadenceBase: 84,
  wattsBase: 255,
});

export const raceRun = synthRun({
  activityId: "102",
  name: "Bay Run • Race Pace",
  seconds: 3000,
  mps: 3.33,
  hrBase: 164,
  cadenceBase: 87,
  wattsBase: 272,
});

/**
 * The same long run twice, with the same name: the second one fades while its
 * heart rate climbs. The first one lost its heart rate strap for a few minutes.
 */
export const longRunPair: [ActivityStreamData, ActivityStreamData] = [
  withGap(
    synthRun({
      activityId: "701",
      name: "River Loop Long Run",
      seconds: 6900,
      mps: 3.12,
      hrBase: 146,
      cadenceBase: 84,
      wattsBase: 240,
    }),
    "heartrate",
    268,
    314,
  ),
  synthRun({
    activityId: "702",
    name: "River Loop Long Run",
    seconds: 6960,
    mps: 3.28,
    hrBase: 147,
    cadenceBase: 85,
    wattsBase: 246,
    hrDrift: 11,
    fade: 0.3,
  }),
];

/** Two rides less than 1 km/h apart, so whole km/h say nothing on the axis. */
export const ridePair: [ActivityStreamData, ActivityStreamData] = [
  synthRun({
    activityId: "801",
    name: "Lakeside Ride",
    activityType: "Ride",
    seconds: 5400,
    mps: 7.7,
    hrBase: 132,
    cadenceBase: 86,
    wattsBase: 168,
  }),
  synthRun({
    activityId: "802",
    name: "Lakeside Ride",
    activityType: "Ride",
    seconds: 5310,
    mps: 7.84,
    hrBase: 135,
    cadenceBase: 88,
    wattsBase: 176,
  }),
];

const { watts: _powerMeter, ...streamsWithoutPower } = raceRun.streams;

/**
 * `raceRun` recorded without a power meter: it shares pace, heart rate,
 * cadence and altitude with `baselineRun`, but not power, so the overlay
 * offers one metric fewer than for `raceRun` itself.
 */
export const noPowerRun: ActivityStreamData = {
  ...raceRun,
  activityId: "501",
  name: "Bay Run • Race Pace (no power meter)",
  streams: streamsWithoutPower,
};

/**
 * The same session as `noPowerRun`, filed as a ride: against a run it is a
 * mixed pair, so pace is drawn and named as speed.
 */
export const noPowerRide: ActivityStreamData = {
  ...noPowerRun,
  activityId: "502",
  name: "Bay Ride • Steady (no power meter)",
  activityType: "Ride",
};

type KmTuple = [
  km: number,
  pace1: string,
  pace2: string,
  paceDelta: number,
  hr1: number | null,
  hr2: number | null,
  hrDelta: number | null,
  efficiencyDelta: number | null,
];

const kmRows = (rows: KmTuple[]): KmRow[] =>
  rows.map(([km, pace1, pace2, paceDelta, hr1, hr2, hrDelta, effDelta]) => ({
    km,
    pace_1_min_per_km: pace1,
    pace_2_min_per_km: pace2,
    pace_delta_sec_per_km: paceDelta,
    hr_1: hr1,
    hr_2: hr2,
    hr_delta_bpm: hrDelta,
    efficiency_delta_pct: effDelta,
  }));

const EFFICIENCY_NOTE =
  "Efficiency factor in metres per minute per heartbeat, from grade-adjusted pace (intervals.icu gap) on both runs. Higher is better. Same unit as the pace-basis efficiency factor of get-aerobic-analysis.";

/** What the server's `buildComparison` gives for `baselineRun` and `raceRun`. */
export const compareData: CompareData = {
  units: {
    distance: "km",
    pace: "min/km",
    time: "s",
    hr: "bpm",
    elevation: "m",
    cadence: "spm",
  },
  activity_1: {
    id: "101",
    name: "Bay Run • Steady",
    date: "2026-06-01",
    type: "Run",
    distance_km: 9.97,
    moving_time: "52:30",
    moving_time_s: 3150,
    pace_min_per_km: "5:16",
    pace_min_per_100m: null,
    speed_kmh: null,
    gap_min_per_km: "5:14",
    average_hr: 156,
    max_hr: 162,
    cadence_spm: 172,
    elevation_gain_m: 84,
    load: 62,
    decoupling_pct: 3.8,
    efficiency_factor: 1.28,
    running_dynamics: {
      stance_time_ms: 233,
      vertical_oscillation_mm: 108,
      vertical_ratio_pct: 8.8,
      step_length_mm: 1226,
      stride_m: 1.22,
    },
  },
  activity_2: {
    id: "102",
    name: "Bay Run • Race Pace",
    date: "2026-06-15",
    type: "Run",
    distance_km: 10,
    moving_time: "50:00",
    moving_time_s: 3000,
    pace_min_per_km: "5:00",
    pace_min_per_100m: null,
    speed_kmh: null,
    gap_min_per_km: "4:58",
    average_hr: 164,
    max_hr: 170,
    cadence_spm: 178,
    elevation_gain_m: 82,
    load: 70,
    decoupling_pct: 2.1,
    efficiency_factor: 1.34,
    running_dynamics: {
      stance_time_ms: 224,
      vertical_oscillation_mm: 102,
      vertical_ratio_pct: 8.2,
      step_length_mm: 1268,
      stride_m: 1.27,
    },
  },
  differences: {
    distance_km: 0.03,
    pace_delta_sec_per_km: -16,
    pace_delta_min_per_km: "-0:16",
    pace_delta_interpretation: "faster",
    avg_hr: 8,
    cadence_spm: 6,
    elevation_gain_m: -2,
  },
  efficiency: {
    activity_1: 1.226,
    activity_2: 1.228,
    change_percent: 0.1,
    interpretation: "unchanged",
    note: EFFICIENCY_NOTE,
  },
  weather_note: null,
  elevation_note: null,
  km_comparison: {
    rows: kmRows([
      [1, "5:18", "5:05", -13, 150, 158, 8, -1.2],
      [2, "5:06", "4:50", -16, 162, 169, 7, 1.5],
      [3, "5:32", "5:14", -18, 161, 170, 9, 0.2],
      [4, "5:17", "5:07", -10, 158, 167, 9, -2.1],
      [5, "4:59", "4:46", -13, 154, 162, 8, -1.3],
      [6, "5:18", "4:56", -22, 150, 159, 9, 0.2],
      [7, "5:32", "5:17", -15, 151, 158, 7, 0.3],
      [8, "5:06", "5:01", -5, 154, 161, 7, -1.7],
      [9, "5:03", "4:45", -18, 158, 165, 7, 3.4],
    ]),
    verdict: "constant offset",
    interpretation:
      "Constant offset: the efficiency gap goes from -0.5% at km 2 to +0.6% at km 9 and the HR gap from +9 to +7 bpm (fitted over 8 km from km 2, the warm-up km 1 left out). A gap that is there from km 2 points to conditions or recovery, not to fatigue during the run.",
    basis_note: null,
  },
  km_comparison_note: null,
};

/** The same from a server that sends the verdict in short as well. */
export const compareDataWithTakeaway: CompareData = {
  ...compareData,
  takeaway: {
    text: "The gap was there from the start, which points to conditions or recovery, not to fatigue.",
    level: "info",
  },
};

/** The same from a server older than the table for each km. */
export const compareDataOld: CompareData = {
  units: compareData.units,
  activity_1: compareData.activity_1,
  activity_2: compareData.activity_2,
  differences: compareData.differences,
  efficiency: compareData.efficiency,
  weather_note: null,
};

const noDynamics = {
  load: null,
  decoupling_pct: null,
  efficiency_factor: null,
  running_dynamics: null,
};

/**
 * `longRunPair`: the averages are level, and only the km show that the second
 * run faded. One km has no heart rate in the first run.
 */
export const compareDataLongRuns: CompareData = {
  ...compareData,
  activity_1: {
    ...compareData.activity_1,
    ...noDynamics,
    id: "701",
    name: "River Loop Long Run",
    date: "2025-11-16",
    distance_km: 21.49,
    moving_time: "1:55:00",
    moving_time_s: 6900,
    pace_min_per_km: "5:21",
    gap_min_per_km: "5:18",
    average_hr: 147,
    max_hr: 152,
    cadence_spm: 172,
    elevation_gain_m: 118,
  },
  activity_2: {
    ...compareData.activity_2,
    ...noDynamics,
    id: "702",
    name: "River Loop Long Run",
    date: "2026-05-10",
    distance_km: 21.76,
    moving_time: "1:56:00",
    moving_time_s: 6960,
    pace_min_per_km: "5:20",
    gap_min_per_km: "5:17",
    average_hr: 152,
    max_hr: 162,
    cadence_spm: 174,
    elevation_gain_m: 104,
  },
  differences: {
    distance_km: 0.27,
    pace_delta_sec_per_km: -1,
    pace_delta_min_per_km: "-0:01",
    pace_delta_interpretation: "same",
    avg_hr: 5,
    cadence_spm: 2,
    elevation_gain_m: -14,
  },
  efficiency: {
    activity_1: 1.284,
    activity_2: 1.246,
    change_percent: -2.9,
    interpretation: "unchanged",
    note: EFFICIENCY_NOTE,
  },
  elevation_note:
    "Activity 1's elevation gain is from the recorded (barometric) altitude and activity 2's from corrected elevation, so the two are not like for like.",
  km_comparison: {
    rows: kmRows([
      [1, "5:23", "5:09", -14, 140, 141, 1, 3.3],
      [2, "5:12", "4:57", -15, 152, 153, 1, 4.7],
      [3, "5:37", "5:23", -14, 151, 154, 3, 3.4],
      [4, "5:21", "5:14", -7, 148, 151, 3, 0.4],
      [5, "5:03", "4:54", -9, 143, 147, 4, -0.1],
      [6, "5:25", "5:10", -15, 140, 144, 4, 0.8],
      [7, "5:36", "5:30", -6, 141, 145, 4, -1.2],
      [8, "5:08", "5:09", 1, 145, 148, 3, -1.4],
      [9, "5:10", "5:00", -10, 149, 153, 4, 1.9],
      [10, "5:39", "5:28", -11, 152, 157, 5, 0.8],
      [11, "5:23", "5:30", 7, 151, 158, 7, -7.5],
      [12, "5:03", "5:05", 2, 147, 155, 8, -6.7],
      [13, "5:24", "5:16", -8, 144, 151, 7, -3.1],
      [14, "5:36", "5:43", 7, null, 148, null, null],
      [15, "5:09", "5:21", 12, 142, 149, 7, -7.1],
      [16, "5:08", "5:09", 1, 145, 153, 8, -4.6],
      [17, "5:36", "5:37", 1, 150, 158, 8, -5.9],
      [18, "5:25", "5:39", 14, 152, 161, 9, -10.6],
      [19, "5:03", "5:13", 10, 150, 161, 11, -10.2],
      [20, "5:23", "5:28", 5, 146, 158, 12, -9.1],
      [21, "5:39", "5:54", 15, 142, 154, 12, -11.2],
    ]),
    verdict: "growing drift",
    interpretation:
      "Growing drift: the efficiency gap goes from +3.5% at km 2 to -10.8% at km 21 and the HR gap from +2 to +11 bpm (fitted over 19 km from km 2, the warm-up km 1 left out). Activity 2 lost efficiency as the run went on, which points to fatigue, or heat building up, during the run.",
    basis_note:
      "Activity 1's per-km elevation is from the recorded (barometric) altitude and activity 2's from corrected elevation, so the two are not like for like.",
  },
  warnings: [
    "Activity 2: You marked 1 part of this activity to ignore for heart rate in intervals.icu. intervals.icu keeps it in the activity's own numbers, and so do the numbers here: a heart-rate number that covers such a part is not reliable.",
  ],
};

export const compareDataRides: CompareData = {
  ...compareData,
  activity_1: {
    ...compareData.activity_1,
    ...noDynamics,
    id: "801",
    name: "Lakeside Ride",
    date: "2026-04-04",
    type: "Ride",
    distance_km: 41.5,
    moving_time: "1:30:00",
    moving_time_s: 5400,
    pace_min_per_km: null,
    speed_kmh: 27.7,
    gap_min_per_km: null,
    average_hr: 132,
    max_hr: 149,
    cadence_spm: null,
    elevation_gain_m: 212,
  },
  activity_2: {
    ...compareData.activity_2,
    ...noDynamics,
    id: "802",
    name: "Lakeside Ride",
    date: "2026-04-18",
    type: "Ride",
    distance_km: 41.56,
    moving_time: "1:28:30",
    moving_time_s: 5310,
    pace_min_per_km: null,
    speed_kmh: 28.2,
    gap_min_per_km: null,
    average_hr: 135,
    max_hr: 149,
    cadence_spm: null,
    elevation_gain_m: 209,
  },
  differences: {
    distance_km: 0.06,
    pace_delta_sec_per_km: null,
    pace_delta_min_per_km: null,
    pace_delta_interpretation: null,
    avg_hr: 3,
    cadence_spm: null,
    elevation_gain_m: -3,
  },
  efficiency: null,
  km_comparison: null,
  km_comparison_note: "activity 1 is not a run",
  warnings: [
    "Activity 1 (Lakeside Ride) is not a running activity (Ride)",
    "Activity 2 (Lakeside Ride) is not a running activity (Ride)",
  ],
};

/**
 * Task 2: null-safe rendering. Two short runs with deliberate gaps in
 * different streams and at different points on the axis, so the overlay's
 * two lines break independently instead of interpolating across the drop.
 * No real coordinates or personal data; every sample is generated.
 */
export const gappyPair: [ActivityStreamData, ActivityStreamData] = [
  withGap(
    withGap(
      {
        ...baselineRun,
        activityId: "301",
        name: "Bay Run • Steady (gappy HR)",
      },
      "heartrate",
      20,
      25,
    ),
    "cadence",
    60,
    62,
  ),
  withGap(
    { ...raceRun, activityId: "302", name: "Bay Run • Race (gappy pace)" },
    "velocity_smooth",
    40,
    44,
  ),
];

/** HR-only pair (e.g. treadmill without footpod): time axis, single metric. */
export const hrOnlyPair: [ActivityStreamData, ActivityStreamData] = [
  {
    activityId: "201",
    activityType: "Run",
    name: "Treadmill Intervals",
    streams: {
      time: baselineRun.streams.time,
      heartrate: baselineRun.streams.heartrate,
    },
  },
  {
    activityId: "202",
    activityType: "Run",
    name: "Treadmill Tempo",
    streams: {
      time: raceRun.streams.time,
      heartrate: raceRun.streams.heartrate,
    },
  },
];

/** The treadmill pair: heart rate and time only, so there are no splits. */
export const compareDataTreadmill: CompareData = {
  ...compareData,
  activity_1: {
    ...compareData.activity_1,
    ...noDynamics,
    id: "201",
    name: "Treadmill Intervals",
    distance_km: 9.8,
    pace_min_per_km: "5:21",
    gap_min_per_km: null,
    cadence_spm: null,
    elevation_gain_m: null,
  },
  activity_2: {
    ...compareData.activity_2,
    ...noDynamics,
    id: "202",
    name: "Treadmill Tempo",
    distance_km: 9.8,
    pace_min_per_km: "5:06",
    gap_min_per_km: null,
    cadence_spm: null,
    elevation_gain_m: null,
  },
  differences: {
    distance_km: 0,
    pace_delta_sec_per_km: -15,
    pace_delta_min_per_km: "-0:15",
    pace_delta_interpretation: "faster",
    avg_hr: 8,
    cadence_spm: null,
    elevation_gain_m: null,
  },
  efficiency: {
    activity_1: 1.197,
    activity_2: 1.195,
    change_percent: -0.2,
    interpretation: "unchanged",
    note: "Efficiency factor in metres per minute per heartbeat, from moving pace, because at least one run has no grade-adjusted pace. Hills count against the hillier run. Higher is better. Same unit as the pace-basis efficiency factor of get-aerobic-analysis.",
  },
  km_comparison: null,
  km_comparison_note:
    "activity 1 has no splits (No distance and time streams are available: split analysis needs both.)",
};

/**
 * A manual entry: intervals.icu knows its name, sport and totals but recorded
 * no streams, so the server sends the degraded payload (`noStreams: true`,
 * empty `time`) rather than an error (#65).
 */
export const manualRun: ActivityStreamData = {
  activityId: "401",
  activityType: "Run",
  name: "Treadmill (manual entry)",
  streams: { time: [] },
  noStreams: true,
};

/**
 * The summary the server builds for `baselineRun` against `manualRun`: totals
 * only, because a manual entry has no heart rate, pace, cadence or elevation
 * to compare (its elevation gain is null, not 0). Distance and time tiles
 * remain.
 */
export const compareDataManualSide: CompareData = {
  ...compareData,
  activity_2: {
    ...compareData.activity_2,
    id: "401",
    name: "Treadmill (manual entry)",
    distance_km: 8,
    moving_time: "45:00",
    moving_time_s: 2700,
    pace_min_per_km: null,
    gap_min_per_km: null,
    average_hr: null,
    max_hr: null,
    cadence_spm: null,
    elevation_gain_m: null,
    load: null,
    decoupling_pct: null,
    efficiency_factor: null,
    running_dynamics: null,
  },
  differences: {
    distance_km: -1.97,
    pace_delta_sec_per_km: null,
    pace_delta_min_per_km: null,
    pace_delta_interpretation: null,
    avg_hr: null,
    cadence_spm: null,
    elevation_gain_m: null,
  },
  efficiency: null,
  km_comparison: null,
  km_comparison_note: "activity 2 has no streams",
};

/** A synthetic run refiled as a walk: no power, so speed, HR and cadence. */
function synthWalk(options: SynthRunOptions): ActivityStreamData {
  const run = synthRun(options);
  const { watts: _noPower, ...streams } = run.streams;
  return { ...run, activityType: "Walk", streams };
}

/** Two walks: the server sends km/h and a weather note, no run pace (#315). */
export const walkPair: [ActivityStreamData, ActivityStreamData] = [
  synthWalk({
    activityId: "601",
    name: "Harbour Walk • Cool",
    seconds: 3600,
    mps: 1.45,
    hrBase: 104,
    cadenceBase: 56,
    wattsBase: 0,
  }),
  synthWalk({
    activityId: "602",
    name: "Harbour Walk • Humid",
    seconds: 3600,
    mps: 1.4,
    hrBase: 115,
    cadenceBase: 55,
    wattsBase: 0,
  }),
];

export const compareDataWalks: CompareData = {
  ...compareData,
  activity_1: {
    ...compareData.activity_1,
    id: "601",
    name: "Harbour Walk • Cool",
    type: "Walk",
    distance_km: 5.22,
    moving_time: "1:00:00",
    moving_time_s: 3600,
    pace_min_per_km: null,
    speed_kmh: 5.2,
    gap_min_per_km: null,
    average_hr: 104,
    max_hr: 118,
    cadence_spm: 112,
    elevation_gain_m: 31,
    load: 18,
    decoupling_pct: null,
    efficiency_factor: null,
    running_dynamics: null,
  },
  activity_2: {
    ...compareData.activity_2,
    id: "602",
    name: "Harbour Walk • Humid",
    type: "Walk",
    distance_km: 5.04,
    moving_time: "1:00:00",
    moving_time_s: 3600,
    pace_min_per_km: null,
    speed_kmh: 5,
    gap_min_per_km: null,
    average_hr: 115,
    max_hr: 131,
    cadence_spm: 110,
    elevation_gain_m: 29,
    load: 22,
    decoupling_pct: null,
    efficiency_factor: null,
    running_dynamics: null,
  },
  differences: {
    distance_km: -0.18,
    pace_delta_sec_per_km: null,
    pace_delta_min_per_km: null,
    pace_delta_interpretation: null,
    avg_hr: 11,
    cadence_spm: -2,
    elevation_gain_m: -2,
  },
  efficiency: null,
  km_comparison: null,
  km_comparison_note: "activity 1 is not a run",
  weather_note:
    "The dew point differs by +9.4 °C (activity 2 minus activity 1): warmer, more humid air raises heart rate at the same pace (often by 5 to 10 bpm), so part of the HR and efficiency difference can be the weather, not fitness.",
  warnings: [
    "Activity 1 (Harbour Walk • Cool) is not a running activity (Walk)",
    "Activity 2 (Harbour Walk • Humid) is not a running activity (Walk)",
  ],
};
