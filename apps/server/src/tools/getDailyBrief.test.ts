import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handledNotFound, handledRateLimit } from "../__fixtures__/errors";
import weatherForecast from "../__fixtures__/intervals/weather-forecast.json";
import { CallCancelledError } from "../callScope";
import { resetFormDisplay } from "../formDisplay";
import {
  type DateRange,
  getActivityFile,
  getAthleteFormAsPercent,
  getForecastLocations,
  getWeatherForecasts,
  getWellness,
  type IntervalsActivity,
  type IntervalsEvent,
  type IntervalsForecast,
  type IntervalsWellness,
  listActivities,
  listPlannedWorkouts,
} from "../intervalsClient";
import { openMeteoApi } from "../openMeteoClient";
import { addDays, daysBetween } from "../utils/localDate";
import { getDailyBriefTool } from "./getDailyBrief";
import { getFitnessTrendTool } from "./getFitnessTrend";
import { getPlannedWorkoutsTool } from "./getPlannedWorkouts";
import { getRunConditionsTool } from "./getRunConditions";
import { getTrainingLoadTool } from "./getTrainingLoad";
import { getWellnessTool } from "./getWellness";
import { type DailyBriefOutputSchema } from "./outputs";

vi.mock("../intervalsClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../intervalsClient")>()),
  getActivityFile: vi.fn(),
  getAthleteFormAsPercent: vi.fn(),
  getForecastLocations: vi.fn(),
  getWeatherForecasts: vi.fn(),
  getWellness: vi.fn(),
  listActivities: vi.fn(),
  listPlannedWorkouts: vi.fn(),
}));
type Brief = ReturnType<typeof DailyBriefOutputSchema.parse>;

const wellness = vi.mocked(getWellness);
const activities = vi.mocked(listActivities);
const events = vi.mocked(listPlannedWorkouts);
const forecasts = vi.mocked(getWeatherForecasts);
const locations = vi.mocked(getForecastLocations);

/** A Monday, dry in the invented forecast. */
const TODAY = "2031-03-03";
const day = (n: number) => addDays(TODAY, n);
const forecast = weatherForecast.forecasts[0] as IntervalsForecast;

const planned = (
  id: number,
  date: string,
  extra: Partial<IntervalsEvent> = {},
): IntervalsEvent => ({
  id,
  start_date_local: `${date}T00:00:00`,
  type: "Run",
  name: `Session ${id}`,
  distance: 10_000,
  moving_time: 3600,
  icu_training_load: 60,
  paired_activity_id: null,
  ...extra,
});
const TEMPO = planned(1, TODAY, {
  name: "Tempo",
  description: "Easy to the park, then the tempo.",
  workout_doc: {
    steps: [
      { distance: 2000, warmup: true },
      { distance: 8000, pace: { start: 280, end: 270, units: "secs/km" } },
    ],
  },
});
const PLAN = [
  TEMPO,
  planned(2, day(2)),
  planned(3, day(4)),
  planned(4, day(4), { type: "WeightTraining", distance: 0 }),
  planned(5, day(6)),
];

const ran = (
  id: string,
  date: string,
  extra: Partial<IntervalsActivity> = {},
) =>
  ({
    id,
    start_date_local: `${date}T07:00:00`,
    type: "Run",
    name: `Activity ${id}`,
    distance: 10_000,
    moving_time: 3000,
    icu_training_load: 50,
    icu_hr_zones: [140, 150, 160, 170, 190],
    icu_hr_zone_times: [600, 1200, 300, 600, 300],
    ...extra,
  }) as IntervalsActivity;
/** A run every other day for 10 weeks, and strength the day before today. */
const HISTORY = [
  ran("i900", day(-1), {
    type: "WeightTraining",
    name: "Strength",
    distance: null,
    icu_training_load: 18,
    icu_hr_zone_times: [3000, 0, 0, 0, 0],
  }),
  ...Array.from({ length: 35 }, (_, i) => ran(`i${100 + i}`, day(-2 * i - 2))),
];

/** `date`'s row. HRV falls and resting HR rises over the last week. */
function row(date: string): IntervalsWellness {
  const ago = daysBetween(date, TODAY);
  const wave = ago % 3;
  return {
    id: date,
    ctl: 40 + ago * 0.05,
    atl: 48.4 - ago * 0.31,
    ctlLoad: 30,
    atlLoad: 30,
    hrvSDNN: ago < 7 ? 30 : 40 + wave,
    restingHR: ago < 7 ? 56 : 50 + wave,
    sleepSecs: 27_000 + wave * 900,
  };
}
/** The rows of `range`, with `extra` laid over some dates. */
const rows =
  (extra: Record<string, Partial<IntervalsWellness>> = {}) =>
  async (_key: string, range: DateRange) =>
    Array.from(
      { length: daysBetween(range.oldest, range.newest) + 1 },
      (_, i) => addDays(range.oldest, i),
    ).map((date) => ({ ...row(date), ...extra[date] }));
const NOT_SYNCED = { hrvSDNN: null, restingHR: null, sleepSecs: null };

const within = <T extends { start_date_local: string }>(
  items: T[],
  { oldest, newest }: DateRange,
) =>
  items.filter((item) => {
    const date = item.start_date_local.slice(0, 10);
    return date >= oldest && date <= newest;
  });

async function brief() {
  const result = await getDailyBriefTool.execute({}, "key");
  return {
    isError: "isError" in result ? result.isError : undefined,
    text: result.content[0]!.text,
    data: ("structuredContent" in result
      ? result.structuredContent
      : undefined) as Brief,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(`${TODAY}T06:40:00Z`) });
  vi.spyOn(console, "error").mockImplementation(() => {});
  resetFormDisplay();
  wellness.mockReset().mockImplementation(rows());
  activities
    .mockReset()
    .mockImplementation(async (_key, range) => within(HISTORY, range));
  events
    .mockReset()
    .mockImplementation(async (_key, range) => within(PLAN, range));
  forecasts.mockReset().mockResolvedValue([forecast]);
  locations.mockReset().mockResolvedValue([]);
  vi.mocked(getAthleteFormAsPercent).mockReset().mockResolvedValue(false);
  vi.mocked(getActivityFile).mockReset().mockResolvedValue(new Uint8Array());
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("get-daily-brief on a normal morning", () => {
  it("says each part, in the text and the structured result", async () => {
    const { data, text } = await brief();

    expect(data.sessions_today).toMatchObject([
      { event_id: 1, name: "Tempo", status: "to_do", activity_id: null },
    ]);
    expect(data.sessions_today![0]!.steps).toHaveLength(2);
    // The next two planned days, not the next two sessions.
    expect(data.next_sessions!.map((s) => s.event_id)).toEqual([2, 3, 4]);
    expect(data.recovery).toMatchObject({
      date: TODAY,
      synced_today: true,
      hrv_rmssd_ms: null,
      hrv_sdnn_ms: { value: 30, status: "below" },
      resting_hr: { value: 56, status: "above" },
      sleep_hours: { status: "within" },
    });
    expect(data.form).toMatchObject({
      as_of: TODAY,
      scope: "whole-body",
      tsb: -8.4,
      state: "fatigue above fitness",
    });
    expect(data.recent_from).toBe(day(-2));
    expect(data.recent_activities).toMatchObject([
      { activity_id: "i900", load: 18, hard_zone_s: null, hard_zone_pct: null },
      { activity_id: "i100", load: 50, hard_zone_s: 900, hard_zone_pct: 30 },
    ]);
    expect(data.volume_spikes).toEqual([]);
    expect(data.care_note).toBeNull();
    expect(data.best_time).toMatchObject({
      session: "Tempo",
      duration_min: 60,
      location: "Exampleton",
      dry: true,
    });
    expect(data.missing).toEqual([
      `How the athlete feels: no soreness, fatigue or injury score from ${day(-2)} to ${TODAY}.`,
    ]);

    expect(data.headline).toMatch(
      /^"Tempo" is still to do today; over the last 7 days HRV averaged below your usual range, sleep averaged in your usual range and resting heart rate averaged above your usual range; whole-body form is minus 8\.4, down 2\.5 in a week, with fatigue above fitness; the best time to start is at 21:00, in the dark\.$/,
    );
    for (const part of [
      data.headline,
      'Today: Run "Tempo", to do; planned 10 km, 1:00:00, load 60',
      `Wed ${day(2)}: Run "Session 2", to do`,
      'Best time for "Tempo" (60 min), forecast for Exampleton: start',
      "Recovery (Mon 2031-03-03, today):",
      "HRV SDNN: 30 ms; 7-day average 30.0 ms (7 of 7 days), below",
      `Form (whole-body, ${TODAY}): TSB -8.4, fatigue above fitness`,
      'WeightTraining "Strength" [i900]: 50:00, load 18',
      "15:00 in hard HR zones (30%)",
      ...data.missing,
    ])
      expect(text).toContain(part);
    // Only a spike is worth a line, and a set target needs no description.
    expect(text).not.toContain("spike");
    expect(text).not.toContain("description");
  });

  it("keeps a full week near the sizes docs/tools.md states", async () => {
    events.mockResolvedValue([
      planned(1, TODAY, {
        name: "6 x 1 km",
        workout_doc: {
          steps: [
            { distance: 2000, warmup: true },
            {
              reps: 6,
              steps: [
                {
                  distance: 1000,
                  pace: { start: 250, end: 240, units: "secs/km" },
                },
                { duration: 90 },
              ],
            },
            { distance: 2000, cooldown: true },
          ],
        },
      }),
      planned(2, TODAY, { type: "WeightTraining", name: "Gym", distance: 0 }),
      planned(3, day(1)),
      planned(4, day(2)),
      planned(5, day(2), { type: "WeightTraining", distance: 0 }),
    ]);
    activities.mockImplementation(async (_key, range) =>
      within(
        [
          ...HISTORY,
          ran("i800", day(-1), { name: "Easy run with a friend" }),
          ran("i801", day(-1), { type: "Ride", name: "Ride to work" }),
          ran("i802", day(-2), { type: "WeightTraining", name: "Gym" }),
        ],
        range,
      ),
    );
    wellness.mockImplementation(
      rows({
        [day(-1)]: {
          soreness: 2,
          fatigue: 2,
          injury: 1,
          comments: "Legs a little heavy after the long run, slept well.",
        },
        [TODAY]: { ...NOT_SYNCED, sleepScore: 88, readiness: 61 },
      }),
    );
    const { data, text } = await brief();
    expect(data.today_scores).toMatchObject({ sleep_score: 88, readiness: 61 });
    expect(data.recent_activities).toHaveLength(5);
    expect(text.length).toBeLessThan(3000);
    expect(JSON.stringify(data).length).toBeLessThan(4300);
  });

  it("sends one request per part, and none for a FIT file or the plan twice", async () => {
    await brief();
    for (const read of [wellness, activities, events, forecasts])
      expect(read).toHaveBeenCalledTimes(1);
    expect(locations).not.toHaveBeenCalled();
    expect(getActivityFile).not.toHaveBeenCalled();
    expect(getAthleteFormAsPercent).not.toHaveBeenCalled();
  });

  it("reads no air quality, also when it is on", async () => {
    vi.stubEnv("AIR_QUALITY", "on");
    const read = vi.spyOn(openMeteoApi, "get");
    forecasts.mockResolvedValue([
      {
        ...(weatherForecast.forecasts[0] as IntervalsForecast),
        lat: 12.3,
        lon: -45.7,
      },
    ]);
    const { data, text } = await brief();
    vi.unstubAllEnvs();
    expect(data.best_time).not.toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(`${JSON.stringify(data)}${text}`).not.toContain("45.7");
  });
});

describe("get-daily-brief against the tools that own its numbers", () => {
  // biome-ignore lint/suspicious/noExplicitAny: six tools' payloads, each read by field.
  type Payload = Record<string, any>;
  const structured = (result: object) =>
    "structuredContent" in result ? (result.structuredContent as Payload) : {};

  it.each([
    ["synced", {}],
    [
      "not synced",
      {
        [TODAY]: { ...NOT_SYNCED, ctl: null, atl: null },
        [day(-7)]: { ctl: 44 },
      },
    ],
  ])("has the same numbers for the day: %s", async (_label, extra) => {
    wellness.mockImplementation(rows(extra));
    const { data } = await brief();

    const w = structured(await getWellnessTool.execute({}, "key"));
    const shown = w.last_synced_day ?? w.days[0];
    expect(data.recovery!.date).toBe(shown.date);
    for (const field of ["hrv_sdnn_ms", "resting_hr", "sleep_hours"] as const)
      expect(data.recovery![field]).toEqual({
        value: shown[field],
        ...w.baseline[field],
      });

    const f = structured(
      await getFitnessTrendTool.execute(
        { days: 90, runOnly: false, targetTsb: 10 },
        "key",
      ),
    );
    expect(data.form).toMatchObject({
      as_of: f.current.date,
      ctl: f.current.ctl,
      atl: f.current.atl,
      tsb: f.current.tsb,
      ...f.trend,
    });

    const p = structured(
      await getPlannedWorkoutsTool.execute(
        { oldest: TODAY, newest: day(13) },
        "key",
      ),
    );
    for (const s of [...data.sessions_today!, ...data.next_sessions!]) {
      const { description: _, ...rest } = s as Record<string, unknown>;
      expect(
        p.workouts.find((x: { event_id: number }) => x.event_id === s.event_id),
      ).toMatchObject(rest);
    }

    const c = structured(await getRunConditionsTool.execute({}, "key"));
    expect(c.windows[0]).toMatchObject({
      start_from: data.best_time!.start_from,
      start_to: data.best_time!.start_to,
      feels_like_max_c: data.best_time!.feels_like_max_c,
      feels_like_min_c: data.best_time!.feels_like_min_c,
      gust_max_kmh: data.best_time!.gust_max_kmh,
    });
  });

  it("gives the volume spikes of this week and last week as get-training-load words them", async () => {
    // Last week has far more than the 4 weeks before it, and so has an old one.
    activities.mockImplementation(async (_key, range) =>
      within(
        [
          ...HISTORY,
          ran("i800", day(-2), { distance: 60_000 }),
          ran("i801", day(-20), { distance: 90_000 }),
        ],
        range,
      ),
    );
    const { data, text } = await brief();
    const load = structured(await getTrainingLoadTool.execute({}, "key"));
    expect(data.volume_spikes).toHaveLength(1);
    const [spike] = data.volume_spikes!;
    expect(spike!.week_starting).toBe(day(-7));
    const line = `Week of ${day(-7)}: ${spike!.reason}`;
    expect(load.warnings).toContain(line);
    expect(text).toContain(line);
    expect(data.headline).toContain(
      "run volume in the week of Monday 24 February shows a sharp rise",
    );
  });
});

describe("get-daily-brief on other mornings", () => {
  it("says that today has not synced, and names the day the values are from", async () => {
    wellness.mockImplementation(rows({ [TODAY]: NOT_SYNCED }));
    const { data, text } = await brief();
    expect(data.recovery).toMatchObject({ date: day(-1), synced_today: false });
    expect(data.missing[0]).toBe(
      `Today's HRV, resting HR and sleep hours: not synced yet. The newest day with any is ${day(-1)}: do not call it last night.`,
    );
    expect(data.headline).toContain(
      "last night's HRV, resting heart rate and sleep hours have not synced yet, and over",
    );
    expect(text).toContain("Recovery (Sun 2031-03-02, not today):");
    // The row still has today's fitness and fatigue.
    expect(data.form!.as_of).toBe(TODAY);
  });

  it("shows today's sleep score and readiness, synced or not, and never yesterday's", async () => {
    const line = "Scores for today from the athlete's device or app: ";
    const scores = { sleepScore: 88, readiness: 61 };
    wellness.mockImplementation(
      rows({ [TODAY]: { ...NOT_SYNCED, ...scores } }),
    );
    const unsynced = await brief();
    expect(unsynced.data.recovery).toMatchObject({
      date: day(-1),
      synced_today: false,
    });
    expect(unsynced.data.today_scores).toEqual({
      sleep_score: 88,
      readiness: 61,
    });
    expect(unsynced.text).toContain(`${line}sleep score 88, readiness 61.`);

    wellness.mockImplementation(rows({ [TODAY]: { readiness: 61 } }));
    const synced = await brief();
    expect(synced.data.recovery!.synced_today).toBe(true);
    expect(synced.data.today_scores).toEqual({
      sleep_score: null,
      readiness: 61,
    });
    expect(synced.text).toContain(`${line}readiness 61.`);

    wellness.mockImplementation(
      rows({ [TODAY]: NOT_SYNCED, [day(-1)]: scores }),
    );
    const yesterday = await brief();
    expect(yesterday.data.today_scores).toBeNull();
    expect(yesterday.text).not.toContain(line);
  });

  it("reads a rest day as no workout planned, with no forecast read", async () => {
    events.mockResolvedValue(PLAN.slice(1));
    const { data, text } = await brief();
    expect(data.sessions_today).toEqual([]);
    expect(data.best_time).toBeNull();
    expect(data.missing.join()).not.toContain("best time");
    const races =
      "Races and notes on the calendar: never read, so today may still have one.";
    expect(data.missing).toContain(races);
    expect(text).toContain(races);
    expect(data.headline).toMatch(/^No workout is planned today; /);
    expect(text).toContain("Today: no workout is planned.");
    expect(forecasts).not.toHaveBeenCalled();
  });

  it("marks a done session, and gives no best time for it", async () => {
    events.mockResolvedValue([
      { ...TEMPO, paired_activity_id: "i700" },
      planned(6, TODAY, {
        type: "WeightTraining",
        name: "Gym",
        moving_time: 0,
      }),
    ]);
    activities.mockResolvedValue([ran("i700", TODAY)]);
    const { data, text } = await brief();
    expect(data.sessions_today).toMatchObject([
      { status: "done", activity_id: "i700" },
      { status: "to_do" },
    ]);
    expect(data.headline).toMatch(
      /^"Gym" is still to do today, with "Tempo" done;/,
    );
    expect(text).toContain('Today: Run "Tempo", done [i700]');
    expect(data.warnings).toEqual([]);
    expect(forecasts).not.toHaveBeenCalled();
  });

  it("warns when a run of today is not paired with the session still to do", async () => {
    activities.mockResolvedValue([ran("i700", TODAY)]);
    const { data, text } = await brief();
    expect(data.warnings[0]).toBe(
      'Recorded today and not paired with a session of today: "Activity i700" [i700]. A session marked to do may be done.',
    );
    expect(text).toContain(data.warnings[0]);
  });

  it("does not offer a run as the gym session still to do", async () => {
    events.mockResolvedValue([
      { ...TEMPO, paired_activity_id: "i700" },
      planned(6, TODAY, { type: "WeightTraining", name: "Gym" }),
    ]);
    activities.mockResolvedValue([ran("i700", TODAY), ran("i701", TODAY)]);
    expect((await brief()).data.warnings).toEqual([]);

    activities.mockResolvedValue([
      ran("i700", TODAY),
      ran("i701", TODAY),
      ran("i702", TODAY, { type: "WeightTraining" }),
    ]);
    const { warnings } = (await brief()).data;
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('session of today: "Activity i702" [i702].');
  });

  it("keeps the description when a target can only be in it, and passes on a name that disagrees", async () => {
    events.mockResolvedValue([
      planned(1, TODAY, {
        name: "Long 20 km",
        description: "Last 5 km at marathon effort.",
        workout_doc: { steps: [{ distance: 10_000 }] },
      }),
      planned(2, day(1), { workout_doc: null, distance: null }),
    ]);
    const { data, text } = await brief();
    expect(data.sessions_today![0]).toMatchObject({
      target_source: "text",
      description: "Last 5 km at marathon effort.",
    });
    expect(text).toContain("a main step has no set target");
    expect(data.warnings[0]).toContain('"Long 20 km" on 2031-03-03: The name');
  });

  it("says that no target is set, and that a session has no time for a forecast", async () => {
    events.mockResolvedValue([
      planned(1, TODAY, { moving_time: null, icu_training_load: null }),
    ]);
    const { data, text } = await brief();
    expect(text).toContain("no target is set for the main steps");
    expect(data.missing).toContain(
      'The best time for "Session 1": it has no planned time.',
    );
  });

  it("gives a logged injury as a reason to ease off, not a diagnosis", async () => {
    wellness.mockImplementation(
      rows({
        [day(-1)]: { injury: 2, soreness: 3, comments: "Left calf\ntight" },
        [day(-2)]: { injury: 1 },
        [day(-3)]: { injury: 4 },
      }),
    );
    const { data, text } = await brief();
    expect(data.logged_scores).toEqual([
      {
        date: day(-1),
        soreness: 3,
        fatigue: null,
        injury: 2,
        labels: "soreness 3 (High), injury 2 (Niggle)",
        comment: "Left calf tight",
      },
      expect.objectContaining({ date: day(-2), comment: null }),
    ]);
    expect(data.care_note).toBe(
      `injury 2 (Niggle) was logged on ${day(-1)}: ease off, and get it checked if it is new, worse or stays. This is not a diagnosis.`,
    );
    expect(text).toContain(
      `Logged Sun ${day(-1)}: soreness 3 (High), injury 2 (Niggle), comment "Left calf tight"`,
    );
    expect(text).toContain(data.care_note);
    expect(data.headline).toContain(
      "an injury score of 2 was logged on Sunday 2 March",
    );
    expect(data.missing).toEqual([]);
  });

  it("gives no care note once a later injury score is None", async () => {
    wellness.mockImplementation(
      rows({ [day(-1)]: { injury: 2 }, [TODAY]: { injury: 1 } }),
    );
    const { data } = await brief();
    expect(data.logged_scores!.map((d) => d.injury)).toEqual([1, 2]);
    expect(data.care_note).toBeNull();
    expect(data.headline).not.toContain("injury");
  });

  it("says which run has no load, so form reads fresher than it is", async () => {
    activities.mockResolvedValue([
      ran("i700", day(-1), {
        icu_training_load: null,
        icu_hr_zone_times: null,
      }),
      ran("i701", day(-2), { source: "STRAVA", type: null, name: null }),
    ]);
    const { data, text } = await brief();
    expect(data.recent_activities![0]).toMatchObject({
      load: null,
      hard_zone_s: null,
    });
    expect(text).toContain(
      '"Activity i700" [i700]: 10 km, 50:00, no training load',
    );
    expect(data.warnings[0]).toContain("1 activity has no training load");
    expect(data.warnings[0]).toContain("fatigue (ATL) is too low");
    expect(data.warnings[1]).toMatch(/^From Strava \[i701\]: stub/);
  });

  it("counts a run with no load on the oldest of the 7 days as in the window", async () => {
    activities.mockResolvedValue([
      ran("i700", day(-6), { icu_training_load: null }),
      ran("i701", day(-7), { icu_training_load: null }),
    ]);
    const { data } = await brief();
    expect(data.warnings[0]).toContain("(i700, Run)");
    expect(data.warnings[0]).not.toContain("i701");
    expect(data.warnings[0]).toContain(
      "Load totals that cover it are too low.",
    );
    expect(data.warnings[0]).not.toContain("before the window");
  });

  it("reads an empty account as missing, not as zeros", async () => {
    wellness.mockResolvedValue([]);
    activities.mockResolvedValue([]);
    events.mockResolvedValue([]);
    const { data, text, isError } = await brief();
    expect(isError).toBeUndefined();
    expect(data).toMatchObject({
      sessions_today: [],
      next_sessions: [],
      form: null,
      recent_activities: [],
      recovery: { date: null, resting_hr: null },
    });
    expect(data.missing).toHaveLength(5);
    expect(text).toContain("No activity is recorded from");
    expect(text).toContain("Recovery (no synced day):");
    expect(data.headline).toContain("too few days to compare");
    expect(data.headline).toContain("form is not known");
  });

  it("dates form that is not from today, and says a measure of the day is absent", async () => {
    wellness.mockResolvedValue([
      { id: day(-2), ctl: 40, atl: 40, sleepSecs: 25_200 },
      { id: TODAY, restingHR: 50 },
    ]);
    const { data, text } = await brief();
    expect(data.form).toMatchObject({
      as_of: day(-2),
      tsb: 0,
      state: "fitness and fatigue level",
      tsb_7d_delta: null,
    });
    expect(data.headline).toContain(
      "form on Saturday 1 March was 0, with fitness and fatigue level",
    );
    expect(data.missing).toEqual(
      expect.arrayContaining([
        `HRV and sleep hours: none on ${TODAY}.`,
        `Form for today: the newest day with it is ${day(-2)}.`,
      ]),
    );
    expect(text).toContain("Sleep: no value;");
    expect(text).toContain("no day 7 days before to compare with");
  });

  it("says that form is the same as a week before", async () => {
    wellness.mockResolvedValue([
      { id: day(-7), ctl: 40, atl: 36 },
      { id: TODAY, ctl: 41, atl: 37, restingHR: 50 },
    ]);
    const { data } = await brief();
    expect(data.headline).toContain(
      "form is 4, the same as a week before, with fitness above fatigue",
    );
  });

  it("says why there is no best time", async () => {
    forecasts.mockResolvedValue([]);
    const { data, text } = await brief();
    expect(data.best_time).toBeNull();
    const line = data.missing.find((m) => m.startsWith("The best time"));
    expect(line).toContain("No forecast location is set");
    expect(text).toContain(line);
  });

  it("points at get-run-conditions late in the evening", async () => {
    vi.setSystemTime(new Date(`${TODAY}T21:30:00Z`));
    const { data } = await brief();
    expect(data.missing.join()).toContain(
      "it is after 21:00, the latest start considered. get-run-conditions takes a later one.",
    );
  });

  it("gives the heat, the wet and unknown values of the best time", async () => {
    const hourly = (extra: object) =>
      forecast.hourly!.map((step) => ({ ...step, ...extra }));
    forecasts.mockResolvedValue([
      {
        ...forecast,
        label: null,
        hourly: hourly({ feels_like: 31, rain: 3, snow: 1 }),
      },
    ]);
    const wet = await brief();
    expect(wet.text).toContain("forecast for a location with no name");
    expect(wet.text).toContain("rain up to 3 mm in 3 hours, snow up to 1 mm");
    expect(wet.text).toContain("run by effort, not by a target pace");
    expect(wet.data.warnings.join()).toContain("No judged time is dry");
    expect(wet.data.headline).toMatch(
      /the best time to start is .*, with rain and snow forecast, in heat or humidity that calls for effort, not pace\.$/,
    );

    forecasts.mockResolvedValue([
      { ...forecast, hourly: hourly({ rain: null, dew_point: null }) },
    ]);
    const unknown = await brief();
    expect(unknown.text).toContain("rain unknown");
    expect(unknown.data.headline).toContain("with the rain not known");
    expect(unknown.data.best_time!.dew_point_max_c).toBeNull();
  });
});

describe("get-daily-brief on a cold day", () => {
  it("gives the cold end of the best time", async () => {
    // Long enough that every start is judged on both values.
    events.mockResolvedValue([{ ...TEMPO, moving_time: 5 * 3600 }]);
    forecasts.mockResolvedValue([
      {
        ...forecast,
        hourly: forecast.hourly!.map((step, i) => ({
          ...step,
          feels_like: i % 2 ? -4 : 1,
        })),
      },
    ]);
    const { data, text } = await brief();
    expect(data.best_time).toMatchObject({
      feels_like_min_c: -4,
      feels_like_max_c: 1,
    });
    expect(text).toContain("feels like between -4 and 1 °C");
  });
});

describe("get-daily-brief when a read fails", () => {
  it("keeps the rest, and shows a rate limit with its wait", async () => {
    wellness.mockRejectedValue(handledRateLimit("getWellness"));
    const { data, text, isError } = await brief();
    expect(isError).toBeUndefined();
    expect(data).toMatchObject({
      recovery: null,
      form: null,
      logged_scores: null,
      care_note: null,
    });
    expect(data.missing).toEqual([
      "Recovery, form and logged scores: not read (the intervals.icu rate limit was reached). Rate limit reached; wait a few minutes and retry. Retry-After: 60s.",
    ]);
    expect(data.headline).toContain("recovery could not be read");
    expect(data.sessions_today).toHaveLength(1);
    expect(data.recent_activities).toHaveLength(2);
    expect(data.best_time).not.toBeNull();
    expect(text).toContain(data.missing[0]);
  });

  it("without the plan, gives neither sessions nor a best time", async () => {
    events.mockRejectedValue(handledNotFound("listPlannedWorkouts"));
    const { data } = await brief();
    expect(data).toMatchObject({
      sessions_today: null,
      next_sessions: null,
      best_time: null,
    });
    expect(data.headline).toMatch(/^Today's plan could not be read; /);
    expect(data.missing[0]).toBe(
      "The plan, and so the best time to run: not read (intervals.icu answered HTTP 404).",
    );
    expect(forecasts).not.toHaveBeenCalled();
  });

  it("without the activities, still says what is planned", async () => {
    activities.mockRejectedValue(new Error("boom"));
    const { data, text } = await brief();
    expect(data).toMatchObject({
      recent_activities: null,
      volume_spikes: null,
    });
    expect(data.sessions_today).toHaveLength(1);
    expect(data.missing).toContain(
      "Recent activities and the volume check: not read (the request failed).",
    );
    expect(text).not.toContain("No activity is recorded");
  });

  it("without the forecast, says so", async () => {
    forecasts.mockRejectedValue(handledRateLimit("getWeatherForecasts"));
    const { data } = await brief();
    expect(data.best_time).toBeNull();
    expect(data.missing.join()).toContain(
      "The forecast for today's run: not read (the intervals.icu rate limit was reached)",
    );
  });

  it("is an error only when nothing could be read, with the rate limit first", async () => {
    events.mockRejectedValue(handledNotFound("listPlannedWorkouts"));
    activities.mockRejectedValue(handledRateLimit("listActivities"));
    wellness.mockRejectedValue(handledNotFound("getWellness"));
    const limited = await brief();
    expect(limited.isError).toBe(true);
    expect(limited.text).toContain("❌ Rate limit reached while trying to");

    activities.mockRejectedValue(handledNotFound("listActivities"));
    expect((await brief()).text).toBe(
      "❌ No calendar was found for this athlete.",
    );
  });

  it("stops when the call is cancelled", async () => {
    wellness.mockRejectedValue(new CallCancelledError("getWellness"));
    expect((await brief()).isError).toBe(true);
  });
});
