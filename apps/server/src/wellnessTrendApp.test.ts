import { describe, expect, it } from "vitest";
import { type IntervalsWellness } from "./intervalsClient";
import { mapWellnessDay, type WellnessResponse } from "./tools/getWellness";
import { addDays } from "./utils/localDate";
import { wellnessBaseline } from "./wellnessBaseline";
import { buildWellnessTrendData } from "./wellnessTrendApp";

const response = (
  overrides: Partial<WellnessResponse> = {},
): WellnessResponse => ({
  oldest: "2026-11-01",
  newest: "2026-11-04",
  count: 0,
  units: {
    hrv: "ms",
    resting_hr: "bpm",
    sleep: "hours",
    weight: "kg",
    spo2: "%",
    respiration: "breaths/min",
  },
  hrv_note: "",
  days: [],
  ...overrides,
});

const TODAY = "2026-11-04";

describe("buildWellnessTrendData", () => {
  it("lays the days oldest first on every calendar day, nulls for a missing one", () => {
    const days = [
      mapWellnessDay({ id: "2026-11-04", hrv: 55, restingHR: 50 }),
      mapWellnessDay({ id: "2026-11-01", hrv: 52, sleepSecs: 27000 }),
    ];
    const data = buildWellnessTrendData(response({ days, count: 2 }), TODAY);
    expect(data.points).toEqual([
      { date: "2026-11-01", hrv: 52, restingHr: null, sleepHours: 7.5 },
      { date: "2026-11-02", hrv: null, restingHr: null, sleepHours: null },
      { date: "2026-11-03", hrv: null, restingHr: null, sleepHours: null },
      { date: "2026-11-04", hrv: 55, restingHr: 50, sleepHours: null },
    ]);
    expect(data.granularity).toBe("daily");
    expect(data.hrvMeasure).toBe("rmssd");
  });

  it("plots SDNN when more days carry it, and no HRV when none do", () => {
    const sdnn = [
      mapWellnessDay({ id: "2026-11-01", hrvSDNN: 40 }),
      mapWellnessDay({ id: "2026-11-02", hrvSDNN: 41, hrv: 60 }),
      mapWellnessDay({ id: "2026-11-03", hrvSDNN: 42 }),
    ];
    const data = buildWellnessTrendData(response({ days: sdnn }), TODAY);
    expect(data.hrvMeasure).toBe("sdnn");
    expect(data.points.map((p) => p.hrv)).toEqual([40, 41, 42, null]);

    const none = buildWellnessTrendData(
      response({ days: [mapWellnessDay({ id: "2026-11-01", restingHR: 50 })] }),
      TODAY,
    );
    expect(none.hrvMeasure).toBeNull();
    expect(none.points.every((p) => p.hrv === null)).toBe(true);
  });

  it("lays weekly means on every Monday from the oldest day's week", () => {
    const data = buildWellnessTrendData(
      response({
        oldest: "2026-10-01",
        newest: "2026-10-20",
        granularity: "weekly",
        weeks: [
          {
            week_start: "2026-10-19",
            days: 2,
            hrv_sdnn_ms: null,
            hrv_rmssd_ms: 50,
            resting_hr: 49,
            sleep_hours: 7,
            weight_kg: null,
            vo2max: null,
            steps: null,
            readiness: null,
            soreness: null,
            fatigue: null,
            stress: null,
            mood: null,
            motivation: null,
            injury: null,
            sleep_quality: null,
          },
        ],
      }),
      TODAY,
    );
    expect(data.granularity).toBe("weekly");
    // Weekly points have no usual range to state.
    expect(data).not.toHaveProperty("takeaway");
    expect(data.points.map((p) => [p.date, p.days, p.hrv])).toEqual([
      ["2026-09-28", 0, null],
      ["2026-10-05", 0, null],
      ["2026-10-12", 0, null],
      ["2026-10-19", 2, 50],
    ]);
  });

  describe("the takeaway", () => {
    /** 67 days to the newest, with a week of its own at the end. */
    const baseline = (recent: { hrv: number; hr: number; sleep: number }) =>
      wellnessBaseline(
        Array.from({ length: 67 }, (_, ago) => ({
          id: addDays(TODAY, -ago),
          hrvSDNN: ago < 7 ? recent.hrv : 40 + (ago % 3),
          // The brief's first choice, but not what this chart plots.
          hrv: ago < 7 ? 90 : 40 + (ago % 3),
          restingHR: ago < 7 ? recent.hr : 48 + (ago % 3),
          sleepSecs: 3600 * (ago < 7 ? recent.sleep : 7 + (ago % 3) / 2),
        })) as IntervalsWellness[],
        TODAY,
      );
    const takeaway = (
      recent: { hrv: number; hr: number; sleep: number },
      today = TODAY,
    ) =>
      buildWellnessTrendData(
        response({
          baseline: baseline(recent),
          days: [mapWellnessDay({ id: TODAY, hrvSDNN: 41 })],
        }),
        today,
      ).takeaway;

    it("states the week against usual, on the measure that the chart plots", () => {
      expect(takeaway({ hrv: 41, hr: 49, sleep: 7.5 })).toEqual({
        text: "Over the last 7 days HRV, resting heart rate and sleep averaged in your usual range.",
        level: "info",
      });
    });

    it("names usual once when the measures part, and stays short", () => {
      const { text, level } = takeaway({ hrv: 30, hr: 60, sleep: 7.5 })!;
      expect(text).toBe(
        "Over the last 7 days HRV averaged below your usual range, sleep in it and resting heart rate above it.",
      );
      expect(text.length).toBeLessThanOrEqual(120);
      expect(level).toBe("info");
    });

    it("dates a past window", () => {
      expect(
        takeaway({ hrv: 41, hr: 49, sleep: 7.5 }, "2026-12-29")?.text,
      ).toBe(
        "Over the 7 days to 4 Nov HRV, resting heart rate and sleep averaged in your usual range.",
      );
    });

    it("says when there are too few days to compare", () => {
      const data = buildWellnessTrendData(
        response({ baseline: wellnessBaseline([], TODAY) }),
        TODAY,
      );
      expect(data.takeaway?.text).toBe(
        "There are too few days to compare HRV, resting heart rate or sleep with your usual range.",
      );
    });
  });
});
