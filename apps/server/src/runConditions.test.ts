import { describe, expect, it } from "vitest";
import weatherForecast from "./__fixtures__/intervals/weather-forecast.json";
import {
  type IntervalsForecastDay,
  type IntervalsForecastStep,
} from "./intervalsClient";
import {
  feelsLikeText,
  forecastDay,
  forecastDifferenceNote,
  heatNote,
  lastStep,
  RANKING_RULE,
  rankRunWindows,
} from "./runConditions";

const { daily, hourly } = weatherForecast.forecasts[0]!;

const DATE = "2031-03-05";
const day = (extra: Partial<IntervalsForecastDay> = {}) => ({
  id: DATE,
  sunrise: "06:30",
  sunset: "19:30",
  ...extra,
});
const step = (
  time: string,
  extra: Partial<IntervalsForecastStep> = {},
): IntervalsForecastStep => ({
  id: time.length > 5 ? time : `${DATE} ${time}`,
  temp: 15,
  feels_like: 15,
  humidity: 60,
  dew_point: 7,
  wind_speed: 2,
  wind_gust: 4,
  rain: 0,
  snow: 0,
  ...extra,
});

const judge = (args: Partial<Parameters<typeof rankRunWindows>[0]>) =>
  rankRunWindows({
    steps: hourly,
    days: daily,
    date: DATE,
    earliest: "06:00",
    latest: "18:00",
    durationMin: 60,
    ...args,
  });
const rank = (args: Parameters<typeof judge>[0]) =>
  judge(args).windows.map((w) => w.window);

describe("rankRunWindows", () => {
  it("groups the starts that the same 3-hour steps cover", () => {
    const [best] = rank({ latest: "12:00" });
    expect(best).toMatchObject({
      start_from: "07:00",
      start_to: "08:00",
      end_from: "08:00",
      end_to: "09:00",
      steps_from: "2031-03-05 06:00",
      steps_to: "2031-03-05 09:00",
      dry: true,
      temp_max_c: 21.1,
      feels_like_max_c: 20.8,
      feels_like_start_from_c: 17.2,
      feels_like_start_to_c: 19,
      feels_like_end_from_c: 19,
      feels_like_end_to_c: 20.8,
      dew_point_max_c: 13,
      wind_max_kmh: 11,
      gust_max_kmh: 17,
      daylight: "all",
    });
    // The same steps from before sunrise: equal, so the lighter start leads.
    expect(rank({}).find((w) => w.start_from === "06:00")).toMatchObject({
      start_to: "06:00",
      steps_to: "2031-03-05 09:00",
      daylight: "part",
    });
  });

  it("judges a long run on its end as well as its start", () => {
    const at = (durationMin: number) =>
      rank({ durationMin, earliest: "07:00", latest: "07:00" })[0]!;
    expect(at(60)).toMatchObject({ feels_like_max_c: 20.8 });
    expect(at(180)).toMatchObject({
      feels_like_start_from_c: 17.2,
      feels_like_end_from_c: 22,
      feels_like_max_c: 24.5,
      steps_to: "2031-03-05 12:00",
      gust_max_kmh: 30,
    });
  });

  it("reads feels-like at the start and end between the steps", () => {
    const [window] = rank({
      steps: [
        step("06:00", { feels_like: 12 }),
        step("09:00", { feels_like: 24 }),
        step("12:00", { feels_like: 30 }),
      ],
      earliest: "08:00",
      latest: "08:00",
      durationMin: 90,
    });
    expect(window).toMatchObject({
      feels_like_start_from_c: 20,
      feels_like_start_to_c: 20,
      feels_like_end_from_c: 25,
      feels_like_end_to_c: 25,
      feels_like_max_c: 30,
      feels_like_min_c: 12,
    });
  });

  it("puts dry times first, and names the wettest step", () => {
    const windows = rank({
      steps: [
        step("06:00"),
        step("09:00", { rain: 3.6 }),
        step("12:00", { feels_like: 30 }),
        step("15:00", { feels_like: 30, rain: 0.4 }),
      ],
      earliest: "06:00",
      latest: "12:00",
      durationMin: 180,
    });
    expect(windows[0]).toMatchObject({
      start_from: "12:00",
      dry: true,
      rain_max_mm_per_3h: 0.4,
    });
    expect(windows[1]).toMatchObject({
      start_from: "06:00",
      dry: false,
      rain_max_mm_per_3h: 3.6,
    });
  });

  it("ranks wet times by how wet they are before feels-like", () => {
    const starts = (early: number, late: number) =>
      rank({
        steps: [
          step("06:00", { rain: early }),
          step("09:00", { rain: early }),
          step("12:00", { rain: late, feels_like: 17 }),
          step("15:00", { rain: late, feels_like: 17 }),
        ],
        latest: "12:00",
        durationMin: 180,
      }).map((w) => w.start_from);
    expect(starts(12, 0.6)[0]).toBe("12:00");
    expect(starts(12, 3)[0]).toBe("12:00");
    // The same band, so the milder time leads.
    expect(starts(1.2, 0.6)[0]).toBe("06:00");
    expect(RANKING_RULE).toContain("under 2.5 mm, under 7.5 mm, then more");
  });

  it("takes the coolest time on a warm day and the mildest on a cold one", () => {
    const best = (morning: number, noon: number) =>
      rank({
        steps: [
          step("06:00", { feels_like: morning }),
          step("09:00", { feels_like: morning }),
          step("12:00", { feels_like: noon }),
          step("15:00", { feels_like: noon }),
        ],
        latest: "12:00",
        durationMin: 180,
      })[0]?.start_from;
    expect(best(16, 27)).toBe("06:00");
    expect(best(-8, 3)).toBe("12:00");
    expect(RANKING_RULE).toContain("closest to 10 °C");
  });

  it("breaks a tie by the lowest gust, then daylight, then the earliest start", () => {
    const steps = (gust: number) => [
      step("06:00", { wind_gust: gust }),
      step("09:00"),
      step("12:00"),
    ];
    const best = (gust: number, sunrise: string) =>
      rank({
        steps: steps(gust),
        days: [day({ sunrise })],
        latest: "09:00",
        durationMin: 180,
      })[0]?.start_from;
    expect(best(20, "05:00")).toBe("09:00");
    expect(best(4, "06:30")).toBe("07:00");
    expect(best(4, "05:00")).toBe("06:00");
  });

  it("lets the gust decide between times that feel the same to 1 °C", () => {
    const [best] = rank({
      steps: [
        step("06:00", { feels_like: 15.01, wind_gust: 18 }),
        step("09:00", { feels_like: 15.01, wind_gust: 18 }),
        step("12:00", { feels_like: 15.04 }),
        step("15:00", { feels_like: 15.04, wind_gust: 4.05 }),
      ],
      latest: "12:00",
      durationMin: 180,
    });
    expect(best).toMatchObject({ start_from: "12:00", gust_max_kmh: 15 });
  });

  describe("feels-like within 1 °C", () => {
    type Slot = [feels: number | null, gust: number, rain?: number];
    /**
     * Three starts 6 hours apart, each judged on its own two rows. Gusts are
     * m/s. Sunset is before the last one ends.
     */
    const order = (...slots: [Slot, Slot, Slot]) =>
      rank({
        steps: slots.flatMap(([feels_like, wind_gust, rain = 0], i) =>
          [6 + i * 6, 9 + i * 6].map((hour) =>
            step(`${String(hour).padStart(2, "0")}:00`, {
              feels_like,
              temp: feels_like,
              wind_gust,
              rain,
            }),
          ),
        ),
        days: [day({ sunset: "20:30" })],
        earliest: "06:00",
        latest: "18:00",
        durationMin: 180,
      })
        .map((w) => w.start_from)
        .filter((start) => ["06:00", "12:00", "18:00"].includes(start));

    it.each([
      [22.6, 21.8],
      [22.3, 21.5],
    ])("lets the gust decide between %d and %d", (calm, gusty) => {
      expect(order([28, 4], [calm, 6], [gusty, 7])).toEqual([
        "12:00",
        "18:00",
        "06:00",
      ]);
    });

    it("lets daylight decide when the gust is the same too", () => {
      expect(order([28, 4], [22.6, 6], [21.8, 6])[0]).toBe("12:00");
    });

    it("does not call a gap of exactly 1 °C equal", () => {
      expect(order([28, 4], [22.8, 6], [21.8, 7])[0]).toBe("18:00");
    });

    it("does the same on the cold side", () => {
      expect(order([-9, 4], [-0.6, 6], [0.2, 9])[0]).toBe("12:00");
    });

    it("does not let a chain of small gaps lift the furthest time", () => {
      expect(order([22.8, 4], [21.9, 6], [21, 7])).toEqual([
        "12:00",
        "18:00",
        "06:00",
      ]);
    });

    it("takes the closest when gust and daylight are the same", () => {
      expect(order([16, 4], [15.5, 4], [28, 4])[0]).toBe("12:00");
    });

    it("puts an unknown feels-like last among times as wet", () => {
      expect(order([null, 2], [28, 9], [15, 4, 3])).toEqual([
        "12:00",
        "06:00",
        "18:00",
      ]);
    });

    it("measures the same distance on both sides of 10 °C", () => {
      expect(order([4, 4], [14, 9], [28, 4])[0]).toBe("12:00");
    });

    it("is what the rule says", () => {
      expect(RANKING_RULE).toContain("the mildest on a cold one");
      expect(RANKING_RULE).toContain(
        "Times less than 1 °C further from it than the closest one left count as equal",
      );
    });
  });

  it("takes the first step when the run starts before the forecast does", () => {
    const [best] = rank({
      date: "2031-03-03",
      earliest: "07:40",
      latest: "07:40",
    });
    expect(best).toMatchObject({
      start_from: "07:40",
      end_from: "08:40",
      steps_from: "2031-03-03 09:00",
      steps_to: "2031-03-03 09:00",
      feels_like_start_from_c: 19.1,
      feels_like_end_from_c: 19.1,
    });
    // Over a step before it, the first row says nothing about the start.
    expect(
      rank({ date: "2031-03-03", earliest: "04:00", latest: "04:00" }),
    ).toEqual([]);
  });

  it("leaves out starts whose end the steps do not reach, or that span a hole", () => {
    expect(rank({ date: "2031-03-08", latest: "08:00" })).toEqual([]);
    const { windows, unjudged } = judge({
      steps: ["06:00", "09:00", "15:00", "18:00"].map((t) => step(t)),
    });
    expect(
      windows.map(({ window: w }) => [w.start_from, w.start_to]).sort(),
    ).toEqual([
      ["06:00", "06:00"],
      ["07:00", "08:00"],
      ["15:00", "17:00"],
    ]);
    expect(unjudged).toEqual([
      { start_from: "09:00", start_to: "14:00" },
      { start_from: "18:00", start_to: "18:00" },
    ]);
  });

  it("reads a value missing from one step as unknown, and ranks it last", () => {
    const windows = rank({
      steps: [
        step("06:00", { rain: null, wind_gust: null, feels_like: null }),
        step("09:00", { feels_like: null, temp: null }),
        step("12:00"),
        step("15:00"),
      ],
      latest: "12:00",
      durationMin: 180,
    });
    expect(windows[0]?.start_from).toBe("12:00");
    expect(windows.find((w) => w.start_from === "06:00")).toMatchObject({
      dry: null,
      rain_max_mm_per_3h: null,
      gust_max_kmh: null,
      feels_like_max_c: null,
      feels_like_start_from_c: 15,
      feels_like_end_from_c: null,
    });
  });

  it("follows a run past midnight, and knows no daylight without sunset", () => {
    const steps = [
      step("21:00"),
      step("2031-03-06 00:00"),
      step("2031-03-06 03:00", { temp: 9 }),
    ];
    const late = {
      steps,
      earliest: "22:30",
      latest: "22:30",
      durationMin: 120,
    };
    expect(
      rank({ ...late, days: [day(), day({ id: "2031-03-06" })] })[0],
    ).toMatchObject({
      end_from: "00:30",
      steps_to: "2031-03-06 03:00",
      daylight: "none",
    });
    expect(rank({ ...late, days: [day()] })[0]?.daylight).toBeNull();
    expect(rank({ days: [day({ sunset: null })] })[0]?.daylight).toBeNull();
  });

  it("skips rows with no readable time", () => {
    const steps = [step("soon-ish"), { ...step("06:00"), id: null }];
    expect(rank({ steps })).toEqual([]);
    expect(lastStep(steps)).toBeNull();
    expect(lastStep(hourly)).toBe("2031-03-08 06:00");
  });
});

describe("feelsLikeText", () => {
  it.each([
    [12, 20.8, "feels like up to 20.8 °C"],
    [10, 10, "feels like up to 10 °C"],
    [-8, 6, "feels like between -8 and 6 °C"],
    [4, 4, "feels like 4 °C"],
    [null, null, null],
  ])("says %s to %s", (min, max, text) => {
    expect(
      feelsLikeText({ feels_like_min_c: min, feels_like_max_c: max }),
    ).toBe(text);
  });
});

describe("forecastDay", () => {
  it("maps the daily row without its dew point", () => {
    expect(forecastDay(daily, "2031-03-04")).toEqual({
      date: "2031-03-04",
      description: "moderate rain",
      temp_min_c: 13.1,
      temp_max_c: 24,
      feels_like_morning_c: 14.6,
      feels_like_day_c: 23.7,
      feels_like_evening_c: 18.9,
      rain_mm: 8.1,
      snow_mm: 0,
      wind_max_kmh: 18,
      gust_max_kmh: 28,
      sunrise: "06:32",
      sunset: "19:23",
    });
  });

  it("is null for a day it lacks, and holds null for each absent value", () => {
    expect(forecastDay(daily, "2031-03-17")).toBeNull();
    const bare = forecastDay([{ id: DATE }], DATE)!;
    expect(Object.values(bare).filter((v) => v !== null)).toEqual([DATE]);
  });
});

describe("heatNote", () => {
  it.each([
    [24.9, 17.9, null],
    [null, null, null],
    [26, 12, "It feels like 26 °C at its worst: run by effort"],
    [20, 19, "It has a dew point of 19 °C at its worst: run by effort"],
    [31, 22, "It feels like 31 °C and has a dew point of 22 °C at its worst"],
  ])("feels like %s, dew point %s", (feels, dew, expected) => {
    const note = heatNote("It", feels, dew);
    if (expected === null) expect(note).toBeNull();
    else expect(note).toContain(expected);
    // Never a pace: the runs could not support a number (#596).
    expect(note ?? "").not.toMatch(/\/km|%/);
  });
});

describe("forecastDifferenceNote", () => {
  const difference = (dew: number | null, temperature: number | null) =>
    forecastDifferenceNote({
      temperature_c: temperature,
      humidity_pct: null,
      dew_point_c: dew,
    });
  it("notes a gap over 5 °C, by dew point first", () => {
    expect(difference(6.2, 1)).toBe(
      "The forecast dew point is +6.2 °C against that run: expect a higher heart rate at the same pace.",
    );
    expect(difference(null, -7)).toContain(
      "temperature is -7.0 °C against that run: expect a lower heart rate",
    );
    expect(difference(2, 9)).toBeNull();
    expect(difference(null, null)).toBeNull();
  });
});
