import { describe, expect, it } from "vitest";
import { type IntervalsWellness } from "./intervalsClient";
import { addDays } from "./utils/localDate";
import {
  baselineOldest,
  toUsualRange,
  wellnessBaseline,
} from "./wellnessBaseline";

const NEWEST = "2026-09-24";

/** One row a day for the 67 days to NEWEST; `ago` is 0 on NEWEST. */
function rows(
  of: (ago: number) => Partial<IntervalsWellness>,
): IntervalsWellness[] {
  return Array.from({ length: 67 }, (_, ago) => ({
    id: addDays(NEWEST, -ago),
    ...of(ago),
  })) as IntervalsWellness[];
}

/** 60 usual days of 49 and 51 by turns: mean 50, sample SD 1.0084. */
const alternating = (ago: number) => (ago % 2 === 0 ? 49 : 51);
const withRecent = (recent: number) =>
  wellnessBaseline(
    rows((ago) => ({ restingHR: ago < 7 ? recent : alternating(ago) })),
    NEWEST,
  ).resting_hr;

describe("wellnessBaseline", () => {
  it("averages 7 days and the 60 before them, with no day in both", () => {
    // Each window holds only its own value, so an overlap would move a mean.
    const baseline = wellnessBaseline(
      [
        ...rows((ago) => ({ hrvSDNN: ago < 7 ? 60 : 40 })),
        // One day before and one after the windows: neither counts.
        { id: addDays(NEWEST, -67), hrvSDNN: 900 } as IntervalsWellness,
        { id: addDays(NEWEST, 1), hrvSDNN: 900 } as IntervalsWellness,
      ],
      NEWEST,
    );
    expect(baseline).toMatchObject({
      recent_oldest: "2026-09-18",
      recent_newest: NEWEST,
      usual_oldest: "2026-07-20",
      usual_newest: "2026-09-17",
    });
    expect(baselineOldest(NEWEST)).toBe("2026-07-20");
    expect(baseline.hrv_sdnn_ms).toMatchObject({
      avg_7d: 60,
      days_7d: 7,
      avg_60d: 40,
      days_60d: 60,
    });
  });

  it("the usual range is the mean and 1 sample SD of the daily values", () => {
    expect(withRecent(50)).toEqual({
      avg_7d: 50,
      days_7d: 7,
      avg_60d: 50,
      days_60d: 60,
      usual_low: 49,
      usual_high: 51,
      status: "within",
    });
  });

  it("compares unrounded figures: 1.008 is inside the SD of 1.0084, 1.009 is not", () => {
    expect(withRecent(51.008).status).toBe("within");
    expect(withRecent(51.009).status).toBe("above");
    expect(withRecent(48.992).status).toBe("within");
    expect(withRecent(48.991).status).toBe("below");
  });

  it("an SD of 0 is a range of one value, with no float noise", () => {
    const same = wellnessBaseline(
      rows(() => ({ hrv: 50.1 })),
      NEWEST,
    ).hrv_rmssd_ms;
    expect(same).toMatchObject({
      usual_low: 50.1,
      usual_high: 50.1,
      status: "within",
    });
    const higher = wellnessBaseline(
      rows((ago) => ({ hrv: ago < 7 ? 50.2 : 50.1 })),
      NEWEST,
    ).hrv_rmssd_ms;
    expect(higher.status).toBe("above");
  });

  it("needs 4 of the 7 days and 30 of the 60", () => {
    const thinned = (recentDays: number, usualDays: number) =>
      wellnessBaseline(
        rows((ago) => ({
          restingHR:
            ago < recentDays || (ago >= 7 && ago < 7 + usualDays) ? 50 : null,
        })),
        NEWEST,
      ).resting_hr;

    expect(thinned(4, 30).status).toBe("within");
    expect(thinned(3, 30)).toMatchObject({
      avg_7d: null,
      days_7d: 3,
      avg_60d: 50,
      status: null,
    });
    expect(thinned(4, 29)).toMatchObject({
      avg_7d: 50,
      avg_60d: null,
      days_60d: 29,
      usual_low: null,
      usual_high: null,
      status: null,
    });
  });

  it("never mixes rMSSD and SDNN", () => {
    const baseline = wellnessBaseline(
      rows((ago) => (ago < 7 ? { hrv: 60 } : { hrvSDNN: 40 })),
      NEWEST,
    );
    expect(baseline.hrv_rmssd_ms).toMatchObject({
      avg_7d: 60,
      days_60d: 0,
      status: null,
    });
    expect(baseline.hrv_sdnn_ms).toMatchObject({
      days_7d: 0,
      avg_60d: 40,
      status: null,
    });
  });

  it("takes sleep from the seconds, not the hours rounded for display", () => {
    // 7.04 h shows as 7.0 a day.
    const { sleep_hours } = wellnessBaseline(
      rows((ago) => ({ sleepSecs: ago % 2 === 0 ? 7.04 * 3600 : 7.14 * 3600 })),
      NEWEST,
    );
    expect(sleep_hours.avg_60d).toBe(7.1);
  });

  it("gives an all-null baseline for no rows", () => {
    const empty = {
      avg_7d: null,
      days_7d: 0,
      avg_60d: null,
      days_60d: 0,
      usual_low: null,
      usual_high: null,
      status: null,
    };
    expect(wellnessBaseline([], NEWEST)).toMatchObject({
      hrv_rmssd_ms: empty,
      resting_hr: empty,
      sleep_hours: empty,
    });
  });
});

describe("toUsualRange", () => {
  it("renames every field", () => {
    expect(toUsualRange(withRecent(60))).toEqual({
      avg7d: 60,
      days7d: 7,
      avg60d: 50,
      days60d: 60,
      usualLow: 49,
      usualHigh: 51,
      status: "above",
    });
  });
});
