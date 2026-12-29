import { describe, expect, it } from "vitest";
import {
  type IntervalsActivity,
  type IntervalsWellness,
} from "./intervalsClient";
import { findBreaks } from "./runningBreaks";
import { addDays } from "./utils/localDate";

let nextId = 0;
const activity = (
  date: string,
  km: number,
  overrides: Partial<IntervalsActivity> = {},
) =>
  ({
    id: `i${++nextId}`,
    start_date_local: `${date}T07:00:00`,
    type: "Run",
    distance: km * 1000,
    moving_time: km * 360,
    ...overrides,
  }) as IntervalsActivity;

/** A run of `km` on every second day of the span. */
const block = (oldest: string, days: number, km: number) =>
  Array.from({ length: Math.ceil(days / 2) }, (_, i) =>
    activity(addDays(oldest, i * 2), km),
  );

const find = (
  activities: IntervalsActivity[],
  options: Partial<{ oldest: string; today: string; minDays: number }> = {},
  wellness: IntervalsWellness[] = [],
) =>
  findBreaks(activities, wellness, {
    oldest: "2026-01-01",
    today: "2026-06-30",
    minDays: 10,
    ...options,
  });

// Runs of 5 km from 1 January to 28 February (last on 28), then nothing
// until 20 March.
const before = block("2026-01-01", 59, 5);

describe("findBreaks", () => {
  it("gives the days without a run, the level before and the weeks back", () => {
    const [found] = find(
      [
        ...before,
        activity("2026-03-20", 5),
        activity("2026-03-29", 10),
        activity("2026-04-03", 10),
        activity("2026-04-05", 10),
      ],
      { today: "2026-04-06" },
    );
    expect(found).toMatchObject({
      lastRun: "2026-02-28",
      start: "2026-03-01",
      end: "2026-03-19",
      days: 19,
      returnRun: "2026-03-20",
      beforeKmPerWeek: 17.5,
      beforeNote: null,
      status: "reached",
      weeksToLevel: 3,
    });
    expect(found!.returnWeeks.map((w) => [w.start, w.days, w.km])).toEqual([
      ["2026-03-20", 7, 5],
      ["2026-03-27", 7, 10],
      ["2026-04-03", 4, 20],
    ]);
  });

  it("needs the full number of days, and does not count today", () => {
    const runs = [activity("2026-06-01", 5), activity("2026-06-11", 5)];
    expect(find(runs, { today: "2026-06-12" })).toEqual([]);
    expect(find(runs, { today: "2026-06-12", minDays: 9 })[0]!.days).toBe(9);
    // 12 to 21 June are 10 days without a run; on the 21st only 9 are over.
    expect(find(runs, { today: "2026-06-21" })).toEqual([]);
    expect(find(runs, { today: "2026-06-22" })[0]).toMatchObject({
      days: 10,
      end: "2026-06-21",
      returnRun: null,
      status: "still_in_break",
      returnWeeks: [],
    });
  });

  it("marks a return that is not complete, or cut by the next break", () => {
    const comeback = [activity("2026-03-20", 5), activity("2026-03-27", 6)];
    expect(
      find([...before, ...comeback], { today: "2026-04-01" })[0],
    ).toMatchObject({ status: "not_yet", weeksToLevel: null });

    const found = find([...before, ...comeback, activity("2026-05-01", 30)]);
    expect(found.map((b) => b.start)).toEqual([
      "2026-05-02",
      "2026-03-28",
      "2026-03-01",
    ]);
    expect(found[2]).toMatchObject({
      status: "next_break_first",
      weeksToLevel: null,
    });
    expect(found[2]!.returnWeeks).toHaveLength(2);
  });

  it("gives no weeks to a level that another break or the start of the history made", () => {
    const found = find(
      [
        activity("2026-01-10", 2),
        ...block("2026-02-01", 9, 5),
        ...block("2026-03-01", 60, 5),
      ],
      { today: "2026-05-01" },
    );
    expect(
      found.map((b) => [b.lastRun, b.beforeNote, b.status, b.weeksToLevel]),
    ).toEqual([
      ["2026-02-09", "another_break", "no_level", null],
      ["2026-01-10", "no_earlier_run", "no_level", null],
    ]);
  });

  it("counts no break before the first run, or before the period", () => {
    expect(find([activity("2026-06-25", 5)])).toEqual([]);
    expect(
      find([...before, ...block("2026-03-20", 100, 5)], {
        oldest: "2026-03-02",
      }),
    ).toEqual([]);
  });

  it("shows the other training, and Strava activities it cannot read", () => {
    const [found] = find([
      ...before,
      activity("2026-03-05", 40, { type: "Ride", icu_training_load: 60 }),
      activity("2026-03-08", 1, { type: "Swim", icu_training_load: 20.4 }),
      activity("2026-03-10", 0, { source: "STRAVA", type: undefined }),
      ...block("2026-03-20", 100, 5),
    ]);
    expect(found!.otherTraining).toEqual({
      activities: 2,
      seconds: 41 * 360,
      load: 80,
      types: ["Ride", "Swim"],
    });
    expect(found!.stravaStubs).toBe(1);
  });

  it("quotes the notes around the last run, injury scores first", () => {
    const day = (id: string, injury: number | null, comments?: string) =>
      ({ id, injury, comments }) as IntervalsWellness;
    const [found] = find([...before, ...block("2026-03-20", 100, 5)], {}, [
      day("2026-02-13", 4, "too early"),
      day("2026-02-14", 3, "calf\n sore"),
      day("2026-02-20", 1),
      day("2026-02-26", 1, "tired"),
      day("2026-02-27", null, "x".repeat(300)),
      day("2026-02-28", null, "stopped early"),
      day("2026-03-02", null, "holiday"),
      day("2026-03-08", 4, "too late"),
    ]);
    expect(found!.notes.map((n) => [n.date, n.injury])).toEqual([
      ["2026-02-14", 3],
      ["2026-02-26", null],
      ["2026-02-27", null],
      ["2026-02-28", null],
    ]);
    expect(found!.notes[0]!.comment).toBe("calf sore");
    expect(found!.notes[2]!.comment).toHaveLength(203);
    expect(found!.notesLeftOut).toBe(1);
  });
});
