import { z } from "zod";
import { achievementLabel, achievementTypes } from "../achievements";
import { getTimeZone } from "../config";
import { formatDuration, STRAVA_STUB_NOTE } from "../formatters";
import {
  type IntervalsActivity,
  listActivities as listActivitiesClient,
  searchActivities as searchActivitiesClient,
} from "../intervalsClient";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import { isRepSession } from "../repSession";
import {
  emptyWindowsNote,
  HISTORY_WINDOW_DAYS,
  MAX_HISTORY_WINDOWS,
  readHistoryWindows,
} from "../utils/historyWindows";
import {
  addDays,
  dateInputSchema,
  todayLocal,
  validateRange,
} from "../utils/localDate";
import {
  isIndoor,
  isPaceActivity,
  matchesTypeFilter,
  paceFromDistanceTime,
  sportSpeed,
} from "../utils/running";
import { READ_ONLY } from "./_annotations";
import { prefixedErrorText, toolErrorText } from "./_errors";
import { RESPONSE_BUDGET_CHARS, responseSize } from "./_responseBudget";
import { ActivityListOutputSchema, warnOnSchemaDrift } from "./outputs";

const name = "list-activities";

const description = `
Lists intervals.icu activities in a local date range, newest first, for
"what did I do last week?", "which runs did I do this month?", "every run
over 25 km", "which races have I done?", "my five longest runs" or "what is
that run's id?". Start here: each entry carries the activity id that every per-activity tool needs,
plus distance, time, pace (per km for runs, per 100 m for swims) or speed
(km/h for other sports), heart rate, training load, interval reps, and the
types of any best or threshold rise intervals.icu marked (get-activity has
the detail).

For the most recent run, pass id "latest" to the per-activity tool instead
of listing first; type "runs" lists runs only.

search finds activities by text in the name or description, or by #tag,
across all history (for example "when did I last run the club 10K?").
textContains finds text in the name or the description inside the date
window (for example "which runs did I note knee pain in?"). With either, a match
in the description comes with an excerpt.
allHistory reads back year by year instead of a window, until two years in a
row are empty (history_note says where it stopped). Use it with the distance,
race, gear and indoor filters, or sort "longest" with a limit, rather than
paging and filtering rows yourself. For the fastest, use get-best-efforts.

For totals over any dates, for runs or for every sport, use
get-athlete-stats instead of adding up this list; for weekly volume trends,
get-training-load.

Notes:
- Without search or allHistory, defaults to the last 28 days ending today,
  and a range cannot exceed 366 days.
- race finds only activities marked as a race in intervals.icu.
- An activity synced from Strava (source STRAVA) is a stub: intervals.icu has
  no more detail for it through this API.
`;

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 200;

const inputSchema = z.object({
  oldest: dateInputSchema
    .optional()
    .describe(
      "Inclusive lower bound (YYYY-MM-DD). Defaults to newest minus 27 days. Cannot be combined with allHistory.",
    ),
  newest: dateInputSchema
    .optional()
    .describe("Inclusive upper bound (YYYY-MM-DD). Defaults to today."),
  type: z
    .string()
    .optional()
    .describe(
      'Activity type filter, case-insensitive: "runs" for Run, TrailRun and VirtualRun, one type ("Ride"), or a comma-separated list ("Run, Hike").',
    ),
  nameContains: z
    .string()
    .optional()
    .describe("Case-insensitive substring match against the activity name."),
  textContains: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe(
      "Case-insensitive substring match against the activity name or description, in the date window. Not used with search.",
    ),
  search: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe(
      'Search all history instead of a date window: text in the name or description (case-insensitive), or "#tag" for an exact tag. type, oldest and newest still filter the matches.',
    ),
  allHistory: z
    .boolean()
    .default(false)
    .describe(
      "Read back from newest instead of from oldest, until two years in a row have no activity (at most 20 years). search already covers all history.",
    ),
  minDistanceKm: z
    .number()
    .min(0)
    .optional()
    .describe(
      "Only activities at least this long, km. An activity with no distance never matches.",
    ),
  maxDistanceKm: z
    .number()
    .positive()
    .optional()
    .describe(
      "Only activities at most this long, km. An activity with no distance never matches.",
    ),
  race: z
    .boolean()
    .optional()
    .describe(
      "true for races only, false to leave races out. Omit for both. A race is one marked as a race in intervals.icu.",
    ),
  gearId: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "Only activities with this gear (shoes or bike): a gear id from list-gear.",
    ),
  indoor: z
    .boolean()
    .optional()
    .describe(
      "true for indoor activities only (treadmill, trainer), false for outdoor only. Omit for both.",
    ),
  sort: z
    .enum(["newest", "longest"])
    .default("newest")
    .describe(
      'Order of the list: "newest" first, or "longest" distance first over the whole window or history.',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_LIMIT)
    .default(DEFAULT_LIMIT)
    .describe(
      `Max activities to return, 1 to ${MAX_LIMIT} (default ${DEFAULT_LIMIT}).`,
    ),
});

type ListActivitiesInput = z.input<typeof inputSchema>;
type ListSort = z.infer<typeof inputSchema>["sort"];

/** The most matches search-full is asked for, and the cap the text warns about. */
const SEARCH_RESULT_CAP = 200;
/** Characters of description kept on each side of a match. */
const EXCERPT_CONTEXT_CHARS = 60;

export interface ActivitySummaryEntry {
  id: string;
  date: string;
  start_local: string;
  type: string;
  name: string;
  distance_km: number | null;
  moving_time_s: number;
  moving_time: string;
  pace_min_per_km: string | null;
  pace_min_per_100m: string | null;
  speed_kmh: number | null;
  average_hr: number | null;
  load: number | null;
  calories: number | null;
  gear_id: string | null;
  source: string | null;
  is_strava_stub: boolean;
  tags: string[];
  race: boolean;
  achievement_types: string[];
  interval_summary: string[];
  /** Set with textContains or a text search when the description has the text
   * and the name does not: the text around the first match. */
  description_excerpt?: string;
}

/** Distance in km at 2 dp, null for none: the figure listed and filtered on. */
function distanceKmOf(a: IntervalsActivity): number | null {
  const distanceM = a.distance ?? 0;
  return distanceM > 0 ? Math.round((distanceM / 1000) * 100) / 100 : null;
}

/** Maps one raw intervals.icu activity to the compact list entry. Exported for direct testing. */
export function mapActivitySummary(a: IntervalsActivity): ActivitySummaryEntry {
  const type = a.type ?? "Workout";
  const distanceM = a.distance ?? 0;
  const movingTimeS = a.moving_time ?? 0;

  const pace = isPaceActivity(type)
    ? paceFromDistanceTime(distanceM, movingTimeS)
    : null;
  const speed = sportSpeed(type, distanceM, movingTimeS);

  return {
    id: a.id,
    date: a.start_date_local.split("T")[0] ?? a.start_date_local,
    start_local: a.start_date_local,
    type,
    name: a.name ?? type,
    distance_km: distanceKmOf(a),
    moving_time_s: movingTimeS,
    moving_time: formatDuration(movingTimeS),
    pace_min_per_km: pace,
    pace_min_per_100m: speed.pace_min_per_100m,
    speed_kmh: speed.speed_kmh,
    average_hr: a.average_heartrate ?? null,
    load: a.icu_training_load ?? null,
    calories: a.calories ?? null,
    gear_id: a.gear?.id ?? null,
    source: a.source ?? null,
    is_strava_stub: a.source === "STRAVA",
    tags: a.tags ?? [],
    race: a.race ?? false,
    achievement_types: achievementTypes(a.icu_achievements),
    interval_summary: a.interval_summary ?? [],
  };
}

interface ActivityListResponse {
  oldest: string;
  newest: string;
  count: number;
  matched: number;
  truncated: boolean;
  search: string | null;
  sort: ListSort;
  /** Only with allHistory: how far back the read went and why it stopped. */
  history_note: string | null;
  /** Strava stubs left out because they lack a field a filter needs. */
  strava_unchecked: number;
  units: {
    distance: "km";
    pace: "min/km";
    swim_pace: "min/100m";
    speed: "km/h";
    time: "s";
    hr: "bpm";
  };
  activities: ActivitySummaryEntry[];
}

/** Lower case with every whitespace run as one space, for matching only. */
function foldText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ");
}

/**
 * Where `needle` (already folded) first falls in `text`, as the folded text
 * around it with an ellipsis on each cut side, or null when it is absent.
 * Exported for direct testing.
 */
export function textExcerpt(
  text: string,
  needle: string,
  contextChars = EXCERPT_CONTEXT_CHARS,
): string | null {
  const folded = foldText(text).trim();
  const at = folded.indexOf(needle);
  if (at < 0) return null;
  // Show the original case: fold only the whitespace for the shown text.
  const shown = text.replace(/\s+/g, " ").trim();
  const start = Math.max(0, at - contextChars);
  const end = Math.min(shown.length, at + needle.length + contextChars);
  return `${start > 0 ? "..." : ""}${shown.slice(start, end)}${end < shown.length ? "..." : ""}`;
}

/** Interval groups of 2 or more reps ("10x 4m57s 175bpm"); a group whose
 * count does not parse is left out. Exported for direct testing. */
export function repeatedIntervals(summary: string[]): string[] {
  return summary.filter((s) => Number(/^\s*(\d+)x\s/.exec(s)?.[1]) >= 2);
}

function formatActivityLine(entry: ActivitySummaryEntry): string {
  const parts: string[] = [];
  if (entry.distance_km != null)
    parts.push(`${entry.distance_km.toFixed(2)} km`);
  parts.push(entry.moving_time);
  if (entry.pace_min_per_km != null) parts.push(`${entry.pace_min_per_km} /km`);
  if (entry.pace_min_per_100m != null)
    parts.push(`${entry.pace_min_per_100m} /100m`);
  if (entry.speed_kmh != null) parts.push(`${entry.speed_kmh} km/h`);
  if (entry.average_hr != null)
    parts.push(`HR ${Math.round(entry.average_hr)}`);
  if (entry.load != null) parts.push(`load ${Math.round(entry.load)}`);
  if (entry.calories != null) parts.push(`${Math.round(entry.calories)} kcal`);
  const reps = isRepSession({
    distance: entry.distance_km && entry.distance_km * 1000,
    moving_time: entry.moving_time_s,
    interval_summary: entry.interval_summary,
  })
    ? repeatedIntervals(entry.interval_summary)
    : [];
  if (reps.length > 0) parts.push(`reps: ${reps.join("; ")}`);
  const types = entry.achievement_types;
  if (types.length > 0)
    parts.push(
      `${types.length === 1 ? "achievement" : "achievements"}: ${types.map((t) => achievementLabel(t, entry.type)).join(", ")}`,
    );
  const line = `${entry.date} ${entry.type} ${entry.name}, ${parts.join(", ")} [${entry.id}]`;
  return entry.description_excerpt
    ? `${line}\n  description: "${entry.description_excerpt}"`
    : line;
}

interface ListTextOptions {
  /** The page was cut below `limit` to fit the response budget. */
  budgetCut?: boolean;
  /** Scope shown in a search header; defaults to "all history". */
  windowLabel?: string;
  /** The caller gave `oldest` with a search, so a paging hint keeps it. */
  keepOldest?: boolean;
  /** The list read all history, so a paging hint keeps `allHistory`. */
  allHistory?: boolean;
  /** Every filter in effect as `name: value`, repeated in the paging hint. */
  filters?: string[];
  /** The page is at the largest `limit`, so a hint cannot raise it. */
  atMaxLimit?: boolean;
  /** Extra lines after the activities, before the budget and paging lines. */
  notes?: string[];
}

/** The line that names the call for the matches a cut page left out. */
function pagingHint(
  response: ActivityListResponse,
  options: ListTextOptions,
  last: ActivitySummaryEntry,
): string {
  const { search, sort, oldest, count, matched } = response;
  const filters = [
    ...(search ? [`search: ${JSON.stringify(search)}`] : []),
    ...(options.filters ?? []),
    ...(options.allHistory ? ["allHistory: true"] : []),
  ];

  if (sort === "longest") {
    // A date cannot page this order, so none is named.
    const ways = [
      ...(options.budgetCut || options.atMaxLimit
        ? []
        : [`raise limit (up to ${MAX_LIMIT})`]),
      last.distance_km == null
        ? "narrow the filters"
        : "narrow the filters (a lower maxDistanceKm reaches the shorter ones)",
    ];
    return `The ${matched - count} matches not shown are no longer than these. To see them, ${ways.join(" or ")}, over the same dates, with ${[...filters, 'sort: "longest"'].join(", ")}.`;
  }

  // Newest first, so what was cut is older.
  const keepOldest = search ? options.keepOldest : !options.allHistory;
  const call = [
    ...filters,
    ...(keepOldest ? [`oldest: ${oldest}`] : []),
    `newest: ${last.date}`,
  ].join(", ");
  return `For the ${matched - count} older matches, call again with ${call}.`;
}

/** Builds the tool's text response. Exported for direct testing. */
export function formatActivityListText(
  response: ActivityListResponse,
  options: ListTextOptions = {},
): string {
  const { oldest, newest, count, matched, truncated } = response;
  const summary = truncated
    ? `showing ${count} of ${matched}, truncated`
    : `showing ${count} of ${matched}`;
  const scope = response.search
    ? `Activities matching ${JSON.stringify(response.search)} (${options.windowLabel ?? "all history"})`
    : `Activities ${oldest} to ${newest}`;
  const order = response.sort === "longest" ? ", longest first" : "";
  const lines = [`${scope}${order}: ${summary}`];

  if (matched === 0 && options.filters?.length)
    lines.push(`No activity matched ${options.filters.join(", ")}.`);

  for (const entry of response.activities)
    lines.push(formatActivityLine(entry));

  if (response.history_note) lines.push(response.history_note);
  for (const note of options.notes ?? []) lines.push(note);

  if (options.budgetCut)
    lines.push(
      "Fewer than limit were returned to stay under the response size limit.",
    );
  const last = response.activities.at(-1);
  if (truncated && last) lines.push(pagingHint(response, options, last));

  if (response.activities.some((entry) => entry.is_strava_stub)) {
    lines.push(STRAVA_STUB_NOTE);
  }

  return lines.join("\n");
}

type RowFilters = Pick<
  ListActivitiesInput,
  | "type"
  | "nameContains"
  | "textContains"
  | "minDistanceKm"
  | "maxDistanceKm"
  | "race"
  | "gearId"
  | "indoor"
>;

/** The filters in effect as `name: value`, for the hint and the no-match line. */
function describeFilters(filters: RowFilters): string[] {
  return Object.entries(filters).flatMap(([key, value]) =>
    value === undefined || value === ""
      ? []
      : [`${key}: ${JSON.stringify(value)}`],
  );
}

/**
 * Applies every filter; `excerpts` holds the description matches by id. A
 * Strava stub that lacks a field a filter needs is neither a match nor a
 * miss: it is left out and counted in `stravaUnchecked`.
 */
function filterActivities(
  activities: IntervalsActivity[],
  filters: RowFilters,
): {
  filtered: IntervalsActivity[];
  excerpts: Map<string, string>;
  stravaUnchecked: number;
} {
  const { type, minDistanceKm, maxDistanceKm, race, gearId, indoor } = filters;
  const nameNeedle = filters.nameContains?.toLowerCase();
  const textNeedle = filters.textContains && foldText(filters.textContains);
  const excerpts = new Map<string, string>();
  let stravaUnchecked = 0;

  const filtered = activities.filter((a) => {
    let unknown = false;
    const fails = (field: unknown, passes: boolean): boolean => {
      if (field == null && a.source === "STRAVA") {
        unknown = true;
        return false;
      }
      return !passes;
    };
    if (type && fails(a.type, matchesTypeFilter(a.type ?? "", type)))
      return false;
    if (minDistanceKm != null || maxDistanceKm != null) {
      const km = distanceKmOf(a);
      const inBand =
        km != null &&
        km >= (minDistanceKm ?? 0) &&
        km <= (maxDistanceKm ?? Number.POSITIVE_INFINITY);
      if (fails(km, inBand)) return false;
    }
    if (race != null && fails(a.race, (a.race ?? false) === race)) return false;
    if (gearId && fails(a.gear?.id, a.gear?.id === gearId)) return false;
    if (indoor != null && fails(a.trainer, isIndoor(a) === indoor))
      return false;
    const name = a.name ?? "";
    if (nameNeedle && fails(a.name, name.toLowerCase().includes(nameNeedle)))
      return false;
    if (textNeedle && !foldText(name).includes(textNeedle)) {
      const excerpt = textExcerpt(a.description ?? "", textNeedle);
      if (fails(a.description, excerpt != null)) return false;
      if (excerpt != null) excerpts.set(a.id, excerpt);
    }
    if (unknown) stravaUnchecked += 1;
    return !unknown;
  });
  return { filtered, excerpts, stravaUnchecked };
}

/**
 * Why each found row matched when its name does not show it: search-full
 * reads the description too (docs/api-notes.md). A row with the text in
 * neither keeps its place with no excerpt, and a tag search has none.
 */
function searchExcerpts(
  found: IntervalsActivity[],
  search: string,
): Map<string, string> {
  const needle = foldText(search).trim();
  if (!needle || needle.startsWith("#")) return new Map();
  return new Map(
    found.flatMap((a): [string, string][] => {
      if (foldText(a.name ?? "").includes(needle)) return [];
      const excerpt = textExcerpt(a.description ?? "", needle);
      return excerpt === null ? [] : [[a.id, excerpt]];
    }),
  );
}

/** Reads all history back from `newest`, with what the read covered. */
async function readAllHistory(
  apiKey: string,
  newest: string,
  progress: ReportProgress,
): Promise<{
  activities: IntervalsActivity[];
  oldestRead: string;
  note: string;
}> {
  const { rows, oldestRead, reason } = await readHistoryWindows(
    newest,
    null,
    (window) => {
      progress(`Listing activities ${window.oldest} to ${window.newest}`);
      return listActivitiesClient(apiKey, window);
    },
  );
  // Each window comes newest first, so the last row is the earliest.
  const earliest = rows.at(-1)?.start_date_local.slice(0, 10);
  const note =
    reason === "cap"
      ? `Stopped at the ${MAX_HISTORY_WINDOWS}-year cap, so days before ${oldestRead} were not read. For them, call again with newest ${addDays(oldestRead, -1)}.`
      : earliest
        ? emptyWindowsNote(oldestRead, earliest, "activity")
        : `No activities from ${oldestRead} to ${newest}.`;
  return { activities: rows, oldestRead, note };
}

/** Why the inputs cannot be used together, or null. */
function inputConflict(
  {
    oldest,
    newest,
    allHistory,
    minDistanceKm,
    maxDistanceKm,
  }: ListActivitiesInput,
  today: string,
): string | null {
  if (allHistory && oldest)
    return "allHistory cannot be combined with oldest. Drop oldest to read all history, or drop allHistory to list from oldest.";
  // Empty windows after today would end the read before it began.
  if (allHistory && newest && newest > today)
    return `newest ${newest} is after today (${today}). With allHistory, use today or an earlier date.`;
  if (
    minDistanceKm != null &&
    maxDistanceKm != null &&
    minDistanceKm > maxDistanceKm
  )
    return `minDistanceKm (${minDistanceKm}) is more than maxDistanceKm (${maxDistanceKm}). Swap them or drop one.`;
  return null;
}

export const listActivitiesTool = {
  name,
  title: "List activities",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: ActivityListOutputSchema,
  execute: async (
    input: ListActivitiesInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    const {
      oldest: rawOldest,
      newest: rawNewest,
      type,
      nameContains,
      textContains,
      search,
      minDistanceKm,
      maxDistanceKm,
      race,
      gearId,
      indoor,
      sort = "newest",
      limit = DEFAULT_LIMIT,
    } = input;
    // search reaches all history on its own.
    const allHistory = Boolean(input.allHistory) && !search;
    const today = todayLocal(getTimeZone());
    const notes: string[] = [];
    let oldest: string;
    let newest: string;
    let windowLabel: string | undefined;

    const conflict = inputConflict(input, today);
    let rangeError: { message: string } | null;
    if (conflict) {
      oldest = newest = today;
      rangeError = { message: conflict };
    } else if (allHistory) {
      // Provisional: the read sets how far back it went.
      newest = rawNewest ?? today;
      oldest = newest;
      rangeError = null;
    } else if (!search) {
      newest = rawNewest ?? today;
      oldest = rawOldest ?? addDays(newest, -27);
      rangeError = validateRange(oldest, newest, HISTORY_WINDOW_DAYS);
    } else {
      // Provisional: a search sets the real span once the matches are known.
      oldest = rawOldest ?? today;
      newest = rawNewest ?? today;
      // No length cap, but a reversed window is still an error.
      rangeError =
        rawOldest && rawNewest
          ? validateRange(rawOldest, rawNewest, Number.POSITIVE_INFINITY)
          : null;
    }
    if (rangeError) {
      return {
        content: [
          {
            type: "text" as const,
            text: prefixedErrorText(rangeError.message),
          },
        ],
        isError: true,
      };
    }

    try {
      let activities: IntervalsActivity[];
      let historyNote: string | null = null;
      if (search) {
        // The window and nameContains do not apply: search reaches all
        // history, and oldest/newest only filter what it found.
        if (nameContains)
          notes.push(
            "nameContains is ignored with search; put the text in search.",
          );
        if (textContains)
          notes.push(
            "textContains is ignored with search, which already matches names and descriptions; put the text in search.",
          );
        progress(`Searching activities for ${JSON.stringify(search)}`);
        const found = await searchActivitiesClient(
          apiKey,
          search,
          SEARCH_RESULT_CAP,
        );
        if (found.length >= SEARCH_RESULT_CAP)
          notes.push(
            // textContains does not read tags, so it cannot continue a #tag search.
            search.startsWith("#")
              ? `search returns at most ${SEARCH_RESULT_CAP} matches, the most recent first; narrow the query to reach older ones.`
              : `search returns at most ${SEARCH_RESULT_CAP} matches, the most recent first; narrow the query, or call without search, with textContains and allHistory: true, to reach older ones.`,
          );
        activities = found.filter((a) => {
          const date = a.start_date_local.slice(0, 10);
          return (
            (!rawOldest || date >= rawOldest) &&
            (!rawNewest || date <= rawNewest)
          );
        });
      } else if (allHistory) {
        const read = await readAllHistory(apiKey, newest, progress);
        activities = read.activities;
        oldest = read.oldestRead;
        historyNote = read.note;
      } else {
        progress(`Fetching activities ${oldest} to ${newest}`);
        activities = await listActivitiesClient(
          apiKey,
          { oldest, newest },
          progress,
        );
      }

      const rowFilters: RowFilters = {
        type,
        ...(search ? {} : { nameContains, textContains }),
        minDistanceKm,
        maxDistanceKm,
        race,
        gearId,
        indoor,
      };
      const {
        filtered,
        excerpts: textExcerpts,
        stravaUnchecked,
      } = filterActivities(activities, rowFilters);
      const excerpts = search ? searchExcerpts(filtered, search) : textExcerpts;
      if (race === true && filtered.length === 0)
        notes.push(
          "Only activities marked as a race in intervals.icu count, and a race may not be marked. Look for it by name with search and no race filter, or mark it in intervals.icu.",
        );
      if (stravaUnchecked > 0)
        notes.push(
          `${stravaUnchecked} ${stravaUnchecked === 1 ? "activity" : "activities"} synced from Strava could not be checked against the filters and ${stravaUnchecked === 1 ? "is" : "are"} not listed: intervals.icu does not give the data for them here.`,
        );
      if (search) {
        // With no window given, the span is what the matches cover.
        const dates = filtered.map((a) => a.start_date_local.slice(0, 10));
        oldest = rawOldest ?? dates.at(-1) ?? today;
        newest = rawNewest ?? dates[0] ?? today;
        windowLabel =
          rawOldest || rawNewest ? `${oldest} to ${newest}` : "all history";
      }
      // Stable, so equal distances stay newest first; no distance goes last.
      if (sort === "longest")
        filtered.sort((a, b) => (b.distance ?? 0) - (a.distance ?? 0));

      const matched = filtered.length;
      const entries = filtered.map((a) => {
        const entry = mapActivitySummary(a);
        const excerpt = excerpts.get(a.id);
        return excerpt == null
          ? entry
          : { ...entry, description_excerpt: excerpt };
      });
      const build = (size: number): ActivityListResponse => {
        const page = entries.slice(0, size);
        return {
          oldest,
          newest,
          count: page.length,
          matched,
          truncated: matched > page.length,
          search: search ?? null,
          sort,
          history_note: historyNote,
          strava_unchecked: stravaUnchecked,
          units: {
            distance: "km",
            pace: "min/km",
            swim_pace: "min/100m",
            speed: "km/h",
            time: "s",
            hr: "bpm",
          },
          activities: page,
        };
      };

      // Held to the response budget like get-activity-streams: a year of
      // daily activities at limit 200 was 72 KB (#40). Each pass scales the
      // page by the measured overshoot.
      let size = limit;
      let response = build(size);
      const textOptions: ListTextOptions = {
        windowLabel,
        notes,
        keepOldest: Boolean(rawOldest),
        allHistory,
        filters: describeFilters(rowFilters),
        atMaxLimit: limit >= MAX_LIMIT,
      };
      let text = formatActivityListText(response, textOptions);
      for (let pass = 0; pass < 5; pass += 1) {
        const chars = responseSize(text, response);
        if (chars <= RESPONSE_BUDGET_CHARS || size <= 1) break;
        size = Math.max(
          1,
          Math.min(
            response.count - 1,
            Math.floor(response.count * (RESPONSE_BUDGET_CHARS / chars) * 0.95),
          ),
        );
        response = build(size);
        text = formatActivityListText(response, {
          ...textOptions,
          budgetCut: true,
        });
      }

      warnOnSchemaDrift(name, ActivityListOutputSchema, response);

      return {
        content: [{ type: "text" as const, text }],
        structuredContent: response,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, {
              context: search
                ? `search activities for ${JSON.stringify(search)}`
                : allHistory
                  ? "list activities across all history"
                  : `list activities from ${oldest} to ${newest}`,
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
