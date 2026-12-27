import { z } from "zod";
import { getTimeZone } from "../config";
import {
  getWellness as getWellnessClient,
  type IntervalsActivity,
  type IntervalsWellness,
  listActivities as listActivitiesClient,
} from "../intervalsClient";
import {
  buildNiggleEpisodes,
  EPISODE_GAP_DAYS,
  EPISODE_LOOKBACK_DAYS,
  formatNiggleEpisodes,
  limitMentions,
  mostMentions,
  type NiggleEpisodes,
  type NiggleMention,
} from "../niggleEpisodes";
import { NO_PROGRESS, type ReportProgress } from "../progress";
import {
  emptyWindowsNote,
  HISTORY_WINDOW_DAYS,
  type HistoryRead,
  MAX_HISTORY_WINDOWS,
  readHistoryWindows,
} from "../utils/historyWindows";
import {
  addDays,
  dateInputSchema,
  todayLocal,
  validateRange,
} from "../utils/localDate";
import { isPaceActivity } from "../utils/running";
import {
  WELLNESS_SCORE_NAMES,
  WELLNESS_SCORES,
  type WellnessScore,
} from "../utils/wellnessWrite";
import { READ_ONLY } from "./_annotations";
import { toolErrorText } from "./_errors";
import { fitListToBudget } from "./_responseBudget";
import { formatScore } from "./getWellness";
import { textExcerpt } from "./listActivities";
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

For "my knee is back, what was I doing before it started last time?", set
episodes: true. It groups the days, and the runs whose description has the
text, into episodes, with the training in the 14 days before each one beside
the 4 weeks before that. These are associations, never a cause or diagnosis.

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
- With episodes, matches is empty: each episode holds its own mentions, and
  one can say that the niggle is gone.
`;

const MAX_QUERY_CHARS = 100;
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
      `Max matches to return, 1 to ${MAX_LIMIT} (default ${DEFAULT_LIMIT}). Not used with episodes.`,
    ),
  episodes: z
    .boolean()
    .default(false)
    .describe(
      `Group the mentions of a niggle into episodes (${EPISODE_GAP_DAYS} days with no mention end one) and show the training before each of the newest 5. Also reads run descriptions.`,
    ),
});

type SearchWellnessCommentsInput = z.input<typeof inputSchema>;

/** A longer comment, or any run description, is cut around its first match. */
const MENTION_MAX_CHARS = 600;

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
  /** Set only with `episodes`; `matches` is then empty. */
  episodes?: NiggleEpisodes;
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

/**
 * Reads the range window by window (newest first) and returns every record;
 * `oldest` null is `allHistory`. Exported for direct testing.
 */
export async function readWellnessComments(
  apiKey: string,
  newest: string,
  oldest: string | null,
  progress: ReportProgress = NO_PROGRESS,
): Promise<HistoryRead<IntervalsWellness>> {
  return readHistoryWindows(newest, oldest, (window) => {
    progress(`Searching wellness ${window.oldest} to ${window.newest}`);
    return getWellnessClient(apiKey, window, { fields: WELLNESS_FIELDS });
  });
}

/** The text of a mention: whole when short, else cut around the match. */
function mentionText(text: string, needle: string): string {
  return text.length <= MENTION_MAX_CHARS
    ? text
    : (textExcerpt(text, needle, MENTION_MAX_CHARS / 2) ??
        `${text.slice(0, MENTION_MAX_CHARS)}...`);
}

/**
 * The days a comment or a run description has `query`. Activity names do not
 * count: a session name can hold the word. Exported for direct testing.
 */
export function findMentions(
  matches: WellnessCommentMatch[],
  activities: IntervalsActivity[],
  records: IntervalsWellness[],
  query: string,
  oldest: string,
): NiggleMention[] {
  const needle = normalise(query);
  const byDate = new Map(records.map((w) => [w.id, w]));
  return [
    ...matches.map((m) => ({
      date: m.date,
      source: "wellness_comment" as const,
      text: mentionText(m.comments, needle),
      activity_id: null,
      injury: m.injury,
      soreness: m.soreness,
    })),
    ...activities.flatMap((a) => {
      const date = a.start_date_local.slice(0, 10);
      return date >= oldest &&
        isPaceActivity(a.type ?? "") &&
        a.description &&
        normalise(a.description).includes(needle)
        ? [
            {
              date,
              source: "run_description" as const,
              text: mentionText(a.description, needle),
              activity_id: a.id,
              injury: byDate.get(date)?.injury ?? null,
              soreness: byDate.get(date)?.soreness ?? null,
            },
          ]
        : [];
    }),
  ];
}

/** The episodes text: what was searched, then the episodes. */
function formatEpisodesText(
  response: WellnessCommentSearchResponse,
  episodes: NiggleEpisodes,
): string {
  const { query, oldest, newest } = response;
  const read = `${response.days_with_comments} days with comments, ${response.days_read} days read`;
  const scope = `${JSON.stringify(query)} in wellness comments and run descriptions, ${oldest} to ${newest} (${read})`;
  return [
    episodes.episode_count === 0
      ? `No mention of ${scope}.`
      : `Mentions of ${scope}.\n${formatNiggleEpisodes(episodes, newest)}`,
    ...(episodes.strava_unchecked > 0
      ? [
          `Activities synced from Strava that could not be read: ${episodes.strava_unchecked}. A mention in their descriptions is not found, and the training figures can be too low.`,
        ]
      : []),
    ...(response.search_note ? [response.search_note] : []),
  ].join("\n");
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
  const oldest = rawOldest ?? addDays(newest, -(HISTORY_WINDOW_DAYS - 1));
  const rangeError = validateRange(
    oldest,
    newest,
    HISTORY_WINDOW_DAYS * MAX_HISTORY_WINDOWS,
  );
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
      episodes: wantEpisodes = false,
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
      const {
        rows: records,
        oldestRead,
        reason,
      } = await readWellnessComments(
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
            ? emptyWindowsNote(oldestRead, earliest, "wellness record")
            : `No wellness records from ${oldestRead} to ${range.newest}.`
          : reason === "cap"
            ? `Stopped at the ${MAX_HISTORY_WINDOWS}-year cap, so days before ${oldestRead} were not searched. For them, call again with newest ${addDays(oldestRead, -1)}.`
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

      if (wantEpisodes) {
        const activities = await listActivitiesClient(
          apiKey,
          {
            oldest: addDays(oldest, -EPISODE_LOOKBACK_DAYS),
            newest: range.newest,
          },
          progress,
        );
        const episodes = buildNiggleEpisodes(
          findMentions(matches, activities, records, query, oldest),
          activities,
          { oldest, newest: range.newest },
        );
        warnOnSchemaDrift(name, WellnessCommentSearchOutputSchema, {
          ...base,
          episodes,
        });
        const { text, structured } = fitListToBudget(
          mostMentions(episodes),
          (n) => {
            const shown = limitMentions(episodes, n);
            return {
              text: formatEpisodesText(base, shown),
              structured: { ...base, episodes: shown },
            };
          },
        );
        return {
          content: [{ type: "text" as const, text }],
          structuredContent: structured,
        };
      }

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
