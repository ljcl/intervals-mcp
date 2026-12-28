/**
 * The moving time of a swim's intervals, counted from the streams (#683).
 * intervals.icu's own `moving_time` for a swim interval equals its
 * `elapsed_time`, so a pause at the wall reads as slow swimming; its
 * `moving_time` for the whole swim leaves the pauses and turns out. The
 * streams' `moving` (`deriveMoving`) gives the second kind for one interval.
 */
import { isSwimming } from "@intervals-mcp/data";
import { type TimedInterval } from "./intervalLaps";
import { type IntervalsActivity } from "./intervalsClient";
import {
  type IntervalsStreams,
  loadIntervalsStreams,
  rawStreamIndex,
} from "./intervalsStreams";

/**
 * How far the streams' moving time for the whole swim can be from the
 * activity's own, as a share. On 13 pool swims they were at most 1 s apart;
 * on an open-water swim with a poor track the streams had less than half
 * (docs/api-notes.md), and no interval of such a swim can be timed.
 */
const MAX_TOTAL_DIFFERENCE = 0.02;

/**
 * The intervals with `stream_moving_time` set on each one that is not a
 * RECOVERY: a rest keeps its full time. Unchanged when the streams do not
 * count the same moving time as intervals.icu for the whole swim, or have
 * no speed (the turns are found by it).
 */
function timeSwimIntervals(
  activity: Pick<IntervalsActivity, "moving_time" | "icu_intervals">,
  streams: Pick<
    IntervalsStreams,
    | "time"
    | "moving"
    | "length"
    | "velocity_smooth"
    | "droppedSamples"
    | "rawIndices"
  >,
): TimedInterval[] {
  const intervals = activity.icu_intervals ?? [];
  const own = activity.moving_time ?? 0;
  if (!streams.velocity_smooth || own <= 0) return intervals;

  /** Seconds moving in the samples after raw index `from`, up to `to`. */
  const movingSeconds = (from: number, to: number) => {
    let seconds = 0;
    for (let i = 1; i < streams.length; i++) {
      const raw = rawStreamIndex(streams, i);
      if (raw > from && raw <= to && streams.moving[i])
        seconds += streams.time[i]! - streams.time[i - 1]!;
    }
    return Math.round(seconds);
  };

  const total = movingSeconds(0, Number.POSITIVE_INFINITY);
  if (Math.abs(total - own) > own * MAX_TOTAL_DIFFERENCE) return intervals;
  return intervals.map((interval) => {
    const { start_index: from, end_index: to, type } = interval;
    if (type === "RECOVERY" || from == null || to == null) return interval;
    const seconds = movingSeconds(from, to);
    return seconds > 0
      ? { ...interval, stream_moving_time: seconds }
      : interval;
  });
}

/**
 * The activity, with its intervals timed from the streams when it is a swim.
 * One stream read, for a swim with intervals only. It never fails the call:
 * without the streams the intervals keep intervals.icu's own time.
 */
export async function withSwimIntervalTimes(
  apiKey: string,
  activity: IntervalsActivity,
): Promise<IntervalsActivity> {
  if (!isSwimming(activity.type ?? "") || !activity.icu_intervals?.length)
    return activity;
  try {
    const streams = await loadIntervalsStreams(apiKey, activity.id, [
      "velocity_smooth",
    ]);
    return { ...activity, icu_intervals: timeSwimIntervals(activity, streams) };
  } catch {
    return activity;
  }
}
