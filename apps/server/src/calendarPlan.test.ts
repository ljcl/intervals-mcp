import { describe, expect, it } from "vitest";
import {
  calendarPlanCoverage,
  calendarPlanEndNote,
  daysWithoutLoadNote,
  PLAN_GAP_DAYS,
  restStretchesText,
} from "./calendarPlan";
import { addDays } from "./utils/localDate";

const TODAY = "2026-06-28";
const inDays = (days: number) => addDays(TODAY, days);

/** A projection of `days` days, with a load on the listed ones. */
const projection = (days: number, loaded: number[] = []) =>
  Array.from({ length: days }, (_, i) => ({
    date: inDays(i + 1),
    load: loaded.includes(i + 1) ? 40 : 0,
    ctl: 50,
    atl: 50,
    tsb: 0,
    form_percent: 0,
  }));

describe("calendarPlanCoverage", () => {
  it("ends on the last planned day", () => {
    expect(
      calendarPlanCoverage(projection(10, [1, 4]), TODAY, [
        inDays(4),
        inDays(1),
      ]).end,
    ).toEqual({
      date: inDays(4),
      certain: true,
      nextDate: null,
      laterRest: [],
    });
  });

  it("has no end when the last projected day is planned", () => {
    expect(
      calendarPlanCoverage(projection(4, [4]), TODAY, [inDays(4)]).end,
    ).toBeNull();
  });

  it("ends before a race weeks after the last workout, inside the projection", () => {
    // The race-readiness prompt projects to race day, so the last projected
    // day has a load and the empty weeks before it were called planned.
    for (const race of [26, 28]) {
      const { end } = calendarPlanCoverage(
        projection(28, [1, 3, 5, race]),
        TODAY,
        [1, 3, 5].map(inDays),
      );
      expect(end).toEqual({
        date: inDays(5),
        certain: true,
        nextDate: inDays(race),
        laterRest: race === 28 ? [] : [{ after: inDays(26), until: null }],
      });
      const note = calendarPlanEndNote(end!, inDays(28), inDays(6));
      expect(note).toContain(`(before ${inDays(race)}) count as rest`);
      expect(note).toContain(`The next planned day is ${inDays(race)}.`);
    }
  });

  it("names the empty days after the plan resumes and stops again", () => {
    const { end } = calendarPlanCoverage(projection(60, [1, 5, 25]), TODAY, [
      inDays(1),
      inDays(5),
    ]);
    expect(end).toMatchObject({
      date: inDays(5),
      nextDate: inDays(25),
      laterRest: [{ after: inDays(25), until: null }],
    });
    expect(calendarPlanEndNote(end!, inDays(60), null)).toContain(
      `The days after ${inDays(25)} (to ${inDays(60)}) count as rest too.`,
    );
    expect(restStretchesText(end!, TODAY, inDays(60))).toBe(
      `after ${inDays(5)} until ${inDays(25)}, and after ${inDays(25)}`,
    );
  });

  it("does not call a projection with nothing planned in it a plan", () => {
    const { end } = calendarPlanCoverage(projection(13), TODAY, [inDays(14)]);
    expect(end).toEqual({
      date: null,
      certain: true,
      nextDate: inDays(14),
      laterRest: [],
    });
    expect(calendarPlanEndNote(end!, inDays(13), null)).toContain(
      "no planned workouts in the projection",
    );
  });

  it("names the first workout when the plan starts late in the projection", () => {
    const { end } = calendarPlanCoverage(projection(28, [20]), TODAY, [
      inDays(20),
    ]);
    expect(end).toMatchObject({ date: null, nextDate: inDays(20) });
    expect(calendarPlanEndNote(end!, inDays(28), null)).toContain(
      `(before ${inDays(20)}), so those days count as rest`,
    );
  });

  it("reports a failed read even when the last projected day has a load", () => {
    expect(calendarPlanCoverage(projection(4, [4]), TODAY, null)).toMatchObject(
      { end: null, read: false },
    );
  });

  it("counts a load that no workout explains, such as a race", () => {
    expect(
      calendarPlanCoverage(projection(10, [4, 8]), TODAY, [inDays(4)]).end,
    ).toMatchObject({ date: inDays(8), certain: true });
  });

  it("treats a short gap to the next workout as rest inside the plan", () => {
    const next = inDays(4 + PLAN_GAP_DAYS);
    expect(
      calendarPlanCoverage(projection(10, [4]), TODAY, [inDays(4), next]).end,
    ).toBeNull();
  });

  it("ends the plan before a longer gap, and names the next workout", () => {
    const next = inDays(5 + PLAN_GAP_DAYS);
    const { end } = calendarPlanCoverage(projection(10, [4]), TODAY, [
      inDays(4),
      next,
    ]);
    expect(end).toEqual({
      date: inDays(4),
      certain: true,
      nextDate: next,
      laterRest: [],
    });
    expect(calendarPlanEndNote(end!, inDays(10), null)).toContain(
      `The next planned day is ${next}.`,
    );
  });

  it("does not call the next rest day unplanned", () => {
    expect(
      calendarPlanCoverage(projection(1), TODAY, [inDays(2)]).end,
    ).toBeNull();
  });

  it("falls back to the last day with a load when the calendar was not read", () => {
    expect(
      calendarPlanCoverage(projection(10, [1, 4]), TODAY, null).end,
    ).toEqual({
      date: inDays(4),
      certain: false,
      nextDate: null,
      laterRest: [],
    });
  });

  it("has nothing to say about an empty projection", () => {
    expect(calendarPlanCoverage([], TODAY, [])).toEqual({
      end: null,
      daysWithoutLoad: [],
      read: true,
    });
  });
});

describe("calendar plan notes", () => {
  it("does not claim an empty calendar when the read failed", () => {
    const note = calendarPlanEndNote(
      { date: null, certain: false, nextDate: null, laterRest: [] },
      inDays(10),
      null,
    );
    expect(note).toContain("could not be read");
    expect(note).toContain("No projected day has a load");
    expect(note).not.toContain("has no planned workouts");
  });

  it("names five dates with no load and counts the rest", () => {
    const dates = [1, 2, 3, 4, 5, 6, 7].map(inDays);
    expect(daysWithoutLoadNote(dates)).toContain(
      `7 projected days have a planned workout with no training load (${dates.slice(0, 5).join(", ")} and 2 more)`,
    );
    expect(daysWithoutLoadNote([inDays(1)])).toContain("1 projected day has");
    expect(daysWithoutLoadNote([])).toBeNull();
  });
});
