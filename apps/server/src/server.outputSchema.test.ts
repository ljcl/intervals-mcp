/**
 * Every result a tool returns against the outputSchema it publishes, over
 * the wire, validated the way a host validates it.
 *
 * The other suites parse `structuredContent` with the zod schema, which
 * strips a field it does not know; a host runs the published JSON Schema
 * through a JSON Schema validator, which does not. So this suite lists the
 * tools as a host sees them, calls each one with recorded intervals.icu
 * responses (`__fixtures__/intervals`, real activities), and runs every
 * result through the SDK's own Ajv validator. A tool with an outputSchema
 * and no call here fails, so a new tool cannot skip it.
 *
 * outputSchemaCompat.test.ts covers the other half: a result that still
 * matches the schema a host cached before a deploy.
 */
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/server/validators/ajv";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildFitFile,
  FIT_TYPES,
  fitFieldDescription,
} from "./__fixtures__/fitFile";
import activities from "./__fixtures__/intervals/activities.json";
import activitiesSimilar from "./__fixtures__/intervals/activities-similar.json";
import activity from "./__fixtures__/intervals/activity.json";
import activityHilly from "./__fixtures__/intervals/activity-hilly.json";
import activityIntervals from "./__fixtures__/intervals/activity-intervals.json";
import activityMultilap from "./__fixtures__/intervals/activity-multilap.json";
import multilapIntervals from "./__fixtures__/intervals/activity-multilap-intervals.json";
import activitySwim from "./__fixtures__/intervals/activity-swim.json";
import swimIntervals from "./__fixtures__/intervals/activity-swim-intervals.json";
import gear from "./__fixtures__/intervals/gear.json";
import hrCurves from "./__fixtures__/intervals/hr-curves.json";
import intervalSearch from "./__fixtures__/intervals/interval-search.json";
import paceCurves from "./__fixtures__/intervals/pace-curves.json";
import sportSettings from "./__fixtures__/intervals/sport-settings.json";
import sportSettingsRun from "./__fixtures__/intervals/sport-settings-run.json";
import streams from "./__fixtures__/intervals/streams.json";
import streamsHilly from "./__fixtures__/intervals/streams-hilly.json";
import streamsMultilap from "./__fixtures__/intervals/streams-multilap.json";
import weatherForecast from "./__fixtures__/intervals/weather-forecast.json";
import wellness from "./__fixtures__/intervals/wellness.json";
import { routeSuggestionsFixture } from "./__fixtures__/routeSuggestions";
import { addDays, daysBetween, todayLocal } from "./utils/localDate";

// The 10 minute fixture streams cannot lose both a warm-up and a cool-down, so
// the aerobic tools read this run with no cool-down.
const noCooldown = { icu_cooldown_time: 0 };
/** Each recorded activity with its intervals and streams, by id. */
const RECORDED: Record<
  string,
  { activity: object; intervals?: object; streams?: unknown[] }
> = {
  [activity.id]: {
    activity: { ...activity, ...noCooldown },
    intervals: activityIntervals,
    streams,
  },
  [activityHilly.id]: { activity: activityHilly, streams: streamsHilly },
  [activityMultilap.id]: {
    activity: activityMultilap,
    intervals: multilapIntervals,
    streams: streamsMultilap,
  },
  [activitySwim.id]: { activity: activitySwim, intervals: swimIntervals },
};

/** HealthFit's weather, as its FIT export writes it: 18 °C, 87% humidity. */
const HEALTHFIT_FILE = buildFitFile([
  fitFieldDescription(0, 3, "SESSION WEATHER HUMIDITY", FIT_TYPES.uint16),
  {
    global: 18,
    fields: [
      { num: 57, type: FIT_TYPES.sint8, value: 18 },
      { num: 5, type: FIT_TYPES.uint8, value: 1 },
    ],
    devFields: [{ num: 3, devIndex: 0, type: FIT_TYPES.uint16, value: 8700 }],
  },
]);

const recorded = (id: string) => {
  const entry = RECORDED[id];
  if (!entry) throw new Error(`no recorded activity ${id}`);
  return entry;
};

vi.mock("./intervalsClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./intervalsClient")>();
  return {
    ...actual,
    getActivity: vi.fn(
      async (_key: string, id: string, options?: { intervals?: boolean }) => {
        const entry = recorded(id);
        return structuredClone(
          options?.intervals
            ? { ...entry.activity, ...entry.intervals }
            : entry.activity,
        );
      },
    ),
    getActivityIntervals: vi.fn(async (_key: string, id: string) =>
      structuredClone(recorded(id).intervals ?? { id, icu_intervals: [] }),
    ),
    // A run with no recording reads as one with no streams, as a manual entry does.
    getActivityStreams: vi.fn(async (_key: string, id: string) =>
      structuredClone(RECORDED[id]?.streams ?? []),
    ),
    getActivityFile: vi.fn(async (_key: string, id: string) =>
      id === activity.id ? HEALTHFIT_FILE : new Uint8Array(),
    ),
    updateActivity: vi.fn(
      async (_key: string, id: string, patch: Record<string, unknown>) => ({
        ...structuredClone(recorded(id).activity),
        ...patch,
      }),
    ),
    listActivities: vi.fn(async () => structuredClone(activities)),
    searchActivities: vi.fn(async () => structuredClone(activities)),
    searchActivitiesByIntervals: vi.fn(async () =>
      structuredClone(intervalSearch),
    ),
    getActivitiesByIds: vi.fn(async () => structuredClone(activitiesSimilar)),
    listPlannedWorkouts: vi.fn(async () => [
      {
        id: 1,
        start_date_local: activity.start_date_local,
        type: "Run",
        name: "Easy 8 km",
        distance: 5000,
        moving_time: 1800,
        icu_training_load: 40,
        paired_activity_id: activity.id,
        workout_doc: { steps: [{ distance: 5000 }] },
      },
      { id: 2, start_date_local: activity.start_date_local, workout_doc: null },
    ]),
    listGear: vi.fn(async () => structuredClone(gear)),
    // The invented forecast, moved so that its first day is tomorrow.
    getWeatherForecasts: vi.fn(async () => {
      const day = addDays(todayLocal("UTC"), 1);
      const move = <T extends { id: string }>(row: T) => ({
        ...row,
        id: `${addDays(day, daysBetween("2031-03-03", row.id.slice(0, 10)))}${row.id.slice(10)}`,
      });
      return weatherForecast.forecasts.map(({ label, daily, hourly }) => ({
        label,
        daily: daily.map(move),
        hourly: hourly.map(move),
      }));
    }),
    createManualActivity: vi.fn(async () => ({ id: activity.id })),
    updateGear: vi.fn(async () => structuredClone(gear[0])),
    createGearReminder: vi.fn(async () => structuredClone(gear[0])),
    resetGearReminder: vi.fn(async () => structuredClone(gear[0])),
    // One commented day, so search-wellness-comments returns a match.
    getWellness: vi.fn(async () =>
      structuredClone(wellness).map((w, i) =>
        i === 0 ? { ...w, comments: "Left calf tight", injury: 2 } : w,
      ),
    ),
    getAthleteFormAsPercent: vi.fn(async () => false),
    getWellnessDay: vi.fn(async (_key: string, date: string) => ({
      ...structuredClone(wellness[0]),
      id: date,
    })),
    updateWellness: vi.fn(async (_key: string, date: string) => ({
      id: date,
    })),
    getSportSettings: vi.fn(async () => structuredClone(sportSettingsRun)),
    listSportSettings: vi.fn(async () => structuredClone(sportSettings)),
    getAthleteHrCurves: vi.fn(async () => structuredClone(hrCurves)),
    // Custom ranges come back under the ids asked for, as upstream does.
    getAthletePaceCurves: vi.fn(
      async (_key: string, { curves }: { curves: string[] }) => {
        const answer = structuredClone(paceCurves);
        const custom = curves.filter((id) => id.startsWith("r."));
        return {
          ...answer,
          list: [
            ...answer.list,
            ...custom.map((id) => ({ ...answer.list[0]!, id })),
          ],
        };
      },
    ),
  };
});

vi.mock("./routeSuggestions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./routeSuggestions")>()),
  loadRouteSuggestions: vi.fn(async () => routeSuggestionsFixture(2)),
}));

vi.mock("./config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./config")>();
  return { ...actual, getIntervalsApiKey: vi.fn(() => "test-token") };
});

const { connectTestClient } = await import("./mcpTestClient");
const { makeRouteId } = await import("./routeStore");

/** stitch-route's id for the stitch below: the hash of its parsed request. */
const STITCHED_ID = makeRouteId(
  "draft",
  JSON.stringify({
    name: "output schema",
    segments: [
      { type: "activity", id: activity.id, from_km: 0, to_km: 1 },
      { type: "activity", id: activity.id, from_km: 1, to_km: 0 },
    ],
  }),
);

/** One or more calls per tool: the recorded run first, then other shapes. */
const CALLS: Array<[tool: string, args: Record<string, unknown>]> = [
  ["get-athlete-stats", {}],
  ["get-running-recap", {}],
  ["get-running-breaks", {}],
  ["get-running-breaks", { days: 3650, minDays: 5 }],
  ["check-race-predictions", {}],
  ["check-race-predictions", { activityIds: [activity.id] }],
  ["compare-training-blocks", { earlierEnd: "2026-06-28" }],
  ["compare-training-blocks", { earlierEnd: "2025-10-12", days: 182 }],
  ["get-running-recap", { oldest: "2026-01-01", newest: "2026-12-31" }],
  ["update-activity", { id: activity.id, name: "Renamed run" }],
  ["get-activity-zones", { id: activity.id }],
  ["get-activity-laps", { id: activityMultilap.id }],
  ["get-activity-laps", { id: activitySwim.id }],
  ["get-running-summary", { id: activity.id }],
  ["get-running-summary", { id: activityHilly.id }],
  ["get-running-summary", { id: activityMultilap.id }],
  ["get-running-dynamics", { id: activity.id, includeIntervals: true }],
  ["get-aerobic-analysis", { id: activity.id, includeBreakdown: true }],
  ["get-hill-analysis", { id: activityHilly.id }],
  ["get-split-analysis", { id: activity.id }],
  ["get-interval-analysis", { id: activityMultilap.id, findSimilar: true }],
  ["get-training-load", {}],
  ["get-fitness-trend", { projectDays: 14 }],
  [
    "compare-activities",
    { activityId1: activityHilly.id, activityId2: activity.id },
  ],
  [
    "compare-activities",
    { activityId1: activity.id, activityId2: activitySwim.id },
  ],
  ["compare-activities", { activityId1: activity.id, sameRoute: true }],
  ["get-best-efforts", {}],
  ["get-best-efforts", { id: activity.id }],
  ["get-race-prediction", { raceDistance: "10k" }],
  ["suggest-run-route", { days: 2 }],
  [
    "stitch-route",
    {
      name: "output schema",
      segments: [
        { type: "activity", id: activity.id, from_km: 0, to_km: 1 },
        { type: "activity", id: activity.id, from_km: 1, to_km: 0 },
      ],
    },
  ],
  // The route stitch-route stored just above (its id comes from its request).
  [
    "amend-route",
    {
      route_id: STITCHED_ID,
      base_version: 1,
      operations: [{ op: "trim", from_km: 0, to_km: 0.5 }],
    },
  ],
  ["export-route", { route_id: STITCHED_ID, format: "geojson" }],
  [
    "manage-corridors",
    {
      action: "add",
      name: "Output schema corridor",
      activity: { id: activity.id, from_km: 0, to_km: 1 },
    },
  ],
  ["list-corridors", {}],
  ["get-corridor-efforts", { corridor: "Output schema corridor" }],
  ["get-corridor-efforts", { id: activity.id }],
  ["export-route", { id: activity.id }],
  ["list-activities", {}],
  ["get-activity", { id: activity.id, includeIntervals: true }],
  ["get-activity", { id: activitySwim.id, includeIntervals: true }],
  ["get-activity-streams", { id: activity.id }],
  ["list-gear", {}],
  ["list-gear", { usageDays: 56 }],
  // The week of the recorded activity: one workout done, one not, one unplanned run.
  ["get-planned-workouts", { oldest: "2026-09-21", newest: "2026-09-27" }],
  [
    "get-run-conditions",
    { date: addDays(todayLocal("UTC"), 2), durationMin: 60 },
  ],
  ["get-run-conditions", { date: addDays(todayLocal("UTC"), 11) }],
  ["get-daily-brief", {}],
  ["get-wellness", {}],
  ["get-wellness", { oldest: wellness[0]!.id, newest: wellness.at(-1)!.id }],
  ["search-wellness-comments", { query: "CALF" }],
  ["search-wellness-comments", { query: "CALF", episodes: true }],
  ["view-wellness", { oldest: wellness[0]!.id, newest: wellness.at(-1)!.id }],
  ["view-run-heatmap", {}],
  ["get-athlete-zones", {}],
  // The re-read is the recorded day, so the write echoes a not-applied
  // warning: the larger shape.
  ["update-wellness", { date: wellness[0]!.id, soreness: 3, injury: null }],
  // The re-read is the recorded run, so it echoes not-stored warnings.
  [
    "log-activity",
    {
      date: "2020-03-01",
      startTime: "07:00",
      distanceKm: 8,
      movingTimeSec: 2700,
      rpe: 3,
    },
  ],
  ["update-gear", { gearId: gear[0]!.id, retired: true }],
  ["update-gear", { gearId: gear[0]!.id, addReminderKm: 700 }],
];

const validators = new AjvJsonSchemaValidator();

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("structuredContent against the published outputSchema", async () => {
  const client = await connectTestClient("output-schema-test");
  const { result } = await client.send("tools/list");
  const tools = result?.tools as Array<{
    name: string;
    outputSchema?: Record<string, unknown>;
  }>;
  const published = new Map(
    tools.flatMap((tool) =>
      tool.outputSchema ? [[tool.name, tool.outputSchema] as const] : [],
    ),
  );

  it("calls every tool that publishes an outputSchema", () => {
    const called = new Set(CALLS.map(([tool]) => tool));
    expect([...published.keys()].filter((name) => !called.has(name))).toEqual(
      [],
    );
  });

  it.each(CALLS)("%s %j", async (tool, args) => {
    const schema = published.get(tool);
    expect(schema, `${tool} publishes no outputSchema`).toBeDefined();

    const response = await client.send("tools/call", {
      name: tool,
      arguments: args,
    });

    expect(response.error).toBeUndefined();
    const call = response.result as {
      isError?: boolean;
      content: Array<{ text?: string }>;
      structuredContent?: unknown;
    };
    expect(call.isError, call.content[0]?.text).toBeUndefined();
    const verdict = validators.getValidator(schema!)(call.structuredContent);
    expect(verdict.errorMessage).toBeUndefined();
  });
});
