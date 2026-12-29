import {
  isRunning,
  isSwimming,
  smooth,
  speedDisplay,
} from "@intervals-mcp/data";
import {
  type ActivityMeta,
  type ActivityStreamData,
  type ChartDataPoint,
  type MetricKey,
} from "./types";

export interface ChartLap {
  name: string;
  startTime: number;
  endTime: number;
  startDistance: number;
  endDistance: number;
  /** The lap's own distance in metres, from the wire when it has one. */
  distance: number;
  isRest: boolean;
}

/** Format a lap name with distance for swim activities */
function formatSwimLapName(name: string, distance: number): string {
  const distLabel = `${Math.round(distance)} m`;
  // If the lap has a meaningful name, show "Name · X m"
  if (name && !/^lap\s*\d*$/i.test(name)) {
    return `${name} · ${distLabel}`;
  }
  return distLabel;
}

export function toLapData(data: ActivityStreamData): ChartLap[] {
  const laps = data.laps;
  if (!laps?.length) return [];
  const timeArr = data.streams.time;
  if (!timeArr?.length) return [];
  const distArr = data.streams.distance;
  const swimming = isSwimming(data.activityType);

  return laps.map((lap) => {
    const startTime = timeArr[lap.startIndex] ?? 0;
    const endTime = timeArr[Math.min(lap.endIndex, timeArr.length - 1)] ?? 0;
    const startDistance = distArr?.[lap.startIndex] ?? 0;
    const endDistance =
      distArr?.[Math.min(lap.endIndex, (distArr?.length ?? 1) - 1)] ?? 0;
    // Keyed off the band's raw type, not the display name ("Recovery" is a
    // name too) or distance (nullable, and a real recovery can be nonzero).
    const isRest = lap.type === "RECOVERY";
    // The band's end index spills into the next lap's first sample, so the
    // stream difference overstates the lap; the wire distance is exact.
    const distance = lap.distance ?? endDistance - startDistance;
    const name = swimming ? formatSwimLapName(lap.name, distance) : lap.name;
    return {
      name,
      startTime,
      endTime,
      startDistance,
      endDistance,
      distance,
      isRest,
    };
  });
}

export function extractMeta(data: ActivityStreamData): ActivityMeta {
  return {
    name: data.name,
    activityType: data.activityType,
    isRunning: isRunning(data.activityType),
    isSwimming: isSwimming(data.activityType),
    speed: speedDisplay(data.activityType),
    summary: data.summary,
  };
}

/** Streams a point takes as they are; pace and cadence are converted. */
const COPIED_STREAMS = [
  ["heartrate", "heartrate"],
  ["watts", "power"],
  ["altitude", "altitude"],
  ["grade_smooth", "grade"],
  ["stance_time", "stanceTime"],
  ["vertical_oscillation", "verticalOscillation"],
  ["vertical_ratio", "verticalRatio"],
  ["step_length", "stepLength"],
] as const;

/**
 * Convert raw stream data into ChartDataPoint array for Recharts.
 * - velocity_smooth → pace (min/km, min/100m) or speed (km/h) via `speedDisplay`
 * - cadence doubled for running (intervals.icu reports strides/min for
 *   running; see docs/api-notes.md)
 */
export function toChartData(data: ActivityStreamData): ChartDataPoint[] {
  const { streams } = data;
  const timeArr = streams.time ?? [];
  const len = timeArr.length;
  const running = isRunning(data.activityType);
  const display = speedDisplay(data.activityType);
  const points: ChartDataPoint[] = [];

  for (let i = 0; i < len; i += 1) {
    const time = timeArr[i]!;
    const point: ChartDataPoint = { time };
    for (const [stream, key] of COPIED_STREAMS) {
      const value = streams[stream]?.[i];
      if (value !== undefined) point[key] = value;
    }

    const distance = streams.distance?.[i];
    if (distance !== undefined) point.distance = distance;

    const speed = streams.velocity_smooth?.[i];
    // One conversion for every sport (#63): a stopped or missing pace
    // sample is a gap, never a capped value.
    if (speed !== undefined) point.pace = display.fromMps(speed);

    const cadence = streams.cadence?.[i];
    if (cadence !== undefined) {
      // Running cadence: intervals.icu reports strides/min, double for steps/min.
      // A null sample must stay null: never become 0 via `null * 2`.
      point.cadence = cadence === null || !running ? cadence : cadence * 2;
    }

    points.push(point);
  }

  // Strip all-zero/all-null altitude/grade streams (common in swimming, or
  // when the device never recorded the metric).
  if (points.length > 0 && points.every((p) => !p.altitude)) {
    for (const p of points) p.altitude = undefined;
  }
  if (points.length > 0 && points.every((p) => !p.grade)) {
    for (const p of points) p.grade = undefined;
  }

  return points;
}

const SMOOTH_KEYS: MetricKey[] = [
  ...COPIED_STREAMS.map(([, key]) => key),
  "pace",
  "cadence",
];

/**
 * Apply a simple moving average to all metric fields.
 * Window shrinks at boundaries so no data is lost.
 *
 * When windowSize is 0 (default), auto-calculates based on data density
 * to target ~30 seconds of smoothing regardless of sampling rate.
 */
export function smoothData(
  points: ChartDataPoint[],
  windowSize = 0,
): ChartDataPoint[] {
  const len = points.length;
  if (len < 3) return points;

  let effectiveWindow = windowSize;
  if (effectiveWindow <= 0) {
    const firstTime = points[0]!.time;
    const lastTime = points[len - 1]!.time;
    const avgInterval = (lastTime - firstTime) / (len - 1);
    effectiveWindow = avgInterval > 0 ? Math.round(30 / avgInterval) : 10;
    effectiveWindow = Math.max(3, Math.min(60, effectiveWindow));
  }

  return smooth(points, SMOOTH_KEYS, effectiveWindow);
}
