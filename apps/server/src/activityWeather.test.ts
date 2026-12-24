import { describe, expect, it } from "vitest";
import {
  type ActivityWind,
  buildActivityWeather,
  compareTemperatures,
  dewPointC,
  formatTemperatureAverage,
  formatWeatherLine,
  halvesWindNote,
  temperatureReading,
  weatherDifference,
  weatherNote,
  windNote,
} from "./activityWeather";

const NO_WIND = {
  wind_speed_kmh: null,
  wind_gust_kmh: null,
  wind_from_deg: null,
  wind_from: null,
  headwind_pct: null,
  tailwind_pct: null,
  max_rain_mm_per_h: null,
};

/** An activity record's wind and rain as intervals.icu sends them, in m/s. */
const windRecord = {
  average_wind_speed: 4,
  average_wind_gust: 9.2,
  prevailing_wind_deg: 202,
  headwind_percent: 40.4,
  tailwind_percent: 37.6,
  max_rain: 0.54,
};

describe("dewPointC", () => {
  it.each([
    // Reference values from the Magnus formula tables (±0.1 °C).
    [18, 87, 15.8],
    [20, 50, 9.3],
    [30, 70, 23.9],
    [0, 100, 0],
  ])("%s °C at %s%% is %s °C", (temperature, humidity, expected) => {
    expect(dewPointC(temperature, humidity)).toBeCloseTo(expected, 1);
  });
});

describe("buildActivityWeather", () => {
  it("has no weather for an indoor activity, whatever the record and the file hold (#517)", () => {
    expect(
      buildActivityWeather(
        { trainer: true, average_weather_temp: 18.4, average_temp: 21 },
        {
          temperatureC: 19,
          humidityPct: 84,
          source: "session developer field",
        },
      ),
    ).toBeNull();
  });

  const fit = {
    humidityPct: 87,
    temperatureC: 18,
    source: "session developer field" as const,
  };

  it("takes the temperature and dew point from the file's humidity pair", () => {
    expect(
      buildActivityWeather(
        { average_temp: 18, average_weather_temp: 21, average_feels_like: 22 },
        fit,
      ),
    ).toEqual({
      temperature_c: 18,
      temperature_source: "file",
      feels_like_c: 22,
      humidity_pct: 87,
      dew_point_c: 15.8,
      ...NO_WIND,
    });
  });

  it("prefers intervals.icu's weather service over the file's temperature when the file has no humidity", () => {
    expect(
      buildActivityWeather(
        { average_temp: 30, average_weather_temp: 19.46 },
        null,
      ),
    ).toEqual({
      temperature_c: 19.5,
      temperature_source: "intervals.icu",
      feels_like_c: null,
      humidity_pct: null,
      dew_point_c: null,
      ...NO_WIND,
    });
  });

  it("falls back to the file's average temperature", () => {
    expect(buildActivityWeather({ average_temp: 22 }, null)).toMatchObject({
      temperature_c: 22,
      temperature_source: "file",
      dew_point_c: null,
    });
  });

  it("uses the activity's file temperature for the dew point when the pair has none", () => {
    expect(
      buildActivityWeather(
        { average_temp: 18 },
        { ...fit, temperatureC: null },
      ),
    ).toMatchObject({ temperature_c: 18, dew_point_c: 15.8 });
  });

  it("converts the wind from m/s and names where it blows from (#595)", () => {
    expect(buildActivityWeather(windRecord, null)).toMatchObject({
      wind_speed_kmh: 14.4,
      wind_gust_kmh: 33.1,
      wind_from_deg: 202,
      wind_from: "SSW",
      headwind_pct: 40,
      tailwind_pct: 38,
      max_rain_mm_per_h: 0.54,
    });
  });

  it.each([
    [0, "N"],
    [22, "NNE"],
    [45, "NE"],
    [180, "S"],
    [337, "NNW"],
    [360, "N"],
  ])("reads %s degrees as %s", (deg, point) => {
    expect(
      buildActivityWeather({ ...windRecord, prevailing_wind_deg: deg }, null)
        ?.wind_from,
    ).toBe(point);
  });

  it("does not read a 0 for rain or the shares as weather without a wind speed", () => {
    expect(
      buildActivityWeather(
        {
          average_wind_speed: null,
          prevailing_wind_deg: 0,
          headwind_percent: 0,
          tailwind_percent: 0,
          max_rain: 0,
        },
        null,
      ),
    ).toBeNull();
  });

  it("has no wind for an indoor activity", () => {
    expect(
      buildActivityWeather({ ...windRecord, trainer: true }, null),
    ).toBeNull();
  });

  it("is null when there is no weather at all", () => {
    expect(buildActivityWeather({}, null)).toBeNull();
  });
});

describe("formatWeatherLine", () => {
  it("names each value and the source", () => {
    expect(
      formatWeatherLine({
        temperature_c: 18,
        temperature_source: "file",
        feels_like_c: null,
        humidity_pct: 87,
        dew_point_c: 15.8,
        ...NO_WIND,
      }),
    ).toBe("Weather: 18 °C, humidity 87%, dew point 15.8 °C (activity file)");
    expect(formatWeatherLine(null)).toBeNull();
  });

  it("adds the wind with its unit, the crosswind the shares leave, and the rain", () => {
    expect(
      formatWeatherLine(
        buildActivityWeather({ ...windRecord, average_temp: 18 }, null),
      ),
    ).toBe(
      "Weather: 18 °C (activity file); modelled wind 14.4 km/h from the SSW, gusts 33.1 km/h, headwind 40%, tailwind 38%, crosswind 22%, rain up to 0.54 mm/h",
    );
  });

  it("prints a wind with nothing else, and says when it was dry", () => {
    expect(
      formatWeatherLine(
        buildActivityWeather({ average_wind_speed: 2, max_rain: 0 }, null),
      ),
    ).toBe("Weather: modelled wind 7.2 km/h, no rain");
    expect(
      formatWeatherLine(
        buildActivityWeather({ average_wind_speed: 2, max_rain: 0.04 }, null),
      ),
    ).toBe("Weather: modelled wind 7.2 km/h, rain up to 0.04 mm/h");
  });
});

const wind = (speed: number | null, head: number | null): ActivityWind => ({
  wind_speed_kmh: speed,
  wind_gust_kmh: null,
  wind_from_deg: null,
  wind_from: null,
  headwind_pct: head,
  tailwind_pct: null,
});

describe("windNote", () => {
  const run = (speed: number, head: number) =>
    buildActivityWeather(
      { average_wind_speed: speed, headwind_percent: head },
      null,
    );

  it("gives both headwind shares and names no cause", () => {
    expect(windNote(run(4, 22), run(2, 42))).toBe(
      "The headwind share differs: 22% of activity 1 (modelled wind 14.4 km/h) and 42% of activity 2 (7.2 km/h). No pace is corrected for wind.",
    );
  });

  it("says nothing under 20 points, under 3 m/s on both, or without wind on a side", () => {
    expect(windNote(run(4, 22), run(4, 41))).toBeNull();
    expect(windNote(run(2.9, 10), run(2.9, 60))).toBeNull();
    expect(windNote(run(3, 10), run(1, 60))).not.toBeNull();
    expect(windNote(run(4, 22), null)).toBeNull();
  });
});

describe("halvesWindNote", () => {
  it("names the half that was into the wind", () => {
    expect(halvesWindNote(wind(18, 2), wind(16, 86))).toBe(
      "The second half was mostly into the wind: headwind for 2% of the first half and 86% of the second (modelled wind 18 and 16 km/h). The verdict is not corrected for wind.",
    );
    expect(halvesWindNote(wind(18, 45), wind(16, 5))).toMatch(
      /^The first half was more into the wind:/,
    );
  });

  it("says nothing under 30 points or in a light wind", () => {
    expect(halvesWindNote(wind(18, 20), wind(18, 49))).toBeNull();
    expect(halvesWindNote(wind(10, 2), wind(10, 86))).toBeNull();
    expect(halvesWindNote(wind(18, null), wind(18, 86))).toBeNull();
  });

  it("needs the wind in the half it names, not in the other", () => {
    expect(halvesWindNote(wind(3, 80), wind(12, 20))).toBeNull();
    expect(halvesWindNote(wind(12, 20), wind(3, 80))).toBeNull();
    expect(halvesWindNote(wind(12, 80), wind(3, 20))).toMatch(
      /^The first half was mostly into the wind:/,
    );
  });
});

describe("weatherNote", () => {
  const weather = (temperature: number, dewPoint: number | null) => ({
    temperature_c: temperature,
    temperature_source: "file" as const,
    feels_like_c: null,
    humidity_pct: dewPoint == null ? null : 70,
    dew_point_c: dewPoint,
    ...NO_WIND,
  });

  it("notes a dew point gap above 5 °C, signed activity 2 minus activity 1", () => {
    const difference = weatherDifference(weather(12, 6.2), weather(24, 17.5));
    expect(difference).toEqual({
      temperature_c: 12,
      humidity_pct: 0,
      dew_point_c: 11.3,
    });
    expect(weatherNote(difference)).toMatch(
      /^The dew point differs by \+11\.3 °C \(activity 2 minus activity 1\): warmer, more humid air raises heart rate/,
    );
  });

  it("says nothing at 5 °C or less, even with a larger temperature gap", () => {
    expect(
      weatherNote(weatherDifference(weather(10, 8), weather(20, 13))),
    ).toBeNull();
  });

  it("falls back to the temperature when either side has no dew point", () => {
    expect(
      weatherNote(weatherDifference(weather(25, null), weather(14, 9))),
    ).toMatch(/^The temperature differs by -11.0 °C/);
    expect(
      weatherNote(weatherDifference(weather(18, null), weather(20, null))),
    ).toBeNull();
    expect(weatherNote(weatherDifference(null, weather(20, 10)))).toBeNull();
  });
});

describe("compareTemperatures", () => {
  const file = (average_temp: number, seconds = 3600) =>
    temperatureReading({ average_temp }, seconds);
  const service = (average_weather_temp: number) =>
    temperatureReading({ average_weather_temp }, 3600);
  const both = (average_weather_temp: number, average_temp: number) =>
    temperatureReading({ average_weather_temp, average_temp }, 3600);

  it("weights by seconds, and notes only a change above 5 °C", () => {
    const at = (later: number) =>
      compareTemperatures([file(10, 3600), file(14, 1200)], [file(later)]);
    expect(at(16)).toEqual({
      earlier: { temperatureC: 11, source: "file", runs: 2 },
      later: { temperatureC: 16, source: "file", runs: 1 },
      changeC: 5,
      notCompared: null,
      note: null,
    });
    expect(at(16.1).note).toMatch(/5\.1 °C warmer/);
    expect(at(5.9).note).toMatch(/5\.1 °C cooler/);
  });

  it("stays on one source when the weather service starts mid-window", () => {
    const found = compareTemperatures(
      [file(20), file(20)],
      [both(12, 21), both(12, 21)],
    );
    expect(found.later).toEqual({ temperatureC: 21, source: "file", runs: 2 });
    expect(found.changeC).toBe(1);
  });

  it("takes the source with more runs in its thinner half, else the weather service", () => {
    const source = (...halves: Parameters<typeof compareTemperatures>) =>
      compareTemperatures(...halves).earlier?.source;
    expect(source([both(12, 20), file(20)], [both(12, 20), file(20)])).toBe(
      "file",
    );
    expect(source([both(12, 20)], [both(12, 20)])).toBe("intervals.icu");
  });

  it("never compares two sources, and says which half has no temperature", () => {
    expect(compareTemperatures([file(10)], [service(30)])).toMatchObject({
      earlier: { source: "file" },
      later: { source: "intervals.icu" },
      changeC: null,
      notCompared: expect.stringContaining("a different source in each half"),
      note: null,
    });
    const indoors = temperatureReading(
      { average_temp: 24, average_weather_temp: 9, trainer: true },
      3600,
    );
    expect(compareTemperatures([indoors], [file(10)])).toMatchObject({
      earlier: null,
      notCompared: expect.stringContaining("no run in the earlier half"),
    });
    expect(compareTemperatures([file(10)], [indoors]).notCompared).toContain(
      "no run in the later half",
    );
    expect(compareTemperatures([], []).notCompared).toContain(
      "no run in either half",
    );
  });

  it("reads a run's temperature as buildActivityWeather gives it", () => {
    const row = { average_temp: 17.283783 };
    expect(temperatureReading(row, 3600).temperatures.file).toBe(17.3);
    expect(buildActivityWeather(row, null)?.temperature_c).toBe(17.3);
  });

  it("prints a half with its coverage and source", () => {
    const { earlier } = compareTemperatures([file(10)], [file(10)]);
    expect(formatTemperatureAverage(earlier, 3)).toBe(
      "10 °C from 1 of 3 runs (activity file)",
    );
    expect(formatTemperatureAverage(null, 3)).toBe("unknown");
  });
});
