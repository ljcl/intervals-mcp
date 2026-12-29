/**
 * Every model-visible tool, on its largest fixture and its largest inputs,
 * stays under RESPONSE_BUDGET_CHARS (text plus structuredContent JSON).
 * Claude Code refuses a result over 25,000 tokens: a 61 KB
 * get-activity-streams payload (#40) and a 150 KB get-race-prediction one
 * (#41) both shipped before a check like this existed. App-only data feeds
 * (`visibility: ["app"]`) never reach the model and are out of scope here.
 *
 * Calls go through `dispatchToolCall`, the path a host takes. The client is
 * mocked so each read returns as much data as the request could get back:
 * a window full of activities and wellness days, the multi-lap activity, a
 * 4 h all-types stream for get-activity-streams.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { syntheticAllTypesStreams } from "../__fixtures__";
import activitiesFixture from "../__fixtures__/intervals/activities.json";
import activitiesSimilarFixture from "../__fixtures__/intervals/activities-similar.json";
import activityMultilapFixture from "../__fixtures__/intervals/activity-multilap.json";
import activityMultilapIntervalsFixture from "../__fixtures__/intervals/activity-multilap-intervals.json";
import activityRepeatsFixture from "../__fixtures__/intervals/activity-repeats.json";
import gearFixture from "../__fixtures__/intervals/gear.json";
import hrCurvesFixture from "../__fixtures__/intervals/hr-curves.json";
import intervalSearchFixture from "../__fixtures__/intervals/interval-search.json";
import paceCurvesFixture from "../__fixtures__/intervals/pace-curves.json";
import paceCurvesSubmaxFixture from "../__fixtures__/intervals/pace-curves-submax.json";
import sportSettingsListFixture from "../__fixtures__/intervals/sport-settings.json";
import sportSettingsRunFixture from "../__fixtures__/intervals/sport-settings-run.json";
import streamsMultilapFixture from "../__fixtures__/intervals/streams-multilap.json";
import wellnessFixture from "../__fixtures__/intervals/wellness.json";
import { pathStreams } from "../__fixtures__/pathRun";
import { routeSuggestionsFixture } from "../__fixtures__/routeSuggestions";
import { getTimeZone } from "../config";
import * as client from "../intervalsClient";
import { addDays, daysBetween, todayLocal } from "../utils/localDate";
import { RESPONSE_BUDGET_CHARS, responseSize } from "./_responseBudget";

vi.mock("../intervalsClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../intervalsClient")>();
  return {
    ...actual,
    getAthleteFormAsPercent: vi.fn(async () => false),
    listActivities: vi.fn(),
    listPlannedWorkouts: vi.fn(),
    getWeatherForecasts: vi.fn(),
    searchActivities: vi.fn(),
    searchActivitiesByIntervals: vi.fn(),
    getActivitiesByIds: vi.fn(),
    getActivity: vi.fn(),
    getActivityIntervals: vi.fn(),
    getActivityStreams: vi.fn(),
    getActivityFile: vi.fn(),
    updateActivity: vi.fn(),
    createManualActivity: vi.fn(),
    listGear: vi.fn(),
    updateGear: vi.fn(),
    createGearReminder: vi.fn(),
    resetGearReminder: vi.fn(),
    getWellness: vi.fn(),
    getWellnessDay: vi.fn(),
    updateWellness: vi.fn(),
    getSportSettings: vi.fn(),
    listSportSettings: vi.fn(),
    getAthleteHrCurves: vi.fn(),
    getAthletePaceCurves: vi.fn(),
  };
});

vi.mock("../routeSuggestions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../routeSuggestions")>()),
  loadRouteSuggestions: vi.fn(async () => routeSuggestionsFixture(7)),
}));

vi.mock("../config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config")>();
  return {
    ...actual,
    getIntervalsApiKey: vi.fn(() => "test-token"),
    getTimeZone: vi.fn(() => "UTC"),
  };
});

const { dispatchToolCall, TOOL_DEFS } = await import("../server");

const ID = "i189757183";
const ID_2 = "i189807578";
/** The route stitch-route's case stores, for amend-route's case. */
const stored = { route_id: "" };
const LONG_RUN = syntheticAllTypesStreams(4 * 3600);

/** Each date from `oldest` to `newest`, inclusive. */
function datesIn(oldest: string, newest: string): string[] {
  const span = daysBetween(oldest.slice(0, 10), newest.slice(0, 10));
  return Array.from({ length: span + 1 }, (_, i) =>
    addDays(oldest.slice(0, 10), i),
  );
}

/** One fixture activity per day of the window, ids unique, newest first. */
function activitiesIn(range: client.DateRange): client.IntervalsActivity[] {
  const base = activitiesFixture as unknown as client.IntervalsActivity[];
  return datesIn(range.oldest, range.newest)
    .reverse()
    .map((date, i) => ({
      ...base[i % base.length]!,
      id: `i${300_000_000 + i}`,
      start_date_local: `${date}T07:00:00`,
    }));
}

/** Two planned runs a day, one done, each with 14 steps and a long description. */
function plannedIn(range: client.DateRange): client.IntervalsEvent[] {
  const step = (distance: number) => ({
    distance,
    intensity: "active",
    text: "Relaxed and even, tall posture, quick feet",
    pace: { start: 280, end: 270, units: "secs/km" },
  });
  return datesIn(range.oldest, range.newest).flatMap((date, i) =>
    [0, 1].map((n) => ({
      id: i * 2 + n,
      start_date_local: `${date}T00:00:00`,
      type: "Run",
      name: "Long 32 km with a marathon-pace finish",
      description: "Keep it easy until the last 10 km. ".repeat(20),
      distance: 26_000,
      moving_time: 9000,
      icu_training_load: 130,
      paired_activity_id: n === 0 ? `i${300_000_000 + i}` : null,
      workout_doc: { steps: Array.from({ length: 14 }, () => step(2000)) },
    })),
  );
}

/** 5 days of 3-hour rows from tomorrow, wet and dry in turn, and 14 daily rows. */
function forecastFromTomorrow(): client.IntervalsForecast[] {
  const dates = Array.from({ length: 14 }, (_, i) =>
    addDays(new Date().toISOString().slice(0, 10), i + 1),
  );
  const row = { wind_speed: 11.11, wind_gust: 22.22, rain: 12.34, snow: 1.23 };
  return [
    {
      label: "Exampleton",
      daily: dates.map((id) => ({
        ...row,
        id,
        sunrise: "06:31",
        sunset: "19:24",
        temp: { min: 12.34, max: 31.23 },
        feels_like: { morn: 13.45, day: 32.34, eve: 21.23 },
        weather: [{ description: "heavy intensity shower rain" }],
      })),
      hourly: dates.slice(0, 5).flatMap((date) =>
        ["00", "03", "06", "09", "12", "15", "18", "21"].map((hour) => ({
          ...row,
          id: `${date} ${hour}:00`,
          temp: 28.76,
          feels_like: 31.23,
          humidity: 87,
          dew_point: 21.234567,
        })),
      ),
    },
  ];
}

/** One fixture wellness row per day of the window. */
function wellnessIn(range: client.DateRange): client.IntervalsWellness[] {
  const base = wellnessFixture as unknown as client.IntervalsWellness[];
  return datesIn(range.oldest, range.newest).map((date, i) => ({
    ...base[i % base.length]!,
    id: date,
  }));
}

const multilapActivity = {
  ...activityMultilapFixture,
  // The 10 minute streams cannot lose a warm-up and a cool-down.
  icu_cooldown_time: 0,
  icu_intervals: activityMultilapIntervalsFixture.icu_intervals,
  icu_groups: activityMultilapIntervalsFixture.icu_groups,
} as unknown as client.IntervalsActivity;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(client.listActivities).mockImplementation(async (_key, range) =>
    activitiesIn(range),
  );
  vi.mocked(client.searchActivities).mockImplementation(async () =>
    activitiesIn({ oldest: "2024-10-05", newest: "2026-10-05" }).slice(0, 200),
  );
  vi.mocked(client.listPlannedWorkouts).mockImplementation(
    async (_key, range) => plannedIn(range),
  );
  vi.mocked(client.getWeatherForecasts).mockImplementation(async () =>
    forecastFromTomorrow(),
  );
  vi.mocked(client.searchActivitiesByIntervals).mockResolvedValue([]);
  vi.mocked(client.getActivitiesByIds).mockResolvedValue([]);
  vi.mocked(client.getActivity).mockImplementation(async (_key, id) => ({
    ...multilapActivity,
    id,
  }));
  vi.mocked(client.getActivityIntervals).mockResolvedValue(
    activityMultilapIntervalsFixture as unknown as client.IntervalsIntervals,
  );
  vi.mocked(client.getActivityStreams).mockResolvedValue(
    streamsMultilapFixture as unknown as client.IntervalsStream[],
  );
  // A FIT file with no weather; the weather is a few fields either way.
  vi.mocked(client.getActivityFile).mockResolvedValue(new Uint8Array());
  vi.mocked(client.updateActivity).mockImplementation(async (_key, id) => ({
    ...multilapActivity,
    id,
  }));
  vi.mocked(client.createManualActivity).mockResolvedValue({ id: ID });
  vi.mocked(client.listGear).mockResolvedValue(
    gearFixture as unknown as Awaited<ReturnType<typeof client.listGear>>,
  );
  vi.mocked(client.getWellness).mockImplementation(async (_key, range) =>
    wellnessIn(range),
  );
  // A long comments text on the day, so update-wellness echoes its largest
  // reply (a replace quotes the comments it removed).
  vi.mocked(client.getWellnessDay).mockImplementation(async (_key, date) => ({
    ...(wellnessFixture[0] as unknown as client.IntervalsWellness),
    id: date,
    comments: "x".repeat(2000),
  }));
  vi.mocked(client.updateWellness).mockImplementation(async (_key, date) => ({
    id: date,
  }));
  vi.mocked(client.updateGear).mockResolvedValue(
    gearFixture[0] as unknown as client.IntervalsGear,
  );
  vi.mocked(client.getSportSettings).mockResolvedValue(
    sportSettingsRunFixture as unknown as client.IntervalsSportSettings,
  );
  vi.mocked(client.listSportSettings).mockResolvedValue(
    sportSettingsListFixture as unknown as client.IntervalsSportSettings[],
  );
  vi.mocked(client.getAthleteHrCurves).mockResolvedValue(
    hrCurvesFixture as unknown as client.IntervalsAthleteHrCurves,
  );
  vi.mocked(client.getAthletePaceCurves).mockResolvedValue(
    paceCurvesFixture as unknown as client.IntervalsAthletePaceCurves,
  );
});

interface ToolResult {
  structuredContent?: unknown;
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

interface SizeCase {
  label: string;
  args: Record<string, unknown>;
  /** Swap a mock before the call, for a case needing different data. */
  setup?: () => void;
  /** Extra assertions on the result, to prove the case reached its largest path. */
  check?: (result: ToolResult) => void | Promise<void>;
}

const ALL_STREAM_TYPES = [
  "time",
  "distance",
  "heartrate",
  "cadence",
  "velocity_smooth",
  "altitude",
  "latlng",
  "watts",
  "stance_time",
  "vertical_oscillation",
  "vertical_ratio",
  "step_length",
];

/** The multi-lap run's 18 laps repeated 9 times: 162 laps, a 100+ km ultra's worth. */
const ultraLaps = () =>
  vi.mocked(client.getActivity).mockImplementation(async (_key, id) => ({
    ...multilapActivity,
    id,
    icu_intervals: Array.from(
      { length: 9 },
      () => multilapActivity.icu_intervals ?? [],
    ).flat(),
  }));

/** The same, completing a planned workout with many steps and much text. */
const ultraLapsWithPlan = () => {
  const text = "Hold the effort, relax the shoulders, keep the cadence light";
  vi.mocked(client.getActivity).mockImplementation(async (_key, id) => ({
    ...multilapActivity,
    id,
    paired_event_id: 5,
    icu_intervals: Array.from(
      { length: 9 },
      () => multilapActivity.icu_intervals ?? [],
    ).flat(),
  }));
  vi.mocked(client.listPlannedWorkouts).mockResolvedValue([
    {
      id: 5,
      start_date_local: multilapActivity.start_date_local,
      name: "Long",
      description: "Long text. ".repeat(200),
      workout_doc: {
        steps: Array.from({ length: 40 }, () => ({ distance: 1000, text })),
      },
    } as client.IntervalsEvent,
  ]);
};

/**
 * The fromLap the text names for `tool`, and the rows (`key`) that call
 * returns, so a check can prove the pointer really returns the rest.
 */
async function followPointer(
  result: ToolResult,
  tool: string,
  key: "laps" | "intervals",
): Promise<{ fromLap: number; rows: { lap_index: number }[] }> {
  const text = result.content[0]?.text ?? "";
  const fromLap = Number(
    new RegExp(`${tool} with fromLap (\\d+)`).exec(text)?.[1],
  );
  expect(fromLap, text).toBeGreaterThan(1);
  const rest = await dispatchToolCall(tool, { id: ID, fromLap });
  expect(rest.isError).toBeUndefined();
  const rows = (
    rest.structuredContent as Record<string, { lap_index: number }[]>
  )[key];
  return { fromLap, rows: rows ?? [] };
}

/** The response kept fewer laps than the activity has, and names the rest. */
const lapsCut = async (result: ToolResult) => {
  const kept = (result.structuredContent as { laps: unknown[] }).laps.length;
  expect(kept).toBeLessThan(162);
  expect(result.content[0]?.text).toContain(
    `first ${kept} of 162 laps, to stay under the response size limit.`,
  );
  const { fromLap, rows } = await followPointer(
    result,
    "get-activity-laps",
    "laps",
  );
  expect(rows[0]?.lap_index).toBe(fromLap);
};

/** get-activity kept fewer intervals than the activity has, and says so. */
const activityIntervalsCut = async (result: ToolResult) => {
  const { intervals, interval_count } = result.structuredContent as {
    intervals: unknown[];
    interval_count: number;
  };
  expect(interval_count).toBe(162);
  expect(intervals.length).toBeLessThan(162);
  expect(result.content[0]?.text).toContain(
    `structuredContent.intervals keeps the first ${intervals.length} of 162`,
  );
  // The text lists 20; the laps after them start at lap 21.
  const { rows } = await followPointer(result, "get-activity-laps", "laps");
  expect(rows[0]?.lap_index).toBe(21);
};

/** get-running-dynamics kept fewer WORK rows than it has, and names the rest. */
const dynamicsCut = async (result: ToolResult) => {
  const { intervals, interval_count } = result.structuredContent as {
    intervals: { lap_index: number }[];
    interval_count: number;
  };
  expect(intervals.length).toBeLessThan(interval_count);
  const lastShown = intervals.at(-1)?.lap_index ?? 0;
  const { fromLap, rows } = await followPointer(
    result,
    "get-running-dynamics",
    "intervals",
  );
  expect(fromLap).toBe(lastShown + 1);
  // The next WORK row, which may sit after a recovery lap.
  expect(rows[0]?.lap_index).toBeGreaterThan(lastShown);
};

/** Every wellness day carries a 600-character comment and every score. */
const commentEveryDay = () =>
  vi.mocked(client.getWellness).mockImplementation(async (_key, range) =>
    wellnessIn(range).map((w) => ({
      ...w,
      readiness: 7,
      soreness: 3,
      fatigue: 3,
      stress: 2,
      mood: 2,
      motivation: 2,
      injury: 3,
      sleepQuality: 2,
      comments: "Left calf tight after the long run. ".repeat(17).slice(0, 600),
    })),
  );

/** Every wellness day has every field, food and fluid included, all varied. */
const intakeEveryDay = () =>
  vi.mocked(client.getWellness).mockImplementation(async (_key, range) =>
    wellnessIn(range).map((w, i) => ({
      ...w,
      hrv: 61.3 + (i % 11),
      hrvSDNN: 48.7 + (i % 13),
      restingHR: 50 + (i % 5),
      sleepSecs: 26_000 + (i % 17) * 200,
      weight: 70.5 + (i % 3) / 10,
      vo2max: 52.4 + (i % 7) / 10,
      steps: 12_345 + (i % 19) * 321,
      readiness: 60 + (i % 9),
      soreness: 1 + (i % 4),
      fatigue: 1 + (i % 3),
      stress: 1 + (i % 4),
      mood: 1 + (i % 3),
      motivation: 1 + (i % 4),
      injury: 1 + (i % 3),
      sleepQuality: 1 + (i % 4),
      kcalConsumed: 2875 + (i % 23) * 10,
      carbohydrates: 341.26 + (i % 29),
      protein: 128.44 + (i % 7),
      hydrationVolume: 2.345 + (i % 5) / 10,
    })),
  );

/** Five episodes, each 20 days of 600-character comments, 30 days apart. */
const fiveEpisodes = () =>
  vi.mocked(client.getWellness).mockImplementation(async (_key, range) =>
    wellnessIn(range).map((w) => ({
      ...w,
      injury: 3,
      soreness: 3,
      comments:
        Math.floor(daysBetween("2020-01-01", w.id) % 50) < 20
          ? "Left calf tight after the long run. ".repeat(17).slice(0, 600)
          : null,
    })),
  );

/** 30 pairs in the list, worn in turn, each with a reminder. */
const manyPairs = () => {
  const pairs = Array.from({ length: 30 }, (_, i) => ({
    ...(gearFixture[0] as unknown as client.IntervalsGear),
    id: String(80_000 + i),
    reminders: [
      { id: i, name: "Replace", distance: 700_000, distance_used: 210_400 },
    ],
  }));
  vi.mocked(client.listGear).mockResolvedValue(pairs);
  vi.mocked(client.listActivities).mockImplementation(async (_key, range) =>
    activitiesIn(range).map((a, i) => ({
      ...a,
      gear: { id: pairs[i % pairs.length]!.id },
    })),
  );
};

/** The response kept the newest days, and names the range holding the rest. */
const wellnessCut = (result: ToolResult) => {
  const { days, count } = result.structuredContent as {
    days: { date: string }[];
    count: number;
  };
  expect(count).toBe(90);
  expect(days.length).toBeLessThan(90);
  expect(days[0]?.date).toBe("2026-09-28");
  const restNewest = addDays(days.at(-1)?.date ?? "", -1);
  expect(result.content[0]?.text).toContain(
    `newest ${days.length} of 90 days, to stay under the response size limit. For the rest, call get-wellness with oldest 2026-07-01 and newest ${restNewest}.`,
  );
};

const longRunStreams = () =>
  vi.mocked(client.getActivityStreams).mockResolvedValue(LONG_RUN);

/** The next 12 days are on the calendar; `wellnessIn` goes on after them with no load. */
const calendarThenRest = () => {
  const today = todayLocal(getTimeZone());
  const last = addDays(today, 12);
  vi.mocked(client.getWellness).mockImplementation(async (_key, range) =>
    wellnessIn(range).map((w) =>
      w.id > last ? { ...w, ctlLoad: 0, atlLoad: 0 } : w,
    ),
  );
  vi.mocked(client.listPlannedWorkouts).mockImplementation(
    async (_key, range) =>
      plannedIn(range).filter((w) => w.start_date_local.slice(0, 10) <= last),
  );
};

/** A 5 x 1 km session whose search finds 5 earlier sessions with the same reps. */
const similarSessions = () => {
  vi.mocked(client.getActivity).mockImplementation(async (_key, id) => ({
    ...(activityRepeatsFixture as unknown as client.IntervalsActivity),
    id,
  }));
  vi.mocked(client.searchActivitiesByIntervals).mockResolvedValue(
    intervalSearchFixture as unknown as client.IntervalsActivity[],
  );
  vi.mocked(client.getActivitiesByIds).mockResolvedValue(
    activitiesSimilarFixture as unknown as client.IntervalsActivity[],
  );
};

/**
 * Every activity type intervals.icu has: the 60-value type enum in
 * docs/intervals-openapi.json, in its order. Real names, not long synthetic
 * ones: no account can send 60 names of the longest length.
 */
const INTERVALS_ACTIVITY_TYPES: string[] = (() => {
  const spec = JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../../../docs/intervals-openapi.json"),
      "utf8",
    ),
  );
  const found: string[][] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      const { enum: values } = node as { enum?: unknown };
      if (Array.isArray(values) && values.includes("WeightTraining"))
        found.push(values as string[]);
      Object.values(node).forEach(walk);
    }
  };
  walk(spec);
  return found[0] ?? [];
})();

/**
 * One activity of every type, plus one with no type, on the last day of
 * the range and again on its first day (inside last year to date, where
 * the read now starts), on top of the default one-a-day list: every
 * get-athlete-stats period then lists every type.
 */
const everyActivityType = () =>
  vi.mocked(client.listActivities).mockImplementation(async (_key, range) => {
    const base = activitiesFixture as unknown as client.IntervalsActivity[];
    const types: (string | null)[] = [...INTERVALS_ACTIVITY_TYPES, null];
    return [
      ...[range.newest, range.oldest].flatMap((date, d) =>
        types.map((type, i) => ({
          ...base[0]!,
          id: `i${400_000_000 + d * 1000 + i}`,
          type,
          start_date_local: `${date}T06:00:00`,
        })),
      ),
      ...activitiesIn(range),
    ];
  });

/**
 * Largest inputs per tool. A tool missing from this table fails the
 * coverage check below, so a new tool cannot skip the budget.
 */
const CASES: Record<string, SizeCase[]> = {
  "get-running-breaks": [
    {
      label: "10 years, a run every 60 days with long notes",
      args: { days: 3650 },
      setup: () => {
        vi.mocked(client.listActivities).mockImplementation(
          async (_key, range) =>
            activitiesIn(range).map((a, i) => ({
              ...a,
              type: i % 60 === 0 ? "Run" : "Ride",
            })),
        );
        vi.mocked(client.getWellness).mockImplementation(async (_key, range) =>
          datesIn(range.oldest!, range.newest!).map(
            (id) =>
              ({
                id,
                injury: 3,
                comments: "Calf tight on the stairs again ".repeat(20),
              }) as client.IntervalsWellness,
          ),
        );
      },
      check: (result) => {
        expect(result.structuredContent).toMatchObject({ break_count: 60 });
      },
    },
  ],
  "check-race-predictions": [
    {
      label: "10 years, a race with a long name every day",
      args: { days: 3650 },
      setup: () => {
        vi.mocked(client.listActivities).mockImplementation(
          async (_key, range) =>
            activitiesIn(range).map((a) => ({
              ...a,
              type: "Run",
              race: true,
              name: "Club handicap race, second lap of the series ".repeat(3),
            })),
        );
        vi.mocked(client.getAthletePaceCurves).mockImplementation(
          async (_key, { curves }) =>
            ({
              ...paceCurvesFixture,
              list: curves.map((id) => ({ ...paceCurvesFixture.list[0]!, id })),
              // Ten years back, so that they are before every race.
              activities: Object.fromEntries(
                Object.entries(paceCurvesFixture.activities).map(([id, a]) => [
                  id,
                  { ...a, start_date_local: "2010-01-01T07:00:00" },
                ]),
              ),
            }) as unknown as client.IntervalsAthletePaceCurves,
        );
      },
      check: (result) => {
        expect(result.structuredContent).toMatchObject({ judged: 10 });
      },
    },
  ],
  "compare-training-blocks": [
    {
      label: "26 weeks, a race with a long name every day",
      args: { earlierEnd: "2024-06-30", laterEnd: "2025-06-30", days: 182 },
      setup: () => {
        vi.mocked(client.listActivities).mockImplementation(
          async (_key, range) =>
            activitiesIn(range).map((a) => ({
              ...a,
              type: "Run",
              race: true,
              name: "Club handicap race, second lap of the series ".repeat(3),
            })),
        );
      },
    },
  ],
  "get-running-recap": [
    {
      label: "leap year, a race with a long name every day",
      args: { oldest: "2024-01-01", newest: "2024-12-31" },
      setup: () => {
        vi.mocked(client.listActivities).mockImplementation(
          async (_key, range) =>
            activitiesIn(range).map((a) => ({
              ...a,
              type: "Run",
              race: true,
              name: "Club handicap race, second lap of the series ".repeat(3),
            })),
        );
        const { list, activities } =
          paceCurvesFixture as unknown as client.IntervalsAthletePaceCurves;
        const ids = [
          "all",
          "r.2024-01-01.2024-12-31",
          "r.2023-01-01.2023-12-31",
        ];
        vi.mocked(client.getAthletePaceCurves).mockResolvedValue({
          list: ids.map((id) => ({ ...list[0]!, id })),
          activities,
        });
      },
      check: (result) => {
        const sc = result.structuredContent as {
          months: unknown[];
          race_count: number;
          races: unknown[];
          bests: { efforts: unknown[] };
        };
        expect(sc.months).toHaveLength(12);
        expect(sc.bests.efforts.length).toBeGreaterThan(5);
        expect(sc.race_count).toBe(366);
        expect(sc.races.length).toBeGreaterThan(20);
        // The named call lists what was cut.
        expect(result.content[0]?.text).toContain(
          `Showing the newest ${sc.races.length}. For the rest, call list-activities with type "runs", race true, oldest 2024-01-01, newest 2024-12-31 and limit 200`,
        );
      },
    },
  ],
  "get-athlete-stats": [
    { label: "default", args: {} },
    {
      label: "every activity type",
      args: {},
      setup: everyActivityType,
      check: (result) => {
        const lastYear = (
          result.structuredContent as {
            all_sports: { last_year_to_date: Record<string, unknown> };
          }
        ).all_sports.last_year_to_date;
        // Total only, and the case did reach the last-year window.
        expect(lastYear).not.toHaveProperty("by_type");
        expect(
          (lastYear.total as { count: number }).count,
        ).toBeGreaterThanOrEqual(INTERVALS_ACTIVITY_TYPES.length + 1);
      },
    },
    {
      label: "every activity type, with a range",
      args: { oldest: "2020-01-01", newest: "2021-12-31" },
      setup: everyActivityType,
      check: (result) => {
        const range = (
          result.structuredContent as {
            range: { all_sports: { by_type: Record<string, unknown> } };
          }
        ).range;
        expect(Object.keys(range.all_sports.by_type)).toHaveLength(
          INTERVALS_ACTIVITY_TYPES.length + 1,
        );
        // Over budget with every period's types, so the text drops them.
        expect(result.content[0]?.text).toContain("structuredContent has them");
      },
    },
  ],
  "update-activity": [
    {
      label: "every field",
      args: {
        id: ID,
        name: "Renamed",
        description: "Notes",
        descriptionMode: "append",
        rpe: 7,
        feel: 2,
      },
    },
  ],
  "get-activity-zones": [{ label: "multi-lap", args: { id: ID } }],
  "get-activity-laps": [
    { label: "multi-lap", args: { id: ID } },
    { label: "162 laps", args: { id: ID }, setup: ultraLaps, check: lapsCut },
    {
      label: "162 laps from lap 81",
      args: { id: ID, fromLap: 81 },
      setup: ultraLaps,
      check: (result) =>
        expect(
          (result.structuredContent as { laps: { lap_index: number }[] })
            .laps[0]?.lap_index,
        ).toBe(81),
    },
  ],
  "get-running-summary": [
    { label: "multi-lap", args: { id: ID } },
    { label: "162 laps", args: { id: ID }, setup: ultraLaps, check: lapsCut },
    {
      label: "162 laps and a long plan",
      args: { id: ID },
      setup: ultraLapsWithPlan,
      check: async (result) => {
        expect(result.structuredContent).toMatchObject({
          planned: { status: "found" },
        });
        await lapsCut(result);
      },
    },
  ],
  "get-running-dynamics": [
    { label: "multi-lap", args: { id: ID } },
    {
      label: "162 laps",
      args: { id: ID },
      setup: ultraLaps,
      check: dynamicsCut,
    },
  ],
  "get-aerobic-analysis": [
    { label: "with breakdown", args: { id: ID, includeBreakdown: true } },
  ],
  "get-hill-analysis": [
    { label: "4 h rolling run", args: { id: ID }, setup: longRunStreams },
  ],
  "get-split-analysis": [
    { label: "4 h run", args: { id: ID }, setup: longRunStreams },
  ],
  "get-interval-analysis": [
    { label: "multi-lap", args: { id: ID } },
    {
      label: "repeats, findSimilar",
      args: { id: "i189757858", findSimilar: true },
      setup: similarSessions,
      check: (result) => {
        const similar = (
          result.structuredContent as { similar?: { sessions: unknown[] } }
        ).similar;
        expect(similar?.sessions).toHaveLength(5);
      },
    },
  ],
  "get-training-load": [
    { label: "365 days", args: { days: 365 } },
    {
      // Every week with a run list and long run details does not fit: the
      // comparison is what must stay.
      label: "365 days with long run drift",
      args: { days: 365, longRunDrift: true },
      setup: longRunStreams,
      check: (result) => {
        const { long_run_trend } = result.structuredContent as {
          long_run_trend: { drift_change_pts: number | null };
        };
        expect(long_run_trend.drift_change_pts).not.toBeNull();
        expect(result.content[0]?.text).toContain("  Drift: ");
      },
    },
    {
      label: "26 weeks with long run drift",
      args: { days: 182, longRunDrift: true },
      setup: longRunStreams,
      check: (result) => {
        const { weekly_breakdown: weeks } = result.structuredContent as {
          weekly_breakdown: { long_run: unknown }[];
        };
        expect(weeks.length).toBeGreaterThanOrEqual(26);
        expect(weeks.every((w) => w.long_run != null)).toBe(true);
      },
    },
  ],
  "get-fitness-trend": [
    {
      label: "365 days, 60-day projection",
      args: { days: 365, projectDays: 60 },
    },
    {
      // Two parts, with entries on the calendar's days and past the end.
      label: "365 days, the calendar and then 60 plannedLoads",
      args: {
        days: 365,
        projectDays: 60,
        calendarPlan: true,
        plannedLoads: Array.from({ length: 60 }, (_, i) => ({
          date: addDays(todayLocal(getTimeZone()), i + 10),
          load: 87.5,
        })),
      },
      setup: calendarThenRest,
    },
  ],
  "compare-activities": [
    { label: "two activities", args: { activityId1: ID, activityId2: ID_2 } },
    {
      // The per-km table grows with distance: two 4 h runs pair about 46 km.
      label: "two 4 h runs",
      args: { activityId1: ID, activityId2: ID_2 },
      setup: longRunStreams,
      check: (result) =>
        expect(
          (
            result.structuredContent as {
              km_comparison: { rows: unknown[] } | null;
            }
          ).km_comparison?.rows.length,
        ).toBeGreaterThan(40),
    },
  ],
  "get-best-efforts": [
    {
      label: "every distance, top 5, all time",
      args: { window: "all", topN: 5 },
      // Four ranks below the best at every distance the window reaches.
      setup: () =>
        vi.mocked(client.getAthletePaceCurves).mockResolvedValue({
          ...paceCurvesSubmaxFixture,
          list: paceCurvesSubmaxFixture.list.map((c) => ({ ...c, id: "all" })),
        } as unknown as client.IntervalsAthletePaceCurves),
    },
    {
      label: "4 h run, every distance, top 5",
      args: { id: ID, topN: 5 },
      setup: longRunStreams,
    },
  ],
  "get-race-prediction": [
    { label: "marathon", args: { raceDistance: "marathon" } },
  ],
  "suggest-run-route": [
    { label: "7 runs, 4 candidates each", args: { days: 7 } },
  ],
  // Runs before amend-route's case, which changes the route it stores.
  "stitch-route": [
    {
      label: "4 h run out 20 km and back",
      args: {
        name: "response size",
        segments: [
          { type: "activity", id: ID, from_km: 0, to_km: 20 },
          { type: "activity", id: ID, from_km: 20, to_km: 0 },
        ],
      },
      setup: longRunStreams,
      check: (result) => {
        stored.route_id = (
          result.structuredContent as { route_id: string }
        ).route_id;
      },
    },
  ],
  "amend-route": [
    {
      label: "reverse the 40 km route",
      args: {
        get route_id() {
          return stored.route_id;
        },
        base_version: 1,
        operations: [{ op: "reverse" }],
      },
      setup: longRunStreams,
    },
  ],
  "manage-corridors": [
    {
      label: "save km 0-20 of a 4 h run",
      args: {
        action: "add",
        name: "response size",
        activity: { id: ID, from_km: 0, to_km: 20 },
      },
      setup: longRunStreams,
    },
    {
      // For get-corridor-efforts below: matching 25 runs to 20 km took over 5 s in CI.
      label: "save km 0-2 of a 4 h run",
      args: {
        action: "add",
        name: "short stretch",
        activity: { id: ID, from_km: 0, to_km: 2 },
      },
      setup: longRunStreams,
    },
  ],
  "list-corridors": [{ label: "no history", args: { near: "37.79,-122.39" } }],
  "get-corridor-efforts": [
    {
      // The corridor that the second manage-corridors case above saved.
      label: "25 efforts, the newest 20 listed",
      args: { corridor: "short stretch" },
      setup: () => {
        longRunStreams();
        vi.mocked(client.listActivities).mockImplementation(
          async (_key, range) =>
            Array.from({ length: 25 }, (_, i) => ({
              ...multilapActivity,
              id: `i${1000 + i}`,
              type: "Run",
              trainer: false,
              start_date_local: `${range.newest}T07:00:00`,
            })),
        );
      },
      check: (result) => {
        const sc = result.structuredContent as {
          corridors: Array<{ directions: Array<{ total: number }> }>;
        };
        expect(sc.corridors[0]?.directions[0]?.total).toBe(25);
      },
    },
  ],
  "export-route": [
    {
      label: "4 h run as GPX",
      args: { id: ID, format: "gpx" },
      setup: longRunStreams,
    },
    {
      label: "4 h run as GeoJSON",
      args: { id: ID, format: "geojson" },
      setup: longRunStreams,
    },
  ],
  "list-activities": [
    {
      label: "366 days, limit 200",
      args: { oldest: "2025-09-28", newest: "2026-09-28", limit: 200 },
    },
    { label: "search, limit 200", args: { search: "run", limit: 200 } },
    {
      label: "366 days, long description on every run, textContains",
      args: {
        oldest: "2025-09-28",
        newest: "2026-09-28",
        textContains: "knee",
        limit: 200,
      },
      setup: () =>
        vi
          .mocked(client.listActivities)
          .mockImplementation(async (_key, range) =>
            activitiesIn(range).map((a) => ({
              ...a,
              description: `${"Steady effort, legs fine. ".repeat(20)}Left knee sore late. ${"Cooled down well. ".repeat(20)}`,
            })),
          ),
    },
  ],
  "get-activity": [
    { label: "multi-lap", args: { id: ID } },
    {
      label: "162 laps",
      args: { id: ID },
      setup: ultraLaps,
      check: activityIntervalsCut,
    },
  ],
  "get-activity-streams": [
    {
      label: "4 h run, every type, maxPoints 2000",
      args: { id: ID, types: ALL_STREAM_TYPES, maxPoints: 2000 },
      setup: longRunStreams,
    },
  ],
  "list-gear": [
    { label: "with retired", args: { includeRetired: true } },
    { label: "366 days of use", args: { usageDays: 366 } },
    {
      label: "366 days of use, 30 pairs",
      args: { usageDays: 366 },
      setup: manyPairs,
    },
  ],
  "update-wellness": [
    {
      label: "every field, comments replaced",
      args: {
        date: "2026-09-10",
        soreness: 3,
        fatigue: 3,
        stress: 2,
        mood: 2,
        motivation: 2,
        injury: 2,
        sleepQuality: 3,
        comments: "y".repeat(2000),
        commentsMode: "replace",
      },
    },
  ],
  "log-activity": [
    {
      label: "every field, a long note",
      args: {
        date: "2020-03-01",
        startTime: "15:00",
        type: "TrailRun",
        distanceKm: 8,
        movingTimeSec: 2700,
        name: "Easy run",
        description: "y".repeat(2000),
        rpe: 3,
        feel: 2,
      },
    },
  ],
  "update-gear": [
    { label: "retire", args: { gearId: "71459", retired: true } },
  ],
  "get-wellness": [
    {
      label: "90-day range",
      args: { oldest: "2026-07-01", newest: "2026-09-28" },
    },
    {
      label: "90-day range, 600-char comment every day",
      args: { oldest: "2026-07-01", newest: "2026-09-28" },
      setup: commentEveryDay,
      check: wellnessCut,
    },
    {
      label: "90-day range, food and fluid every day",
      args: { oldest: "2026-07-01", newest: "2026-09-28" },
      setup: intakeEveryDay,
      check: wellnessCut,
    },
    {
      label: "366-day range, food and fluid every day",
      args: { oldest: "2025-09-28", newest: "2026-09-28" },
      setup: intakeEveryDay,
      check: (result) => {
        const { weeks = [] } = result.structuredContent as {
          weeks?: { week_start: string }[];
        };
        expect(weeks.length).toBeGreaterThan(45);
        expect(weeks.length).toBeLessThan(54);
        expect(result.content[0]?.text).toContain(
          `For the rest, call get-wellness with oldest 2025-09-28 and newest ${addDays(weeks.at(-1)?.week_start ?? "", -1)}.`,
        );
      },
    },
    {
      label: "366-day range, weekly rows",
      args: { oldest: "2025-09-28", newest: "2026-09-28" },
      setup: commentEveryDay,
      check: (result) => {
        const sc = result.structuredContent as {
          weeks?: unknown[];
          days: unknown[];
        };
        expect(sc.weeks?.length).toBeGreaterThan(50);
        // The daily budget cut must not put daily rows back.
        expect(sc.days).toEqual([]);
      },
    },
  ],
  "search-wellness-comments": [
    {
      label: "366 days, 600-char comment every day, limit 200",
      args: { query: "calf", limit: 200 },
      setup: commentEveryDay,
      check: (result) => {
        const sc = result.structuredContent as {
          match_count: number;
          count: number;
          truncated: boolean;
        };
        expect(sc.match_count).toBe(366);
        expect(sc.count).toBeLessThan(200);
        expect(sc.truncated).toBe(true);
      },
    },
    {
      label: "five episodes of 20 long comments",
      args: { query: "calf", episodes: true },
      setup: fiveEpisodes,
      check: (result) => {
        const sc = result.structuredContent as {
          matches: unknown[];
          episodes: {
            episodes: { mentions: unknown[]; mentions_left_out: number }[];
          };
        };
        expect(sc.matches).toEqual([]);
        expect(sc.episodes.episodes).toHaveLength(5);
        // The newest episode is short: the window cuts it.
        const cut = sc.episodes.episodes.filter((e) => e.mentions_left_out > 0);
        expect(cut.length).toBeGreaterThanOrEqual(3);
        for (const e of cut)
          expect(e.mentions.length).toBeGreaterThanOrEqual(2);
      },
    },
    {
      label: "all history to the 20-year cap",
      args: { query: "calf", allHistory: true, limit: 200 },
      setup: commentEveryDay,
    },
  ],
  "view-activity-chart": [{ label: "default", args: { id: ID } }],
  "view-cadence-trends": [{ label: "728 days", args: { days: 728 } }],
  "view-route-map": [{ label: "default", args: { id: ID } }],
  "view-route-suggestions": [{ label: "default", args: {} }],
  "view-run-heatmap": [
    { label: "default", args: {} },
    {
      label: "ten years",
      args: { oldest: "2016-10-01", newest: "2026-09-28" },
    },
  ],
  "view-training-load": [{ label: "365 days", args: { days: 365 } }],
  "view-fitness-trend": [{ label: "365 days", args: { days: 365 } }],
  "view-activity-zones": [{ label: "default", args: { id: ID } }],
  "view-wellness": [
    {
      label: "90-day range, 600-char comment every day",
      args: { oldest: "2026-07-01", newest: "2026-09-28" },
      setup: commentEveryDay,
    },
    {
      label: "366-day range, weekly rows",
      args: { oldest: "2025-09-28", newest: "2026-09-28" },
    },
  ],
  "view-compare-activities": [
    { label: "default", args: { activityId1: ID, activityId2: ID_2 } },
    {
      label: "two 4 h runs",
      args: { activityId1: ID, activityId2: ID_2 },
      setup: longRunStreams,
    },
  ],
  "get-athlete-zones": [{ label: "Run with HR curves", args: {} }],
  "get-run-conditions": [
    {
      label: "every start of a day",
      args: {
        date: addDays(new Date().toISOString().slice(0, 10), 2),
        earliestStart: "00:00",
        latestStart: "23:59",
      },
      check: (result) => {
        const sc = result.structuredContent as { windows: unknown[] };
        expect(sc.windows.length).toBeGreaterThan(5);
      },
    },
  ],
  "get-daily-brief": [
    {
      label: "two long sessions a day",
      args: {},
      check: (result) => {
        const sc = result.structuredContent as { sessions_today: unknown[] };
        expect(sc.sessions_today).toHaveLength(2);
      },
    },
  ],
  "get-planned-workouts": [
    { label: "default", args: {} },
    {
      label: "detailed workouts first, then three unplanned runs a day",
      args: { oldest: "2026-08-01", newest: "2026-09-11" },
      setup: () => {
        vi.mocked(client.listPlannedWorkouts).mockResolvedValue(
          plannedIn({ oldest: "2026-08-01", newest: "2026-08-05" }),
        );
        vi.mocked(client.listActivities).mockImplementation(
          async (_key, range) =>
            [0, 1, 2].flatMap((n) =>
              activitiesIn(range).map((a) => ({
                ...a,
                id: `${a.id}${n}`,
                type: "Run",
              })),
            ),
        );
      },
    },
    {
      label: "42 days, two detailed workouts a day",
      args: { oldest: "2026-08-01", newest: "2026-09-11" },
      check: (result) => {
        const sc = result.structuredContent as {
          count: number;
          truncated: boolean;
          workouts: { date: string }[];
          weeks: { planned_runs: number }[];
        };
        expect(sc.count).toBe(84);
        expect(sc.truncated).toBe(true);
        expect(sc.workouts.length).toBeLessThan(84);
        // The totals still cover every day.
        expect(sc.weeks.reduce((n, w) => n + w.planned_runs, 0)).toBe(84);
        // The named call starts at the first day that was cut.
        const next = /with oldest (\S+) and newest 2026-09-11/.exec(
          result.content[0]?.text ?? "",
        )?.[1];
        const last = sc.workouts.at(-1)?.date ?? "";
        expect([last, addDays(last, 1)]).toContain(next);
      },
    },
  ],
};

const modelVisibleTools = TOOL_DEFS.filter(
  (def) =>
    !(
      def._meta?.ui as { visibility?: string[] } | undefined
    )?.visibility?.every((v) => v === "app"),
).map((def) => def.name);

describe("response size budget", () => {
  it("reads the activity type list from the spec", () => {
    expect(INTERVALS_ACTIVITY_TYPES.length).toBeGreaterThan(50);
  });

  it("has a case for every model-visible tool", () => {
    expect(Object.keys(CASES).sort()).toEqual([...modelVisibleTools].sort());
  });

  const rows = Object.entries(CASES).flatMap(([name, cases]) =>
    cases.map((c) => ({ name, ...c })),
  );

  it.each(rows)(
    "$name ($label) stays under the budget",
    async ({ name, args, setup, check }) => {
      setup?.();
      const result = await dispatchToolCall(name, args);
      // Attachments are an image or a link to a file, not text.
      const text = result.content
        .map((part) => ("text" in part ? part.text : ""))
        .join("");
      // A size check on an error message proves nothing.
      expect(result.isError, text).toBeUndefined();
      await check?.(result);
      expect(responseSize(text, result.structuredContent)).toBeLessThanOrEqual(
        RESPONSE_BUDGET_CHARS,
      );
    },
  );
});

it("get-interval-analysis lists the planned steps that fit, and judges them all", async () => {
  const reps = 45;
  const text =
    "Hold the pace, relax the shoulders, and keep the cadence quick and light";
  vi.mocked(client.getActivity).mockImplementation(async (_key, id) => ({
    ...multilapActivity,
    id,
    paired_event_id: 5,
    icu_intervals: Array.from({ length: reps }, () => [
      { type: "WORK", distance: 400, moving_time: 96, average_speed: 4.17 },
      { type: "RECOVERY", distance: 150, moving_time: 60, average_speed: 2.5 },
    ]).flat(),
  }));
  vi.mocked(client.listPlannedWorkouts).mockResolvedValue([
    {
      id: 5,
      start_date_local: `${multilapActivity.start_date_local.slice(0, 10)}T00:00:00`,
      name: "Many reps",
      description: "Long text. ".repeat(200),
      workout_doc: {
        steps: [
          {
            reps,
            steps: [
              {
                distance: 400,
                intensity: "interval",
                text,
                pace: { start: 235, end: 245, units: "secs/km" },
              },
              { duration: 60, intensity: "recovery", text },
            ],
          },
        ],
      },
    } as client.IntervalsEvent,
  ]);
  const result = await dispatchToolCall("get-interval-analysis", { id: ID });
  const planned = (
    result.structuredContent as {
      planned: {
        steps: unknown[];
        steps_left_out: number;
        work_steps_in_range: number;
      };
    }
  ).planned;
  expect(
    responseSize(result.content[0]?.text ?? "", result.structuredContent),
  ).toBeLessThanOrEqual(RESPONSE_BUDGET_CHARS);
  expect(planned.steps.length + planned.steps_left_out).toBe(2 * reps);
  expect(planned.work_steps_in_range).toBe(reps);
});

it("get-interval-analysis with 20 sessions at one target stays in the budget", async () => {
  const reps = 20;
  const name = "Threshold session with a long name for the club run";
  const day = (i: number) => addDays("2026-09-01", -3 * i);
  const event = (id: number, date: string) =>
    ({
      id,
      type: "Run",
      start_date_local: `${date}T00:00:00`,
      name,
      paired_activity_id: `i${id}`,
      workout_doc: {
        steps: Array.from({ length: reps }, (_, i) => [
          {
            distance: 400 + 10 * i,
            intensity: "interval",
            pace: { start: 235, end: 245, units: "secs/km" },
          },
          { duration: 60, intensity: "recovery" },
        ]).flat(),
      },
    }) as client.IntervalsEvent;
  const activity = (id: number, date: string) =>
    ({
      ...multilapActivity,
      id: `i${id}`,
      type: "Run",
      name,
      start_date_local: `${date}T07:00:00`,
      paired_event_id: id,
      icu_intervals: Array.from({ length: reps }, (_, i) => [
        {
          type: "WORK",
          distance: 400 + 10 * i,
          moving_time: Math.round((400 + 10 * i) * 0.24),
          average_speed: 4.17,
          average_heartrate: 170,
        },
        {
          type: "RECOVERY",
          distance: 150,
          moving_time: 60,
          average_speed: 2.5,
        },
      ]).flat(),
    }) as unknown as client.IntervalsActivity;
  const ids = Array.from({ length: 21 }, (_, i) => i);
  vi.mocked(client.getActivity).mockResolvedValue(activity(0, day(0)));
  vi.mocked(client.listPlannedWorkouts).mockResolvedValue(
    ids.map((i) => event(i, day(i))).reverse(),
  );
  vi.mocked(client.getActivitiesByIds).mockResolvedValue(
    ids.slice(1).map((i) => activity(i, day(i))),
  );
  const result = await dispatchToolCall("get-interval-analysis", {
    id: ID,
    similarBy: "target",
  });
  expect(
    responseSize(result.content[0]?.text ?? "", result.structuredContent),
  ).toBeLessThanOrEqual(RESPONSE_BUDGET_CHARS);
  expect(
    (result.structuredContent as { same_target: { sessions: unknown[] } })
      .same_target.sessions,
  ).toHaveLength(20);
});

it("get-corridor-efforts for a run over 30 saved corridors stays in the budget", async () => {
  const run = {
    ...multilapActivity,
    id: ID,
    type: "Run",
    trainer: false,
  } as client.IntervalsActivity;
  vi.mocked(client.getActivity).mockResolvedValue(run);
  vi.mocked(client.listActivities).mockResolvedValue([run]);
  vi.mocked(client.getActivityStreams).mockResolvedValue(
    pathStreams([
      [0, 3000],
      [5000, 3000],
      [0, 3000],
    ]),
  );
  for (let i = 0; i < 30; i++) {
    const saved = await dispatchToolCall("manage-corridors", {
      action: "add",
      name: `Overlapping stretch number ${i}`,
      activity: { id: ID, from_km: 0.1 * i, to_km: 0.1 * i + 1.5 },
    });
    expect(saved.isError, saved.content[0]?.text).toBeFalsy();
  }
  const result = await dispatchToolCall("get-corridor-efforts", { id: ID });
  expect(
    responseSize(result.content[0]?.text ?? "", result.structuredContent),
  ).toBeLessThanOrEqual(RESPONSE_BUDGET_CHARS);
  const { count, corridors, warnings } = result.structuredContent as {
    count: number;
    corridors: unknown[];
    warnings: string[];
  };
  expect(corridors).toHaveLength(count);
  expect(count).toBeGreaterThan(5);
  expect(warnings.at(-1)).toMatch(
    new RegExp(
      `^${30 - count} more corridors .*Overlapping stretch .* and others`,
    ),
  );
}, 60_000);
