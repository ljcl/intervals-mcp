import { z } from "zod";
import { getTimeZone } from "../config";
import {
  getWellness as getWellnessClient,
  type IntervalsWellness,
} from "../intervalsClient";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import {
  addDays,
  dateInputSchema,
  todayLocal,
  validateRange,
} from "../utils/localDate";
import {
  WELLNESS_SCORE_NAMES,
  WELLNESS_SCORES,
  type WellnessScore,
} from "../utils/wellnessWrite";
import { READ_ONLY } from "./_annotations";
import { toolErrorText } from "./_errors";
import { fitListToBudget } from "./_responseBudget";
import { formatScore } from "./getWellness";
import {
  WellnessCommentSearchOutputSchema,
  warnOnSchemaDrift,
} from "./outputs";

const name = "search-wellness-comments";

const description = `
Finds the days whose intervals.icu wellness comments contain a word or
phrase, for "when did I first mention my knee?", "which days did I note
a cold?" or "how often have I logged calf pain this year?". Each match has
the date, the full comment and that day's subjective scores (injury,
soreness, fatigue, stress, mood, motivation, sleep quality).

Use get-wellness for a day's HRV, resting HR, sleep or load, or to read
every comment in a short range; use update-wellness to log a comment.

Notes:
- The match is a case-insensitive substring: "knee" also finds "kneecap".
  Runs of spaces and line breaks count as one space.
- Defaults to the 366 days ending today. oldest and newest can span up to
  20 years. allHistory: true searches back from newest until two 366-day
  windows in a row have no wellness records (or the 20-year cap).
- Matches are newest first. match_count is every match; truncated is true
  when limit or the response size limit cut the list, and the text names
  the call for the older matches.
`;

const MAX_QUERY_CHARS = 100;
/** One wellness read covers at most this many days. */
const WINDOW_DAYS = 366;
/** The most windows one call reads: about 20 years. */
const MAX_WINDOWS = 20;
/** allHistory stops after this many windows in a row with no records. */
const EMPTY_WINDOWS_TO_STOP = 2;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

const inputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .max(MAX_QUERY_CHARS)
    .describe(
      'Word or phrase to find in the comments, case-insensitive (e.g. "knee", "sore throat").',
    ),
  oldest: dateInputSchema
    .optional()
    .describe(
      "Inclusive lower bound (YYYY-MM-DD). Defaults to newest minus 365 days. Cannot be combined with allHistory.",
    ),
  newest: dateInputSchema
    .optional()
    .describe("Inclusive upper bound (YYYY-MM-DD). Defaults to today."),
  allHistory: z
    .boolean()
    .default(false)
    .describe(
      "Search back from newest through all wellness history instead of from oldest.",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_LIMIT)
    .default(DEFAULT_LIMIT)
    .describe(
      `Max matches to return, 1 to ${MAX_LIMIT} (default ${DEFAULT_LIMIT}).`,
    ),
});

type SearchWellnessCommentsInput = z.input<typeof inputSchema>;

/** The scores a match reports, by get-wellness's snake_case name. */
type ScoreOutput = (typeof WELLNESS_SCORES)[WellnessScore]["output"];

export type WellnessCommentMatch = {
  date: string;
  comments: string;
} & Record<ScoreOutput, number | null>;

export interface WellnessCommentSearchResponse {
  query: string;
  oldest: string;
  newest: string;
  all_history: boolean;
  /** Oldest day with a wellness record read, or null when none was. */
  earliest_record: string | null;
  days_read: number;
  days_with_comments: number;
  match_count: number;
  count: number;
  truncated: boolean;
  /** Why the search stopped where it did, or null for a plain range. */
  search_note: string | null;
  matches: WellnessCommentMatch[];
}

/**
 * The fields one window reads. `fields` drops null values (docs/api-notes.md),
 * so `ctl`, set on every record, keeps a day without comments or scores
 * counted as a record.
 */
const WELLNESS_FIELDS = [
  "id",
  "ctl",
  "comments",
  ...WELLNESS_SCORE_NAMES.map((score) => WELLNESS_SCORES[score].wire),
];

/** Lower case with every whitespace run as one space, for matching only. */
function normalise(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Days whose comments contain `query`, newest first. Exported for direct testing. */
export function matchWellnessComments(
  records: IntervalsWellness[],
  query: string,
): WellnessCommentMatch[] {
  const needle = normalise(query);
  return records
    .filter((w) => w.comments && normalise(w.comments).includes(needle))
    .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .map((w) => ({
      date: w.id,
      comments: w.comments ?? "",
      ...(Object.fromEntries(
        WELLNESS_SCORE_NAMES.map((score) => [
          WELLNESS_SCORES[score].output,
          w[WELLNESS_SCORES[score].wire] ?? null,
        ]),
      ) as Record<ScoreOutput, number | null>),
    }));
}

function formatMatch(m: WellnessCommentMatch): string {
  const scores = WELLNESS_SCORE_NAMES.flatMap((score) => {
    const value = m[WELLNESS_SCORES[score].output];
    return value != null ? [formatScore(score, value)] : [];
  });
  return [
    `${m.date}: ${scores.length > 0 ? scores.join(", ") : "no scores logged"}`,
    `  Comment: ${m.comments}`,
  ].join("\n");
}

/** Builds the tool's text response. Exported for direct testing. */
export function formatWellnessCommentSearchText(
  response: WellnessCommentSearchResponse,
  limit: number,
): string {
  const { query, oldest, newest, matches, match_count } = response;
  const scope = `${oldest} to ${newest}`;
  const read = `${response.days_with_comments} days with comments, ${response.days_read} days read`;
  const lines: string[] = [];

  if (match_count === 0) {
    lines.push(
      `No wellness comments matching ${JSON.stringify(query)}, ${scope} (${read}).`,
    );
  } else {
    lines.push(
      `Wellness comments matching ${JSON.stringify(query)}, ${scope}: ${match_count} ${match_count === 1 ? "match" : "matches"} (${read}), newest first`,
    );
    for (const m of matches) lines.push(formatMatch(m));
  }

  if (response.search_note) lines.push(response.search_note);

  const oldestShown = matches.at(-1)?.date;
  if (response.truncated && oldestShown) {
    const reason =
      matches.length < limit && matches.length < match_count
        ? "to stay under the response size limit"
        : `limit ${limit}`;
    const range = response.all_history ? "allHistory true" : `oldest ${oldest}`;
    lines.push(
      `Showing the newest ${matches.length} of ${match_count} matches (${reason}). For the older matches, call search-wellness-comments with query ${JSON.stringify(query)}, ${range} and newest ${addDays(oldestShown, -1)}.`,
    );
  }
  return lines.join("\n");
}

/** The windows a range reads, newest first, each at most 366 days. */
function windowsFrom(
  newest: string,
  oldest: string | null,
): { oldest: string; newest: string }[] {
  const windows: { oldest: string; newest: string }[] = [];
  let end = newest;
  while (windows.length < MAX_WINDOWS && (oldest == null || end >= oldest)) {
    const start = addDays(end, -(WINDOW_DAYS - 1));
    windows.push({
      oldest: oldest != null && start < oldest ? oldest : start,
      newest: end,
    });
    end = addDays(start, -1);
  }
  return windows;
}

/**
 * Reads the range window by window (newest first) and returns every record.
 * With `allHistory` it stops after two empty windows in a row. Exported
 * for direct testing.
 */
export async function readWellnessComments(
  apiKey: string,
  newest: string,
  oldest: string | null,
  progress: ReportProgress = NO_PROGRESS,
): Promise<{
  records: IntervalsWellness[];
  oldestRead: string;
  reason: "range" | "no-records" | "cap";
}> {
  const records: IntervalsWellness[] = [];
  let oldestRead = newest;
  let emptyRun = 0;
  for (const window of windowsFrom(newest, oldest)) {
    progress(`Searching wellness ${window.oldest} to ${window.newest}`);
    const rows = await getWellnessClient(apiKey, window, {
      fields: WELLNESS_FIELDS,
    });
    records.push(...rows);
    oldestRead = window.oldest;
    emptyRun = rows.length === 0 ? emptyRun + 1 : 0;
    if (oldest == null && emptyRun >= EMPTY_WINDOWS_TO_STOP)
      return { records, oldestRead, reason: "no-records" };
  }
  return { records, oldestRead, reason: oldest != null ? "range" : "cap" };
}

/** Today, the default newest, and the refusals; the error is the isError text. */
function resolveSearchRange({
  oldest: rawOldest,
  newest: rawNewest,
  allHistory,
}: {
  oldest?: string;
  newest?: string;
  allHistory: boolean;
}): { oldest: string | null; newest: string } | { error: string } {
  if (allHistory && rawOldest)
    return {
      error:
        "❌ allHistory cannot be combined with oldest. Drop oldest to search all history, or drop allHistory to search from oldest.",
    };
  const today = todayLocal(getTimeZone());
  const newest = rawNewest ?? today;
  if (newest > today)
    return {
      error: `❌ newest ${newest} is after today (${today}). Use today or an earlier date.`,
    };
  if (allHistory) return { oldest: null, newest };
  const oldest = rawOldest ?? addDays(newest, -(WINDOW_DAYS - 1));
  const rangeError = validateRange(oldest, newest, WINDOW_DAYS * MAX_WINDOWS);
  if (rangeError) return { error: `❌ ${rangeError.message}` };
  return { oldest, newest };
}

export const searchWellnessCommentsTool = {
  name,
  title: "Search wellness comments",
  description,
  inputSchema,
  annotations: READ_ONLY,
  outputSchema: WellnessCommentSearchOutputSchema,
  execute: async (
    {
      query,
      oldest: rawOldest,
      newest: rawNewest,
      allHistory = false,
      limit = DEFAULT_LIMIT,
    }: SearchWellnessCommentsInput,
    apiKey: string,
    progress: ReportProgress = NO_PROGRESS,
  ) => {
    const range = resolveSearchRange({
      oldest: rawOldest,
      newest: rawNewest,
      allHistory,
    });
    if ("error" in range) {
      return {
        content: [{ type: "text" as const, text: range.error }],
        isError: true,
      };
    }

    try {
      const { records, oldestRead, reason } = await readWellnessComments(
        apiKey,
        range.newest,
        range.oldest,
        progress,
      );
      const matches = matchWellnessComments(records, query);
      const earliest = records.reduce<string | null>(
        (min, w) => (min == null || w.id < min ? w.id : min),
        null,
      );
      const oldest = range.oldest ?? oldestRead;
      const searchNote =
        reason === "no-records"
          ? earliest
            ? `Searched all history: the earliest wellness record is ${earliest}.`
            : `No wellness records from ${oldestRead} to ${range.newest}.`
          : reason === "cap"
            ? `Stopped at the ${MAX_WINDOWS}-year cap, so days before ${oldestRead} were not searched. For them, call again with newest ${addDays(oldestRead, -1)}.`
            : null;

      const base: WellnessCommentSearchResponse = {
        query,
        oldest,
        newest: range.newest,
        all_history: allHistory,
        earliest_record: earliest,
        days_read: records.length,
        days_with_comments: records.filter((w) => w.comments?.trim()).length,
        match_count: matches.length,
        count: 0,
        truncated: false,
        search_note: searchNote,
        matches: [],
      };
      warnOnSchemaDrift(name, WellnessCommentSearchOutputSchema, {
        ...base,
        count: matches.length,
        matches,
      });

      const kept = matches.slice(0, limit);
      const { text, structured } = fitListToBudget(kept.length, (n) => {
        const shown: WellnessCommentSearchResponse = {
          ...base,
          count: n,
          truncated: n < matches.length,
          matches: kept.slice(0, n),
        };
        return {
          text: formatWellnessCommentSearchText(shown, limit),
          structured: shown,
        };
      });

      return {
        content: [{ type: "text" as const, text }],
        structuredContent: structured,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text" as const,
            text: toolErrorText(error, {
              context: `search wellness comments for ${JSON.stringify(query)}`,
            }),
          },
        ],
        isError: true,
      };
    }
  },
};
