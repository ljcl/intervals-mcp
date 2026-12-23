/**
 * The planned workout an activity completed, read from the calendar: the one
 * read behind the plan in `get-running-summary` (#587) and
 * `get-interval-analysis` (#586). intervals.icu does the pairing.
 */
import { CallCancelledError } from "../callScope";
import {
  type IntervalsActivity,
  type IntervalsEvent,
  listPlannedWorkouts,
} from "../intervalsClient";
import { addDays } from "../utils/localDate";
import { unavailableReason } from "./_errors";

/** A session can be moved within its week and stay paired with its planned day. */
export const PLAN_DAYS_AROUND = 7;

export type PairedWorkout =
  | { status: "found"; event: IntervalsEvent }
  | { status: "not_paired" | "unavailable"; reason: string };

/**
 * An unpaired activity sends no request. A failed read is `unavailable` with
 * its cause, so the caller's own answer still stands; only a cancelled call
 * throws.
 */
export async function loadPairedWorkout(
  apiKey: string,
  activity: Pick<IntervalsActivity, "paired_event_id" | "start_date_local">,
  caller: string,
): Promise<PairedWorkout> {
  const eventId = activity.paired_event_id;
  if (eventId == null)
    return {
      status: "not_paired",
      reason:
        "This activity is not paired with a planned workout in intervals.icu.",
    };
  const day = activity.start_date_local.slice(0, 10);
  try {
    const events = await listPlannedWorkouts(apiKey, {
      oldest: addDays(day, -PLAN_DAYS_AROUND),
      newest: addDays(day, PLAN_DAYS_AROUND),
    });
    const event = events.find((e) => e.id === eventId);
    return event
      ? { status: "found", event }
      : {
          status: "unavailable",
          reason: `The paired calendar event is not a planned workout within ${PLAN_DAYS_AROUND} days of this activity.`,
        };
  } catch (error) {
    // A cancelled call must stop here, not report a missing plan.
    if (error instanceof CallCancelledError) throw error;
    console.error(
      `${caller}: planned workout read failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return {
      status: "unavailable",
      reason: `The planned workout could not be read: ${unavailableReason(error)}.`,
    };
  }
}
