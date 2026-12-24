import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handledNotFound, handledRateLimit } from "../__fixtures__/errors";
import weatherForecast from "../__fixtures__/intervals/weather-forecast.json";
import { CallCancelledError } from "../callScope";
import {
  getActivityFile,
  getForecastLocations,
  getWeatherForecasts,
  type IntervalsActivity,
  type IntervalsEvent,
  type IntervalsForecast,
  listActivities,
  listPlannedWorkouts,
} from "../intervalsClient";
import { forgetAirQuality, openMeteoApi } from "../openMeteoClient";
import { getRunConditionsTool } from "./getRunConditions";
import { type RunConditionsOutputSchema } from "./outputs";

vi.mock("../intervalsClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../intervalsClient")>()),
  getActivityFile: vi.fn(),
  getForecastLocations: vi.fn(),
  getWeatherForecasts: vi.fn(),
  listActivities: vi.fn(),
  listPlannedWorkouts: vi.fn(),
}));
vi.mock("../config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../config")>()),
  getTimeZone: vi.fn(() => "UTC"),
}));

type Response = ReturnType<typeof RunConditionsOutputSchema.parse>;

const forecasts = vi.mocked(getWeatherForecasts);
const locations = vi.mocked(getForecastLocations);
const events = vi.mocked(listPlannedWorkouts);
const activities = vi.mocked(listActivities);
const file = vi.mocked(getActivityFile);

/** The invented forecast: today is dry, 2031-03-04 is wet, then dry again. */
const forecast = weatherForecast.forecasts[0] as IntervalsForecast;

const planned = (
  id: number,
  date: string,
  extra: Partial<IntervalsEvent> = {},
): IntervalsEvent => ({
  id,
  start_date_local: `${date}T00:00:00`,
  type: "Run",
  name: `Run ${id}`,
  moving_time: 3600,
  paired_activity_id: null,
  ...extra,
});
const ran = (id: string, extra: Partial<IntervalsActivity> = {}) =>
  ({
    id,
    start_date_local: "2031-02-20T07:00:00",
    type: "Run",
    name: `Activity ${id}`,
    moving_time: 3600,
    average_temp: 11,
    file_type: "fit",
    ...extra,
  }) as IntervalsActivity;

async function call(
  args: Parameters<typeof getRunConditionsTool.execute>[0] = {},
) {
  const result = await getRunConditionsTool.execute(args, "key");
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
  vi.useFakeTimers({ now: new Date("2031-03-03T07:40:00Z") });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  forecasts.mockReset().mockResolvedValue([forecast]);
  locations.mockReset().mockResolvedValue([]);
  events.mockReset().mockResolvedValue([]);
  activities.mockReset().mockResolvedValue([]);
  file.mockReset().mockResolvedValue(new Uint8Array());
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("get-run-conditions windows", () => {
  it("ranks the starts for the planned run, and names the location, the steps and the rule", async () => {
    events.mockResolvedValue([
      planned(1, "2031-03-05", { type: "VirtualRun" }),
      planned(2, "2031-03-05", { paired_activity_id: "i9" }),
      planned(3, "2031-03-05", { name: "Long run", moving_time: 7200 }),
      planned(4, "2031-03-05"),
    ]);
    const { data, text } = await call({ date: "2031-03-05" });
    expect(data).toMatchObject({
      status: "ok",
      message: null,
      location: "Exampleton",
      step_hours: 3,
      duration_min: 120,
      duration_source: "planned_run",
      planned_run: { event_id: 3, date: "2031-03-05", name: "Long run" },
      earliest_start: "05:00",
      latest_start: "21:00",
      warnings: [],
      recent_run: null,
    });
    expect(data.windows[0]).toMatchObject({
      start_from: "21:00",
      daylight: "none",
    });
    expect(text).toContain("forecast for Exampleton, in 3-hour steps");
    expect(text).toContain("it is wrong when you are elsewhere");
    expect(text).toContain('120 min, the time planned for "Long run"');
    expect(text).toContain("Best time. Start 21:00, end 23:00: feels like");
    expect(text).toContain("in the dark");
    expect(text).toContain(`Order: ${data.ranking}`);
    expect(text).toContain("Whole day: clear sky, 13.9 to 24.8 °C");
    expect(events.mock.calls[0]?.[1]).toEqual({
      oldest: "2031-03-05",
      newest: "2031-03-18",
    });
  });

  it("never returns or logs coordinates or the long place string", async () => {
    const { data, text } = await call({
      date: "2031-03-05",
      durationMin: 60,
    });
    expect(`${JSON.stringify(data)}${text}`).not.toMatch(
      /12\.3456|45\.6789|Testland/,
    );
    expect(logged).not.toHaveBeenCalled();
  });

  it("uses durationMin without reading the plan, inside the times asked for", async () => {
    const { data, text } = await call({
      date: "2031-03-04",
      durationMin: 45,
      earliestStart: "06:30",
      latestStart: "16:00",
    });
    expect(events).not.toHaveBeenCalled();
    expect(data.duration_source).toBe("argument");
    expect(data.windows.every((w) => w.dry === false)).toBe(true);
    const starts = data.windows.map((w) => w.start_from).sort();
    expect([starts[0], starts.at(-1)]).toEqual(["06:30", "15:00"]);
    expect(data.windows.find((w) => w.start_from === "15:00")?.start_to).toBe(
      "16:00",
    );
    expect(text).toContain("rain up to 0.6 mm in 3 hours");
    expect(data.windows[0]?.rain_max_mm_per_3h).toBe(0.6);
    expect(data.warnings).toEqual([
      "No judged time is dry: the best time is only the best of the wet ones.",
    ]);
    expect(text).toContain("Judged over 45 min, for starts from 06:30");
  });

  it("starts from now today, and says when the first step stands in", async () => {
    const { data, text } = await call({ durationMin: 60 });
    expect(data.date).toBe("2031-03-03");
    expect(data.earliest_start).toBe("07:40");
    expect(data.windows.map((w) => w.start_from).sort()[0]).toBe("07:40");
    expect(text).toContain("The forecast now starts at 2031-03-03 09:00");
  });

  it("says which day a planned run is on when it is not the day asked for", async () => {
    events.mockResolvedValue([planned(5, "2031-03-06")]);
    const { data } = await call();
    expect(data.status).toBe("ok");
    expect(data.warnings.join(" ")).toContain(
      'No run is still to do on 2031-03-03. The length is from the next planned run, "Run 5" on 2031-03-06',
    );
  });

  it("says to run by effort on a hot day, with no pace", async () => {
    forecasts.mockResolvedValue([
      {
        ...forecast,
        hourly: forecast.hourly!.map((h) => ({ ...h, feels_like: 29 })),
      },
    ]);
    const { data, text } = await call({ date: "2031-03-05", durationMin: 60 });
    expect(data.heat_note).toBe(
      "The best time feels like 29 °C at its worst: run by effort, not by a target pace.",
    );
    expect(text).toContain(data.heat_note);
    expect(text).not.toContain("/km");
  });

  it("warns about starts whose end is past the 3-hour steps", async () => {
    const { data } = await call({ date: "2031-03-07", durationMin: 720 });
    expect(data.status).toBe("ok");
    expect(data.warnings).toEqual([
      "Not judged, because the 3-hour steps do not cover the whole run: starts from 19:00 to 21:00.",
    ]);
  });

  it("warns about starts in a gap between the steps", async () => {
    forecasts.mockResolvedValue([
      {
        ...forecast,
        hourly: forecast.hourly!.filter((h) => h.id !== "2031-03-05 12:00"),
      },
    ]);
    const { data } = await call({
      date: "2031-03-05",
      durationMin: 60,
      earliestStart: "06:00",
      latestStart: "18:00",
    });
    expect(data.warnings).toEqual([
      "Not judged, because the 3-hour steps do not cover the whole run: starts from 09:00 to 14:00.",
    ]);
  });

  it("gives feels-like at the clock times of the window, not of the steps", async () => {
    const { text } = await call({
      date: "2031-03-05",
      durationMin: 60,
      earliestStart: "07:00",
      latestStart: "08:00",
    });
    expect(text).toContain(
      "Start 07:00 to 08:00, end 08:00 to 09:00: feels like up to 20.8 °C (17.2 to 19 at the start, 19 to 20.8 at the end)",
    );
  });

  it("shows the cold end of feels-like, which decides on a cold day", async () => {
    const cold: Record<string, number> = {
      "06": -8,
      "09": 6,
      "12": 2,
      "15": 2,
    };
    forecasts.mockResolvedValue([
      {
        ...forecast,
        hourly: forecast.hourly!.map((h) => ({
          ...h,
          feels_like: cold[h.id!.slice(11, 13)] ?? 2,
        })),
      },
    ]);
    const { data, text } = await call({
      date: "2031-03-05",
      durationMin: 180,
      earliestStart: "06:00",
      latestStart: "12:00",
    });
    expect(data.windows[0]).toMatchObject({ feels_like_min_c: 2 });
    expect(text).toContain("Best time. Start 09:00, end 12:00: feels like");
    const lines = text.split("\n").filter((line) => /Start \d/.test(line));
    expect(lines).toHaveLength(data.windows.length);
    expect(data.windows.some((w) => w.feels_like_min_c === -8)).toBe(true);
    for (const [i, w] of data.windows.entries())
      expect(lines[i]).toContain(
        w.feels_like_min_c === w.feels_like_max_c
          ? `feels like ${w.feels_like_max_c} °C (`
          : `feels like between ${w.feels_like_min_c} and ${w.feels_like_max_c} °C (`,
      );
  });

  it("uses the first location with rows, and names the others", async () => {
    forecasts.mockResolvedValue([
      { label: "Broken", error: "secret place", hourly: forecast.hourly },
      { label: "Empty", hourly: [], daily: null },
      forecast,
    ]);
    const { data } = await call({ date: "2031-03-05", durationMin: 60 });
    expect(data.location).toBe("Exampleton");
    expect(data.warnings).toEqual([
      "intervals.icu has more than one forecast location. This is the first; not used: Broken.",
    ]);
    forecasts.mockResolvedValue([
      { label: null, error: "secret place", hourly: forecast.hourly },
    ]);
    const broken = await call({ date: "2031-03-05", durationMin: 60 });
    expect(broken.data).toMatchObject({ location: null, day: null });
    expect(broken.text).toContain("forecast for a location with no name");
    expect(broken.text).toContain("reported an error for this forecast");
    expect(broken.text).not.toContain("secret place");
  });
});

describe("get-run-conditions with no windows", () => {
  it("returns the daily row past the 3-hour steps, without reading the plan", async () => {
    const { data, text } = await call({ date: "2031-03-14" });
    expect(data).toMatchObject({
      status: "daily_only",
      windows: [],
      heat_note: expect.stringContaining("The day feels like"),
      day: { date: "2031-03-14", temp_max_c: 27 },
    });
    expect(text).toContain("The 3-hour steps end at 2031-03-08 06:00");
    expect(text).toContain("less detail");
    expect(text).toContain("Whole day:");
    expect(events).not.toHaveBeenCalled();
    expect(activities).not.toHaveBeenCalled();
  });

  it("does the same on the day the steps end, and with no steps at all", async () => {
    const partial = await call({ date: "2031-03-08", durationMin: 120 });
    expect(partial.data.status).toBe("daily_only");
    expect(partial.text).toContain("they end at 2031-03-08 06:00");
    expect(partial.text).toContain("less detail");
    forecasts.mockResolvedValue([{ ...forecast, daily: [] }]);
    const noDay = await call({ date: "2031-03-08", durationMin: 120 });
    expect(noDay.data).toMatchObject({ status: "no_forecast", day: null });
    expect(noDay.text).not.toContain("whole day");
    forecasts.mockResolvedValue([{ ...forecast, hourly: null }]);
    const none = await call({ date: "2031-03-05" });
    expect(none.data.status).toBe("daily_only");
    expect(none.text).toContain("has no 3-hour steps now");
  });

  it("says where the forecast ends", async () => {
    const { data, text } = await call({ date: "2031-03-20" });
    expect(data.status).toBe("beyond_forecast");
    expect(text).toContain(
      "nothing for 2031-03-20; its last day is 2031-03-16",
    );
    forecasts.mockResolvedValue([{ hourly: forecast.hourly }]);
    const noDays = await call({ date: "2031-03-20" });
    expect(noDays.data.message).toBe(
      "The forecast has nothing for 2031-03-20.",
    );
  });

  it("says when today's start times have passed", async () => {
    const { data, text, isError } = await call({
      earliestStart: "05:00",
      latestStart: "07:00",
    });
    expect(isError).toBeUndefined();
    expect(data.status).toBe("no_time_left");
    expect(text).toContain("date 2031-03-04 for tomorrow");
  });

  it("asks for durationMin with no planned run, or one with no time", async () => {
    events.mockResolvedValue([
      planned(1, "2031-03-05", { paired_activity_id: "i1" }),
      planned(2, "2031-03-06", { type: "Ride" }),
    ]);
    const none = await call();
    expect(none.isError).toBeUndefined();
    expect(none.data).toMatchObject({ status: "no_duration", windows: [] });
    expect(none.text).toContain("Pass durationMin");
    expect(none.data.day?.date).toBe("2031-03-03");
    events.mockResolvedValue([
      planned(3, "2031-03-03", { name: null, moving_time: null }),
    ]);
    const noTime = await call();
    expect(noTime.data.status).toBe("no_duration");
    expect(noTime.text).toContain(
      '"Planned run" on 2031-03-03, has no planned',
    );
  });

  it.each([
    [[], "no_location", "No forecast location is set"],
    [
      [{ label: "Exampleton", enabled: false }],
      "location_disabled",
      "The forecast location Exampleton is turned off",
    ],
    [
      [{ label: "Exampleton", enabled: true }],
      "no_forecast",
      "gave no forecast for it now",
    ],
    [[{ enabled: null }], "no_forecast", "a location with no name"],
  ])("locations %j give status %s", async (config, status, message) => {
    forecasts.mockResolvedValue([]);
    locations.mockResolvedValue(config);
    const { data, text, isError } = await call();
    expect(isError).toBeUndefined();
    expect(data).toMatchObject({ status, windows: [], day: null });
    expect(text).toContain(message);
  });

  it("reads a 404 from the forecast or the settings as no location", async () => {
    forecasts.mockRejectedValue(handledNotFound("getWeatherForecasts"));
    locations.mockRejectedValue(handledNotFound("getForecastLocations"));
    expect((await call()).data.status).toBe("no_location");
  });
});

describe("get-run-conditions recent run", () => {
  const args = { date: "2031-03-05", durationMin: 60 };

  it("sets the best time beside the newest outdoor run of similar length, for one file read", async () => {
    activities.mockResolvedValue([
      ran("i1", { trainer: true }),
      ran("i2", { type: "Ride" }),
      ran("i3", { moving_time: 7200 }),
      ran("i4", { average_temp: null }),
      ran("i5", { moving_time: 4000 }),
      ran("i6"),
    ]);
    const { data, text } = await call(args);
    expect(data.recent_run).toMatchObject({
      activity_id: "i5",
      date: "2031-02-20",
      duration_min: 67,
      weather: { temperature_c: 11, temperature_source: "file" },
    });
    expect(data.recent_run?.difference.temperature_c).toBeGreaterThan(0);
    expect(text).toContain('"Activity i5" [i5], 67 min. Weather: 11 °C');
    expect(text).toContain("The best time against it");
    expect(file).toHaveBeenCalledTimes(1);
    expect(activities.mock.calls[0]?.[1]).toEqual({
      oldest: "2031-01-21",
      newest: "2031-03-03",
    });
  });

  it("notes a gap that moves heart rate", async () => {
    activities.mockResolvedValue([ran("i1", { average_temp: 2 })]);
    const { text } = await call(args);
    expect(text).toContain("expect a higher heart rate at the same pace");
  });

  it("keeps the answer when the activities cannot be read", async () => {
    activities.mockRejectedValue(handledRateLimit("listActivities"));
    const { data } = await call(args);
    expect(data.status).toBe("ok");
    expect(data.recent_run).toBeNull();
    expect(data.warnings[0]).toContain("rate limit was reached");
  });

  it("stops when the call is cancelled", async () => {
    activities.mockRejectedValue(new CallCancelledError("cancelled"));
    expect((await call(args)).isError).toBe(true);
  });
});

describe("get-run-conditions air quality", () => {
  const args = { date: "2031-03-05", durationMin: 60 };
  /** The forecast with the point that the parse rounded. */
  const placed = { ...forecast, lat: 12.3, lon: -45.7 };
  /** Six days of hours: smoke until 12:00 each day, and sun in the middle. */
  const airBody = (days = 6) => {
    const time = Array.from(
      { length: days * 24 },
      (_, i) => Date.UTC(2031, 2, 3, i) / 1000,
    );
    const hours = time.map((_, i) => i % 24);
    return {
      timezone: "UTC",
      hourly: {
        time,
        pm2_5: hours.map((h) => (h <= 12 ? 60 : 5)) as (number | null)[],
        ozone: hours.map(() => 70),
        uv_index: hours.map((h) => (h > 9 && h < 16 ? 8.6 : 0)),
      },
    };
  };
  const fetched = vi.fn<() => Promise<globalThis.Response>>();

  beforeEach(() => {
    forgetAirQuality();
    fetched
      .mockReset()
      .mockImplementation(async () => globalThis.Response.json(airBody()));
    vi.stubGlobal("fetch", fetched);
    vi.stubEnv("AIR_QUALITY", "on");
    forecasts.mockResolvedValue([placed]);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("sends nothing while it is off, and says off", async () => {
    vi.stubEnv("AIR_QUALITY", "");
    const { data, text } = await call(args);
    expect(fetched).not.toHaveBeenCalled();
    expect(data.air_quality).toEqual({
      status: "off",
      message: null,
      notes: [],
      caveat: null,
      attribution: null,
    });
    expect(data.windows[0]).toMatchObject({
      pm2_5_max_ug_m3: null,
      ozone_max_ug_m3: null,
      uv_index_max: null,
    });
    expect(text).not.toMatch(/Air quality|PM2\.5|UV/);
  });

  it("says smoke and sun beside the times, with the limits and the credit, and keeps the order", async () => {
    vi.stubEnv("AIR_QUALITY", "off");
    const off = await call(args);
    vi.stubEnv("AIR_QUALITY", "on");
    const { data, text } = await call(args);
    const starts = (r: Response) => r.windows.map((w) => w.start_from);
    expect(starts(data)).toEqual(starts(off.data));
    expect(data.windows[0]).toMatchObject({
      start_from: "05:00",
      pm2_5_max_ug_m3: 60,
      ozone_max_ug_m3: 70,
      uv_index_max: 0,
    });
    expect(data.air_quality.status).toBe("ok");
    expect(data.air_quality.message).toBeNull();
    expect(data.air_quality.notes).toHaveLength(1);
    expect(text).toMatch(
      /Best time\. .*, PM2\.5 \(smoke or other fine dust\) up to 60 µg\/m³ \(very poor\)\n/,
    );
    expect(text).toContain(data.air_quality.notes[0]);
    expect(text).toMatch(/Lower: start 21:00, up to 5 µg/);
    expect(text).toContain("UV index up to 9 (very high)");
    expect(text).toMatch(
      /Under the first band .*: ozone up to 70 µg\/m³\.\nAir quality and UV are/,
    );
    expect(text).toContain("check the official local readings");
    expect(text).toContain("https://open-meteo.com/, CC BY 4.0");
    expect(text).toContain(
      "Copernicus Atmosphere Monitoring Service information 2031",
    );
  });

  it("never returns or logs the rounded point, also when the read fails", async () => {
    const good = await call(args);
    forgetAirQuality();
    fetched.mockImplementation(async () =>
      globalThis.Response.json({ reason: "latitude=12.3" }, { status: 400 }),
    );
    const failed = await call(args);
    expect(failed.isError).toBeUndefined();
    expect(failed.data.status).toBe("ok");
    expect(failed.data.windows[0]?.pm2_5_max_ug_m3).toBeNull();
    expect(failed.data.air_quality).toMatchObject({
      status: "unavailable",
      message:
        "Air quality and UV could not be read: Open-Meteo answered HTTP 400.",
    });
    expect(failed.text).toContain(failed.data.air_quality.message);
    for (const { data, text } of [good, failed])
      expect(`${JSON.stringify(data)}${text}`).not.toMatch(
        /latitude|"area"|"lat"|45\.7/,
      );
    expect(logged).not.toHaveBeenCalled();
  });

  it("sends nothing without a point, or without ranked times", async () => {
    forecasts.mockResolvedValue([{ ...placed, lat: null }]);
    expect((await call(args)).text).toContain("gave no coordinates");
    forecasts.mockResolvedValue([placed]);
    const daily = await call({ date: "2031-03-14" });
    expect(daily.data.air_quality.status).toBe("no_windows");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("says when the model ends before the times, or before some of them", async () => {
    fetched.mockImplementation(async () =>
      globalThis.Response.json(airBody(2)),
    );
    const none = await call(args);
    expect(none.data.air_quality).toMatchObject({
      status: "unavailable",
      attribution: null,
    });
    expect(none.text).toContain("the model ends after about 4 days");
    forgetAirQuality();
    const partly = airBody();
    partly.hourly.pm2_5 = partly.hourly.pm2_5.map((v, i) =>
      i < 60 ? v : null,
    );
    fetched.mockImplementation(async () => globalThis.Response.json(partly));
    const some = await call(args);
    expect(some.data.air_quality.status).toBe("ok");
    expect(some.text).toContain("Some times have no value for PM2.5");
  });

  it("warns when the forecast location is in another time zone", async () => {
    fetched.mockImplementation(async () =>
      globalThis.Response.json({ ...airBody(), timezone: "Asia/Kolkata" }),
    );
    const { data, text } = await call(args);
    expect(data.air_quality.status).toBe("ok");
    expect(data.air_quality.message).toContain("5.5 h off these start times");
    expect(text).toContain(data.air_quality.message);
    expect(`${JSON.stringify(data)}${text}`).not.toContain("Kolkata");
  });

  it("reads the air beside the activities, not after them", async () => {
    let listed!: (rows: IntervalsActivity[]) => void;
    activities.mockReturnValue(
      new Promise((resolve) => {
        listed = resolve;
      }),
    );
    const pending = call(args);
    await vi.waitFor(() => expect(activities).toHaveBeenCalled());
    await vi.waitFor(() => expect(fetched).toHaveBeenCalled());
    listed([]);
    expect((await pending).data.air_quality.status).toBe("ok");
  });

  it("stops when the call is cancelled", async () => {
    vi.spyOn(openMeteoApi, "get").mockRejectedValue(
      new CallCancelledError("cancelled"),
    );
    expect((await call(args)).isError).toBe(true);
  });
});

describe("get-run-conditions errors", () => {
  it("refuses a past date, and an earliest start after the latest", async () => {
    const past = await call({ date: "2031-03-02" });
    expect(past.isError).toBe(true);
    expect(past.text).toMatch(/^❌ .*get-running-summary/);
    const reversed = await call({ earliestStart: "22:00" });
    expect(reversed.text).toMatch(/^❌ earliestStart \(22:00\) is after/);
    expect(forecasts).not.toHaveBeenCalled();
  });

  it("accepts only real 24-hour times", () => {
    const parse = (earliestStart: string) =>
      getRunConditionsTool.inputSchema.safeParse({ earliestStart }).success;
    expect(["00:00", "23:59"].map(parse)).toEqual([true, true]);
    expect(["24:00", "7:00", "07:60", "7am"].map(parse)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("reports a failed forecast or plan read", async () => {
    events.mockRejectedValue(handledRateLimit("listPlannedWorkouts"));
    const plan = await call();
    expect(plan.isError).toBe(true);
    expect(plan.text).toContain("Rate limit reached");
    forecasts.mockRejectedValue(handledRateLimit("getWeatherForecasts"));
    expect((await call()).isError).toBe(true);
  });
});
