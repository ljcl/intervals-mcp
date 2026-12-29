import fs from "node:fs/promises";
import { createRequire } from "node:module";
import { dominantBucket, paceBasisLabel } from "@intervals-mcp/data";
import {
  type CallToolResult,
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  type InputRequiredResult,
  type ListResourcesResult,
  type ListToolsResult,
  type ReadResourceResult,
  ResourceNotFoundError,
  Server,
  type ToolAnnotations,
  TRACEPARENT_META_KEY,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  type ActivityChartData,
  buildActivityChartData,
  emptyActivityChartData,
} from "./activityChartData";
import { buildChartSplits } from "./activityChartSplits";
import {
  type ActivityZonesData,
  hrZoneMismatchWarning,
  mapIntervalsZones,
} from "./activityZones";
import {
  type ArgShape,
  argShape,
  ignoredArgsText,
  normalizeArgs,
  unknownArgsText,
} from "./argAliases";
import { cadencePaceZones } from "./athleteZones";
import {
  buildCadenceTrendData,
  type CadenceTrendData,
  cadenceTrendLines,
} from "./cadenceTrendData";
import { CALENDAR_UNREAD_NOTE, calendarPlanEndNote } from "./calendarPlan";
import { type CallFailure, type CallScope, runInCallScope } from "./callScope";
import {
  clientExtensionNames,
  clientSupportsFormElicitation,
  clientSupportsMcpApps,
  MCP_APP_MIME_TYPE,
  viewHeader,
} from "./clientCapabilities";
import { getIntervalsApiKey, getTimeZone } from "./config";
import { type PlannedLoad, taperTargetDateError } from "./fitnessTrend";
import {
  type FitnessTrendAppData,
  mapFitnessTrendApp,
} from "./fitnessTrendApp";
import { activityDisplayName, formatSigned } from "./formatters";
import { serverInstructions } from "./instructions";
import { IntervalAnalysisError } from "./intervalAnalysis";
import { averageRepPace } from "./intervalSimilarity";
import {
  getActivity as getIntervalsActivity,
  getSportSettings,
  listActivities as listActivitiesFn,
} from "./intervalsClient";
import {
  type IntervalsStreams,
  IntervalsStreamsUnavailableError,
  type IntervalsStreamType,
  loadIntervalsStreams,
} from "./intervalsStreams";
import {
  NoLatestRunError,
  resolvedArgsOf,
  resolveLatestIds,
  withResolvedArgs,
} from "./latestActivity";
import { loadFitnessTrend } from "./loadFitnessTrend";
import { type WaypointInput } from "./mapAnchors";
import {
  basemapText,
  type RoutePicture,
  renderHeatmapPicture,
  renderRoutePicture,
} from "./mapTiles";
import {
  DEFAULT_CALENDAR_PROJECT_DAYS,
  type LoadSource,
  resolveProjectDays,
} from "./plannedLoads";
import {
  createProgressReporter,
  NO_PROGRESS,
  type ReportProgress,
} from "./progress";
import { completePromptArgument, getPrompt, listPrompts } from "./prompts";
import {
  loadRouteVersion,
  RouteBuildError,
  readActivityTrack,
} from "./routeBuilder";
import { trackClimb } from "./routeCandidates";
import { sliceTrack, trackLength } from "./routeGeometry";
import {
  buildRouteMapData,
  buildStoredRouteMapData,
  buildSuggestionsMapData,
  buildTrackMapData,
  type RouteMapData,
  routeVersionOrNull,
  suggestionsMessageData,
} from "./routeMapData";
import {
  loadRouteSuggestions,
  type RouteSuggestionArgs,
  RouteSuggestionError,
} from "./routeSuggestions";
import { heatmapLines, type LoadedHeatmap, loadRunHeatmap } from "./runHeatmap";
import { SERVER_INFO } from "./serverInfo";
import { readSkillFile, registerSkills } from "./skills";
import { SplitAnalysisError } from "./splitAnalysis";
import { SECTION_COLOUR_NAMES } from "./staticMap";
import {
  ERROR_RESULT_CLASS,
  parseTraceparent,
  type ReadMethod,
  type RequestEra,
  recordSurfaceRead,
  recordToolCall,
  type ToolOutcome,
  type TraceIds,
} from "./telemetry";
import { READ_ONLY } from "./tools/_annotations";
import { type WriteConfirmContext } from "./tools/_confirm";
import {
  noteToolFailure,
  prefixedErrorText,
  toolErrorText,
  toolFailureOf,
} from "./tools/_errors";
import {
  idJsonSchemaOverride,
  intervalsActivityIdInput,
  isActivityIdSchema,
} from "./tools/_ids";
import { kmInput, routeIdInput } from "./tools/_storedRoutes";
import { amendRouteTool } from "./tools/amendRoute";
import { checkRacePredictionsTool } from "./tools/checkRacePredictions";
import {
  type ComparisonResult,
  compareActivitiesTool,
  loadComparison,
} from "./tools/compareActivities";
import { compareTrainingBlocksTool } from "./tools/compareTrainingBlocks";
import {
  exportRouteTool,
  isRouteExportUri,
  readRouteExport,
} from "./tools/exportRoute";
import { getActivityTool } from "./tools/getActivity";
import { getActivityLapsTool } from "./tools/getActivityLaps";
import { getActivityStreamsTool } from "./tools/getActivityStreams";
import { getActivityZonesTool } from "./tools/getActivityZones";
import { getAerobicAnalysisTool } from "./tools/getAerobicAnalysis";
import { getAthleteStatsTool } from "./tools/getAthleteStats";
import { getAthleteZonesTool } from "./tools/getAthleteZones";
import { getBestEffortsTool } from "./tools/getBestEfforts";
import { getCorridorEffortsTool } from "./tools/getCorridorEfforts";
import { getDailyBriefTool } from "./tools/getDailyBrief";
import { getFitnessTrendTool } from "./tools/getFitnessTrend";
import { getHillAnalysisTool } from "./tools/getHillAnalysis";
import {
  analyseIntervals,
  getIntervalAnalysisTool,
} from "./tools/getIntervalAnalysis";
import { getPlannedWorkoutsTool } from "./tools/getPlannedWorkouts";
import { getRacePredictionTool } from "./tools/getRacePrediction";
import { getRunConditionsTool } from "./tools/getRunConditions";
import { getRunningBreaksTool } from "./tools/getRunningBreaks";
import { getRunningDynamicsTool } from "./tools/getRunningDynamics";
import { getRunningRecapTool } from "./tools/getRunningRecap";
import { getRunningSummaryTool } from "./tools/getRunningSummary";
import {
  analyseSplits,
  getSplitAnalysisTool,
  SPLIT_STREAM_TYPES,
} from "./tools/getSplitAnalysis";
import { getTrainingLoadTool } from "./tools/getTrainingLoad";
import {
  getWellnessTool,
  loadWellness,
  resolveWellnessRange,
} from "./tools/getWellness";
import { listActivitiesTool } from "./tools/listActivities";
import { listCorridorsTool } from "./tools/listCorridors";
import { listGearTool } from "./tools/listGear";
import { logActivityTool } from "./tools/logActivity";
import { manageCorridorsTool } from "./tools/manageCorridors";
import {
  RunHeatmapOutputSchema,
  WellnessOutputSchema,
  warnOnSchemaDrift,
} from "./tools/outputs";
import { searchWellnessCommentsTool } from "./tools/searchWellnessComments";
import { stitchRouteTool } from "./tools/stitchRoute";
import {
  NO_ORS_NOTE,
  routeSuggestionEnv,
  suggestRunRouteTool,
  toStructured,
} from "./tools/suggestRunRoute";
import { updateActivityTool } from "./tools/updateActivity";
import { updateGearTool } from "./tools/updateGear";
import { updateWellnessTool } from "./tools/updateWellness";
import {
  buildTrainingLoadData,
  type TrainingLoadAppData,
} from "./trainingLoad";
import { loadTrainingLoadInputs } from "./trainingLoadInputs";
import {
  addDays,
  dateInputSchema,
  resolveWindowEnd,
  todayLocal,
  validateRange,
  type WindowEnd,
} from "./utils/localDate";
import { isPaceActivity } from "./utils/running";
import { buildWellnessTrendData } from "./wellnessTrendApp";

const EMPTY_SCHEMA = { type: "object", properties: {}, required: [] } as const;

/**
 * Build the advertised JSON Schema for a tool's *input*. Uses zod's `io:
 * "input"` projection so schemas that coerce their input (e.g.
 * `intervalsActivityIdInput`, which accepts a digit string or a
 * safe-integer number and normalises to a string) advertise the accepted
 * input shape rather than throwing on the output-side transform. Output
 * schemas keep the default (output) projection.
 *
 * `idJsonSchemaOverride` then narrows every such id to its string form
 * (`^i?\d+$` for intervals.icu activities) so a host cannot generate the
 * lossy number branch for an id above 2^53.
 */
function toInputSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, {
    io: "input",
    override: idJsonSchemaOverride,
  });
}

/**
 * Build the advertised JSON Schema for a tool's *output*: the default
 * (output) projection with every object left open. zod closes each object
 * with `additionalProperties: false`, and a host can hold a tool list from
 * before a deploy and validate the new results against it. A closed object
 * then rejects every field a release adds: 2.7.0's new fields failed every
 * get-running-summary and compare-activities call against cached 2.6.0
 * schemas. `output-schema.lock.json` guards the other half, a required field
 * that goes away or takes a new type (outputSchemaCompat.test.ts).
 */
function toOutputSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, {
    override: ({ jsonSchema }) => {
      if (jsonSchema.additionalProperties === false) {
        delete jsonSchema.additionalProperties;
      }
    },
  });
}

/**
 * Zod schemas for the MCP App tools. Single source of truth: the
 * advertised JSON Schemas in buildToolDefs derive from these, and dispatch
 * validates every call against them, so a host omitting or mistyping an
 * argument gets a structured error instead of `"undefined"`/NaN flowing
 * into intervals.icu request paths.
 */
const cadenceDaysInput = z
  .number()
  .int()
  .min(7)
  .max(728)
  .default(42)
  .describe("Days of history to show (default 42, i.e. 6 weeks; max 728)");

const daysInput = z
  .number()
  .int()
  .positive()
  .max(365)
  .default(84)
  .describe(
    "Number of days of history to analyze (default: 84, i.e. 12 weeks; max: 365)",
  );

const waypointsInput = z
  .array(
    z.object({
      km: z
        .number()
        .nonnegative()
        .describe(
          "Distance from the start of the track, in kilometres, where this waypoint sits.",
        ),
      end_km: z
        .number()
        .nonnegative()
        .optional()
        .describe(
          "For a stretch (a climb from km to end_km): where it ends, in kilometres.",
        ),
      label: z
        .string()
        .min(1)
        .max(120)
        .describe(
          'Short marker label shown on hover/tap, e.g. "Gel 1 (caffeinated)" or "Oxford St climb +55m".',
        ),
      kind: z
        .enum(["fuel", "climb", "water", "custom"])
        .default("custom")
        .describe(
          "Marker style: fuel (nutrition), climb (grade warning), water (drink/aid station), or custom (anything else, the default).",
        ),
    }),
  )
  .max(50)
  .optional()
  .describe(
    "Optional distance-anchored waypoints to pin along the track, e.g. fueling points or climb warnings from a race plan. " +
      "Rendered as a toggleable marker layer on the map and elevation profile. Waypoints beyond the end of the track are dropped with a warning.",
  );

/**
 * Fitness-trend args, shared by the view and data tools. Mirrors the
 * `get-fitness-trend` text tool's inputs, since both surfaces run one solve:
 * a lookback window ending today or on `newest` (the text tool's own field,
 * so the two cannot drift), how far to project, and an optional taper
 * target. The projection defaults to a fortnight here rather than the text
 * tool's zero — the dashed continuation is half of what the chart is for. A
 * past window drops it, as the text tool does.
 */
const fitnessTrendInput = z.object({
  days: z
    .number()
    .int()
    .positive()
    .max(365)
    .default(90)
    .describe(
      "Days to look back (default 90, a useful CTL/ATL/TSB trend window; max 365). " +
        "Whole-body CTL/ATL is read straight from intervals.icu wellness, not " +
        "recomputed locally, so this window does not need extra runway.",
    ),
  runOnly: z
    .boolean()
    .default(false)
    .describe(
      "Compute CTL/ATL/TSB from Run/TrailRun/VirtualRun training load only, " +
        "computed locally (intervals.icu has no per-sport CTL/ATL). Default " +
        "false reads whole-body CTL/ATL directly from intervals.icu wellness.",
    ),
  newest: getFitnessTrendTool.inputSchema.shape.newest,
  projectDays: z
    .number()
    .int()
    .min(0)
    .max(60)
    .optional()
    .describe(
      "Days to project past today, assuming rest or following the intervals.icu calendar plan with calendarPlan (default 14, or with plannedLoads the days out to its latest date, at most 60; the chart shows the taper instead when targetDate is set)",
    ),
  plannedLoads: getFitnessTrendTool.inputSchema.shape.plannedLoads,
  calendarPlan: getFitnessTrendTool.inputSchema.shape.calendarPlan,
  targetDate: dateInputSchema
    .optional()
    .describe(
      "Race or peak date (YYYY-MM-DD) to chart a solved taper toward. Omit for a rest or calendar projection.",
    ),
  targetTsb: z
    .number()
    .min(-40)
    .max(40)
    .default(10)
    .describe(
      "Form (TSB) to arrive at on targetDate (default +10; +5 to +15 is the usual race window)",
    ),
});

/**
 * Training-load args, shared by the view and data tools. Volume/warnings are
 * always run-based; `runOnly` scopes load and current CTL/ATL/TSB the same
 * way `get-training-load`'s input does, and `newest` (the text tool's own
 * field) ends the window on a past date.
 */
const trainingLoadInput = z.object({
  days: daysInput,
  runOnly: z
    .boolean()
    .default(false)
    .describe(
      "Sum load and compute CTL/ATL/TSB from Run/TrailRun/VirtualRun training " +
        "load only, instead of whole-body. Weekly volume/warnings are always run-based.",
    ),
  newest: getTrainingLoadTool.inputSchema.shape.newest,
});

/**
 * The route map's input: an activity id, or a stored route's id with an
 * optional version, a version to compare with, and the version the
 * waypoints' km refer to (they are carried onto the shown one).
 */
function routeMapInput(idText: string) {
  return z
    .object({
      id: intervalsActivityIdInput(idText).optional(),
      route_id: routeIdInput(
        "A stored route (stitch-route, amend-route or suggest-run-route) to map instead of an activity",
      ).optional(),
      version: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("With route_id: the version to show; default the latest"),
      compare_to_version: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(
          "With route_id: another version to draw under it, with the changed part marked",
        ),
      from_km: kmInput("With id: draw only this part of the run").optional(),
      to_km: kmInput("With id: draw only this part of the run").optional(),
      waypoints: waypointsInput,
      waypoints_version: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(
          "With route_id: the version the waypoints' km were read on; they are moved onto the shown version, with a warning for any that may be wrong",
        ),
    })
    .refine(
      (args) => (args.id === undefined) !== (args.route_id === undefined),
      {
        message:
          "Pass id (an activity) or route_id (a stored route), not both.",
      },
    );
}

/** Days a wellness chart covers when the call names no oldest. */
const WELLNESS_TREND_DEFAULT_DAYS = 30;

/**
 * Wellness-trend args, shared by the view and data tools: get-wellness's own
 * range fields, so the view's twin reads the same days. Only oldest's default
 * differs, since one day charts nothing.
 */
const wellnessTrendInput = z.object({
  oldest: getWellnessTool.inputSchema.shape.oldest.describe(
    `Inclusive lower bound (YYYY-MM-DD). Defaults to ${WELLNESS_TREND_DEFAULT_DAYS - 1} days before newest. A range can span 366 days; past 90 days the chart shows weekly averages.`,
  ),
  newest: getWellnessTool.inputSchema.shape.newest,
});

/** The first year of a heatmap that names no oldest, and the longest range. */
const HEATMAP_DEFAULT_DAYS = 365;
const HEATMAP_MAX_DAYS = 3660;

const runHeatmapInput = z.object({
  oldest: dateInputSchema
    .optional()
    .describe(
      "First day (YYYY-MM-DD). Defaults to 12 months ending on newest. A range can span 10 years.",
    ),
  newest: dateInputSchema
    .optional()
    .describe("Last day (YYYY-MM-DD). Defaults to today."),
  activityType: z
    .enum(["Run", "TrailRun"])
    .optional()
    .describe("Only this run type. Default every outdoor run."),
});

const APP_TOOL_INPUT_SCHEMAS: Record<string, z.ZodType> = {
  "view-activity-chart": z.object({
    id: intervalsActivityIdInput("The intervals.icu activity id to visualize."),
    view: z
      .enum(["streams", "splits", "reps"])
      .optional()
      .describe(
        "What a run's chart opens on: streams (default) the overlays, splits one bar per km, reps the reps of an interval session beside earlier sessions like it. A view the activity does not have opens on streams.",
      ),
  }),
  "get-activity-streams-raw": z.object({
    id: intervalsActivityIdInput("The intervals.icu activity id."),
  }),
  "get-activity-reps-data": z.object({
    id: intervalsActivityIdInput("The intervals.icu activity id."),
    findSimilar: z
      .boolean()
      .default(false)
      .describe("Also find earlier sessions with the same reps (slower)."),
  }),
  "view-cadence-trends": z.object({ days: cadenceDaysInput }),
  "get-cadence-trend-data": z.object({ days: cadenceDaysInput }),
  "view-route-map": routeMapInput(
    "The intervals.icu activity id to map; or pass route_id instead.",
  ),
  "get-route-map-data": routeMapInput(
    "The intervals.icu activity id; or route_id.",
  ),
  "view-route-suggestions": suggestRunRouteTool.inputSchema.omit({
    days: true,
  }),
  "get-route-suggestions-data": suggestRunRouteTool.inputSchema.omit({
    days: true,
  }),
  "view-run-heatmap": runHeatmapInput,
  "get-run-heatmap-data": runHeatmapInput,
  "view-training-load": trainingLoadInput,
  "get-training-load-data": trainingLoadInput,
  "view-fitness-trend": fitnessTrendInput,
  "get-fitness-trend-data": fitnessTrendInput,
  "view-activity-zones": z.object({
    id: intervalsActivityIdInput("The intervals.icu activity id."),
  }),
  "get-activity-zones-data": z.object({
    id: intervalsActivityIdInput("The intervals.icu activity id."),
  }),
  "view-compare-activities": z.object({
    activityId1: intervalsActivityIdInput(
      "First activity ID (baseline/older activity).",
    ),
    activityId2: intervalsActivityIdInput(
      "Second activity ID (comparison/newer activity).",
    ),
  }),
  "get-compare-activities-data": z.object({
    activityId1: intervalsActivityIdInput("First activity ID (baseline)."),
    activityId2: intervalsActivityIdInput("Second activity ID (comparison)."),
  }),
  "view-wellness": wellnessTrendInput,
  "get-wellness-trend-data": wellnessTrendInput,
};

/**
 * Allowlist the OpenFreeMap tile origin so the route-map app can fetch
 * basemap tiles through the host's sandbox CSP. Tiles, styles, glyphs, and
 * sprites are all served from this one origin.
 * MapLibre loads everything via fetch (connect-src); the origin is mirrored
 * into resourceDomains in case a host routes images through img-src instead.
 * Declared once on the APP_RESOURCES entry; `appResourceMeta` emits it on
 * BOTH the resource descriptor and the ReadResource content — hosts may read
 * either.
 */
const ROUTE_MAP_CSP = {
  connectDomains: ["https://tiles.openfreemap.org"],
  resourceDomains: ["https://tiles.openfreemap.org"],
} as const;

interface AppResource {
  uri: string;
  /** Human-readable resource name shown by hosts. */
  name: string;
  /** Display title; the same as the view tool that opens the app. */
  title: string;
  /** Bundled single-file HTML, resolved at startup. */
  htmlPath: string;
  /**
   * Which view of a package that has more than one this resource opens, as
   * `data-view` on the page's html element. For a view whose arguments cannot
   * tell it apart: the app sees only the arguments, not the tool's name.
   */
  view?: string;
  /** Extra `_meta.ui` fields beyond the shared prefersBorder (e.g. csp). */
  ui?: Record<string, unknown>;
}

const appHtmlRequire = createRequire(import.meta.url);

/**
 * Every MCP App resource this server serves. ListResources and ReadResource
 * are derived from this table, so adding an app means one entry here (plus
 * the Dockerfile runner-stage COPY line). HTML paths resolve once at startup
 * via each package's `./app.html` export — works in dev (workspace symlink)
 * and in the Docker runner (the bundle resolves through the same symlinks,
 * copied in with each app's manifest and built dist/).
 */
const APP_RESOURCES: AppResource[] = [
  {
    uri: "ui://activity-chart/app.html",
    name: "Activity Chart",
    title: "Activity chart",
    htmlPath: appHtmlRequire.resolve("@intervals-mcp/activity-chart/app.html"),
  },
  {
    uri: "ui://cadence-trends/app.html",
    name: "Cadence Trends",
    title: "Cadence trends chart",
    htmlPath: appHtmlRequire.resolve("@intervals-mcp/cadence-trends/app.html"),
  },
  {
    uri: "ui://route-map/app.html",
    name: "Route Map",
    title: "Route map",
    htmlPath: appHtmlRequire.resolve("@intervals-mcp/route-map/app.html"),
    ui: { csp: ROUTE_MAP_CSP },
  },
  {
    uri: "ui://route-map/heatmap.html",
    name: "Run Heatmap",
    title: "Run heatmap",
    htmlPath: appHtmlRequire.resolve("@intervals-mcp/route-map/app.html"),
    view: "heatmap",
    ui: { csp: ROUTE_MAP_CSP },
  },
  {
    uri: "ui://training-load/app.html",
    name: "Training Load",
    title: "Training load chart",
    htmlPath: appHtmlRequire.resolve("@intervals-mcp/training-load/app.html"),
  },
  {
    uri: "ui://compare-activities/app.html",
    name: "Compare Activities",
    title: "Activity comparison chart",
    htmlPath: appHtmlRequire.resolve(
      "@intervals-mcp/compare-activities/app.html",
    ),
  },
  {
    uri: "ui://activity-zones/app.html",
    name: "Activity Zones",
    title: "Time-in-zone chart",
    htmlPath: appHtmlRequire.resolve("@intervals-mcp/activity-zones/app.html"),
  },
  {
    uri: "ui://fitness-trend/app.html",
    name: "Fitness Trend",
    title: "Fitness trend chart",
    htmlPath: appHtmlRequire.resolve("@intervals-mcp/fitness-trend/app.html"),
  },
  {
    uri: "ui://wellness-trend/app.html",
    name: "Wellness Trend",
    title: "Wellness trend chart",
    htmlPath: appHtmlRequire.resolve("@intervals-mcp/wellness-trend/app.html"),
  },
];

/**
 * The `_meta` every app resource carries: the apps own their card chrome
 * (`prefersBorder: false`, see the mobile conventions) plus any per-app
 * extras from the table. One builder for the descriptor and the content
 * response, so the two can never drift.
 */
function appResourceMeta(resource: AppResource): Record<string, unknown> {
  return { ui: { prefersBorder: false, ...resource.ui } };
}

/**
 * Marks a view tool for the host's own list of apps, which Claude shows on its
 * Artifacts page: the athlete opens the card there, with no question (#628).
 * The athlete gives no arguments, so every input must be optional. `_meta` is
 * inside tool-surface.lock.json.
 */
const GLOBAL_ENTRY_POINT = {
  "openai/ui": { entrypoints: [{ type: "global" }] },
};

interface ToolDef {
  name: string;
  /**
   * Display name for hosts that show one instead of the tool id. Like the
   * description, it is outside tool-surface.lock.json, so rewording it does
   * not drop any grant. Never set `annotations.title`: that is inside it.
   */
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations?: ToolAnnotations;
  _meta?: Record<string, unknown>;
}

/**
 * Every tool implementation, all intervals.icu-backed (via
 * intervalsClient.ts). This file's Phase 4 app data handlers
 * (activity-chart, cadence-trends, route-map) are intervals.icu-backed too;
 * the retired Strava client has been deleted.
 */
const TOOLS = [
  getAthleteStatsTool,
  getRunningRecapTool,
  getRunningBreaksTool,
  compareTrainingBlocksTool,
  checkRacePredictionsTool,
  updateActivityTool,
  getActivityZonesTool,
  getActivityLapsTool,
  getRunningSummaryTool,
  getRunningDynamicsTool,
  getAerobicAnalysisTool,
  getHillAnalysisTool,
  getSplitAnalysisTool,
  getIntervalAnalysisTool,
  getTrainingLoadTool,
  getFitnessTrendTool,
  compareActivitiesTool,
  getBestEffortsTool,
  getRacePredictionTool,
  getPlannedWorkoutsTool,
  getRunConditionsTool,
  getDailyBriefTool,
  suggestRunRouteTool,
  stitchRouteTool,
  listCorridorsTool,
  getCorridorEffortsTool,
  manageCorridorsTool,
  amendRouteTool,
  exportRouteTool,
  listActivitiesTool,
  getActivityTool,
  getActivityStreamsTool,
  listGearTool,
  getWellnessTool,
  searchWellnessCommentsTool,
  getAthleteZonesTool,
  updateWellnessTool,
  updateGearTool,
  logActivityTool,
] as const;

/** Converts every tool implementation to the low-level TOOL_DEFS array. */
function buildToolDefs(): ToolDef[] {
  const defs: ToolDef[] = TOOLS.map((tool) => {
    const t = tool as {
      name: string;
      title: string;
      description: string;
      inputSchema?: z.ZodType;
      outputSchema?: z.ZodType;
      annotations?: ToolAnnotations;
    };
    const def: ToolDef = {
      name: t.name,
      title: t.title,
      // The tool files keep descriptions in template literals that open and
      // close on a newline; the host should get the text alone.
      description: t.description.trim(),
      inputSchema: t.inputSchema ? toInputSchema(t.inputSchema) : EMPTY_SCHEMA,
    };
    if (t.annotations) def.annotations = t.annotations;
    if (t.outputSchema) def.outputSchema = toOutputSchema(t.outputSchema);
    return def;
  });

  // Add MCP App tools
  defs.push({
    name: "view-activity-chart",
    title: "Activity chart",
    description:
      "Open an interactive chart of one activity with selectable heart rate, power, pace, altitude, cadence, and grade overlays. " +
      'For a run it also has km splits as bars, and for an interval session its reps: set view to open there ("show me my splits"). ' +
      "Prefer this over a text summary when the user wants to see or explore how metrics change over the course of an activity. Takes the activity id.",
    inputSchema: toInputSchema(APP_TOOL_INPUT_SCHEMAS["view-activity-chart"]!),
    annotations: READ_ONLY,
    _meta: {
      ui: { resourceUri: "ui://activity-chart/app.html" },
    },
  });

  defs.push({
    name: "get-activity-streams-raw",
    title: "Activity chart data",
    description:
      "Internal data feed for the activity chart UI: returns per-sample arrays (time, distance, heartrate, watts, velocity_smooth, altitude, cadence, grade_smooth, and running dynamics stance_time/vertical_oscillation/vertical_ratio/step_length), downsampled to about 1,000 points, plus interval bands (type, label, start/end index) as JSON for one activity. " +
      "The view-activity-chart app calls this; not intended for direct model use.",
    inputSchema: toInputSchema(
      APP_TOOL_INPUT_SCHEMAS["get-activity-streams-raw"]!,
    ),
    annotations: READ_ONLY,
    _meta: {
      ui: {
        resourceUri: "ui://activity-chart/app.html",
        visibility: ["app"],
      },
    },
  });

  defs.push({
    name: "get-activity-reps-data",
    title: "Activity chart reps",
    description:
      "Internal data feed for the Reps view of the activity chart UI: get-interval-analysis's structured result as JSON, plus the reps' average pace. " +
      "The view-activity-chart app calls this; not intended for direct model use.",
    inputSchema: toInputSchema(
      APP_TOOL_INPUT_SCHEMAS["get-activity-reps-data"]!,
    ),
    annotations: READ_ONLY,
    _meta: {
      ui: {
        resourceUri: "ui://activity-chart/app.html",
        visibility: ["app"],
      },
    },
  });

  defs.push({
    name: "view-cadence-trends",
    title: "Cadence trends chart",
    description:
      "Open an interactive cadence dashboard across recent runs: trend timeline, cadence-versus-pace scatter, pace-zone breakdown, and per-run overlay comparison. " +
      "Prefer this over text when the user wants to explore cadence patterns over time. Takes a number of days of history.",
    inputSchema: toInputSchema(APP_TOOL_INPUT_SCHEMAS["view-cadence-trends"]!),
    annotations: READ_ONLY,
    _meta: {
      ui: { resourceUri: "ui://cadence-trends/app.html" },
    },
  });

  defs.push({
    name: "get-cadence-trend-data",
    title: "Cadence trends chart data",
    description:
      "Internal data feed for the cadence-trends UI: returns per-run summary cadence and pace for recent running activities as JSON. " +
      "The view-cadence-trends app calls this; not intended for direct model use.",
    inputSchema: toInputSchema(
      APP_TOOL_INPUT_SCHEMAS["get-cadence-trend-data"]!,
    ),
    annotations: READ_ONLY,
    _meta: {
      ui: {
        resourceUri: "ui://cadence-trends/app.html",
        visibility: ["app"],
      },
    },
  });

  defs.push({
    name: "view-route-map",
    title: "Route map",
    description:
      "Open an interactive map of one activity's GPS track, or of a stored route (route_id from stitch-route, amend-route or suggest-run-route), fit to bounds with start and finish markers and a distance/elevation summary. " +
      "Prefer this over a text summary when the user wants to see where an activity went or what a route looks like. " +
      "A stored route shows as one line with a colour per section, km markers and its via points; the latest version can be edited on the map (each edit calls amend-route). compare_to_version draws another version under it with the changed part marked. " +
      "Optionally pin distance-anchored waypoints (fueling points, climb warnings, …) along the track via the waypoints array; with waypoints_version their km are moved onto the shown version, with a warning for any that may be wrong. " +
      "A client that does not report MCP Apps support gets a picture of the map; export-route gives the geometry as GPX or GeoJSON.",
    inputSchema: toInputSchema(APP_TOOL_INPUT_SCHEMAS["view-route-map"]!),
    annotations: READ_ONLY,
    _meta: {
      ui: { resourceUri: "ui://route-map/app.html" },
    },
  });

  defs.push({
    name: "get-route-map-data",
    title: "Route map data",
    description:
      "Internal data feed for the route-map UI: returns [lat, lng] coordinates from the activity's recorded GPS track plus start/end points, distance, elevation gain, and (for activities with GPS streams) index-aligned metric streams (time, distance, altitude, heartrate, watts, velocity_smooth, grade_smooth) " +
      "and annotation anchors (WORK-interval end markers, caller-supplied distance-anchored waypoints) for one activity as JSON; for a route_id, a stored route's version with its sections, via points, km markers and an optional compared version. " +
      "The view-route-map app calls this; not intended for direct model use.",
    inputSchema: toInputSchema(APP_TOOL_INPUT_SCHEMAS["get-route-map-data"]!),
    annotations: READ_ONLY,
    _meta: {
      ui: {
        resourceUri: "ui://route-map/app.html",
        visibility: ["app"],
      },
    },
  });

  defs.push({
    name: "view-route-suggestions",
    title: "Route suggestions map",
    description:
      "Open a map of where to run a planned run: the athlete's own past runs from that start and new routes, with a picker, an elevation strip and any hill for repeats marked. " +
      "Takes the same arguments as suggest-run-route (one run; via is a list of places in the order the run passes them), and its result carries that tool's text, so no second call is needed.",
    inputSchema: toInputSchema(
      APP_TOOL_INPUT_SCHEMAS["view-route-suggestions"]!,
    ),
    annotations: READ_ONLY,
    _meta: { ui: { resourceUri: "ui://route-map/app.html" } },
  });

  defs.push({
    name: "get-route-suggestions-data",
    title: "Route suggestions map data",
    description:
      "Internal data feed for the route-map UI's suggestion mode: one planned run's candidate routes as route-map payloads (coordinates, distance and altitude streams, hill and via markers) as JSON. " +
      "The view-route-suggestions app calls this; not intended for direct model use.",
    inputSchema: toInputSchema(
      APP_TOOL_INPUT_SCHEMAS["get-route-suggestions-data"]!,
    ),
    annotations: READ_ONLY,
    _meta: {
      ui: { resourceUri: "ui://route-map/app.html", visibility: ["app"] },
    },
  });

  defs.push({
    name: "view-run-heatmap",
    title: "Run heatmap",
    description:
      "Open a map of everywhere the athlete has run in a date range, the last 12 months by default: every line they ran, coloured and widened by how many runs used it (see the legend), with saved corridors marked. " +
      'Use it for "where have I run this year?", "show all my runs on one map", "which streets do I run most?" or to spot a line worth saving as a corridor. ' +
      "The result gives the number of runs, the kilometres of different lines and the most-run places, so no second call is needed; it has no list of streets never run. " +
      "For one run or one stored route use view-route-map, for times over one stretch get-corridor-efforts, and for stretches to save list-corridors. " +
      "A run counts once on a line however often it laps it. Treadmill and other runs without GPS are left out and counted. " +
      "Without a track history on the server (TRACK_INDEX) only the newest 40 runs are drawn: not_drawn and warnings then say what is missing, so tell the athlete. " +
      "A client that does not report MCP Apps support gets a picture of the most-run area.",
    inputSchema: toInputSchema(runHeatmapInput),
    outputSchema: toOutputSchema(RunHeatmapOutputSchema),
    annotations: READ_ONLY,
    _meta: { ui: { resourceUri: "ui://route-map/heatmap.html" } },
  });

  defs.push({
    name: "get-run-heatmap-data",
    title: "Run heatmap data",
    description:
      "Internal data feed for the run heatmap UI: the lines the athlete's runs share, each with its number of runs and latest run, as packed whole numbers, plus the saved corridors, the opening area and the most-run places as JSON. " +
      "The view-run-heatmap app calls this; not intended for direct model use.",
    inputSchema: toInputSchema(runHeatmapInput),
    annotations: READ_ONLY,
    _meta: {
      ui: { resourceUri: "ui://route-map/heatmap.html", visibility: ["app"] },
    },
  });

  defs.push({
    name: "view-training-load",
    title: "Training load chart",
    description:
      "Open an interactive training-load chart: weekly running volume bars with a rolling trend line, and volume-spike weeks (over 1.5 times the average of the 4 weeks before) highlighted with their reason on hover. " +
      "Prefer this over text when the user wants to see how their training volume is trending. Takes a number of days of history, and newest to end the chart on a past date.",
    inputSchema: toInputSchema(APP_TOOL_INPUT_SCHEMAS["view-training-load"]!),
    annotations: READ_ONLY,
    _meta: {
      ui: { resourceUri: "ui://training-load/app.html" },
      ...GLOBAL_ENTRY_POINT,
    },
  });

  defs.push({
    name: "get-training-load-data",
    title: "Training load chart data",
    description:
      "Internal data feed for the training-load UI: returns per-week running volume (distance, runs, time, elevation), a rolling trend value, and volume-spike warning flags with reasons as JSON. " +
      "The view-training-load app calls this; not intended for direct model use.",
    inputSchema: toInputSchema(
      APP_TOOL_INPUT_SCHEMAS["get-training-load-data"]!,
    ),
    annotations: READ_ONLY,
    _meta: {
      ui: {
        resourceUri: "ui://training-load/app.html",
        visibility: ["app"],
      },
    },
  });

  defs.push({
    name: "view-fitness-trend",
    title: "Fitness trend chart",
    description:
      "Open an interactive fitness/fatigue/form chart (the performance-management chart): fitness (CTL) and fatigue (ATL) over the lookback window with form (TSB) on its own axis, deep-fatigue, freshness, and steep-ramp periods shaded, and a dashed continuation past today. " +
      "Pass targetDate to chart a solved taper landing on targetTsb on that day, week by week; omit it for a projection past today: rest, intervals.icu's planned workouts with calendarPlan: true, your own plannedLoads, or the calendar and then plannedLoads. " +
      "Pass newest to chart a past block instead; it has no projection or taper. " +
      "Prefer this over the text-only get-fitness-trend when the user wants to see whether they are peaking or digging a hole.",
    inputSchema: toInputSchema(APP_TOOL_INPUT_SCHEMAS["view-fitness-trend"]!),
    annotations: READ_ONLY,
    _meta: {
      ui: { resourceUri: "ui://fitness-trend/app.html" },
      ...GLOBAL_ENTRY_POINT,
    },
  });

  defs.push({
    name: "get-fitness-trend-data",
    title: "Fitness trend chart data",
    description:
      "Internal data feed for the fitness-trend UI: returns the per-day CTL/ATL/TSB series, the forward projection, any solved taper plan (weekly loads and the days they produce), and the dated deep-fatigue / freshness / steep-ramp bands as JSON. " +
      "The view-fitness-trend app calls this; not intended for direct model use.",
    inputSchema: toInputSchema(
      APP_TOOL_INPUT_SCHEMAS["get-fitness-trend-data"]!,
    ),
    annotations: READ_ONLY,
    _meta: {
      ui: {
        resourceUri: "ui://fitness-trend/app.html",
        visibility: ["app"],
      },
    },
  });

  defs.push({
    name: "view-activity-zones",
    title: "Time-in-zone chart",
    description:
      "Open an interactive time-in-zone chart for one activity: bars for the time spent in each heart rate zone and, for a run, each pace zone (grade-adjusted when the athlete's setting says so), with percentages and an easy/moderate/hard split. " +
      "Prefer this over the text-only get-activity-zones when the user wants to see how a workout's effort was distributed. Takes the activity id.",
    inputSchema: toInputSchema(APP_TOOL_INPUT_SCHEMAS["view-activity-zones"]!),
    annotations: READ_ONLY,
    _meta: {
      ui: { resourceUri: "ui://activity-zones/app.html" },
    },
  });

  defs.push({
    name: "get-activity-zones-data",
    title: "Time-in-zone chart data",
    description:
      "Internal data feed for the activity-zones UI: returns per-zone time distributions (bucket bounds, seconds, percentages) for the activity's heart rate and pace zones as JSON. " +
      "The view-activity-zones app calls this; not intended for direct model use.",
    inputSchema: toInputSchema(
      APP_TOOL_INPUT_SCHEMAS["get-activity-zones-data"]!,
    ),
    annotations: READ_ONLY,
    _meta: {
      ui: {
        resourceUri: "ui://activity-zones/app.html",
        visibility: ["app"],
      },
    },
  });

  defs.push({
    name: "view-compare-activities",
    title: "Activity comparison chart",
    description:
      "Open an interactive side-by-side overlay of two activities: their pace, heart rate, power, cadence, or altitude streams aligned on a shared distance or time axis, with an aggregate delta summary. " +
      "Prefer this over the text-only compare-activities when the user wants to see WHERE in the activities the difference happened. Takes both activity ids.",
    inputSchema: toInputSchema(
      APP_TOOL_INPUT_SCHEMAS["view-compare-activities"]!,
    ),
    annotations: READ_ONLY,
    _meta: {
      ui: { resourceUri: "ui://compare-activities/app.html" },
    },
  });

  defs.push({
    name: "get-compare-activities-data",
    title: "Activity comparison chart data",
    description:
      "Internal data feed for the compare-activities UI: returns the aggregate comparison (per-activity summaries, activity2−activity1 differences, efficiency analysis) as JSON. " +
      "The view-compare-activities app calls this alongside get-activity-streams-raw; not intended for direct model use.",
    inputSchema: toInputSchema(
      APP_TOOL_INPUT_SCHEMAS["get-compare-activities-data"]!,
    ),
    annotations: READ_ONLY,
    _meta: {
      ui: {
        resourceUri: "ui://compare-activities/app.html",
        visibility: ["app"],
      },
    },
  });

  defs.push({
    name: "view-wellness",
    title: "Wellness trend chart",
    description:
      "Open an interactive wellness trend chart: HRV, resting heart rate and sleep on a shared date axis, one panel each, with a gap on any day that has no record and the athlete's usual range shaded. " +
      "Past 90 days it charts weekly averages (Monday start), as get-wellness does. Takes oldest and newest; the default is the last 30 days. " +
      "Its result carries get-wellness's text and structured data for the same range. " +
      "Prefer this over the text-only get-wellness when the user wants to see how HRV, resting heart rate or sleep is trending.",
    inputSchema: toInputSchema(APP_TOOL_INPUT_SCHEMAS["view-wellness"]!),
    outputSchema: toOutputSchema(WellnessOutputSchema),
    annotations: READ_ONLY,
    _meta: {
      ui: { resourceUri: "ui://wellness-trend/app.html" },
      ...GLOBAL_ENTRY_POINT,
    },
  });

  defs.push({
    name: "get-wellness-trend-data",
    title: "Wellness trend chart data",
    description:
      "Internal data feed for the wellness-trend UI: returns HRV (one measure, rMSSD or SDNN), resting heart rate and sleep for every day of the range, or every week past 90 days, with nulls where nothing was recorded, as JSON. " +
      "The view-wellness app calls this; not intended for direct model use.",
    inputSchema: toInputSchema(
      APP_TOOL_INPUT_SCHEMAS["get-wellness-trend-data"]!,
    ),
    annotations: READ_ONLY,
    _meta: {
      ui: {
        resourceUri: "ui://wellness-trend/app.html",
        visibility: ["app"],
      },
    },
  });

  return defs;
}

export const TOOL_DEFS = buildToolDefs();

/**
 * Every tool not annotated read-only: the tools that change data. A 2025-era
 * request neither lists nor runs them (see {@link DispatchOptions.readOnly}).
 */
const WRITE_TOOLS = new Set(
  TOOL_DEFS.filter((def) => def.annotations?.readOnlyHint !== true).map(
    (def) => def.name,
  ),
);

/** What a 2025-era `tools/list` gets: {@link TOOL_DEFS} without the writes. */
const READ_ONLY_TOOL_DEFS = TOOL_DEFS.filter(
  (def) => !WRITE_TOOLS.has(def.name),
);

/**
 * What the request's client told the server about itself, handed to every
 * handler as its fourth argument. The view-* handlers read
 * `clientRendersApps`, to decide whether to claim a rendered chart or give
 * the text twin's text (#77). The write tools read the rest
 * ({@link WriteConfirmContext}), to confirm a replace that drops text
 * through the host (#417).
 */
export interface ToolCallContext extends WriteConfirmContext {
  /** The client advertised MCP Apps, so a view-* tool's chart is on screen. */
  clientRendersApps: boolean;
}

/**
 * Tool name → the advertised input shape, for the dispatcher's alias fix-up
 * and unknown-key message (#78). Read from TOOL_DEFS so it matches exactly
 * what a host was shown.
 */
const TOOL_ARG_SHAPES = new Map<string, ArgShape>(
  TOOL_DEFS.map((def) => [def.name, argShape(def.inputSchema)]),
);

/**
 * Map of tool name to execute function, across every tool.
 *
 * The third argument is the call's progress reporter. It is always
 * supplied — {@link NO_PROGRESS} when the caller asked for none — so a handler
 * that reports progress needs no capability check, and one that does not can
 * keep its two-argument signature. The fourth is the call's
 * {@link ToolCallContext}, likewise always supplied.
 */
const TOOL_EXECUTORS = new Map<
  string,
  (
    args: Record<string, unknown>,
    token: string,
    progress: ReportProgress,
    context: ToolCallContext,
  ) => Promise<{
    content: Array<{ type: string; text: string }>;
    structuredContent?: unknown;
    isError?: boolean;
    attachments?: ToolAttachment[];
    inputRequired?: InputRequiredResult;
  }>
>();

for (const tool of TOOLS) {
  TOOL_EXECUTORS.set(
    tool.name,
    tool.execute as (
      args: Record<string, unknown>,
      token: string,
      progress: ReportProgress,
    ) => Promise<{
      content: Array<{ type: string; text: string }>;
      isError?: boolean;
    }>,
  );
}

/** Tool name → zod input schema, enforced at dispatch time. */
const TOOL_INPUT_SCHEMAS = new Map<string, z.ZodType>();
for (const tool of TOOLS) {
  const schema = (tool as { inputSchema?: z.ZodType }).inputSchema;
  if (schema) TOOL_INPUT_SCHEMAS.set(tool.name, schema);
}
for (const [name, schema] of Object.entries(APP_TOOL_INPUT_SCHEMAS)) {
  TOOL_INPUT_SCHEMAS.set(name, schema);
}

/**
 * True when `field`, under any optional/default wrappers, is an activity id
 * that accepts `"latest"` (so update-activity's `allowLatest: false` id is
 * left out).
 */
function isLatestCapableIdField(field: z.core.$ZodType): boolean {
  let inner = field;
  while (!isActivityIdSchema(inner)) {
    const unwrap = (inner as { unwrap?: () => z.core.$ZodType }).unwrap;
    if (typeof unwrap !== "function") return false;
    inner = unwrap.call(inner);
  }
  return z.safeParse(inner, "latest").success;
}

/**
 * Tool name to the input keys built by intervalsActivityIdInput that accept
 * `"latest"`, read from the zod object's shape (unwrapping optional/default),
 * so resolution never relies on a list of key names. A schema with no
 * `.shape` would be skipped; none of the current ones lacks it.
 */
const TOOL_ID_KEYS = new Map<string, string[]>();
for (const [name, schema] of TOOL_INPUT_SCHEMAS) {
  const shape = (schema as { shape?: Record<string, z.core.$ZodType> }).shape;
  if (!shape) continue;
  const keys = Object.entries(shape)
    .filter(([, field]) => isLatestCapableIdField(field))
    .map(([key]) => key);
  if (keys.length > 0) TOOL_ID_KEYS.set(name, keys);
}

/** How a view-* result names its chart and the text tool behind it (#77). */
interface ViewText {
  /** The chart, as the result names it ("training load chart"). */
  kind: string;
  /**
   * The call the text names when `lines` are only a summary of the chart's
   * data: the view has no twin, or its twin failed. Omit it when `lines`
   * carry the data themselves.
   */
  footer?: string;
  /**
   * The text tool that gives the chart's numbers for the view's own
   * arguments, when one does.
   */
  twin?: string;
  /**
   * Keep `lines` ahead of the twin's text: the view has data its twin does
   * not (the route map's waypoints, ahead of get-hill-analysis' climbs).
   */
  keepLines?: boolean;
  /**
   * The view has no data of its own (route suggestions), so a failed twin's
   * error result is the view's result, with its reason.
   */
  failsWithTwin?: boolean;
  /**
   * The twin's structuredContent is the view's too: the view publishes the
   * twin's outputSchema.
   */
  structured?: boolean;
}

/**
 * The result of a view-* tool, the same for every host but its first line
 * (`viewHeader`): the chart's data always follows, so the model has the
 * numbers in the same call whether or not the athlete sees the chart. The
 * data is the text twin's own text, run here with the view's arguments,
 * because the twin is the numbers' one home. With no twin, or when the twin
 * fails, it is `buildLines()`, and `footer` names the text tool to call for
 * more. The twin runs first so a view whose twin answers never loads its
 * data a second time just to throw its own lines away.
 */
async function viewResult(
  buildLines: () => Promise<string[]>,
  view: ViewText,
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
  context: ToolCallContext,
): Promise<ToolCallResult> {
  const header = (then: string) =>
    viewHeader(view.kind, context.clientRendersApps, then);
  if (view.twin) {
    const twin = await viewTwinCall(view.twin, args, token, progress, context);
    if (twin?.isError && view.failsWithTwin) return twin;
    if (twin && !twin.isError) {
      const twinText = twin.content.map((block) => block.text).join("\n");
      const text = view.keepLines
        ? [
            header(`Its data follows, then the text of ${view.twin}.`),
            "",
            ...(await buildLines()),
            "",
            twinText,
          ]
        : [header(`The same data from ${view.twin} follows.`), "", twinText];
      return {
        content: [{ type: "text", text: text.join("\n") }],
        ...(view.structured && { structuredContent: twin.structuredContent }),
      };
    }
  }
  const text = [header("Its data follows."), "", ...(await buildLines())];
  if (view.footer) text.push("", `For detail, call ${view.footer}.`);
  return { content: [{ type: "text", text: text.join("\n") }] };
}

/**
 * The result of tool `name`, run through its own input schema, or null when
 * its arguments do not parse. Its `isError` is not the view's unless
 * `failsWithTwin`: the view already has its data and falls back to naming
 * the tool. The dispatcher reads a noted failure only for an `isError`
 * result, so the log line stays `ok`.
 */
async function viewTwinCall(
  name: string,
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
  context: ToolCallContext,
): Promise<ToolCallResult | null> {
  const execute = TOOL_EXECUTORS.get(name);
  const parsed = TOOL_INPUT_SCHEMAS.get(name)?.safeParse(args);
  if (!execute || !parsed?.success) return null;
  return execute(
    parsed.data as Record<string, unknown>,
    token,
    progress,
    context,
  );
}

/** Stream types the activity-chart app can plot, including running dynamics. */
const CHART_STREAM_TYPES: IntervalsStreamType[] = [
  "time",
  "distance",
  "heartrate",
  "watts",
  "velocity_smooth",
  "altitude",
  "cadence",
  "grade_smooth",
  "stance_time",
  "vertical_oscillation",
  "vertical_ratio",
  "step_length",
];

async function handleViewActivityChart(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
  context: ToolCallContext,
): Promise<ToolCallResult> {
  const activityId = String(args.id);
  const activity = await getIntervalsActivity(token, activityId);
  const lines = [
    `Activity: ${activityDisplayName(activity)}`,
    `Type: ${activity.type ?? "Workout"}`,
    `Distance: ${((activity.distance ?? 0) / 1000).toFixed(2)} km`,
    `Moving Time: ${Math.floor((activity.moving_time ?? 0) / 60)}min`,
  ];
  // The app's own streams call is usually a cache hit afterwards (same URL;
  // a 404 is not cached), so this read rarely costs an extra upstream
  // request. Only a genuinely stream-less activity degrades; a rate limit or
  // auth failure must not read as "empty".
  let noStreams = false;
  try {
    await loadIntervalsStreams(token, activityId, CHART_STREAM_TYPES);
  } catch (error) {
    if (!(error instanceof IntervalsStreamsUnavailableError)) throw error;
    noStreams = true;
    // Only a host that renders the app has a chart to call empty (#77).
    lines.push(
      context.clientRendersApps
        ? "No recorded streams; the chart has nothing to plot."
        : "This activity has no recorded streams.",
    );
  }
  return viewResult(
    async () => lines,
    {
      kind: "activity chart",
      // get-activity-streams would only repeat that there are none.
      footer: noStreams ? "get-activity" : "get-activity-streams",
      // The per-km text of a run, or its reps when the card opens on them;
      // other sports have no one text twin.
      twin:
        noStreams || !isPaceActivity(activity.type ?? "")
          ? undefined
          : args.view === "reps"
            ? getIntervalAnalysisTool.name
            : getSplitAnalysisTool.name,
    },
    args,
    token,
    progress,
    context,
  );
}

async function handleGetActivityStreamsRaw(
  args: Record<string, unknown>,
  token: string,
): Promise<ToolCallResult> {
  const activityId = String(args.id);
  const activity = await getIntervalsActivity(token, activityId);

  let streams: Awaited<ReturnType<typeof loadIntervalsStreams>>;
  try {
    streams = await loadIntervalsStreams(token, activityId, [
      ...new Set([...CHART_STREAM_TYPES, ...SPLIT_STREAM_TYPES]),
    ]);
  } catch (error) {
    // Same rule as `get-route-map-data`: a genuinely stream-less activity
    // (e.g. a manual entry) is a valid empty payload, so the app renders its
    // own "no streams" state instead of an error. Anything else (rate limit,
    // auth, 5xx) still propagates.
    if (!(error instanceof IntervalsStreamsUnavailableError)) throw error;
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(emptyActivityChartData(activity)),
        },
      ],
    };
  }

  const result: ActivityChartData = buildActivityChartData(
    activity,
    streams,
    activity.icu_intervals ?? [],
  );
  if (isPaceActivity(activity.type ?? ""))
    Object.assign(result, runViews(activity, streams));

  return { content: [{ type: "text", text: JSON.stringify(result) }] };
}

/**
 * What the Splits and Reps views of a run need. Streams that cannot be split
 * (no distance) leave a view out; the chart itself still has its data.
 */
function runViews(
  activity: Awaited<ReturnType<typeof getIntervalsActivity>>,
  streams: IntervalsStreams,
): Pick<ActivityChartData, "splits" | "isIntervals"> {
  const views: Pick<ActivityChartData, "splits" | "isIntervals"> = {};
  try {
    views.splits = buildChartSplits(analyseSplits(activity, streams));
  } catch (error) {
    if (!(error instanceof SplitAnalysisError)) throw error;
  }
  try {
    if (analyseIntervals(activity, streams).isIntervals)
      views.isIntervals = true;
  } catch (error) {
    if (!(error instanceof IntervalAnalysisError)) throw error;
  }
  return views;
}

/** get-interval-analysis's structured result for the app, with the average
 * pace of the reps, which the text tool leaves to the reader. */
async function handleGetActivityRepsData(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
): Promise<ToolCallResult> {
  const result = await getIntervalAnalysisTool.execute(
    { id: String(args.id), findSimilar: args.findSimilar === true },
    token,
    progress,
  );
  const { structuredContent } = result;
  if (!structuredContent) return result;
  const data = {
    ...structuredContent,
    average_pace_sec_per_km: averageRepPace(
      structuredContent.reps.map((rep) => ({
        distanceM: rep.distance_m,
        movingTimeS: rep.moving_time_s,
      })),
    ),
  };
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

/**
 * Shared fetch + build for the cadence-trends view and data tools: both list
 * the same local-date window through `listActivities` and hand it to the
 * pure {@link buildCadenceTrendData}, so the two surfaces can never disagree
 * on the run filter or the cadence math. The window is calendar dates
 * (`todayLocal`), which are already the same for calls seconds apart on the
 * same day, matching the fitness-trend/training-load pairs' local-date
 * windows rather than an epoch bound needing a quantum.
 */
async function loadCadenceTrendData(
  apiKey: string,
  args: Record<string, unknown>,
  progress: ReportProgress,
): Promise<CadenceTrendData> {
  const days = args.days as number;
  const tz = getTimeZone();
  const newest = todayLocal(tz);
  const oldest = addDays(newest, -(days - 1));

  // The pace zones come from the Run sport settings; a failed read is logged
  // and falls back to the fixed zones, which the text and the app both name
  // as a failed read rather than as settings with no threshold pace.
  let settingsUnavailable = false;
  const [activities, runSettings] = await Promise.all([
    listActivitiesFn(apiKey, { oldest, newest }, progress),
    getSportSettings(apiKey, "Run").catch((error) => {
      settingsUnavailable = true;
      console.error(
        `Run sport settings for cadence trends not read: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }),
  ]);

  return buildCadenceTrendData(activities, {
    days,
    paceZones: runSettings ? cadencePaceZones(runSettings) : null,
    settingsUnavailable,
  });
}

async function handleGetCadenceTrendData(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
): Promise<ToolCallResult> {
  const result = await loadCadenceTrendData(token, args, progress);
  return { content: [{ type: "text", text: JSON.stringify(result) }] };
}

async function handleViewCadenceTrends(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
  context: ToolCallContext,
): Promise<ToolCallResult> {
  const data = await loadCadenceTrendData(token, args, progress);
  // The lines carry every number the chart draws: no twin, no footer.
  const lines = cadenceTrendLines(data);
  return viewResult(
    async () => lines,
    { kind: "cadence trends chart" },
    args,
    token,
    progress,
    context,
  );
}

/**
 * Shared fetch + aggregate for the training-load view and data tools:
 * `loadTrainingLoadInputs` (`trainingLoadInputs.ts`) fetches and classifies
 * the run/load activities and current CTL/ATL/TSB, the same inputs
 * `get-training-load` builds through, so the two surfaces can never
 * disagree; `buildTrainingLoadData` then aggregates them into the weekly
 * timeline. `end` comes from {@link appWindowEnd}.
 */
async function loadTrainingLoadAppData(
  apiKey: string,
  args: Record<string, unknown>,
  end: WindowEnd,
  progress: ReportProgress,
): Promise<TrainingLoadAppData> {
  const days = args.days as number;
  const runOnly = args.runOnly as boolean;

  const {
    lookback,
    runs,
    baselineRuns,
    loadActivities,
    current,
    source,
    missingLoad,
  } = await loadTrainingLoadInputs(apiKey, { days, runOnly, end }, progress);

  return buildTrainingLoadData(runs, lookback, {
    loadActivities,
    baselineRuns,
    runOnly,
    current,
    source,
    missingLoad,
  });
}

async function handleGetTrainingLoadData(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
): Promise<ToolCallResult> {
  const resolved = appWindowEnd(args);
  if ("invalid" in resolved) return resolved.invalid;
  const result = await loadTrainingLoadAppData(
    token,
    args,
    resolved.end,
    progress,
  );
  return { content: [{ type: "text", text: JSON.stringify(result) }] };
}

async function handleViewTrainingLoad(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
  context: ToolCallContext,
): Promise<ToolCallResult> {
  const resolved = appWindowEnd(args);
  if ("invalid" in resolved) return resolved.invalid;
  return viewResult(
    () =>
      loadTrainingLoadAppData(token, args, resolved.end, progress).then(
        trainingLoadViewLines,
      ),
    {
      kind: "training load chart",
      // runOnly carries over: never mix whole-body and run-only numbers.
      footer: "get-training-load with the same arguments",
      twin: getTrainingLoadTool.name,
    },
    args,
    token,
    progress,
    context,
  );
}

/** The training-load view's own text, when its twin fails. */
function trainingLoadViewLines(data: TrainingLoadAppData): string[] {
  const warningWeeks = data.weeks.filter((w) => w.warning).length;
  const inProgress = data.weeks.find((w) => w.inProgress);
  // A past window's last week is cut off at newest, not in progress.
  const pastWindow = !data.endsToday;

  const { current } = data;
  // What the app's scope note and tiles say, in the same words as the
  // tool's own text: load follows `runOnly`, volume and warnings never do.
  const scope = data.runOnly
    ? "run-only load, CTL/ATL computed locally"
    : `whole-body load${data.activityTypesIncluded.length > 0 ? ` (${data.activityTypesIncluded.join(", ")})` : ""}, CTL/ATL from intervals.icu`;

  return [
    `Training Load (${data.startDate} to ${data.endDate}, CTL/ATL source: ${data.source})`,
    ...(pastWindow
      ? [`Past window: it ends on ${data.endDate}, before today.`]
      : []),
    `Scope: ${scope}.`,
    `Runs: ${data.totals.runs}`,
    `Distance: ${data.totals.distanceKm} km`,
    `Load: ${data.totals.load}`,
    ...(current
      ? [
          `${pastWindow ? "End of window" : "Current"} (as of ${current.date}): CTL ${current.ctl} / ATL ${current.atl} / TSB ${formatSigned(current.tsb)}`,
        ]
      : []),
    `Warning weeks: ${warningWeeks}`,
    ...(inProgress
      ? [
          pastWindow
            ? `Week of ${inProgress.weekStarting} is partial (the window ends on ${data.endDate}).`
            : `Week of ${inProgress.weekStarting} is in progress (partial).`,
        ]
      : []),
  ];
}

/**
 * Shared fetch + solve for the fitness-trend view and data tools. Whole-body
 * only (matching the text tool's default): CTL/ATL are read straight off
 * intervals.icu's own wellness record via `loadWellnessFitnessSeries`, the
 * one home this and the text tool's whole-body path both build the series
 * through, never recomputed. Projection/taper are seeded from the most
 * recent day with a recorded CTL/ATL, which can trail `days` when wellness
 * has not synced yet.
 */
async function loadFitnessTrendAppData(
  apiKey: string,
  args: Record<string, unknown>,
  end: WindowEnd,
  progress: ReportProgress,
): Promise<FitnessTrendAppData> {
  const days = args.days as number;
  const runOnly = args.runOnly as boolean;
  const plannedLoads = args.plannedLoads as PlannedLoad[] | undefined;
  const projectDays = fitnessTrendProjectDays(args, end);
  const targetDate =
    typeof args.targetDate === "string" ? args.targetDate : undefined;
  const targetTsb = args.targetTsb as number;
  const calendarPlan = args.calendarPlan === true;

  // A past window drops projectDays and the taper in the loader, the one
  // home for that rule, so the default fortnight never reaches it.
  const loaded = await loadFitnessTrend(
    apiKey,
    {
      days,
      end,
      runOnly,
      projectDays,
      plannedLoads,
      calendarPlan,
      taper: targetDate ? { targetDate, targetTsb } : undefined,
    },
    progress,
  );

  return mapFitnessTrendApp(
    {
      days: loaded.series,
      current: loaded.current,
      projection: loaded.projection,
      tsbPositiveDate: loaded.tsbPositiveDate,
      taper: loaded.taper,
      bands: loaded.bands,
      flags: loaded.flags,
    },
    {
      days,
      endDate: loaded.endDate,
      endsToday: loaded.endsToday,
      ctl7dDelta: loaded.ctl7dDelta,
      projectionSource: loaded.projectionSource,
      calendarPlanEnd: loaded.calendarPlanEnd,
      restPositiveDate: loaded.restPositiveDate,
      plannedLoadsAfter: loaded.plannedLoadsAfter,
      tsbPositiveSource: loaded.tsbPositiveSource,
      activitiesIncluded: loaded.activitiesIncluded,
      activitiesMissingLoad: loaded.activitiesMissingLoad,
      source: loaded.source,
      runOnly,
      activityTypesIncluded: loaded.activityTypesIncluded,
      warnings: loaded.warnings,
    },
  );
}

/** The card's `projectDays`: a fortnight, unless `plannedLoads` say how far. */
function fitnessTrendProjectDays(
  args: Record<string, unknown>,
  end: WindowEnd,
): number {
  return resolveProjectDays(
    args.projectDays as number | undefined,
    args.plannedLoads as PlannedLoad[] | undefined,
    end.endDate,
    DEFAULT_CALENDAR_PROJECT_DAYS,
  );
}

/**
 * The window end both app pairs (training load, fitness trend) read:
 * `args.newest`, or today. A `newest` after today is an isError result
 * before any fetch, from the same `resolveWindowEnd` the text tools run.
 */
function appWindowEnd(
  args: Record<string, unknown>,
): { end: WindowEnd } | { invalid: ToolCallResult } {
  const newest = typeof args.newest === "string" ? args.newest : undefined;
  const end = resolveWindowEnd(newest, todayLocal(getTimeZone()));
  if ("error" in end) {
    return {
      invalid: {
        isError: true,
        content: [{ type: "text", text: prefixedErrorText(end.error) }],
      },
    };
  }
  return { end };
}

/**
 * The taper target check both fitness-trend app tools run before any fetch,
 * the same `taperTargetDateError` the text tool runs: a date too far ahead
 * would otherwise solve a plan of any size. A past window solves no taper,
 * so its `targetDate` is ignored, not checked.
 */
function fitnessTrendTargetError(
  args: Record<string, unknown>,
  end: WindowEnd,
): ToolCallResult | null {
  if (!end.endsToday || typeof args.targetDate !== "string") return null;
  const message = taperTargetDateError(args.targetDate, end.today);
  return message
    ? {
        isError: true,
        content: [{ type: "text", text: prefixedErrorText(message) }],
      }
    : null;
}

async function handleGetFitnessTrendData(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
): Promise<ToolCallResult> {
  const resolved = appWindowEnd(args);
  if ("invalid" in resolved) return resolved.invalid;
  const invalid = fitnessTrendTargetError(args, resolved.end);
  if (invalid) return invalid;
  const data = await loadFitnessTrendAppData(
    token,
    args,
    resolved.end,
    progress,
  );
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

async function handleViewFitnessTrend(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
  context: ToolCallContext,
): Promise<ToolCallResult> {
  const resolved = appWindowEnd(args);
  if ("invalid" in resolved) return resolved.invalid;
  const invalid = fitnessTrendTargetError(args, resolved.end);
  if (invalid) return invalid;
  return viewResult(
    () =>
      loadFitnessTrendAppData(token, args, resolved.end, progress).then(
        fitnessTrendViewLines,
      ),
    {
      kind: "fitness trend chart",
      // runOnly carries over: never mix whole-body and run-only numbers.
      footer: "get-fitness-trend with the same arguments",
      twin: getFitnessTrendTool.name,
    },
    // The view's own default for projectDays reaches the twin, whose default
    // is 0, so the text projects as far as the chart does.
    { ...args, projectDays: fitnessTrendProjectDays(args, resolved.end) },
    token,
    progress,
    context,
  );
}

/** What form turning positive rests on, by the part of the projection it is in. */
const FORM_TURNS: Record<LoadSource, string> = {
  calendar: "Following the intervals.icu calendar plan",
  plannedLoads: "Following the planned loads",
  rest: "Resting from here",
};

/** The fitness-trend view's own text, when its twin fails. */
function fitnessTrendViewLines(data: FitnessTrendAppData): string[] {
  const current = data.current;
  const lines =
    data.endsToday === false
      ? [
          `Fitness Trend (${data.days} days to ${data.endDate})`,
          "Past window: no projection or taper.",
        ]
      : [`Fitness Trend (last ${data.days} days)`];
  lines.push(
    `Source: ${data.source === "computed" ? "computed locally (runs only)" : "intervals.icu (whole body)"}`,
  );

  if (current) {
    lines.push(
      `Fitness (CTL) ${current.ctl}, fatigue (ATL) ${current.atl}, form (TSB) ${formatSigned(current.tsb)}`,
    );
  }
  if (data.taper) {
    const taper = data.taper;
    lines.push(
      `Taper to ${taper.targetDate}: ${taper.weeks
        .map((week) => `week ${week.week} ${week.dailyLoad}/day`)
        .join(", ")}; lands TSB ${formatSigned(taper.achievedTsb)}`,
    );
    if (!taper.feasible && taper.note) lines.push(`Warning: ${taper.note}`);
  } else if (data.tsbPositiveDate && data.tsbPositiveDate === data.endDate) {
    lines.push(`Form is already positive today (${data.tsbPositiveDate})`);
  } else if (data.tsbPositiveDate) {
    lines.push(
      `${FORM_TURNS[data.tsbPositiveSource ?? "rest"]}, form turns positive on ${data.tsbPositiveDate}`,
    );
  }
  const lastProjected = data.projection.at(-1);
  if (!data.taper && data.calendarPlanEnd && lastProjected) {
    lines.push(
      calendarPlanEndNote(
        data.calendarPlanEnd,
        lastProjected.date,
        data.restPositiveDate ?? null,
      ),
    );
  } else if (!data.taper && data.plannedLoadsAfter && lastProjected) {
    lines.push(
      `Projection: the calendar plan to ${data.plannedLoadsAfter}, then plannedLoads to ${lastProjected.date}`,
    );
  }
  if (!data.taper && data.warnings?.includes(CALENDAR_UNREAD_NOTE)) {
    lines.push(CALENDAR_UNREAD_NOTE);
  }
  for (const flag of data.flags) {
    lines.push(`Flag: ${flag}`);
  }
  return lines;
}

/** Shared fetch + mapping for the activity-zones view and data tools. */
async function loadActivityZonesData(
  apiKey: string,
  activityId: string,
): Promise<ActivityZonesData> {
  const activity = await getIntervalsActivity(apiKey, activityId);
  return {
    activityId: activity.id,
    name: activityDisplayName(activity),
    date: activity.start_date_local,
    type: activity.type ?? "Workout",
    zoneSets: mapIntervalsZones(activity),
    hrZoneWarning: hrZoneMismatchWarning(activity),
  };
}

async function handleGetActivityZonesData(
  args: Record<string, unknown>,
  token: string,
): Promise<ToolCallResult> {
  const data = await loadActivityZonesData(token, String(args.id));
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

async function handleViewActivityZones(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
  context: ToolCallContext,
): Promise<ToolCallResult> {
  return viewResult(
    () =>
      loadActivityZonesData(token, String(args.id)).then(
        activityZonesViewLines,
      ),
    {
      kind: "zone distribution chart",
      footer: "get-activity-zones",
      twin: getActivityZonesTool.name,
    },
    args,
    token,
    progress,
    context,
  );
}

/** The activity-zones view's own text, when its twin fails. */
function activityZonesViewLines(data: ActivityZonesData): string[] {
  const lines = [`Activity Zones: ${data.name} (${data.date})`];
  if (data.zoneSets.length === 0) {
    lines.push(
      "No zone data recorded: the activity has no recorded heart rate or pace zone bounds.",
    );
    if (data.hrZoneWarning) lines.push(data.hrZoneWarning);
  } else {
    for (const set of data.zoneSets) {
      const top = dominantBucket(set);
      // Power zones are dropped for now (see docs/api-notes.md); heart
      // rate and pace are the zone types mapIntervalsZones emits.
      const label =
        set.type === "heartrate"
          ? "Heart rate"
          : set.type === "pace" && set.basis
            ? `Pace (${paceBasisLabel(set.basis)})`
            : set.type;
      lines.push(
        `${label}: mostly Z${top.zone} (${top.pct}% of ${Math.round(set.totalSeconds / 60)} min)`,
      );
    }
  }
  return lines;
}
/** Stream types the route-map app needs: latlng plus the chartable metrics. */
const ROUTE_MAP_STREAM_TYPES: IntervalsStreamType[] = [
  "latlng",
  "distance",
  "altitude",
  "heartrate",
  "watts",
  "velocity_smooth",
  "grade_smooth",
];

/**
 * Resolve an activity id into a route-map payload. intervals.icu has no
 * encoded-polyline endpoint (research note 2026-09-25 section 6), so the
 * geometry always comes from the latlng stream, jointly downsampled with the
 * metric streams and annotated with WORK-interval end markers
 * (`buildRouteMapData`, `routeMapData.ts`) and any caller waypoints. A
 * genuinely stream-less activity (e.g. a manual entry) comes back with empty
 * `coordinates`; the view tool's "No GPS track" text covers that case.
 */
async function loadRouteMapData(
  args: Record<string, unknown>,
  token: string,
): Promise<RouteMapData> {
  const part = args.from_km !== undefined || args.to_km !== undefined;
  if (typeof args.route_id === "string") {
    if (part)
      throw new RouteBuildError(
        "from_km and to_km go with id, for part of a past run.",
      );
    const { route, version } = await loadRouteVersion(
      args.route_id,
      args.version as number | undefined,
    );
    const compareTo = routeVersionOrNull(
      route,
      args.compare_to_version as number | undefined,
    );
    if (args.compare_to_version !== undefined && !compareTo)
      throw new RouteBuildError(
        `Route ${route.route_id} has no version ${String(args.compare_to_version)} to compare with.`,
      );
    const waypointsVersion = routeVersionOrNull(
      route,
      args.waypoints_version as number | undefined,
    );
    if (args.waypoints_version !== undefined && !waypointsVersion)
      throw new RouteBuildError(
        `Route ${route.route_id} has no version ${String(args.waypoints_version)}; waypoints_version must be one of its versions.`,
      );
    return buildStoredRouteMapData(route, version, {
      compareTo,
      waypoints: args.waypoints as WaypointInput[] | undefined,
      waypointsVersion,
    });
  }
  const activityId = String(args.id);
  if (part) {
    const { name, track } = await readActivityTrack(token, activityId);
    const length = trackLength(track) / 1000;
    const [askedA, askedB] = [
      (args.from_km as number | undefined) ?? 0,
      (args.to_km as number | undefined) ?? length,
    ].sort((x, y) => x - y) as [number, number];
    const a = Math.min(askedA, length);
    const b = Math.min(askedB, length);
    if ((b - a) * 1000 < 1)
      throw new RouteBuildError(
        `The run is ${length.toFixed(2)} km long, so km ${askedA} to ${askedB} is empty.`,
      );
    const piece = sliceTrack(track, a * 1000, b * 1000);
    const data = buildTrackMapData(
      activityId,
      `${name} km ${a.toFixed(2)}-${b.toFixed(2)}`,
      piece,
      trackClimb(piece.altitude),
      (args.waypoints as WaypointInput[] | undefined) ?? [],
    );
    // A part of a run reads as an activity map, not a suggestion.
    data.source = "activity";
    return data;
  }

  const activity = await getIntervalsActivity(token, activityId);

  let streams: Awaited<ReturnType<typeof loadIntervalsStreams>> | null = null;
  try {
    streams = await loadIntervalsStreams(
      token,
      activityId,
      ROUTE_MAP_STREAM_TYPES,
    );
  } catch (error) {
    if (!(error instanceof IntervalsStreamsUnavailableError)) throw error;
  }

  return buildRouteMapData(
    activity,
    streams,
    activity.icu_intervals ?? [],
    args.waypoints as WaypointInput[] | undefined,
  );
}

async function handleGetRouteMapData(
  args: Record<string, unknown>,
  token: string,
): Promise<ToolCallResult> {
  const data = await loadRouteMapData(args, token);
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

async function handleGetRouteSuggestionsData(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
): Promise<ToolCallResult> {
  const json = (data: unknown): ToolCallResult => ({
    content: [{ type: "text", text: JSON.stringify(data) }],
  });
  let suggestions: Awaited<ReturnType<typeof loadRouteSuggestions>>;
  try {
    suggestions = await loadRouteSuggestions(
      token,
      { ...(args as RouteSuggestionArgs), days: 1 },
      routeSuggestionEnv(),
      progress,
    );
  } catch (error) {
    // Retrying cannot change an argument error, so the card shows it under its header instead of a retry.
    if (error instanceof RouteSuggestionError && !error.retryable)
      return json(suggestionsMessageData(error.message));
    throw error;
  }
  const run = suggestions.runs[0];
  if (!run) return json(suggestionsMessageData("No planned run to map."));
  const warnings = suggestions.generation_available
    ? suggestions.warnings
    : [...suggestions.warnings, NO_ORS_NOTE];
  return json(
    buildSuggestionsMapData(run, toStructured(suggestions).runs[0]!, warnings),
  );
}

async function handleViewRouteSuggestions(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
  context: ToolCallContext,
): Promise<ToolCallResult> {
  return viewResult(
    async () => ["No route suggestions could be made for these arguments."],
    {
      kind: "route suggestions map",
      footer: suggestRunRouteTool.name,
      twin: suggestRunRouteTool.name,
      failsWithTwin: true,
    },
    args,
    token,
    progress,
    context,
  );
}

async function handleViewRouteMap(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
  context: ToolCallContext,
): Promise<ToolCallResult> {
  let data: RouteMapData;
  try {
    data = await loadRouteMapData(args, token);
  } catch (error) {
    const handled = routeErrorResultOrNull(error);
    if (handled) return handled;
    throw error;
  }
  // A client that did not report MCP Apps gets the map as a picture, on
  // basemap tiles where they load (`mapTiles.ts`).
  const picture = context.clientRendersApps
    ? null
    : await renderRoutePicture(data);
  const attachments: ToolCallResult["attachments"] = picture
    ? [
        {
          type: "image",
          data: Buffer.from(picture.png).toString("base64"),
          mimeType: "image/png",
        },
      ]
    : undefined;
  if (data.route) {
    const lines = storedRouteMapLines(data, picture);
    const result = await viewResult(
      async () => lines,
      { kind: "route map" },
      args,
      token,
      progress,
      context,
    );
    return attachments ? { ...result, attachments } : result;
  }
  const lines = [
    `Activity: ${data.name}`,
    `Distance: ${(data.distance / 1000).toFixed(2)} km`,
    `Elevation gain: ${Math.round(data.elevationGain)} m`,
  ];
  if (picture)
    lines.push(
      `A picture of the track is attached (blue line, green start, red finish; ${basemapText(picture)}). export-route gives it as GPX or GeoJSON.`,
    );
  // The map and its legend exist only on a host that renders the app (#77).
  if (data.coordinates.length === 0) {
    lines.push(
      context.clientRendersApps
        ? "No GPS track is available, so the map will be empty."
        : "No GPS track is recorded for this activity.",
    );
  }
  const waypoints = data.annotations?.waypoints ?? [];
  if (waypoints.length > 0) {
    lines.push(
      context.clientRendersApps
        ? `Waypoints: ${waypoints.length} pinned along the track (toggleable via the map legend):`
        : `Waypoints: ${waypoints.length} placed along the track:`,
    );
    for (const waypoint of waypoints)
      lines.push(`  km ${waypoint.km}: ${waypoint.label} (${waypoint.kind})`);
  }
  for (const warning of data.waypointWarnings ?? []) {
    lines.push(`Warning: ${warning}`);
  }
  // The climbs come from get-hill-analysis, their one home; the waypoints
  // only this view has, so its lines stay ahead of them. Its pace and GAP
  // are a running model, so other sports get the footer instead.
  const result = await viewResult(
    async () => lines,
    {
      kind: "route map",
      footer: "get-activity",
      // A part of a run gets the footer: the twin has no km range, so its
      // climbs would be the whole run's.
      twin:
        isPaceActivity(data.activityType ?? "") &&
        args.from_km === undefined &&
        args.to_km === undefined
          ? getHillAnalysisTool.name
          : undefined,
      keepLines: true,
    },
    args,
    token,
    progress,
    context,
  );
  return attachments ? { ...result, attachments } : result;
}

/** The heatmap for the tools' arguments, or the result that says what is wrong with them. */
async function loadHeatmap(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
): Promise<LoadedHeatmap | { invalid: ToolCallResult }> {
  const { oldest, newest, activityType } = args as z.infer<
    typeof runHeatmapInput
  >;
  const invalid = (message: string) => ({
    invalid: {
      isError: true,
      content: [{ type: "text", text: prefixedErrorText(message) }],
    },
  });
  const end = resolveWindowEnd(newest, todayLocal(getTimeZone()));
  if ("error" in end) return invalid(end.error);
  const range = {
    oldest: oldest ?? addDays(end.endDate, -(HEATMAP_DEFAULT_DAYS - 1)),
    newest: end.endDate,
  };
  const wrong = validateRange(range.oldest, range.newest, HEATMAP_MAX_DAYS);
  if (wrong) return invalid(wrong.message);
  return loadRunHeatmap(token, { ...range, activityType }, progress);
}

async function handleGetRunHeatmapData(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
): Promise<ToolCallResult> {
  const loaded = await loadHeatmap(args, token, progress);
  if ("invalid" in loaded) return loaded.invalid;
  return { content: [{ type: "text", text: JSON.stringify(loaded.data) }] };
}

async function handleViewRunHeatmap(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
  context: ToolCallContext,
): Promise<ToolCallResult> {
  const loaded = await loadHeatmap(args, token, progress);
  if ("invalid" in loaded) return loaded.invalid;
  const picture = context.clientRendersApps
    ? null
    : await renderHeatmapPicture(loaded.data);
  const lines = heatmapLines(loaded);
  if (picture)
    lines.push(
      `A picture of the most-run area is attached: darker lines have more runs, and saved corridors have a teal outline; ${basemapText(picture)}.`,
    );
  const result = await viewResult(
    async () => lines,
    { kind: "run heatmap" },
    args,
    token,
    progress,
    context,
  );
  warnOnSchemaDrift(
    "view-run-heatmap",
    RunHeatmapOutputSchema,
    loaded.structured,
  );
  return {
    ...result,
    structuredContent: loaded.structured,
    ...(picture && {
      attachments: [
        {
          type: "image" as const,
          data: Buffer.from(picture.png).toString("base64"),
          mimeType: "image/png",
        },
      ],
    }),
  };
}

/** A route builder or store error as the view's result; null for any other error. */
function routeErrorResultOrNull(error: unknown): ToolCallResult | null {
  if (!(error instanceof RouteBuildError)) return null;
  noteToolFailure(error);
  return {
    isError: true,
    content: [{ type: "text", text: prefixedErrorText(error.message) }],
  };
}

/**
 * The text of a stored route's map: its numbers and sections, the change
 * from a compared version, pins, and sections with an estimated value.
 * Never the geometry: export-route gives that.
 */
function storedRouteMapLines(
  data: RouteMapData,
  picture: RoutePicture | null,
): string[] {
  const route = data.route!;
  const lines = [
    `Route ${route.route_id} version ${route.version} of ${route.latest_version}: ${data.name}`,
    `Distance: ${(data.distance / 1000).toFixed(2)} km, climb ${Math.round(data.elevationGain)} m`,
    "Sections:",
  ];
  route.segments.forEach((s, i) => {
    const colour = SECTION_COLOUR_NAMES[i % SECTION_COLOUR_NAMES.length];
    lines.push(
      `${s.index}. km ${s.from_km.toFixed(2)}-${s.to_km.toFixed(2)} ${s.label}${picture ? ` (${colour})` : ""}`,
    );
  });
  for (const via of route.vias)
    lines.push(
      `${via.kind === "turnaround" ? "Turnaround" : "Via"} ${via.id} at km ${via.km.toFixed(2)}: ${via.label}`,
    );
  const compare = route.compare;
  if (compare) {
    const c = compare.change;
    const sign = c.distance_change_m >= 0 ? "+" : "-";
    lines.push(
      c.changed
        ? `Compared with version ${compare.version}: version ${c.to_version} is ${sign}${(Math.abs(c.distance_change_m) / 1000).toFixed(2)} km; km ${c.from_km.toFixed(2)}-${c.to_km.toFixed(2)} of version ${c.to_version} differs (km ${c.old_from_km.toFixed(2)}-${c.old_to_km.toFixed(2)} of version ${c.from_version}).`
        : `Compared with version ${compare.version}: the tracks are the same.`,
    );
  }
  const waypoints = data.annotations?.waypoints ?? [];
  if (waypoints.length > 0) {
    lines.push(`Pins (km on version ${route.version}):`);
    for (const w of waypoints)
      lines.push(
        `  km ${w.km}${w.end_km !== undefined ? `-${w.end_km}` : ""}: ${w.label} (${w.kind})`,
      );
  }
  for (const warning of data.waypointWarnings ?? [])
    lines.push(`Warning: ${warning}`);
  for (const warning of route.warnings)
    lines.push(
      `Warning: km ${warning.from_km.toFixed(2)}-${warning.to_km.toFixed(2)}: ${warning.text}`,
    );
  if (!route.editable)
    lines.push(
      `This is not the latest version; amend-route changes version ${route.latest_version}, or restore this one.`,
    );
  if (picture)
    lines.push(
      `A picture of the route is attached: sections in the colours named, black dots every km, green start, red finish${compare ? ", the compared version in grey and the changed part in yellow" : ""}; ${basemapText(picture)}. export-route gives it as GPX or GeoJSON.`,
    );
  return lines;
}

/**
 * Fetch both intervals.icu activities and run the same aggregate comparison
 * the compare-activities text tool uses. `getActivity` reads one URL per
 * activity, so opening the compare app reads each activity once, for the
 * view, the data tool and the app's two streams calls together.
 */
async function handleGetCompareActivitiesData(
  args: Record<string, unknown>,
  token: string,
): Promise<ToolCallResult> {
  const data = await loadComparison(
    token,
    String(args.activityId1),
    String(args.activityId2),
  );
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

async function handleViewCompareActivities(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
  context: ToolCallContext,
): Promise<ToolCallResult> {
  return viewResult(
    () =>
      loadComparison(
        token,
        String(args.activityId1),
        String(args.activityId2),
      ).then(compareActivitiesViewLines),
    {
      kind: "activity comparison",
      footer: "compare-activities",
      twin: compareActivitiesTool.name,
    },
    args,
    token,
    progress,
    context,
  );
}

/** The compare view's own text, when its twin fails. */
function compareActivitiesViewLines(data: ComparisonResult): string[] {
  const lines = [
    `Activity 1: ${data.activity_1.name} (${data.activity_1.date}), ${data.activity_1.distance_km} km in ${data.activity_1.moving_time}`,
    `Activity 2: ${data.activity_2.name} (${data.activity_2.date}), ${data.activity_2.distance_km} km in ${data.activity_2.moving_time}`,
  ];
  if (data.differences.pace_delta_min_per_km != null) {
    lines.push(
      `Pace delta: ${data.differences.pace_delta_min_per_km} /km (${data.differences.pace_delta_interpretation})`,
    );
  }
  if (data.differences.avg_hr != null) {
    lines.push(`Avg HR delta: ${formatSigned(data.differences.avg_hr)} bpm`);
  }
  for (const warning of data.warnings ?? []) {
    lines.push(`Warning: ${warning}`);
  }
  return lines;
}

/**
 * An image or file a tool attaches to its result. Text stays in `content`,
 * where the view twins and the ignored-argument note read it; the
 * `tools/call` handler adds these after it.
 */
export type ToolAttachment =
  | { type: "image"; data: string; mimeType: string }
  | {
      type: "resource_link";
      uri: string;
      name: string;
      mimeType: string;
      size: number;
    };

interface ToolCallResult {
  // Index signature keeps this assignable to the SDK's ServerResult union.
  [key: string]: unknown;
  content: Array<{ type: string; text: string }>;
  structuredContent?: unknown;
  isError?: boolean;
  _meta?: Record<string, unknown>;
  attachments?: ToolAttachment[];
  /**
   * The handler needs the athlete's answer before it writes (#417). Only
   * the `tools/call` handler reads it: it answers with this
   * `input_required` result in place of the rest, as it adds
   * `attachments` to `content`.
   */
  inputRequired?: InputRequiredResult;
}

/**
 * The range both wellness-trend tools read: get-wellness's own check
 * (`resolveWellnessRange`), with oldest defaulting to a 30-day chart.
 */
function wellnessTrendRange(
  args: Record<string, unknown>,
): { oldest: string; newest: string } | { invalid: ToolCallResult } {
  const newest =
    typeof args.newest === "string" ? args.newest : todayLocal(getTimeZone());
  const oldest =
    typeof args.oldest === "string"
      ? args.oldest
      : addDays(newest, -(WELLNESS_TREND_DEFAULT_DAYS - 1));
  const range = resolveWellnessRange({ oldest, newest });
  if ("error" in range)
    return {
      invalid: {
        isError: true,
        content: [{ type: "text", text: range.error }],
      },
    };
  return range;
}

async function handleGetWellnessTrendData(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
): Promise<ToolCallResult> {
  const range = wellnessTrendRange(args);
  if ("invalid" in range) return range.invalid;
  const { response } = await loadWellness(
    token,
    range.oldest,
    range.newest,
    progress,
  );
  const data = buildWellnessTrendData(response);
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

async function handleViewWellness(
  args: Record<string, unknown>,
  token: string,
  progress: ReportProgress,
  context: ToolCallContext,
): Promise<ToolCallResult> {
  const range = wellnessTrendRange(args);
  if ("invalid" in range) return range.invalid;
  return viewResult(
    // Not reached: the twin takes the view's own range fields, and its
    // failure is the view's (failsWithTwin).
    async () => [`Wellness ${range.oldest} to ${range.newest}`],
    {
      kind: "wellness trend chart",
      twin: getWellnessTool.name,
      failsWithTwin: true,
      structured: true,
    },
    { oldest: range.oldest, newest: range.newest },
    token,
    progress,
    context,
  );
}

/** MCP App tool name to handler (same dispatch path as the text tools). */
const APP_TOOL_HANDLERS: Record<
  string,
  (
    args: Record<string, unknown>,
    token: string,
    progress: ReportProgress,
    context: ToolCallContext,
  ) => Promise<ToolCallResult>
> = {
  "view-activity-chart": handleViewActivityChart,
  "get-activity-streams-raw": handleGetActivityStreamsRaw,
  "get-activity-reps-data": handleGetActivityRepsData,
  "view-cadence-trends": handleViewCadenceTrends,
  "get-cadence-trend-data": handleGetCadenceTrendData,
  "view-route-map": handleViewRouteMap,
  "get-route-map-data": handleGetRouteMapData,
  "view-route-suggestions": handleViewRouteSuggestions,
  "get-route-suggestions-data": handleGetRouteSuggestionsData,
  "view-run-heatmap": handleViewRunHeatmap,
  "get-run-heatmap-data": handleGetRunHeatmapData,
  "view-training-load": handleViewTrainingLoad,
  "get-training-load-data": handleGetTrainingLoadData,
  "view-fitness-trend": handleViewFitnessTrend,
  "get-fitness-trend-data": handleGetFitnessTrendData,
  "view-activity-zones": handleViewActivityZones,
  "get-activity-zones-data": handleGetActivityZonesData,
  "view-compare-activities": handleViewCompareActivities,
  "get-compare-activities-data": handleGetCompareActivitiesData,
  "view-wellness": handleViewWellness,
  "get-wellness-trend-data": handleGetWellnessTrendData,
};

/** Per-call hooks the transport layer supplies to {@link dispatchToolCall}. */
export interface DispatchOptions {
  /**
   * Progress reporter for this call, already bound to the caller's
   * `progressToken`. Defaults to {@link NO_PROGRESS}, so a handler calls it
   * unconditionally and a caller that asked for nothing pays nothing.
   */
  progress?: ReportProgress;
  /**
   * What the request's envelope said about the client. Absent means unknown,
   * which reads as a host that cannot render MCP Apps: the honest text is the
   * one that never claims a chart nobody is looking at (#77).
   */
  client?: {
    /** The client advertised the MCP Apps extension with the app MIME type. */
    rendersApps: boolean;
    /**
     * The client advertised form-mode elicitation (#417), so a write tool
     * can ask the host to confirm a replace that drops text.
     */
    elicitation?: boolean;
    /** The protocol era the request came in on. */
    era?: RequestEra;
    /** The names of the extensions the client declared. */
    extensions?: readonly string[];
    /** `clientInfo.name`, when the client sent one. */
    name?: string;
    /** `clientInfo.version`, when the client sent one. */
    version?: string;
  };
  /** The ids in the request's W3C `traceparent`, when it carried a valid one. */
  trace?: TraceIds;
  /**
   * A retried request's `inputResponses` and echoed `requestState`: the
   * answer to an `input_required` result a write tool returned (#417).
   */
  input?: { responses?: Record<string, unknown>; requestState?: string };
  /**
   * The request came over the 2025-era path. That path skips the SDK's
   * `Mcp-Method`/`Mcp-Name` header check, so a proxy rule keyed on those
   * headers cannot see which tool it calls. Only read-only tools run; a
   * write is refused before its arguments are read.
   */
  readOnly?: boolean;
  /**
   * Aborts when the client closes the request (its cancel or its own
   * timeout), when the response stream is cancelled, and at shutdown. It
   * rides the call scope into every intervals.icu request. Absent means the
   * call cannot be cancelled.
   */
  signal?: AbortSignal;
}

/**
 * Single dispatch path for every tool call. Validates the raw host args
 * against the tool's zod schema BEFORE executing, so defaults always
 * apply and invalid types surface as a structured error instead of flowing
 * into intervals.icu URLs and math as `"undefined"` or NaN.
 *
 * It also resolves the intervals.icu API key once per call and hands it to
 * the handler as argument 2. A tool must not read
 * `process.env.INTERVALS_API_KEY` behind its own guard: that gives every
 * tool its own not-configured wording. Resolving here gives one message.
 */
export function dispatchToolCall(
  name: string,
  rawArgs: Record<string, unknown> | undefined,
  options: DispatchOptions = {},
): Promise<ToolCallResult> {
  const scope: CallScope = { signal: options.signal };
  return runInCallScope(scope, () =>
    runToolCall(scope, name, rawArgs, options),
  );
}

async function runToolCall(
  scope: CallScope,
  name: string,
  rawArgs: Record<string, unknown> | undefined,
  { progress = NO_PROGRESS, client, trace, readOnly, input }: DispatchOptions,
): Promise<ToolCallResult> {
  const context: ToolCallContext = {
    clientRendersApps: client?.rendersApps ?? false,
    clientElicitation: client?.elicitation ?? false,
    inputResponses: input?.responses,
    requestState: input?.requestState,
  };
  // The timer starts here, before token resolution, so a not-connected call is
  // recorded too — it is a real call that cost the caller a round trip, and it
  // is exactly the failure an operator wants to see the rate of.
  const startedAt = performance.now();
  const finish = (
    outcome: ToolOutcome,
    result: ToolCallResult,
    failure?: CallFailure,
    dispatched = true,
  ): ToolCallResult => {
    recordToolCall(
      {
        tool: name,
        duration_ms: Math.round(performance.now() - startedAt),
        // The SDK drops an aborted call's result, and a client leaving is not a
        // server error. Read here, before returning: the SDK aborts the signal
        // after every response.
        outcome: scope.signal?.aborted ? "cancelled" : outcome,
        error_class: failure?.error_class,
        http_status: failure?.http_status,
        upstream_requests: scope.upstreamRequests ?? 0,
        era: client?.era,
        client_apps: context.clientRendersApps,
        client_elicitation: context.clientElicitation,
        // recordToolCall bounds the client's own text before it is logged.
        client_extensions: client?.extensions,
        client_name: client?.name,
        client_version: client?.version,
        trace_id: trace?.trace_id,
        parent_id: trace?.parent_id,
      },
      { dispatched },
    );
    return result;
  };

  // hasOwn: an inherited name (`constructor`, `__proto__`) is not a tool.
  const handler = Object.hasOwn(APP_TOOL_HANDLERS, name)
    ? APP_TOOL_HANDLERS[name]
    : TOOL_EXECUTORS.get(name);
  if (!handler) {
    return finish(
      "error",
      {
        isError: true,
        content: [
          { type: "text", text: prefixedErrorText(`Unknown tool: ${name}`) },
        ],
      },
      undefined,
      // The name is the client's text: it shares the one `unknown` counter.
      false,
    );
  }

  if (readOnly && WRITE_TOOLS.has(name)) {
    return finish(
      "error",
      {
        isError: true,
        content: [
          {
            type: "text",
            text: prefixedErrorText(
              `${name} changes data, and this client connects with a 2025 protocol revision, so the server does not run it. To make the change, use a client that speaks the 2026-07-28 revision.`,
            ),
          },
        ],
      },
      { error_class: ERROR_RESULT_CLASS },
    );
  }

  let args: Record<string, unknown> = rawArgs ?? {};
  const shape = TOOL_ARG_SHAPES.get(name);
  // Another tool's spelling of a shared input (`activity_id` for `id`, "5K"
  // for "5km", `weeks` for `days`, `oldest`/`newest` for `window`) is mapped
  // before validation, so it costs no retry (#78, #151).
  if (shape)
    args = normalizeArgs(args, shape, { today: todayLocal(getTimeZone()) });
  // A key still unknown here is dropped by the parse; a successful reply
  // says so rather than answer as if it had been used (#151).
  const ignored = shape ? ignoredArgsText(args, shape) : null;
  const schema = TOOL_INPUT_SCHEMAS.get(name);
  if (schema) {
    const parsed = schema.safeParse(args);
    if (!parsed.success) {
      const unknown = shape ? unknownArgsText(args, shape) : null;
      return finish("invalid_args", {
        isError: true,
        content: [
          {
            type: "text",
            text: prefixedErrorText(
              `Invalid arguments for ${name}: ${z.prettifyError(parsed.error)}${unknown ? `\n${unknown}` : ""}`,
            ),
          },
        ],
      });
    }
    args = parsed.data as Record<string, unknown>;
  }

  let token: string;
  try {
    token = getIntervalsApiKey();
  } catch (error) {
    // MissingApiKeyError already carries the one actionable instruction
    // (set INTERVALS_API_KEY); its message is the useful part.
    const message = error instanceof Error ? error.message : String(error);
    return finish(
      "not_connected",
      {
        isError: true,
        content: [{ type: "text", text: prefixedErrorText(message) }],
      },
      toolFailureOf(error),
    );
  }

  try {
    // "latest" passed validation as the literal word; swap it for the newest
    // run's id here, so no handler sees it and a failed lookup gets the same
    // error treatment as the handler's own reads.
    const idKeys = TOOL_ID_KEYS.get(name);
    const asked = args;
    if (idKeys) args = await resolveLatestIds(args, idKeys, token, progress);
    // Reported on the result so an app can pin the run it first showed.
    const resolved = resolvedArgsOf(asked, args);
    const handled = withResolvedArgs(
      await handler(args, token, progress, context),
      resolved,
    );
    // Not an outcome yet: the client asks the athlete and calls again.
    if (handled.inputRequired) return finish("input_required", handled);
    const result =
      ignored && !handled.isError
        ? {
            ...handled,
            content: [...handled.content, { type: "text", text: ignored }],
          }
        : handled;
    // A handler that returns `isError` failed as surely as one that threw; the
    // counters would flatter the server if only throws counted. A tool that
    // translated an error noted it in the scope; a refusal has no exception.
    return result.isError
      ? finish(
          "error",
          result,
          scope.failure ?? { error_class: ERROR_RESULT_CLASS },
        )
      : finish("ok", result);
  } catch (error) {
    if (error instanceof NoLatestRunError)
      return finish(
        "error",
        {
          isError: true,
          content: [{ type: "text", text: prefixedErrorText(error.message) }],
        },
        toolFailureOf(error),
      );
    // The app data handlers throw rather than return `isError`, so this is
    // where their 404s and rate limits get the same typed treatment and
    // prefix the text tools give themselves.
    return finish(
      "error",
      {
        isError: true,
        content: [
          {
            type: "text",
            text: toolErrorText(error, { context: `run ${name}` }),
          },
        ],
      },
      toolFailureOf(error),
    );
  }
}

/**
 * How long a 2026-07-28 caller may cache the cacheable results (`ttlMs`).
 * The advertised surface is static per deployment — tools, prompts, and the
 * app resources only change on a redeploy. Five minutes, not an hour: a
 * client honouring an hour kept the old schemas long after a deploy, so a
 * new argument looked unpublished. `cacheScope` is left on
 * the SDK's conservative `private` default: `/mcp` can sit behind
 * `MCP_AUTH_TOKEN`, and an authed response has no business in a shared cache.
 */
const STATIC_SURFACE_TTL_MS = 5 * 60 * 1000;

/** What a request's envelope says about its client. A 2025-era one has none. */
function requestClient(
  rawEnvelope: unknown,
  era: RequestEra,
): NonNullable<DispatchOptions["client"]> & { era: RequestEra } {
  // The shipped envelope type is `{}`, so the reserved keys are read by name.
  const envelope = rawEnvelope as Record<string, unknown> | undefined;
  const capabilities = envelope?.[CLIENT_CAPABILITIES_META_KEY];
  const info = envelope?.[CLIENT_INFO_META_KEY] as
    | { name?: unknown; version?: unknown }
    | undefined;
  return {
    era,
    rendersApps: clientSupportsMcpApps(capabilities),
    elicitation: clientSupportsFormElicitation(capabilities),
    extensions: clientExtensionNames(capabilities),
    name: typeof info?.name === "string" ? info.name : undefined,
    version: typeof info?.version === "string" ? info.version : undefined,
  };
}

/**
 * The server for one request. `era` is the SDK's name for the request's
 * protocol era: `legacy` for a 2025-era request, which the endpoint serves
 * statelessly so claude.ai can load the MCP Apps. That path skips the
 * `Mcp-Method`/`Mcp-Name` header check, so on it `tools/list` leaves out
 * every write tool and `tools/call` refuses one.
 */
export function createServer({
  era = "modern",
}: {
  era?: RequestEra;
} = {}): Server {
  const legacy = era === "legacy";
  const noteRead = (method: ReadMethod, name: string, envelope: unknown) => {
    const client = requestClient(envelope, era);
    recordSurfaceRead({
      method,
      name,
      era,
      client_name: client.name,
      client_version: client.version,
    });
  };
  const server = new Server(SERVER_INFO, {
    // Built here rather than as a constant: the text names the configured
    // time zone, which is read at serve time like every other tool's.
    // createServer runs per HTTP request, so a zone resolved after startup
    // (athleteTimeZone.ts) reaches the next server/discover.
    instructions: serverInstructions(getTimeZone()),
    capabilities: {
      tools: {},
      resources: {},
      prompts: {},
      // Static argument suggestions for prompts (race distance, review
      // length); see completePromptArgument.
      completions: {},
      // No `logging`: the 2026-07-28 revision deprecates it (SEP-2577), and
      // the per-call record it carried is the operator's stderr line, with
      // nothing in it the caller does not already know (#72).
    },
    cacheHints: {
      "tools/list": { ttlMs: STATIC_SURFACE_TTL_MS },
      "prompts/list": { ttlMs: STATIC_SURFACE_TTL_MS },
      "resources/list": { ttlMs: STATIC_SURFACE_TTL_MS },
      "resources/read": { ttlMs: STATIC_SURFACE_TTL_MS },
      "server/discover": { ttlMs: STATIC_SURFACE_TTL_MS },
    },
  });

  // Skills over MCP (#527) need the 2026-07-28 revision, so a 2025-era
  // request gets neither the extension nor its methods.
  if (!legacy) {
    registerSkills(
      server,
      { ttlMs: STATIC_SURFACE_TTL_MS, cacheScope: "private" },
      (uri, envelope) => noteRead("skills/get", uri, envelope),
    );
  }

  // The SDK's result types spell out every reserved `_meta` envelope key,
  // which the Record-typed schema/meta tables here cannot satisfy
  // structurally; the wire shape these serialize to is what the integration
  // suite asserts, so the casts below are confined to this seam.
  server.setRequestHandler("tools/list", async () => ({
    tools: (legacy
      ? READ_ONLY_TOOL_DEFS
      : TOOL_DEFS) as unknown as ListToolsResult["tools"],
  }));

  server.setRequestHandler("prompts/list", async () => ({
    prompts: listPrompts(),
  }));

  server.setRequestHandler("prompts/get", async (request, ctx) => {
    const { name, arguments: args } = request.params;
    const prompt = getPrompt(name, args);
    noteRead("prompts/get", name, ctx.mcpReq.envelope);
    return prompt;
  });

  server.setRequestHandler("completion/complete", async (request) => {
    const { ref, argument } = request.params;
    const values =
      ref.type === "ref/prompt"
        ? completePromptArgument(ref.name, argument.name, argument.value)
        : [];
    return { completion: { values, total: values.length, hasMore: false } };
  });

  server.setRequestHandler("tools/call", async (request, ctx) => {
    const { name, arguments: args } = request.params;
    const result = await dispatchToolCall(name, args, {
      signal: ctx.mcpReq.signal,
      readOnly: legacy,
      // `ctx.mcpReq.notify` is already scoped to this request, which is what
      // lets the transport put the notification on the same SSE stream the
      // response will arrive on.
      progress: createProgressReporter(
        ctx.mcpReq._meta?.progressToken,
        (notification) => ctx.mcpReq.notify(notification),
      ),
      client: requestClient(ctx.mcpReq.envelope, era),
      trace: parseTraceparent(
        (ctx.mcpReq._meta as Record<string, unknown> | undefined)?.[
          TRACEPARENT_META_KEY
        ],
      ),
      input: {
        responses: ctx.mcpReq.inputResponses,
        requestState: (() => {
          const state = ctx.mcpReq.requestState();
          return typeof state === "string" ? state : undefined;
        })(),
      },
    });
    if (result.inputRequired) return result.inputRequired;
    // The era-aware projection (SEP-2106 §4.3 text auto-append; identity for
    // this server's always-text, object-structured results) lives in the SDK
    // codec — low-level tools/call handlers route through it themselves.
    // `ToolCallResult.content` is typed `{ type: string }` for the handler
    // table's sake; every emitted block is a spec text block.
    const { attachments, ...rest } = result;
    const wire = attachments
      ? { ...rest, content: [...rest.content, ...attachments] }
      : rest;
    return server.projectCallToolResult(
      wire as unknown as CallToolResult,
      TOOL_DEFS.find((tool) => tool.name === name)?.outputSchema,
    );
  });

  server.setRequestHandler("resources/list", async () => ({
    resources: APP_RESOURCES.map((resource) => ({
      uri: resource.uri,
      name: resource.name,
      title: resource.title,
      mimeType: MCP_APP_MIME_TYPE,
      _meta: appResourceMeta(resource),
    })) as unknown as ListResourcesResult["resources"],
  }));

  server.setRequestHandler("resources/read", async (request, ctx) => {
    const { uri } = request.params;
    const noteServed = (name: string) =>
      noteRead("resources/read", name, ctx.mcpReq.envelope);
    const skillFile = await readSkillFile(uri, legacy);
    if (skillFile) {
      noteServed(skillFile.uri);
      return { contents: [skillFile] } as unknown as ReadResourceResult;
    }
    if (isRouteExportUri(uri)) {
      const file = await readRouteExport(uri, getIntervalsApiKey());
      if (!file) throw new ResourceNotFoundError(uri);
      // Not the uri, which holds the route's id.
      noteServed("route-export");
      return { contents: [file] } as unknown as ReadResourceResult;
    }
    const resource = APP_RESOURCES.find((r) => r.uri === uri);
    if (!resource) {
      // The typed error serialises as Invalid Params (-32602), where the
      // 2026-07-28 revision moved resource-not-found.
      throw new ResourceNotFoundError(uri);
    }
    const html = await fs.readFile(resource.htmlPath, "utf-8");
    noteServed(resource.name);
    return {
      contents: [
        {
          uri,
          mimeType: MCP_APP_MIME_TYPE,
          text: resource.view
            ? html.replace("<html", `<html data-view="${resource.view}"`)
            : html,
          _meta: appResourceMeta(resource),
        },
      ],
    } as unknown as ReadResourceResult;
  });

  return server;
}
