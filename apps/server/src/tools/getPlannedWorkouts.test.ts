import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handledRateLimit } from "../__fixtures__/errors";
import { CallCancelledError } from "../callScope";
import {
  type IntervalsActivity,
  type IntervalsEvent,
  listActivities,
  listPlannedWorkouts,
} from "../intervalsClient";
import { getPlannedWorkoutsTool } from "./getPlannedWorkouts";
import { type PlannedWorkoutsOutputSchema } from "./outputs";

vi.mock("../intervalsClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../intervalsClient")>()),
  listActivities: vi.fn(),
  listPlannedWorkouts: vi.fn(),
}));
vi.mock("../config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../config")>()),
  getTimeZone: vi.fn(() => "UTC"),
}));

type Response = ReturnType<typeof PlannedWorkoutsOutputSchema.parse>;

const events = vi.mocked(listPlannedWorkouts);
const activities = vi.mocked(listActivities);

const event = (
  id: number,
  date: string,
  extra: Partial<IntervalsEvent> = {},
): IntervalsEvent => ({
  id,
  start_date_local: `${date}T00:00:00`,
  type: "Run",
  name: `Run ${id}`,
  distance: 8000,
  moving_time: 2880,
  icu_training_load: 40,
  paired_activity_id: null,
  ...extra,
});
const activity = (
  id: string,
  date: string,
  extra: Partial<IntervalsActivity> = {},
) =>
  ({
    id,
    start_date_local: `${date}T07:00:00`,
    type: "Run",
    name: `Activity ${id}`,
    distance: 8000,
    moving_time: 2640,
    icu_training_load: 44,
    paired_event_id: null,
    ...extra,
  }) as IntervalsActivity;

async function call(args: { oldest?: string; newest?: string } = {}) {
  const result = await getPlannedWorkoutsTool.execute(args, "key");
  return {
    isError: "isError" in result ? result.isError : undefined,
    text: result.content[0]!.text,
    data: ("structuredContent" in result
      ? result.structuredContent
      : undefined) as Response,
  };
}

let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  // A Wednesday; its week starts on 2026-06-15.
  vi.useFakeTimers({ now: new Date("2026-06-17T09:00:00Z") });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  events.mockReset().mockResolvedValue([]);
  activities.mockReset().mockResolvedValue([]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("get-planned-workouts dates", () => {
  it.each([
    [{}, "2026-06-15", "2026-06-23"],
    [{ newest: "2026-06-10" }, "2026-06-08", "2026-06-10"],
    [{ newest: "2026-06-28" }, "2026-06-15", "2026-06-28"],
    [{ oldest: "2026-06-10" }, "2026-06-10", "2026-06-23"],
    [{ oldest: "2026-07-06" }, "2026-07-06", "2026-07-12"],
  ])("%j covers %s to %s", async (args, oldest, newest) => {
    const { data } = await call(args);
    expect([data.oldest, data.newest]).toEqual([oldest, newest]);
  });

  it("reads runs up to today and the calendar 14 days past the window", async () => {
    await call();
    expect(activities.mock.calls[0]?.[1]).toEqual({
      oldest: "2026-06-15",
      newest: "2026-06-17",
    });
    expect(events.mock.calls[0]?.[1]).toEqual({
      oldest: "2026-06-15",
      newest: "2026-07-07",
    });
  });

  it("reads only the window for past dates, and no activities for future ones", async () => {
    const past = await call({ oldest: "2026-06-01", newest: "2026-06-07" });
    expect(events.mock.calls[0]?.[1]?.newest).toBe("2026-06-07");
    expect(past.data.checked_to).toBeNull();
    expect(past.data.planned_today).toBeNull();
    expect(past.text).not.toContain("Today");
    activities.mockClear();
    await call({ oldest: "2026-06-22" });
    expect(activities).not.toHaveBeenCalled();
  });

  it("refuses a reversed range and one over 42 days", async () => {
    for (const args of [
      { oldest: "2026-06-20", newest: "2026-06-10" },
      { oldest: "2026-05-01", newest: "2026-06-12" },
    ]) {
      const { isError, text } = await call(args);
      expect(isError).toBe(true);
      expect(text).toMatch(/^❌/);
    }
    expect(events).not.toHaveBeenCalled();
  });
});

describe("get-planned-workouts plan against done", () => {
  it("shows today's session with its steps", async () => {
    events.mockResolvedValue([
      event(1, "2026-06-17", {
        name: "Threshold reps",
        workout_doc: {
          steps: [
            {
              reps: 6,
              steps: [
                {
                  distance: 1000,
                  pace: { start: 280, end: 270, units: "secs/km" },
                },
                { duration: 120, intensity: "recovery" },
              ],
            },
          ],
        },
      }),
    ]);
    const { text, data } = await call();
    expect(text).toContain('Today (Wed 2026-06-17): "Threshold reps", to do.');
    expect(text).toContain(
      "steps: 6 x (1 km at 4:30 to 4:40 /km, 2 min recovery)",
    );
    expect(data.planned_today).toBe(1);
    expect(data.workouts[0]).toMatchObject({
      status: "to_do",
      target_source: "steps",
      planned_distance_km: 8,
      done: null,
    });
  });

  it("says that nothing is planned today", async () => {
    const { text, data } = await call();
    expect(text).toContain("Today (Wed 2026-06-17): nothing is planned.");
    expect(text).toContain(
      "The calendar has no planned workout in these dates or up to 2026-07-07.",
    );
    expect(data).toMatchObject({
      planned_today: 0,
      count: 0,
      workouts: [],
      last_planned_date: null,
    });
  });

  it("joins a done workout to its activity, with load against planned load", async () => {
    events.mockResolvedValue([
      event(1, "2026-06-15", { paired_activity_id: "i1" }),
    ]);
    activities.mockResolvedValue([
      activity("i1", "2026-06-15", { paired_event_id: 1, compliance: 110.4 }),
    ]);
    const { text, data } = await call();
    expect(data.workouts[0]).toMatchObject({
      status: "done",
      activity_id: "i1",
      load_vs_planned_pct: 110,
      done: { distance_km: 8, pace_min_per_km: "5:30", load: 44 },
    });
    expect(data.other_activities).toEqual([]);
    expect(text).toContain(
      "did 8 km, 44:00, 5:30 /km, load 44 [i1], load 110% of planned",
    );
  });

  it("gives no load percentage when the activity has no load", async () => {
    events.mockResolvedValue([
      event(1, "2026-06-15", { paired_activity_id: "i1" }),
    ]);
    activities.mockResolvedValue([
      activity("i1", "2026-06-15", { icu_training_load: null, compliance: 0 }),
    ]);
    const { text, data } = await call();
    expect(data.workouts[0]?.load_vs_planned_pct).toBeNull();
    expect(data.weeks[0]).toMatchObject({ done_load: 0, runs_without_load: 1 });
    expect(text).toContain("no training load [i1]");
    expect(text).toContain("(too low: 1 run with no load)");
  });

  it("calls a past unpaired day not done, never missed, beside that day's run", async () => {
    events.mockResolvedValue([event(1, "2026-06-16", { name: "Easy run" })]);
    activities.mockResolvedValue([activity("i2", "2026-06-16")]);
    const { text, data } = await call();
    expect(data.workouts[0]?.status).toBe("not_done");
    expect(text).not.toMatch(/missed/i);
    const rows = text.split("\n").filter((l) => l.startsWith("Tue"));
    expect(rows).toEqual([
      expect.stringContaining('"Easy run": not done'),
      expect.stringContaining("not linked to a planned workout"),
    ]);
    expect(data.other_activities?.map((r) => r.activity_id)).toEqual(["i2"]);
  });

  it("totals each week over runs only, and marks a week the dates cut", async () => {
    events.mockResolvedValue([
      event(1, "2026-06-15", { paired_activity_id: "i1" }),
      event(2, "2026-06-16"),
      event(3, "2026-06-19", { distance: 12_000 }),
      event(4, "2026-06-19", { type: "WeightTraining", distance: null }),
      event(5, "2026-06-22"),
      event(6, "2026-06-30"),
    ]);
    activities.mockResolvedValue([
      activity("i3", "2026-06-17", { type: "Ride" }),
      activity("i2", "2026-06-17", { distance: 5000 }),
      activity("i1", "2026-06-15"),
    ]);
    const { data, text } = await call();
    expect(data.count).toBe(5);
    expect(data.weeks).toHaveLength(2);
    expect(data.weeks[0]).toMatchObject({
      week_starting: "2026-06-15",
      whole_week: true,
      planned_runs: 3,
      planned_km: 28,
      planned_load: 120,
      planned_runs_done: 1,
      planned_runs_not_done: 1,
      planned_runs_to_do: 1,
      to_do_km: 12,
      runs_done: 2,
      unplanned_runs: 1,
      done_km: 13,
      done_load: 88,
    });
    expect(data.weeks[1]).toMatchObject({
      from: "2026-06-22",
      to: "2026-06-23",
      whole_week: false,
      planned_runs: 1,
    });
    expect(text).toContain(
      "Week of 2026-06-22 (2026-06-22 to 2026-06-23 only)",
    );
    // Past the window, so it is named but not listed.
    expect(data.last_planned_date).toBe("2026-06-30");
    expect(text).toContain("the last found on 2026-06-30 (read to 2026-07-07)");
  });

  it("points to the description when no step has a target", async () => {
    events.mockResolvedValue([
      event(1, "2026-06-18", {
        description: `Keep it under 145 bpm.\n${"x".repeat(1500)}`,
        workout_doc: { steps: [{ distance: 8000 }] },
      }),
      event(2, "2026-06-19"),
    ]);
    const { text, data } = await call();
    expect(data.workouts.map((w) => w.target_source)).toEqual(["text", "none"]);
    expect(data.workouts[0]?.description).toHaveLength(1209);
    expect(text).toContain("any target is in the step text or description");
    expect(text).toContain("no target is set");
    expect(text).toContain(
      "The last planned workout on the calendar is on 2026-06-19",
    );
  });

  it("warns when the name and the stored distance disagree", async () => {
    events.mockResolvedValue([
      event(1, "2026-06-18", { name: "Long 16 km" }),
      event(2, "2026-06-19", { name: "Easy 8 km" }),
    ]);
    const { data } = await call();
    expect(data.workouts[0]?.warning).toContain(
      "The name says 16 km, but intervals.icu stores 8 km",
    );
    expect(data.workouts[1]?.warning).toBeNull();
  });

  it("counts steps past 20 instead of listing them", async () => {
    events.mockResolvedValue([
      event(1, "2026-06-18", {
        workout_doc: {
          steps: Array.from({ length: 25 }, () => ({ duration: 60 })),
        },
      }),
    ]);
    const { data } = await call();
    expect(data.workouts[0]?.steps).toHaveLength(21);
    expect(data.workouts[0]?.steps.at(-1)).toBe("and 5 more steps");
  });

  it("lists a run whose linked event is not in the reply", async () => {
    events.mockResolvedValue([
      event(1, "2026-06-15", { paired_activity_id: "i9" }),
    ]);
    activities.mockResolvedValue([
      activity("i1", "2026-06-15", { paired_event_id: 99 }),
    ]);
    const { text, data } = await call();
    expect(data.workouts[0]).toMatchObject({
      status: "done",
      activity_id: "i9",
      done: null,
    });
    expect(text).toContain("did [i9], which is not among the activities read");
    expect(data.other_activities).toMatchObject([
      { activity_id: "i1", linked_event_id: 99 },
    ]);
    expect(text).toContain("linked to a calendar event, but not as");
    expect(data.weeks[0]).toMatchObject({ runs_done: 1, unplanned_runs: 0 });
  });

  it("pairs from the activity's side when the event has no pair yet", async () => {
    events.mockResolvedValue([event(1, "2026-06-15")]);
    activities.mockResolvedValue([
      activity("i1", "2026-06-15", { paired_event_id: 1 }),
      activity("i2", "2026-06-16", { paired_event_id: 1 }),
    ]);
    const { data } = await call();
    expect(data.workouts[0]).toMatchObject({
      status: "done",
      activity_id: "i1",
    });
    expect(data.weeks[0]?.planned_runs_done).toBe(1);
    expect(data.other_activities?.map((a) => a.activity_id)).toEqual(["i2"]);
  });

  it("gives the day a moved session was run", async () => {
    events.mockResolvedValue([
      event(1, "2026-06-15", { paired_activity_id: "i1" }),
    ]);
    activities.mockResolvedValue([activity("i1", "2026-06-17")]);
    const { text, data } = await call();
    expect(data.workouts[0]?.done?.date).toBe("2026-06-17");
    expect(text).toContain("[i1], on Wed 2026-06-17");
    expect(text).toContain(
      'nothing is planned. Also recorded today: "Activity i1" [i1].',
    );
  });

  it("names an unpaired run recorded today beside a session to do", async () => {
    events.mockResolvedValue([event(1, "2026-06-17")]);
    activities.mockResolvedValue([activity("i1", "2026-06-17")]);
    const { text } = await call();
    expect(text).toContain(
      '"Run 1", to do. Also recorded today: "Activity i1" [i1].',
    );
  });

  it("lists another sport only when a workout of that type is open", async () => {
    events.mockResolvedValue([
      event(1, "2026-06-16", { type: "WeightTraining" }),
    ]);
    activities.mockResolvedValue([
      activity("i1", "2026-06-16", { type: "WeightTraining" }),
      activity("i2", "2026-06-16", { type: "Walk" }),
    ]);
    const { data } = await call();
    expect(data.other_activities?.map((a) => a.activity_id)).toEqual(["i1"]);
  });

  it("says when planned totals miss a distance or a load", async () => {
    events.mockResolvedValue([
      event(1, "2026-06-18", { distance: null, icu_training_load: null }),
      event(2, "2026-06-19"),
    ]);
    const { text, data } = await call();
    expect(data.weeks[0]).toMatchObject({
      planned_runs_without_distance: 1,
      planned_runs_without_load: 1,
      to_do_time_s: 5760,
    });
    expect(text).toContain(
      "(too low: 1 run with no distance, 1 run with no load)",
    );
  });

  it("does not report a week that has not started as 0 km done", async () => {
    const { text, data } = await call();
    expect(data.weeks[0]?.runs_done).toBe(0);
    expect(data.weeks[1]).toMatchObject({ runs_done: null, done_km: null });
    expect(text.match(/no runs recorded/g)).toHaveLength(1);
  });

  it("does not say that no target is set when a step's text can hold it", async () => {
    events.mockResolvedValue([
      event(1, "2026-06-18", {
        workout_doc: { steps: [{ duration: 1200, text: "at 4:30/km" }] },
      }),
    ]);
    const { text, data } = await call();
    expect(data.workouts[0]?.target_source).toBe("text");
    expect(text).not.toContain("no target is set");
  });
});

describe("get-planned-workouts failures", () => {
  it("still gives the plan when the activities cannot be read", async () => {
    events.mockResolvedValue([
      event(1, "2026-06-15", { paired_activity_id: "i1" }),
    ]);
    activities.mockRejectedValue(handledRateLimit("calendar"));
    const { isError, text, data } = await call();
    expect(isError).toBeUndefined();
    expect(data.workouts[0]?.status).toBe("done");
    expect(data.other_activities).toBeNull();
    expect(data.weeks[0]).toMatchObject({ planned_runs: 1, runs_done: null });
    expect(text).toContain("The activities could not be read");
    expect(text).not.toContain("no runs recorded");
    expect(logged).toHaveBeenCalled();
  });

  it("fails when the calendar cannot be read or the call is cancelled", async () => {
    events.mockRejectedValue(handledRateLimit("calendar"));
    const failed = await call();
    expect(failed.isError).toBe(true);
    expect(failed.text).toMatch(/^❌/);

    events.mockResolvedValue([]);
    activities.mockRejectedValue(new CallCancelledError("The read"));
    expect((await call()).isError).toBe(true);
  });
});
