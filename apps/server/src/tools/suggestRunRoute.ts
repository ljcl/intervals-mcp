import { z } from "zod";
import { getHomeStart, getOrsApiKey, getTimeZone } from "../config";
import { type Place } from "../orsClient";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import { storeSuggestedRoute } from "../routeBuilder";
import { climbPerKm, type RouteCandidate } from "../routeCandidates";
import { scoreLosses } from "../routeScore";
import {
  loadRouteSuggestions,
  RouteSuggestionError,
  type RouteSuggestions,
  type SuggestionEnv,
} from "../routeSuggestions";
import { dateInputSchema, todayLocal } from "../utils/localDate";
import { READ_ONLY } from "./_annotations";
import { noteToolFailure, toolErrorText } from "./_errors";
import { RouteSuggestionsOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "suggest-run-route";

const description = `
Suggests where to run a planned run from the intervals.icu calendar: the
athlete's past runs from that start that fit the distance and terrain,
plus a new route from OpenRouteService, for "where should I run tomorrow?", "plan routes for this
week's runs" or "a run along the harbour". For a map, use
view-route-suggestions; its result has this text too.

Pass what the planned run says: start and end as a place with its city
("Embarcadero, San Francisco") or "lat,lng", via as an ordered list;
terrain flat for intervals or fartlek, hill-repeats for hill sprints,
rolling or hilly as planned; prefer waterfront for a run by the water.
The result starts each run with its calendar description: if that names a
place or terrain you did not pass, call again with it. When a planned
run's name and stored distance disagree, pass date and distanceKm.

Notes:
- Without start: HOME_START, else the usual start of recent GPS runs.
- Without ORS_API_KEY: past runs and stitched routes only, and no place
  lookup (pass lat,lng).
- Crossings, main roads, parks, the waterfront and paths come from a
  server OpenStreetMap index (25 km around HOME_START).
- Routes are scored 0-100 (see score_breakdown); the best 3 come back.
  Lines many past runs follow, and saved corridors, score higher.
- prefer waterfront: the water's edge scores higher, and a new loop takes
  the shortest streets to the water, follows it as far as the distance
  allows (along a saved corridor near the start), then comes back.
- With via: past runs passing every via in order, and a route stitched
  from past runs between them. A via matching only a suburb is refused.
- A week of runs shares one routing budget; later runs may get past runs
  only, with a warning.
`;

const placeText = z.string().trim().min(2).max(120);
const placeInput = (text: string) => placeText.optional().describe(text);
/** Via points one call may name; each is looked up and routed through. */
const MAX_VIA = 5;
const viaList = z.array(placeText).min(1).max(MAX_VIA);

/** A host still holding the string-only `via` schema sends a list as its JSON text. */
function viaFromText(text: string): unknown {
  if (!text.startsWith("[")) return [text];
  try {
    return JSON.parse(text);
  } catch {
    return [text];
  }
}

const inputSchema = z.object({
  date: dateInputSchema
    .optional()
    .describe("First day to look for a planned run, YYYY-MM-DD; default today"),
  days: z
    .number()
    .int()
    .min(1)
    .max(7)
    .default(1)
    .describe(
      "1 for the first planned run on or after date; up to 7 for every planned run in that many days, with different routes for each",
    ),
  distanceKm: z
    .number()
    .positive()
    .max(100)
    .optional()
    .describe(
      "Distance to plan for in km. With date or days above 1 it overrides the planned run's stored distance (every run in the window); without date it plans a one-off run today",
    ),
  start: placeInput(
    "Where the run starts: a place with its city, or lat,lng; default the athlete's usual start",
  ),
  end: placeInput(
    "Where a point-to-point run ends: a place with its city, or lat,lng",
  ),
  via: z
    .union([placeText.transform(viaFromText).pipe(viaList), viaList])
    .optional()
    .describe(
      "A place the route must pass, or a list passed in that order: each a place with its city, lat,lng, or a saved corridor's name (list-corridors), run end to end",
    ),
  shape: z
    .enum(["loop", "out-and-back", "point-to-point"])
    .optional()
    .describe("Default loop, or point-to-point when end is given"),
  terrain: z
    .enum(["any", "flat", "rolling", "hilly", "hill-repeats"])
    .default("any")
    .describe(
      "flat for intervals or fartlek; hill-repeats finds a 60-200 m stretch at 5-12%; rolling or hilly as planned",
    ),
  prefer: z
    .enum(["waterfront"])
    .optional()
    .describe(
      "waterfront: favour the water's edge (coastline, harbour, lake, river bank); a new loop runs along it",
    ),
});

type SuggestRunRouteInput = z.infer<typeof inputSchema>;

/** How the start was chosen, as the text and the card say it. */
export const START_SOURCE = {
  argument: "given",
  env: "HOME_START",
  inferred: "inferred from recent runs",
} as const;

/** Said wherever suggestions are shown without ORS_API_KEY. */
export const NO_ORS_NOTE =
  "New routes need ORS_API_KEY; without it nothing is routed, so only your past runs and saved corridors were offered.";

function km(meters: number): string {
  return (meters / 1000).toFixed(1);
}

function signedKm(meters: number): string {
  return `${meters >= 0 ? "+" : "-"}${km(Math.abs(meters))}`;
}

/** About 100 m: enough to place a start, not a front door. */
const round3 = (value: number) => Math.round(value * 1e3) / 1e3;

const place = (p: Place) => ({
  label: p.label,
  lat: round3(p.point[0]),
  lng: round3(p.point[1]),
});

/**
 * Stores every candidate that is not a past run so stitch-route, view-route-map and
 * export-route can use it by route_id. A store that cannot write (a
 * read-only volume) leaves the id out rather than failing the suggestion.
 */
export async function storeGeneratedCandidates(
  s: RouteSuggestions,
): Promise<Map<RouteCandidate, string>> {
  const ids = new Map<RouteCandidate, string>();
  for (const run of s.runs) {
    for (const c of run.candidates) {
      if (c.kind === "past") continue;
      try {
        ids.set(
          c,
          await storeSuggestedRoute({
            name: `${run.name} ${run.date}: ${c.name}`,
            track: c.track,
            climb_m: c.climb_m,
            path_share: c.path_share,
            shape: c.shape,
            sections: c.sections,
          }),
        );
      } catch {
        // The suggestion stands without an id.
      }
    }
  }
  return ids;
}

/** The tool's structured result: no geometry (the app gets that). */
export function toStructured(
  s: RouteSuggestions,
  routeIds: ReadonlyMap<RouteCandidate, string> = new Map(),
) {
  return {
    count: s.runs.length,
    generation_available: s.generation_available,
    runs: s.runs.map((run) => ({
      event_id: run.event_id,
      date: run.date,
      name: run.name,
      description: run.description,
      distance_m: Math.round(run.distance_m),
      distance_source: run.distance_source,
      start: {
        label: run.start.label,
        lat: round3(run.start.point[0]),
        lng: round3(run.start.point[1]),
        source: run.start.source,
        history_runs: run.start.history_runs,
      },
      end: run.end ? place(run.end) : null,
      // The first via point, as before via took a list; via_points has them all.
      via: run.via[0] ? place(run.via[0]) : null,
      via_points: run.via.map((p) => ({
        ...place(p),
        corridor: p.corridor ?? null,
      })),
      shape: run.shape,
      terrain: run.terrain,
      prefer: run.prefer,
      routes_note: run.routes_note,
      candidates: run.candidates.map((c) => ({
        // Stitched goes out as generated: a new kind breaks hosts holding the old tool list (outputSchemaCompat.test.ts).
        kind: c.kind === "past" ? ("past" as const) : ("generated" as const),
        activity_id: c.activity_id,
        name: c.name,
        date: c.date,
        shape: c.shape,
        route_id: routeIds.get(c) ?? null,
        distance_m: Math.round(c.distance_m),
        distance_diff_m: Math.round(c.distance_m - run.distance_m),
        climb_m: Math.round(c.climb_m),
        climb_per_km: Math.round(climbPerKm(c.climb_m, c.distance_m) * 10) / 10,
        path_share:
          c.path_share === null ? null : Math.round(c.path_share * 100) / 100,
        history_share:
          c.history_share === undefined
            ? null
            : Math.round(c.history_share * 100) / 100,
        crossings_per_km: c.crossings_per_km,
        signals_per_km: c.signals_per_km ?? null,
        main_road_km: c.main_road_km ?? null,
        green_share: c.green_share ?? null,
        park_share: c.park_share ?? null,
        waterfront_share: c.waterfront_share ?? null,
        score: c.score ?? 0,
        score_breakdown: c.score_breakdown ?? {
          paths: null,
          known_lines: null,
          crossings: null,
          main_roads: null,
          backtracking: null,
          green: null,
          fit: null,
          waterfront: null,
          recency: 0,
        },
        known_share: c.known_share ?? 0,
        frequent_share: c.frequent_share ?? 0,
        retraced_km: c.retraced_km ?? 0,
        notes: c.notes ?? [],
        hill: c.hill,
        summary: c.summary,
      })),
      warnings: run.warnings,
    })),
    warnings: s.warnings,
  };
}

function lines(structured: ReturnType<typeof toStructured>): string[] {
  const out: string[] = [];
  for (const run of structured.runs) {
    const source =
      run.distance_source === "event" ? "from the event" : "as asked";
    out.push(`${run.date}: ${run.name} (${km(run.distance_m)} km, ${source})`);
    if (run.description)
      out.push(`  Plan: ${run.description.replace(/\s+/g, " ").slice(0, 300)}`);
    out.push(`Start: ${run.start.label} (${START_SOURCE[run.start.source]})`);
    if (run.prefer) out.push(`Prefer: ${run.prefer}`);
    if (run.end) out.push(`End: ${run.end.label}`);
    if (run.via_points.length > 0)
      out.push(
        `Via: ${run.via_points
          .map((p) =>
            p.corridor
              ? `${p.label} (corridor${p.corridor.reversed ? ", reversed" : ""})`
              : p.label,
          )
          .join(", then ")}`,
      );
    run.candidates.forEach((c, i) => {
      const head =
        c.kind === "past"
          ? `Past run ${c.date} (${c.activity_id})`
          : c.route_id
            ? `${c.name} (route ${c.route_id})`
            : c.name;
      const crossings =
        c.crossings_per_km === null
          ? ""
          : `, ${c.crossings_per_km} crossings/km`;
      const signals =
        c.signals_per_km === null ? "" : `, ${c.signals_per_km} signals/km`;
      const roads =
        c.main_road_km === null ? "" : `, ${c.main_road_km} km on main roads`;
      const pct = (share: number) => `${Math.round(share * 100)}%`;
      const green =
        c.waterfront_share !== null && c.park_share !== null
          ? `, ${pct(c.waterfront_share)} on waterfront, ${pct(c.park_share)} by parks`
          : c.green_share === null
            ? ""
            : `, ${pct(c.green_share)} by parks or water`;
      const paths =
        c.path_share === null
          ? ""
          : `, ${Math.round(c.path_share * 100)}% on paths`;
      const own =
        c.history_share === null
          ? ""
          : `, ${Math.round(c.history_share * 100)}% from your runs`;
      const tail =
        c.kind === "past"
          ? `${paths}${green}, ${c.shape}. ${c.summary}`
          : `${paths}${green}${own}, ${c.summary}`;
      const losses = scoreLosses(c.score_breakdown, run.prefer);
      const score = `, score ${c.score}${
        losses.length > 0
          ? ` (lost: ${losses.map((l) => `${l.label} ${Math.round(l.points)}`).join(", ")})`
          : ""
      }`;
      out.push(
        `${i + 1}. ${head}: ${km(c.distance_m)} km (${signedKm(c.distance_diff_m)} km), ${c.climb_m} m climb${score}${crossings}${signals}${roads}${tail}`,
      );
      if (c.hill)
        out.push(
          `   Hill for repeats: ${c.hill.length_m} m at ${c.hill.grade_pct}%, from ${km(c.hill.start_m)} km`,
        );
      for (const note of c.notes) out.push(`   Note: ${note}`);
    });
    if (run.candidates.length === 0) out.push("No candidate routes.");
    if (run.routes_note) out.push(`Note: ${run.routes_note}`);
    for (const warning of run.warnings) out.push(`Warning: ${warning}`);
    out.push("");
  }
  for (const warning of structured.warnings) out.push(`Warning: ${warning}`);
  if (!structured.generation_available) out.push(NO_ORS_NOTE);
  return out;
}

/** Config the engine needs, read once per call. */
export function routeSuggestionEnv(): SuggestionEnv {
  return {
    orsKey: getOrsApiKey(),
    homeStart: getHomeStart(),
    today: todayLocal(getTimeZone()),
  };
}

export const suggestRunRouteTool = {
  name,
  title: "Route suggestions",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: RouteSuggestionsOutputSchema,
  execute: async (
    args: SuggestRunRouteInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    try {
      const suggestions = await loadRouteSuggestions(
        apiKey,
        args,
        routeSuggestionEnv(),
        progress,
      );
      const structured = toStructured(
        suggestions,
        await storeGeneratedCandidates(suggestions),
      );
      warnOnSchemaDrift(name, RouteSuggestionsOutputSchema, structured);
      return {
        content: [
          { type: "text" as const, text: lines(structured).join("\n").trim() },
        ],
        structuredContent: structured,
      };
    } catch (error) {
      if (error instanceof RouteSuggestionError) {
        noteToolFailure(error);
        return {
          content: [{ type: "text" as const, text: `❌ ${error.message}` }],
          isError: true,
        };
      }
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, { context: "suggest a run route" }),
          },
        ],
        isError: true,
      };
    }
  },
};
