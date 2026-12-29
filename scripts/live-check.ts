/**
 * Live check: calls every intervals.icu read tool, and the app data tools
 * whose shape a mock can drift from (cadence trend, route map, compare
 * activities, fitness trend; not activity zones or training load), directly
 * against a real account, using the key from the root `.env`. Text tools go
 * through their exported `Tool.execute`; app data tools (`get-*-data`,
 * private handlers in `server.ts`) go through the same `dispatchToolCall` a
 * real request uses. The write tools
 * (`log-activity`, `update-activity`, `update-wellness`, `update-gear`) are deliberately not
 * called here; `update-activity` and `update-gear` were each checked once,
 * separately, with explicit user approval (see docs/api-notes.md's
 * "update-activity live write check" and "Gear live write check").
 *
 * Prints only a short summary per tool (ok/error, a handful of numbers, and
 * the response size against the budget) so this is safe to run and paste
 * output from in a public repo. It never
 * prints the API key, and never prints a raw tool payload (names,
 * descriptions, comments, coordinates, or any id other than the activity id
 * argument) since those are the athlete's data, not ours to publish. A
 * failure prints only an error class or a known status category
 * (`errorSummary`/`throwSummary` below), never the error's own message
 * text, which can interpolate an activity name. No write calls are made.
 *
 * Usage: `bun scripts/live-check.ts [--names-only] [activityId]` (default
 * i189807578). `.github/workflows/live-check.yml` runs it weekly with
 * `--names-only` and stderr dropped, so the public log gets each check's name
 * and outcome and none of the athlete's numbers.
 */

import path from "node:path";
import * as dotenv from "dotenv";

const root = path.resolve(import.meta.dirname, "..");
dotenv.config({ path: path.join(root, ".env"), quiet: true });

const { getIntervalsApiKey } = await import("../apps/server/src/config");
const { getAthleteTimeZone } = await import(
  "../apps/server/src/intervalsClient"
);
const { isValidTimeZone } = await import("../apps/server/src/utils/localDate");
const { getActivityTool } = await import(
  "../apps/server/src/tools/getActivity"
);
const { getActivityStreamsTool } = await import(
  "../apps/server/src/tools/getActivityStreams"
);
const { getWellnessTool } = await import(
  "../apps/server/src/tools/getWellness"
);
const { listActivitiesTool } = await import(
  "../apps/server/src/tools/listActivities"
);
const { listGearTool } = await import("../apps/server/src/tools/listGear");
const { getActivityLapsTool } = await import(
  "../apps/server/src/tools/getActivityLaps"
);
const { getRunningSummaryTool } = await import(
  "../apps/server/src/tools/getRunningSummary"
);
const { getActivityZonesTool } = await import(
  "../apps/server/src/tools/getActivityZones"
);
const { compareActivitiesTool } = await import(
  "../apps/server/src/tools/compareActivities"
);
const { getHillAnalysisTool } = await import(
  "../apps/server/src/tools/getHillAnalysis"
);
const { getSplitAnalysisTool } = await import(
  "../apps/server/src/tools/getSplitAnalysis"
);
const { getAerobicAnalysisTool } = await import(
  "../apps/server/src/tools/getAerobicAnalysis"
);
const { getIntervalAnalysisTool } = await import(
  "../apps/server/src/tools/getIntervalAnalysis"
);
const { getBestEffortsTool } = await import(
  "../apps/server/src/tools/getBestEfforts"
);
const { getPlannedWorkoutsTool } = await import(
  "../apps/server/src/tools/getPlannedWorkouts"
);
const { getDailyBriefTool } = await import(
  "../apps/server/src/tools/getDailyBrief"
);
const { getRunConditionsTool } = await import(
  "../apps/server/src/tools/getRunConditions"
);
const { getRacePredictionTool } = await import(
  "../apps/server/src/tools/getRacePrediction"
);
const { getAthleteStatsTool } = await import(
  "../apps/server/src/tools/getAthleteStats"
);
const { checkRacePredictionsTool } = await import(
  "../apps/server/src/tools/checkRacePredictions"
);
const { getRunningBreaksTool } = await import(
  "../apps/server/src/tools/getRunningBreaks"
);
const { compareTrainingBlocksTool } = await import(
  "../apps/server/src/tools/compareTrainingBlocks"
);
const { getRunningRecapTool } = await import(
  "../apps/server/src/tools/getRunningRecap"
);
const { getAthleteZonesTool } = await import(
  "../apps/server/src/tools/getAthleteZones"
);
const { getFitnessTrendTool } = await import(
  "../apps/server/src/tools/getFitnessTrend"
);
const { getTrainingLoadTool } = await import(
  "../apps/server/src/tools/getTrainingLoad"
);
const { getRunningDynamicsTool } = await import(
  "../apps/server/src/tools/getRunningDynamics"
);
const { getCorridorEffortsTool } = await import(
  "../apps/server/src/tools/getCorridorEfforts"
);
const { suggestRunRouteTool } = await import(
  "../apps/server/src/tools/suggestRunRoute"
);
const { NO_PROGRESS } = await import("../apps/server/src/progress");
const { dispatchToolCall: dispatchUnmeasured } = await import(
  "../apps/server/src/server"
);
const { RESPONSE_BUDGET_CHARS, responseSize } = await import(
  "../apps/server/src/tools/_responseBudget"
);

/**
 * Size of the most recent tool response, printed on the next ok line so the
 * next outlier shows up in a live run (#40). Model-visible tools are held to
 * RESPONSE_BUDGET_CHARS and flagged over it; app data feeds (called through
 * dispatch) never reach the model, so their size is informational.
 */
let lastSize: { chars: number; budgeted: boolean } | null = null;

function measure(
  result: { content?: Array<{ text?: unknown }>; structuredContent?: unknown },
  budgeted: boolean,
): void {
  const text = (result.content ?? [])
    .map((part) => (typeof part.text === "string" ? part.text : ""))
    .join("");
  lastSize = { chars: responseSize(text, result.structuredContent), budgeted };
}

for (const tool of [
  getActivityTool,
  getActivityStreamsTool,
  getWellnessTool,
  listActivitiesTool,
  listGearTool,
  getActivityLapsTool,
  getRunningSummaryTool,
  getActivityZonesTool,
  compareActivitiesTool,
  getHillAnalysisTool,
  getSplitAnalysisTool,
  getAerobicAnalysisTool,
  getIntervalAnalysisTool,
  getBestEffortsTool,
  getPlannedWorkoutsTool,
  getRunConditionsTool,
  getDailyBriefTool,
  getRacePredictionTool,
  getAthleteStatsTool,
  getRunningRecapTool,
  compareTrainingBlocksTool,
  checkRacePredictionsTool,
  getRunningBreaksTool,
  getAthleteZonesTool,
  getFitnessTrendTool,
  getTrainingLoadTool,
  getRunningDynamicsTool,
  getCorridorEffortsTool,
] as Array<{ execute: (...args: never[]) => Promise<unknown> }>) {
  const execute = tool.execute;
  tool.execute = async (...args) => {
    const result = await execute(...args);
    measure(result as Parameters<typeof measure>[0], true);
    return result;
  };
}

const dispatchToolCall: typeof dispatchUnmeasured = async (...args) => {
  const result = await dispatchUnmeasured(...args);
  measure(result, false);
  return result;
};

/**
 * `--names-only` prints each check's name and outcome but none of the
 * numbers: what the weekly workflow runs, because its log is public. A
 * failure still shows its category (an error class, "auth/config error",
 * the field names of an unexpected shape), which carries no athlete data;
 * the two failures that quote athlete numbers say "detail hidden" instead.
 */
const namesOnly = process.argv.includes("--names-only");
const activityId =
  process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? "i189807578";
const apiKey = getIntervalsApiKey();

let failures = 0;

function ok(name: string, detail: string): void {
  let size = "";
  let over = false;
  if (lastSize) {
    over = lastSize.budgeted && lastSize.chars > RESPONSE_BUDGET_CHARS;
    size = ` size_kb=${(lastSize.chars / 1000).toFixed(1)}${over ? " OVER BUDGET" : ""}`;
    lastSize = null;
  }
  if (namesOnly) {
    console.log(`${name}: ok${over ? " - OVER BUDGET" : ""}`);
    return;
  }
  console.log(`${name}: ok - ${detail}${size}`);
}

/**
 * `athleteData` marks a detail that quotes the athlete's own numbers;
 * `--names-only` hides it.
 */
function fail(
  name: string,
  detail: string,
  { athleteData = false }: { athleteData?: boolean } = {},
): void {
  failures += 1;
  const shown =
    namesOnly && athleteData
      ? "detail hidden (athlete numbers); run the script locally"
      : detail;
  console.log(`${name}: error - ${shown}`);
}

/**
 * Known `toolErrorText` (`tools/_errors.ts`) categories, matched by the
 * fixed prefix each branch always uses. A tool's own inline error text
 * (e.g. a streams-unavailable message naming the activity) matches none of
 * these and falls to "unclassified" rather than being printed in full.
 */
const KNOWN_ERROR_CATEGORIES: Array<[RegExp, string]> = [
  [/rate limit/i, "rate limited"],
  [/not found\.?/i, "not found"],
  [/subscription/i, "subscription required"],
  [/not yet ported/i, "not yet ported"],
  [/rejected the API key|not configured/i, "auth/config error"],
];

/**
 * A short, safe-to-print category for the tool's own `isError` text
 * (content[0].text), never the text itself: that text can interpolate the
 * activity's name (e.g. a streams-unavailable message), which is the
 * athlete's data, not ours to print (see the module doc comment above).
 */
function errorSummary(result: { content?: Array<{ text?: unknown }> }): string {
  const text = result.content?.[0]?.text;
  if (typeof text !== "string") return "tool returned isError";
  for (const [pattern, label] of KNOWN_ERROR_CATEGORIES) {
    if (pattern.test(text)) return label;
  }
  return "tool error (unclassified)";
}

/**
 * A short, safe-to-print summary for a thrown error: its class name plus an
 * HTTP status when the error carries one (`HttpError`'s `response.status`),
 * never `error.message`, which can carry interpolated context (e.g. an
 * activity id or name) from deep in the call stack.
 */
function throwSummary(error: unknown): string {
  if (error instanceof Error) {
    const response = (error as { response?: { status?: unknown } }).response;
    const status =
      response && typeof response === "object" && "status" in response
        ? response.status
        : undefined;
    return status != null ? `${error.name} (${status})` : error.name;
  }
  return "unknown error";
}

/**
 * App data tools (`get-*-data`) go through `dispatchToolCall` rather than a
 * standalone `Tool.execute`, since their handlers are private to
 * `server.ts`. They reply with a JSON-stringified body in `content[0].text`
 * and no `structuredContent`, so parse it here. Returns null (never throws)
 * on a missing or unparseable body; the caller reports that as a failure.
 */
function parseDispatchJson<T>(result: {
  content?: Array<{ text?: unknown }>;
  isError?: boolean;
}): T | null {
  if (result.isError) return null;
  const text = result.content?.[0]?.text;
  if (typeof text !== "string") return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/**
 * The athlete's `timezone` (#56), which the server follows when TZ chooses
 * none. Prints only whether it is set and whether this runtime's Intl
 * accepts it, never the zone itself: it says where the athlete lives.
 */
async function checkAthleteTimeZone(): Promise<void> {
  const name = "athlete time zone";
  try {
    const zone = await getAthleteTimeZone(apiKey);
    if (zone === null) ok(name, "unset");
    else if (isValidTimeZone(zone)) ok(name, "set, accepted by this runtime");
    else fail(name, "set, NOT accepted by this runtime");
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkListActivities(): Promise<void> {
  const name = "list-activities";
  const newest = "2026-09-24";
  const oldest = "2026-09-20";
  try {
    const result = (await listActivitiesTool.execute(
      { oldest, newest, limit: 30 },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const activities = result.structuredContent.activities as Array<{
      id: string;
      is_strava_stub: boolean;
    }>;
    const matches = activities.filter((a) => a.id === activityId);
    const count = result.structuredContent.count;
    ok(
      name,
      `count=${count} target_occurrences=${matches.length} target_is_strava_stub=${matches[0]?.is_strava_stub}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkListActivitiesSearch(): Promise<void> {
  const name = "list-activities (search)";
  try {
    const result = (await listActivitiesTool.execute(
      { search: "run", limit: 5 },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const s = result.structuredContent;
    ok(name, `count=${s.count} matched=${s.matched} oldest=${s.oldest}`);
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetActivity(): Promise<void> {
  const name = "get-activity";
  try {
    const result = (await getActivityTool.execute(
      { id: activityId, includeIntervals: true },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      distance_km: number | null;
      average_cadence_spm: number | null;
      running_dynamics: {
        stance_time_ms: number | null;
        vertical_oscillation_mm: number | null;
      } | null;
      intervals: unknown[] | null;
      pace_min_per_100m: string | null;
      speed_kmh: number | null;
      gear_name: string | null;
      achievements: unknown[];
      hr_recovery: unknown;
    };
    // Whether the gear name resolved, never the name itself.
    ok(
      name,
      `distance_km=${d.distance_km} cadence_spm=${d.average_cadence_spm} gct_ms=${d.running_dynamics?.stance_time_ms} vo_mm=${d.running_dynamics?.vertical_oscillation_mm} intervals=${d.intervals?.length ?? 0} pace_100m=${d.pace_min_per_100m} speed_kmh=${d.speed_kmh} gear_name_resolved=${d.gear_name != null} achievements=${d.achievements.length} hr_recovery=${d.hr_recovery != null}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetActivityStreams(): Promise<void> {
  const name = "get-activity-streams";
  try {
    const result = (await getActivityStreamsTool.execute(
      {
        id: activityId,
        types: ["heartrate", "cadence", "stance_time", "vertical_oscillation"],
        maxPoints: 100,
      },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const streams = result.structuredContent.streams as Record<
      string,
      unknown[]
    >;
    const lengths = Object.entries(streams)
      .map(([type, values]) => `${type}=${values.length}`)
      .join(" ");
    ok(
      name,
      `returned_points=${result.structuredContent.returned_points} ${lengths}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkListGear(): Promise<void> {
  const name = "list-gear";
  try {
    const result = (await listGearTool.execute(
      { includeRetired: false },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    ok(name, `count=${result.structuredContent.count}`);
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetWellness(): Promise<void> {
  const name = "get-wellness";
  const date = "2026-09-24";
  try {
    const result = (await getWellnessTool.execute(
      { date },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const days = result.structuredContent.days as Array<{
      resting_hr: number | null;
      hrv_sdnn_ms: number | null;
    }>;
    const day = days[0];
    const baseline = result.structuredContent.baseline as
      | { hrv_sdnn_ms: { days_7d: number; days_60d: number } }
      | undefined;
    if (!baseline) {
      fail(name, "no baseline on a one-day read");
      return;
    }
    ok(
      name,
      `baseline_hrv_days=${baseline.hrv_sdnn_ms.days_7d}/7,${baseline.hrv_sdnn_ms.days_60d}/60 resting_hr=${day?.resting_hr} hrv_sdnn_ms=${day?.hrv_sdnn_ms != null ? "present" : "null"}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetActivityLaps(): Promise<void> {
  const name = "get-activity-laps";
  try {
    const result = (await getActivityLapsTool.execute(
      { id: activityId, fromLap: 1 },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      lap_count: number;
      device_lap_count: number | null;
    };
    ok(name, `lap_count=${d.lap_count} device_lap_count=${d.device_lap_count}`);
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetRunningSummary(): Promise<void> {
  const name = "get-running-summary";
  try {
    const result = (await getRunningSummaryTool.execute(
      { id: activityId },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      laps: unknown[];
      hr_zone_summary: { total_seconds: number } | null;
      planned?: { status: string };
    };
    ok(
      name,
      `laps=${d.laps.length} hr_zone_total_s=${d.hr_zone_summary?.total_seconds ?? "n/a"} planned=${d.planned?.status}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetActivityZones(): Promise<void> {
  const name = "get-activity-zones";
  try {
    const result = (await getActivityZonesTool.execute(
      { id: activityId },
      apiKey,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const zoneSets = result.structuredContent.zone_sets as Array<{
      type: string;
      total_seconds: number;
    }>;
    const totalSeconds = zoneSets.reduce((sum, z) => sum + z.total_seconds, 0);
    ok(name, `zone_sets=${zoneSets.length} total_seconds=${totalSeconds}`);
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkCompareActivities(): Promise<void> {
  const name = "compare-activities";
  try {
    const result = (await compareActivitiesTool.execute(
      { activityId1: activityId, activityId2: activityId },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      differences: { distance_km: number };
      efficiency: unknown;
    };
    ok(
      name,
      `distance_km_diff=${d.differences.distance_km} efficiency=${d.efficiency ? "present" : "null"}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetCorridorEfforts(): Promise<void> {
  const name = "get-corridor-efforts";
  try {
    // With no corridor saved here this checks the history read only.
    const result = (await getCorridorEffortsTool.execute(
      { id: activityId },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      count: number;
      corridors: Array<{ directions: Array<{ total: number }> }>;
      history: { scope: string };
    };
    // Never print a corridor's name: it is a place the athlete runs.
    ok(
      name,
      `corridors=${d.count} efforts=${d.corridors.flatMap((c) => c.directions).reduce((n, dir) => n + dir.total, 0)} scope=${d.history.scope}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkRunHeatmap(): Promise<void> {
  const name = "view-run-heatmap";
  try {
    const result = (await dispatchToolCall(
      name,
      {},
      { client: { rendersApps: true } },
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      runs: number;
      no_gps: number;
      not_drawn: number;
      distinct_km: number;
      places: unknown[];
    };
    // Never print a place: it is where the athlete runs.
    ok(
      name,
      `runs=${d.runs} no_gps=${d.no_gps} not_drawn=${d.not_drawn} distinct_km=${d.distinct_km} places=${d.places.length}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkSuggestRunRoute(): Promise<void> {
  const name = "suggest-run-route";
  try {
    const result = (await suggestRunRouteTool.execute(
      suggestRunRouteTool.inputSchema.parse({ distanceKm: 5 }),
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      count: number;
      generation_available: boolean;
      runs: Array<{ candidates: Array<{ kind: string }> }>;
    };
    // Never print the start: it is the athlete's home.
    ok(
      name,
      `runs=${d.count} generation=${d.generation_available} kinds=${d.runs[0]?.candidates.map((c) => c.kind).join(",") ?? "none"}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetHillAnalysis(): Promise<void> {
  const name = "get-hill-analysis";
  try {
    const result = (await getHillAnalysisTool.execute(
      { id: activityId },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      grade_source: string;
      totals: { climb_count: number; descent_count: number };
    };
    ok(
      name,
      `grade_source=${d.grade_source} climbs=${d.totals.climb_count} descents=${d.totals.descent_count}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetSplitAnalysis(): Promise<void> {
  const name = "get-split-analysis";
  try {
    const result = (await getSplitAnalysisTool.execute(
      { id: activityId },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      splits: unknown[];
      verdict: { shape: string } | null;
    };
    ok(name, `splits=${d.splits.length} shape=${d.verdict?.shape ?? "n/a"}`);
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetAerobicAnalysis(): Promise<void> {
  const name = "get-aerobic-analysis";
  try {
    const result = (await getAerobicAnalysisTool.execute(
      { id: activityId, basis: "pace", includeBreakdown: false },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      decoupling_source: string;
      decoupling_pct: number;
    };
    ok(
      name,
      `decoupling_source=${d.decoupling_source} decoupling_pct=${d.decoupling_pct}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetIntervalAnalysis(): Promise<void> {
  const name = "get-interval-analysis";
  try {
    // findSimilar adds the interval search and one bulk read on an interval
    // session, and no request on any other run.
    const result = (await getIntervalAnalysisTool.execute(
      { id: activityId, findSimilar: true },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      reps: unknown[];
      source: string;
      confidence: string;
      similar?: { status: string; sessions: unknown[] };
      planned?: { status: string; match_basis: string | null };
    };
    ok(
      name,
      `reps=${d.reps.length} source=${d.source} confidence=${d.confidence} similar=${d.similar?.status} sessions=${d.similar?.sessions.length ?? 0} planned=${d.planned?.status} basis=${d.planned?.match_basis ?? "null"}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkIntervalTarget(): Promise<void> {
  const name = "get-interval-analysis similarBy target";
  try {
    const result = (await getIntervalAnalysisTool.execute(
      { id: activityId, findSimilar: false, similarBy: "target" },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent.same_target as {
      status: string;
      sessions: unknown[];
    };
    ok(name, `status=${d.status} sessions=${d.sessions.length}`);
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetBestEfforts(): Promise<void> {
  const name = "get-best-efforts";
  try {
    // topN 3 reads the next ranks in the same request (subMaxEfforts, #82).
    const result = (await getBestEffortsTool.execute(
      { distances: ["5km"], window: "1y", topN: 3 },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const bestEfforts = result.structuredContent.best_efforts as Record<
      string,
      Array<{ time_formatted: string }>
    >;
    const fiveK = bestEfforts["5km"] ?? [];
    ok(
      name,
      `best_5km=${fiveK[0]?.time_formatted ?? "none"} ranks_5km=${fiveK.length}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetBestEffortsActivity(): Promise<void> {
  const name = "get-best-efforts (id)";
  try {
    const result = (await getBestEffortsTool.execute(
      { id: activityId, distances: ["1km"], topN: 2 },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const bestEfforts = result.structuredContent.best_efforts as Record<
      string,
      Array<{
        time_formatted: string;
        start_km: number | null;
        stopped_seconds: number | null;
      }>
    >;
    const oneKm = bestEfforts["1km"] ?? [];
    ok(
      name,
      `best_1km=${oneKm[0]?.time_formatted ?? "none"} start_km=${oneKm[0]?.start_km ?? "none"} stopped_s=${oneKm[0]?.stopped_seconds ?? "none"} ranks_1km=${oneKm.length}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetRacePrediction(): Promise<void> {
  const name = "get-race-prediction";
  try {
    const result = (await getRacePredictionTool.execute(
      {},
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const predictions = result.structuredContent.predictions as Array<{
      distance: string;
      predicted_formatted: string;
    }>;
    const tenK = predictions.find((p) => p.distance === "10K");
    ok(name, `predicted_10k=${tenK?.predicted_formatted ?? "none"}`);
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetRunningRecap(): Promise<void> {
  const name = "get-running-recap";
  try {
    const result = (await getRunningRecapTool.execute(
      {},
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    type Totals = { runs: number; moving_time_s: number; load: number };
    const d = result.structuredContent as {
      totals: Totals;
      months: Totals[];
      warnings: string[];
    };
    for (const key of ["runs", "moving_time_s", "load"] as const) {
      const sum = d.months.reduce((acc, month) => acc + month[key], 0);
      if (sum !== d.totals[key]) {
        fail(name, `${key}: month sum ${sum} != total ${d.totals[key]}`, {
          athleteData: true,
        });
        return;
      }
    }
    if (d.warnings.length > 0) {
      fail(name, d.warnings.join(" "));
      return;
    }
    ok(name, `months=${d.months.length} month_sums_match=true`);
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

/** The last 8 weeks against the 8 before: weeks must add up to each block's totals. */
async function checkCompareTrainingBlocks(): Promise<void> {
  const name = "compare-training-blocks";
  try {
    const earlierEnd = new Date(Date.now() - 58 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const result = (await compareTrainingBlocksTool.execute(
      { earlierEnd, days: 56 },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    type Side = { runs: number; distance_km: number };
    const d = result.structuredContent as {
      earlier: Side;
      later: Side;
      weekly: Array<{ earlier: Side; later: Side }>;
    };
    for (const side of ["earlier", "later"] as const) {
      const runs = d.weekly.reduce((acc, week) => acc + week[side].runs, 0);
      if (runs !== d[side].runs) {
        fail(name, `${side}: week sum ${runs} != total ${d[side].runs}`, {
          athleteData: true,
        });
        return;
      }
    }
    ok(name, `weeks=${d.weekly.length} week_sums_match=true`);
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

/** The newest candidate or marked race: its prediction must predate it. */
async function checkCheckRacePredictions(): Promise<void> {
  const name = "check-race-predictions";
  type Races = {
    races: Array<{
      id: string;
      date: string;
      based_on: { date: string } | null;
    }>;
    candidates: Array<{ id: string }>;
  };
  const call = async (args: { activityIds?: string[] }) =>
    (await checkRacePredictionsTool.execute(args, apiKey, NO_PROGRESS)) as {
      structuredContent?: Races;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
  try {
    const listed = await call({});
    if (listed.isError || !listed.structuredContent) {
      fail(name, errorSummary(listed));
      return;
    }
    const { races, candidates } = listed.structuredContent;
    const id = races[0]?.id ?? candidates[0]?.id;
    if (!id) {
      ok(name, "no race or candidate to check");
      return;
    }
    const checked = await call({ activityIds: [id] });
    const race = checked.structuredContent?.races.find((r) => r.id === id);
    if (checked.isError || !race) {
      fail(name, errorSummary(checked));
      return;
    }
    if (!race.based_on) {
      fail(name, "no prediction for a run with a history before it");
      return;
    }
    if (race.based_on.date >= race.date) {
      fail(name, "a prediction used an effort from race day or later");
      return;
    }
    ok(
      name,
      `marked=${races.length} candidates=${candidates.length} predicted=true`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

/** Each break must have its own number of days between its two runs. */
async function checkGetRunningBreaks(): Promise<void> {
  const name = "get-running-breaks";
  try {
    const result = (await getRunningBreaksTool.execute(
      {},
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: {
        first_run_found: string | null;
        break_count: number;
        breaks: Array<{ start: string; end: string; days: number }>;
      };
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const { breaks, break_count: count } = result.structuredContent;
    const wrong = breaks.filter(
      (b) =>
        (Date.parse(b.end) - Date.parse(b.start)) / 86_400_000 + 1 !== b.days,
    ).length;
    if (wrong > 0) {
      fail(name, `${wrong} of ${breaks.length} breaks have a wrong length`);
      return;
    }
    ok(name, `breaks=${count}`);
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetAthleteStats(): Promise<void> {
  const name = "get-athlete-stats";
  try {
    const result = (await getAthleteStatsTool.execute(
      {},
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    type Totals = { count: number; moving_time_s: number; load: number };
    const d = result.structuredContent as {
      ytd: { runs: number; distance_km: number };
      all_sports: Record<
        string,
        { total: Totals; by_type?: Record<string, Totals> }
      >;
    };
    // Each all-sports total must be the sum of its type rows. A period with
    // no by_type (last year to date) is total-only by design.
    for (const [period, totals] of Object.entries(d.all_sports)) {
      if (!totals.by_type) continue;
      for (const key of ["count", "moving_time_s", "load"] as const) {
        const sum = Object.values(totals.by_type).reduce(
          (acc, row) => acc + row[key],
          0,
        );
        if (sum !== totals.total[key]) {
          fail(
            name,
            `${period} ${key}: by_type sum ${sum} != total ${totals.total[key]}`,
            { athleteData: true },
          );
          return;
        }
      }
    }
    // Report only, never a failure: the whole-body YTD load should equal the
    // sum of wellness atlLoad (docs/api-notes.md, "Per-sport totals"). A
    // fresh upload that wellness has not caught up with, or a Strava stub,
    // can make it differ.
    const ytd = d.all_sports.ytd;
    let matchesWellness: string;
    try {
      const { getTimeZone } = await import("../apps/server/src/config");
      const { getWellness } = await import(
        "../apps/server/src/intervalsClient"
      );
      const { startOfYear, todayLocal } = await import(
        "../apps/server/src/utils/localDate"
      );
      const today = todayLocal(getTimeZone());
      const wellness = await getWellness(
        apiKey,
        { oldest: startOfYear(today), newest: today },
        { fields: ["id", "atlLoad"] },
      );
      const atlLoadSum = wellness.reduce(
        (acc, day) => acc + (day.atlLoad ?? 0),
        0,
      );
      matchesWellness = String(Math.round(atlLoadSum) === ytd?.total.load);
    } catch (error) {
      matchesWellness = `unknown (${throwSummary(error)})`;
    }
    ok(
      name,
      `ytd_runs=${d.ytd.runs} ytd_distance_km=${d.ytd.distance_km} ytd_types=${Object.keys(ytd?.by_type ?? {}).length} ytd_load_matches_wellness=${matchesWellness}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetPlannedWorkouts(): Promise<void> {
  const name = "get-planned-workouts";
  try {
    const result = (await getPlannedWorkoutsTool.execute(
      {},
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const s = result.structuredContent as {
      workouts: { status: string; steps: string[]; done: unknown }[];
      other_activities: unknown[] | null;
      warnings: string[];
    };
    const of = (status: string) =>
      s.workouts.filter((w) => w.status === status).length;
    // Counts only: names, steps and descriptions are the athlete's plan.
    ok(
      name,
      `done=${of("done")} done_read=${s.workouts.filter((w) => w.done).length} to_do=${of("to_do")} not_done=${of("not_done")} with_steps=${s.workouts.filter((w) => w.steps.length > 0).length} other_activities=${s.other_activities?.length ?? "null"} warnings=${s.warnings.length}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetRunConditions(): Promise<void> {
  const name = "get-run-conditions";
  try {
    // A fixed length, so the check does not depend on the plan.
    const result = (await getRunConditionsTool.execute(
      { durationMin: 60 },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const s = result.structuredContent as {
      status: string;
      location: string | null;
      windows: Record<string, unknown>[];
      day: unknown;
      recent_run: unknown;
      warnings: string[];
    };
    // A field gone from every window means that intervals.icu changed a row.
    const missing = Object.keys(s.windows[0] ?? {}).filter(
      (key) =>
        s.windows.every((w) => w[key] === null) &&
        // Not from intervals.icu, and off unless AIR_QUALITY is on.
        !["pm2_5_max_ug_m3", "ozone_max_ug_m3", "uv_index_max"].includes(key),
    );
    if (missing.length > 0) {
      fail(name, `no value in any window for ${missing.join(", ")}`);
      return;
    }
    // Never the location's label or the forecast: they say where the athlete is.
    ok(
      name,
      `status=${s.status} location=${s.location === null ? "null" : "set"} windows=${s.windows.length} day=${s.day ? "set" : "null"} recent_run=${s.recent_run ? "set" : "null"} warnings=${s.warnings.length}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetDailyBrief(): Promise<void> {
  const name = "get-daily-brief";
  try {
    const result = (await getDailyBriefTool.execute(
      {},
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const s = result.structuredContent as {
      sessions_today: unknown[] | null;
      next_sessions: unknown[] | null;
      recovery: { synced_today: boolean } | null;
      form: unknown;
      recent_activities: unknown[] | null;
      volume_spikes: unknown[] | null;
      best_time: unknown;
      missing: string[];
      warnings: string[];
    };
    const failed = (
      ["sessions_today", "recovery", "form", "recent_activities"] as const
    ).filter((part) => s[part] === null);
    if (failed.length > 0) {
      fail(name, `no value for ${failed.join(", ")}`);
      return;
    }
    // Counts and sizes only: the rest is how the athlete is and where they run.
    ok(
      name,
      `sessions_today=${s.sessions_today?.length} next_sessions=${s.next_sessions?.length} synced_today=${s.recovery?.synced_today} recent_activities=${s.recent_activities?.length} volume_spikes=${s.volume_spikes?.length} best_time=${s.best_time ? "set" : "null"} missing=${s.missing.length} warnings=${s.warnings.length} text_chars=${String(result.content?.[0]?.text ?? "").length} structured_chars=${JSON.stringify(s).length}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetAthleteZones(): Promise<void> {
  const name = "get-athlete-zones";
  try {
    const result = (await getAthleteZonesTool.execute(
      { sport: "Run" },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const s = result.structuredContent as {
      hr_zones: unknown[];
      pace_zones: unknown[];
      threshold_speed_mps: number | null;
      hr_bests: unknown[];
      threshold_checks: {
        lthr: { status: string };
        max_hr: { status: string };
        threshold_pace: { status: string } | null;
      };
      warnings: string[];
    };
    // Counts and statuses only: LTHR, max HR, zone bounds and heart rate
    // bests are the athlete's data, not ours to print.
    ok(
      name,
      `hr_zones=${s.hr_zones.length} pace_zones=${s.pace_zones.length} threshold_pace=${s.threshold_speed_mps === null ? "null" : "set"} hr_bests=${s.hr_bests.length} lthr_check=${s.threshold_checks.lthr.status} max_hr_check=${s.threshold_checks.max_hr.status} threshold_pace_check=${s.threshold_checks.threshold_pace?.status ?? "null"} warnings=${s.warnings.length}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

type FitnessCurrent = {
  date: string;
  ctl: number;
  atl: number;
  tsb: number;
} | null;

/**
 * Runs `get-fitness-trend` whole-body and returns its `current` (CTL/ATL/TSB
 * plus the date they are `as_of`), so the caller can cross-check it against
 * a direct `get-wellness` read for that same date. Returns null on any
 * failure (already reported via `fail`), never throws.
 */
async function checkGetFitnessTrendWholeBody(): Promise<FitnessCurrent> {
  const name = "get-fitness-trend (whole-body)";
  try {
    const result = (await getFitnessTrendTool.execute(
      { days: 90, runOnly: false, targetTsb: 10 },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return null;
    }
    const d = result.structuredContent as {
      source: string;
      as_of: string | null;
      current: FitnessCurrent;
    };
    ok(
      name,
      `source=${d.source} as_of=${d.as_of} ctl=${d.current?.ctl} atl=${d.current?.atl} tsb=${d.current?.tsb}`,
    );
    return d.current;
  } catch (error) {
    fail(name, throwSummary(error));
    return null;
  }
}

async function checkGetFitnessTrendRunOnly(): Promise<void> {
  const name = "get-fitness-trend (runOnly)";
  try {
    const result = (await getFitnessTrendTool.execute(
      { days: 90, runOnly: true, targetTsb: 10 },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      source: string;
      as_of: string | null;
      current: { ctl: number; atl: number; tsb: number } | null;
    };
    ok(
      name,
      `source=${d.source} as_of=${d.as_of} ctl=${d.current?.ctl} atl=${d.current?.atl} tsb=${d.current?.tsb}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

/** Matches `round1` in `fitnessTrend.ts`: `get-fitness-trend` rounds CTL/ATL/TSB to 1 decimal for display; `get-wellness` does not round CTL/ATL at all. */
const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Cross-checks `get-fitness-trend`'s whole-body CTL/ATL/TSB against a
 * direct, read-only `get-wellness` read for the same `as_of` date: both
 * read the same intervals.icu wellness record, so once rounded to the same
 * 1 decimal place they must agree exactly.
 */
async function checkFitnessTrendMatchesWellness(
  current: FitnessCurrent,
): Promise<void> {
  const name = "get-fitness-trend vs get-wellness";
  if (!current) {
    console.log(`${name}: skipped - no current CTL/ATL from get-fitness-trend`);
    return;
  }
  try {
    const result = (await getWellnessTool.execute(
      { date: current.date },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const days = result.structuredContent.days as Array<{
      ctl: number | null;
      atl: number | null;
      tsb: number | null;
    }>;
    const day = days[0];
    const wellnessCtl = day?.ctl != null ? round1(day.ctl) : null;
    const wellnessAtl = day?.atl != null ? round1(day.atl) : null;
    const wellnessTsb = day?.tsb != null ? round1(day.tsb) : null;
    const matches =
      wellnessCtl === current.ctl &&
      wellnessAtl === current.atl &&
      wellnessTsb === current.tsb;
    if (!matches) {
      fail(
        name,
        `mismatch: fitness-trend ctl=${current.ctl} atl=${current.atl} tsb=${current.tsb} vs wellness ctl=${day?.ctl} atl=${day?.atl} tsb=${day?.tsb}`,
        { athleteData: true },
      );
      return;
    }
    ok(
      name,
      `date=${current.date} ctl=${current.ctl} atl=${current.atl} tsb=${current.tsb} (equal)`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetTrainingLoadWholeBody(): Promise<void> {
  const name = "get-training-load (whole-body)";
  try {
    const result = (await getTrainingLoadTool.execute(
      { days: 28, runOnly: false },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      source: string;
      current: { ctl: number; atl: number; tsb: number } | null;
      totals: { runs: number; distance_km: number; load: number };
    };
    ok(
      name,
      `source=${d.source} ctl=${d.current?.ctl} atl=${d.current?.atl} tsb=${d.current?.tsb} runs=${d.totals.runs} load=${d.totals.load}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetTrainingLoadRunOnly(): Promise<void> {
  const name = "get-training-load (runOnly)";
  try {
    const result = (await getTrainingLoadTool.execute(
      { days: 28, runOnly: true },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      source: string;
      current: { ctl: number; atl: number; tsb: number } | null;
      totals: { runs: number; distance_km: number; load: number };
    };
    ok(
      name,
      `source=${d.source} ctl=${d.current?.ctl} atl=${d.current?.atl} tsb=${d.current?.tsb} runs=${d.totals.runs} load=${d.totals.load}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

/**
 * A past Sunday for the past-window checks (#80): the issue's example, so
 * `days: 84` must read exactly 12 complete weeks with no week in progress.
 */
const PAST_SUNDAY = "2026-04-12";

/**
 * Runs `get-training-load` whole-body on a past window (`newest`) and checks
 * its shape: 84 days, `ends_today` false, at most 12 weeks ending on the week
 * of `newest`, and `current` on or before `newest`. Prints counts only.
 */
async function checkGetTrainingLoadPastWindow(): Promise<void> {
  const name = "get-training-load (past window)";
  try {
    const result = (await getTrainingLoadTool.execute(
      { days: 84, runOnly: false, newest: PAST_SUNDAY },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      period: { days: number; end_date: string; ends_today: boolean };
      current: { date: string } | null;
      weekly_breakdown: Array<{ week_starting: string }>;
      totals: { runs: number };
    };
    const lastWeek = d.weekly_breakdown.at(-1)?.week_starting;
    const problems = [
      d.period.days !== 84 ? `period.days=${d.period.days}` : "",
      d.period.end_date !== PAST_SUNDAY ? "end_date" : "",
      d.period.ends_today ? "ends_today=true" : "",
      d.weekly_breakdown.length > 12
        ? `weeks=${d.weekly_breakdown.length}`
        : "",
      lastWeek !== undefined && lastWeek > PAST_SUNDAY
        ? "week after newest"
        : "",
      d.current && d.current.date > PAST_SUNDAY ? "current after newest" : "",
    ].filter(Boolean);
    if (problems.length > 0) {
      fail(name, `unexpected shape: ${problems.join(", ")}`);
      return;
    }
    ok(
      name,
      `days=${d.period.days} ends_today=${d.period.ends_today} weeks=${d.weekly_breakdown.length} runs=${d.totals.runs} as_of=${d.current?.date ?? null}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

/**
 * Runs `get-fitness-trend` whole-body on a past window (`newest`) with a
 * projection asked for, and checks that none came back: no projection, no
 * taper, `ends_today` false, `as_of` on or before `newest`. Prints counts only.
 */
async function checkGetFitnessTrendPastWindow(): Promise<void> {
  const name = "get-fitness-trend (past window)";
  try {
    const result = (await getFitnessTrendTool.execute(
      {
        days: 90,
        runOnly: false,
        newest: PAST_SUNDAY,
        projectDays: 14,
        targetTsb: 10,
      },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      period: { end_date: string; ends_today: boolean };
      as_of: string | null;
      daily: unknown[];
      projection: unknown[];
      taper: unknown;
      flags: string[];
    };
    const problems = [
      d.period.end_date !== PAST_SUNDAY ? "end_date" : "",
      d.period.ends_today ? "ends_today=true" : "",
      d.projection.length > 0 ? `projection=${d.projection.length}` : "",
      d.taper !== null ? "taper" : "",
      d.as_of !== null && d.as_of > PAST_SUNDAY ? "as_of after newest" : "",
    ].filter(Boolean);
    if (problems.length > 0) {
      fail(name, `unexpected shape: ${problems.join(", ")}`);
      return;
    }
    ok(
      name,
      `ends_today=${d.period.ends_today} as_of=${d.as_of} days=${d.daily.length} projection=${d.projection.length} flags=${d.flags.length}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetRunningDynamics(): Promise<void> {
  const name = "get-running-dynamics";
  try {
    const result = (await getRunningDynamicsTool.execute(
      { id: activityId, includeIntervals: true, fromLap: 1 },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: Record<string, unknown>;
      isError?: boolean;
      content?: Array<{ text?: unknown }>;
    };
    if (result.isError || !result.structuredContent) {
      fail(name, errorSummary(result));
      return;
    }
    const d = result.structuredContent as {
      has_dynamics: boolean;
      averages: {
        stance_time_ms: number | null;
        vertical_oscillation_mm: number | null;
        vertical_ratio_pct: number | null;
        step_length_mm: number | null;
        stride_m: number | null;
        cadence_spm: number | null;
      } | null;
      intervals: unknown[];
    };
    ok(
      name,
      `has_dynamics=${d.has_dynamics} gct_ms=${d.averages?.stance_time_ms} vo_mm=${d.averages?.vertical_oscillation_mm} vr_pct=${d.averages?.vertical_ratio_pct} step_mm=${d.averages?.step_length_mm} stride_m=${d.averages?.stride_m} cadence_spm=${d.averages?.cadence_spm} intervals=${d.intervals.length}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetActivityStreamsRaw(): Promise<void> {
  const name = "get-activity-streams-raw";
  try {
    const result = (await dispatchToolCall("get-activity-streams-raw", {
      activity_id: activityId,
    })) as { content?: Array<{ text?: unknown }>; isError?: boolean };
    if (result.isError) {
      fail(name, errorSummary(result));
      return;
    }
    const data = parseDispatchJson<{
      streams: Record<string, unknown[]>;
      laps: unknown[];
    }>(result);
    if (!data) {
      fail(name, "could not parse response");
      return;
    }
    const streamKeys = Object.keys(data.streams);
    const points = (data.streams.time as number[] | undefined)?.length ?? 0;
    ok(
      name,
      `points=${points} stream_keys=${streamKeys.length} laps=${data.laps.length}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetCadenceTrendData(): Promise<void> {
  const name = "get-cadence-trend-data";
  try {
    const result = (await dispatchToolCall("get-cadence-trend-data", {
      weeks: 6,
    })) as { content?: Array<{ text?: unknown }>; isError?: boolean };
    if (result.isError) {
      fail(name, errorSummary(result));
      return;
    }
    const data = parseDispatchJson<{
      activities: unknown[];
      excludedNoCadence: number;
    }>(result);
    if (!data) {
      fail(name, "could not parse response");
      return;
    }
    ok(
      name,
      `runs=${data.activities.length} excluded_no_cadence=${data.excludedNoCadence}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetRouteMapData(): Promise<void> {
  const name = "get-route-map-data";
  try {
    const result = (await dispatchToolCall("get-route-map-data", {
      activity_id: activityId,
    })) as { content?: Array<{ text?: unknown }>; isError?: boolean };
    if (result.isError) {
      fail(name, errorSummary(result));
      return;
    }
    const data = parseDispatchJson<{
      coordinates: unknown[];
      streams?: Record<string, unknown[]>;
      annotations?: { laps?: unknown[]; waypoints?: unknown[] };
    }>(result);
    if (!data) {
      fail(name, "could not parse response");
      return;
    }
    const streamKeys = data.streams ? Object.keys(data.streams).length : 0;
    ok(
      name,
      `points=${data.coordinates.length} stream_keys=${streamKeys} lap_markers=${data.annotations?.laps?.length ?? 0}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

/**
 * Two distinct recent Run activity ids, for `get-compare-activities-data`
 * (comparing an activity to itself, as the text-tool check above does,
 * would not exercise the two-activity alignment path). Returns null on any
 * failure or fewer than 2 runs found; the caller reports that itself.
 */
async function findTwoRecentRunIds(): Promise<[string, string] | null> {
  try {
    const result = (await listActivitiesTool.execute(
      { type: "Run", limit: 5 },
      apiKey,
      NO_PROGRESS,
    )) as {
      structuredContent?: { activities?: Array<{ id: string }> };
      isError?: boolean;
    };
    const activities = result.structuredContent?.activities ?? [];
    if (activities.length < 2) return null;
    return [activities[0]!.id, activities[1]!.id];
  } catch {
    return null;
  }
}

async function checkGetCompareActivitiesData(): Promise<void> {
  const name = "get-compare-activities-data";
  const ids = await findTwoRecentRunIds();
  if (!ids) {
    fail(name, "fewer than 2 recent runs found to compare");
    return;
  }
  try {
    const result = (await dispatchToolCall("get-compare-activities-data", {
      activity_id_1: ids[0],
      activity_id_2: ids[1],
    })) as { content?: Array<{ text?: unknown }>; isError?: boolean };
    if (result.isError) {
      fail(name, errorSummary(result));
      return;
    }
    const data = parseDispatchJson<{
      differences: { distance_km?: number | null };
      warnings?: string[];
    }>(result);
    if (!data) {
      fail(name, "could not parse response");
      return;
    }
    ok(
      name,
      `distance_km_diff=${data.differences.distance_km} warnings=${data.warnings?.length ?? 0}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

async function checkGetFitnessTrendDataScope(runOnly: boolean): Promise<void> {
  const name = `get-fitness-trend-data (${runOnly ? "runOnly" : "whole-body"})`;
  try {
    const result = (await dispatchToolCall("get-fitness-trend-data", {
      days: 90,
      runOnly,
      projectDays: 14,
      targetTsb: 10,
    })) as { content?: Array<{ text?: unknown }>; isError?: boolean };
    if (result.isError) {
      fail(name, errorSummary(result));
      return;
    }
    const data = parseDispatchJson<{
      series: unknown[];
      source?: string;
      current: { ctl: number; atl: number; tsb: number } | null;
    }>(result);
    if (!data) {
      fail(name, "could not parse response");
      return;
    }
    ok(
      name,
      `source=${data.source} days=${data.series.length} ctl=${data.current?.ctl} atl=${data.current?.atl} tsb=${data.current?.tsb}`,
    );
  } catch (error) {
    fail(name, throwSummary(error));
  }
}

await checkAthleteTimeZone();
await checkListActivities();
await checkListActivitiesSearch();
await checkGetActivity();
await checkGetActivityStreams();
await checkListGear();
await checkGetWellness();
await checkGetActivityLaps();
await checkGetRunningSummary();
await checkGetActivityZones();
await checkCompareActivities();
await checkGetCorridorEfforts();
await checkGetHillAnalysis();
await checkRunHeatmap();
await checkSuggestRunRoute();
await checkGetSplitAnalysis();
await checkGetAerobicAnalysis();
await checkGetIntervalAnalysis();
await checkIntervalTarget();
await checkGetBestEfforts();
await checkGetBestEffortsActivity();
await checkGetRacePrediction();
await checkGetAthleteStats();
await checkGetRunningRecap();
await checkCompareTrainingBlocks();
await checkCheckRacePredictions();
await checkGetRunningBreaks();
await checkGetAthleteZones();
await checkGetPlannedWorkouts();
await checkGetRunConditions();
await checkGetDailyBrief();
const fitnessTrendCurrent = await checkGetFitnessTrendWholeBody();
await checkFitnessTrendMatchesWellness(fitnessTrendCurrent);
await checkGetFitnessTrendRunOnly();
await checkGetTrainingLoadWholeBody();
await checkGetTrainingLoadRunOnly();
await checkGetTrainingLoadPastWindow();
await checkGetFitnessTrendPastWindow();
await checkGetRunningDynamics();
await checkGetActivityStreamsRaw();
await checkGetCadenceTrendData();
await checkGetRouteMapData();
await checkGetCompareActivitiesData();
await checkGetFitnessTrendDataScope(false);
await checkGetFitnessTrendDataScope(true);

if (failures > 0) {
  console.log(`${failures} tool(s) failed.`);
  process.exit(1);
}
console.log("All tools ok.");
