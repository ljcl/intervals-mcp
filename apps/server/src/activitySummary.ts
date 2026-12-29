/**
 * Which activity a card shows and how it went, from the activity record: the
 * facts above the activity chart and the route map. A value the record does
 * not hold is null, never 0, so a card leaves it out.
 */
import { type IntervalsActivity } from "./intervalsClient";
import { isIndoor } from "./utils/running";

export interface ActivitySummary {
  /** Local day of the start, YYYY-MM-DD. */
  date: string;
  distanceM: number | null;
  movingTimeS: number | null;
  /**
   * Distance over moving time: the pace that `get-activity` prints. The
   * record's `average_speed` is the device's own figure.
   */
  averageSpeedMps: number | null;
  averageHr: number | null;
  elevationGainM: number | null;
}

const positive = (value: number | null | undefined): number | null =>
  value != null && value > 0 ? value : null;

/**
 * The climb of the record. 0 is a flat course, except indoors, where nothing
 * measured it.
 */
export function activityClimbM(activity: IntervalsActivity): number | null {
  const gain = activity.total_elevation_gain ?? null;
  return gain === 0 && isIndoor(activity) ? null : gain;
}

export function activitySummary(activity: IntervalsActivity): ActivitySummary {
  const distanceM = positive(activity.distance);
  const movingTimeS = positive(activity.moving_time);
  return {
    date: activity.start_date_local.slice(0, 10),
    distanceM,
    movingTimeS,
    averageSpeedMps:
      distanceM !== null && movingTimeS !== null
        ? distanceM / movingTimeS
        : null,
    averageHr: positive(activity.average_heartrate),
    elevationGainM: activityClimbM(activity),
  };
}
